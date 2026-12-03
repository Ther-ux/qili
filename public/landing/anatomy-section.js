import * as THREE from '../vendor/three.module.min.js';
import {
  applyMoveToPieces,
  createInitialPieces,
  pickRandomMove,
  PIECE_CHAR,
} from './xiangqi-engine.js';
import {
  createPieceFaceTexture,
  createXiangqiBoardTexture,
} from './xiangqi-textures.js';

const CELL_X = 1.02;
const CELL_Z = 1.02;
const BOARD_W = 8 * CELL_X + 1.25;
const BOARD_D = 9 * CELL_Z + 1.25;
const BOARD_H = 0.34;
const PIECE_BASE_Y = 0.005;

const STAGES = [
  { num: '01', label: 'OBSERVE · 观局' },
  { num: '02', label: 'CALCULATE · 推演' },
  { num: '03', label: 'COMMIT · 落子' },
  { num: '04', label: 'RESPOND · 应手' },
];

function gridToWorld(gx, gy) {
  return [(gx - 4) * CELL_X, (4.5 - gy) * CELL_Z];
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function createSingleRoundPlan(excludeRedId, excludeBlackId) {
  const initialPieces = createInitialPieces();
  const redChoice = pickRandomMove(initialPieces, 'red', excludeRedId ? [excludeRedId] : []);
  const afterRed = applyMoveToPieces(
    initialPieces,
    redChoice.move.pieceId,
    redChoice.move.toX,
    redChoice.move.toY
  );
  const blackChoice = pickRandomMove(afterRed, 'black', excludeBlackId ? [excludeBlackId] : []);
  const blackGen = initialPieces.find((p) => p.side === 'black' && p.type === 'G') || { x: 4, y: 9 };

  return {
    initialPieces,
    redMove: redChoice.move,
    redTargets: redChoice.allLegalTargets,
    blackMove: blackChoice.move,
    blackTargets: blackChoice.allLegalTargets,
    blackGeneralPos: { x: blackGen.x, y: blackGen.y },
  };
}

function describeStage(stageIndex, plan) {
  const redName = PIECE_CHAR.red[plan.redMove.type];
  const blackName = PIECE_CHAR.black[plan.blackMove.type];
  switch (stageIndex) {
    case 0:
      return `镜头贴近红方「${redName}」并望向对方「將」位 — 共有 ${plan.redMove.legalTargetsCount} 处合法落点。`;
    case 1:
      return `保持棋子第一人称视角推演红色轨迹线，依棋规锁定最终着法 ${plan.redMove.notation}。`;
    case 2:
      return `视角拉回全局棋盘，红方「${redName}」沿轨迹弧线平滑落位（${plan.redMove.notation}）。`;
    default:
      return `黑方「${blackName}」深红高亮随即应手（${plan.blackMove.notation}），单局演进定格 100%。`;
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountAnatomySection(parent, scrollContainer) {
  const section = el('section', 'landing-anatomy');
  section.setAttribute('aria-label', '中国象棋着法演进');

  const sticky = el('div', 'landing-anatomy-sticky');
  sticky.dataset.stickyViewport = 'true';

  const canvasMount = el('div', 'landing-anatomy-canvas');
  sticky.append(canvasMount);

  const header = el('div', 'landing-anatomy-header');
  const eyebrow = el('div', 'landing-eyebrow', 'ANATOMY OF A MOVE · 着法演进');
  const heading = el('h2', 'landing-anatomy-title');
  const desc = el('p', 'landing-anatomy-desc');
  header.append(eyebrow, heading, desc);
  sticky.append(header);

  const stageBar = el('div', 'landing-stage-bar');
  const stageNodes = STAGES.map((stage, idx) => {
    const span = el('span', idx === 0 ? 'landing-stage-num is-active' : 'landing-stage-num', stage.num);
    stageBar.append(span);
    return span;
  });
  const pctNode = el('span', 'landing-stage-pct', '0%');
  stageBar.append(pctNode);
  sticky.append(stageBar);

  section.append(sticky);
  parent.append(section);

  let plan = createSingleRoundPlan();
  let activeStage = 0;
  let targetProgress = 0;
  let maxRoundProgress = 0;
  let disposeScene = null;

  function renderStageText() {
    const current = STAGES[activeStage];
    heading.replaceChildren(
      document.createTextNode(`${current.num} —`),
      document.createElement('br'),
      document.createTextNode(current.label)
    );
    desc.textContent = describeStage(activeStage, plan);
    stageNodes.forEach((node, idx) => {
      node.classList.toggle('is-active', idx === activeStage);
    });
  }

  function mountScene(currentPlan) {
    disposeScene?.();
    disposeScene = null;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
    } catch {
      return;
    }

    const width = canvasMount.clientWidth || window.innerWidth;
    const height = canvasMount.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b0b0c');
    scene.fog = new THREE.Fog('#0b0b0c', 18, 32);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    const boardCamPos = new THREE.Vector3(0.0, 13.8, 15.6);
    const boardLookAt = new THREE.Vector3(0.0, 0.0, 0.35);

    const [redStartX, redStartZ] = gridToWorld(currentPlan.redMove.fromX, currentPlan.redMove.fromY);
    const [redEndX, redEndZ] = gridToWorld(currentPlan.redMove.toX, currentPlan.redMove.toY);
    const [blackStartX, blackStartZ] = gridToWorld(currentPlan.blackMove.fromX, currentPlan.blackMove.fromY);
    const [blackEndX, blackEndZ] = gridToWorld(currentPlan.blackMove.toX, currentPlan.blackMove.toY);
    const [genX, genZ] = gridToWorld(currentPlan.blackGeneralPos.x, currentPlan.blackGeneralPos.y);

    const toGen = new THREE.Vector3(genX - redStartX, 0, genZ - redStartZ);
    if (toGen.lengthSq() < 0.001) toGen.set(0, 0, -1);
    toGen.normalize();

    const pieceCamPos = new THREE.Vector3(
      redStartX - toGen.x * 3.6,
      2.45,
      redStartZ - toGen.z * 3.6
    );
    const pieceLookAt = new THREE.Vector3(
      redStartX + toGen.x * 2.6,
      0.22,
      redStartZ + toGen.z * 2.6
    );

    camera.position.copy(boardCamPos);
    camera.lookAt(boardLookAt);

    renderer.setSize(width, height);
    renderer.setPixelRatio(dpr);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    canvasMount.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.34));

    const keyLight = new THREE.DirectionalLight(0xfff6f2, 1.45);
    keyLight.position.set(-4.5, 9.5, 6.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 26;
    keyLight.shadow.camera.left = -7;
    keyLight.shadow.camera.right = 7;
    keyLight.shadow.camera.top = 7;
    keyLight.shadow.camera.bottom = -7;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xff4229, 0.3);
    rimLight.position.set(4.5, 3.2, -7.5);
    scene.add(rimLight);

    const boardTex = createXiangqiBoardTexture(BOARD_W, BOARD_D, 0.625, 0.625);
    const boardGeo = new THREE.BoxGeometry(BOARD_W, BOARD_H, BOARD_D);
    const sideBoardMat = new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.9 });
    const topBoardMat = new THREE.MeshStandardMaterial({
      map: boardTex,
      roughness: 0.88,
      metalness: 0.05,
    });
    const boardMesh = new THREE.Mesh(boardGeo, [
      sideBoardMat, sideBoardMat, topBoardMat, sideBoardMat, sideBoardMat, sideBoardMat,
    ]);
    boardMesh.position.y = -BOARD_H / 2;
    boardMesh.receiveShadow = true;
    scene.add(boardMesh);

    const faceTexCache = new Map();
    const getFaceTex = (side, type, highlight) => {
      const key = `${side}-${type}-${highlight}`;
      let tex = faceTexCache.get(key);
      if (!tex) {
        tex = createPieceFaceTexture(PIECE_CHAR[side][type], side, highlight);
        faceTexCache.set(key, tex);
      }
      return tex;
    };

    const lathePoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.37, 0.0),
      new THREE.Vector2(0.41, 0.03),
      new THREE.Vector2(0.42, 0.10),
      new THREE.Vector2(0.41, 0.19),
      new THREE.Vector2(0.38, 0.22),
      new THREE.Vector2(0.0, 0.22),
    ];
    const bodyGeo = new THREE.LatheGeometry(lathePoints, 48);
    const capGeo = new THREE.CircleGeometry(0.382, 48);
    capGeo.rotateX(-Math.PI / 2);

    const pieceMap = new Map();
    for (const p of currentPlan.initialPieces) {
      const group = new THREE.Group();
      const sideMat = new THREE.MeshStandardMaterial({
        color: p.side === 'red' ? 0xd9d6d0 : 0x1b1b1f,
        roughness: 0.72,
        metalness: 0.05,
      });
      const bodyMesh = new THREE.Mesh(bodyGeo, sideMat);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      group.add(bodyMesh);

      const capMat = new THREE.MeshStandardMaterial({
        map: getFaceTex(p.side, p.type, 'none'),
        roughness: 0.65,
        metalness: 0.04,
      });
      const capMesh = new THREE.Mesh(capGeo, capMat);
      capMesh.position.y = 0.222;
      capMesh.receiveShadow = true;
      group.add(capMesh);

      const [wx, wz] = gridToWorld(p.x, p.y);
      group.position.set(wx, PIECE_BASE_Y, wz);
      scene.add(group);
      pieceMap.set(p.id, { group, sideMat, capMat, piece: p, currentHighlight: 'none' });
    }

    const setHighlight = (entry, mode) => {
      if (!entry || entry.currentHighlight === mode) return;
      entry.currentHighlight = mode;
      if (mode === 'coral') {
        entry.sideMat.color.setHex(0xe8746d);
        entry.sideMat.emissive.setHex(0x3a120f);
      } else if (mode === 'crimson') {
        entry.sideMat.color.setHex(0x9e221b);
        entry.sideMat.emissive.setHex(0x2d0705);
      } else {
        entry.sideMat.color.setHex(entry.piece.side === 'red' ? 0xd9d6d0 : 0x1b1b1f);
        entry.sideMat.emissive.setHex(0x000000);
      }
      entry.capMat.map = getFaceTex(entry.piece.side, entry.piece.type, mode);
      entry.capMat.needsUpdate = true;
    };

    const ringGeo = new THREE.RingGeometry(0.27, 0.34, 40);
    ringGeo.rotateX(-Math.PI / 2);

    const buildMoveVisuals = (fromX, fromY, targets, chosenX, chosenY) => {
      const [fx, fz] = gridToWorld(fromX, fromY);
      const items = [];
      for (const t of targets) {
        const [tx, tz] = gridToWorld(t.x, t.y);
        const isChosen = t.x === chosenX && t.y === chosenY;

        const ringMat = new THREE.MeshBasicMaterial({
          color: isChosen ? 0xff452c : 0xff2d16,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(tx, 0.015, tz);
        scene.add(ring);

        const lineGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(fx, 0.02, fz),
          new THREE.Vector3(fx, 0.02, fz),
        ]);
        const lineMat = new THREE.LineBasicMaterial({
          color: isChosen ? 0xff4a32 : 0xff2d16,
          transparent: true,
          opacity: 0,
        });
        scene.add(new THREE.Line(lineGeo, lineMat));
        items.push({ ringMat, lineMat, lineGeo, fx, fz, tx, tz, isChosen });
      }
      return items;
    };

    const setLineExtent = (item, extent) => {
      const posAttr = item.lineGeo.getAttribute('position');
      const cx = item.fx + (item.tx - item.fx) * extent;
      const cz = item.fz + (item.tz - item.fz) * extent;
      posAttr.setXYZ(1, cx, 0.02, cz);
      posAttr.needsUpdate = true;
    };

    const redOverlays = buildMoveVisuals(
      currentPlan.redMove.fromX,
      currentPlan.redMove.fromY,
      currentPlan.redTargets,
      currentPlan.redMove.toX,
      currentPlan.redMove.toY
    );
    const blackOverlays = buildMoveVisuals(
      currentPlan.blackMove.fromX,
      currentPlan.blackMove.fromY,
      currentPlan.blackTargets,
      currentPlan.blackMove.toX,
      currentPlan.blackMove.toY
    );

    const onResize = () => {
      const w = canvasMount.clientWidth || window.innerWidth;
      const h = canvasMount.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    };
    window.addEventListener('resize', onResize);

    const redEntry = pieceMap.get(currentPlan.redMove.pieceId);
    const blackEntry = pieceMap.get(currentPlan.blackMove.pieceId);
    const redCapturedEntry = currentPlan.redMove.capturedId
      ? pieceMap.get(currentPlan.redMove.capturedId)
      : undefined;
    const blackCapturedEntry = currentPlan.blackMove.capturedId
      ? pieceMap.get(currentPlan.blackMove.capturedId)
      : undefined;

    let rafId = 0;
    let smoothedP = 0;
    const clock = new THREE.Clock();
    const desiredCamPos = new THREE.Vector3();
    const desiredLookAt = new THREE.Vector3();
    const currentLookAt = boardLookAt.clone();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const damp = 1 - Math.exp(-5.8 * dt);
      smoothedP += (targetProgress - smoothedP) * damp;
      const p = smoothedP;

      setHighlight(redEntry, 'coral');
      setHighlight(blackEntry, p >= 0.72 ? 'crimson' : 'none');

      const zoomInT = smoothstep(0.02, 0.22, p);
      const zoomOutT = smoothstep(0.49, 0.64, p);
      const piecePovWeight = zoomInT * (1 - zoomOutT);

      const respondDrift = smoothstep(0.74, 0.96, p);
      const overviewPos = boardCamPos.clone().add(
        new THREE.Vector3(blackEndX * 0.05 * respondDrift, 0, blackEndZ * 0.03 * respondDrift)
      );
      const overviewLook = boardLookAt.clone().add(
        new THREE.Vector3(blackEndX * 0.04 * respondDrift, 0, 0)
      );

      desiredCamPos.lerpVectors(overviewPos, pieceCamPos, piecePovWeight);
      desiredLookAt.lerpVectors(overviewLook, pieceLookAt, piecePovWeight);

      camera.position.lerp(desiredCamPos, 1 - Math.exp(-10.0 * dt));
      currentLookAt.lerp(desiredLookAt, 1 - Math.exp(-10.0 * dt));
      camera.lookAt(currentLookAt);

      const redRingReveal = smoothstep(0.06, 0.2, p);
      const rayExtend = smoothstep(0.25, 0.44, p);
      const altFade = 1 - smoothstep(0.46, 0.58, p);
      const redPostFade = 1 - smoothstep(0.76, 0.9, p) * 0.65;

      for (const item of redOverlays) {
        setLineExtent(item, rayExtend);
        if (item.isChosen) {
          item.ringMat.opacity = redRingReveal * 0.95 * redPostFade;
          item.lineMat.opacity = (rayExtend > 0.01 ? 0.95 : 0) * redPostFade;
        } else {
          item.ringMat.opacity = redRingReveal * 0.62 * altFade;
          item.lineMat.opacity = (rayExtend > 0.01 ? 0.45 : 0) * altFade;
        }
      }

      const redMoveT = smoothstep(0.55, 0.74, p);
      if (redEntry) {
        const rx = redStartX + (redEndX - redStartX) * redMoveT;
        const rz = redStartZ + (redEndZ - redStartZ) * redMoveT;
        const lift = Math.sin(redMoveT * Math.PI) * 0.62;
        redEntry.group.position.set(rx, PIECE_BASE_Y + lift, rz);
      }
      if (redCapturedEntry) {
        const capFade = 1 - smoothstep(0.66, 0.74, p);
        const s = Math.max(0.001, capFade);
        redCapturedEntry.group.scale.set(s, s, s);
        redCapturedEntry.group.visible = capFade > 0.02;
      }

      const blackOverlayReveal = smoothstep(0.74, 0.82, p);
      const blackRayExtend = smoothstep(0.75, 0.84, p);
      const blackAltFade = 1 - smoothstep(0.81, 0.88, p);

      for (const item of blackOverlays) {
        setLineExtent(item, blackRayExtend);
        if (item.isChosen) {
          item.ringMat.opacity = blackOverlayReveal * 0.95;
          item.lineMat.opacity = blackRayExtend > 0.01 ? 0.9 : 0;
        } else {
          item.ringMat.opacity = blackOverlayReveal * 0.55 * blackAltFade;
          item.lineMat.opacity = (blackRayExtend > 0.01 ? 0.35 : 0) * blackAltFade;
        }
      }

      const blackMoveT = smoothstep(0.8, 0.98, p);
      if (blackEntry) {
        const bx = blackStartX + (blackEndX - blackStartX) * blackMoveT;
        const bz = blackStartZ + (blackEndZ - blackStartZ) * blackMoveT;
        const lift = Math.sin(blackMoveT * Math.PI) * 0.62;
        blackEntry.group.position.set(bx, PIECE_BASE_Y + lift, bz);
      }
      if (blackCapturedEntry) {
        const capFade = 1 - smoothstep(0.92, 0.98, p);
        const s = Math.max(0.001, capFade);
        blackCapturedEntry.group.scale.set(s, s, s);
        blackCapturedEntry.group.visible = capFade > 0.02;
      }

      renderer.render(scene, camera);
    };

    animate();

    disposeScene = () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      boardGeo.dispose();
      boardTex.dispose();
      sideBoardMat.dispose();
      topBoardMat.dispose();
      bodyGeo.dispose();
      capGeo.dispose();
      ringGeo.dispose();
      for (const entry of pieceMap.values()) {
        entry.sideMat.dispose();
        entry.capMat.dispose();
      }
      for (const item of [...redOverlays, ...blackOverlays]) {
        item.ringMat.dispose();
        item.lineMat.dispose();
        item.lineGeo.dispose();
      }
      for (const tex of faceTexCache.values()) tex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === canvasMount) {
        canvasMount.removeChild(renderer.domElement);
      }
    };
  }

  const onScroll = () => {
    const rect = section.getBoundingClientRect();
    const viewportHeight = scrollContainer.clientHeight || window.innerHeight;
    const scrollable = section.offsetHeight - viewportHeight;
    const p = scrollable > 0 ? clamp01(-rect.top / scrollable) : 0;

    if (p > maxRoundProgress) maxRoundProgress = p;

    if (rect.top > 80 && maxRoundProgress > 0.12) {
      maxRoundProgress = 0;
      targetProgress = 0;
      activeStage = 0;
      pctNode.textContent = '0%';
      plan = createSingleRoundPlan(plan.redMove.pieceId, plan.blackMove.pieceId);
      renderStageText();
      mountScene(plan);
      return;
    }

    targetProgress = p;
    pctNode.textContent = `${Math.round(p * 100)}%`;

    const nextStage = p < 0.25 ? 0 : p < 0.5 ? 1 : p < 0.75 ? 2 : 3;
    if (nextStage !== activeStage) {
      activeStage = nextStage;
      renderStageText();
    }
  };

  renderStageText();
  mountScene(plan);
  scrollContainer.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  return {
    dispose() {
      scrollContainer.removeEventListener('scroll', onScroll);
      disposeScene?.();
    },
  };
}
