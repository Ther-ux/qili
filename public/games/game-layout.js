const BOARD_MIN = 420;
const PANEL_MIN = 300;
const RAIL_WIDTH = 32;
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
  const desktop = window.matchMedia?.('(min-width: 901px)');
  let open = true;

  function syncContent() {
    const collapsed = !open && (desktop?.matches ?? true);
    if (collapsed && nav.contains(document.activeElement)) handle.focus({ preventScroll: true });
    nav.toggleAttribute('inert', collapsed);
  }

  desktop?.addEventListener('change', syncContent);

  function render(expanded) {
    open = expanded;
    body.classList.toggle('nav-collapsed', !open);
    body.classList.remove('nav-dragging');
    body.style.removeProperty('--nav-reveal-width');
    syncContent();
    setHandleLabel(handle, open, open ? '收起导航' : '展开导航');
    onChange();
  }

  trackPanelDrag(handle, {
    start() {
      const style = window.getComputedStyle(nav);
      const fullWidth = parseFloat(style.getPropertyValue('--sidebar-width'));
      const peekingWidth = parseFloat(style.getPropertyValue('--nav-peek'));
      return { open, fullWidth, peekingWidth };
    },
    move(delta, initial) {
      const { open, fullWidth, peekingWidth } = initial;
      const visible = clamp((open ? fullWidth : peekingWidth) + delta, peekingWidth, fullWidth);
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
  let mode = 'stacked', budget = 0;

  const tabs = $('game-tabs');
  let selected = 'history', mobile = false;
  tabs.onclick = event => {
    const target = event.target.closest('button[data-panel]');
    if (!target) return;
    selected = target.dataset.panel;
    render();
  };
  document.addEventListener('game-reveal-coach', () => {
    selected = 'coach';
    coach.open = true;
    render();
  });

  function createPanel(name, label, minimum, preferred) {
    const id = 'game-' + name;
    return {
      name, label, minimum, preferred, width: 0, open: true,
      content: $(id), rail: $(id + '-rail'), splitter: $(id + '-splitter'),
      toggle: $(id + '-toggle'), stackToggle: $(id + '-stack-toggle')
    };
  }

  const analysis = createPanel('analysis', '局面分析', 300, 380);
  const coach = createPanel('coach', '教练讲解', 280, 340);
  const analysisBeside = () => mode !== 'stacked';
  const coachBeside = () => mode === 'triple';
  const capacity = (panel, other) => Math.max(panel.minimum, budget - other.width);

  function renderPanel(panel, beside, available) {
    const { content, rail, splitter, toggle, stackToggle, open, label, width } = panel;
    workspace.style.setProperty('--game-' + panel.name + '-width', width + 'px');
    content.hidden = mobile ? selected !== panel.name : !open && (beside || Boolean(stackToggle));
    rail.hidden = !beside;
    splitter.setAttribute('aria-valuenow', String(width));
    splitter.setAttribute('aria-valuemax', String(available));
    splitter.setAttribute('aria-valuetext', width ? width + ' 像素' : label + '已收起');
    setHandleLabel(toggle, open, (open ? '收起' : '展开') + label);
    if (stackToggle) {
      stackToggle.hidden = beside || mobile;
      setHandleLabel(stackToggle, open, (open ? '收起' : '展开') + label);
      stackToggle.textContent = (open ? '收起' : '展开') + label;
    }
  }

  function render() {
    const reserve = analysis.open ? analysis.minimum : 0;
    coach.width = coachBeside() && coach.open ? clamp(coach.preferred, coach.minimum, budget - reserve) : 0;
    analysis.width = analysisBeside() && analysis.open
      ? clamp(analysis.preferred, analysis.minimum, budget - coach.width) : 0;
    tabs.hidden = !mobile;
    $('game-history').hidden = mobile && selected !== 'history';
    for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.panel === selected));
    workspace.dataset.layout = mode;
    renderPanel(analysis, analysisBeside(), capacity(analysis, coach));
    renderPanel(coach, coachBeside(), capacity(coach, analysis));
  }

  function measure() {
    const available = Math.floor(workspace.getBoundingClientRect().width) - BOARD_MIN;
    mobile = available + BOARD_MIN > 0 && available + BOARD_MIN < BOARD_MIN + PANEL_MIN + RAIL_WIDTH;
    const navCollapsed = document.body.classList.contains('nav-collapsed');
    if (navCollapsed && available >= analysis.minimum + coach.minimum + 2 * RAIL_WIDTH) {
      mode = 'triple';
      budget = available - 2 * RAIL_WIDTH;
    } else if (available >= analysis.minimum + RAIL_WIDTH) {
      mode = 'wide';
      budget = available - RAIL_WIDTH;
    } else {
      mode = 'stacked';
      budget = 0;
    }
    render();
  }

  function bindPanel(panel, other, beside) {
    panel.toggle.onclick = () => {
      panel.open = !panel.open;
      render();
    };
    if (panel.stackToggle) panel.stackToggle.onclick = panel.toggle.onclick;

    function resize(target) {
      panel.open = target >= SNAP_CLOSED;
      if (panel.open) panel.preferred = clamp(target, panel.minimum, capacity(panel, other));
      render();
    }

    trackPanelDrag(panel.rail, {
      start: () => beside() ? { width: panel.width, preferred: panel.preferred } : null,
      move(delta, initial) {
        if (!beside()) return;
        const target = initial.width - delta;
        if (target < SNAP_CLOSED) panel.preferred = initial.preferred;
        resize(target);
      }
    });
    panel.splitter.addEventListener('keydown', event => {
      const targets = {
        ArrowLeft: panel.width ? panel.width + 32 : panel.preferred,
        ArrowRight: panel.width <= panel.minimum ? 0 : panel.width - 32,
        Home: 0,
        End: capacity(panel, other)
      };
      if (!(event.key in targets)) return;
      event.preventDefault();
      resize(targets[event.key]);
    });
  }

  mountNavigationHandle($('site-nav-content'), $('nav-toggle'), measure);
  bindPanel(analysis, coach, analysisBeside);
  bindPanel(coach, analysis, coachBeside);
  if (window.ResizeObserver) new window.ResizeObserver(measure).observe(workspace);
  else window.addEventListener('resize', measure);
  render();
}
