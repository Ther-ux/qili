import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createImportDraftStore } from '../../public/import/import-draft.js';
import { createGameStore } from '../../public/games/game-store.js';
import { mountGames } from '../../public/games/game-view.js';
import { memoryFactory } from '../fixtures/indexeddb-fixture.js';
import { validateImportedPosition } from '../../src/import/imported-position.js';
import { mountImportLab } from '../../public/import/import-lab.js';
import { createModelSession } from '../../public/coach/model-session.js';
import { findPuzzle } from '../../src/training/puzzles.js';
import { searchImportedMate } from '../../src/import/position-search.js';
import { buildImportedReport } from '../../src/import/imported-position.js';
import { importedWalkthrough, explainImportedPosition } from '../../src/coach/position-coach.js';
import { detailedAnswer } from '../fixtures/model-fixture.js';

const fen = findPuzzle('ending-ladder-two').fen;
const settings = {apiKey:'draft-private-mock-only',model:'deepseek-flash'};
function memory() { const data=new Map(); return {data,getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)}; }

test('tab drafts preserve work while omitting credentials at every object level', () => {
  const storage=memory(),store=createImportDraftStore(()=>storage);
  assert.equal(store.save({fen,inputFen:fen,playback:2,confirmed:true,modelSettings:settings,apiKey:settings.apiKey,report:{fen,modelSettings:settings,authorization:'private',line:[]}}),'full');
  const text=[...storage.data.values()][0]; assert.ok(!text.includes(settings.apiKey)); assert.ok(!text.includes('authorization'));
  const restored=store.load(); assert.equal(restored.fen,fen);assert.equal(restored.playback,2);assert.equal(restored.confirmed,true);
  assert.equal(restored.report.modelSettings,undefined); assert.equal(createImportDraftStore(()=>memory()).load(),null);
});

test('storage limits retain the board even when a picture and full analysis do not fit', () => {
  const storage=memory(),store=createImportDraftStore(()=>({...storage,setItem(key,value){if(value.includes('LARGE_PICTURE'))throw new Error('Quota');storage.setItem(key,value);}}));
  assert.equal(store.save({fen,image:'LARGE_PICTURE',report:{fen},explanation:{reason:'Large'}}),'position-only');
  const restored=store.load();assert.equal(restored.fen,fen);assert.equal(restored.image,null);assert.equal(restored.report,null);
  const blocked=createImportDraftStore(()=>{throw new Error('Storage disabled');});assert.equal(blocked.save({fen}),false);assert.equal(blocked.load(),null);
});

test('corrupt drafts cannot break page startup', () => {
  for(const raw of ['{',JSON.stringify({version:99,fen}),JSON.stringify({version:1,fen:'bad'})]) assert.equal(createImportDraftStore(()=>({getItem:()=>raw})).load(),null);
  const storage=memory(),store=createImportDraftStore(()=>storage);store.save({fen,image:'https://example.com/track.png'});assert.equal(store.load().image,null);
});

async function page(t, draft, api, hasKey = false, factory = memoryFactory()) {
  const dom=new JSDOM(await readFile(new URL('../../public/index.html',import.meta.url),'utf8'),{url:'http://127.0.0.1:8791/#import'});
  const saved={document:globalThis.document,Option:globalThis.Option,window:globalThis.window};globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.Option=dom.window.Option;
  if(draft)for(const [key,value] of draft)dom.window.sessionStorage.setItem(key,value);
  const session=createModelSession();if(hasKey)session.apply(settings);
  let busy=false;
  const model={api,canUseModel:()=>session.canCall(),modelSettings:()=>session.requestSettings(),modelBusy:()=>busy,setModelBusy:value=>{busy=value;},setModelStatus(){},openApiDialog(){assert.fail('Unexpected key prompt');}};
  const gameStore = createGameStore({ factory: () => factory });
  const games = mountGames(model, { openImport() {}, store:gameStore });
  mountImportLab({...model,exampleFen:fen,saveGame:games.saveGame,openGame:games.show});
  t.after(()=>{dom.window.close();globalThis.document=saved.document;globalThis.Option=saved.Option;globalThis.window=saved.window;});
  return {dom,session,games,gameStore,$:id=>dom.window.document.getElementById(id),save(){dom.window.dispatchEvent(new dom.window.Event('pagehide'));return Object.entries(dom.window.sessionStorage);},close(){dom.window.close();globalThis.document=saved.document;globalThis.Option=saved.Option;globalThis.window=saved.window;}};
}
function localReport() {const report=buildImportedReport(fen,searchImportedMate(fen,2));return {...report,walkthrough:importedWalkthrough(report)};}

test('reload resumes the actual position and restores a completed DS explanation without calling the model or saving the key', async t => {
  const report=localReport(),factory=memoryFactory();let calls=0;
  const first=await page(t,null,async(path)=>{
    if(path==='/api/import/validate')return validateImportedPosition(fen);
    if(path==='/api/import/solve')return report;
    assert.equal(path,'/api/import/explain');calls++;
    return explainImportedPosition(report,settings,async(url,options)=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(detailedAnswer(JSON.parse(JSON.parse(options.body).messages[1].content)))}}]})}));
  },true,factory);
  first.$('position-example').onclick();first.$('position-confirm').checked=true;
  await first.$('position-save').onclick();await first.$('position-open-game').onclick();
  first.$('position-depth').value='2';
  await first.$('position-solve').onclick();await first.$('position-explain').onclick();
  first.$('position-playback').value='2';first.$('position-playback').onchange({target:first.$('position-playback')});
  const draft=first.save();assert.ok(!JSON.stringify(draft).includes(settings.apiKey));first.close();
  const fresh=await page(t,draft,async()=>assert.fail('Reload must not call any API'),false,factory);
  await fresh.games.show();
  assert.equal(fresh.session.canCall(),false);assert.equal(fresh.$('position-fen').value,fen);
  assert.equal(fresh.$('position-report').hidden,false);assert.equal(fresh.$('position-playback').value,'0');
  assert.equal(fresh.$('position-ai-report').hidden,false);assert.match(fresh.$('position-walkthrough').querySelector('.teaching-source').textContent,/DS 逐步讲解/);
  assert.equal(fresh.$('position-explain').disabled,true);assert.equal(fresh.$('position-solve').getAttribute('aria-busy'),'false');assert.equal(calls,1);
});

test('reloading during analysis restores a usable board and reference line without a fake pending state or local teaching', async t => {
  const report=localReport(),factory=memoryFactory();
  const first=await page(t,null,async path=>{
    if(path==='/api/import/validate')return validateImportedPosition(fen);
    return path==='/api/import/solve'?report:new Promise(()=>{});
  },true,factory);
  first.$('position-example').onclick();first.$('position-confirm').checked=true;await first.$('position-save').onclick();
  await first.$('position-open-game').onclick();await first.$('position-solve').onclick();
  void first.$('position-explain').onclick();
  const draft=first.save();first.close();
  const fresh=await page(t,draft,async()=>assert.fail('No automatic retry after reload'),false,factory);
  await fresh.games.show();
  assert.equal(fresh.$('position-report').hidden,false);assert.equal(fresh.$('position-ai-report').hidden,true);
  assert.equal(fresh.$('position-walkthrough').textContent,'');assert.equal(fresh.$('position-solve').disabled,false);
  assert.equal(fresh.$('position-solve').getAttribute('aria-busy'),'false');assert.match(fresh.$('position-action-status').textContent,/已恢复/);
  fresh.$('position-clear').onclick(); const cleared=fresh.save();fresh.close();
  const empty=await page(t,cleared,async()=>assert.fail('No request on empty draft'));
  assert.equal(empty.$('position-confirm').checked,false);
  assert.match(empty.$('position-board').querySelector('[data-import-square="e0"]').getAttribute('aria-label'), /空位/);
  assert.equal(empty.$('position-report').hidden,true);
});

test('selecting another game discards a late report and keeps both games independent', async t => {
  let release, analyzed;
  const current = await page(t, null, async (path, data) => {
    assert.equal(path, '/api/import/solve');
    analyzed = data.fen;
    return new Promise(resolve => { release = resolve; });
  });
  const first = await current.games.saveGame({ title: '第一盘', fen });
  const second = await current.games.saveGame({ title: '第二盘', fen });
  await current.games.show(first.id);

  const { $, dom } = current;
  const square = name => $('game-board').querySelector('[data-square="' + name + '"]');
  const select = game => {
    $('game-select').value = game.id;
    $('game-select').dispatchEvent(new dom.window.Event('change'));
  };
  const click = name => square(name).dispatchEvent(new dom.window.MouseEvent('click'));
  click('a6');
  click('a8');
  await new Promise(resolve => setImmediate(resolve));
  const played = $('position-fen').value;
  assert.notEqual(played, fen);
  assert.match($('game-turn').textContent, /黑方/);
  const request = $('position-solve').onclick();
  assert.equal(analyzed, played);
  select(second);
  assert.equal($('position-fen').value, fen);
  release(localReport());
  await request;
  assert.equal($('position-report').hidden, true);
  assert.equal($('position-solve').getAttribute('aria-busy'), 'false');

  select(first);
  assert.equal($('position-fen').value, played);
  assert.equal($('position-report').hidden, true);
  await $('game-reset').onclick();
  assert.equal($('position-fen').value, fen);
  assert.equal(($('game-select').options).length, 2);
});

test('a stale tab cannot overwrite a saved move and a failed write preserves the initial position', async () => {
  const factory = memoryFactory();
  const firstTab = createGameStore({ factory: () => factory });
  const secondTab = createGameStore({ factory: () => factory });
  const game = await firstTab.add({ id: 'test-id', title: '测试残局', fen });
  factory.failNextWrite();
  await assert.rejects(firstTab.update(game, { fen, lastMove: 'a6a8' }), /test-write-failed/);
  assert.deepEqual(await secondTab.list(), [game]);
  const updated = await firstTab.update(game, { fen, lastMove: 'a6a8' });
  await assert.rejects(secondTab.update(game, { fen, lastMove: 'b7b9' }), /另一个页面更新/);
  assert.deepEqual(await secondTab.list(), [updated]);
});

test('a confirmed old draft carries its analysis into the newly saved game', async t => {
  const oldStorage = memory();
  const oldDraft = createImportDraftStore(() => oldStorage);
  oldDraft.save({ fen, confirmed: true, report: localReport(), maxMoves: 2, playback: 1 });
  const current = await page(t, oldStorage.data, async path => {
    assert.equal(path, '/api/import/validate');
    return validateImportedPosition(fen);
  });
  const { $ } = current;
  assert.equal($('position-save').disabled, false);
  await $('position-save').onclick();
  await $('position-open-game').onclick();
  assert.equal($('position-report').hidden, false);
  assert.equal($('position-playback').value, '0');
  assert.equal($('position-depth').value, '2');
});

test('FEN import changes the active practice position and a finished game blocks further moves', async t => {
  const current = await page(t, null, async (path, data) => {
    assert.equal(path, '/api/import/validate');
    return validateImportedPosition(data.fen);
  });
  const game = await current.games.saveGame({ title: '初始局面', fen });
  await current.games.show(game.id);
  const { $, dom } = current;
  const terminal = '1R2ka3/R8/9/9/9/4P4/9/9/9/4K4 b - - 0 1';
  $('position-fen').value = terminal;
  $('position-fen').oninput();
  await $('position-load-fen').onclick();
  assert.equal($('position-fen').value, terminal);
  assert.equal($('game-board').getAttribute('aria-disabled'), 'true');
  assert.match($('game-caption').textContent, /绝杀|困毙/);
  for (const name of ['e9', 'd9']) {
    $('game-board').querySelector('[data-square="' + name + '"]').dispatchEvent(new dom.window.MouseEvent('click'));
  }
  assert.equal((await current.gameStore.list())[0].currentFen, terminal);
  await $('game-reset').onclick();
  assert.equal($('position-fen').value, fen);
});

test('a saved game can be renamed and reloaded with both sides of its editable move history', async t => {
  const factory = memoryFactory();
  const noRequest = async () => assert.fail('Game operations use local rules only');
  const first = await page(t, null, noRequest, false, factory);
  const game = await first.games.saveGame({ title: '原名', fen });
  await first.games.show(game.id);
  const { $, dom } = first;
  const click = name => $('game-board').querySelector('[data-square="' + name + '"]')
    .dispatchEvent(new dom.window.MouseEvent('click'));
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const rows = () => [...$('game-moves').children].map(row => row.textContent);
  click('a6'); click('a8'); await settle();
  click('e8'); click('e9'); await settle();
  assert.equal(rows().length, 2);
  assert.match(rows()[0], /红方.*车九进二.*a6 → a8/);
  assert.match(rows()[1], /黑方.*将.*e8 → e9/);
  const played = $('position-fen').value;
  await $('game-undo').onclick();
  assert.equal(rows().length, 1);
  assert.match($('game-turn').textContent, /黑方/);
  assert.equal($('game-redo').disabled, false);
  $('game-rename').onclick();
  $('game-name').value = '   ';
  const submit = () => $('game-rename-form').onsubmit(new dom.window.Event('submit'));
  await submit();
  assert.match($('game-rename-status').textContent, /1–120/);
  $('game-name').value = ' 双车练习 ';
  await submit();
  assert.equal($('game-title').textContent, '双车练习');
  assert.equal($('game-select').selectedOptions[0].textContent, '双车练习');
  const undone = $('position-fen').value;
  first.close();

  const fresh = await page(t, null, noRequest, false, factory);
  await fresh.games.show(game.id);
  const find = fresh.$;
  assert.equal(find('game-title').textContent, '双车练习');
  assert.equal(find('position-fen').value, undone);
  assert.equal(find('game-moves').children.length, 1);
  await find('game-redo').onclick();
  assert.equal(find('position-fen').value, played);
  assert.equal(find('game-moves').children.length, 2);
  await find('game-undo').onclick();
  await find('game-undo').onclick();
  for (const name of ['a6', 'a5']) find('game-board').querySelector('[data-square="' + name + '"]')
    .dispatchEvent(new fresh.dom.window.MouseEvent('click'));
  await settle();
  assert.equal(find('game-redo').disabled, true);
  assert.match(find('game-moves').textContent, /a6 → a5/);
});

test('old saved positions keep their board and become the start of their new move history', async t => {
  const current = await page(t, null, async () => assert.fail('Legacy positions should still open locally'));
  const game = await current.games.saveGame({ title: '旧对局', fen });
  const oldPosition = '5a3/R3k4/1R7/9/9/4P4/9/9/9/4K4 b - - 0 1';
  await current.gameStore.update(game, { fen: oldPosition, lastMove: 'a6a8' });
  await current.games.show(game.id);
  const { $, dom } = current;
  assert.equal($('position-fen').value, oldPosition);
  assert.equal($('game-undo').disabled, true);
  assert.match($('game-move-notice').textContent, /更新前的走棋未保存明细/);
  for (const name of ['e8', 'e9']) $('game-board').querySelector('[data-square="' + name + '"]')
    .dispatchEvent(new dom.window.MouseEvent('click'));
  await new Promise(resolve => setImmediate(resolve));
  assert.match($('game-moves').textContent, /黑方.*e8 → e9/);
  await $('game-undo').onclick();
  assert.equal($('position-fen').value, oldPosition);
  assert.equal($('game-undo').disabled, true);
});

test('actual checkmate shows the winning side until the mate is undone', async t => {
  const current = await page(t, null, async path => {
    assert.equal(path, '/api/import/solve');
    return localReport();
  });
  const { $, dom, games } = current;
  const stage = $('game-board-stage');
  assert.deepEqual([...stage.firstElementChild.children].map(node => node.textContent), ['絕', '殺']);
  const click = name => $('game-board').querySelector('[data-square="' + name + '"]')
    .dispatchEvent(new dom.window.MouseEvent('click'));
  const afterSave = () => new Promise(resolve => setImmediate(resolve));

  const preview = await games.saveGame({ title: '参考线路', fen });
  await games.show(preview.id);
  await $('position-solve').onclick();
  $('position-playback').value = '3';
  $('position-playback').onchange({ target: $('position-playback') });
  assert.match($('game-caption').textContent, /参考线路.*绝杀/);
  assert.equal(stage.dataset.mate, undefined);

  const cases = [
    { side: 'red', label: '紅勝', from: 'b7', to: 'b9', fen: '4ka3/R8/1R7/9/9/4P4/9/9/9/4K4 w - - 0 1' },
    { side: 'black', label: '黑勝', from: 'h2', to: 'h0', fen: '4k4/9/9/9/4p4/9/9/7r1/8r/3AK4 b - - 0 1' }
  ];
  for (const entry of cases) {
    const game = await games.saveGame({ title: entry.label, fen: entry.fen });
    await games.show(game.id);
    assert.equal(stage.dataset.mate, undefined);
    click(entry.from);
    click(entry.to);
    await afterSave();
    assert.equal(stage.dataset.mate, entry.side);
    assert.equal($('game-mate-winner').textContent, entry.label);
    await $('game-undo').onclick();
    assert.equal(stage.dataset.mate, undefined);
    await $('game-redo').onclick();
    assert.equal(stage.dataset.mate, entry.side);
  }

  const stalemate = '3k5/4R4/2P6/9/2C6/9/9/9/9/5K3 b - - 0 1';
  const game = await games.saveGame({ title: '困毙检查', fen: stalemate });
  await games.show(game.id);
  assert.match($('game-caption').textContent, /困毙/);
  assert.equal(stage.dataset.mate, undefined);
});
