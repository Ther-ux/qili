import * as THREE from '../vendor/three.module.min.js';

/**
 * Generates height & normal maps for the Hero monumental Xiangqi piece
 * so the GLSL dot-matrix shader renders 3D carved calligraphy and rim grooves.
 */
export function createHeroReliefTextures(char = '帥') {
  const size = 1024;
  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d');

  hCtx.fillStyle = '#a8a8a8';
  hCtx.fillRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;

  hCtx.strokeStyle = '#ffffff';
  hCtx.lineWidth = 44;
  hCtx.beginPath();
  hCtx.arc(cx, cy, size * 0.43, 0, Math.PI * 2);
  hCtx.stroke();

  hCtx.strokeStyle = '#181818';
  hCtx.lineWidth = 22;
  hCtx.beginPath();
  hCtx.arc(cx, cy, size * 0.365, 0, Math.PI * 2);
  hCtx.stroke();

  hCtx.strokeStyle = '#dcdcdc';
  hCtx.lineWidth = 8;
  hCtx.beginPath();
  hCtx.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
  hCtx.stroke();

  hCtx.save();
  hCtx.fillStyle = '#161616';
  hCtx.font = '900 470px "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif';
  hCtx.textAlign = 'center';
  hCtx.textBaseline = 'middle';
  hCtx.shadowColor = 'rgba(0,0,0,0.9)';
  hCtx.shadowBlur = 10;
  hCtx.fillText(char, cx, cy + 16);
  hCtx.restore();

  const src = hCtx.getImageData(0, 0, size, size).data;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);
  const dst = nImg.data;

  const sample = (x, y) => {
    const sx = Math.max(0, Math.min(size - 1, x));
    const sy = Math.max(0, Math.min(size - 1, y));
    return src[(sy * size + sx) * 4] / 255;
  };

  const strength = 5.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      dst[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const reliefTex = new THREE.CanvasTexture(hCanvas);
  reliefTex.colorSpace = THREE.NoColorSpace;
  reliefTex.needsUpdate = true;

  const normalTex = new THREE.CanvasTexture(nCanvas);
  normalTex.colorSpace = THREE.NoColorSpace;
  normalTex.needsUpdate = true;

  return { reliefTex, normalTex };
}

/**
 * Generates the dark obsidian + vermilion-red 9x10 Xiangqi board texture
 * with alternating dotted grid-cell matrix, river markings, and star brackets.
 */
export function createXiangqiBoardTexture(boardWidth, boardDepth, gridMarginX, gridMarginZ) {
  const w = 2048;
  const h = Math.round(w * (boardDepth / boardWidth));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#060607';
  ctx.fillRect(0, 0, w, h);

  const padX = (gridMarginX / boardWidth) * w;
  const padY = (gridMarginZ / boardDepth) * h;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;
  const cellW = usableW / 8;
  const cellH = usableH / 9;

  const toX = (gx) => padX + gx * cellW;
  const toY = (gy) => padY + (9 - gy) * cellH;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.13)';
  for (let gx = 0; gx < 8; gx++) {
    for (let gy = 0; gy < 9; gy++) {
      if (gy === 4) continue;
      if ((gx + gy) % 2 === 1) continue;

      const x0 = padX + gx * cellW;
      const y0 = padY + (8 - gy) * cellH;
      const dots = 5;
      const insetX = cellW * 0.14;
      const insetY = cellH * 0.14;
      const stepX = (cellW - insetX * 2) / (dots - 1);
      const stepY = (cellH - insetY * 2) / (dots - 1);

      for (let ix = 0; ix < dots; ix++) {
        for (let iy = 0; iy < dots; iy++) {
          ctx.beginPath();
          ctx.arc(x0 + insetX + ix * stepX, y0 + insetY + iy * stepY, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  const redLine = 'rgba(255, 45, 22, 0.62)';
  const outerRedLine = 'rgba(255, 45, 22, 0.8)';
  ctx.strokeStyle = redLine;
  ctx.lineWidth = 3.2;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 45, 22, 0.34)';
  ctx.lineWidth = 5;
  ctx.strokeRect(padX - 18, padY - 18, usableW + 36, usableH + 36);
  ctx.restore();

  for (let gy = 0; gy <= 9; gy++) {
    const py = toY(gy);
    ctx.strokeStyle = gy === 0 || gy === 9 ? outerRedLine : redLine;
    ctx.lineWidth = gy === 0 || gy === 9 ? 4.2 : 3.0;
    ctx.beginPath();
    ctx.moveTo(toX(0), py);
    ctx.lineTo(toX(8), py);
    ctx.stroke();
  }

  for (let gx = 0; gx <= 8; gx++) {
    const px = toX(gx);
    ctx.strokeStyle = gx === 0 || gx === 8 ? outerRedLine : redLine;
    ctx.lineWidth = gx === 0 || gx === 8 ? 4.2 : 3.0;
    if (gx === 0 || gx === 8) {
      ctx.beginPath();
      ctx.moveTo(px, toY(9));
      ctx.lineTo(px, toY(0));
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(px, toY(9));
      ctx.lineTo(px, toY(5));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px, toY(4));
      ctx.lineTo(px, toY(0));
      ctx.stroke();
    }
  }

  ctx.strokeStyle = redLine;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(toX(3), toY(0));
  ctx.lineTo(toX(5), toY(2));
  ctx.moveTo(toX(5), toY(0));
  ctx.lineTo(toX(3), toY(2));
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(toX(3), toY(7));
  ctx.lineTo(toX(5), toY(9));
  ctx.moveTo(toX(5), toY(7));
  ctx.lineTo(toX(3), toY(9));
  ctx.stroke();

  const drawCrosshair = (gx, gy) => {
    const cx = toX(gx);
    const cy = toY(gy);
    const gap = 12;
    const arm = 18;
    ctx.strokeStyle = 'rgba(255, 45, 22, 0.72)';
    ctx.lineWidth = 2.6;

    const corners = [
      [-1, -1, gx > 0],
      [1, -1, gx < 8],
      [-1, 1, gx > 0],
      [1, 1, gx < 8],
    ];
    for (const [sx, sy, allowed] of corners) {
      if (!allowed) continue;
      ctx.beginPath();
      ctx.moveTo(cx + sx * (gap + arm), cy + sy * gap);
      ctx.lineTo(cx + sx * gap, cy + sy * gap);
      ctx.lineTo(cx + sx * gap, cy + sy * (gap + arm));
      ctx.stroke();
    }
  };

  [
    [1, 2], [7, 2], [0, 3], [2, 3], [4, 3], [6, 3], [8, 3],
    [1, 7], [7, 7], [0, 6], [2, 6], [4, 6], [6, 6], [8, 6],
  ].forEach(([gx, gy]) => drawCrosshair(gx, gy));

  ctx.save();
  const riverY = (toY(4) + toY(5)) / 2;
  ctx.fillStyle = 'rgba(255, 45, 22, 0.28)';
  ctx.font = '700 68px "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('楚   河', toX(2), riverY + 4);
  ctx.fillText('漢   界', toX(6), riverY + 4);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates crisp 512x512 top-face texture for each Xiangqi piece.
 */
export function createPieceFaceTexture(char, side, highlight) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const cx = size / 2;
  const cy = size / 2;

  let bgColor = side === 'red' ? '#e5e3df' : '#202024';
  let ringColor = side === 'red' ? 'rgba(130, 32, 22, 0.65)' : 'rgba(255, 255, 255, 0.2)';
  let inkColor = side === 'red' ? '#1c1817' : '#c6c6cc';

  if (highlight === 'coral') {
    bgColor = '#e8746d';
    ringColor = 'rgba(40, 12, 10, 0.55)';
    inkColor = '#180a09';
  } else if (highlight === 'crimson') {
    bgColor = '#9e221b';
    ringColor = 'rgba(255, 210, 200, 0.48)';
    inkColor = '#f5d8d5';
  }

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(cx - 40, cy - 40, 30, cx, cy, size * 0.5);
  grad.addColorStop(0, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(0,0,0,0.14)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.4, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.355, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = inkColor;
  ctx.font = '900 228px "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(char, cx, cy + 12);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
