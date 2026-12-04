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
import { importedWalkthrough } from '../../src/coach/position-coach.js';
import { replyToGameCoach } from '../../src/coach/game-coach.js';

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
  const picker = dom.window.document.getElementById('game-coach-picker');
  picker.showModal = () => picker.setAttribute('open', '');
  picker.close = () => picker.removeAttribute('open');
  dom.window.localStorage.setItem('qili-coach-styles-v1', JSON.stringify([{ id: 'test', name: '复盘教练' }]));
  if(draft)for(const [key,value] of draft)dom.window.sessionStorage.setItem(key,value);
  const session=createModelSession();if(hasKey)session.apply(settings);
  let busy=false;
  const model={api,canUseModel:()=>session.canCall(),modelSettings:()=>session.requestSettings(),modelBusy:()=>busy,setModelBusy:value=>{busy=value;},setModelStatus(){},openApiDialog(){assert.fail('Unexpected key prompt');}};
  const gameStore = createGameStore({ factory: () => factory });
  const games = mountGames(model, { openImport() {}, store:gameStore });
  mountImportLab({...model,exampleFens:[fen],saveGame:games.saveGame,openGame:games.show});
  t.after(()=>{dom.window.close();globalThis.document=saved.document;globalThis.Option=saved.Option;globalThis.window=saved.window;});
  return {dom,session,games,gameStore,startCoach(){
    dom.window.document.getElementById('game-coach-start').onclick();
    return dom.window.document.getElementById('game-coach-picker-form').onsubmit({ preventDefault() {} });
  },$:id=>dom.window.document.getElementById(id),save(){dom.window.dispatchEvent(new dom.window.Event('pagehide'));return Object.entries(dom.window.sessionStorage);},close(){dom.window.close();globalThis.document=saved.document;globalThis.Option=saved.Option;globalThis.window=saved.window;}};
}
function localReport() {const report=buildImportedReport(fen,searchImportedMate(fen,2));return {...report,walkthrough:importedWalkthrough(report)};}

test('reload resumes the actual position and restores a completed coach conversation without calling the model or saving the key', async t => {
  const report=localReport(),factory=memoryFactory();let calls=0;
  const first=await page(t,null,async(path)=>{
    if(path==='/api/import/validate')return validateImportedPosition(fen);
    if(path==='/api/import/solve')return report;
    assert.equal(path,'/api/games/coach');calls++;
    return { answer: '先找红车的进攻路线。', report };
  },true,factory);
  first.$('position-example').onclick();first.$('position-confirm').checked=true;
  await first.$('position-save').onclick();await first.$('position-open-game').onclick();
  await first.$('position-solve').onclick();await first.startCoach();
  await first.$('position-line').querySelector('[data-step="2"]').onclick();
  const draft=first.save();assert.ok(!JSON.stringify(draft).includes(settings.apiKey));
  assert.ok(!JSON.stringify(await first.gameStore.list()).includes(settings.apiKey));
  first.close();
  const fresh=await page(t,draft,async()=>assert.fail('Reload must not call any API'),false,factory);
  await fresh.games.show();
  assert.equal(fresh.session.canCall(),false);assert.equal(fresh.$('position-fen').value,report.line[1].afterFen);
  assert.equal(fresh.$('position-report').hidden,false);assert.equal(fresh.$('position-line').querySelector('[aria-current=step]').dataset.step, '2');
  assert.equal(fresh.$('game-coach-report').hidden,false);assert.match(fresh.$('game-coach-content').textContent,/先找红车的进攻路线/);
  assert.equal(fresh.$('game-coach-start').disabled,false);assert.equal(fresh.$('position-solve').getAttribute('aria-busy'),'false');assert.equal(calls,1);
});

test('reloading during analysis restores a usable board and reference line without a fake pending state or local teaching', async t => {
  const report=localReport(),factory=memoryFactory();
  const first=await page(t,null,async path=>{
    if(path==='/api/import/validate')return validateImportedPosition(fen);
    return path==='/api/import/solve'?report:new Promise(()=>{});
  },true,factory);
  first.$('position-example').onclick();first.$('position-confirm').checked=true;await first.$('position-save').onclick();
  await first.$('position-open-game').onclick();await first.$('position-solve').onclick();
  void first.startCoach();
  const draft=first.save();first.close();
  const fresh=await page(t,draft,async()=>assert.fail('No automatic retry after reload'),false,factory);
  await fresh.games.show();
  assert.equal(fresh.$('position-report').hidden,false);assert.equal(fresh.$('game-coach-report').hidden,true);
  assert.equal(fresh.$('game-coach-content').textContent,'');assert.equal(fresh.$('position-solve').disabled,false);
  assert.equal(fresh.$('position-solve').getAttribute('aria-busy'),'false');assert.equal(fresh.$('position-action-status').textContent,'');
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
  await Promise.resolve();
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
  assert.equal($('position-origin').getAttribute('aria-current'), 'step');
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
  await $('position-line').querySelector('[data-step="3"]').onclick();
  assert.match($('game-caption').textContent, /我方已胜.*绝杀/);
  assert.equal(stage.dataset.mate, 'red');
  assert.equal(stage.dataset.mateAnimation, undefined);
  assert.equal($('game-move-count').textContent, '3 步');
  await $('game-undo').onclick();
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
    assert.equal(stage.dataset.mateAnimation, '');
    assert.equal($('game-mate-winner').textContent, entry.label);
    await $('game-undo').onclick();
    assert.equal(stage.dataset.mate, undefined);
    assert.equal(stage.dataset.mateAnimation, undefined);
    await $('game-redo').onclick();
    assert.equal(stage.dataset.mate, entry.side);
    assert.equal(stage.dataset.mateAnimation, '');
  }

  const stalemate = '3k5/4R4/2P6/9/2C6/9/9/9/9/5K3 b - - 0 1';
  const game = await games.saveGame({ title: '困毙检查', fen: stalemate });
  await games.show(game.id);
  assert.match($('game-caption').textContent, /困毙/);
  assert.equal(stage.dataset.mate, undefined);
});

const practiceFen = '4k4/9/9/9/9/8R/P8/9/9/3K5 w - - 0 1';
const practiceMoves = ['a3a4', 'e9f9', 'i4f4', 'f9e9', 'f4f5'];
const practiceReport = () => buildImportedReport(practiceFen, { status: 'not-found', maxMoves: 3, line: [] },
  { bestMove: practiceMoves[0], pv: practiceMoves });
const settle = () => new Promise(resolve => setImmediate(resolve));
function playMove(page, move) {
  for (const square of [move.slice(0, 2), move.slice(2)]) {
    // SVG nodes in jsdom need a dispatched mouse event.
    page.$('game-board').querySelector('[data-square="' + square + '"]').dispatchEvent(new page.dom.window.MouseEvent('click'));
  }
  return settle();
}
test('both generals can move safely and their moves survive undo, redo and reopening', async t => {
  const factory = memoryFactory();
  const current = await page(t, null, async () => assert.fail('General moves stay local'), false, factory);
  const { $, games } = current;
  const saved = await games.saveGame({ title: '帅将走棋', fen: practiceFen });
  await games.show(saved.id);

  for (const square of ['d0', 'c0', 'd1']) {
    $('game-board').querySelector('[data-square="' + square + '"]').dispatchEvent(new current.dom.window.MouseEvent('click'));
    if (square === 'c0') assert.match($('game-feedback').textContent, /九宫/);
  }
  await settle();
  assert.match($('game-turn').textContent, /黑方行棋/);

  await $('game-flip').onclick();
  await playMove(current, 'e9e8');
  assert.match($('game-turn').textContent, /红方行棋/);
  assert.match($('game-moves').textContent, /帅六进一.*将5进1/);
  const after = $('position-fen').value;
  await $('game-undo').onclick();
  assert.match($('game-turn').textContent, /黑方行棋/);
  await $('game-redo').onclick();
  assert.equal($('position-fen').value, after);
  const reopened = await page(t, null, async () => assert.fail('Reopening stays local'), false, factory);
  await reopened.games.show(saved.id);
  assert.equal(reopened.$('position-fen').value, after);
});

test('practice lets the red general move right and adjudicates the exposed general after the move', async t => {
  const fen = '9/4k4/3R5/9/1N5N1/9/1n5r1/9/3K1p3/9 w - - 0 1';
  const current = await page(t, null, async () => assert.fail('The losing move ends before requesting an engine reply'));
  const { $, games, dom } = current;
  $('view-games').hidden = false;
  const saved = await games.saveGame({ title: '红帅横走', fen });
  await games.show(saved.id);
  await $('game-opponent-toggle').onclick();

  const square = coordinate => $('game-board').querySelector('[data-square="' + coordinate + '"]');
  const click = coordinate => square(coordinate).dispatchEvent(new dom.window.MouseEvent('click'));
  click('d1');
  assert.match(square('e1').getAttribute('aria-label'), /可落点/);
  assert.doesNotMatch(square('c1').getAttribute('aria-label'), /可落点/);
  click('e1');
  await settle();
  assert.match(square('e1').getAttribute('aria-label'), /红帅/);
  assert.equal($('game-caption').textContent, '我方已负 · 我方落子后帅将受攻');
  await $('game-side-black').onclick();
  assert.equal($('game-caption').textContent, '我方已胜 · 对方落子后帅将受攻');
  await $('game-side-red').onclick();
  assert.equal($('game-caption').textContent, '我方已负 · 我方落子后帅将受攻');
  assert.equal($('game-turn').textContent, '黑方胜');
  assert.equal($('game-board').getAttribute('aria-disabled'), 'true');
  assert.equal($('position-solve').disabled, true);
  assert.equal($('game-coach-start').disabled, true);
  assert.match($('game-moves').textContent, /d1 → e1/);
  await $('game-undo').onclick();
  assert.equal($('position-fen').value, fen);
  assert.match($('game-caption').textContent, /继续走棋/);
  assert.equal($('position-solve').disabled, false);
  await $('game-redo').onclick();
  assert.equal($('game-turn').textContent, '黑方胜');
});

const adopt = (page, step) => page.$('position-line').querySelector('[data-step="' + step + '"]').onclick();

test('adopting the third reference move writes it to the playable board and continues through reload', async t => {
  const report = practiceReport(), factory = memoryFactory();
  const first = await page(t, null, async (path, { fen }) => {
    assert.equal(path, '/api/import/solve');
    assert.equal(fen, practiceFen);
    return report;
  }, false, factory);
  const game = await first.games.saveGame({ title: '车一平四', fen: practiceFen });
  await first.games.show(game.id);
  await first.$('position-solve').onclick();
  await adopt(first, 3);
  assert.match(first.$('game-board').querySelector('[data-square=i4]').getAttribute('aria-label'), /空位/);
  assert.match(first.$('game-board').querySelector('[data-square=f4]').getAttribute('aria-label'), /车/);
  assert.equal(first.$('game-move-count').textContent, '3 步');
  assert.match(first.$('game-caption').textContent, /将军.*黑方/);
  assert.match(first.$('game-moves').lastElementChild.textContent, /车一平四.*i4 → f4/);
  await playMove(first, 'f9e9');
  assert.equal(first.$('game-move-count').textContent, '4 步');
  await first.$('game-undo').onclick();
  assert.equal(first.$('game-move-count').textContent, '3 步');
  await first.$('game-redo').onclick();
  assert.equal(first.$('position-fen').value, report.line[3].afterFen);
  const saved = first.save();
  first.close();

  const fresh = await page(t, saved, async () => assert.fail('Reload must stay local'), false, factory);
  await fresh.games.show(game.id);
  assert.equal(fresh.$('game-move-count').textContent, '4 步');
  assert.equal(fresh.$('position-fen').value, report.line[3].afterFen);
  await adopt(fresh, 1);
  assert.equal(fresh.$('game-move-count').textContent, '1 步');
});

test('reference jumps replace the continuation from the two real moves at the analysis origin', async t => {
  const current = await page(t, null, async (path, data) => {
    assert.equal(path, '/api/import/solve');
    assert.deepEqual(data, { fen: practiceFen });
    return practiceReport();
  });
  const game = await current.games.saveGame({ title: '先走两手', fen: '9/4k4/9/9/9/9/P7R/9/9/3K5 w - - 0 1' });
  await current.games.show(game.id);
  await playMove(current, 'i3i4');
  await playMove(current, 'e8e9');
  assert.equal(current.$('position-fen').value, practiceFen);
  await current.$('position-solve').onclick();
  assert.match(current.$('position-report-origin').textContent, /第 2 手/);
  for (const [step, count] of [[3, 5], [1, 3], [5, 7], [5, 7]]) {
    await adopt(current, step);
    assert.equal(current.$('game-move-count').textContent, count + ' 步');
    assert.deepEqual((await current.gameStore.list())[0].line.moves.slice(0, 2).map(entry => entry.move), ['i3i4', 'e8e9']);
  }
  await current.$('position-origin').onclick();
  assert.equal(current.$('game-move-count').textContent, '2 步');
  assert.equal(current.$('position-fen').value, practiceFen);
});

test('moving while local analysis is pending replaces its request with an analysis of the board now shown', async t => {
  let release;
  const requests = [];
  const current = await page(t, null, async (path, { fen }) => {
    requests.push(fen);
    if (requests.length === 1) return new Promise(resolve => { release = resolve; });
    return buildImportedReport(fen, searchImportedMate(fen));
  });
  await current.games.show((await current.games.saveGame({ title: '请求顺序', fen: practiceFen })).id);
  const stale = current.$('position-solve').onclick();
  await Promise.resolve();
  await playMove(current, 'a3a4');
  const newest = current.$('position-fen').value;
  const running = current.$('position-solve').onclick();
  release(practiceReport());
  await stale;
  await running;
  assert.deepEqual(requests, [practiceFen, newest]);
  assert.equal(current.$('position-report').hidden, false);
  assert.match(current.$('position-report-origin').textContent, /第 1 手/);
});

test('perspective changes presentation for a terminal board, proof and an engine-only winning line', async t => {
  const forced = localReport();
  const moves = forced.line.map(step => step.move);
  const sample = buildImportedReport(fen, { maxMoves: 3, status: 'not-found', line: [] }, { bestMove: moves[0], pv: moves });
  const terminal = buildImportedReport(forced.line.at(-1).afterFen, { maxMoves: 3, status: 'terminal', line: [] });
  const stalemate = buildImportedReport('3k5/4R4/2P6/9/2C6/9/9/9/9/5K3 b - - 0 1', { maxMoves: 3, status: 'terminal', line: [] });
  let response, requests = 0;
  const current = await page(t, null, async () => { requests++; return response; });
  const { $, games } = current;
  const cases = [
    [forced, '我方可强制将杀', '对方可强制将杀'],
    [sample, '按此参考线路，我方最终将杀', '按此参考线路，对方最终将杀'],
    [terminal, '我方已胜 · 绝杀', '我方已负 · 绝杀'],
    [stalemate, '我方已胜 · 困毙', '我方已负 · 困毙']
  ];
  for (const [report, red, black] of cases) {
    response = report;
    await games.show((await games.saveGame({ title: '视角', fen: report.fen })).id);
    await $('game-side-red').onclick();
    $('game-flip').onclick();
    await $('position-solve').onclick();
    assert.equal($('position-conclusion').textContent, red);
    const positionBefore = $('position-fen').value;
    const square = $('game-board').querySelector('[data-square=i4]');
    const coordinates = square.getAttribute('transform');
    await $('game-side-black').onclick();
    assert.equal($('position-conclusion').textContent, black);
    assert.equal($('position-fen').value, positionBefore);
    assert.equal(square.getAttribute('transform'), coordinates);
    if (report.recommendation) assert.match($('position-recommendation').textContent, /对方推荐着法/);
    assert.match($('game-perspective-turn').textContent, new RegExp('我执黑方 · 当前' + (report.turn === 'w' ? '红' : '黑') + '方行棋'));
  }
  assert.equal(requests, cases.length);
  assert.equal((await current.gameStore.list()).find(game => game.initialFen === stalemate.fen).playerSide, 'b');
});

test('a black-to-move reference starts in the black column and reads in actual ply order', async t => {
  const root = practiceReport().line[0].afterFen;
  const moves = practiceMoves.slice(1);
  const report = buildImportedReport(root, { status: 'not-found', maxMoves: 3, line: [] }, { bestMove: moves[0], pv: moves });
  const current = await page(t, null, async () => report);
  const { $ } = current;
  await current.games.show((await current.games.saveGame({ title: '黑先', fen: root })).id);
  assert.equal($('game-side-black').getAttribute('aria-pressed'), 'true');
  await $('position-solve').onclick();
  const rows = $('position-line').rows;
  assert.equal(rows[0].cells[1].textContent, '');
  assert.equal(rows[0].cells[2].firstChild.dataset.step, '1');
  assert.equal(rows[1].cells[1].firstChild.dataset.step, '2');
});

test('new game supports manual placement, a FEN preset and independent initial turn', async t => {
  const current = await page(t, null, async (path, data) => {
    assert.equal(path, '/api/import/validate');
    return validateImportedPosition(data.fen);
  });
  const { $, dom } = current;
  const dialog = $('game-editor');
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => dialog.removeAttribute('open');
  $('game-new').onclick();
  $('game-editor-name').value = '手动摆棋';
  for (const [piece, square] of [['K', 'e0'], ['K', 'd0'], ['k', 'f9'], ['k', 'e9'], ['R', 'i4']]) {
    $('game-editor-palette').querySelector('[data-piece=' + piece + ']').click();
    $('game-editor-board').querySelector('[data-square=' + square + ']').dispatchEvent(new dom.window.MouseEvent('click'));
  }
  $('game-editor-turn').value = 'b';
  await $('game-editor-save').onclick();
  assert.equal(dialog.open, false);
  assert.equal($('game-title').textContent, '手动摆棋');
  assert.equal($('game-side-black').getAttribute('aria-pressed'), 'true');
  $('game-picker-toggle').click();
  $('game-new').onclick();
  $('game-editor-fen').value = practiceFen;
  await $('game-editor-load').onclick();
  $('game-editor-name').value = 'FEN 新局';
  await $('game-editor-save').onclick();
  assert.equal($('position-fen').value, practiceFen);
  assert.equal($('game-select').options.length, 2);
});

test('the game picker stays available when empty and only reopens by request after a game is chosen', async t => {
  const current = await page(t, null, async () => assert.fail('Choosing a saved game stays local'));
  const { $, dom, games } = current;
  const panel = $('game-picker');
  const handle = $('game-picker-toggle');
  const select = $('game-select');
  await games.show();
  assert.equal(handle.hidden, true);
  assert.equal(panel.hasAttribute('inert'), false);

  const first = await games.saveGame({ title: '第一盘', fen: practiceFen });
  const second = await games.saveGame({ title: '第二盘', fen });
  await games.show(first.id);
  assert.equal(handle.hidden, false);
  assert.equal(panel.dataset.expanded, 'false');
  assert.equal(panel.hasAttribute('inert'), true);

  handle.click();
  assert.equal(handle.getAttribute('aria-expanded'), 'true');
  assert.equal(panel.dataset.expanded, 'true');
  select.value = second.id;
  select.dispatchEvent(new dom.window.Event('change'));
  assert.equal($('game-title').textContent, '第二盘');
  assert.equal(panel.dataset.expanded, 'false');
  assert.equal(panel.hasAttribute('inert'), true);

  await playMove(current, 'a6a8');
  assert.equal(panel.dataset.expanded, 'false');
  assert.equal($('game-move-count').textContent, '1 步');
  handle.click();
  assert.equal(select.value, second.id);
  assert.equal(panel.hasAttribute('inert'), false);
  await games.show();
  assert.equal(panel.dataset.expanded, 'false');
  assert.equal($('game-move-count').textContent, '1 步');
});

test('starting the coach requires selecting a saved style and preserves the independent analysis panel', async t => {
  const report = localReport();
  const requests = [];
  const current = await page(t, null, async (path, data) => {
    requests.push({ path, data });
    return { answer: '红方可以强制将杀。', report };
  }, true);
  const { $, games } = current;
  const saved = await games.saveGame({ title: '教练讲解', fen });
  await games.show(saved.id);
  assert.equal($('position-report').hidden, true);
  $('game-coach-start').onclick();
  assert.equal($('game-coach-picker').open, true);
  assert.equal(requests.length, 0);
  $('game-coach-picker-cancel').onclick();
  assert.equal(requests.length, 0);
  await current.startCoach();
  assert.deepEqual(requests.map(item => item.path), ['/api/games/coach']);
  assert.equal(requests[0].data.board.fen, fen);
  assert.equal(requests[0].data.style.name, '复盘教练');
  assert.equal($('game-coach-report').hidden, false);
  assert.equal($('position-report').hidden, true);
  assert.equal($('game-coach').contains($('game-coach-report')), true);
  assert.equal($('game-move-count').textContent, '0 步');
});

test('coach reanalyzes the actual position after manual moves, undo and redo, then clears the old chat before restart', async t => {
  const contexts = [];
  let restartFails = false;
  let previousAtRestart;
  const current = await page(t, null, async (path, data) => {
    assert.equal(path, '/api/games/coach');
    if (restartFails) {
      previousAtRestart = await current.gameStore.readCoach(saved.id);
      throw Object.assign(new Error('Simulated timeout'), { code: 'MODEL_TIMEOUT' });
    }
    return replyToGameCoach(data, {
      analyze: async fen => buildImportedReport(fen, searchImportedMate(fen, 3)),
      fetchImpl: async (url, options) => {
        const context = JSON.parse(JSON.parse(options.body).messages[1].content);
        contexts.push(context);
        const answer = '当前轮到' + context.current.turn + '。';
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }) };
      }
    });
  }, true);
  const { $, games, gameStore, dom } = current;
  const saved = await games.saveGame({ title: '教练跟盘', fen: practiceFen });
  await games.show(saved.id);
  await current.startCoach();
  assert.equal(contexts[0].currentAnalysis.fen, practiceFen);

  for (const move of practiceMoves.slice(0, 3)) await playMove(current, move);
  const currentFen = $('position-fen').value;
  assert.match($('game-coach-context').textContent, /第 3 手后.*黑方行棋.*最后一手 红方/);
  assert.equal(contexts.length, 1, 'manual moves must not request the model');
  assert.equal($('game-coach-content').querySelector('[data-position-key]').hidden, false);

  async function ask(question, moves, turn) {
    $('game-coach-question').value = question;
    $('game-coach-question').oninput();
    await $('game-coach-question-form').onsubmit({ preventDefault() {} });
    const context = contexts.at(-1);
    assert.equal(context.question, question);
    assert.equal(context.current.fen, $('position-fen').value);
    assert.equal(context.currentAnalysis.fen, context.current.fen);
    assert.equal(context.current.ply, moves.length);
    assert.equal(context.current.turn, turn);
    assert.equal(context.currentAnalysis.turn, turn);
    assert.deepEqual(context.current.moves.map(step => step.move), moves);
    assert.equal(context.current.lastPlayed.move, moves.at(-1));
    return context;
  }

  $('game-range-from').value = '2';
  $('game-range-to').value = '3';
  $('game-range').onsubmit({ preventDefault() {} });
  const afterThree = await ask('刚才这步走到哪里？', practiceMoves.slice(0, 3), '黑方');
  assert.deepEqual(afterThree.current.pieces.find(piece => piece.square === 'f4'), { square: 'f4', side: 'red', name: '车' });
  assert.equal(afterThree.current.lastPlayed.checking, true);
  assert.equal(afterThree.current.selectedRange.from, 2);
  assert.equal(afterThree.current.selectedRange.to, 3);
  assert.equal(afterThree.current.selectedRange.afterFen, currentFen);
  assert.equal(afterThree.history[0].sameBoardAsCurrent, false);
  assert.equal($('game-coach-content').lastElementChild.querySelector('[data-position-key]').hidden, true);
  await $('game-undo').onclick();
  assert.match($('game-coach-context').textContent, /第 2 手后.*红方行棋.*最后一手 黑方/);
  const afterUndo = await ask('悔棋后红车在哪？', practiceMoves.slice(0, 2), '红方');
  assert.equal(afterUndo.current.selectedRange, undefined);
  assert.equal($('game-selected-range').hidden, true);
  assert.equal(afterUndo.current.pieces.find(piece => piece.name === '车').square, 'i4');
  assert.deepEqual(afterUndo.changes.map(({ action, fromPly, ply, move }) => ({ action, fromPly, ply, move })),
    [{ action: '悔棋', fromPly: 3, ply: 2, move: 'i4f4' }]);

  await $('game-redo').onclick();
  const afterRedo = await ask('重做后轮到谁？', practiceMoves.slice(0, 3), '黑方');
  assert.equal(afterRedo.current.fen, currentFen);
  assert.deepEqual(afterRedo.changes.map(({ action, fromPly, ply, move }) => ({ action, fromPly, ply, move })),
    [{ action: '重做', fromPly: 2, ply: 3, move: 'i4f4' }]);
  assert.match($('game-coach-content').lastElementChild.textContent, /当前轮到黑方/);

  const old = await gameStore.readCoach(saved.id);
  assert.equal(old.entries.length, 4);
  const answers = [true, false];
  dom.window.confirm = () => answers.shift();
  await current.startCoach();
  assert.equal((await gameStore.readCoach(saved.id)).id, old.id);
  dom.window.confirm = () => true;
  restartFails = true;
  await current.startCoach();
  assert.equal(previousAtRestart, null);
  assert.equal(await gameStore.readCoach(saved.id), null);
  assert.equal($('game-coach-content').textContent, '');
  assert.match($('game-coach-status').textContent, /超时/);
  assert.equal($('position-fen').value, currentFen);
});


test('coach distinguishes the review question, short reply and expandable key moves after reload', async t => {
  const { gameStore, games, $ } = await page(t, null, async () => assert.fail('Saved dialogue must not call the model'));
  const id = 'review-example';
  const question = '这几手红黑双方怎样配合和应对？';
  const board = { fen, baseFen: fen, moves: [], ply: 16, mySide: 'b', range: { from: 1, to: 16 } };
  const legacy = '这段可分成两段。\n第一段（1到4手）：黑方主动邀兑，红方顺势抢中。\n这里保留第一段原文。\n第二段（5到10手）：红方开始形成车炮配合。';
  const brief = '红方用车炮抢占中路，黑方调动车象应对。';
  const startSummary = '红方可先用车封宫，为下一步将杀做准备。';
  const detailed = '第 5 至 10 手：双方调整车炮位置。';
  await gameStore.add({ id, title: '问答验收', fen });
  await gameStore.writeCoach(id, null, {
    id: 'review-session', style: { name: '复盘教练' },
    entries: [
      { id: 'first', action: 'start', board, summary: startSummary, details: detailed, answer: startSummary + detailed },
      { id: 'follow-up', action: 'question', board: { ...board, range: undefined },
        question: '红方为什么调炮？', summary: brief, details: detailed, answer: brief + detailed },
      { id: 'selected', action: 'question', board, question, summary: brief, details: detailed, answer: brief + detailed },
      { id: 'legacy', action: 'question', board, question, answer: legacy },
      { id: 'structured', action: 'question', board, question, answer: '简答：' + brief + '\n关键着法：' + detailed },
      { id: 'short', action: 'question', board, question, answer: '简答：' + brief },
      { id: 'plain', action: 'question', board, question, answer: '直接保留的旧回答。' },
      { id: 'failed', action: 'question', board, question, error: '等待教练回复超时了，请重试。' }
    ]
  }, 0);
  await games.show();
  const [first, followUp, selected, old, formatted, short, plain, failed] = $('game-coach-content').children;
  for (const entry of [first, followUp, selected]) {
    assert.equal(entry.querySelector('details').open, false);
    assert.equal(entry.querySelector('summary').textContent, '查看详细讲解');
    assert.equal(entry.querySelector('details .game-coach-answer').textContent, detailed);
  }
  assert.equal(first.querySelector('.game-coach-reply-desktop > .game-coach-answer').textContent, startSummary);
  assert.equal(selected.querySelector('.game-coach-origin').textContent, '第 1–16 手 · 原讲解局面');
  assert.equal(followUp.querySelector('.game-coach-origin').textContent, '讲解基于第 16 手后');
  selected.querySelector('summary').click();
  assert.equal(selected.querySelector('details').open, true);
  selected.querySelector('summary').click();
  assert.equal(selected.querySelector('details').open, false);
  assert.equal(formatted.querySelector('.game-coach-question-text').textContent, question);
  assert.equal(formatted.querySelector('.game-coach-reply-label').textContent, '教练回答');
  assert.match(formatted.textContent, /第 1 至 16 手/);
  assert.equal(formatted.querySelector('.game-coach-reply-desktop > .game-coach-answer').textContent, brief);
  const detail = formatted.querySelector('details');
  assert.equal(detail.open, false);
  assert.equal(detail.querySelector('.game-coach-answer').textContent, detailed);
  assert.equal(old.querySelectorAll('.game-coach-overview li').length, 2);
  assert.equal(old.querySelector('details .game-coach-answer').textContent, legacy);
  assert.equal(short.querySelector('.game-coach-reply-desktop > .game-coach-answer').textContent, brief);
  assert.equal(short.querySelector('details'), null);
  assert.equal(plain.querySelector('.game-coach-answer').textContent, '直接保留的旧回答。');
  assert.equal(failed.querySelector('button').textContent, '在原提问局面重试');
});
