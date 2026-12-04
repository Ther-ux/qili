import { parseFen, generateLegalMoves, moveToUci, pieceSide, pieceName, gameStatus } from './vendor/xiangqi.js';
import { createModelSession, pageKeyAllowed } from './coach/model-session.js';
import { filterCurriculum, recordAttempt } from './training/curriculum.js';
import { createLearningStore, sanitizeLearningRecords } from './learning/learning-store.js';
import { mountOnlineEndgames } from './import/online-endgames.js';
import { mountGames } from './games/game-view.js';
import { mountGameLayout } from './games/game-layout.js';
import { mountImportLab } from './import/import-lab.js';
import { mountWalkthrough } from './walkthrough/walkthrough-view.js';
import { loadLearnerProfile, saveLearnerProfile } from './coach/learner-profile.js';
import { mountCoachStyles } from './coach/coach-styles.js';
import { COORDINATE_SYSTEM, serializeBoard } from './board/board-state.js';
import { mountTrainingBoard } from './training/training-board.js';
import { mountInkPicker } from './training/ink-picker.js';
import { DEFAULT_APP_VIEW, isAppPath, mountCategoryNavigation, trainingPuzzleFromHash, viewFromHash } from './navigation.js';

let trainingBoard, trainingPicker, routeChange;
let trainingWalkthroughView = null;
let pageRequests = new AbortController();
window.addEventListener('pagehide', () => pageRequests.abort());
window.addEventListener('pageshow', () => { if (pageRequests.signal.aborted) pageRequests = new AbortController(); });

const $ = id => document.getElementById(id);
const STORAGE_KEY = 'qili-study-v1';
const BACKGROUND_IMAGES_KEY = 'qili-background-images';
const NOTICE_DURATION_MS = 5000;
const state = { puzzles: [], knowledge: [], health: {}, current: null, board: null, selected: null, legal: [], flipped: false, hints: 0, assisted: false, solved: false, pending: false, generation: 0, lastMove: null, hintMove: null, records: {}, modelSession: null, modelBusy: false, history: [], course: 'all', theme: 'all' };
let onlineEndgames, categoryNavigation;
let toastTimer, modelStatusTimer, learningStore = null, recordChannel = null, recordsReadVersion = 0, importLab = null, games = null;
let learnerProfile, practiceLog = [];

function learnerRequest(path, data) {
  const training = path === '/api/coach', id = data.id;
  return { profile: learnerProfile, records: state.records, reflection: training && id === state.current?.id ? $('learner-reflection').value : '', recentAttempts: training ? practiceLog.filter(item => item.puzzleId === id).slice(-4) : [], ...data.learner };
}
function updateCoachFocus(report) {
  if (!learnerProfile || !state.current) return;
  const goal = { safety: '先找自己的帅，再看对方哪枚棋子正在威胁它。', tactics: '先找一枚能进攻的棋子，再找能帮助它的同伴。', explain: '落子前先说一句：我走这步，是想让哪一处发生变化？' }[learnerProfile.goal];
  const record = state.records[state.current.id];
  const context = report
    ? report.correct
      ? report.complete === false ? '黑方已经应对，看看哪条线路变了。' : '试着说说关键的一步。'
      : report.legal ? '这步可以走。想想还差什么才能完成目标。' : '这步没有走到棋盘上。检查路径和帅将安全。'
    : record?.mistakes && !record.resolved ? '重练时，先找出上次漏看的关键点。' : '';
  $('coach-focus').textContent = context || goal || '落子前想一想，这步会改变哪条线路？';
}
function initLearnerProfile() {
  learnerProfile = loadLearnerProfile();
  mountCoachStyles({ onSave(profile) {
    learnerProfile = profile;
    saveLearnerProfile(undefined, profile);
    updateCoachFocus();
  } });
}

function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, NOTICE_DURATION_MS); }
function feedback(message, type = '') {
  const note = $('feedback');
  note.textContent = message;
  note.hidden = !message;
  note.className = `feedback ${type}`;
}
function sanitizeRecords(raw) {
  return sanitizeLearningRecords(raw, state.puzzles.map(puzzle => puzzle.id));
}
async function refreshRecords() {
  if (!learningStore) return;
  const version = ++recordsReadVersion;
  const records = await learningStore.readAll();
  if (version !== recordsReadVersion) return;
  state.records = records; updateStats();
  if (!$('view-mistakes').hidden) renderMistakes();
}
function signalRecordsChanged() {
  try { recordChannel?.postMessage('records-changed'); } catch {}
  try { localStorage.setItem('qili-records-notice-v2', String(Date.now()) + Math.random()); } catch {}
}
async function loadRecords() {
  try { const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); state.records = sanitizeRecords(raw.records || {}); }
  catch { state.records = {}; toast('学习记录不可读取，当前使用空记录。'); }
  try {
    learningStore = createLearningStore({ ids: state.puzzles.map(puzzle => puzzle.id) });
    await learningStore.initialize(state.records); await refreshRecords();
    const refresh = () => { refreshRecords().catch(() => toast('学习记录同步失败，请导出备份后刷新。')); };
    try { recordChannel = new BroadcastChannel('qili-learning-records-v2'); recordChannel.onmessage = refresh; } catch {}
    window.addEventListener('storage', event => { if (event.key === 'qili-records-notice-v2') refresh(); });
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  } catch { learningStore = null; toast('浏览器无法持久保存记录，当前仅保留本页进度，请导出备份。'); }
  updateStats();
}
async function saveAttempt(id, report, assisted) {
  if (learningStore) {
    let committed = false;
    try { await learningStore.attempt(id, report, assisted); committed = true; }
    catch { learningStore = null; toast('本次进度暂未持久保存，仅保留在当前页，请导出备份。'); }
    if (committed) {
      signalRecordsChanged();
      try { await refreshRecords(); }
      catch { toast('进度已保存，但页面同步失败，请刷新后查看。'); }
      return;
    }
  }
  state.records[id] = recordAttempt(state.records[id], report, assisted);
  recordsReadVersion++;
  updateStats();
}
function updateStats() {
  const values = Object.values(state.records);
  const independent = values.filter(item => item.independent).length;
  const mistakes = values.filter(item => item.mistakes > 0 && !item.resolved).length;
  $('complete-count').replaceChildren(document.createTextNode(String(independent)), el('span', ` / ${state.puzzles.length}`));
  $('mistake-badge').textContent = mistakes + ' 题';
  $('mistake-badge').hidden = mistakes === 0;
  trainingPicker?.setRecords(state.records);
}
async function api(path, data, signal) {
  if (data && ['/api/coach', '/api/import/explain', '/api/study/analyze'].includes(path)) data = { ...data, learner: learnerRequest(path, data) };
  const options = data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {};
  let response;
  const timeout = path === '/api/model/test' ? 16000 : ['/api/coach','/api/import/explain','/api/study/analyze','/api/games/coach'].includes(path) ? 155000 : path === '/api/import/recognize' ? 135000 : path === '/api/import/locate' ? 75000 : 45000;
  const signals = [pageRequests.signal, AbortSignal.timeout(timeout)];
  if (signal) signals.push(signal);
  try { response = await fetch(path, { ...options, signal: AbortSignal.any(signals) }); }
  catch (error) { throw Object.assign(new Error(['AbortError','TimeoutError'].includes(error.name) ? '请求超时，请稍后重试。' : '无法连接本地服务，请确认程序已启动并重试。'), { code: ['AbortError','TimeoutError'].includes(error.name) ? 'REQUEST_TIMEOUT' : 'REQUEST_NETWORK' }); }
  let payload;
  try { payload = await response.json(); } catch { throw new Error(`服务返回无效响应（HTTP ${response.status}），请稍后重试。`); }
  if (!response.ok) throw Object.assign(new Error(payload.error || '请求失败，请重试。'), { code: payload.code, status: response.status });
  return payload;
}
function canUseModel() { return Boolean(state.modelSession?.canCall()); }
function resetTrainingAiCaption() {
  $('ai-caption').textContent = canUseModel()
    ? `调用 ${state.modelSession.summary().model}，可能产生 API 费用。`
    : 'AI 讲解需在设置中配置 API Key。';
}
function modelSummaryText() {
  const config = state.modelSession.summary();
  return `${config.remembered && config.hasSessionKey ? '已在本浏览器记住密钥' : '页面会话密钥'} · ${config.model}`;
}
function setModelStatus(kind, message, label) {
  clearTimeout(modelStatusTimer);
  const banner = $('model-call-status');
  const details = $('api-test-status');
  for (const node of [banner, details]) {
    node.dataset.state = kind;
    node.textContent = message;
  }
  banner.hidden = kind === 'idle';
  if (kind !== 'idle' && kind !== 'pending') {
    modelStatusTimer = setTimeout(() => { banner.hidden = true; }, NOTICE_DURATION_MS);
  }
  const labels = { idle: '未测试', pending: '调用中', success: '调用成功', warning: '调用成功（有提醒）', error: '调用失败' };
  $('model-status').textContent = `${label || labels[kind] || '未测试'} · ${state.modelSession.summary().model}`;
  $('model-status').className = kind === 'success' ? 'ready' : kind === 'warning' ? 'warning' : 'offline';
  $('model-status').dataset.state = kind;
  $('model-status').title = message;
}
function refreshModelControls() {
  importLab?.refresh();
  games?.refresh();
  $('ai-button').disabled = state.pending || state.modelBusy || !canUseModel();
  for (const id of ['apply-api-button','test-api-button','clear-api-button','model-select','api-key-input','api-remember']) $(id).disabled = state.modelBusy;
  const locked = state.modelBusy || state.pending;
  for (const id of ['puzzle-select','training-back','next-top','next-button','reset-button','theme-filter']) $(id).disabled = locked;
  for (const node of document.querySelectorAll('[data-course]')) node.disabled = locked;
  trainingPicker?.setLocked(locked);
  for (const id of ['learner-age', 'learner-level', 'learner-goal', 'learner-pace', 'learner-reflection']) $(id).disabled = state.modelBusy || state.pending;
}
function setModelBusy(value) { state.modelBusy = value; refreshModelControls(); }
function syncApiSummary() {
  const summary = state.modelSession.summary();
  $('api-active-summary').textContent = `当前：${modelSummaryText()}${canUseModel() ? '' : '（尚未填写密钥）'}`;
  $('api-key-input').placeholder = summary.hasSessionKey ? '已设置密钥，留空可继续使用，输入新值可替换' : '在此粘贴 DeepSeek API Key';
  refreshModelControls();
}
function mountBackgroundPreference() {
  const toggle = $('background-images');
  const root = document.documentElement;
  try { toggle.checked = localStorage.getItem(BACKGROUND_IMAGES_KEY) !== 'off'; } catch {}
  root.toggleAttribute('data-background-images-off', !toggle.checked);
  toggle.addEventListener('change', () => {
    root.toggleAttribute('data-background-images-off', !toggle.checked);
    try {
      if (toggle.checked) localStorage.removeItem(BACKGROUND_IMAGES_KEY);
      else localStorage.setItem(BACKGROUND_IMAGES_KEY, 'off');
    } catch {}
  });
}
function openSettings({ focusApi = false } = {}) {
  const summary = state.modelSession.summary();
  $('model-select').value = summary.model;
  $('api-remember').checked = summary.remembered && summary.hasSessionKey;
  $('api-key-input').value = '';
  syncApiSummary();
  const dialog = $('settings-dialog');
  dialog.showModal();
  if (focusApi) $('api-key-input').focus();
  else dialog.scrollTop = 0;
}
function applyApiSettings() {
  try {
    if (!pageKeyAllowed(location)) throw new Error('页面密钥仅可在本机地址或 HTTPS 页面使用。');
    state.modelSession.apply({
      model: $('model-select').value,
      apiKey: $('api-key-input').value,
      remember: $('api-remember').checked
    });
    $('api-key-input').value = '';
    if ($('report-title').textContent === 'AI 复盘讲解') $('report-panel').hidden = true;
    syncApiSummary();
    setModelStatus('idle', `已应用 ${modelSummaryText()}，尚未测试；点击“应用并测试连接”验证。`);
    resetTrainingAiCaption();
    return true;
  } catch (error) { setModelStatus('error', `设置失败：${error.message}`, '设置失败'); return false; }
}
async function testApiConnection() {
  if (state.modelBusy || !applyApiSettings()) return;
  const modelSettings = state.modelSession.requestSettings();
  setModelBusy(true); setModelStatus('pending', `正在测试 ${modelSettings.model}，通常需要几秒…`);
  try { const result = await api('/api/model/test', { modelSettings }); setModelStatus('success', `${result.message}（${(result.elapsedMs / 1000).toFixed(1)} 秒）`); }
  catch (error) { setModelStatus('error', `连接失败：${error.message}`); }
  finally { setModelBusy(false); }
}
function prepareRouteArtwork(target) {
  if (document.documentElement.hasAttribute('data-background-images-off')) return;
  const image = document.createElement('img');
  if (!image.decode) return;
  const portrait = window.matchMedia?.('(orientation: portrait) and (max-width: 900px)').matches;
  const welcome = target.querySelector('.welcome-art');
  const cssImage = window.getComputedStyle(target).getPropertyValue(portrait ? '--module-portrait' : '--module-wide').trim();
  const source = welcome
    ? (portrait ? welcome.querySelector('source').srcset : welcome.querySelector('img').src)
    : /^url\("([^"]+)"\)$/.exec(cssImage)?.[1];
  if (!source) return;
  image.src = source;
  return new Promise(resolve => {
    // A slow image request should never hold up navigation indefinitely.
    const timeout = window.setTimeout(resolve, 180);
    const finish = () => { window.clearTimeout(timeout); resolve(); };
    void image.decode().then(finish, finish);
  });
}

function transitionToView(name, moveFocus, entryId) {
  if (routeChange?.name === name && routeChange.entryId === entryId) return;
  routeChange?.cancel?.();
  const change = { name, entryId };
  routeChange = change;
  const target = $(`view-${name}`);
  const render = () => {
    if (routeChange !== change) return false;
    view(name, moveFocus, entryId);
    return true;
  };
  const finish = () => { if (routeChange === change) routeChange = null; };
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!target.hidden || reducedMotion || (!document.startViewTransition && !target.animate)) {
    render();
    finish();
    return;
  }

  const artworkReady = prepareRouteArtwork(target);
  if (document.startViewTransition) {
    const animation = document.startViewTransition(async () => {
      await artworkReady;
      render();
    });
    change.cancel = () => animation.skipTransition();
    void animation.ready.catch(() => {});
    void animation.finished.then(finish, finish);
    return;
  }

  const fadeIn = () => {
    if (!render()) return;
    const mobile = window.matchMedia?.('(max-width: 900px)').matches;
    const animation = target.animate([
      { opacity: .72, translate: mobile || name === DEFAULT_APP_VIEW ? 'none' : '0 5px' },
      { opacity: 1, translate: 'none' }
    ], { duration: mobile ? 180 : 230, easing: 'ease-out' });
    change.cancel = () => animation.cancel();
    void animation.finished.then(finish, finish);
  };
  if (artworkReady) void artworkReady.then(fadeIn);
  else fadeIn();
}

function view(name, moveFocus = true, entryId) {
  const target = $(`view-${name}`);
  for (const node of document.querySelectorAll('.view')) node.hidden = node !== target;
  categoryNavigation.setCurrent(name);
  const heading = target.querySelector('h1');
  $('breadcrumb').textContent = name === 'training' ? '战术解题' : heading.textContent;
  let focusTarget = heading;
  if (name === 'training') {
    const puzzle = state.puzzles.find(item => item.id === entryId);
    $('training-picker').hidden = Boolean(puzzle);
    $('training-exercise').hidden = !puzzle;
    heading.textContent = puzzle?.title ?? '战术解题';
    if (puzzle) {
      if (state.current?.id !== puzzle.id) selectPuzzle(puzzle.id);
    } else {
      trainingPicker.layout();
    }
  }
  if (name === 'endgames') void onlineEndgames.load();
  if (name === 'games') {
    void games.show(entryId);
    if ($('game-picker').hasAttribute('inert')) focusTarget = $('game-picker-toggle');
  } else games.hide();
  if (name === 'mistakes') renderMistakes();
  if (moveFocus) {
    focusTarget.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }
}
function navigate(name, entryId) {
  const hash = name === 'training' && entryId ? `#training/${entryId}` : `#${name}`;
  if (location.hash !== hash) history.pushState(null, '', hash);
  transitionToView(name, true, entryId);
}
function openPuzzle(id) {
  if (state.current?.id === id) selectPuzzle(id);
  navigate('training', id);
}

export function syncViewFromUrl() {
  if (!categoryNavigation || !isAppPath(location.pathname)) return;
  const name = viewFromHash(location.hash) ?? DEFAULT_APP_VIEW;
  const id = trainingPuzzleFromHash(location.hash);
  const puzzle = state.puzzles.find(item => item.id === id);
  const exerciseHidden = !puzzle;
  const trainingChanged = name === 'training' && ($('training-exercise').hidden !== exerciseHidden
    || (puzzle && state.current?.id !== id));
  if (routeChange || $(`view-${name}`).hidden || trainingChanged) {
    void categoryNavigation.close();
    transitionToView(name, false, id);
  }
}

function visiblePuzzles(){return filterCurriculum(state.puzzles,state.course,state.theme);}
function renderCurriculum(preferredId) {
  const themes=[...new Set(filterCurriculum(state.puzzles,state.course).map(p=>p.theme))];
  if(state.theme!=='all'&&!themes.includes(state.theme))state.theme='all';
  $('theme-filter').replaceChildren(new Option('全部主题','all'),...themes.map(theme=>new Option(theme,theme)));
  $('theme-filter').value=state.theme;
  for(const node of document.querySelectorAll('[data-course]')){
    node.setAttribute('aria-pressed',String(node.dataset.course===state.course));
    node.textContent=`${{all:'全部',basic:'基础入门',endgame:'残局专题'}[node.dataset.course]} ${filterCurriculum(state.puzzles,node.dataset.course).length}`;
  }
  const puzzles=visiblePuzzles();
  $('puzzle-select').replaceChildren(...puzzles.map(puzzle=>new Option(puzzle.title,puzzle.id)));
  $('puzzle-select').value=state.current?.id||puzzles[0]?.id;
  trainingPicker.setPuzzles(puzzles, preferredId);
}
function renderVariation(line=[]){
  const active=state.current.goal==='forced-mate';$('variation-panel').hidden=!active;
  $('endgame-progress').textContent=state.solved?'✓ 绝杀完成':`红方已走 ${state.history.length} / ${state.current.maxRedMoves} 步`;
  $('move-history').replaceChildren(...line.map(item=>el('li',`${item.side}：${item.notation}（${item.move}）`)));
}
function selectPuzzle(id) {
  trainingBoard ??= mountTrainingBoard($('chessboard'), { onSquare: clickSquare, onCancel: cancelSelection });
  trainingWalkthroughView?.dispose(); trainingWalkthroughView = null;
  const puzzle = state.puzzles.find(item => item.id === id) || state.puzzles[0];
  const { board, turn } = parseFen(puzzle.fen);
  state.current = puzzle; state.board = board;
  state.positionFen = puzzle.fen;
  $('learner-reflection').value = '';
  $('reflection-details').open = false;
  state.selected = null; state.hints = 0; state.assisted = false; state.solved = false; state.pending = false; state.lastMove = null; state.hintMove = null; state.history=[]; state.generation++;
  if(!visiblePuzzles().some(item=>item.id===puzzle.id)){state.course=puzzle.course;state.theme='all';}
  renderCurriculum(puzzle.id);renderVariation();
  state.legal = generateLegalMoves(board, turn);
  $('puzzle-select').value = puzzle.id;
  $('objective').textContent = puzzle.objective;
  $('hint-list').replaceChildren(); $('hint-counter').textContent = '0 / 3'; $('hint-button').disabled = false;
  $('report-panel').hidden = true; $('engine-result').textContent = ''; $('turn-badge').textContent = '红方先行';
  $('turn-badge').classList.remove('complete');
  $('report-content').replaceChildren(); $('evidence-list').replaceChildren(); resetTrainingAiCaption();
  $('board-caption').textContent = puzzle.maxRedMoves ? '你执红，黑方自动应将' : '选子后点击落点';
  feedback(''); setPending(false); renderBoard();
  updateCoachFocus();
}
function renderBoard(motionMoves) {
  trainingBoard({ ...state, motionMoves });
  const selection = $('coordinate-selection');
  if (!state.selected) {
    selection.textContent = '点一枚棋子，查看它的位置。坐标始终以红方为基准。';
    return;
  }
  const [row, col] = state.selected, y = COORDINATE_SYSTEM.height - 1 - row;
  const square = `${COORDINATE_SYSTEM.files[col]}${y}`;
  selection.textContent = `${pieceName(state.board[row][col])}在 ${square}（x=${col}，y=${y}）。绿色标记表示合法落点。`;
}
function cancelSelection() {
  if (!state.selected || state.pending || state.solved) return;
  state.selected = null;
  renderBoard();
}
function setPending(value) {
  state.pending=value;
  $('chessboard').setAttribute('aria-disabled', String(value || state.solved));
  for(const id of ['lesson-button','hint-button','engine-button']) $(id).disabled=value || (id==='hint-button'&&(state.hints>=3||(state.solved&&state.current?.maxRedMoves))) || (id==='engine-button'&&!state.health.engine);
  refreshModelControls();
}
async function clickSquare(row,col) {
  if(state.pending||state.solved) return;
  const piece=state.board[row][col];
  if(pieceSide(piece)==='w') {state.selected=state.selected?.[0]===row&&state.selected?.[1]===col?null:[row,col];renderBoard();return;}
  if(!state.selected) {feedback('先选择一枚红方棋子。');return;}
  const move=moveToUci({from:state.selected,to:[row,col]}), id=state.current.id, gen=state.generation;
  setPending(true);
  feedback('正在核验这一步…');
  try {
    const report=await api('/api/attempt',{id,move,history:state.history}); if(gen!==state.generation)return;
    practiceLog.push({ puzzleId: id, move, history: [...state.history], assisted: state.assisted, hintsUsed: state.hints });
    practiceLog = practiceLog.slice(-16);
    await saveAttempt(id,report,state.assisted);if(gen!==state.generation)return;
    updateCoachFocus(report);
    if(report.correct){
      state.solved=report.complete??true;state.history=report.history||[];state.board=parseFen(report.nextFen).board;state.lastMove=report.opponentMove||move;state.selected=null;state.hintMove=null;
      state.positionFen = report.nextFen;
      state.legal=state.solved?[]:generateLegalMoves(state.board,'w');
      feedback(`${report.message}${state.solved?(state.assisted?' 本次为提示后完成。':' 本次为独立完成。'):''}`,'success');
      $('board-caption').textContent=report.opponentMove?`红：${report.notation} · 黑：${report.opponentNotation}`:`已走：${report.notation}（${move}）`;
      $('turn-badge').textContent=state.solved?'目标完成':`红方第 ${state.history.length+1} 步`;
      $('turn-badge').classList.toggle('complete', state.solved);
      if(!state.solved){state.hints=0;$('hint-list').replaceChildren();$('hint-counter').textContent='0 / 3';$('report-panel').hidden=true;trainingWalkthroughView?.dispose();trainingWalkthroughView=null;$('report-content').replaceChildren();$('evidence-list').replaceChildren();resetTrainingAiCaption();}
      renderBoard(report.opponentMove ? [move, report.opponentMove] : [move]);renderVariation(report.line);if(state.solved)showReport({...report,source:'lesson'});
    }
    else {feedback(report.message,'error');state.selected=null;renderBoard();}
  } catch(error){if(gen===state.generation)feedback(error.message,'error');}
  finally{if(gen===state.generation)setPending(false);}
}
function renderReplayEvidence(fen, label) {
  const {board,turn} = parseFen(fen), side = turn === 'w' ? '红方' : '黑方';
  const legalCount = generateLegalMoves(board,turn).length, outcome = gameStatus(board,turn);
  const verdict = outcome.state === 'playing' ? (outcome.reason === '将军' ? `${side}正在被将军，需先应将。` : '对局进行中，当前行棋方未被将军。') : `${outcome.state === 'red_win' ? '红胜' : '黑胜'}：${outcome.reason}。`;
  const facts = [['回放位置',label],['当前行棋方',side],['合法走法',`${side}有 ${legalCount} 个合法走法。`],['局面判定',verdict]];
  $('evidence-list').replaceChildren(...facts.map(([title,text]) => {const node=el('div',undefined,'evidence-item');node.append(el('b',title),document.createTextNode(text));return node;}));
}
function showReport(report) {
  trainingWalkthroughView?.dispose(); trainingWalkthroughView = null;
  const isModel=report.source==='model';
  $('report-panel').hidden=false;$('report-title').textContent=isModel?'AI 复盘讲解':'本地解法回放';
  $('report-source').textContent=isModel?`模型 · ${report.model}`:'本地核验';
  const content=$('report-content');content.replaceChildren();
  $('engine-result').textContent='';
  if(report.engineWarning)content.append(el('p',report.engineWarning,'caption'));
  if(report.message&&report.source==='lesson-fallback')content.append(el('p',report.message));
  const lesson=report.source==='lesson-fallback'?report.lesson:report;
  if(isModel){content.append(el('p',report.observation),el('p',report.reason),el('p',`再想一想：${report.practice}`),el('p',`引用：${report.evidenceIds.join('、')} · ${report.semanticReview}`,'caption'));}
  const walkthrough = isModel ? report.walkthrough : lesson.walkthrough;
  $('evidence-list').replaceChildren();
  if (walkthrough) {
    const root = el('div'); content.append(root);
    trainingWalkthroughView = mountWalkthrough(root, walkthrough, { api, canUseModel, modelSettings: () => state.modelSession.requestSettings(), modelBusy: () => state.modelBusy, setModelBusy, setModelStatus, onBoardPosition: renderReplayEvidence });
  }
  if (lesson.evidence?.length) {
    const original = el('details',undefined,'original-evidence');
    original.append(el('summary','本次请求的原始核验资料（不随回放切换）'));
    for (const item of lesson.evidence) original.append(el('p',`${item.id} · ${item.text}`,'caption'));
    content.append(original);
  }
}
function nextPuzzle() {
  const puzzles = visiblePuzzles();
  const index = puzzles.findIndex(item => item.id === state.current?.id);
  if (puzzles.length) openPuzzle(puzzles[(index + 1) % puzzles.length].id);
}
async function hint(){if(state.hints>=3||state.pending)return;const gen=state.generation,id=state.current.id;setPending(true);try{const result=await api('/api/hint',{id,level:state.hints+1,history:state.history});if(gen!==state.generation)return;state.hints=result.level;const item=el('li');item.append(el('small',`提示 ${result.level}`),document.createTextNode(result.text));$('hint-list').append(item);$('hint-counter').textContent=`${state.hints} / 3`;state.assisted=true;state.hintMove=result.move;renderBoard();}catch(error){toast(error.message);}finally{if(gen===state.generation)setPending(false);}}
async function lesson() {
  const gen = state.generation;
  setPending(true);
  try {
    const result = await api('/api/lesson', { id: state.current.id, move: state.solved ? state.lastMove : null, history: state.history });
    if (gen !== state.generation) return;
    showReport(result);
    state.assisted = true;
    state.hintMove = state.solved ? null : result.move;
    renderBoard();
    if (!$('view-training').hidden && !document.querySelector('dialog[open]')) {
      const title = $('report-title');
      if (window.matchMedia?.('(min-width: 901px)').matches) {
        title.focus({ preventScroll: true });
        $('report-panel').scrollIntoView({ block: 'start', behavior: 'instant' });
      } else title.focus();
    }
  } catch (error) {
    toast(error.message);
  } finally {
    if (gen === state.generation) setPending(false);
  }
}
async function aiCoach() {
  if (state.modelBusy) return;
  if (!canUseModel()) { openApiDialog(); return; }
  const gen = state.generation, modelSettings = state.modelSession.requestSettings();
  setModelBusy(true); setPending(true);
  trainingWalkthroughView?.dispose(); trainingWalkthroughView = null;
  $('report-panel').hidden = true;
  $('report-content').replaceChildren(); $('evidence-list').replaceChildren();
  $('ai-caption').textContent = `正在调用 ${modelSettings.model} 并校验输出…`;
  setModelStatus('pending', `讲解调用中：${modelSettings.model} · ${state.current.title}`);
  try {
    const report = await api('/api/coach', { id: state.current.id, move: state.solved ? state.lastMove : null, modelSettings, history:state.history });
    if (gen !== state.generation) return;
    if (report.source === 'model') {
      showReport(report);
      state.assisted = true;
      const message = `讲解已显示：${report.model} · ${(report.elapsedMs / 1000).toFixed(1)} 秒。${report.validationWarnings?.length?'有 '+report.validationWarnings.length+' 项一致性提醒，不影响查看。':''}${report.engineWarning || ''}`;
      $('ai-caption').textContent = message; setModelStatus(report.validationWarnings?.length?'warning':'success', message);
    } else {
      const message = `讲解调用失败：${report.message || '输出格式不完整，请重试。'} 本次未自动展示答案，可继续作答或手动查看本地解法。`;
      $('ai-caption').textContent = message; setModelStatus('error', message);
    }
  } catch (error) {
    if (gen === state.generation) { $('ai-caption').textContent = `讲解调用失败：${error.message}`; setModelStatus('error', `讲解调用失败：${error.message}`); }
  } finally { setModelBusy(false); if (gen === state.generation) setPending(false); }
}
async function engine(){const gen=state.generation;setPending(true);$('engine-result').textContent='正在分析当前训练局面…';try{const report=await api('/api/engine',{id:state.current.id,history:state.history});if(gen!==state.generation)return;const score=report.score?`${report.score.type==='mate'?'引擎胜负距离':'搜索评分'} ${report.score.value}`:'';const outcome=report.immediateOutcome?.reason?`；该推荐走后规则判定：${report.immediateOutcome.reason}`:'';$('engine-result').textContent=`推荐 ${report.bestMove} · 深度 ${report.depth||'—'} · ${score}（训练局面行棋方视角）${outcome}。不作为本题唯一判题标准；引擎胜负距离可能包含困毙。`;}catch(error){if(gen===state.generation)$('engine-result').textContent=error.message;}finally{if(gen===state.generation)setPending(false);}}
function renderMistakes() {
  const root = $('mistake-list');
  root.replaceChildren();
  const list = state.puzzles.filter(puzzle => state.records[puzzle.id]?.mistakes > 0);
  if (!list.length) {
    const empty = el('div', undefined, 'empty-state');
    empty.append(el('span', '◉', 'empty-icon'), el('h2', '这里还没有错题'),
      el('p', '去做几道练习。做错的题会留在这里，方便回来再想一遍。'));
    const button = el('button', '开始练习 →', 'button primary');
    button.onclick = () => navigate('training');
    empty.append(button);
    root.append(empty);
    return;
  }
  for (const puzzle of list) {
    const record = state.records[puzzle.id];
    const card = el('article', undefined, 'item-card');
    const heading = el('header', undefined, 'mistake-heading');
    const status = el('p', record.resolved ? '✓ 已重新完成' : '待重练', 'eyebrow mistake-status');
    status.dataset.resolved = String(record.resolved === true);
    heading.append(el('h2', puzzle.title), status);
    const learningRecord = `尝试 ${record.attempts} 次 · 未完成目标 ${record.mistakes} 次${record.independent ? ' · 曾独立完成' : ''}`;
    const button = el('button', '再练一次 →', 'button secondary entry-action');
    button.onclick = () => openPuzzle(puzzle.id);
    card.append(heading, el('p', puzzle.objective, 'mistake-objective'),
      el('p', learningRecord, 'caption mistake-record'), button);
    root.append(card);
  }
}

function renderKnowledge(){for(const item of state.knowledge){const card=el('article',undefined,'item-card');card.append(el('h2',item.title),el('p',item.text,'rule-text'),el('p',item.scope,'caption rule-scope'));const link=el('a','规则实现与出处 ↗','caption');link.href=item.source;link.target='_blank';link.rel='noreferrer';card.append(link);const p=state.puzzles.find(p=>p.knowledge.includes(item.id));if(p){const btn=el('button','用一道题练习 →','button secondary entry-action');btn.onclick=()=>openPuzzle(p.id);card.append(el('br'),btn);}$('knowledge-list').append(card);}}
function download(data,filename){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=el('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function init(){try{
  const [health,puzzles,knowledge]=await Promise.all([api('/api/health'),api('/api/puzzles'),api('/api/knowledge')]);state.health=health;state.modelSession=createModelSession({ storageProvider: pageKeyAllowed(location) ? () => window.localStorage : undefined });state.puzzles=puzzles.puzzles;state.knowledge=knowledge.knowledge;await loadRecords();
  initLearnerProfile();
  const modelSummary = state.modelSession.summary();
  $('model-select').value = modelSummary.model;
  $('api-remember').checked = modelSummary.remembered;
  $('engine-status').textContent=health.engine?'Pikafish 已就绪':'引擎未配置';$('engine-status').className=health.engine?'ready':'offline';
  resetTrainingAiCaption();
  syncApiSummary();
  setModelStatus('idle', canUseModel() ? '已恢复本浏览器记住的 API 设置。' : '请在「通用设置」中配置 API Key。');
  $('settings-status').dataset.state = health.engine ? 'ready' : 'offline';
  $('settings-status').textContent=`${health.engine?'引擎文件已就绪':'引擎文件未就绪'}`;
  trainingPicker = mountInkPicker({ onOpen: openPuzzle });
  trainingPicker.setRecords(state.records);
  for (const node of document.querySelectorAll('[data-course]')) node.onclick = () => {
    state.course = node.dataset.course;
    state.theme = 'all';
    renderCurriculum();
  };
  $('theme-filter').onchange = event => {
    state.theme = event.target.value;
    renderCurriculum();
  };
  renderCurriculum();
  renderKnowledge();
  const model = { api, canUseModel, modelSettings: () => state.modelSession.requestSettings(), modelBusy: () => state.modelBusy, setModelBusy, setModelStatus, openApiDialog: () => openSettings({ focusApi: true }) };
  games = mountGames(model, { onDelete(id) {
    onlineEndgames?.forgetGame(id);
    importLab?.forgetGame(id);
  }, openImport: () => navigate('import'), openCoachStyles: () => navigate('coach') });
  onlineEndgames = mountOnlineEndgames({ api, saveGame: games.saveGame, openGame: id => navigate('games', id) });
  mountGameLayout();
  importLab = mountImportLab({
    ...model, exampleFens: puzzles.importExamples,
    saveGame: games.saveGame, openGame: id => navigate('games', id)
  });
  categoryNavigation = mountCategoryNavigation(navigate);
  document.querySelector('.brand').onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(DEFAULT_APP_VIEW);
  };
  $('training-back').onclick=()=>navigate('training');
  $('puzzle-select').onchange=event=>openPuzzle(event.target.value);$('next-top').onclick=nextPuzzle;$('reset-button').onclick=()=>selectPuzzle(state.current.id);$('hint-button').onclick=hint;$('lesson-button').onclick=lesson;$('ai-button').onclick=aiCoach;$('engine-button').onclick=engine;
  $('next-button').onclick = nextPuzzle;
  $('flip-button').onclick = () => {
    state.flipped = !state.flipped;
    $('flip-button').setAttribute('aria-pressed', String(state.flipped));
    renderBoard();
  };
  $('export-board-state').onclick = () => download({ app: 'qili-study', coordinates: COORDINATE_SYSTEM, board: serializeBoard(state.positionFen) }, '墨弈-结构化棋盘.json');
  $('settings-button').onclick = () => openSettings();
  $('apply-api-button').onclick=()=>{if(!state.modelBusy)applyApiSettings();};
  $('test-api-button').onclick=testApiConnection;
  $('clear-api-button').onclick = () => {
    let clearError;
    try { state.modelSession.clear(); }
    catch (error) { clearError = error; }
    $('api-key-input').value = '';
    $('api-remember').checked = false;
    syncApiSummary();
    if($('report-title').textContent==='AI 复盘讲解')$('report-panel').hidden=true;
    if (clearError) setModelStatus('error', '当前页面的模型调用已停用。' + clearError.message);
    else setModelStatus('idle', '已清除密钥，模型调用已停用。');
    $('ai-caption').textContent='模型调用已停用，请重新设置 API。';
  };
  for(const id of ['api-key-input','model-select','api-remember'])$(id).addEventListener('input',()=>{$('api-test-status').dataset.state='idle';$('api-test-status').textContent='设置已修改，尚未应用或测试。';});
  $('settings-dialog').addEventListener('close',()=>{$('api-key-input').value='';});
  $('engine-status').onclick = $('settings-button').onclick;
  $('export-button').onclick=async()=>{try{await refreshRecords();download({app:'qili-study',version:1,exportedAt:new Date().toISOString(),records:state.records},'墨弈-学习记录.json');}catch{toast('记录读取失败，请刷新页面后重试导出。');}};
  $('import-file').onchange=async event=>{const file=event.target.files[0];if(!file)return;try{if(file.size>100000)throw new Error('记录文件不能超过 100 KB。');const data=JSON.parse(await file.text());if(data.app!=='qili-study'||data.version!==1)throw new Error('这不是受支持的墨弈记录。');const imported=sanitizeRecords(data.records);if(!confirm('将导入记录合并到本机；同一题以导入记录为准。是否继续？'))return;if(learningStore){await learningStore.importRecords(imported);await refreshRecords();signalRecordsChanged();$('data-status').textContent='记录已导入并保存。';}else{state.records={...state.records,...imported};updateStats();$('data-status').textContent='记录已导入当前页面，持久保存不可用，请保留导出备份。';}}catch(error){$('data-status').textContent=error.message;}finally{event.target.value='';}};
  view(viewFromHash(location.hash) ?? DEFAULT_APP_VIEW, false, trainingPuzzleFromHash(location.hash));
  refreshModelControls();
  window.addEventListener('popstate', syncViewFromUrl);
  window.addEventListener('hashchange', syncViewFromUrl);
}catch(error){feedback(`初始化失败：${error.message}`,'error');toast('加载失败，请确认本地服务正在运行并刷新页面。');}
finally { document.documentElement.classList.remove('route-pending'); }
}
mountBackgroundPreference();
init();
