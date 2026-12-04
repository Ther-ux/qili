import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTick } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { mountGames } from '../../public/games/game-view.js';
import { createGameStore } from '../../public/games/game-store.js';
import { START_FEN } from '../../public/vendor/xiangqi.js';
import { memoryFactory } from '../fixtures/indexeddb-fixture.js';

test('opponent settings, delayed replies, undo and redo follow the displayed game', async t => {
  const html = await readFile(new URL('../../public/index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html, { url: 'http://127.0.0.1/#games', pretendToBeVisual: true });
  const previous = { window: globalThis.window, document: globalThis.document, Option: globalThis.Option };
  Object.assign(globalThis, { window, document: window.document, Option: window.Option });
  t.after(() => { window.close(); Object.assign(globalThis, previous); });

  const requests = [], analysisPositions = [];
  const model = {
    canUseModel: () => false, modelBusy: () => false,
    api(path, data, signal) {
      if (path === '/api/import/solve') {
        analysisPositions.push(data.fen);
        return Promise.reject(new Error('Analysis stub'));
      }
      assert.equal(path, '/api/games/opponent-move');
      // Resolve manually even after cancellation, as a response may already be in transit.
      return new Promise((resolve, reject) => requests.push({ data, signal, resolve, reject }));
    }
  };
  const factory = memoryFactory();
  const store = createGameStore({ factory: () => factory });
  const games = mountGames(model, { store });
  const $ = id => document.getElementById(id);
  const click = square => $('game-board').querySelector('[data-square="' + square + '"]')
    .dispatchEvent(new window.MouseEvent('click'));
  const moves = () => $('game-move-count').textContent;
  const turn = () => $('game-caption').textContent;
  $('view-games').hidden = false;
  const picker = $('game-coach-picker');
  picker.showModal = () => picker.setAttribute('open', '');
  picker.close = () => picker.removeAttribute('open');

  await store.add({ id: 'first', title: '第一盘', fen: START_FEN });
  const other = await store.add({ id: 'other', title: '另一盘', fen: START_FEN });
  const black = await store.setSide(other, 'b');
  await store.setOpponent(black, { enabled: true, difficulty: 'beginner' });
  await games.show('first');
  assert.equal($('game-opponent-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal(requests.length, 0);
  await $('game-side-black').onclick();
  await $('game-opponent-toggle').onclick();
  assert.equal(requests[0].data.difficulty, 'standard');
  assert.match(turn(), /引擎思考中/);
  click('a3'); click('a4');
  assert.equal(moves(), '0 步');

  $('game-difficulty').value = 'challenge';
  await $('game-difficulty').onchange({ target: $('game-difficulty') });
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests[1].data.difficulty, 'challenge');
  requests[0].resolve({ move: 'a3a4' });
  await nextTick();
  assert.equal(moves(), '0 步');
  await $('game-side-red').onclick();
  assert.equal(requests[1].signal.aborted, true);
  requests[1].resolve({ move: 'a3a4' });
  await nextTick();
  assert.match(turn(), /轮到你走/);

  click('a3'); click('a4');
  await nextTick();
  assert.equal(moves(), '1 步');
  await $('game-undo').onclick();
  assert.equal(requests[2].signal.aborted, true);
  requests[2].resolve({ move: 'a6a5' });
  await nextTick();
  assert.equal(moves(), '0 步');

  await $('game-redo').onclick();
  requests[3].reject(new Error('引擎忙'));
  await nextTick();
  assert.equal($('game-opponent-error').textContent, '引擎忙');
  assert.equal(moves(), '1 步');
  const retry = $('game-opponent-resume').onclick();
  requests[4].resolve({ move: 'a6a5' });
  await retry;
  assert.equal(moves(), '2 步');
  assert.match($('game-moves').textContent, /黑方（引擎）/);
  await $('game-undo').onclick();
  assert.equal(moves(), '0 步');
  await $('game-redo').onclick();
  assert.equal(moves(), '2 步');
  assert.equal(requests.length, 5);

  click('c3'); click('c4');
  await nextTick();
  $('game-select').value = 'other';
  $('game-select').onchange({ target: $('game-select') });
  assert.equal(requests[5].signal.aborted, true);
  requests[5].resolve({ move: 'c6c5' });
  await nextTick();
  assert.equal(moves(), '0 步');
  assert.equal($('game-opponent-toggle').getAttribute('aria-pressed'), 'false');

  await games.show('first');
  assert.equal(requests.length, 6);

  async function assertStops(action) {
    const count = requests.length;
    $('game-opponent-toggle').onclick();
    assert.equal(requests.length, count + 1);
    const request = requests.at(-1);
    assert.equal(request.data.difficulty, 'challenge');
    await action();
    assert.equal(request.signal.aborted, true);
    assert.equal($('game-opponent-toggle').getAttribute('aria-pressed'), 'false');
    request.resolve({ move: 'c6c5' });
    await nextTick();
    assert.equal(moves(), '3 步');
    assert.equal(requests.length, count + 1);
  }

  await assertStops(() => $('position-solve').onclick());
  assert.deepEqual(analysisPositions, [$('position-fen').value]);
  await assertStops(() => $('game-coach-start').onclick());
  assert.equal(picker.hasAttribute('open'), true);
  picker.close();
  await assertStops(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new window.Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new window.Event('visibilitychange'));
  });
  await assertStops(() => {
    window.dispatchEvent(new window.Event('pagehide'));
    window.dispatchEvent(new window.Event('pageshow'));
  });
  await assertStops(() => {
    $('view-games').hidden = true;
    games.hide();
  });

  const reopened = createGameStore({ factory: () => factory });
  const first = (await reopened.list()).find(game => game.id === 'first');
  assert.equal(first.playerSide, 'w');
  assert.deepEqual(first.opponent, { difficulty: 'challenge' });
  assert.equal(first.line.cursor, 3);
  assert.deepEqual(first.line.moves.map(move => move.actor), ['human', 'engine', 'human']);

  $('view-games').hidden = false;
  const beforeReopen = requests.length;
  await games.show('first');
  assert.equal(requests.length, beforeReopen);
  $('game-opponent-toggle').onclick();
  const pendingReset = requests.at(-1);
  await $('game-reset').onclick();
  assert.equal(pendingReset.signal.aborted, true);
  pendingReset.resolve({ move: 'c6c5' });
  await nextTick();
  assert.equal(moves(), '0 步');
  assert.match(turn(), /轮到你走/);

  const mate = await games.saveGame({ title: '一步绝杀', fen: '4ka3/R8/1R7/9/9/4P4/9/9/9/4K4 w - - 0 1' });
  await games.show(mate.id);
  await $('game-side-black').onclick();
  await $('game-opponent-toggle').onclick();
  const beforeFinish = requests.length;
  requests.at(-1).resolve({ move: 'b7b9' });
  await nextTick();
  assert.match(turn(), /我方已负.*绝杀/);
  assert.equal(requests.length, beforeFinish);
  assert.equal($('game-board').getAttribute('aria-disabled'), 'true');
});
