import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import {JSDOM} from 'jsdom';
import {createApp} from '../../server.js';
import {memoryFactory} from '../fixtures/indexeddb-fixture.js';
import {detailedAnswer} from '../fixtures/model-fixture.js';

let pageNumber=0;
async function page(t, provider, { stored = [] } = {}) {
  const server=createApp({engineReady:()=>false,fetchImpl:provider});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base=`http://127.0.0.1:${server.address().port}`;
  const dom=new JSDOM(await readFile(new URL('../../public/index.html',import.meta.url),'utf8'),{url:base});
  const picker = dom.window.document.getElementById('game-coach-picker');
  picker.showModal = () => picker.setAttribute('open', '');
  picker.close = () => picker.removeAttribute('open');
  for (const [key, value] of stored) dom.window.localStorage.setItem(key, value);
  Object.defineProperty(dom.window, 'indexedDB', { value: memoryFactory() });
  const keys=['window','document','Option','location','localStorage','history','fetch','setTimeout','BroadcastChannel'];
  const saved=Object.fromEntries(keys.map(key=>[key,globalThis[key]])),timers=new Set();
  for(const key of keys.slice(0,6))globalThis[key]=dom.window[key];
  globalThis.BroadcastChannel=undefined;
  globalThis.fetch=(url,options)=>saved.fetch(new URL(url,base),options);
  globalThis.setTimeout=(callback,delay,...args)=>{const timer=saved.setTimeout(callback,delay,...args);timers.add(timer);return timer;};
  t.after(async()=>{
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    for(const timer of timers)clearTimeout(timer);dom.window.close();
    for(const key of keys)globalThis[key]=saved[key];
  });
  const $=id=>dom.window.document.getElementById(id);
  async function until(predicate){for(let i=0;i<200;i++){if(predicate())return;await new Promise(resolve=>saved.setTimeout(resolve,20));}assert.fail('Page operation timed out');}
  await import(`../../public/app.js?teaching-regression=${++pageNumber}`);
  await until(()=>Boolean($('position-example').onclick));
  $('training-nodes').querySelector('[data-puzzle-id="rook-line"]').click();
  $('training-start').click();
  return {dom,$,until,apply(){ $('api-key-input').value=`mock-ui-only-${pageNumber}`;$('apply-api-button').onclick(); },
    select(id){$('puzzle-select').value=id;$('puzzle-select').onchange({target:$('puzzle-select')});},
    move(from,to){for(const square of [from,to])$('chessboard').querySelector(`[data-square="${square}"]`).dispatchEvent(new dom.window.MouseEvent('click'));}};
}
const response=answer=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]})});

test('training keeps chess squares and keyboard focus through selection, rotation and move verification', async t => {
  const { $, dom, until } = await page(t, async () => assert.fail('Training should only use local rules'));
  const board = $('chessboard');
  const square = name => board.querySelector(`[data-square="${name}"]`);
  const press = key => dom.window.document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key }));
  const rook = square('a1'), target = square('a7');
  const rookStart = rook.getAttribute('transform');
  rook.focus();
  press('Enter');
  assert.equal(square('a1'), rook);
  assert.equal(dom.window.document.activeElement, rook);
  assert.equal(rook.getAttribute('aria-pressed'), 'true');
  assert.match(target.getAttribute('aria-label'), /a7，合法落点/);

  $('flip-button').onclick();
  assert.notEqual(rook.getAttribute('transform'), rookStart);
  press('ArrowLeft');
  assert.equal(dom.window.document.activeElement, square('b1'));
  press('ArrowRight');
  assert.equal(dom.window.document.activeElement, rook);
  press('Escape');
  assert.equal(rook.getAttribute('aria-pressed'), 'false');
  assert.doesNotMatch(target.getAttribute('aria-label'), /合法落点/);

  press(' ');
  for (let step = 0; step < 6; step++) press('ArrowDown');
  assert.equal(dom.window.document.activeElement, target);
  press('Enter');
  assert.match($('feedback').textContent, /正在核验/);
  assert.equal(board.getAttribute('aria-disabled'), 'true');
  await until(() => $('feedback').textContent.includes('独立完成'));
  assert.equal(square('a7'), target);
  assert.equal(dom.window.document.activeElement, target);
  assert.equal(target.getAttribute('aria-label'), '红车 a7');
  assert.deepEqual(Array.from(board.querySelectorAll('[tabindex="0"]')), [target]);
});

test('personal coaching settings, real attempts and learner thoughts reach AI without changing flipped coordinates', async t => {
  let context;
  const { $, dom, apply, move, until } = await page(t, async (url, options) => {
    context = JSON.parse(JSON.parse(options.body).messages[1].content);
    return response(detailedAnswer(context));
  });
  $('coach-style-name').value = '防守教练';
  $('learner-age').value='6-8'; $('learner-goal').value='safety';
  $('coach-style-form').onsubmit({ preventDefault() {} });
  assert.match($('learner-save-status').textContent,/防守教练.*已保存/);
  assert.match($('coach-focus').textContent,/先找自己的帅/);
  assert.equal(JSON.parse(dom.window.localStorage.getItem('qili-learner-profile-v1')).goal,'safety');
  move('a1','b2'); await until(() => $('feedback').textContent.includes('不合法'));
  assert.match($('coach-focus').textContent,/没有走到棋盘上/);
  move('a1','a2'); await until(() => $('feedback').textContent.includes('还没有完成'));
  assert.match($('coach-focus').textContent,/这步可以走/);
  const square=$('chessboard').querySelector('[data-square="a1"]');
  $('flip-button').onclick();
  assert.equal($('chessboard').querySelector('[data-square="a1"]').getAttribute('aria-label'),square.getAttribute('aria-label'));
  $('learner-reflection').value='我想用车先保护自己的帅。'; apply();
  await $('ai-button').onclick();
  assert.equal(context.learner.profile.ageBand,'6-8'); assert.equal(context.learner.profile.goal,'safety');
  assert.equal(context.learner.review.reflection,'我想用车先保护自己的帅。');
  assert.equal(context.learner.review.attempts.length,2);
  assert.equal(context.learner.review.attempts[0].legal,false);
  assert.equal(context.learner.review.attempts[1].legal,true);
  assert.equal(context.learner.review.attempts[1].goalReached,false);
  assert.equal(context.boardState.current.pieces.find(p => p.square==='a1').symbol,'R');
  $('puzzle-select').value='cannon-mate'; $('puzzle-select').onchange({target:$('puzzle-select')});
  assert.equal($('learner-reflection').value,'');
  await $('ai-button').onclick();
  assert.deepEqual(context.learner.review.attempts,[]);
});

test('training shows advisory success and retains the warning details',async t=>{
  let mode='warning';
  const {$,apply}=await page(t,async(url,options)=>{
    const context=JSON.parse(JSON.parse(options.body).messages[1].content),answer=detailedAnswer(context);
    if(mode!=='clean')answer.steps[0].observation+=' 模拟模型引用未经工具提供的 i0i9。';
    return response(answer);
  });
  apply();await $('ai-button').onclick();
  for(const id of ['model-status','model-call-status','api-test-status'])assert.equal($(id).dataset.state,'warning');
  assert.match($('model-status').textContent,/调用成功（有提醒）/);
  assert.equal($('model-status').className,'warning');
  assert.equal($('report-panel').hidden,false);assert.match($('report-content').textContent,/i0i9/);
  assert.match($('report-content').textContent,/一致性提醒/);
  mode='clean';await $('ai-button').onclick();
  assert.equal($('model-status').className,'ready');
  assert.ok(!$('report-content').textContent.includes('i0i9'));
});

test('a structurally failed AI request reveals no answer and does not remove independent completion',async t=>{
  const {$,apply,move,until}=await page(t,async(url,options)=>{
    const answer=detailedAnswer(JSON.parse(JSON.parse(options.body).messages[1].content));answer.steps.pop();return response(answer);
  });
  assert.equal($('lesson-button').textContent,'本地解法');
  assert.match($('ai-caption').textContent,/AI 讲解需在设置中配置 API Key/);
  const board=$('chessboard').innerHTML;apply();await $('ai-button').onclick();
  assert.equal($('report-panel').hidden,true);assert.equal($('report-content').textContent,'');assert.equal($('evidence-list').textContent,'');
  assert.equal($('chessboard').innerHTML,board);assert.match($('ai-caption').textContent,/未自动展示答案/);
  assert.equal($('model-status').dataset.state,'error');
  move('a1','a7');await until(()=>$('feedback').textContent.includes('本次为'));
  assert.match($('feedback').textContent,/本次为独立完成/);assert.match($('complete-count').textContent,/1 \/ 20/);
  const stamp = $('training-nodes').querySelector('[data-puzzle-id="rook-line"] .ink-stamp');
  assert.equal(stamp.hasAttribute('hidden'), false);
});

test('local replay never changes the exercise board and previously viewed answers remain assisted after an AI failure',async t=>{
  const {$,dom,apply,select,move,until}=await page(t,async()=>{throw new Error('Simulated network failure');});
  select('ending-pawn-two');
  await $('lesson-button').onclick();assert.equal($('report-title').textContent,'本地解法回放');
  const board=$('chessboard').innerHTML;
  const replay=$('report-content').querySelector('.study-board'), before=replay.innerHTML;
  const nav=$('report-content').querySelector('select');nav.value='1';nav.dispatchEvent(new dom.window.Event('change'));
  assert.notEqual(replay.innerHTML,before);assert.equal($('chessboard').innerHTML,board);
  select('rook-line');await $('lesson-button').onclick();apply();await $('ai-button').onclick();
  assert.equal($('report-panel').hidden,true);assert.equal($('report-content').textContent,'');
  assert.match($('ai-caption').textContent,/本地提示、解法回放与训练仍可使用/);assert.ok(!$('ai-caption').textContent.includes('教案'));
  move('a1','a7');await until(()=>$('feedback').textContent.includes('本次为'));
  assert.match($('feedback').textContent,/本次为提示后完成/);assert.match($('complete-count').textContent,/0 \/ 20/);
  const stamp = $('training-nodes').querySelector('[data-puzzle-id="rook-line"] .ink-stamp');
  assert.equal(stamp.hasAttribute('hidden'), false);
});

test('sandbox calls synchronize pending, failure, advisory success and success in training and saved-game explanations',async t=>{
  let mode='failure',release;
  const {$,apply,until}=await page(t,async(url,options)=>{
    const context=JSON.parse(JSON.parse(options.body).messages[1].content);
    await new Promise(resolve=>{release=resolve;});
    if(mode==='failure')throw new Error('Simulated provider outage');
    const answer=detailedAnswer(context);
    if(mode==='warning')answer.steps[0].observation+=' 模拟模型另外提及 i0i9。';
    return response(answer);
  });
  const checkGlobal=kind=>{for(const id of ['model-status','model-call-status','api-test-status'])assert.equal($(id).dataset.state,kind,id);};
  const click=(root,label)=>{const node=[...root.querySelectorAll('button')].find(node=>node.textContent===label);assert.ok(node,label);node.click();};
  apply();await $('lesson-button').onclick();
  const root=$('report-content').querySelector('.walkthrough');click(root,'从此处开始摆谱');
  for(const [testMode,expected] of [['failure','error'],['warning','warning'],['clean','success']]){
    mode=testMode;release=null;click(root,'AI 分析当前局面');await until(()=>Boolean(release));
    checkGlobal('pending');assert.match($('model-status').textContent,/调用中/);
    release();await until(()=>root.querySelector('.study-status').dataset.state===expected);
    checkGlobal(expected);assert.match($('model-call-status').textContent,/摆谱分析/);
  }
  document.querySelector('[data-view="import"]').onclick();$('position-example').onclick();
  $('position-confirm').checked=true;$('position-confirm').onchange();await $('position-save').onclick();
  $('position-open-game').onclick();await until(()=>!$('game-content').hidden);
  await $('position-solve').onclick();
  mode='failure';release=null;
  $('coach-style-name').value = '实战教练';
  $('coach-style-form').onsubmit({ preventDefault() {} });
  await until(() => !$('game-coach-start').disabled);
  $('game-coach-start').onclick();
  const explain=$('game-coach-picker-form').onsubmit({ preventDefault() {} });
  await until(()=>Boolean(release));checkGlobal('pending');release();
  await explain;
  assert.equal($('game-coach-status').dataset.state,'error');checkGlobal('error');
  assert.match($('position-fen').value,/ w /);
});

test('changing or resetting exercises and advancing a partial solution clears old AI captions',async t=>{
  let fails=false;
  const {$,apply,select,move,until}=await page(t,async(url,options)=>{
    if(fails)throw new Error('Simulated network outage');
    return response(detailedAnswer(JSON.parse(JSON.parse(options.body).messages[1].content)));
  });
  apply();await $('ai-button').onclick();assert.match($('ai-caption').textContent,/讲解已显示/);
  select('ending-pawn-two');assert.match($('ai-caption').textContent,/可能产生 API 费用/);
  assert.equal($('report-panel').hidden,true);assert.equal($('report-content').textContent,'');assert.equal($('evidence-list').textContent,'');
  await $('ai-button').onclick();move('e7','e8');await until(()=>$('endgame-progress').textContent.includes('1 / 2'));
  assert.match($('ai-caption').textContent,/可能产生 API 费用/);assert.equal($('report-content').textContent,'');
  fails=true;await $('ai-button').onclick();assert.match($('ai-caption').textContent,/失败/);
  $('reset-button').onclick();assert.match($('ai-caption').textContent,/可能产生 API 费用/);
  $('clear-api-button').onclick();select('rook-line');assert.match($('ai-caption').textContent,/AI 讲解需在设置中配置 API Key/);
});

test('replay verification follows the actual displayed FEN while original citations stay separately labelled',async t=>{
  const {$,dom,select}=await page(t,async()=>assert.fail('Local playback must not call a model'));
  select('ending-pawn-two');await $('lesson-button').onclick();
  const board=$('chessboard').innerHTML,root=$('report-content').querySelector('.walkthrough'),nav=root.querySelector('select');
  nav.value='2';nav.dispatchEvent(new dom.window.Event('change'));
  assert.match($('evidence-list').textContent,/第 3 \/ 3 步.*走后/);
  assert.match($('evidence-list').textContent,/黑方有 0 个合法走法/);assert.match($('evidence-list').textContent,/红胜：绝杀/);
  assert.ok(!$('evidence-list').textContent.includes('本题尚未完成'));
  const original=$('report-content').querySelector('.original-evidence');assert.equal(original.open,false);
  assert.match(original.querySelector('summary').textContent,/原始核验资料.*不随回放切换/);assert.match(original.textContent,/E3.*1 个合法应对/);
  root.querySelector('.position-line button').click();assert.match($('evidence-list').textContent,/第 1 \/ 3 步.*走后/);
  assert.match($('evidence-list').textContent,/黑方有 1 个合法走法/);assert.ok(!$('evidence-list').textContent.includes('红胜'));
  [...root.querySelectorAll('button')].find(node=>node.textContent==='看走前').click();
  assert.match($('evidence-list').textContent,/第 1 \/ 3 步.*走前/);assert.match($('evidence-list').textContent,/当前行棋方红方/);
  assert.equal($('chessboard').innerHTML,board);assert.match($('complete-count').textContent,/0 \/ 20/);
});

test('remembered API settings restore blank inputs and require an explicit request', async t => {
  let calls = 0;
  const { $, dom } = await page(t, async (_url, options) => {
    calls++;
    assert.equal(options.headers.Authorization, 'Bearer mock-saved-key');
    assert.equal(JSON.parse(options.body).model, 'deepseek-v4-pro');
    return response('OK');
  }, { stored: [['qili-model-settings-v1', JSON.stringify({ model: 'deepseek-v4-pro', apiKey: 'mock-saved-key' })]] });
  assert.equal(calls, 0);
  assert.equal($('model-select').value, 'deepseek-v4-pro');
  assert.equal($('api-remember').checked, true);
  assert.equal($('api-key-input').value, '');
  assert.equal($('ai-button').disabled, false);
  await $('test-api-button').onclick();
  assert.equal(calls, 1);
  assert.equal($('model-call-status').hidden, false);
  assert.equal($('model-call-status').dataset.state, 'success');
  $('clear-api-button').onclick();
  assert.equal(dom.window.localStorage.getItem('qili-model-settings-v1'), null);
  assert.equal($('api-remember').checked, false);
  assert.equal($('ai-button').disabled, true);
  assert.equal($('model-call-status').hidden, true);
});

test('general settings group appearance, learning records and API controls in one dialog', async t => {
  const { $, dom } = await page(t, async () => assert.fail('Opening settings must not call the model'));
  assert.equal(dom.window.document.querySelector('[data-view="evaluation"]'), null);
  assert.equal($('view-evaluation'), null);
  assert.equal($('access-token'), null);
  const dialog = $('settings-dialog');
  dialog.showModal = () => { dialog.setAttribute('open', ''); };
  $('settings-button').onclick();
  assert.equal(dialog.open, true);
  assert.equal($('settings-title').textContent, '通用设置');
  assert.equal($('settings-button').textContent.trim(), '通用设置');
  assert.equal($('background-images').checked, true);
  assert.equal(dom.window.document.documentElement.hasAttribute('data-background-images-off'), false);
  for (const id of ['background-images', 'export-button', 'import-file', 'api-key-input', 'model-select', 'api-remember', 'test-api-button', 'api-test-status']) {
    assert.ok(dialog.contains($(id)), id);
  }
  assert.equal(dom.window.document.querySelectorAll('dialog[open]').length, 1);
  $('api-key-input').value = 'typed-not-applied';
  dialog.dispatchEvent(new dom.window.Event('close'));
  assert.equal($('api-key-input').value, '');
});

test('the background switch restores the saved preference and applies changes immediately', async t => {
  const preference = 'qili-background-images';
  const { $, dom } = await page(t, async () => assert.fail('Appearance changes should not call the model'), {
    stored: [[preference, 'off']]
  });
  const root = dom.window.document.documentElement;
  const toggle = $('background-images');
  assert.equal(toggle.checked, false);
  assert.equal(root.hasAttribute('data-background-images-off'), true);
  toggle.click();
  assert.equal(toggle.checked, true);
  assert.equal(root.hasAttribute('data-background-images-off'), false);
  assert.equal(dom.window.localStorage.getItem(preference), null);
  toggle.click();
  assert.equal(toggle.checked, false);
  assert.equal(root.hasAttribute('data-background-images-off'), true);
  assert.equal(dom.window.localStorage.getItem(preference), 'off');
});

test('global notices expire after five seconds and replace the previous timer', async t => {
  const { $, dom } = await page(t, async () => assert.fail('A failed local hint needs no model'));
  const fetch = globalThis.fetch;
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  const callbacks = new Map();
  let message = '第一条提示';
  globalThis.fetch = (path, options) => path === '/api/hint'
    ? Promise.resolve(new Response(JSON.stringify({ error: message }), { status: 400 }))
    : fetch(path, options);
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay !== 5000) return set(callback, delay, ...args);
    const id = Symbol('notice timer');
    callbacks.set(id, callback);
    return id;
  };
  globalThis.clearTimeout = id => { if (!callbacks.delete(id)) clear(id); };
  try {
    await $('hint-button').onclick();
    assert.equal($('toast').hidden, false);
    assert.equal($('toast').textContent, message);
    const original = [...callbacks.keys()][0];
    assert.ok(original);
    message = '第二条提示';
    await $('hint-button').onclick();
    dom.window.document.querySelector('[data-view="import"]').click();
    assert.equal($('toast').textContent, message);
    assert.equal($('toast').hidden, false);
    assert.equal(callbacks.has(original), false);
    assert.equal(callbacks.size, 1);
    [...callbacks.values()][0]();
    assert.equal($('toast').hidden, true);
  } finally {
    globalThis.fetch = fetch;
    globalThis.setTimeout = set;
    globalThis.clearTimeout = clear;
  }
});
