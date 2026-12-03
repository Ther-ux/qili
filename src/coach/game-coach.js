import { sanitizeCoachStyle, coachPreferences } from '../../public/coach/coach-styles.js';
import { COORDINATE_SYSTEM, serializeBoard } from '../../public/board/board-state.js';
import { buildImportedReport, validateImportedPosition } from '../import/imported-position.js';
import { buildCompletionBody, requestCompletion, resolveModelConfig } from '../model/model-client.js';
import { studyPosition } from './study-coach.js';
import { pieceName } from '../../public/vendor/xiangqi.js';

const invalid = message => Object.assign(new Error(message), { status: 400 });
const side = value => value === 'w' ? '红方' : '黑方';
const text = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';

export function coachBoard(input) {
  if (!input || !Number.isSafeInteger(input.ply) || !Array.isArray(input.moves) ||
      input.ply < input.moves.length || !['w', 'b'].includes(input.mySide)) {
    throw invalid('棋谱信息不完整，请重新打开对局后重试。');
  }
  const position = studyPosition(input.baseFen, input.moves, 1024);
  if (position.fen !== input.fen) throw invalid('棋谱和棋盘对不上，请重新打开对局后重试。');
  const { turn, status } = validateImportedPosition(position.fen);
  const moves = position.playedLine.map((step, index) => ({
    ply: input.ply - input.moves.length + index + 1, notation: step.notation, move: step.move, side: step.side,
    piece: pieceName(step.piece), from: step.move.slice(0, 2), to: step.move.slice(2),
    captured: step.captured === '.' ? null : pieceName(step.captured), checking: step.checking
  }));
  const offset = input.ply - moves.length;
  let selectedRange;
  if (input.range) {
    const { from, to } = input.range;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= offset || to < from || to > input.ply)
      throw invalid('选中的手数已经不在当前棋谱中，请重新选择。');
    selectedRange = { from, to, beforeFen: position.playedLine[from - offset - 1].beforeFen,
      afterFen: position.playedLine[to - offset - 1].afterFen };
  }
  return {
    baseFen: position.baseFen, firstRecordedPly: offset + 1,
    incompleteHistory: Boolean(input.incompleteHistory || offset), selectedRange,
    fen: position.fen, ply: input.ply, turn: side(turn), mySide: side(input.mySide), status,
    pieces: serializeBoard(position.fen).pieces.map(({ square, side, name }) => ({ square, side, name })),
    lastPlayed: moves.at(-1) ?? null, moves: moves.map(({ ply, side, move, notation }) => ({ ply, side, move, notation }))
  };
}

function reportContext(report, mySide) {
  return {
    fen: report.fen, turn: side(report.turn), mySide,
    status: report.status, proof: { status: report.proof.status, maxMoves: report.proof.maxMoves },
    conclusion: report.conclusion, recommendation: report.recommendation,
    engine: report.engine?.score, engineWarning: report.engineWarning,
    line: report.line.slice(0, 16).map(step => ({
      side: step.side, notation: step.notation, move: step.move, checking: step.checking, outcome: step.outcome
    }))
  };
}

async function sharedAnalysis(input, analyze) {
  if (!input || !Array.isArray(input.moves) || input.moves.length > 12) {
    throw invalid('请先生成要分享的局面分析。');
  }
  const position = studyPosition(input.fen, input.moves);
  const origin = validateImportedPosition(position.baseFen);
  const verified = analyze && input.proof === 'proven' ? await analyze(origin.fen, input.maxMoves) : null;
  const score = input.engine;
  return {
    fen: origin.fen, turn: side(origin.turn), status: origin.status,
    proof: verified?.proof.status === 'proven' ? 'proven' : 'unproven',
    reportedEngineScore: ['cp', 'mate'].includes(score?.type) && Number.isSafeInteger(score?.value)
      ? { type: score.type, value: score.value, bound: ['lower', 'upper'].includes(score.bound) ? score.bound : null }
      : null,
    line: position.playedLine.map(step => ({
      side: step.side, notation: step.notation, move: step.move, checking: step.checking, outcome: step.outcome
    }))
  };
}

async function analyzeCurrent(fen, analyze) {
  try { return await analyze(fen); }
  catch (error) {
    if (![429, 503].includes(error.status)) throw error;
    const { turn, status } = validateImportedPosition(fen);
    return buildImportedReport(fen, {
      status: status.state === 'playing' ? 'limit' : 'terminal', attacker: turn, maxMoves: 3, line: []
    }, null, '本次未能完成搜索，当前局面已按规则核验。');
  }
}

function coachResponseError(code, message) {
  return Object.assign(new Error(message), { status: 502, code: 'MODEL_GAME_RESPONSE_' + code });
}

function readGameCoachAnswer(choice) {
  if (choice?.finish_reason === 'length') throw coachResponseError('TRUNCATED', 'DeepSeek 的讲解超出了回复长度。');
  if (choice?.finish_reason === 'content_filter') throw coachResponseError('FILTERED', 'DeepSeek 没有生成这条讲解。');
  if (['insufficient_system_resource', 'aborted'].includes(choice?.finish_reason)) {
    throw coachResponseError('BUSY', 'DeepSeek 暂时无法完成讲解。');
  }
  const content = choice?.message?.content;
  if (content == null || (typeof content === 'string' && !content.trim())) {
    throw coachResponseError('EMPTY', 'DeepSeek 返回了空白讲解。');
  }
  if (typeof content !== 'string') throw coachResponseError('INVALID', 'DeepSeek 返回了无法显示的讲解。');

  let answer = content.trim();
  if (answer.startsWith('{')) {
    let reply;
    try { reply = JSON.parse(answer); }
    catch { throw coachResponseError('INVALID', 'DeepSeek 返回了无法显示的讲解。'); }
    if (typeof reply?.summary === 'string' && reply.summary.trim() && reply.summary.length <= 320 &&
        (reply.details === undefined || typeof reply.details === 'string')) {
      const summary = reply.summary.trim();
      const details = reply.details?.trim() || '';
      const distinctDetails = details === summary ? '' : details;
      answer = distinctDetails ? summary + '\n\n' + distinctDetails : summary;
      if (answer.length <= 12000) return { answer, summary, details: distinctDetails };
      throw coachResponseError('INVALID', 'DeepSeek 返回了无法显示的讲解。');
    }
    answer = reply?.answer;
  }
  // Older providers may still return plain text or the former answer envelope.
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 12000) {
    throw coachResponseError('INVALID', 'DeepSeek 返回了无法显示的讲解。');
  }
  return { answer: answer.trim() };
}

export async function replyToGameCoach(data, { analyze, fetchImpl }) {
  if (!['start', 'question', 'share'].includes(data.action)) throw invalid('无法识别此次教练操作，请重新发送。');
  const config = resolveModelConfig(data.modelSettings);
  const style = sanitizeCoachStyle(data.style);
  if (!style.name) throw invalid('请先选择已保存的教练。');
  const current = coachBoard(data.board);
  const starting = data.action === 'start';
  const question = text(data.question, 1200);
  if (data.action === 'question' && !question) throw invalid('请输入想问教练的问题。');
  const report = await analyzeCurrent(current.fen, analyze);
  const currentAnalysis = reportContext(report, current.mySide);
  const shared = data.action === 'share' ? await sharedAnalysis(data.shared, analyze) : null;
  const previousShare = data.action === 'question' && data.previousShare
    ? await sharedAnalysis(data.previousShare) : null;
  const history = Array.isArray(data.history) ? data.history.slice(-6).map(item => ({
    question: text(item?.question, 360), answer: text(item?.answer, 700),
    fen: text(item?.fen, 160), ply: Number.isSafeInteger(item?.ply) ? item.ply : null,
    sameBoardAsCurrent: item?.fen === current.fen, sameBranch: item?.sameBranch === true,
    reportFen: text(item?.reportFen, 160), action: text(item?.action, 12)
  })) : [];
  const changes = Array.isArray(data.changes) ? data.changes.slice(-12).map(item => ({
    action: text(item?.action, 24), ply: Number.isSafeInteger(item?.ply) ? item.ply : null,
    fromPly: Number.isSafeInteger(item?.fromPly) ? item.fromPly : null,
    move: item?.action === '悔棋' && !Number.isSafeInteger(item?.fromPly) ? '' : text(item?.move, 8),
    notation: text(item?.notation, 20)
  })) : [];
  const preferences = coachPreferences(style);
  const messages = [
    { role: 'system', content: [
      '你是中国象棋陪练，用简明中文回答。current 是发问时的盘面，其中的实际行棋方、棋子坐标、当前有效棋谱、最后一手和局面状态由程序核验。currentAnalysis 只分析这个盘面。',
      '用户说“现在”“刚才这步”或没有指定其他盘面时，使用 current 和 currentAnalysis。在内部核对手数、实际行棋方或最后一手，棋子位置以 current.pieces 为准。悔棋后被撤回的一手只在 changes，不能算当前有效棋谱；重做后恢复的一手已计入 current.moves。',
      'start 和 history 用于理解对话来历。历史答案、报告及其胜负判断只适用于各自的盘面。不要用旧局面的着法回答当前问题。sharedReport 和 previousShare 仅在讨论分享的报告时使用。',
      '首讲说明当前局面的结果或可解性；提问优先回答问题；分享时区分报告起点与当前棋盘。已终局和已核验强杀才可写成确定结论。未核验变化使用条件语气，引擎参考线路不能证明必胜。',
      'current.moves 为当前有效棋谱，每一方走一次计一手，move 包含起止坐标。selectedRange 非空时以选段前后局面为依据，解释双方如何配合或应对，集中讲最影响判断的几手。incompleteHistory 表示早期棋谱缺失，不推测缺失着法。history 中 sameBranch 为假的对话只能作为历史背景。',
      '输出单个 JSON 对象，字段为 summary 与 details，值都是简体中文纯文本字符串。summary 单独写成可独立阅读的答案，第一句直接回应棋局问题，省略寒暄、口头禅、格式说明与盘面核对过程。不要从 details 截取开头充当摘要。',
      '首次讲解的 summary 用一至两句说明局面重点。若已有经过验证的关键着法，直接写出着法和作用；只有引擎参考时，明确它是参考。普通追问能用一句话回答就用一句。选段提问先概括双方主要意图，确需分阶段时最多列三条短要点。分享分析时先答分享局面的重点。摘要最多 320 字。',
      'details 只放补充的关键着法、推演和分段依据。用短段落，说明具体着法怎样改变局势。没有补充内容时输出空字符串。避免重复摘要与界面已有的手数、行棋方、执方等元信息，除非该信息是棋理依据。preferences 的自定义语气只在 details 中体现，且不改变事实与证据强度。'
    ].join('\n') },
    { role: 'user', content: JSON.stringify({ action: data.action, preferences, coordinates: COORDINATE_SYSTEM,
      start: starting ? null : { fen: text(data.start?.fen, 160), ply: data.start?.ply },
      history, changes, previousShare, sharedReport: shared, current, currentAnalysis, question }) }
  ];
  const body = { ...buildCompletionBody(config, messages, 4096), response_format: { type: 'json_object' } };
  const result = await requestCompletion(config, body, fetchImpl, 65000);
  const reply = readGameCoachAnswer(result?.choices?.[0]);
  const redact = value => value.split(config.apiKey).join('［已隐藏密钥］');
  return {
    answer: redact(reply.answer),
    ...(reply.summary && { summary: redact(reply.summary), details: redact(reply.details) }),
    ...(starting && { report })
  };
}
