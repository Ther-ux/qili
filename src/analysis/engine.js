import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkedPosition } from '../training/training.js';
import { generateLegalMoves, moveToUci, uciToMove, applyMove, opposite, gameStatus } from '../../public/vendor/xiangqi.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const ENGINE_PATH = process.env.PIKAFISH_PATH || path.join(ROOT, 'engine', process.platform === 'win32' ? 'Pikafish-Windows-x86-64-universal.exe' : 'pikafish');
const NETWORK_PATH = path.join(ROOT, 'engine', 'pikafish.nnue');
let running = 0;
const waiting = [];

export function engineAvailable() { return existsSync(ENGINE_PATH) && existsSync(NETWORK_PATH); }

export function validatePV(fen, tokens) {
  let { board, turn } = checkedPosition(fen);
  const moves = [];
  for (const token of tokens.slice(0, 12)) {
    if (!generateLegalMoves(board, turn).some(move => moveToUci(move) === token)) break;
    moves.push(token);
    board = applyMove(board, uciToMove(token));
    turn = opposite(turn);
  }
  return moves;
}

async function acquire(signal) {
  signal?.throwIfAborted();
  if (running < 1) { running++; return; }
  if (waiting.length >= 3) throw Object.assign(new Error('引擎忙，请稍后再试。'), { status: 429 });
  await new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    };
    const cancel = () => {
      waiting.splice(waiting.indexOf(start), 1);
      reject(signal.reason);
    };
    waiting.push(start);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}
function release() { if (waiting.length) waiting.shift()(); else running--; }

export async function analyze(fen, moveTime = 600, { signal } = {}) {
  checkedPosition(fen);
  if (!engineAvailable()) throw Object.assign(new Error('棋力引擎尚未就绪，请运行准备脚本。'), { status: 503 });
  await acquire(signal);
  try { return await runEngine(fen, Math.max(100, Math.min(1200, moveTime)), { signal }); }
  finally { release(); }
}

export async function analyzeCandidates(fen, candidates = [], moveTime = 220, { signal } = {}) {
  const {board,turn}=checkedPosition(fen),legal=generateLegalMoves(board,turn).map(moveToUci);
  if(!Array.isArray(candidates)||candidates.length>4||candidates.some(m=>!legal.includes(m)))throw Object.assign(new Error('待比较着法必须是当前局面的合法走法。'),{status:400});
  if(!engineAvailable())throw Object.assign(new Error('棋力引擎尚未就绪。'),{status:503});
  await acquire(signal);
  try {
    return await runEngine(fen, Math.max(100, Math.min(600, moveTime)), {
      searchMoves: [...new Set(candidates)], multiPv: Math.min(4, candidates.length || 3, legal.length), signal
    });
  }
  finally{release();}
}

function runEngine(fen, moveTime, { searchMoves = [], multiPv = 1, signal } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    // Each analysis gets its own process: no cross-user board or broadcast state.
    const child = spawn(ENGINE_PATH, [], { cwd: path.dirname(ENGINE_PATH), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = createInterface({ input: child.stdout });
    let result = {}, settled = false, stderr = ''; const frames=new Map(); let completedFrame=[];
    const timer = setTimeout(() => finish(new Error('引擎分析超时。')), 12000);
    const send = command => { if (!child.stdin.destroyed) child.stdin.write(`${command}\n`); };
    const cancel = () => finish(new Error('引擎请求已取消。'));
    signal?.addEventListener('abort', cancel, { once: true });
    function finish(error, value) {
      if (settled) return;
      signal?.removeEventListener('abort', cancel);
      settled = true; clearTimeout(timer); lines.close(); child.kill();
      if (error) reject(Object.assign(error, { status: 503 })); else resolve(value);
    }
    child.on('error', () => finish(new Error('无法启动棋力引擎，请检查安装与平台。')));
    child.stdin.on('error', () => {});
    child.stderr.on('data', buffer => { stderr = (stderr + buffer.toString()).slice(-2000); });
    child.on('exit', () => { if (!settled) finish(new Error(`引擎提前结束${stderr ? '，请检查权重文件和运行环境' : ''}。`)); });
    lines.on('line', line => {
      if (line === 'uciok') {
        send('setoption name Threads value 1'); send('setoption name Hash value 64');
        send(`setoption name MultiPV value ${Math.max(1,multiPv)}`);
        send(`setoption name EvalFile value ${NETWORK_PATH}`); send('isready');
      } else if (line === 'readyok') {
        send(`position fen ${fen}`); send(`go movetime ${moveTime}${searchMoves.length?' searchmoves '+searchMoves.join(' '):''}`);
      } else if (line.startsWith('info ') && line.includes(' pv ')) {
        const score = line.match(/ score (cp|mate) (-?\d+)/);
        const rank=Number(line.match(/ multipv (\d+)/)?.[1]||1);
        const entry={depth:Number(line.match(/ depth (\d+)/)?.[1]||0),score:score?{type:score[1],value:Number(score[2]),perspective:'side-to-move',bound:line.includes(' lowerbound ')?'lower':line.includes(' upperbound ')?'upper':null}:null,pv:validatePV(fen,line.split(' pv ')[1].trim().split(/\s+/))};
        if(entry.pv.length){
          const frame=frames.get(entry.depth)||new Map(); frame.set(rank,entry);frames.set(entry.depth,frame);
          // Never compare ranks from different, partly completed iterations.
          if(Array.from({length:Math.max(1,multiPv)},(_,i)=>i+1).every(n=>frame.has(n))&&entry.depth>=(completedFrame[0]?.depth||0))completedFrame=[...frame].sort((a,b)=>a[0]-b[0]).map(([rank,item])=>({...item,rank,move:item.pv[0]}));
        }
        if(rank===1)result=entry;
      } else if (line.startsWith('bestmove ')) {
        const bestMove = line.split(/\s+/)[1];
        if (!validatePV(fen, [bestMove]).length) return finish(new Error('引擎没有返回可验证的合法走法。'));
        const { board, turn } = checkedPosition(fen);
        const immediateOutcome = gameStatus(applyMove(board, uciToMove(bestMove)), opposite(turn));
        finish(null, { ...result, bestMove, variations:completedFrame, immediateOutcome, source: 'Pikafish', moveTime, label: '当前搜索条件下的推荐；不是唯一正确答案的证明。引擎 mate 分值也可能包含困毙，绝杀须另外核验将军状态。' });
      }
    });
    send('uci');
  });
}
