const BOARD_MIN = 420;
const PANEL_MIN = 300;
const RAIL_WIDTH = 32;
const DEFAULT_WIDTH = 380;
const SNAP_CLOSED = 115;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function mountGameLayout() {
  const $ = id => document.getElementById(id);
  const workspace = $('game-content');
  const nav = $('site-nav');
  const navToggle = $('nav-toggle');
  const stackToggle = $('game-analysis-stack-toggle');
  const rail = $('game-analysis-rail');
  const splitter = $('game-analysis-splitter');
  const toggle = $('game-analysis-toggle');
  const analysis = $('game-analysis');

  let preferredWidth = DEFAULT_WIDTH, width = 0, maxWidth = 0;
  let desktopOpen = true, stackedOpen = true, stacked = false;
  let drag = null, suppressClick = false;

  function render() {
    const open = stacked ? stackedOpen : desktopOpen;
    width = !stacked && open ? clamp(preferredWidth, PANEL_MIN, maxWidth) : 0;
    workspace.dataset.layout = stacked ? 'stacked' : 'wide';
    workspace.style.setProperty('--game-analysis-width', width + 'px');
    analysis.hidden = !open;
    stackToggle.hidden = !stacked;
    rail.hidden = stacked;
    splitter.setAttribute('aria-valuenow', String(width));
    splitter.setAttribute('aria-valuemax', String(maxWidth));
    splitter.setAttribute('aria-valuetext', width ? width + ' 像素' : '分析栏已收起');
    toggle.setAttribute('aria-expanded', String(desktopOpen));
    toggle.textContent = desktopOpen ? '收起' : '分析';
    toggle.setAttribute('aria-label', desktopOpen ? '收起分析栏' : '展开分析栏');
    stackToggle.setAttribute('aria-expanded', String(stackedOpen));
    stackToggle.textContent = stackedOpen ? '收起局面分析' : '展开局面分析';
  }

  function measure() {
    const available = workspace.getBoundingClientRect().width;
    if (!available) return;
    maxWidth = Math.max(0, Math.floor(available - RAIL_WIDTH - BOARD_MIN));
    stacked = maxWidth < PANEL_MIN;
    render();
  }

  navToggle.onclick = () => {
    nav.hidden = !nav.hidden;
    document.body.classList.toggle('nav-collapsed', nav.hidden);
    navToggle.setAttribute('aria-expanded', String(!nav.hidden));
    navToggle.textContent = nav.hidden ? '展开导航' : '收起导航';
    measure();
  };
  stackToggle.onclick = () => {
    stackedOpen = !stackedOpen;
    render();
  };
  toggle.onclick = event => {
    if (suppressClick && event.detail) return;
    desktopOpen = !desktopOpen;
    render();
  };

  function resize(target) {
    desktopOpen = target >= SNAP_CLOSED;
    if (desktopOpen) preferredWidth = clamp(target, PANEL_MIN, maxWidth);
    render();
  }

  rail.addEventListener('pointerdown', event => {
    if (event.button !== 0 || stacked || drag) return;
    suppressClick = false;
    drag = { id: event.pointerId, x: event.clientX, width, preferredWidth, moved: false };
    event.target.setPointerCapture(event.pointerId);
  });
  window.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId || stacked) return;
    const delta = drag.x - event.clientX;
    if (!drag.moved && Math.abs(delta) < 5) return;
    drag.moved = true;
    suppressClick = true;
    const target = drag.width + delta;
    if (target < SNAP_CLOSED) preferredWidth = drag.preferredWidth;
    resize(target);
  });
  for (const event of ['pointerup', 'pointercancel']) {
    window.addEventListener(event, e => { if (drag?.id === e.pointerId) drag = null; });
  }
  splitter.addEventListener('keydown', event => {
    const targets = { ArrowLeft: width ? width + 32 : preferredWidth, ArrowRight: width <= PANEL_MIN ? 0 : width - 32, Home: 0, End: maxWidth };
    if (!(event.key in targets)) return;
    event.preventDefault();
    resize(targets[event.key]);
  });

  if (window.ResizeObserver) new window.ResizeObserver(measure).observe(workspace);
  else window.addEventListener('resize', measure);
  render();
}
