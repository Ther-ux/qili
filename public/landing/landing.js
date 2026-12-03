import { mountHeroSection } from './hero-section.js';
import { mountAnatomySection } from './anatomy-section.js';

const SESSION_KEY = 'qili-landing-entered-v1';
const DIRECT_SUBVIEW_HASHES = new Set(['#import', '#endgames', '#games', '#coach', '#mistakes', '#knowledge']);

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

function shouldOpenByDefault() {
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return false;
  if (location.hash === '#landing') return true;
  if (DIRECT_SUBVIEW_HASHES.has(location.hash)) return false;
  try {
    return sessionStorage.getItem(SESSION_KEY) !== '1';
  } catch {
    return true;
  }
}

export function initLandingPortal() {
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return;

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

  function finishEnter() {
    clearTimers();
    splitOverlay?.remove();
    splitOverlay = null;
    splitting = false;
    document.body.classList.remove('landing-open');
    try {
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch {
      // Ignore unavailable storage.
    }
    if (location.hash === '#landing') {
      history.replaceState(null, '', '#training');
    }
  }

  function launch() {
    if (splitting || !overlay) return;
    splitting = true;

    const mainEl = overlay.querySelector('.landing-main');
    const scrollTop = overlay.scrollTop;
    const leftSnapshot = mainEl ? createSplitSnapshot(mainEl, scrollTop) : null;
    const rightSnapshot = leftSnapshot ? leftSnapshot.cloneNode(true) : null;

    unmountLanding();

    if (!leftSnapshot || !rightSnapshot) {
      finishEnter();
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
      finishEnter();
    }, reducedMotion ? 260 : 1850));
  }

  function openLanding() {
    if (overlay || splitting) return;
    clearTimers();
    splitOverlay?.remove();
    splitOverlay = null;

    overlay = el('div', 'landing-overlay');
    overlay.id = 'landing-overlay';
    overlay.setAttribute('role', 'region');
    overlay.setAttribute('aria-label', '棋理学伴开场展示');

    const main = el('div', 'landing-main');
    overlay.append(main);
    document.body.classList.add('landing-open');
    document.body.append(overlay);

    heroHandle = mountHeroSection(main, { onSkip: launch });
    anatomyHandle = mountAnatomySection(main, overlay);
    buildLaunchSection(main, { onLaunch: launch });
    overlay.scrollTop = 0;
  }

  const returnButton = document.getElementById('landing-return-button');
  if (returnButton) {
    returnButton.addEventListener('click', () => {
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // Ignore unavailable storage.
      }
      openLanding();
    });
  }

  window.addEventListener('hashchange', () => {
    if (location.hash === '#landing') openLanding();
  });

  if (shouldOpenByDefault()) {
    openLanding();
  }
}

initLandingPortal();
