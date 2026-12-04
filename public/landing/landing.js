import { APP_PATH, LANDING_PATH, isAppPath, viewFromHash } from '../navigation.js';

const LANDING_TITLE = '棋理学伴 · 中国象棋 3D 导览';
const APP_TITLE = '棋理学伴 · 象棋练习与复盘';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildLaunchSection(parent, { onLaunch }) {
  const section = el('section', 'landing-launch');
  section.setAttribute('aria-label', '进入正式页面入口');

  const rule = el('div', 'landing-launch-rule');
  rule.setAttribute('aria-hidden', 'true');
  const diamond = el('div', 'landing-launch-diamond');
  diamond.setAttribute('aria-hidden', 'true');

  const eyebrow = el('div', 'landing-eyebrow landing-launch-eyebrow', 'SIMULATION COMPLETE · 推演就绪');
  const heading = el('h2', 'landing-launch-heading', '楚汉既分，请君入局');

  const cta = el('button', 'portal-cta');
  cta.type = 'button';
  cta.id = 'landing-enter-button';
  for (const pos of ['tl', 'tr', 'bl', 'br']) {
    cta.append(el('span', `portal-cta__corner portal-cta__corner--${pos}`));
  }
  cta.append(el('span', 'portal-cta__sheen'));

  const label = el('span', 'portal-cta__label');
  label.append(
    document.createTextNode('进入棋理学伴 · ENTER STUDIO '),
    el('span', 'portal-cta__arrow', '→')
  );
  cta.append(label);
  cta.addEventListener('click', () => onLaunch());

  const note = el('div', 'landing-launch-note', '点击后落地页自中轴启封');

  section.append(rule, diamond, eyebrow, heading, cta, note);
  parent.append(section);
}

function createSplitSnapshot(mainEl, scrollTop) {
  const clone = mainEl.cloneNode(true);
  const origCanvases = Array.from(mainEl.querySelectorAll('canvas'));
  const cloneCanvases = Array.from(clone.querySelectorAll('canvas'));

  origCanvases.forEach((origCanvas, idx) => {
    const target = cloneCanvases[idx];
    if (!target || !target.parentNode) return;
    try {
      const img = document.createElement('img');
      img.src = origCanvas.toDataURL('image/png');
      img.alt = '';
      img.className = 'landing-canvas-snapshot';
      target.parentNode.replaceChild(img, target);
    } catch {
      // Keep fallback dark background when canvas snapshot is unavailable.
    }
  });

  const origStickies = Array.from(mainEl.querySelectorAll('[data-sticky-viewport="true"]'));
  const cloneStickies = Array.from(clone.querySelectorAll('[data-sticky-viewport="true"]'));
  origStickies.forEach((origEl, idx) => {
    const target = cloneStickies[idx];
    if (!target) return;
    const rect = origEl.getBoundingClientRect();
    target.style.position = 'fixed';
    target.style.top = `${rect.top}px`;
    target.style.left = `${rect.left}px`;
    target.style.width = `${rect.width}px`;
    target.style.height = `${rect.height}px`;
  });

  clone.style.transform = `translateY(-${scrollTop}px)`;
  clone.style.pointerEvents = 'none';
  return clone;
}

function initLandingPortal() {
  const appElements = Array.from(document.body.children).filter(element => element.tagName !== 'SCRIPT');
  let appModule;
  let overlay = null;
  let splitOverlay = null;
  let heroHandle = null;
  let anatomyHandle = null;
  let timers = [];
  let splitting = false;

  function clearTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
  }

  function unmountLanding() {
    heroHandle?.dispose();
    anatomyHandle?.dispose();
    heroHandle = null;
    anatomyHandle = null;
    overlay?.remove();
    overlay = null;
  }

  function closeLanding() {
    clearTimers();
    unmountLanding();
    splitOverlay?.remove();
    splitOverlay = null;
    splitting = false;
    for (const element of appElements) element.inert = false;
    document.body.classList.remove('landing-open');
    document.title = APP_TITLE;
  }

  function enterAppUrl() {
    const activeView = document.querySelector('.nav-item.active')?.dataset.view || 'training';
    history.pushState(null, '', `${APP_PATH}#${activeView}`);
    document.title = APP_TITLE;
    loadApp();
  }

  function launch() {
    if (splitting || !overlay) return;
    splitting = true;

    const mainEl = overlay.querySelector('.landing-main');
    const scrollTop = overlay.scrollTop;
    const leftSnapshot = mainEl ? createSplitSnapshot(mainEl, scrollTop) : null;
    const rightSnapshot = leftSnapshot ? leftSnapshot.cloneNode(true) : null;

    unmountLanding();
    enterAppUrl();

    if (!leftSnapshot || !rightSnapshot) {
      closeLanding();
      return;
    }

    splitOverlay = el('div', 'landing-split');
    splitOverlay.setAttribute('aria-hidden', 'true');

    const leftDoor = el('div', 'landing-door landing-door--left');
    const leftViewport = el('div', 'landing-door-viewport');
    leftViewport.append(leftSnapshot);
    leftDoor.append(leftViewport);

    const rightDoor = el('div', 'landing-door landing-door--right');
    const rightViewport = el('div', 'landing-door-viewport');
    rightViewport.append(rightSnapshot);
    rightDoor.append(rightViewport);

    const leftSeam = el('div', 'landing-seam-track landing-seam-track--left');
    leftSeam.append(el('div', 'landing-seam-beam'));
    const rightSeam = el('div', 'landing-seam-track landing-seam-track--right');
    rightSeam.append(el('div', 'landing-seam-beam'));

    splitOverlay.append(leftDoor, rightDoor, leftSeam, rightSeam);
    document.body.append(splitOverlay);

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => {
      splitOverlay?.classList.add('is-seamed');
    });
    timers.push(window.setTimeout(() => {
      splitOverlay?.classList.add('is-open');
    }, reducedMotion ? 40 : 260));
    timers.push(window.setTimeout(() => {
      closeLanding();
    }, reducedMotion ? 260 : 1850));
  }

  function openLanding() {
    if (overlay) return;
    if (splitting) closeLanding();
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    for (const element of appElements) element.inert = true;

    document.title = LANDING_TITLE;
    overlay = el('div', 'landing-overlay');
    overlay.id = 'landing-overlay';
    overlay.setAttribute('role', 'region');
    overlay.setAttribute('aria-label', '棋理学伴开场展示');

    const main = el('div', 'landing-main');
    overlay.append(main);
    document.body.classList.add('landing-open');
    document.body.append(overlay);

    document.documentElement.classList.remove('route-pending');
    const currentOverlay = overlay;
    void Promise.all([
      import('./hero-section.js'),
      import('./anatomy-section.js')
    ]).then(([{ mountHeroSection }, { mountAnatomySection }]) => {
      if (overlay !== currentOverlay) return;
      heroHandle = mountHeroSection(main, { onSkip: launch });
      anatomyHandle = mountAnatomySection(main, currentOverlay);
      buildLaunchSection(main, { onLaunch: launch });
    });
  }

  function loadApp() {
    appModule ??= import('../app.js?v=routes');
  }

  function syncSurface() {
    const { pathname, search, hash } = location;
    const view = viewFromHash(hash);
    const legacySubview = view && hash !== '#training';
    if (hash === '#landing' || (!isAppPath(pathname) && !legacySubview)) {
      if (pathname !== LANDING_PATH || hash) {
        history.replaceState(null, '', `${LANDING_PATH}${search}`);
      }
      openLanding();
      return;
    }

    const appHash = view ? hash : '#training';
    if (pathname !== APP_PATH || hash !== appHash) {
      history.replaceState(null, '', `${APP_PATH}${search}${appHash}`);
    }
    if (!splitting) closeLanding();
    loadApp();
  }

  document.getElementById('landing-return-button').addEventListener('click', () => {
    history.pushState(null, '', LANDING_PATH);
    syncSurface();
  });
  window.addEventListener('popstate', syncSurface);
  window.addEventListener('hashchange', syncSurface);
  syncSurface();
}

initLandingPortal();
