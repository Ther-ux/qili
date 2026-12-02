import { PROFILE_OPTIONS, preferenceValue, preferenceLabel, PROFILE_KEY, sanitizeLearnerProfile } from './learner-profile.js';

export const STYLE_KEY = 'qili-coach-styles-v1';
export const STYLE_OPTIONS = {
  method: { explain: '直接讲解', guide: '提问引导', compare: '比较两种走法', predict: '先让我预测对手应着' },
  hints: { subtle: '先给一个线索', balanced: '给方向和关键着法', explicit: '展开说明变化' },
  focus: { overall: '整体判断', attack: '进攻与杀法', defense: '防守与应将', review: '实战复盘', coordination: '多手配合与转折' },
  detail: { brief: '只说关键点', steps: '逐手解释', branches: '比较主要变化' },
  notation: { chinese: '中文棋谱', coordinates: '起止坐标', both: '中文棋谱和坐标' },
  tone: { gentle: '温和鼓励', direct: '直接指出问题', neutral: '客观平实' },
  reviewOrder: { turning: '先看转折', sequence: '按手数顺序', threat: '先看对方威胁' }
};

export function sanitizeCoachStyle(raw = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const optional = value.version === 2;
  const profile = sanitizeLearnerProfile(optional ? { ...value.profile, version: 2 } : value.profile);
  const legacy = optional ? {} : { method: 'explain', hints: 'balanced', focus: 'overall' };
  const options = Object.fromEntries(Object.entries(STYLE_OPTIONS).map(([key, choices]) =>
    [key, preferenceValue(value[key], choices, legacy[key])]));
  const notes = typeof value.notes === 'string' ? value.notes.trim().slice(0, 600) : '';
  const name = typeof value.name === 'string' ? value.name.trim().slice(0, 40) : '';
  return { version: 2, name, profile, ...options, notes };
}

export function coachPreferences(style) {
  const options = { ...PROFILE_OPTIONS, ...STYLE_OPTIONS };
  return Object.fromEntries([...Object.entries(options).map(([key, choices]) =>
    [key === 'ageBand' ? 'age' : key, preferenceLabel(style.profile[key] ?? style[key], choices)]),
    ['notes', style.notes]].filter(([, value]) => value));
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
  const controls = new Map();
  const groups = [
    ['学习偏好', [['ageBand', 'learner-age', '年龄段'], ['level', 'learner-level', '棋力'], ['goal', 'learner-goal', '练习目标'], ['pace', 'learner-pace', '讲解节奏']]],
    ['教学方式', [['method', 'coach-style-method', '引导方式'], ['hints', 'coach-style-hints', '提示程度'], ['focus', 'coach-style-focus', '讲解重点']]],
    ['表达与复盘', [['detail', 'coach-style-detail', '讲解详略'], ['notation', 'coach-style-notation', '着法写法'], ['tone', 'coach-style-tone', '教练语气'], ['reviewOrder', 'coach-style-reviewOrder', '复盘顺序']]]
  ];
  for (const [heading, fields] of groups) {
    const group = document.createElement(heading === '表达与复盘' ? 'details' : 'fieldset');
    const title = document.createElement(group.tagName === 'DETAILS' ? 'summary' : 'legend');
    title.textContent = heading;
    const grid = document.createElement('div');
    grid.className = 'learner-fields';
    group.append(title, grid);
    $('coach-preferences').append(group);
    for (const [key, id, name] of fields) {
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = name;
      const select = document.createElement('select');
      select.id = id;
      const custom = document.createElement('input');
      custom.maxLength = 120;
      custom.setAttribute('aria-label', '自填' + name);
      custom.placeholder = '填写' + name + '（选填）';
      const choices = PROFILE_OPTIONS[key] ?? STYLE_OPTIONS[key];
      select.append(new Option('未指定', ''), ...Object.entries(choices).map(([value, text]) => new Option(text, value)), new Option('自己填写', 'custom'));
      select.onchange = () => { custom.hidden = select.value !== 'custom'; if (!custom.hidden) custom.focus(); };
      const field = document.createElement('div');
      field.append(label, select, custom);
      grid.append(field);
      controls.set(key, { select, custom });
    }
  }
  const selection = $('coach-style-list');
  const status = $('learner-save-status');
  let styles = [];
  try { styles = loadCoachStyles(); }
  catch { status.textContent = '无法读取本机教练，请检查浏览器存储设置后刷新。'; }

  function edit(id) {
    selection.replaceChildren(new Option('新建教练', ''), ...styles.map(item => new Option(item.name, item.id)));
    const saved = styles.find(item => item.id === id);
    const style = saved ?? sanitizeCoachStyle({ version: 2 });
    selection.value = saved?.id ?? '';
    for (const [key, { select, custom }] of controls) {
      const value = style.profile[key] ?? style[key];
      custom.hidden = !value.startsWith('custom:');
      select.value = custom.hidden ? value : 'custom';
      custom.value = custom.hidden ? '' : value.slice(7);
    }
    for (const key of ['name', 'notes']) $('coach-style-' + key).value = style[key];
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
    const values = Object.fromEntries([...controls].map(([key, { select, custom }]) =>
      [key, select.value === 'custom' ? 'custom:' + custom.value : select.value]));
    const style = sanitizeCoachStyle({ version: 2, ...values, profile: values,
      name: $('coach-style-name').value, notes: $('coach-style-notes').value });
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
