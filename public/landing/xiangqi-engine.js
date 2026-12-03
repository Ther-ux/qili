export const PIECE_CHAR = {
  red: {
    G: '帥',
    A: '仕',
    E: '相',
    H: '傌',
    R: '俥',
    C: '炮',
    S: '兵',
  },
  black: {
    G: '將',
    A: '士',
    E: '象',
    H: '馬',
    R: '車',
    C: '砲',
    S: '卒',
  },
};

const RED_FILE_CHARS = ['九', '八', '七', '六', '五', '四', '三', '二', '一'];
const RED_NUM_CHARS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const BLACK_FILE_CHARS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export function createInitialPieces() {
  const pieces = [];
  let seq = 0;
  const add = (side, type, x, y) => {
    pieces.push({ id: `${side}-${type}-${seq++}`, side, type, x, y });
  };

  const backRow = ['R', 'H', 'E', 'A', 'G', 'A', 'E', 'H', 'R'];
  backRow.forEach((t, x) => add('red', t, x, 0));
  add('red', 'C', 1, 2);
  add('red', 'C', 7, 2);
  [0, 2, 4, 6, 8].forEach((x) => add('red', 'S', x, 3));

  backRow.forEach((t, x) => add('black', t, x, 9));
  add('black', 'C', 1, 7);
  add('black', 'C', 7, 7);
  [0, 2, 4, 6, 8].forEach((x) => add('black', 'S', x, 6));

  return pieces;
}

function buildGrid(pieces) {
  const grid = Array.from({ length: 9 }, () => Array(10).fill(null));
  for (const p of pieces) {
    grid[p.x][p.y] = p;
  }
  return grid;
}

function inBoard(x, y) {
  return x >= 0 && x <= 8 && y >= 0 && y <= 9;
}

function inPalace(x, y, side) {
  if (x < 3 || x > 5) return false;
  return side === 'red' ? y >= 0 && y <= 2 : y >= 7 && y <= 9;
}

function getPseudoMoves(piece, grid) {
  const targets = [];
  const { x, y, side, type } = piece;

  const canLand = (nx, ny) => {
    if (!inBoard(nx, ny)) return false;
    const occ = grid[nx][ny];
    return !occ || occ.side !== side;
  };

  switch (type) {
    case 'G': {
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (inPalace(nx, ny, side) && canLand(nx, ny)) {
          targets.push({ x: nx, y: ny });
        }
      }
      break;
    }

    case 'A': {
      const dirs = [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ];
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (inPalace(nx, ny, side) && canLand(nx, ny)) {
          targets.push({ x: nx, y: ny });
        }
      }
      break;
    }

    case 'E': {
      const dirs = [
        [2, 2],
        [2, -2],
        [-2, 2],
        [-2, -2],
      ];
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        const eyeX = x + dx / 2;
        const eyeY = y + dy / 2;
        const ownHalf = side === 'red' ? ny <= 4 : ny >= 5;
        if (inBoard(nx, ny) && ownHalf && !grid[eyeX][eyeY] && canLand(nx, ny)) {
          targets.push({ x: nx, y: ny });
        }
      }
      break;
    }

    case 'H': {
      const jumps = [
        { dx: 1, dy: 2, legX: 0, legY: 1 },
        { dx: -1, dy: 2, legX: 0, legY: 1 },
        { dx: 1, dy: -2, legX: 0, legY: -1 },
        { dx: -1, dy: -2, legX: 0, legY: -1 },
        { dx: 2, dy: 1, legX: 1, legY: 0 },
        { dx: 2, dy: -1, legX: 1, legY: 0 },
        { dx: -2, dy: 1, legX: -1, legY: 0 },
        { dx: -2, dy: -1, legX: -1, legY: 0 },
      ];
      for (const j of jumps) {
        const lx = x + j.legX;
        const ly = y + j.legY;
        const nx = x + j.dx;
        const ny = y + j.dy;
        if (inBoard(nx, ny) && !grid[lx][ly] && canLand(nx, ny)) {
          targets.push({ x: nx, y: ny });
        }
      }
      break;
    }

    case 'R': {
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        let nx = x + dx;
        let ny = y + dy;
        while (inBoard(nx, ny)) {
          const occ = grid[nx][ny];
          if (!occ) {
            targets.push({ x: nx, y: ny });
          } else {
            if (occ.side !== side) {
              targets.push({ x: nx, y: ny });
            }
            break;
          }
          nx += dx;
          ny += dy;
        }
      }
      break;
    }

    case 'C': {
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        let nx = x + dx;
        let ny = y + dy;
        let jumped = false;
        while (inBoard(nx, ny)) {
          const occ = grid[nx][ny];
          if (!jumped) {
            if (!occ) {
              targets.push({ x: nx, y: ny });
            } else {
              jumped = true;
            }
          } else if (occ) {
            if (occ.side !== side) {
              targets.push({ x: nx, y: ny });
            }
            break;
          }
          nx += dx;
          ny += dy;
        }
      }
      break;
    }

    case 'S': {
      const forward = side === 'red' ? 1 : -1;
      const crossedRiver = side === 'red' ? y >= 5 : y <= 4;
      if (canLand(x, y + forward)) {
        targets.push({ x, y: y + forward });
      }
      if (crossedRiver) {
        if (canLand(x - 1, y)) targets.push({ x: x - 1, y });
        if (canLand(x + 1, y)) targets.push({ x: x + 1, y });
      }
      break;
    }
  }

  return targets;
}

function generalsFacing(grid) {
  let redGen = null;
  let blackGen = null;

  for (let x = 3; x <= 5; x++) {
    for (let y = 0; y <= 2; y++) {
      const p = grid[x][y];
      if (p && p.type === 'G' && p.side === 'red') redGen = p;
    }
    for (let y = 7; y <= 9; y++) {
      const p = grid[x][y];
      if (p && p.type === 'G' && p.side === 'black') blackGen = p;
    }
  }

  if (!redGen || !blackGen || redGen.x !== blackGen.x) return false;
  for (let y = redGen.y + 1; y < blackGen.y; y++) {
    if (grid[redGen.x][y]) return false;
  }
  return true;
}

function isInCheck(pieces, side) {
  const grid = buildGrid(pieces);
  const gen = pieces.find((p) => p.side === side && p.type === 'G');
  if (!gen) return true;
  if (generalsFacing(grid)) return true;

  const enemy = side === 'red' ? 'black' : 'red';
  for (const p of pieces) {
    if (p.side !== enemy) continue;
    const moves = getPseudoMoves(p, grid);
    if (moves.some((m) => m.x === gen.x && m.y === gen.y)) {
      return true;
    }
  }
  return false;
}

export function applyMoveToPieces(pieces, pieceId, toX, toY) {
  return pieces
    .filter((p) => !(p.x === toX && p.y === toY && p.id !== pieceId))
    .map((p) => (p.id === pieceId ? { ...p, x: toX, y: toY } : p));
}

export function getLegalTargetsForPiece(pieces, piece) {
  const grid = buildGrid(pieces);
  const pseudo = getPseudoMoves(piece, grid);
  return pseudo.filter((t) => {
    const nextPieces = applyMoveToPieces(pieces, piece.id, t.x, t.y);
    return !isInCheck(nextPieces, piece.side);
  });
}

export function formatXiangqiNotation(piece, toX, toY, pieces) {
  const name = PIECE_CHAR[piece.side][piece.type];
  const isRed = piece.side === 'red';
  const fileLabel = isRed ? RED_FILE_CHARS[piece.x] : BLACK_FILE_CHARS[piece.x];
  const targetFileLabel = isRed ? RED_FILE_CHARS[toX] : BLACK_FILE_CHARS[toX];

  const sameFileSiblings = pieces.filter(
    (p) => p.side === piece.side && p.type === piece.type && p.x === piece.x && p.id !== piece.id
  );

  let prefix = `${name}${fileLabel}`;
  if (sameFileSiblings.length === 1) {
    const other = sameFileSiblings[0];
    const isFront = isRed ? piece.y > other.y : piece.y < other.y;
    prefix = `${isFront ? '前' : '後'}${name}`;
  }

  const dy = toY - piece.y;
  if (dy === 0) {
    return `${prefix}平${targetFileLabel}`;
  }

  const forward = isRed ? dy > 0 : dy < 0;
  const dir = forward ? '進' : '退';
  if (['G', 'R', 'C', 'S'].includes(piece.type)) {
    const dist = Math.abs(dy);
    const distChar = isRed ? RED_NUM_CHARS[dist] : String(dist);
    return `${prefix}${dir}${distChar}`;
  }
  return `${prefix}${dir}${targetFileLabel}`;
}

export function pickRandomMove(pieces, side, recentPieceIds = []) {
  const sidePieces = pieces.filter((p) => p.side === side);
  const candidates = [];

  for (const piece of sidePieces) {
    const targets = getLegalTargetsForPiece(pieces, piece);
    if (targets.length > 0) {
      candidates.push({ piece, targets });
    }
  }

  if (candidates.length === 0) return null;

  const fresh = candidates.filter((c) => !recentPieceIds.includes(c.piece.id));
  const pool = fresh.length > 0 ? fresh : candidates;

  const chosenCandidate = pool[Math.floor(Math.random() * pool.length)];
  const { piece, targets } = chosenCandidate;

  const grid = buildGrid(pieces);
  const captureTargets = targets.filter((t) => grid[t.x][t.y] !== null);
  const useCapture = captureTargets.length > 0 && Math.random() < 0.65;
  const targetPool = useCapture ? captureTargets : targets;
  const dest = targetPool[Math.floor(Math.random() * targetPool.length)];
  const captured = grid[dest.x][dest.y];

  const move = {
    pieceId: piece.id,
    side: piece.side,
    type: piece.type,
    fromX: piece.x,
    fromY: piece.y,
    toX: dest.x,
    toY: dest.y,
    capturedId: captured ? captured.id : null,
    capturedType: captured ? captured.type : null,
    notation: formatXiangqiNotation(piece, dest.x, dest.y, pieces),
    legalTargetsCount: targets.length,
  };

  return { move, allLegalTargets: targets };
}
