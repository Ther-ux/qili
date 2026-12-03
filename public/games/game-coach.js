import { loadCoachStyles } from '../coach/coach-styles.js';
import { parseFen } from '../vendor/xiangqi.js';
import { analysisConclusion } from './game-analysis.js';

const $ = id => document.getElementById(id);
const uuid = () => window.crypto.randomUUID?.() ?? window.crypto.getRandomValues(new Uint32Array(4)).join('-');
const sideName = side => side === 'w' ? '红方' : '黑方';
const label = board => (board.ply ? '第 ' + board.ply + ' 手后' : '起始局面') +
  ' · ' + sideName(parseFen(board.fen).turn) + '行棋 · 我执' + sideName(board.mySide);

const positionKey = board => [board.baseFen, board.moves.join(' '), board.fen, board.ply, board.mySide].join('|');

function snapshot(game, line) {
  const last = line.moves[line.cursor - 1];
  return {
    fen: game.currentFen, baseFen: line.baseFen, incompleteHistory: Boolean(line.baseLastMove),
    moves: line.moves.slice(0, line.cursor).map(step => step.move), ply: line.cursor,
    ...(last && { lastNotation: last.notation }),
    mySide: game.playerSide ?? parseFen(game.initialFen).turn, revision: game.revision
  };
}

export function relatedHistory(entries, board) {
  const completed = entries.filter(item => item.answer);
  const matchesBranch = ({ board: previous }) => previous.baseFen === board.baseFen &&
    previous.moves.length === previous.ply && previous.ply <= board.ply &&
    previous.moves.every((move, index) => move === board.moves[index]);
  const recent = completed.slice(-4);
  const anchor = board.range?.from ?? board.ply;
  const older = completed.slice(0, -4).filter(matchesBranch)
    .sort((a, b) => Math.abs(a.board.ply - anchor) - Math.abs(b.board.ply - anchor)).slice(0, 2);
  return completed.filter(item => recent.includes(item) || older.includes(item)).map(item => ({
    action: item.action, question: item.question?.slice(0, 360),
    answer: item.answer.slice(0, recent.includes(item) ? 700 : 220),
    fen: item.board.fen, ply: item.board.ply, reportFen: item.shared?.fen, sameBranch: matchesBranch(item)
  }));
}

function readableError(error) {
  const timeout = '等待教练回复超时了，请重试。';
  const response = '教练的回复没能完整显示，请重试。';
  const messages = {
    REQUEST_TIMEOUT: timeout, MODEL_TIMEOUT: timeout, MODEL_REQUEST_TIMEOUT: timeout, MODEL_HTTP_408: timeout,
    REQUEST_NETWORK: '连不上棋理学伴服务，请确认程序仍在运行后重试。',
    MODEL_NETWORK: '连不上 DeepSeek，请检查网络后重试。',
    MODEL_KEY_REQUIRED: '请先在「连接与数据设置」填写并应用 DeepSeek API Key。',
    MODEL_KEY_INVALID: '密钥格式有误，请在「连接与数据设置」检查并重新应用。',
    MODEL_HTTP_401: 'DeepSeek 拒绝了这枚密钥，请在「连接与数据设置」换一枚有效密钥。',
    MODEL_HTTP_402: 'DeepSeek 账户余额不足，请充值后重试。',
    MODEL_HTTP_403: '这枚密钥没有使用所选模型的权限，请检查账户或切换模型。',
    MODEL_HTTP_404: 'DeepSeek 找不到所选模型，请在「连接与数据设置」切换模型。',
    MODEL_HTTP_429: 'DeepSeek 暂时接不过来，请稍等再试。',
    MODEL_BUSY: '模型正在处理另一个请求，请稍等再试。',
    MODEL_GAME_RESPONSE_INVALID: response, MODEL_RESPONSE_INVALID: response,
    MODEL_GAME_RESPONSE_EMPTY: 'DeepSeek 返回了空白讲解，请稍后再试。',
    MODEL_GAME_RESPONSE_TRUNCATED: 'DeepSeek 的讲解超出了回复长度。请重试，或分几次提问。',
    MODEL_GAME_RESPONSE_FILTERED: 'DeepSeek 没有返回这条讲解。请换一种问法再试。',
    MODEL_GAME_RESPONSE_BUSY: 'DeepSeek 暂时无法完成讲解，请稍后再试。',
    COACH_CONFLICT: '这局教练对话已在另一个页面更新，请刷新后继续。',
    COACH_STORAGE: '浏览器未能保存教练对话，请检查存储空间后重试。'
  };
  return messages[error.code] ?? (error.status === 429 ? '当前请求太多，请稍等再试。'
    : error.status === 400 ? error.message
    : error.status === 413 ? '本次发送的内容太长，请缩短问题后再试。'
    : '教练暂时没有收到可显示的回复，请稍后重试。');
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function answerBody(text) {
  const body = node('p', '', 'game-coach-answer');
  const blocks = text.split(/(\r?\n(?:[^\S\r\n]*\r?\n)+)/);
  blocks.forEach((block, index) => body.append(index % 2 ? block : node('span', block)));
  return body;
}

function answerSections(entry) {
  if (entry.summary) return { summary: entry.summary, details: entry.details };

  const answer = entry.answer;
  const labeled = answer.match(/^简答[：:]\s*(\S[\s\S]*?)(?:\r?\n关键着法[：:]\s*(\S[\s\S]*))?$/u);
  if (labeled) return { summary: labeled[1].trim(), details: labeled[2]?.trim() };
  if (entry.verdict) return { summary: entry.verdict, details: answer === entry.verdict ? '' : answer };

  // Quote existing headings verbatim. An unstructured reply is never shortened by guessing.
  const phases = answer.split(/\r?\n/).map(line => line.trim()).filter(line =>
    /^第[一二三四五六七八九十\d]+段[（(][^）)]+[）)]\s*[：:]\s*\S.{0,70}$/u.test(line));
  if (phases.length >= 2) return { points: phases.slice(0, 3), details: answer };
  return answer.length <= 140 && !answer.includes('\n')
    ? { summary: answer } : { details: answer };
}

function appendAnswer(article, entry, expanded) {
  const { summary, points, details } = answerSections(entry);
  const reply = node('div', '', 'game-coach-reply');
  const desktop = node('div', '', 'game-coach-reply-desktop');
  if (entry.question) desktop.append(node('p', '教练回答', 'game-coach-reply-label'));
  if (summary) desktop.append(answerBody(summary));
  if (points) {
    const overview = node('ul', '', 'game-coach-overview');
    overview.append(...points.map(point => node('li', point)));
    desktop.append(overview);
  }

  const anchor = entry.board.ply ? '第 ' + entry.board.ply + ' 手后' : '起始局面';
  const range = entry.board.range;
  const selection = range ? '第 ' + range.from + '–' + range.to + ' 手' : '';
  const origin = node('p', selection || anchor, 'caption game-coach-origin');
  origin.dataset.replyPosition = positionKey(entry.board);
  origin.dataset.anchor = anchor;
  origin.dataset.selection = selection;
  origin.dataset.endsAtAnchor = String(range?.to === entry.board.ply);
  desktop.append(origin);

  if (details || entry.engineWarning || entry.shared) {
    const detail = node('details', '', 'game-coach-reply-detail');
    detail.dataset.entryId = entry.id;
    detail.open = expanded.has(entry.id);
    detail.append(node('summary', '查看详细讲解'));
    const turn = parseFen(entry.board.fen).turn;
    const last = entry.board.lastNotation || entry.board.moves.at(-1);
    const context = sideName(turn) + '行棋 · 我执' + sideName(entry.board.mySide);
    detail.append(node('p', context + (last ? ' · 最后一手 ' + sideName(turn === 'w' ? 'b' : 'w') +
      ' ' + last : ''), 'caption'));
    if (entry.shared) detail.append(node('p', '共享报告基于' + label(entry.shared) +
      (entry.shared.fen !== entry.board.fen ? ' · 与发送时棋盘不同' : ''), 'caption'));
    if (entry.engineWarning) detail.append(node('p', entry.engineWarning, 'caption'));
    if (details) detail.append(answerBody(details));
    desktop.append(detail);
  }

  const original = answerBody(entry.answer);
  original.classList.add('game-coach-reply-original');
  reply.append(desktop, original);
  article.append(reply);
}

function storedAnswer({ answer, summary, details }) {
  return { answer, ...(summary && { summary, details }) };
}

export function mountGameCoach({ api, modelBusy, canUseModel, modelSettings, setModelBusy, setModelStatus, openApiDialog, openCoachStyles, store, isWriting, canAnalyze, stopOpponent, onRefresh }) {
  let game = null, line = null, picker = null;
  const sessions = new Map(), drafts = new Map(), notices = new Map();
  const ranges = new Map();
  const fromInput = $('game-range-from'), toInput = $('game-range-to');
  const selectedRange = $('game-selected-range');
  const running = new Map(), loading = new Map();
  const start = $('game-coach-start');
  const dialog = $('game-coach-picker');
  const question = $('game-coach-question');
  const content = $('game-coach-content');

  function refresh() {
    const id = game?.id;
    const session = sessions.get(id);
    const ready = sessions.has(id) && !loading.has(id) && !isWriting() && !running.has(id) && !modelBusy() && canAnalyze();
    const cursor = line?.cursor ?? 0;
    $('game-range').hidden = !cursor;
    $('game-range').querySelector('button').disabled = !ready;
    fromInput.max = toInput.max = String(cursor);
    const range = ranges.get(id);
    selectedRange.hidden = !range;
    selectedRange.querySelector('span').textContent = range ? '所选棋谱 · 第 ' + range.from + ' 至 ' + range.to + ' 手' : '';
    start.disabled = !ready;
    start.textContent = session ? '重新启动教练分析' : '启动教练讲解';
    start.setAttribute('aria-busy', String(running.has(id)));
    $('game-coach-report').hidden = !session;
    $('game-coach-send').disabled = !ready || !question.value.trim();
    for (const button of content.querySelectorAll('button')) button.disabled = !ready;
    const context = $('game-coach-context');
    context.hidden = !session;
    const board = session && game && line ? snapshot(game, line) : null;
    const lastMove = board && line.moves[line.cursor - 1];
    const description = board ? '当前棋盘 · ' + label(board) +
      (lastMove ? ' · 最后一手 ' + sideName(lastMove.side) + ' ' + lastMove.notation : '') + ' · ' + session.style.name : '';
    if (context.textContent !== description) context.textContent = description;
    if (board) {
      const currentKey = positionKey(board);
      for (const marker of content.querySelectorAll('[data-position-key]')) {
        marker.hidden = marker.dataset.positionKey === currentKey;
      }
      for (const origin of content.querySelectorAll('[data-reply-position]')) {
        const { replyPosition, anchor, selection, endsAtAnchor } = origin.dataset;
        const label = replyPosition === currentKey ? selection || anchor :
          endsAtAnchor === 'true' ? selection + ' · 原讲解局面' :
          '讲解基于' + anchor + (selection ? ' · ' + selection : '');
        if (origin.textContent !== label) origin.textContent = label;
      }
    }
    const notice = notices.get(id);
    $('game-coach-status').textContent = loading.has(id) ? '正在读取本局教练对话…'
      : canAnalyze() ? notice?.text ?? '' : '悔棋回到上一手后，可请教练讲解落子前的局面。';
    $('game-coach-status').dataset.state = loading.has(id) ? 'pending' : notice?.state ?? 'idle';
    onRefresh();
  }

  function render() {
    const id = game?.id;
    const session = sessions.get(id);
    const expanded = new Set(Array.from(content.querySelectorAll('details[open]'), detail => detail.dataset.entryId));
    content.replaceChildren();
    for (const entry of session?.entries ?? []) {
      const article = node('article', '', 'game-coach-message');
      article.dataset.action = entry.action;
      const title = entry.action === 'start' ? session.style.name + ' · 首次讲解'
        : entry.action === 'share' ? '已发送局面分析' : '你的问题';
      const earlier = node('span', ' · 原讲解局面');
      earlier.dataset.positionKey = positionKey(entry.board);
      const position = node('p', label(entry.board), 'caption game-coach-compact-meta');
      position.append(earlier);
      article.append(node('strong', title), position);
      if (entry.board.range) article.append(node('p', '选段 · 第 ' + entry.board.range.from + ' 至 ' + entry.board.range.to + ' 手', 'caption game-coach-compact-meta'));
      if (entry.question) article.append(node('p', entry.question, 'game-coach-question-text'));
      if (entry.shared) {
        article.append(node('p', '报告基于' + label(entry.shared) +
          (entry.shared.fen !== entry.board.fen ? ' · 与发送时棋盘不同' : ''), 'caption game-coach-compact-meta'));
      }
      if (entry.verdict) article.append(node('p', entry.verdict, 'game-coach-verdict'), node('p', entry.engineWarning, 'caption game-coach-compact-meta'));
      if (entry.answer) appendAnswer(article, entry, expanded);
      else if (running.get(id) !== entry.id) {
        article.append(node('p', entry.error || '这条消息还没有收到回复。', 'caption'));
        const retry = node('button', '在原提问局面重试', 'text-button');
        retry.type = 'button';
        retry.onclick = () => send(entry, true);
        article.append(retry);
      } else article.append(node('p', '正在等待教练回复…', 'caption'));
      content.append(article);
    }
    refresh();
  }

  async function setGame(next, nextLine, reset = false) {
    const changed = next?.id !== game?.id;
    game = next;
    line = nextLine;
    const range = ranges.get(game?.id);
    if (range && (reset || range.baseFen !== line?.baseFen || range.to > line.cursor ||
        range.path !== line.moves.slice(0, range.to).map(item => item.move).join(' '))) ranges.delete(game.id);
    if (changed || toInput.dataset.cursor !== String(line?.cursor)) {
      fromInput.value = '1';
      toInput.value = String(line?.cursor || '');
      toInput.dataset.cursor = String(line?.cursor);
      toInput.setCustomValidity('');
    }
    if (changed) {
      if (dialog.open) dialog.close();
      question.value = drafts.get(game?.id) ?? '';
    }
    if (reset) {
      loading.delete(game.id);
      running.delete(game.id);
      sessions.set(game.id, null);
      notices.delete(game.id);
      drafts.delete(game.id);
      question.value = '';
      render();
    } else if (changed && game && !running.has(game.id)) {
      const id = game.id;
      const request = store.readCoach(id);
      loading.set(id, request);
      render();
      try {
        const session = await request;
        if (loading.get(id) === request) sessions.set(id, session);
      } catch {
        if (loading.get(id) === request) notices.set(id, { text: '无法读取本局教练对话，请检查浏览器存储后重新打开对局。', state: 'error' });
      } finally {
        if (loading.get(id) === request) loading.delete(id);
        if (game?.id === id) render();
      }
    } else if (changed) render();
    else refresh();
  }

  async function save(id, previous, session, generation) {
    let saved;
    try { saved = await store.writeCoach(id, previous, session, generation); }
    catch (error) {
      if (error.code === 'COACH_CONFLICT') throw error;
      throw Object.assign(new Error(), { code: 'COACH_STORAGE' });
    }
    sessions.set(id, saved);
    if (game?.id === id) render();
    return saved;
  }

  function setNotice(id, text = '', state = 'idle') {
    notices.set(id, { text, state });
    refresh();
  }

  function ensureConnection(id) {
    if (canUseModel()) return true;
    setNotice(id, readableError({ code: 'MODEL_KEY_REQUIRED' }), 'error');
    openApiDialog();
    return false;
  }

  function openPicker(shared = null) {
    const id = game?.id;
    if (start.disabled || !id) return;
    stopOpponent();
    let styles = [];
    let message = '';
    try { styles = loadCoachStyles(); }
    catch { message = '无法读取已保存的教练，请检查浏览器存储后重试。'; }
    picker = { id, shared, styles };
    $('game-coach-style').replaceChildren(...styles.map(style => new Option(style.name, style.id)));
    $('game-coach-style').value = styles.find(item => item.id === sessions.get(id)?.style.id)?.id ?? styles[0]?.id ?? '';
    $('game-coach-style').disabled = !styles.length;
    $('game-coach-picker-submit').disabled = !styles.length;
    $('game-coach-picker-note').textContent = message || (styles.length
      ? '讲解将使用确认时的棋盘。棋盘、问题和风格偏好会发送给 DeepSeek。'
      : '请先在「定制专属教练」保存一位教练。');
    $('game-coach-picker-submit').textContent = sessions.get(id) ? '继续重新启动' : '开始讲解';
    dialog.showModal();
  }

  async function request(id, entry, task, recordFailure) {
    running.set(id, entry.id);
    setNotice(id, entry.action === 'start' ? '正在核验棋盘并生成首次讲解…' : '正在等待教练回复…', 'pending');
    setModelBusy(true);
    setModelStatus('pending', '教练请求正在处理…');
    try {
      await task();
      if (running.get(id) !== entry.id) return false;
      setNotice(id);
      setModelStatus('success', '已收到教练回复。');
      return true;
    } catch (error) {
      if (running.get(id) !== entry.id) { setModelStatus('idle', ''); return false; }
      let message = readableError(error);
      if (recordFailure && !['COACH_STORAGE', 'COACH_CONFLICT'].includes(error.code)) {
        try { if (await recordFailure(message)) message += ' 原消息已保留。'; }
        catch (failure) { message = readableError(failure); }
      }
      if (running.get(id) !== entry.id) { setModelStatus('idle', ''); return false; }
      setNotice(id, message, 'error');
      setModelStatus('error', message);
      return false;
    } finally {
      running.delete(id);
      setModelBusy(false);
      if (game?.id === id) render();
    }
  }

  function ask(entry, session, changes = []) {
    return api('/api/games/coach', {
      action: entry.action, board: entry.board, question: entry.question, shared: entry.shared?.report,
      style: session.style, start: session.entries.length ? {
        fen: session.entries[0].board.fen, ply: session.entries[0].board.ply
      } : null,
      history: entry.action === 'start' ? [] : relatedHistory(session.entries, entry.board),
      previousShare: session.entries.findLast(item => item.shared && item.answer)?.shared.report,
      changes, modelSettings: modelSettings()
    });
  }

  async function begin(style, shared) {
    const id = game.id;
    const previous = sessions.get(id);
    if (!ensureConnection(id)) return;
    if (previous && (!window.confirm('重新启动会直接删除本局原有的教练对话。继续吗？') ||
        !window.confirm('确认删除旧对话，并以当前棋盘开始新讲解？'))) return;
    stopOpponent();
    const generation = game.coachGeneration ?? 0;
    const entry = { id: uuid(), action: 'start', board: snapshot(game, line) };
    const session = { id: uuid(), style, entries: [entry] };
    const started = await request(id, entry, async () => {
      if (previous) {
        await save(id, previous, null, generation);
        drafts.delete(id);
        ranges.delete(id);
        if (game?.id === id) question.value = '';
      }
      if (running.get(id) !== entry.id) return;
      const result = await ask(entry, session);
      Object.assign(entry, storedAnswer(result));
      entry.verdict = analysisConclusion(result.report, entry.board.mySide);
      entry.engineWarning = result.report.engineWarning;
      await save(id, null, session, generation);
    });
    if (started && shared && game?.id === id && sessions.get(id)?.id === session.id) await send({ action: 'share', shared });
  }

  function send(message, retry = false) {
    const id = game?.id;
    const previous = sessions.get(id);
    if (!previous || start.disabled) return;
    stopOpponent();
    if (!ensureConnection(id)) return;
    const generation = game.coachGeneration ?? 0;
    const entry = retry ? { ...message, error: '' } : { ...message, id: uuid(), board: snapshot(game, line) };
    const range = ranges.get(id);
    if (!retry && message.action === 'question' && range) entry.board.range = { from: range.from, to: range.to };
    entry.changes = retry ? entry.changes : (game.coachEvents ?? [])
      .filter(event => event.revision > (previous.entries.findLast(item => item.answer)?.board.revision ?? -1)).slice(-12);
    const entries = retry ? previous.entries.map(item => item.id === entry.id ? entry : item) : [...previous.entries, entry];
    let waiting;
    const replaceEntry = details => save(id, waiting, { ...waiting, entries: waiting.entries.map(item =>
      item.id === entry.id ? { ...item, ...details } : item) }, generation);
    return request(id, entry, async () => {
      waiting = await save(id, previous, { ...previous, entries }, generation);
      if (!retry && message.action === 'question' && drafts.get(id) === message.question) {
        drafts.delete(id);
        if (game?.id === id) question.value = '';
      }
      if (running.get(id) !== entry.id) return;
      const history = retry ? previous.entries.slice(0, entries.indexOf(entry)) : previous.entries;
      const result = await ask(entry, { ...previous, entries: history }, entry.changes);
      await replaceEntry(storedAnswer(result));
    }, error => waiting && replaceEntry({ error }));
  }

  selectedRange.querySelector('button').onclick = () => { ranges.delete(game?.id); refresh(); };
  fromInput.oninput = toInput.oninput = () => toInput.setCustomValidity('');
  const revealCoach = () => document.dispatchEvent(new window.Event('game-reveal-coach'));
  $('game-range').onsubmit = event => {
    event.preventDefault();
    const from = fromInput.valueAsNumber, to = toInput.valueAsNumber;
    if (!game || start.disabled) return;
    if (!(from >= 1 && from <= to && to <= line.cursor)) {
      toInput.setCustomValidity('结束手数须介于起始手数和当前手数之间。');
      toInput.reportValidity();
      return;
    }
    ranges.set(game.id, { from, to, baseFen: line.baseFen, path: line.moves.slice(0, to).map(item => item.move).join(' ') });
    if (!question.value.trim()) {
      question.value = '这几手红黑双方怎样配合和应对？';
      drafts.set(game.id, question.value);
    }
    refresh();
    revealCoach();
    if (!sessions.get(game.id)) return openPicker();
    question.focus();
  };
  start.onclick = () => openPicker();
  $('game-coach-picker-cancel').onclick = () => dialog.close();
  $('game-coach-picker-configure').onclick = () => { dialog.close(); openCoachStyles(); };
  $('game-coach-picker-form').onsubmit = event => {
    event.preventDefault();
    if (!picker || picker.id !== game?.id || start.disabled) return;
    const style = picker.styles.find(item => item.id === $('game-coach-style').value);
    if (!style) return;
    const { shared } = picker;
    dialog.close();
    return begin(style, shared);
  };
  question.oninput = () => { if (game) drafts.set(game.id, question.value); refresh(); };
  $('game-coach-question-form').onsubmit = event => {
    event.preventDefault();
    const prompt = question.value.trim();
    if (game && prompt) {
      drafts.set(game.id, prompt);
      return send({ action: 'question', question: prompt });
    }
  };

  return {
    setGame, refresh,
    forgetGame(id) {
      for (const cache of [sessions, drafts, notices, ranges, running, loading]) cache.delete(id);
      if (picker?.id === id) picker = null;
    },
    share(shared) {
      if (!game || start.disabled) return;
      revealCoach();
      if (!sessions.get(game.id)) return openPicker(shared);
      start.focus();
      return send({ action: 'share', shared });
    },
    resetPermission() {
      if (!game || loading.has(game.id) || !sessions.has(game.id)) return null;
      const sessionId = sessions.get(game.id)?.id ?? null;
      if (sessionId && (!window.confirm('回到初始局面会清空本局教练对话和走棋记录。继续吗？') ||
          !window.confirm('确认清空本局教练对话，并回到初始局面？'))) return null;
      return { sessionId };
    },
    waitForLoad: () => loading.get(game?.id)?.catch(() => {}),
    hasSession: () => Boolean(sessions.get(game?.id)),
    canShare: () => !start.disabled
  };
}
