export const DEFAULT_MODEL = 'deepseek-flash';
const MODELS = new Set(['deepseek-flash', 'deepseek-v4-pro']);
const REMEMBERED_SETTINGS = 'qili-model-settings-v1';

export function pageKeyAllowed({ protocol, hostname }) {
  return protocol === 'https:' || ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname);
}

function validKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 512 && !/[^\x21-\x7e]/.test(key);
}

export function createModelSession({ storageProvider } = {}) {
  let active = { model: DEFAULT_MODEL, apiKey: '' };
  let remembered = false;
  if (storageProvider) {
    try {
      const saved = JSON.parse(storageProvider().getItem(REMEMBERED_SETTINGS));
      if (MODELS.has(saved?.model) && validKey(saved.apiKey)) {
        active = { model: saved.model, apiKey: saved.apiKey };
        remembered = true;
      }
    } catch {
      // A blocked storage API or damaged entry can be replaced by applying settings.
    }
  }

  function forget() {
    try {
      storageProvider?.().removeItem(REMEMBERED_SETTINGS);
      remembered = false;
    } catch {
      throw new Error('无法从浏览器删除记住的密钥，请清除本站的浏览器数据。');
    }
  }

  return {
    apply({ source = 'session', model = DEFAULT_MODEL, apiKey = '', remember = remembered }) {
      if (source !== 'session') throw new Error('请在页面输入 API Key。');
      if (!MODELS.has(model)) throw new Error('请选择可用的模型。');
      if (typeof apiKey !== 'string') throw new Error('API Key 格式不正确。');
      const key = apiKey.trim() || active.apiKey;
      if (!key) throw new Error('请输入 API Key。');
      if (!validKey(key)) throw new Error('API Key 格式不正确，请检查空格或换行。');
      const next = { model, apiKey: key };
      if (remember) {
        try {
          storageProvider().setItem(REMEMBERED_SETTINGS, JSON.stringify(next));
          remembered = true;
        } catch {
          throw new Error('浏览器无法记住密钥。取消勾选后可仅应用到当前页面。');
        }
      } else if (remembered) {
        forget();
      }
      active = next;
      return this.summary();
    },
    clear() {
      active = { model: active.model, apiKey: '' };
      forget();
    },
    canCall() { return Boolean(active.apiKey); },
    summary() { return { source: 'session', model: active.model, hasSessionKey: Boolean(active.apiKey), remembered }; },
    requestSettings() { return { source: 'session', ...active }; }
  };
}
