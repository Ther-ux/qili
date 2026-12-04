import { validateImportedPosition } from '../import/imported-position.js';
import { generateLegalMoves, moveToUci } from '../../public/vendor/xiangqi.js';

const thinkingTime = new Map([['beginner', 200], ['standard', 600], ['challenge', 1200]]);
const fail = (status, message) => Object.assign(new Error(message), { status });

export async function opponentMove({ fen, difficulty }, { analyze, compare, ready, signal }) {
  const time = thinkingTime.get(difficulty);
  if (!time) throw fail(400, '请选择有效的陪练难度。');
  const position = validateImportedPosition(fen);
  if (position.status.state !== 'playing') throw fail(409, '对局已结束，引擎无需走棋。');
  if (!ready()) throw fail(503, 'Pikafish 尚未就绪，请检查本地引擎和权重文件。');

  const useCandidates = difficulty === 'beginner' && compare;
  const result = await (useCandidates
    ? compare(position.fen, [], time, { signal })
    : analyze(position.fen, time, { signal }));
  const legal = new Set(generateLegalMoves(position.board, position.turn).map(moveToUci));
  if (!legal.has(result?.bestMove)) throw fail(503, '引擎未返回合法着法，请重试。');
  if (useCandidates) {
    const candidates = [...new Set((result.variations ?? []).slice(0, 3)
      .map(entry => entry.move).filter(move => legal.has(move)))];
    if (candidates.length === 3) return { move: candidates[Math.floor(Math.random() * candidates.length)] };
  }
  return { move: result.bestMove };
}
