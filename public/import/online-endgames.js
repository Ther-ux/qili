import { drawStudyBoard } from '../walkthrough/study-board.js';

export function mountOnlineEndgames({ api, saveGame, openGame }) {
  const byId = id => document.getElementById('endgame-' + id);
  const select = byId('select'), status = byId('status'), save = byId('save'), retry = byId('retry');
  const imported = new Map();
  let puzzles = [], loading = false;

  function preview() {
    const puzzle = puzzles[select.selectedIndex];
    drawStudyBoard(byId('board'), puzzle.fen);
    byId('turn').textContent = puzzle.turn === 'w' ? '红方先行' : '黑方先行';
    byId('preview').hidden = false;
    status.textContent = `共 ${puzzles.length} 局 · 当前局面 ${puzzle.pieceCount} 枚棋子`;
    save.textContent = imported.has(puzzle.fen) ? '打开已导入的对局' : '导入到我的对局';
  }

  async function load() {
    if (loading || puzzles.length) return;
    loading = true;
    retry.hidden = true;
    status.textContent = '正在获取象棋小巫师残局…';
    try {
      const result = await api('/api/endgames');
      if (!result.puzzles?.length) throw new Error('题库暂无可用残局。');
      puzzles = result.puzzles;
      select.replaceChildren(...puzzles.map(({ title }) => new Option(title)));
      select.disabled = save.disabled = false;
      preview();
    } catch (error) {
      status.textContent = error.message;
      retry.hidden = false;
    } finally { loading = false; }
  }

  select.onchange = preview;
  retry.onclick = load;
  save.onclick = async () => {
    const puzzle = puzzles[select.selectedIndex];
    if (imported.has(puzzle.fen)) return openGame(imported.get(puzzle.fen));
    save.disabled = select.disabled = true;
    try {
      const game = await saveGame({ title: puzzle.title, fen: puzzle.fen });
      imported.set(puzzle.fen, game.id);
      preview();
      if (!document.getElementById('view-endgames').hidden) openGame(game.id);
    } catch (error) { status.textContent = '导入失败：' + error.message; }
    finally { save.disabled = select.disabled = false; }
  };
  function forgetGame(id) {
    for (const [fen, savedId] of imported) {
      if (savedId === id) imported.delete(fen);
    }
    if (puzzles.length) preview();
  }
  return { load, forgetGame };
}
