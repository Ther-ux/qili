const DATABASE = 'qili-games-v1';
const TABLE = 'games';
const SELECTION = 'qili-selected-game-v1';

export function gameSelection(id) {
  try {
    if (id) window.localStorage.setItem(SELECTION, id);
    return window.localStorage.getItem(SELECTION);
  } catch { return null; }
}

export function createGameStore({ factory = () => window.indexedDB } = {}) {
  let opening;

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const indexedDB = factory();
      if (!indexedDB) throw new Error('浏览器未提供本机对局存储。');
      const request = indexedDB.open(DATABASE, 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore(TABLE, { keyPath: 'id' });
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error('本机对局数据库被占用，请关闭其他旧页面后重试。'));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => { db.close(); opening = undefined; };
        resolve(db);
      };
    }).catch(error => {
      opening = undefined;
      throw error;
    });
    return opening;
  }

  async function transaction(mode, run) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(TABLE, mode);
      let result, failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error('未能保存对局。'));
      try {
        run(tx.objectStore(TABLE), value => { result = value; }, error => {
          failure = error;
          tx.abort();
        });
      } catch (error) {
        failure = error;
        tx.abort();
      }
    });
  }

  function update(previous, changes) {
    return transaction('readwrite', (store, done, abort) => {
      const request = store.get(previous.id);
      request.onsuccess = () => {
        const saved = request.result;
        if (!saved || saved.revision !== previous.revision) {
          abort(new Error('这盘棋已在另一个页面更新，请重新打开对局后继续。'));
          return;
        }
        const game = { ...saved, ...changes, updatedAt: new Date().toISOString(), revision: saved.revision + 1 };
        store.put(game);
        done(game);
      };
    });
  }

  return {
    list() {
      return transaction('readonly', (store, done) => {
        const request = store.getAll();
        request.onsuccess = () => done(request.result.sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)));
      });
    },
    add({ id, title, fen, now = new Date().toISOString() }) {
      const game = { id, title, initialFen: fen, currentFen: fen, lastMove: null, updatedAt: now, revision: 0 };
      return transaction('readwrite', (store, done) => {
        store.add(game);
        done(game);
      });
    },
    update(previous, { fen, lastMove, line }) {
      return update(previous, { currentFen: fen, lastMove, ...(line && { line }) });
    },
    setSide(previous, playerSide) {
      return update(previous, { playerSide });
    },
    async rename(previous, title) {
      const name = title.trim();
      if (!name || name.length > 120) throw new Error('请输入 1–120 字的对局名称。');
      return update(previous, { title: name });
    }
  };
}
