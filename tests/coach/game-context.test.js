import test from 'node:test';
import assert from 'node:assert/strict';
import { START_FEN } from '../../public/vendor/xiangqi.js';
import { coachBoard, replyToGameCoach } from '../../src/coach/game-coach.js';
import { relatedHistory } from '../../public/games/game-coach.js';
import { coachPreferences, sanitizeCoachStyle } from '../../public/coach/coach-styles.js';
import { buildLearnerContext } from '../../src/coach/learner-context.js';
import { buildImportedReport } from '../../src/import/imported-position.js';

test('coach verifies both sides beyond eighty plies and reconstructs selected endpoints', () => {
  const cycle = ['a0a1', 'a9a8', 'a1a0', 'a8a9'];
  const moves = Array.from({ length: 21 }, () => cycle).flat();
  const board = { fen: START_FEN, baseFen: START_FEN, moves, ply: 84, mySide: 'b', range: { from: 81, to: 84 } };
  const current = coachBoard(board);
  assert.deepEqual(current.moves.map(item => item.move), moves);
  assert.deepEqual(current.moves.slice(-4).map(item => item.side), ['红方', '黑方', '红方', '黑方']);
  assert.equal(current.selectedRange.beforeFen, current.baseFen);
  assert.equal(current.selectedRange.afterFen, current.fen);
  assert.equal(current.incompleteHistory, false);
  const legacy = coachBoard({ ...board, moves: cycle });
  assert.equal(legacy.incompleteHistory, true);
  assert.equal(legacy.firstRecordedPly, 81);
  assert.throws(() => coachBoard({ ...board, moves: cycle, range: { from: 1, to: 84 } }), /重新选择/);
  assert.throws(() => coachBoard({ ...board, fen: START_FEN.replace(' w ', ' b ') }), /对不上/);
  assert.throws(() => coachBoard({ ...board, ply: 1025, moves: Array(1025).fill(cycle[0]) }), /1024/);
});

test('recent dialogue and selected older excerpts keep their branch identity', () => {
  const board = { moves: ['a0a1', 'a9a8'], baseFen: START_FEN, ply: 2, range: { from: 1, to: 2 } };
  const entries = Array.from({ length: 9 }, (_, index) => ({
    board: { ...board, moves: index === 1 || index === 8 ? ['i0i1'] : ['a0a1'], ply: 1 },
    action: 'question', question: String(index), answer: '答'.repeat(1000)
  }));
  const result = relatedHistory(entries, board);
  assert.deepEqual(result.map(item => item.question), ['0', '2', '5', '6', '7', '8']);
  assert.equal(result[0].answer.length, 220);
  assert.equal(result.at(-1).answer.length, 700);
  assert.equal(result.at(-1).sameBranch, false);
});

test('game coach requests independent summaries and preserves legacy responses and errors', async () => {
  const data = {
    action: 'start', style: { name: '复盘教练' },
    board: { fen: START_FEN, baseFen: START_FEN, moves: [], ply: 0, mySide: 'w' },
    modelSettings: { apiKey: 'test-key-redacted' }
  };
  const proof = { status: 'not-found', maxMoves: 3, line: [] };
  const respond = (content, finishReason = 'stop') => replyToGameCoach(data, {
    analyze: async fen => buildImportedReport(fen, proof),
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.response_format, { type: 'json_object' });
      assert.equal(body.max_tokens, 4096);
      return { ok: true, json: async () => ({ choices: [{ finish_reason: finishReason, message: { content } }] }) };
    }
  });
  const result = await respond('当前红方行棋。\n先观察中路。test-key-redacted');
  assert.equal(result.answer, '当前红方行棋。\n先观察中路。［已隐藏密钥］');
  assert.equal(result.report.fen, START_FEN);
  const structured = await respond(JSON.stringify({
    summary: '红方可先抢中路。', details: '比较中炮与边炮。test-key-redacted'
  }));
  assert.equal(structured.summary, '红方可先抢中路。');
  assert.equal(structured.details, '比较中炮与边炮。［已隐藏密钥］');
  assert.equal(structured.answer, structured.summary + '\n\n' + structured.details);
  const short = await respond(JSON.stringify({ summary: '先看中路。', details: '先看中路。' }));
  assert.equal(short.details, '');
  assert.equal(short.answer, short.summary);
  await assert.rejects(() => respond('   '), { code: 'MODEL_GAME_RESPONSE_EMPTY' });
  await assert.rejects(() => respond('尚未完成', 'length'), { code: 'MODEL_GAME_RESPONSE_TRUNCATED' });
  await assert.rejects(() => respond('', 'content_filter'), { code: 'MODEL_GAME_RESPONSE_FILTERED' });
});

test('optional coach settings retain all custom choices, empty profiles and legacy presets', () => {
  const style = sanitizeCoachStyle({ version: 2, name: '留白' });
  assert.deepEqual(coachPreferences(style), {});
  assert.deepEqual(buildLearnerContext({ profile: style.profile }).profile, {});
  const custom = Object.fromEntries(['ageBand', 'level', 'pace', 'goal', 'method', 'hints',
    'focus', 'detail', 'notation', 'tone', 'reviewOrder'].map(key => [key, 'custom:我的' + key]));
  const saved = sanitizeCoachStyle({ ...style, ...custom, profile: custom });
  const prefs = coachPreferences(sanitizeCoachStyle(JSON.parse(JSON.stringify(saved))));
  assert.equal(Object.keys(prefs).length, 11);
  assert.equal(prefs.age, '我的ageBand');
  assert.equal(prefs.reviewOrder, '我的reviewOrder');
  assert.equal(coachPreferences(sanitizeCoachStyle({ name: '旧教练' })).method, '直接讲解');
});
