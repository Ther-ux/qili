import * as THREE from '../vendor/three.module.min.js';
import { createHeroReliefTextures } from './xiangqi-textures.js';

const VERTEX_SHADER = `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  varying vec2 vUv;
  varying float vIsFace;
  varying float vIsRedSide;

  uniform float uIsFace;
  uniform float uIsRedFace;

  void main() {
    vUv = uv;
    vLocalPos = position;
    vIsFace = uIsFace;
    vIsRedSide = uIsFace > 0.5 ? uIsRedFace : smoothstep(0.15, -0.15, position.z);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = `
  precision highp float;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  varying vec2 vUv;
  varying float vIsFace;
  varying float vIsRedSide;

  uniform vec2 uResolution;
  uniform float uScanY;
  uniform sampler2D uReliefTex;
  uniform sampler2D uNormalTex;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);

    float reliefVal = 0.72;
    if (vIsFace > 0.5) {
      vec3 mapN = texture2D(uNormalTex, vUv).xyz * 2.0 - 1.0;
      reliefVal = texture2D(uReliefTex, vUv).r;
      N = normalize(N + vec3(mapN.x * 0.55, mapN.y * 0.55, 0.0));
    }

    vec3 keyDir = normalize(vec3(-0.45, 0.72, 0.85));
    vec3 fillDir = normalize(vec3(0.65, -0.25, 0.45));
    float diffKey = max(dot(N, keyDir), 0.0);
    float diffFill = max(dot(N, fillDir), 0.0) * 0.35;
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);

    float shade = 0.20 + diffKey * 0.62 + diffFill + fresnel * 0.22;
    if (vIsFace > 0.5) {
      float carved = smoothstep(0.15, 0.92, reliefVal);
      shade *= mix(0.12, 1.12, carved);
    }
    shade = clamp(shade, 0.04, 1.0);

    float pitch = max(5.0, (uResolution.y / 112.0));
    vec2 gridCoord = gl_FragCoord.xy / pitch;
    vec2 cellUv = fract(gridCoord) - 0.5;
    float dist = length(cellUv);

    float radius = mix(0.20, 0.35, shade);
    float dotMask = 1.0 - smoothstep(radius - 0.06, radius + 0.04, dist);

    vec3 silverCore = vec3(0.065, 0.068, 0.075) * (0.45 + 0.55 * shade);
    vec3 silverDot = mix(vec3(0.12, 0.125, 0.135), vec3(0.84, 0.85, 0.87), shade);

    vec3 redCore = vec3(0.085, 0.015, 0.015) * (0.45 + 0.55 * shade);
    vec3 redDot = mix(vec3(0.22, 0.03, 0.025), vec3(1.0, 0.28, 0.18), shade);

    vec3 coreColor = mix(silverCore, redCore, vIsRedSide);
    vec3 dotColor = mix(silverDot, redDot, vIsRedSide);

    float scanDist = abs(vLocalPos.y - uScanY);
    float scanBand = exp(-pow(scanDist / 0.36, 2.0));
    float coreBand = smoothstep(0.55, 0.0, scanDist);

    vec3 coralDot = mix(vec3(0.95, 0.42, 0.36), vec3(1.0, 0.65, 0.58), shade);
    dotColor = mix(dotColor, coralDot, scanBand * 0.88);

    float sideEdge = smoothstep(0.35, 0.95, fresnel);
    vec3 rimTint = N.x < 0.0 ? vec3(0.58, 0.38, 0.05) : vec3(0.04, 0.42, 0.44);
    coreColor = mix(coreColor, rimTint * 0.7, sideEdge * coreBand * 0.75);

    vec3 finalColor = mix(coreColor, dotColor, dotMask);
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountHeroSection(parent, { onSkip }) {
  const section = el('section', 'landing-hero');
  section.setAttribute('aria-label', '中国象棋主视觉');

  const canvasMount = el('div', 'landing-hero-canvas');
  section.append(canvasMount);

  for (const pos of ['tl', 'tr', 'bl', 'br']) {
    section.append(el('div', `hud-bracket hud-bracket--${pos}`));
  }

  const skipButton = el('button', 'landing-skip-btn', '直接进入 →');
  skipButton.type = 'button';
  skipButton.addEventListener('click', () => onSkip?.());
  section.append(skipButton);

  const ruler = el('div', 'landing-ruler');
  ruler.setAttribute('aria-hidden', 'true');
  for (let group = 0; group < 3; group++) {
    ruler.append(
      el('div', 'landing-ruler-major'),
      el('div', 'landing-ruler-minor'),
      el('div', 'landing-ruler-minor')
    );
  }
  section.append(ruler);

  const copy = el('div', 'landing-hero-copy');
  const title = el('h1', 'landing-hero-title');
  title.append(
    el('span', 'hero-word', 'XIANGQI'),
    document.createTextNode(' '),
    el('span', 'hero-word hero-word--2', 'CHESS'),
    document.createTextNode(' '),
    el('span', 'hero-word hero-word--3', 'SIM')
  );
  const brand = el('img', 'landing-hero-brand');
  brand.src = '/assets/moyi_logo_on_dark.svg';
  brand.alt = '墨弈';
  brand.width = 1049;
  brand.height = 366;
  const subtitle = el('p', 'landing-hero-sub', '方寸楚汉，运筹帷幄之间');
  copy.append(brand, title, subtitle);
  section.append(copy);

  const hud = el('div', 'landing-hero-hud');
  const hudGroup = el('div', 'landing-hero-hud-group');
  const axisEl = el('span', '', 'AXIS +160.0°');
  const scanEl = el('span', '', 'SCAN 00%');
  const densityEl = el('span', '', 'DENSITY 120');
  hudGroup.append(axisEl, scanEl, densityEl);
  hud.append(hudGroup, el('span', '', 'XIANGQI · ENGINE IDLE'));
  section.append(hud);

  parent.append(section);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
  } catch {
    return { dispose() {} };
  }

  const width = canvasMount.clientWidth || window.innerWidth;
  const height = canvasMount.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b0b0c');

  const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
  const computeCamZ = (w, h) => {
    const aspect = w / Math.max(1, h);
    return aspect < 1.0 ? Math.max(8.6, 6.4 / aspect) : 8.6;
  };
  camera.position.set(0, 0.12, computeCamZ(width, height));
  camera.lookAt(0, 0, 0);

  renderer.setSize(width, height);
  renderer.setPixelRatio(dpr);
  canvasMount.appendChild(renderer.domElement);

  const frontTextures = createHeroReliefTextures('將');
  const backTextures = createHeroReliefTextures('帥');

  const sharedResolution = { value: new THREE.Vector2(width * dpr, height * dpr) };
  const sharedScanY = { value: -1.75 };

  const bodyMat = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uResolution: sharedResolution,
      uScanY: sharedScanY,
      uReliefTex: { value: frontTextures.reliefTex },
      uNormalTex: { value: frontTextures.normalTex },
      uIsFace: { value: 0.0 },
      uIsRedFace: { value: 0.0 },
    },
  });

  const frontFaceMat = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uResolution: sharedResolution,
      uScanY: sharedScanY,
      uReliefTex: { value: frontTextures.reliefTex },
      uNormalTex: { value: frontTextures.normalTex },
      uIsFace: { value: 1.0 },
      uIsRedFace: { value: 0.0 },
    },
  });

  const backFaceMat = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uResolution: sharedResolution,
      uScanY: sharedScanY,
      uReliefTex: { value: backTextures.reliefTex },
      uNormalTex: { value: backTextures.normalTex },
      uIsFace: { value: 1.0 },
      uIsRedFace: { value: 1.0 },
    },
  });

  const pieceGroup = new THREE.Group();
  scene.add(pieceGroup);

  const discRadius = 1.72;
  const halfThick = 0.32;
  const discProfile = [
    new THREE.Vector2(0.0, -halfThick),
    new THREE.Vector2(discRadius * 0.86, -halfThick),
    new THREE.Vector2(discRadius * 0.95, -halfThick * 0.84),
    new THREE.Vector2(discRadius, -halfThick * 0.45),
    new THREE.Vector2(discRadius, halfThick * 0.45),
    new THREE.Vector2(discRadius * 0.95, halfThick * 0.84),
    new THREE.Vector2(discRadius * 0.86, halfThick),
    new THREE.Vector2(0.0, halfThick),
  ];
  const discGeo = new THREE.LatheGeometry(discProfile, 80);
  discGeo.rotateX(Math.PI / 2);
  pieceGroup.add(new THREE.Mesh(discGeo, bodyMat));

  const faceGeo = new THREE.CircleGeometry(discRadius * 0.87, 80);
  const frontFace = new THREE.Mesh(faceGeo, frontFaceMat);
  frontFace.position.set(0, 0, halfThick + 0.004);
  pieceGroup.add(frontFace);

  const backFace = new THREE.Mesh(faceGeo, backFaceMat);
  backFace.rotation.y = Math.PI;
  backFace.position.set(0, 0, -(halfThick + 0.004));
  pieceGroup.add(backFace);

  let targetPointerX = 0;
  let currentPointerX = 0;
  let dragging = false;
  let userHasDragged = false;
  let lastClientX = 0;
  let lastClientY = 0;
  let lastMoveTime = 0;
  let baseYaw = 0;
  let currentYaw = 0;
  let velYaw = 0;
  let basePitch = 0;
  let currentPitch = 0;

  const onPointerDown = (e) => {
    if (!userHasDragged) {
      baseYaw = currentYaw;
      userHasDragged = true;
    }
    dragging = true;
    canvasMount.classList.add('is-dragging');
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    lastMoveTime = performance.now();
    velYaw = 0;
    canvasMount.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e) => {
    const rect = canvasMount.getBoundingClientRect();
    const screenW = Math.max(1, rect.width || window.innerWidth);
    const screenH = Math.max(1, rect.height || window.innerHeight);
    const nx = ((e.clientX - rect.left) / screenW) * 2 - 1;
    targetPointerX = Math.max(-1, Math.min(1, nx));

    if (dragging) {
      const dx = e.clientX - lastClientX;
      const dy = e.clientY - lastClientY;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      lastMoveTime = performance.now();

      const deltaYaw = (dx / screenW) * Math.PI * 2;
      baseYaw += deltaYaw;
      velYaw = deltaYaw * 0.35;
      basePitch = Math.max(-0.42, Math.min(0.42, basePitch + (dy / screenH) * 1.4));
    }
  };

  const onPointerUp = (e) => {
    if (!dragging) return;
    dragging = false;
    canvasMount.classList.remove('is-dragging');
    if (performance.now() - lastMoveTime > 45) {
      velYaw = 0;
    }
    canvasMount.releasePointerCapture?.(e.pointerId);
  };

  const onResize = () => {
    const w = canvasMount.clientWidth || window.innerWidth;
    const h = canvasMount.clientHeight || window.innerHeight;
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    camera.aspect = w / h;
    camera.position.z = computeCamZ(w, h);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    renderer.setPixelRatio(nextDpr);
    sharedResolution.value.set(w * nextDpr, h * nextDpr);
  };

  canvasMount.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('resize', onResize);

  let rafId = 0;
  let lastHudUpdate = 0;
  const clock = new THREE.Clock();

  const animate = () => {
    rafId = requestAnimationFrame(animate);
    const t = clock.getElapsedTime();

    currentPointerX += (targetPointerX - currentPointerX) * 0.06;

    if (!dragging) {
      baseYaw += velYaw;
      velYaw *= 0.9;
      if (Math.abs(velYaw) < 0.00015) velYaw = 0;
    }

    const targetYaw = userHasDragged
      ? baseYaw
      : baseYaw + Math.sin(t * 0.45) * 0.12 + currentPointerX * 0.22;
    currentYaw += (targetYaw - currentYaw) * (dragging ? 0.35 : 0.14);
    currentPitch += (basePitch + Math.sin(t * 0.3) * 0.025 - currentPitch) * 0.14;

    pieceGroup.rotation.y = currentYaw;
    pieceGroup.rotation.x = currentPitch;

    const scanPeriod = 5.0;
    const scanPhase = (t % scanPeriod) / scanPeriod;
    sharedScanY.value = -1.75 + scanPhase * 3.5;

    renderer.render(scene, camera);

    if (t - lastHudUpdate > 0.08) {
      lastHudUpdate = t;
      const axisDeg = (((160 + (currentYaw * 180) / Math.PI) % 360) + 360) % 360;
      const scanPct = Math.round(scanPhase * 100);
      axisEl.textContent = `AXIS +${axisDeg.toFixed(1)}°`;
      scanEl.textContent = `SCAN ${String(scanPct).padStart(2, '0')}%`;
    }
  };

  animate();

  return {
    dispose() {
      cancelAnimationFrame(rafId);
      canvasMount.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', onResize);
      discGeo.dispose();
      faceGeo.dispose();
      bodyMat.dispose();
      frontFaceMat.dispose();
      backFaceMat.dispose();
      frontTextures.reliefTex.dispose();
      frontTextures.normalTex.dispose();
      backTextures.reliefTex.dispose();
      backTextures.normalTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === canvasMount) {
        canvasMount.removeChild(renderer.domElement);
      }
    },
  };
}
