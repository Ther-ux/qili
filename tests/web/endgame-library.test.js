import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createApp } from '../../server.js';
import { createGameStore, gameSelection } from '../../public/games/game-store.js';
import { gameAnalysisStore } from '../../public/games/game-analysis.js';
import { createImportDraftStore } from '../../public/import/import-draft.js';
import { memoryFactory } from '../fixtures/indexeddb-fixture.js';

test('repair imported names and delete only the confirmed game and its associated data', async t => {
  const fen = '9/2Cca4/3k1C3/4P1p2/4N1b2/4R1r2/4c1n2/3p1n3/2rNK4/9 w - - 0 1';
  const title = '第001局：月上柳梢';
  const oldTitle = new TextDecoder('gb18030').decode(Buffer.from(title));
  const catalog = Buffer.concat([Buffer.from(fen + ' ; ' + title + '\n' + fen + ' ; '),
    Buffer.from('b5da303032bed6a3bacfd5', 'hex')]); // 第002局：险 in GBK
  const server = createApp({ fetchImpl: async () => new Response(catalog) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const dom = new JSDOM(await readFile(new URL('../../public/index.html', import.meta.url), 'utf8'), { url: base });
  const factory = memoryFactory();
  Object.defineProperty(dom.window, 'indexedDB', { value: factory });
  const keys = ['window','document','Option','location','localStorage','history','fetch'];
  const saved = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  for (const key of keys.slice(0,-1)) globalThis[key] = dom.window[key];
  globalThis.fetch = (path, options) => saved.fetch(new URL(path, base), options);
  const timers = new Set();
  const schedule = globalThis.setTimeout;
  globalThis.setTimeout = (...args) => {
    const timer = schedule(...args);
    timers.add(timer);
    return timer;
  };
  t.after(() => {
    for (const timer of timers) clearTimeout(timer);
    globalThis.setTimeout = schedule;
    server.closeAllConnections(); server.close(); dom.window.close();
    Object.assign(globalThis, saved);
  });
  const store = createGameStore({ factory: () => factory });
  await store.add({ id:'legacy', fen, title:oldTitle });
  await store.add({ id:'custom', fen, title:'我的命名' });
  await store.writeCoach('legacy', null, { id:'s', entries:[] }, 0);
  for (const id of ['legacy', 'custom']) gameAnalysisStore(id).save({ fen });
  createImportDraftStore().save({ fen, savedGameId:'legacy' });
  gameSelection('legacy');
  const $ = id => document.getElementById(id);
  const nav = name => document.querySelector('[data-view="' + name + '"]').click();
  async function until(check) {
    for (let n=0;n<200;n++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Timed out waiting for the page');
  }
  await import('../../public/app.js');
  await until(() => $('position-example').onclick);
  nav('endgames');
  await until(() => !$('endgame-save').disabled);
  assert.deepEqual([...$('endgame-select').options].map(item => item.text), [title,'第002局：险']);
  nav('games');
  await until(() => $('game-select').value === 'legacy');
  assert.equal($('game-title').textContent, title);
  window.confirm = message => { assert.ok(message.includes(title)); return false; };
  await $('game-delete').onclick();
  assert.equal((await store.list()).length, 2);
  assert.equal((await store.readCoach('legacy')).id, 's');
  assert.ok(gameAnalysisStore('legacy').load());
  window.confirm = () => true;
  await $('game-delete').onclick();
  assert.deepEqual((await store.list()).map(g => g.title), ['我的命名']);
  assert.equal(await store.readCoach('legacy'), null);
  assert.equal(gameAnalysisStore('legacy').load(), null);
  assert.ok(gameAnalysisStore('custom').load());
  assert.equal(createImportDraftStore().load(), null);
  assert.equal($('position-open-game').hidden, true);
  assert.equal(gameSelection(), 'custom');
  await $('game-delete').onclick();
  assert.equal(gameSelection(), null);
  assert.equal($('game-content').hidden, true);
  assert.equal($('game-delete').disabled, true);
  nav('endgames');
  await $('endgame-save').onclick();
  await until(() => $('game-select').selectedOptions[0]?.text === title);
  assert.equal($('game-board').querySelectorAll('.board-cell').length, 90);
  assert.ok($('game-board').querySelector('.piece-text'));
  await $('game-delete').onclick();
  nav('endgames');
  assert.equal($('endgame-save').textContent, '导入到对局练习');
  assert.equal((await store.list()).length, 0);
});
