import { applyMove, boardToFen, gameStatus, generateLegalMoves, moveToUci, opposite, parseFen, pieceSide } from '../vendor/xiangqi.js';
import { mountTrainingBoard } from '../training/training-board.js';
import { createGameStore } from './game-store.js';
import { gameAnalysisStore, mountGameAnalysis } from './game-analysis.js';

const $ = id => document.getElementById(id);
const sideName = turn => turn === 'w' ? '红方' : '黑方';
const exactSquare = (square, row, col) => square?.[0] === row && square[1] === col;

export function mountGames(model, { openImport, store = createGameStore() }) {
  let games = [], game = null, selected = null, flipped = false;
  let position = null, outcome = null, legal = [], reference = null, step = 0;
  let listRequest = 0;
  const writes = new Set();
  const isWriting = () => writes.has(game?.id);

  function feedback(message, kind = '') {
    const note = $('game-feedback');
    note.hidden = !message;
    note.textContent = message;
    note.className = 'feedback ' + kind;
  }

  const renderBoard = mountTrainingBoard($('game-board'), {
    onSquare: clickSquare, onCancel() { selected = null; render(); }
  });
  const analysis = mountGameAnalysis({
    ...model,
    isWriting,
    onPreview(move, index) {
      reference = move;
      step = index;
      selected = null;
      render();
    },
    applyFen: fen => persist(fen, null, 'FEN 已导入，现可从这个位置继续走棋。')
  });

  function render() {
    if (!game) return;
    const shown = reference ? parseFen(reference.afterFen) : position;
    const result = reference?.outcome || outcome;
    const ended = result.state !== 'playing';
    const badge = $('game-turn');
    badge.textContent = ended ? (result.state === 'red_win' ? '红方胜' : '黑方胜') : sideName(shown.turn) + '行棋';
    badge.classList.toggle('black', !ended && shown.turn === 'b');
    badge.classList.toggle('complete', ended);
    $('game-caption').textContent = reference ? '参考线路第 ' + step + ' 步' + (result.reason ? ' · ' + result.reason : '')
      : ended ? '对局结束 · ' + result.reason
      : (result.reason ? result.reason + ' · ' : '') + '点选' + sideName(shown.turn) + '棋子，再选择目标位置';
    $('game-board').setAttribute('aria-disabled', String(Boolean(reference || isWriting() || ended)));
    $('position-origin').hidden = !reference;
    $('game-reset').hidden = Boolean(reference);
    $('game-reset').disabled = isWriting() || (game.currentFen === game.initialFen && !game.lastMove);
    renderBoard({
      board: shown.board, selected, legal: reference || ended ? [] : legal,
      lastMove: reference?.move || game.lastMove, flipped, activeSide: reference || ended ? null : shown.turn
    });
  }
  function renderList() {
    const select = $('game-select');
    select.replaceChildren(...games.map(item => new Option(item.title, item.id)));
    if (game) select.value = game.id;
    select.disabled = games.length === 0;
    $('game-content').hidden = !game;
    $('game-details').hidden = !game;
    $('game-open-import').hidden = games.length > 0;
    if (game) {
      const updated = new Date(game.updatedAt).toLocaleString('zh-CN', { hour12: false });
      $('game-details').textContent = sideName(position.turn) + '行棋 · 最近更新 ' + updated;
      $('game-title').textContent = game.title;
    }
  }
  function selectGame(next) {
    const changed = next?.id !== game?.id;
    if (changed) {
      flipped = false;
      $('game-flip').setAttribute('aria-pressed', 'false');
    }
    game = next;
    selected = null;
    if (game) {
      position = parseFen(game.currentFen);
      outcome = gameStatus(position.board, position.turn);
      legal = outcome.state === 'playing' ? generateLegalMoves(position.board, position.turn) : [];
    }
    analysis.setGame(game);
    feedback('');
    renderList();
    render();
  }
  async function show(id = game?.id) {
    const request = ++listRequest;
    const note = $('game-library-status');
    if (!game) {
      note.hidden = false;
      note.textContent = '正在读取本机对局…';
    }
    try {
      const records = await store.list();
      if (request !== listRequest) return;
      games = records;
      const next = games.find(item => item.id === id) || games[0] || null;
      if (next?.id !== game?.id || next?.revision !== game?.revision) selectGame(next);
      else renderList();
      note.hidden = games.length > 0;
      note.textContent = games.length ? '' : '还没有保存的对局。可从图片残局保存一盘开始。';
    } catch (error) {
      if (request !== listRequest) return;
      note.hidden = false;
      note.textContent = '无法读取本机对局：' + error.message;
      $('game-open-import').hidden = Boolean(game);
    }
  }
  async function persist(fen, lastMove, message = '') {
    if (!game || isWriting()) return;
    const previous = game;
    writes.add(previous.id);
    analysis.refresh();
    render();
    feedback('');
    try {
      const next = await store.update(previous, { fen, lastMove });
      const index = games.findIndex(item => item.id === next.id);
      if (index >= 0 && games[index].revision < next.revision) games[index] = next;
      if (game?.id === previous.id && game.revision === previous.revision) {
        selectGame(next);
        feedback(message);
      }
    } finally {
      writes.delete(previous.id);
      if (game?.id === previous.id) {
        analysis.refresh();
        render();
      }
    }
  }
  async function play(fen, lastMove, message) {
    const displayed = game;
    try {
      await persist(fen, lastMove, message);
    } catch (error) {
      if (game === displayed) feedback(error.message, 'error');
    }
  }
  function clickSquare(row, col) {
    if (!game || isWriting() || reference || outcome.state !== 'playing') return;
    const { board, turn } = position;
    if (exactSquare(selected, row, col)) {
      selected = null;
      render();
      return;
    }
    if (pieceSide(board[row][col]) === turn) {
      selected = [row, col];
      feedback('');
      render();
      return;
    }
    if (!selected) return;
    const move = legal.find(candidate => exactSquare(selected, ...candidate.from) && exactSquare(candidate.to, row, col));
    if (!move) {
      feedback('这步不符合当前局面的走棋规则。', 'error');
      return;
    }
    return play(boardToFen(applyMove(board, move), opposite(turn)), moveToUci(move));
  }

  $('game-select').onchange = event => {
    ++listRequest;
    const next = games.find(item => item.id === event.target.value);
    if (next) selectGame(next);
  };
  $('game-reset').onclick = () => game && play(game.initialFen, null, '已回到初始局面。');
  $('game-flip').onclick = () => {
    flipped = !flipped;
    $('game-flip').setAttribute('aria-pressed', String(flipped));
    render();
  };
  $('game-open-import').onclick = openImport;

  return {
    show, refresh: analysis.refresh, clearExplanation: analysis.clearExplanation,
    async saveGame(data, legacyAnalysis) {
      const id = window.crypto.randomUUID?.() ?? window.crypto.getRandomValues(new Uint32Array(4)).join('-');
      const saved = await store.add({ ...data, id });
      if (legacyAnalysis) gameAnalysisStore(id).save({ ...legacyAnalysis, fen: saved.initialFen });
      return saved;
    }
  };
}
