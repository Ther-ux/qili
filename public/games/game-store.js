const DATABASE = 'qili-games-v1';
const TABLE = 'games';
const SELECTION = 'qili-selected-game-v1';

export function gameSelection(id) {
  try {
    if (id === null) window.localStorage.removeItem(SELECTION);
    else if (id) window.localStorage.setItem(SELECTION, id);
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
        const { coachAction, resetCoach, ...boardChanges } = changes;
        if (resetCoach && (saved.coachSession?.id ?? null) !== resetCoach.sessionId) {
          abort(new Error('教练对话已在另一个页面更新。请重新打开对局后再复位。'));
          return;
        }
        const events = resetCoach ? [] : (saved.coachEvents ?? []);
        const currentLine = boardChanges.line ?? saved.line;
        const ply = currentLine?.cursor ?? 0;
        const fromPly = saved.line?.cursor ?? 0;
        const changedMove = coachAction === '悔棋' ? saved.line?.moves[fromPly - 1]
          : ['走棋', '重做'].includes(coachAction) ? currentLine?.moves[ply - 1] : null;
        const coachEvents = coachAction && !resetCoach ? [...events.slice(-15), {
          action: coachAction, revision: saved.revision + 1,
          fromPly, ply, move: changedMove?.move, notation: changedMove?.notation
        }] : events;
        const game = { ...saved, ...boardChanges, coachEvents, ...(resetCoach && { coachSession: null, coachGeneration: (saved.coachGeneration ?? 0) + 1 }), updatedAt: new Date().toISOString(), revision: saved.revision + 1 };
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
    update(previous, { fen, lastMove, line, coachAction, resetCoach }) {
      return update(previous, { currentFen: fen, lastMove, ...(line && { line }), coachAction, resetCoach });
    },
    remove(id) {
      return transaction('readwrite', store => store.delete(id));
    },
    readCoach(id) {
      return transaction('readonly', (store, done) => {
        const request = store.get(id);
        request.onsuccess = () => done(request.result?.coachSession ?? null);
      });
    },
    writeCoach(id, previous, session, generation) {
      return transaction('readwrite', (store, done, abort) => {
        const request = store.get(id);
        request.onsuccess = () => {
          const game = request.result;
          const current = game?.coachSession;
          if (!game || (game.coachGeneration ?? 0) !== generation || current?.id !== previous?.id || current?.version !== previous?.version) {
            abort(Object.assign(new Error('这局教练对话已在另一个页面更新，请刷新后继续。'), { code: 'COACH_CONFLICT' }));
            return;
          }
          const next = session && { ...session, version: (previous?.version ?? 0) + 1 };
          store.put({ ...game, coachSession: next });
          done(next);
        };
      });
    },
    setOpponent(previous, opponent) {
      return update(previous, { opponent });
    },
    setSide(previous, playerSide) {
      return update(previous, { playerSide, coachAction: '切换执方' });
    },
    async rename(previous, title) {
      const name = title.trim();
      if (!name || name.length > 120) throw new Error('请输入 1–120 字的对局名称。');
      return update(previous, { title: name });
    }
  };
}
