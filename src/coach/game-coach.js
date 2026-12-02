import { sanitizeCoachStyle, STYLE_OPTIONS } from '../../public/coach/coach-styles.js';
import { AGE_LABELS, LEVEL_LABELS, GOAL_LABELS, PACE_LABELS } from '../../public/coach/learner-profile.js';
import { COORDINATE_SYSTEM, serializeBoard } from '../../public/board/board-state.js';
import { validateImportedPosition } from '../import/imported-position.js';
import { buildCompletionBody, requestCompletion, resolveModelConfig } from '../model/model-client.js';
import { studyPosition } from './study-coach.js';

const invalid = message => Object.assign(new Error(message), { status: 400 });
const side = value => value === 'w' ? '红方' : '黑方';
const text = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';

export function coachBoard(input) {
  if (!input || !Number.isSafeInteger(input.ply) || !Array.isArray(input.moves) ||
      input.ply < input.moves.length || !['w', 'b'].includes(input.mySide)) {
    throw invalid('棋谱信息不完整，请重新打开对局后重试。');
  }
  const position = studyPosition(input.baseFen, input.moves);
  if (position.fen !== input.fen) throw invalid('棋谱和棋盘对不上，请重新打开对局后重试。');
  const { turn, status } = validateImportedPosition(position.fen);
  return {
    fen: position.fen, ply: input.ply, turn: side(turn), mySide: side(input.mySide), status,
    pieces: serializeBoard(position.fen).pieces.map(({ square, side, name }) => ({ square, side, name })),
    moves: position.playedLine.map((step, index) => ({
      ply: input.ply - input.moves.length + index + 1, notation: step.notation, move: step.move, side: step.side
    }))
  };
}

function reportContext(report, mySide) {
  return {
    fen: report.fen, turn: side(report.turn), mySide,
    status: report.status, proof: { status: report.proof.status, maxMoves: report.proof.maxMoves },
    conclusion: report.conclusion, engine: report.engine?.score, engineWarning: report.engineWarning,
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

export async function replyToGameCoach(data, { analyze, fetchImpl }) {
  if (!['start', 'question', 'share'].includes(data.action)) throw invalid('无法识别此次教练操作，请重新发送。');
  const config = resolveModelConfig(data.modelSettings);
  const style = sanitizeCoachStyle(data.style);
  if (!style.name) throw invalid('请先选择已保存的教练。');
  const current = coachBoard(data.board);
  const starting = data.action === 'start';
  const question = text(data.question, 1200);
  if (data.action === 'question' && !question) throw invalid('请输入想问教练的问题。');
  const report = starting ? await analyze(current.fen) : null;
  const analysis = starting ? reportContext(report, current.mySide)
    : data.action === 'share' ? await sharedAnalysis(data.shared, analyze) : null;
  const previousShare = data.action === 'question' && data.previousShare
    ? await sharedAnalysis(data.previousShare) : null;
  const history = Array.isArray(data.history) ? data.history.slice(-4).map(item => ({
    question: text(item?.question, 360), answer: text(item?.answer, 700),
    fen: text(item?.fen, 160), reportFen: text(item?.reportFen, 160), action: text(item?.action, 12)
  })) : [];
  const changes = Array.isArray(data.changes) ? data.changes.slice(-12).map(item => ({
    action: text(item?.action, 24), ply: Number.isSafeInteger(item?.ply) ? item.ply : null, move: text(item?.move, 8)
  })) : [];
  const profile = style.profile;
  const preferences = {
    age: AGE_LABELS[profile.ageBand], level: LEVEL_LABELS[profile.level], goal: GOAL_LABELS[profile.goal],
    pace: PACE_LABELS[profile.pace], method: STYLE_OPTIONS.method[style.method],
    hints: STYLE_OPTIONS.hints[style.hints], focus: STYLE_OPTIONS.focus[style.focus], notes: style.notes
  };
  const messages = [
    { role: 'system', content: '你是中国象棋陪练。根据输入的实时盘面、实际行棋方和用户执方，用简明中文答复。start 先说明红黑双方在当前局面的结果或可解性，再按风格指导；question 优先回答问题；share 解释该报告并区分报告起点与实时棋盘。只把已终局或本地已验证强杀写成确定结论；参考线路和历史答复不能证明起点必胜。未核验的变化用条件语气。悔棋、重做和改走后，以 current 的有效棋谱为准。风格备注只作为教学偏好。禁止把分析起点当成当前盘面。只返回 JSON，字段 answer 为纯文本。' },
    { role: 'user', content: JSON.stringify({ action: data.action, preferences, current, coordinates: COORDINATE_SYSTEM,
      start: starting ? null : { fen: text(data.start?.fen, 160), ply: data.start?.ply, verdict: text(data.startVerdict, 100) },
      history, changes, question, analysis, previousShare }) }
  ];
  const result = await requestCompletion(config, buildCompletionBody(config, messages, 2400), fetchImpl, 65000);
  let answer;
  try {
    const choice = result?.choices?.[0];
    if (choice?.finish_reason === 'length') throw new Error();
    answer = JSON.parse(choice?.message?.content)?.answer;
    if (typeof answer !== 'string' || !answer.trim() || answer.length > 12000) throw new Error();
  } catch {
    throw Object.assign(new Error('教练回复没有完整返回，请重试。'), { status: 502, code: 'MODEL_GAME_RESPONSE_INVALID' });
  }
  return { answer: answer.trim().split(config.apiKey).join('［已隐藏密钥］'), ...(starting && { report }) };
}
