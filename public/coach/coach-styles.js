import { DEFAULT_PROFILE, PROFILE_KEY, sanitizeLearnerProfile } from './learner-profile.js';

export const STYLE_KEY = 'qili-coach-styles-v1';
export const STYLE_OPTIONS = {
  method: { explain: '直接讲解', guide: '提问引导' },
  hints: { subtle: '先给一个线索', balanced: '给方向和关键着法', explicit: '展开说明变化' },
  focus: { overall: '整体判断', attack: '进攻与杀法', defense: '防守与应将', review: '实战复盘' }
};

export function sanitizeCoachStyle(raw = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const profile = sanitizeLearnerProfile(value.profile);
  const method = Object.hasOwn(STYLE_OPTIONS.method, value.method) ? value.method : 'explain';
  const hints = Object.hasOwn(STYLE_OPTIONS.hints, value.hints) ? value.hints : 'balanced';
  const focus = Object.hasOwn(STYLE_OPTIONS.focus, value.focus) ? value.focus : 'overall';
  const notes = typeof value.notes === 'string' ? value.notes.trim().slice(0, 600) : '';
  const name = typeof value.name === 'string' ? value.name.trim().slice(0, 40) : '';
  return { name, profile, method, hints, focus, notes };
}

export function loadCoachStyles(storage = globalThis.window?.localStorage ?? globalThis.localStorage) {
  const stored = storage.getItem(STYLE_KEY);
  if (stored !== null) return JSON.parse(stored).map(item => ({ id: item.id, ...sanitizeCoachStyle(item) }))
    .filter(item => typeof item.id === 'string' && item.name);
  const previous = storage.getItem(PROFILE_KEY);
  return previous ? [{ id: 'legacy', ...sanitizeCoachStyle({ name: '原有教练', profile: JSON.parse(previous) }) }] : [];
}

export function mountCoachStyles({ onSave }) {
  const $ = id => document.getElementById(id);
  const fields = { ageBand: 'learner-age', level: 'learner-level', goal: 'learner-goal', pace: 'learner-pace' };
  const selection = $('coach-style-list');
  const status = $('learner-save-status');
  let styles = [];
  try { styles = loadCoachStyles(); }
  catch { status.textContent = '无法读取本机教练，请检查浏览器存储设置后刷新。'; }

  function edit(id) {
    selection.replaceChildren(new Option('新建教练', ''), ...styles.map(item => new Option(item.name, item.id)));
    const saved = styles.find(item => item.id === id);
    const style = saved ?? sanitizeCoachStyle({ profile: DEFAULT_PROFILE });
    selection.value = saved?.id ?? '';
    for (const [key, node] of Object.entries(fields)) $(node).value = style.profile[key];
    for (const key of ['name', 'method', 'hints', 'focus', 'notes']) $('coach-style-' + key).value = style[key];
    $('coach-style-copy').disabled = $('coach-style-delete').disabled = !saved;
  }

  function write(next, id, message) {
    try {
      localStorage.setItem(STYLE_KEY, JSON.stringify(next));
      styles = next;
      edit(id);
      status.textContent = message;
      return true;
    } catch {
      status.textContent = '未能保存更改，请检查浏览器存储空间后重试。';
      return false;
    }
  }

  function save(copy = false) {
    const style = sanitizeCoachStyle({
      profile: Object.fromEntries(Object.entries(fields).map(([key, node]) => [key, $(node).value])),
      ...Object.fromEntries(['name', 'method', 'hints', 'focus', 'notes'].map(key => [key, $('coach-style-' + key).value]))
    });
    if (!style.name) {
      status.textContent = '请给教练起一个名字。';
      $('coach-style-name').focus();
      return;
    }
    const id = copy || !selection.value ? (window.crypto.randomUUID?.() ?? window.crypto.getRandomValues(new Uint32Array(4)).join('-')) : selection.value;
    const saved = { id, ...style };
    const next = styles.some(item => item.id === id) ? styles.map(item => item.id === id ? saved : item) : [...styles, saved];
    if (write(next, id, '「' + style.name + '」已保存。')) onSave(style.profile);
  }

  selection.onchange = () => { edit(selection.value); status.textContent = ''; };
  $('coach-style-form').onsubmit = event => { event.preventDefault(); save(); };
  $('coach-style-copy').onclick = () => save(true);
  $('coach-style-delete').onclick = () => {
    const saved = styles.find(item => item.id === selection.value);
    if (saved && window.confirm('删除「' + saved.name + '」教练？')) {
      write(styles.filter(item => item.id !== saved.id), '', '教练风格已删除。');
    }
  };
  edit(styles[0]?.id);
}
