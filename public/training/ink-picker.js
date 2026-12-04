export function mountInkPicker({ onOpen }) {
  const trail = document.getElementById('training-trail');
  const nodes = document.getElementById('training-nodes');
  const svg = trail.querySelector('svg');
  const path = document.getElementById('training-trail-path');
  const slider = document.getElementById('training-slider');
  const choice = document.getElementById('training-choice');
  const start = document.getElementById('training-start');
  const empty = document.getElementById('training-empty');
  const seal = document.getElementById('training-stamp');
  const window = trail.ownerDocument.defaultView;
  let puzzles = [], buttons = [], records = {}, points = [], columns = 0;
  let cursor = -1, locked = false, drag = null, skipClick = false, scrollFrame = 0;

  function layout() {
    const rect = trail.getBoundingClientRect();
    if (!rect.width || !buttons.length) return;
    const vertical = window.matchMedia('(max-width: 680px)').matches;
    const count = vertical ? 1 : Math.min(buttons.length, Math.max(2, Math.floor(rect.width / 124)));
    trail.dataset.orientation = vertical ? 'vertical' : 'horizontal';
    if (count !== columns) {
      columns = count;
      nodes.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      buttons.forEach((button, index) => {
        const row = Math.floor(index / columns), offset = index % columns;
        button.style.gridRow = row + 1;
        button.style.gridColumn = row % 2 === 0 ? offset + 1 : columns - offset;
      });
    }
    const bounds = trail.getBoundingClientRect();
    svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
    points = buttons.map(button => {
      const marker = button.querySelector('.ink-marker').getBoundingClientRect();
      return { x: marker.left + marker.width / 2 - bounds.left, y: marker.top + marker.height / 2 - bounds.top };
    });
    let line = `M ${points[0].x} ${points[0].y}`;
    points.slice(1).forEach((point, offset) => {
      const previous = points[offset];
      if (columns === 1 || (offset + 1) % columns !== 0) {
        line += ` L ${point.x} ${point.y}`;
      } else {
        const side = Math.floor(offset / columns) % 2 === 0 ? 1 : -1;
        const outer = previous.x + side * 38, bend = previous.x + side * 16;
        line += ` L ${bend} ${previous.y} Q ${outer} ${previous.y} ${outer} ${previous.y + 22}`;
        line += ` L ${outer} ${point.y - 22} Q ${outer} ${point.y} ${bend} ${point.y} L ${point.x} ${point.y}`;
      }
    });
    path.setAttribute('d', line);
  }

  function progressText(puzzle) {
    const record = records[puzzle.id];
    if (!record?.completed) return '待练习';
    return record.independent ? '独立完成' : '提示后完成';
  }

  function select(index) {
    cursor = index;
    const puzzle = puzzles[cursor];
    slider.value = String(Math.max(1, cursor + 1));
    start.disabled = locked || !puzzle;
    if (puzzle) {
      const label = `第 ${cursor + 1} 题 · ${puzzle.title}`;
      choice.textContent = label;
      slider.setAttribute('aria-valuetext', `${label}，${progressText(puzzle)}`);
    } else {
      choice.textContent = '';
      slider.setAttribute('aria-valuetext', '未选题');
    }
    buttons.forEach((button, index) => {
      if (index === cursor) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
  }

  function setLocked(value) {
    locked = value;
    trail.dataset.locked = String(value);
    slider.disabled = value || puzzles.length === 0;
    start.disabled = value || !puzzles[cursor];
    buttons.forEach(button => { button.disabled = value; });
  }

  function setRecords(nextRecords) {
    records = nextRecords;
    buttons.forEach((button, index) => {
      const puzzle = puzzles[index], complete = Boolean(records[puzzle.id]?.completed);
      button.querySelector('.ink-stamp').toggleAttribute('hidden', !complete);
      button.setAttribute('aria-label', `第 ${index + 1} 题：${puzzle.title}，${progressText(puzzle)}`);
    });
    select(cursor);
  }

  function activate() {
    if (!locked && puzzles[cursor]) onOpen(puzzles[cursor].id);
  }

  function setPuzzles(nextPuzzles, preferredId) {
    const activeId = preferredId || puzzles[cursor]?.id;
    const same = nextPuzzles.length === puzzles.length && nextPuzzles.every((puzzle, index) => puzzle.id === puzzles[index].id);
    puzzles = nextPuzzles;
    if (!same) {
      columns = 0;
      buttons = puzzles.map((puzzle, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ink-node';
        button.dataset.puzzleId = puzzle.id;
        const marker = document.createElement('span');
        marker.className = 'ink-marker';
        marker.textContent = index + 1;
        marker.append(seal.content.cloneNode(true));
        const label = document.createElement('span');
        label.className = 'ink-node-title';
        label.textContent = puzzle.title;
        button.append(marker, label);
        button.onclick = event => {
          if (skipClick && event.detail) return;
          select(index);
        };
        return button;
      });
      nodes.replaceChildren(...buttons);
      slider.max = String(puzzles.length || 1);
      trail.hidden = puzzles.length === 0;
      empty.hidden = puzzles.length !== 0;
    }
    cursor = puzzles.findIndex(puzzle => puzzle.id === activeId);
    setRecords(records);
    setLocked(locked);
    layout();
  }

  function snap(event) {
    const bounds = trail.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    let nearest = cursor, distance = Infinity;
    points.forEach((point, index) => {
      const delta = (x - point.x) ** 2 + (y - point.y) ** 2;
      if (delta < distance) { distance = delta; nearest = index; }
    });
    if (nearest !== cursor) select(nearest);
  }

  function scrollAlongTrail() {
    scrollFrame = 0;
    if (!drag?.moved || locked || trail.dataset.orientation !== 'vertical') return;
    const { clientY } = drag.last;
    const edge = 64, bottom = window.innerHeight - edge;
    const speed = clientY < edge ? (clientY - edge) : (clientY > bottom ? clientY - bottom : 0);
    if (!speed) return;
    const previous = window.scrollY;
    window.scrollBy(0, Math.sign(speed) * Math.min(18, Math.max(2, Math.abs(speed) / 4)));
    if (window.scrollY === previous) return;
    snap(drag.last);
    scrollFrame = window.requestAnimationFrame(scrollAlongTrail);
  }
  function stopScroll() {
    window.cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  }

  trail.onpointerdown = event => {
    if (locked || drag || event.button !== 0 || !points.length) return;
    const node = event.target.closest('.ink-node');
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, node, before: cursor };
    skipClick = false;
    (node || trail).setPointerCapture(event.pointerId);
    if (!node) {
      event.preventDefault();
      snap(event);
    }
  };
  trail.onpointermove = event => {
    if (event.pointerId !== drag?.id || locked) return;
    drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= 6;
    if (drag.moved || !drag.node) snap(event);
    drag.last = event;
    if (drag.moved && !scrollFrame && trail.dataset.orientation === 'vertical') {
      scrollFrame = window.requestAnimationFrame(scrollAlongTrail);
    }
  };
  trail.onpointerup = event => {
    if (event.pointerId !== drag?.id) return;
    const { moved, node } = drag;
    drag = null;
    stopScroll();
    if (moved || !node) {
      skipClick = true;
      snap(event);
    }
  };
  const cancelDrag = event => {
    if (event.pointerId !== drag?.id) return;
    select(drag.before);
    drag = null;
    stopScroll();
  };
  trail.onpointercancel = trail.onlostpointercapture = cancelDrag;
  slider.oninput = () => select(Number(slider.value) - 1);
  slider.onkeydown = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (cursor < 0) select(Number(slider.value) - 1);
    start.focus();
  };
  start.onclick = activate;
  if (window.ResizeObserver) new window.ResizeObserver(layout).observe(trail);
  return { setPuzzles, setLocked, setRecords, layout };
}
