import { boardToFen, createEmptyBoard, findGeneral, parseFen, pieceName, pieceSide, START_FEN } from '../vendor/xiangqi.js';
import { mountTrainingBoard } from '../training/training-board.js';

export function mountGameEditor({ api, save }) {
  const $ = id => document.getElementById('game-editor' + id);
  const dialog = $('');
  let board, brush, busy = false;
  const renderBoard = mountTrainingBoard($('-board'), {
    onSquare(row, col) {
      if (busy) return;
      if (brush === 'K' || brush === 'k') {
        const previous = findGeneral(board, pieceSide(brush));
        if (previous) board[previous[0]][previous[1]] = '.';
      }
      board[row][col] = brush;
      render();
    },
    onCancel() {}
  });

  function render() {
    renderBoard({ board, legal: [], flipped: false, activeSide: null });
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    const controls = [...dialog.querySelectorAll('button,input,select,textarea')];
    for (const node of controls) node.disabled = true;
    const status = $('-status');
    status.dataset.state = 'pending';
    status.textContent = '正在校验局面…';
    try {
      await action();
      status.textContent = '';
    } catch (error) {
      status.dataset.state = 'error';
      status.textContent = error.message;
    } finally {
      busy = false;
      for (const node of controls) node.disabled = false;
    }
  }

  function setPosition(position) {
    board = position.board;
    $('-turn').value = position.turn;
    render();
  }

  function setBrush(piece) {
    brush = piece;
    for (const option of $('-palette').children) {
      option.setAttribute('aria-pressed', String(option.dataset.piece === piece));
    }
  }

  for (const piece of 'KABNRCPkabnrcp.') {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.piece = piece;
    button.textContent = piece === '.' ? '擦除' : (pieceSide(piece) === 'w' ? '红' : '黑') + pieceName(piece);
    button.onclick = () => setBrush(piece);
    $('-palette').append(button);
  }

  $('-standard').onclick = () => setPosition(parseFen(START_FEN));
  $('-clear').onclick = () => setPosition({ board: createEmptyBoard(), turn: $('-turn').value });
  $('-load').onclick = () => run(async () => {
    const { fen } = await api('/api/import/validate', { fen: $('-fen').value.trim() });
    setPosition(parseFen(fen));
  });
  $('-save').onclick = () => run(async () => {
    const { fen } = await api('/api/import/validate', { fen: boardToFen(board, $('-turn').value) });
    await save({ title: $('-name').value.trim() || '新对局', fen });
    dialog.close();
  });
  $('-cancel').onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });

  return function open() {
    $('-name').value = '';
    $('-fen').value = '';
    $('-status').textContent = '';
    setBrush('K');
    setPosition({ board: createEmptyBoard(), turn: 'w' });
    dialog.showModal();
    $('-name').focus();
  };
}
