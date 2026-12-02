import { parseFen } from '../vendor/xiangqi.js';
import { createImportDraftStore, omitCredentials } from '../import/import-draft.js';

const $ = id => document.getElementById(id);
const sideName = side => side === 'w' ? '红方' : '黑方';
const winnerOf = status => ({ red_win: 'w', black_win: 'b' })[status?.state];
const atCursor = line => line.moves.slice(0, line.cursor);
const endingMark = step => step.outcome?.reason || (step.checking ? '将军' : '');

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function samePath(left, right) {
  return Boolean(left && right && left.baseFen === right.baseFen && left.baseLastMove === right.baseLastMove &&
    left.cursor === right.cursor && atCursor(left).every((entry, index) => entry.move === right.moves[index]?.move));
}

function referenceEntries(report) {
  return report.line.map(step => ({
    fen: step.afterFen, move: step.move, side: step.side === '红' ? 'w' : 'b', notation: step.notation
  }));
}

export function gameAnalysisStore(id) {
  return createImportDraftStore(() => window.sessionStorage, 'qili-game-analysis-v1:' + id);
}

export function analysisConclusion(report, mySide) {
  const team = side => side === mySide ? '我方' : '对方';
  const winner = winnerOf(report.status);
  if (winner) return (winner === mySide ? '我方已胜' : '我方已负') + ' · ' + report.status.reason;
  if (report.proof.status === 'proven') return team(report.proof.attacker ?? report.turn) + '可强制将杀';
  const last = report.line.at(-1);
  if (last?.outcome?.reason === '绝杀' && winnerOf(last.outcome)) {
    return '按此参考线路，' + team(winnerOf(last.outcome)) + '最终将杀';
  }
  const score = report.engine?.score;
  if (score?.type === 'cp') {
    if (score.value === 0 && !score.bound) return '引擎暂评接近平衡';
    if (score.value !== 0 && !score.bound) {
      const favored = score.value > 0 ? report.turn : report.turn === 'w' ? 'b' : 'w';
      return '引擎暂评' + team(favored) + '占优';
    }
  }
  if (report.recommendation) return '胜负尚未确定，可参考引擎着法';
  return '胜负尚未确定，当前没有可靠推荐';
}

export function mountGameAnalysis({ api, canUseModel, modelSettings, modelBusy, setModelBusy, setModelStatus, openApiDialog, applyFen, adoptReference, isWriting }) {
  let game = null, line = null, report = null, origin = null, explanation = null;
  let pending = null, solveTail = Promise.resolve();
  const side = () => game.playerSide ?? parseFen(game.initialFen).turn;

  function status(message = '', kind = 'idle') {
    const note = $('position-action-status');
    note.textContent = message;
    note.dataset.state = kind;
  }

  function coachStatus(message = '', kind = 'idle') {
    const note = $('game-coach-status');
    note.textContent = message;
    note.dataset.state = kind;
  }

  function remember() {
    if (game) gameAnalysisStore(game.id).save({
      fen: report?.fen ?? game.currentFen, report, origin, explanation
    });
  }

  function activeStep() {
    if (!report || !origin || line.cursor < origin.cursor) return -1;
    const index = line.cursor - origin.cursor;
    const reference = referenceEntries(report);
    if (index > reference.length) return -1;
    const entries = [...origin.moves, ...reference.slice(0, index)];
    const expected = index ? reference[index - 1].fen : report.fen;
    return expected === game.currentFen && samePath(line, { ...origin, moves: entries, cursor: entries.length }) ? index : -1;
  }

  function refresh() {
    const locked = !game || isWriting() || Boolean(pending);
    $('position-load-fen').disabled = locked;
    $('position-copy-fen').disabled = !game;
    $('position-solve').disabled = locked;
    const solving = pending?.kind === 'solve';
    $('position-solve').textContent = solving ? '正在分析当前局面…' : '分析当前局面';
    $('position-solve').setAttribute('aria-busy', String(solving));
    const coaching = pending?.kind === 'explain';
    const start = $('game-coach-start');
    start.disabled = locked || modelBusy();
    start.setAttribute('aria-busy', String(coaching));
    start.textContent = coaching ? '教练讲解进行中…' : explanation ? '重新生成讲解' : '启动教练讲解';
    const context = $('game-coach-context');
    context.hidden = !explanation;
    context.textContent = explanation && origin
      ? (origin.cursor ? '讲解基于对局第 ' + origin.cursor + ' 手后的局面' : '讲解基于对局起始局面') +
        (activeStep() < 0 ? ' · 棋盘已走到另一局面' : '')
      : '';
    $('position-export').disabled = !report;
    for (const id of ['game-side-red', 'game-side-black']) $(id).disabled = !game || isWriting();
    for (const button of $('position-line').querySelectorAll('button')) button.disabled = isWriting();
    $('position-origin').disabled = isWriting();
  }

  async function adopt(index) {
    if (!report || !origin || isWriting()) return;
    try {
      await adoptReference(origin, referenceEntries(report).slice(0, index));
    } catch (error) {
      status(error.message, 'error');
    }
  }

  function markActive() {
    if (!report) return;
    const index = activeStep();
    $('position-report-origin').textContent = (origin.cursor
      ? '基于对局第 ' + origin.cursor + ' 手后的局面' : '基于对局起始局面') +
      (index === 0 ? '' : ' · 下方结论仅对应分析起点');
    for (const button of [$('position-origin'), ...$('position-line').querySelectorAll('button')]) {
      if (Number(button.dataset.step ?? 0) === index) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    }
  }

  function renderPerspective() {
    if (!game) return;
    const mySide = side();
    const turn = parseFen(game.currentFen).turn;
    $('game-side-red').setAttribute('aria-pressed', String(mySide === 'w'));
    $('game-side-black').setAttribute('aria-pressed', String(mySide === 'b'));
    $('game-perspective-turn').textContent = '我执' + sideName(mySide) + ' · 当前' + sideName(turn) + '行棋';
    if (!report) return;
    $('position-conclusion').textContent = analysisConclusion(report, mySide);
    const move = report.line[0];
    $('position-recommendation').textContent = move
      ? (report.turn === mySide ? '我方' : '对方') + '推荐着法：' + move.notation +
        (endingMark(move) ? ' · ' + endingMark(move) : '')
      : '';
    markActive();
  }

  function renderReport() {
    $('position-report').hidden = !report;
    $('position-details').hidden = !report;
    $('position-line').replaceChildren();
    if (!report) return;

    const rows = [];
    let row;
    for (const [index, step] of report.line.entries()) {
      if (!row || step.side === '红') {
        row = el('tr');
        const number = el('th', String(rows.length + 1));
        number.scope = 'row';
        row.append(number, el('td'), el('td'));
        rows.push(row);
      }
      const button = el('button', step.notation + (endingMark(step) ? ' · ' + endingMark(step) : ''), 'text-button');
      button.type = 'button';
      button.title = step.move.slice(0, 2) + ' → ' + step.move.slice(2);
      button.dataset.step = index + 1;
      button.onclick = () => adopt(index + 1);
      row.children[step.side === '红' ? 1 : 2].append(button);
    }
    $('position-line').append(...rows);
    $('position-reference').hidden = !rows.length;

    const engine = report.engine;
    const proof = { proven: '已验证强制将杀', 'not-found': '此范围未找到连续将杀', limit: '搜索达到资源上限', terminal: '局面已经结束' };
    const detail = [$('position-engine-detail'), $('position-evidence')];
    detail[0].textContent = engine
      ? 'Pikafish 深度 ' + engine.depth + (engine.score ? ' · 行棋方视角分值 ' + engine.score.value + ' (' + engine.score.type + ')' : '')
      : report.engineWarning || '';
    detail[1].replaceChildren(
      el('p', (proof[report.proof.status] || '') + ' · 行棋方最多 ' + report.proof.maxMoves +
        ' 次连续将军 · 搜索节点 ' + (report.proof.nodes ?? '—')),
      ...report.line.map((step, i) => el('p', '第 ' + (i + 1) + ' 手 · ' + step.move + ' 合法 · 可应对 ' + step.replyCount + ' 手'))
    );
    renderPerspective();
  }

  function renderExplanation() {
    const root = $('game-coach-content');
    root.replaceChildren();
    $('game-coach-report').hidden = !explanation;
    if (!explanation) return;
    const walkthrough = explanation.walkthrough;
    const panel = el('details');
    panel.open = true;
    panel.append(el('summary', '讲解要点'), el('p', explanation.observation), el('p', explanation.reason));
    for (const [index, step] of walkthrough.steps.entries()) {
      const detail = el('details', undefined, 'game-explanation-step');
      detail.append(el('summary', '第 ' + (index + 1) + ' 手 · ' + step.side + '方'),
        ...[step.observation, step.reason, step.consequence].filter(Boolean).map(text => el('p', text)));
      for (const [label, entries] of [['对手应对', step.responses], ['其他走法', step.alternatives]]) {
        if (!entries?.length) continue;
        const branch = el('details');
        branch.append(el('summary', label),
          ...entries.map(entry => el('p', entry.notation + ' · ' + entry.explanation)));
        detail.append(branch);
      }
      panel.append(detail);
    }
    panel.append(el('p', explanation.practice));
    const warnings = explanation.validationWarnings ?? walkthrough.validationWarnings ?? [];
    if (warnings.length) {
      const detail = el('details');
      detail.append(el('summary', '一致性提醒'),
        ...warnings.map(item => el('p', item.message || item.text || item.kind)));
      panel.append(detail);
    }
    root.append(panel);
  }

  function setGame(next, nextLine, resetAnalysis = false) {
    const changedGame = next?.id !== game?.id;
    const changedPosition = next?.currentFen !== game?.currentFen || (next && !samePath(line, nextLine));
    game = next;
    line = nextLine;
    if (changedGame || changedPosition || resetAnalysis) {
      pending = null;
      $('position-fen').value = game?.currentFen || '';
      $('position-fen-status').textContent = '';
      status();
      coachStatus();
    }
    if (changedGame || resetAnalysis || (origin && nextLine?.baseFen !== origin.baseFen)) {
      report = origin = explanation = null;
      const stored = game && !resetAnalysis ? gameAnalysisStore(game.id).load() : null;
      const restored = stored?.report;
      if (restored?.proof && Array.isArray(restored.line) && restored.fen === stored.fen) {
        if (stored.origin?.baseFen === line.baseFen && Array.isArray(stored.origin.moves)) {
          origin = stored.origin;
        } else if (restored.fen === game.currentFen) {
          origin = { ...line, moves: atCursor(line) };
        }
        if (origin) {
          report = restored;
          if (stored.explanation?.source === 'model' && Array.isArray(stored.explanation.walkthrough?.steps)) explanation = stored.explanation;
        }
      }
      renderReport();
      renderExplanation();
      if (resetAnalysis) remember();
    }
    renderPerspective();
    refresh();
  }

  function run(kind, message, task) {
    if (pending || !game || isWriting()) return;
    const request = { kind };
    pending = request;
    const current = () => pending === request;
    const setStatus = kind === 'explain' ? coachStatus : status;
    setStatus(message, 'pending');
    refresh();
    return (async () => {
      try {
        await task(current);
      } catch (error) {
        if (current()) setStatus(error.message, 'error');
      } finally {
        if (current()) {
          pending = null;
          refresh();
        }
      }
    })();
  }

  $('position-origin').onclick = () => adopt(0);
  $('position-load-fen').onclick = () => run('fen', '正在校验 FEN…', async current => {
    const result = await api('/api/import/validate', { fen: $('position-fen').value.trim() });
    if (current()) await applyFen(result.fen);
  });
  $('position-copy-fen').onclick = async () => {
    const fen = game?.currentFen;
    if (!fen) return;
    const note = $('position-fen-status');
    try {
      await window.navigator.clipboard.writeText(fen);
      note.textContent = '已复制当前 FEN。';
    } catch {
      const copy = $('position-fen');
      if (copy.value !== fen) {
        note.textContent = '无法访问剪贴板。请先保存输入框中的 FEN 草稿，再复制当前局面。';
        return;
      }
      copy.focus();
      copy.select();
      note.textContent = '已选中当前 FEN，请按 Ctrl+C 复制。';
    }
  };
  async function analyzeCurrent(current) {
    const fen = game.currentFen;
    const snapshot = { ...line, moves: atCursor(line) };
    report = origin = explanation = null;
    renderReport();
    renderExplanation();
    remember();
    refresh();

    // Keep local requests in order when the board changes during a search.
    const request = solveTail.then(() => current() && api('/api/import/solve', { fen }));
    solveTail = request.catch(() => {});
    const result = await request;
    if (!current()) return;
    if (result.fen !== fen) throw new Error('分析返回的局面与当前请求不一致，请重试。');
    report = result;
    origin = snapshot;
    renderReport();
    remember();
  }

  $('position-solve').onclick = () => {
    if (!game || pending || isWriting()) return;
    coachStatus();
    return run('solve', '正在核验局面并搜索参考着法…', async current => {
      await analyzeCurrent(current);
      if (current()) status();
    });
  };
  $('game-coach-start').onclick = () => {
    if (!game || pending || isWriting() || modelBusy()) return;
    if (!canUseModel()) {
      coachStatus('请在「连接与数据设置」配置 API Key 后启动教练。', 'error');
      openApiDialog();
      return;
    }
    const needsAnalysis = activeStep() < 0;
    explanation = null;
    renderExplanation();
    remember();
    return run('explain', needsAnalysis ? '正在核验当前局面…' : '正在根据参考线路生成讲解…', async current => {
      if (needsAnalysis) {
        await analyzeCurrent(current);
        if (!current()) return;
      }
      if (!report.recommendation) {
        coachStatus(analysisConclusion(report, side()) + '。当前没有可供逐步讲解的线路。');
        return;
      }
      if (modelBusy()) throw new Error('模型正在处理其他请求，请稍后重试。');
      const data = {
        fen: report.fen, maxMoves: report.proof.maxMoves, referenceMoves: report.line.map(step => step.move),
        modelSettings: modelSettings()
      };
      coachStatus('正在根据参考线路生成讲解…', 'pending');
      setModelBusy(true);
      setModelStatus('pending', '教练讲解调用中');
      try {
        const result = await api('/api/import/explain', data);
        const kind = result.validationWarnings?.length ? 'warning' : 'success';
        if (current()) {
          explanation = result;
          renderExplanation();
          remember();
          coachStatus(kind === 'warning' ? '讲解已完成，可查看一致性提醒。' : '', kind);
        }
        setModelStatus(kind, '教练讲解调用完成 · ' + (result.elapsedMs / 1000).toFixed(1) + ' 秒');
      } catch (error) {
        setModelStatus('error', '教练讲解失败：' + error.message);
        throw error;
      } finally {
        setModelBusy(false);
      }
    });
  };
  $('position-export').onclick = () => {
    if (!report) return;
    const data = JSON.stringify({ app: 'qili-import-analysis', version: 1, report, explanation }, omitCredentials, 2);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const link = el('a');
    link.href = url;
    link.download = '棋理学伴-对局分析.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return {
    setGame, refresh,
    clearExplanation() {
      if (pending?.kind === 'explain') {
        pending = null;
        coachStatus();
      }
      explanation = null;
      renderExplanation();
      remember();
      refresh();
    }
  };
}
