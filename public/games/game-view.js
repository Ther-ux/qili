import { applyMove, boardToFen, createEmptyBoard, gameStatus, generateLegalMoves, generatePseudoMoves, isGeneralInCheck, moveToUci, opposite, parseFen, pieceName, pieceSide } from '../vendor/xiangqi.js';
import { formatMoveNotation } from '../vendor/xiangqi-notation.js';
import { mountTrainingBoard } from '../training/training-board.js';
import { createGameStore, gameSelection } from './game-store.js';
import { createImportDraftStore } from '../import/import-draft.js';
import { mountGameEditor } from './game-editor.js';
import { mountGamePicker } from './game-layout.js';
import { mountGameCoach } from './game-coach.js';
import { gameAnalysisStore, mountGameAnalysis } from './game-analysis.js';

const $ = id => document.getElementById(id);
const sideName = turn => turn === 'w' ? '红方' : '黑方';
const exactSquare = (square, row, col) => square?.[0] === row && square[1] === col;

const newLine = (baseFen, baseLastMove = null) => ({ baseFen, baseLastMove, moves: [], cursor: 0 });
const playerSide = game => game.playerSide ?? parseFen(game.initialFen).turn;

export function mountGames(model, { openImport, onDelete = () => {}, openCoachStyles = () => {}, store = createGameStore() }) {
  let games = [], game = null, selected = null, flipped = false;
  let position = null, outcome = null, availableMoves = [];
  let line = null, listRequest = 0;
  const writes = new Set();
  let opponentEnabled = false, opponentRequest = null, opponentError = '', resumeHistory = false;
  let loadingList = false;
  const isWriting = () => writes.has(game?.id);
  const difficulty = () => game?.opponent?.difficulty ?? 'standard';
  const canAnalyze = () => !outcome?.selfCheck;
  const engineTurn = () => game && outcome?.state === 'playing' && opponentEnabled && position.turn !== playerSide(game);
  const browsingHistory = () => line.cursor < line.moves.length;

  function cancelOpponent() {
    const request = opponentRequest;
    opponentRequest = null;
    request?.abort();
    opponentError = '';
  }

  function stopOpponent() {
    if (!opponentEnabled) return;
    opponentEnabled = false;
    cancelOpponent();
    resumeHistory = false;
    render();
  }

  async function syncOpponent() {
    if ($('view-games').hidden || loadingList || isWriting() || !engineTurn() ||
        opponentRequest || opponentError || (browsingHistory() && !resumeHistory)) return;

    const request = new AbortController();
    const snapshot = game;
    opponentRequest = request;
    render();
    try {
      const { move: token } = await model.api('/api/games/opponent-move', {
        fen: snapshot.currentFen, difficulty: difficulty()
      }, request.signal);
      if (opponentRequest !== request || game !== snapshot) return;
      const move = generateLegalMoves(position.board, position.turn).find(candidate => moveToUci(candidate) === token);
      if (!move) throw new Error('引擎未返回合法着法，请重试。');
      await persist(moveChanges(move, 'engine'), '', false, request);
    } catch (error) {
      if (opponentRequest === request) opponentError = error.message;
    } finally {
      if (opponentRequest === request) {
        opponentRequest = null;
        render();
      }
    }
  }

  window.addEventListener('pagehide', stopOpponent);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopOpponent();
  });
  const resetPicker = mountGamePicker($('game-picker'), $('game-picker-toggle'));

  function feedback(message, kind = '') {
    const note = $('game-feedback');
    note.hidden = !message;
    note.textContent = message;
    note.className = 'feedback ' + kind;
  }

  const renderBoard = mountTrainingBoard($('game-board'), {
    fourSidedCoordinates: true, destinationLabel: '可落点',
    onSquare: clickSquare, onCancel() { selected = null; feedback(''); render(); }
  });
  const coach = mountGameCoach({ ...model, store, isWriting, canAnalyze, stopOpponent, openCoachStyles, onRefresh() {
    analysis.refresh();
    refreshReset();
  } });
  const analysis = mountGameAnalysis({
    coach,
    ...model,
    isWriting,
    canAnalyze,
    stopOpponent,
    adoptReference(origin, entries) {
      if (line.baseFen !== origin.baseFen) return;
      const moves = [...origin.moves, ...entries];
      const cursor = moves.length;
      const last = moves.at(-1);
      const fen = last?.fen ?? origin.baseFen;
      const lastMove = last?.move ?? origin.baseLastMove;
      if (game.currentFen === fen && line.cursor === cursor &&
          moves.every((entry, index) => line.moves[index]?.move === entry.move)) return;
      return persist({ fen, lastMove, line: { ...origin, moves, cursor }, coachAction: entries.length ? '采用参考线路' : '回到分析起点' });
    },
    applyFen: fen => persist({ fen, lastMove: null, line: newLine(fen), coachAction: '导入 FEN' }, 'FEN 已导入，将从此局面开始记录走棋。', true)
  });
  $('game-new').onclick = mountGameEditor({
    api: model.api,
    async save(data) {
      const saved = await saveGame(data);
      await show(saved.id);
    }
  });

  $('game-editor').addEventListener('close', () => {
    if ($('game-picker').hasAttribute('inert')) $('game-picker-toggle').focus({ preventScroll: true });
  });

  function refreshReset() {
    $('game-reset').disabled = !game || isWriting() || (!coach.hasSession() && !line.moves.length && game.currentFen === game.initialFen && !game.lastMove);
  }

  function render(motionMove) {
    if (!game) return;
    const shown = position;
    const result = outcome;
    const mySide = playerSide(game);
    const ended = result.state !== 'playing';
    const redWon = result.state === 'red_win';
    const badge = $('game-turn');
    badge.textContent = ended ? (redWon ? '红方胜' : '黑方胜') : sideName(shown.turn) + '行棋';
    const stage = $('game-board-stage');
    if (result.reason === '绝杀') {
      if (!stage.dataset.mate && motionMove) stage.dataset.mateAnimation = '';
      $('game-mate-side').textContent = redWon ? '紅' : '黑';
      stage.dataset.mate = redWon ? 'red' : 'black';
    } else {
      delete stage.dataset.mate;
      delete stage.dataset.mateAnimation;
    }
    badge.classList.toggle('black', !ended && shown.turn === 'b');
    badge.classList.toggle('complete', ended);
    const waitingForEngine = Boolean(engineTurn());
    const paused = browsingHistory() && !resumeHistory;
    let turnHelp = '点选' + sideName(shown.turn) + '棋子，再选择目标位置';
    if (opponentEnabled) {
      turnHelp = waitingForEngine
        ? paused ? '回看棋谱 · 可从这里继续陪练'
          : opponentError ? '等待引擎应手' : '引擎思考中…'
        : paused ? '回看棋谱 · 可从这里继续走棋' : '轮到你走';
    }
    const won = (redWon ? 'w' : 'b') === mySide;
    const reason = result.selfCheck ? (won ? '对方' : '我方') + '落子后帅将受攻' : result.reason;
    $('game-caption').textContent = ended
      ? (won ? '我方已胜' : '我方已负') + ' · ' + reason
      : (reason ? reason + ' · ' : '') + turnHelp;
    const toggle = $('game-opponent-toggle');
    toggle.setAttribute('aria-pressed', String(opponentEnabled));
    toggle.textContent = opponentEnabled ? '关闭引擎陪练' : '引擎陪练';
    toggle.disabled = isWriting();
    $('game-difficulty-field').hidden = !opponentEnabled;
    $('game-difficulty').value = difficulty();
    $('game-difficulty').disabled = isWriting();
    const error = $('game-opponent-error');
    error.textContent = opponentError;
    error.hidden = !waitingForEngine || !opponentError;
    const resume = $('game-opponent-resume');
    resume.hidden = !waitingForEngine || (!paused && !opponentError);
    resume.textContent = opponentError ? '重试引擎' : '从这里继续陪练';
    resume.disabled = isWriting();
    const boardDisabled = isWriting() || ended || waitingForEngine;
    $('game-board').setAttribute('aria-disabled', String(boardDisabled));
    $('game-undo').disabled = isWriting() || line.cursor === 0;
    $('game-redo').disabled = isWriting() || line.cursor === line.moves.length;
    refreshReset();
    $('game-delete').disabled = isWriting();
    $('game-rename').disabled = isWriting() || !$('game-rename-form').hidden;
    for (const id of ['game-name', 'game-rename-save', 'game-rename-cancel']) $(id).disabled = isWriting();
    renderBoard({
      board: shown.board, selected, legal: boardDisabled ? [] : availableMoves, lastMove: game.lastMove, flipped,
      activeSide: boardDisabled ? null : shown.turn, motionMoves: motionMove ? [motionMove] : []
    });
  }
  function renameStatus(message, kind = 'idle') {
    const note = $('game-rename-status');
    note.textContent = message;
    note.dataset.state = kind;
    note.hidden = !message;
  }

  function toggleRename(open) {
    $('game-rename-form').hidden = !open;
    $('game-rename').setAttribute('aria-expanded', String(open));
    renameStatus('');
    render();
    if (open) {
      const input = $('game-name');
      input.value = game.title;
      input.focus();
      input.select();
    }
  }

  const moveList = $('game-moves');
  function showLatestMove() {
    moveList.scrollTop = moveList.scrollHeight;
  }
  if (typeof window.ResizeObserver === 'function') {
    new window.ResizeObserver(showLatestMove).observe(moveList);
  }

  function renderHistory() {
    const empty = line.cursor === 0;
    $('game-move-count').textContent = line.cursor + ' 步';
    moveList.hidden = empty;
    const notice = $('game-move-notice');
    notice.hidden = !empty && !line.baseLastMove;
    notice.textContent = line.baseLastMove ? '更新前的走棋未保存明细。此处记录从上次保存局面开始的走法。'
      : empty ? '走一步后，这里会显示红黑双方的着法。' : '';
    const items = line.moves.slice(0, line.cursor).map((entry, index) => {
      const row = document.createElement('li');
      row.setAttribute('role', 'listitem');
      const move = document.createElement('span');
      move.textContent = sideName(entry.side) + (entry.actor === 'engine' ? '（引擎）' : '') + ' · ' + entry.notation;
      const coordinates = document.createElement('span');
      coordinates.className = 'caption';
      coordinates.textContent = entry.move.slice(0, 2) + ' → ' + entry.move.slice(2);
      move.append(coordinates);
      row.append(move);
      if (index === line.cursor - 1) row.setAttribute('aria-current', 'step');
      return row;
    });
    moveList.replaceChildren(...items);
    showLatestMove();
  }

  function renderList() {
    const select = $('game-select');
    select.replaceChildren(...games.map(item => new Option(item.title, item.id)));
    if (game) select.value = game.id;
    select.disabled = games.length === 0;
    $('game-delete').disabled = !game || isWriting();
    $('game-rename').disabled = !game || isWriting() || !$('game-rename-form').hidden;
    $('game-content').hidden = !game;
    $('game-details').hidden = !game;
    $('game-open-import').hidden = games.length > 0;
    if (game) {
      const updated = new Date(game.updatedAt).toLocaleString('zh-CN', { hour12: false });
      $('game-details').textContent = sideName(position.turn) + '行棋 · 最近更新 ' + updated;
      $('game-title').textContent = game.title;
    }
  }
  function selectGame(next, resetAnalysis = false, resetCoach = false, motionMove) {
    const changed = next?.id !== game?.id;
    if (changed) {
      stopOpponent();
      delete $('game-board-stage').dataset.mateAnimation;
      flipped = false;
      $('game-flip').setAttribute('aria-pressed', 'false');
    }
    game = next;
    if (changed) {
      $('game-rename-form').hidden = true;
      $('game-rename').setAttribute('aria-expanded', 'false');
      renameStatus('');
    }
    selected = null;
    if (game) {
      line = game.line ?? newLine(game.currentFen, game.lastMove);
      position = parseFen(game.currentFen);
      const { board, turn } = position;
      const lastMove = line.moves[line.cursor - 1];
      const selfCheck = lastMove?.actor === 'human' && isGeneralInCheck(board, opposite(turn));
      outcome = selfCheck
        ? { state: turn === 'w' ? 'red_win' : 'black_win', reason: '落子后己方帅将受攻', selfCheck: true }
        : gameStatus(board, turn);
      availableMoves = outcome.state === 'playing' ? generatePseudoMoves(board, turn) : [];
      renderHistory();
    }
    if (game) gameSelection(game.id);
    else {
      position = outcome = line = null;
      availableMoves = [];
      moveList.replaceChildren();
      renderBoard({ board: createEmptyBoard(), legal: availableMoves, flipped: false, activeSide: null });
      $('game-title').textContent = $('game-details').textContent = $('game-name').value = '';
    }
    const coaching = coach.setGame(game, game ? line : null, resetCoach);
    analysis.setGame(game, game ? line : null, resetAnalysis);
    feedback('');
    renderList();
    render(motionMove);
    return coaching;
  }
  async function show(id = game?.id ?? gameSelection()) {
    const request = ++listRequest;
    const previousId = game?.id;
    loadingList = true;
    if (id && id !== previousId) stopOpponent();
    if (game) resetPicker(game);
    const note = $('game-library-status');
    if (!game) {
      note.hidden = false;
      note.textContent = '正在读取本机对局…';
    }
    try {
      const records = await store.list();
      // Early imports saved UTF-8 titles decoded as GB18030. Only repair the
      // exact old title for the matching starting position, never a custom name.
      const damaged = records.filter(item => /^绗.\d+/.test(item.title));
      if (damaged.length) {
        try {
          const { puzzles } = await model.api('/api/endgames');
          const decoder = new TextDecoder('gb18030');
          const encoder = new TextEncoder();
          for (const record of damaged) {
            const source = puzzles.find(p => p.fen === record.initialFen &&
              decoder.decode(encoder.encode(p.title)) === record.title);
            if (source) records[records.indexOf(record)] = await store.rename(record, source.title);
          }
        } catch { /* Retry on a later visit if offline or concurrently edited. */ }
      }
      if (request !== listRequest) return;
      games = records;
      const next = games.find(item => item.id === id) || games[0] || null;
      if (next?.id !== game?.id || next?.revision !== game?.revision) {
        stopOpponent();
        await selectGame(next);
      } else renderList();
      if (request !== listRequest) return;
      note.hidden = games.length > 0;
      note.textContent = games.length ? '' : '还没有保存的对局。可新建对局，或从「图片识局」保存一盘。';
      if (!game || game.id !== previousId) resetPicker(game);
    } catch (error) {
      if (request !== listRequest) return;
      note.hidden = false;
      note.textContent = '无法读取本机对局：' + error.message;
      $('game-open-import').hidden = Boolean(game);
      resetPicker(null);
    } finally {
      if (request === listRequest) {
        loadingList = false;
        render();
        void syncOpponent();
      }
    }
  }
  async function persist(changes, message = '', resetAnalysis = false, engineRequest = null) {
    if (!game || isWriting() || (engineRequest && engineRequest !== opponentRequest)) return;
    const previous = game;
    resetAnalysis ||= Boolean(changes.line && changes.line.baseFen !== line.baseFen);
    if (!engineRequest) cancelOpponent();
    if (changes.line) resumeHistory = false;
    writes.add(previous.id);
    coach.refresh();
    render();
    feedback('');
    try {
      const rename = 'title' in changes;
      const next = await (rename ? store.rename(previous, changes.title)
        : 'playerSide' in changes ? store.setSide(previous, changes.playerSide)
        : 'opponent' in changes ? store.setOpponent(previous, changes.opponent)
        : store.update(previous, changes));
      const index = games.findIndex(item => item.id === next.id);
      if (index >= 0 && games[index].revision < next.revision) games[index] = next;
      if (game?.id === previous.id && game.revision === previous.revision) {
        if (rename) {
          game = next;
          renderList();
        } else {
          let motionMove;
          if (changes.coachAction === '悔棋' && changes.line.cursor === line.cursor - 1) {
            const undone = line.moves[line.cursor - 1].move;
            motionMove = undone.slice(2) + undone.slice(0, 2);
          } else if (changes.coachAction === '走棋' || changes.coachAction === '重做') {
            motionMove = next.lastMove;
          }
          selectGame(next, resetAnalysis, Boolean(changes.resetCoach), motionMove);
          feedback(message);
        }
      }
    } finally {
      writes.delete(previous.id);
      if (game?.id === previous.id) {
        coach.refresh();
        render();
        void syncOpponent();
      }
    }
  }
  async function play(changes, message) {
    const displayed = game;
    try {
      await persist(changes, message);
    } catch (error) {
      if (game === displayed) feedback(error.message, 'error');
    }
  }
  function clickSquare(row, col) {
    if (!game || isWriting() || loadingList || outcome.state !== 'playing' || engineTurn()) return;
    const { board, turn } = position;
    if (exactSquare(selected, row, col)) {
      selected = null;
      feedback('');
      render();
      return;
    }
    if (pieceSide(board[row][col]) === turn) {
      selected = [row, col];
      const piece = board[row][col];
      if (piece.toUpperCase() === 'K') {
        const hasDestination = availableMoves.some(move => exactSquare(selected, ...move.from));
        feedback(hasDestination
          ? '已选中' + pieceName(piece) + '，请选择标出的落点。'
          : pieceName(piece) + '当前没有可落点，请换一枚棋子。');
      } else feedback('');
      render();
      return;
    }
    if (!selected) return;
    const move = availableMoves.find(candidate => exactSquare(selected, ...candidate.from) && exactSquare(candidate.to, row, col));
    if (!move) {
      const piece = board[selected[0]][selected[1]];
      feedback(piece.toUpperCase() === 'K'
        ? '帅和将每次只能在自己的九宫内横走或竖走一格。'
        : '这步不符合这枚棋子的走法。', 'error');
      return;
    }
    return play(moveChanges(move, 'human'));
  }

  function moveChanges(move, actor) {
    const { board, turn } = position;
    const fen = boardToFen(applyMove(board, move), opposite(turn));
    const token = moveToUci(move);
    const entry = { fen, move: token, side: turn, notation: formatMoveNotation(board, move), actor };
    const moves = [...line.moves.slice(0, line.cursor), entry];
    return { fen, lastMove: token, line: { ...line, moves, cursor: moves.length }, coachAction: '走棋' };
  }

  $('game-select').onchange = event => {
    ++listRequest;
    loadingList = false;
    const next = games.find(item => item.id === event.target.value);
    if (next) {
      selectGame(next);
      resetPicker(game);
      void syncOpponent();
    }
  };
  function restorePly(cursor, message, coachAction) {
    if (!game || cursor < 0 || cursor > line.moves.length) return;
    const previous = line.moves[cursor - 1];
    return play({
      fen: previous?.fen ?? line.baseFen,
      lastMove: previous?.move ?? line.baseLastMove,
      line: { ...line, cursor }, coachAction
    }, message);
  }

  function forgetGame(id) {
    gameAnalysisStore(id).clear();
    coach.forgetGame(id);
    onDelete(id);
    if (gameSelection() === id) gameSelection(null);
    games = games.filter(item => item.id !== id);
    if (game?.id === id) selectGame(games[0] ?? null);
  }

  async function clearOrphanedData() {
    // A restored or suspended tab may have missed another tab's deletion notice.
    try {
      const storage = window.sessionStorage;
      const prefix = 'qili-game-analysis-v1:';
      const ids = Object.keys(storage).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
      const draftId = createImportDraftStore().load()?.savedGameId;
      if (draftId) ids.push(draftId);
      if (!ids.length) return;
      const existing = new Set((await store.list()).map(item => item.id));
      for (const id of ids) if (!existing.has(id)) forgetGame(id);
    } catch { /* Browser storage can be disabled. */ }
  }
  window.addEventListener('pageshow', clearOrphanedData);
  queueMicrotask(clearOrphanedData);

  const deleteNotice = 'qili-game-deleted';
  window.addEventListener('storage', event => {
    if (event.key === deleteNotice && event.newValue) {
      forgetGame(event.newValue);
      void show();
    }
  });
  $('game-delete').onclick = async () => {
    if (!game || isWriting()) return;
    const { id, title } = game;
    if (!window.confirm(`永久删除「${title}」？本局的走棋记录、分析、教练对话和关联导入草稿都将删除，无法恢复。`)) return;
    stopOpponent();
    writes.add(id);
    render();
    try {
      await store.remove(id);
      forgetGame(id);
      try {
        window.localStorage.setItem(deleteNotice, id);
        window.localStorage.removeItem(deleteNotice);
      } catch { /* Other tabs will read the current list when reopened. */ }
      await show();
      resetPicker(game);
    } catch (error) {
      renameStatus('删除失败：' + error.message, 'error');
    } finally {
      writes.delete(id);
      renderList();
      render();
      void syncOpponent();
    }
  };

  $('game-rename').onclick = () => game && !isWriting() && toggleRename(true);
  $('game-rename-cancel').onclick = () => {
    toggleRename(false);
    $('game-rename').focus();
  };
  $('game-rename-form').onsubmit = async event => {
    event.preventDefault();
    if (!game || isWriting()) return;
    const id = game.id;
    try {
      await persist({ title: $('game-name').value });
      if (game?.id === id) {
        toggleRename(false);
        $('game-rename').focus();
        renameStatus('对局名称已更新。');
      }
    } catch (error) {
      if (game?.id === id) renameStatus(error.message, 'error');
    }
  };
  for (const [id, side] of [['game-side-red', 'w'], ['game-side-black', 'b']]) {
    $(id).onclick = () => {
      if (game && playerSide(game) !== side) return play({ playerSide: side });
    };
  }
  $('game-opponent-toggle').onclick = () => {
    if (!game || isWriting()) return;
    if (opponentEnabled) {
      stopOpponent();
      return;
    }
    opponentEnabled = true;
    render();
    void syncOpponent();
  };
  $('game-difficulty').onchange = event => game && play({
    opponent: { difficulty: event.target.value }
  });
  $('game-opponent-resume').onclick = () => {
    if (!engineTurn() || isWriting() || opponentRequest) return;
    opponentError = '';
    resumeHistory = true;
    return syncOpponent();
  };
  $('game-undo').onclick = () => {
    if (!game || !line.cursor) return;
    let cursor = line.cursor - 1;
    if (opponentEnabled) {
      let human = cursor;
      while (line.moves[human]?.actor === 'engine') human--;
      if (line.moves[human]?.actor === 'human') cursor = human;
    }
    return restorePly(cursor, '已悔棋 ' + (line.cursor - cursor) + ' 步。', '悔棋');
  };
  $('game-redo').onclick = () => {
    if (!game || line.cursor === line.moves.length) return;
    let cursor = line.cursor + 1;
    if (opponentEnabled && line.moves[line.cursor].actor === 'human') {
      while (line.moves[cursor]?.actor === 'engine') cursor++;
    }
    return restorePly(cursor, '已重做 ' + (cursor - line.cursor) + ' 步。', '重做');
  };
  $('game-reset').onclick = async () => {
    if (!game || isWriting()) return;
    const id = game.id;
    await coach.waitForLoad();
    if (game?.id !== id || isWriting()) return;
    const resetCoach = coach.resetPermission();
    if (!resetCoach) return;
    return play({ fen: game.initialFen, lastMove: null, line: newLine(game.initialFen), resetCoach }, '已回到初始局面。');
  };
  $('game-flip').onclick = () => {
    flipped = !flipped;
    $('game-flip').setAttribute('aria-pressed', String(flipped));
    render();
  };
  $('game-open-import').onclick = openImport;

  async function saveGame(data, legacyAnalysis) {
    const id = window.crypto.randomUUID?.() ?? window.crypto.getRandomValues(new Uint32Array(4)).join('-');
    const saved = await store.add({ ...data, id });
    if (legacyAnalysis) gameAnalysisStore(id).save({ ...legacyAnalysis, fen: saved.initialFen });
    return saved;
  }

  return { show, hide: stopOpponent, refresh: coach.refresh, saveGame };
}
