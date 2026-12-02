const BOARD_MIN = 420;
const PANEL_MIN = 300;
const RAIL_WIDTH = 32;
const DEFAULT_WIDTH = 380;
const SNAP_CLOSED = 115;
const NAV_DRAG_THRESHOLD = 40;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function trackPanelDrag(handle, { axis = 'x', start, move, finish }) {
  const coordinate = event => axis === 'x' ? event.clientX : event.clientY;
  let drag = null, suppressClick = false;
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    const initial = start();
    if (!initial) return;
    suppressClick = false;
    drag = { id: event.pointerId, startAt: coordinate(event), initial, moved: false };
    event.target.setPointerCapture?.(event.pointerId);
  });

  window.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const delta = coordinate(event) - drag.startAt;
    if (!drag.moved && Math.abs(delta) < 5) return;
    drag.moved = suppressClick = true;
    move?.(delta, drag.initial);
  });

  function end(cancelled, delta) {
    if (!drag) return;
    if (drag.moved) finish?.(delta, drag.initial, cancelled);
    drag = null;
  }
  window.addEventListener('pointerup', event => {
    if (drag?.id === event.pointerId) end(false, coordinate(event) - drag.startAt);
  });
  window.addEventListener('pointercancel', event => {
    if (drag?.id === event.pointerId) end(true, 0);
  });
  window.addEventListener('blur', () => end(true, 0));
  handle.addEventListener('click', event => {
    if (suppressClick && event.detail) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
}

function setHandleLabel(handle, expanded, label) {
  handle.setAttribute('aria-expanded', String(expanded));
  handle.setAttribute('aria-label', label);
  handle.title = label;
}

function mountNavigationHandle(nav, handle, onChange) {
  const body = document.body;
  let open = true;

  function render(expanded) {
    open = expanded;
    body.classList.toggle('nav-collapsed', !open);
    body.classList.remove('nav-dragging');
    body.style.removeProperty('--nav-reveal-width');
    nav.inert = !open;
    setHandleLabel(handle, open, open ? '收起导航' : '展开导航');
    onChange();
  }

  trackPanelDrag(handle, {
    start: () => ({ open, width: parseFloat(window.getComputedStyle(nav).getPropertyValue('--sidebar-width')) }),
    move(delta, initial) {
      const visible = clamp((initial.open ? initial.width : 0) + delta, 0, initial.width);
      body.classList.add('nav-dragging');
      body.style.setProperty('--nav-reveal-width', visible + 'px');
    },
    finish(delta, initial, cancelled) {
      render(cancelled || Math.abs(delta) < NAV_DRAG_THRESHOLD ? initial.open : delta > 0);
    }
  });
  handle.onclick = () => render(!open);
}

export function mountGamePicker(panel, handle) {
  function setOpen(open) {
    if (!open && panel.contains(document.activeElement)) handle.focus({ preventScroll: true });
    panel.toggleAttribute('inert', !open);
    panel.dataset.expanded = String(open);
    setHandleLabel(handle, open, open ? '收起对局列表' : '展开对局列表');
  }

  handle.onclick = () => setOpen(panel.hasAttribute('inert'));
  trackPanelDrag(handle, {
    axis: 'y',
    start: () => ({}),
    finish(delta, initial, cancelled) {
      if (!cancelled && Math.abs(delta) >= 32) setOpen(delta > 0);
    }
  });

  return function resetForGame(game) {
    handle.hidden = !game;
    setOpen(!game);
  };
}

export function mountGameLayout() {
  const $ = id => document.getElementById(id);
  const workspace = $('game-content');
  const stackToggle = $('game-analysis-stack-toggle');
  const rail = $('game-analysis-rail');
  const splitter = $('game-analysis-splitter');
  const toggle = $('game-analysis-toggle');
  const analysis = $('game-analysis');

  let preferredWidth = DEFAULT_WIDTH, width = 0, maxWidth = 0;
  let desktopOpen = true, stackedOpen = true, stacked = false;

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
    setHandleLabel(toggle, desktopOpen, desktopOpen ? '收起分析栏' : '展开分析栏');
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

  mountNavigationHandle($('site-nav'), $('nav-toggle'), measure);
  stackToggle.onclick = () => {
    stackedOpen = !stackedOpen;
    render();
  };
  toggle.onclick = () => {
    desktopOpen = !desktopOpen;
    render();
  };

  function resize(target) {
    desktopOpen = target >= SNAP_CLOSED;
    if (desktopOpen) preferredWidth = clamp(target, PANEL_MIN, maxWidth);
    render();
  }

  trackPanelDrag(rail, {
    start: () => stacked ? null : { width, preferredWidth },
    move(delta, initial) {
      if (stacked) return;
      const target = initial.width - delta;
      if (target < SNAP_CLOSED) preferredWidth = initial.preferredWidth;
      resize(target);
    }
  });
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
