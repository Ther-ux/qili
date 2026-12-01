import { createImportDraftStore } from '../import/import-draft.js';
import { mountWalkthrough } from '../walkthrough/walkthrough-view.js';

const $ = id => document.getElementById(id);
function el(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function gameAnalysisStore(id) {
  return createImportDraftStore(() => window.sessionStorage, 'qili-game-analysis-v1:' + id);
}

export function mountGameAnalysis({ api, canUseModel, modelSettings, modelBusy, setModelBusy, setModelStatus, openApiDialog, applyFen, onPreview, isWriting }) {
  let game = null, report = null, explanation = null, playback = 0, walkthrough = null;
  let operation = null, pending = null;

  function status(message, kind = 'idle') {
    const note = $('position-action-status');
    note.textContent = message;
    note.dataset.state = kind;
  }
  function remember() {
    if (!game) return;
    gameAnalysisStore(game.id).save({
      fen: game.currentFen, maxMoves: Number($('position-depth').value), report, explanation
    });
  }
  function refresh() {
    const locked = !game || isWriting() || Boolean(operation);
    for (const id of ['position-fen', 'position-load-fen', 'position-depth', 'position-solve']) $(id).disabled = locked;
    $('position-solve').textContent = operation === 'solve' ? '正在分析当前局面…' : '分析当前局面（本地，无需 Key）';
    $('position-solve').setAttribute('aria-busy', String(operation === 'solve'));
    $('position-explain').disabled = locked || modelBusy() || !report?.recommendation || !canUseModel();
    $('position-export').disabled = !report;
    $('position-study').disabled = modelBusy() || !report?.walkthrough?.steps.length;
  }
  function preview(step) {
    playback = step;
    $('position-playback').value = String(step);
    const reference = report?.line[step - 1] || null;
    onPreview(reference, step);
  }
  function showWalkthrough(data, studyOnly = false) {
    walkthrough?.dispose();
    walkthrough = null;
    const root = $('position-walkthrough');
    root.replaceChildren();
    root.classList.remove('walkthrough', 'is-studying');
    root.hidden = !data || (!studyOnly && data.teachingSource !== 'model');
    if (!root.hidden) {
      const step = playback;
      walkthrough = mountWalkthrough(root, data, {
        api, canUseModel, modelSettings, modelBusy, setModelBusy, setModelStatus, studyOnly,
        ...(studyOnly ? { focusIndex: Math.max(0, step - 1), initialPhase: step ? 'after' : 'before' } : {}),
        onExitStudy() { showWalkthrough(explanation?.walkthrough); },
        onPosition(index, phase) { preview(index + (phase === 'after' ? 1 : 0)); }
      });
      if (!studyOnly && step) walkthrough.select(step - 1, 'after');
    }
  }
  function discardExplanation() {
    explanation = null;
    $('position-ai-report').hidden = true;
    $('position-ai-content').replaceChildren();
    showWalkthrough(null);
  }
  function discardReport() {
    discardExplanation();
    report = null;
    $('position-report').hidden = true;
    preview(0);
    remember();
  }
  function renderReport() {
    $('position-report').hidden = false;
    $('position-proof-label').textContent = { proven: '已核验短连续将杀', 'not-found': '未找到指定范围内的连续将杀', limit: '搜索达到资源上限', terminal: '局面已经结束' }[report.proof.status];
    $('position-conclusion').textContent = report.conclusion;
    const engine = report.engine;
    const score = engine?.score ? (engine.score.type === 'mate' ? '引擎胜负距离（可能包含困毙）' : '搜索分值') + ' ' + engine.score.value + '，分析局面行棋方视角。' : '';
    const engineDetail = engine ? `Pikafish 推荐 ${engine.bestMove}，深度 ${engine.depth}；${score}` : '';
    $('position-engine-detail').textContent = `${report.engineWarning || ''}${engineDetail} 搜索节点 ${report.proof.nodes ?? '—'}；范围为行棋方 ${report.proof.maxMoves} 步内。`;
    $('position-playback').replaceChildren(new Option('分析起始局面', '0'), ...report.line.map((step, i) => new Option(`${i + 1}. ${step.side}：${step.notation}（${step.move}）`, String(i + 1))));
    $('position-line').replaceChildren(...report.line.map(step => el('li', `${step.side}：${step.notation}（${step.move}）${step.outcome.reason ? ' · ' + step.outcome.reason : ''}`)));
    $('position-evidence').replaceChildren(...report.evidence.map(item => el('p', item.id + ' · ' + item.text, 'caption')));
  }
  function renderExplanation() {
    $('position-ai-content').replaceChildren(
      el('p', explanation.observation), el('p', explanation.reason),
      el('p', '再想一想：' + explanation.practice),
      el('p', `${explanation.model} · 引用 ${explanation.evidenceIds.join('、')} · ${explanation.semanticReview}`, 'caption')
    );
    showWalkthrough(explanation.walkthrough);
    $('position-ai-report').hidden = false;
  }
  function setGame(next) {
    pending = null;
    operation = null;
    game = null;
    discardReport();
    game = next;
    $('position-fen').value = game?.currentFen || '';
    const restored = game ? gameAnalysisStore(game.id).load() : null;
    const maxMoves = restored?.maxMoves ?? Number($('position-depth').value);
    $('position-depth').value = [1, 2, 3].includes(maxMoves) ? String(maxMoves) : '3';
    status('点击“分析当前局面”查看规则核验与引擎参考。');
    try {
      if (restored?.report?.fen === game?.currentFen && Array.isArray(restored?.report?.line) && restored.report.proof) {
        report = restored.report;
        renderReport();
        preview(0);
        if (restored.explanation?.source === 'model' && restored.explanation.walkthrough?.teachingSource === 'model') {
          explanation = restored.explanation;
          renderExplanation();
          remember();
        }
        status('已恢复本标签页的局面分析。');
      } else if (game) {
        remember();
      }
    } catch {
      discardReport();
    }
    refresh();
  }
  function run(kind, message, task) {
    if (operation || !game || isWriting()) return;
    const request = {};
    pending = request;
    operation = kind;
    const current = () => pending === request;
    refresh();
    status(message, 'pending');
    return (async () => {
      try {
        await task(current);
      } catch (error) {
        if (current()) status(error.message, 'error');
      } finally {
        if (current()) {
          pending = null;
          operation = null;
          refresh();
        }
      }
    })();
  }
  $('position-origin').onclick = () => {
    walkthrough?.select(0);
    preview(0);
  };
  $('position-playback').onchange = event => {
    const index = Number(event.target.value);
    if (index) walkthrough?.select(index - 1, 'after');
    else walkthrough?.select(0);
    preview(index);
  };
  $('position-study').onclick = () => {
    if (report?.walkthrough?.steps.length && !modelBusy()) showWalkthrough(report.walkthrough, true);
  };
  $('position-depth').onchange = () => {
    discardReport();
    refresh();
    status('搜索范围已调整，可重新分析。');
  };
  $('position-fen').oninput = () => {
    discardReport();
    refresh();
    status('FEN 文本已修改。请点击“导入 FEN”应用到棋盘。');
  };
  $('position-load-fen').onclick = () => run('fen', '正在校验 FEN…', async current => {
    const result = await api('/api/import/validate', { fen: $('position-fen').value.trim() });
    if (current()) await applyFen(result.fen);
  });
  $('position-solve').onclick = () => {
    if (!game || operation || isWriting()) return;
    if ($('position-fen').value.trim() !== game.currentFen) {
      status('FEN 文本尚未应用，请先点击“导入 FEN”。', 'error');
      return;
    }
    const data = { fen: game.currentFen, maxMoves: Number($('position-depth').value) };
    discardReport();
    return run('solve', '正在核验局面、搜索短将杀并调用本地引擎…', async current => {
      const result = await api('/api/import/solve', data);
      if (!current()) return;
      report = result;
      renderReport();
      remember();
      status(report.conclusion, report.proof.status === 'proven' ? 'success' : 'idle');
      const root = $('position-report');
      if (!$('view-games').hidden) {
        root.focus({ preventScroll: true });
        root.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
    });
  };
  $('position-explain').onclick = () => {
    if (!report?.recommendation || modelBusy() || operation || isWriting()) return;
    if (!canUseModel()) { openApiDialog(); return; }
    const data = { fen: report.fen, maxMoves: report.proof.maxMoves, modelSettings: modelSettings() };
    discardExplanation();
    remember();
    return run('explain', '正在根据已核验线路生成 AI 讲解…', async current => {
      setModelBusy(true);
      setModelStatus('pending', '残局解法讲解调用中');
      try {
        const result = await api('/api/import/explain', data);
        const kind = result.validationWarnings?.length ? 'warning' : 'success';
        if (current()) {
          explanation = result;
          renderExplanation();
          remember();
          status(kind === 'warning' ? 'AI 讲解有一致性提醒，可展开查看。' : '逐步 AI 讲解已更新。', kind);
        }
        setModelStatus(kind, `残局讲解调用完成 · ${(result.elapsedMs / 1000).toFixed(1)} 秒`);
      } catch (error) {
        setModelStatus('error', '残局讲解失败：' + error.message);
        throw error;
      } finally {
        setModelBusy(false);
      }
    });
  };
  $('position-export').onclick = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify({ app: 'qili-import-analysis', version: 1, report, explanation }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '棋理学伴-导入残局分析.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return {
    setGame, refresh,
    clearExplanation() { discardExplanation(); remember(); refresh(); }
  };
}
