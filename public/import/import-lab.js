import { createEmptyBoard, boardToFen, parseFen, pieceName, pieceSide } from '../vendor/xiangqi.js';
import { mountGridEditor, validateGridCorners } from './vision-grid.js';
import { buildMappedCells } from './vision-cells.js';
import { createImportDraftStore } from './import-draft.js';

const NS = 'http://www.w3.org/2000/svg';
function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
function svg(tag, attrs) { const node = document.createElementNS(NS, tag); for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value); return node; }

export function mountImportLab({ api, canUseModel, modelSettings, modelBusy, setModelBusy, setModelStatus, openApiDialog, exampleFens = [], saveGame, openGame }) {
  const pageDocument = document, pageWindow = pageDocument.defaultView, $ = id => pageDocument.getElementById(id);
  let board = createEmptyBoard(), turn = 'w', brush = 'R', image = null, pending = false;
  let lastRecognition = null, imageTitle = '', savedGameId = null, legacyAnalysis = null;
  let mode = 'start', recognizing = false, choosingImage = false;
  let lastExampleFen = null;
  const fileInput = $('position-image-file'), dropzone = $('position-dropzone');
  const calibration = $('position-grid-panel'), processing = $('position-processing');
  const gridCanvas = $('position-grid-canvas');
  const resultPanel = $('position-result'), resultTitle = $('position-result-title');
  const draftStore = createImportDraftStore(() => pageWindow.sessionStorage);
  let draftTimer = null;
  function saveDraft() {
    pageWindow.clearTimeout(draftTimer);
    if (mode === 'start') return;
    const saved = draftStore.save({
      ...legacyAnalysis, fen: currentFen(), brush, orientation: $('position-orientation').value,
      confirmed: $('position-confirm').checked, mode, choosingImage, lastExampleFen, image, imageTitle, savedGameId,
      imageName: $('position-image-name').textContent, corners: image ? grid.corners() : null,
      selectedCorners: image ? grid.selectedCorners() : null
    });
    const note = $('position-draft-status');
    if (note) note.textContent = saved === 'full' ? '残局草稿已暂存在本标签页，刷新后可恢复。' : saved ? '棋盘草稿已暂存，图片可能需要重新选择。' : '草稿暂存失败。核对局面后可保存到「对局练习」。';
  }
  const scheduleDraft = () => { pageWindow.clearTimeout(draftTimer); draftTimer = pageWindow.setTimeout(saveDraft, 200); };
  const gridX = $('position-grid-x'), gridY = $('position-grid-y');
  let gridReady = false, editingCoordinate = false;
  const grid=mountGridEditor(gridCanvas,(points,index,count)=>{
    $('position-grid-corner').value=String(index);
    if (!editingCoordinate) {
      gridX.value = (points[index].x * 100).toFixed(1);
      gridY.value = (points[index].y * 100).toFixed(1);
    }
    try{validateGridCorners(points);gridReady=count===4;}catch{gridReady=false;}
    $('position-grid-hint').textContent = gridReady
      ? '已定位四角。请检查绿线是否与原图交叉点重合。'
      : count === 4 ? '四角未形成有效的棋盘范围，请调整角点。' : `已定位 ${count} / 4 个角点`;
    refresh();
    scheduleDraft();
  },()=>pending||modelBusy());
  $('position-grid-corner').onchange=event=>grid.select(Number(event.target.value));
  function updateGrid() {
    editingCoordinate = true;
    try { grid.update(gridX.valueAsNumber / 100, gridY.valueAsNumber / 100); }
    finally { editingCoordinate = false; }
  }
  gridX.oninput = gridY.oninput = updateGrid;
  gridX.onchange = gridY.onchange = () => grid.select(Number($('position-grid-corner').value));
  const currentFen = () => boardToFen(board, turn);
  function status(message = '', kind = 'idle', failed = false) {
    $('position-status').textContent = message;
    $('position-feedback').dataset.state = kind;
    $('position-feedback').hidden = !message;
    $('position-diagnostic-link').hidden = !failed;
    scheduleDraft();
  }
  function showWorkspace() {
    const editing = !choosingImage && ['manual', 'example', 'recognized'].includes(mode);
    $('position-workspace').dataset.layout = image ? (editing ? 'compare' : 'crop') : (editing ? 'edit' : 'start');
    dropzone.hidden = Boolean(image) || editing;
    $('position-original').hidden = !image;
    $('position-grid-editor').hidden = !image;
    $('position-tools').hidden = !image;
    $('position-edit-select').hidden = Boolean(image) || !editing;
    $('position-manual').hidden = editing && mode === 'manual';
    resultPanel.hidden = !editing;
    $('position-result-status').hidden = mode !== 'recognized';
    resultTitle.textContent = { manual: '手动摆棋', example: '核对示例棋局', recognized: '核对棋子' }[mode] || '核对棋子';
  }
  function setCalibration(open) {
    calibration.open = open;
    grid.setOverlay(open);
    gridCanvas.setAttribute('aria-label', open
      ? '棋盘定位预览。可点选或拖动角点，也可使用角点坐标输入。'
      : '象棋棋盘原图');
  }
  calibration.ontoggle = () => setCalibration(calibration.open);
  function saveStatus(message, kind = 'idle') {
    const note = $('position-save-status');
    note.textContent = message;
    note.dataset.state = kind;
    note.hidden = !message;
  }
  function resetConfirmation() {
    $('position-confirm').checked = false;
    savedGameId = null;
    legacyAnalysis = null;
    saveStatus('');
  }
  function changed(message) {
    resetConfirmation();
    if (message !== undefined) status(message);
    else scheduleDraft();
    renderBoard();
    refresh();
  }
  function refresh() {
    const locked = pending || modelBusy();
    for (const id of ['position-grid-corner','position-grid-x','position-grid-y','position-image-file','position-file-button','position-edit-select','position-replace','position-orientation','position-turn','position-image-consent','position-confirm','position-manual','position-example','position-clear','position-rotate']) $(id).disabled = locked;
    $('position-example').disabled = locked || exampleFens.length === 0;
    for (const node of $('position-palette').children) node.disabled = locked;
    const recognizeButton = $('position-recognize');
    recognizeButton.disabled = locked || !image || !gridReady || !$('position-image-consent').checked;
    recognizeButton.textContent = recognizing ? '正在识别…' : '确认识别';
    recognizeButton.setAttribute('aria-busy', String(recognizing));
    $('position-save').disabled = locked || !$('position-confirm').checked || Boolean(savedGameId);
    $('position-open-game').hidden = !savedGameId;
    $('position-vision-diagnostic').disabled = locked || !lastRecognition;
    $('position-diagnostic-link').disabled = locked || !lastRecognition;
  }
  function renderBoard() {
    const root = $('position-board'), focused = root.contains(document.activeElement) ? document.activeElement.getAttribute('data-import-square') : null;
    $('position-board-turn').textContent = turn === 'w' ? '红方行棋' : '黑方行棋';
    root.replaceChildren();
    const line = (x1,y1,x2,y2) => root.append(svg('line',{x1,y1,x2,y2,stroke:'#aa9370','pointer-events':'none'}));
    const x0=62,y0=65,s=52;
    for(let r=0;r<10;r++)line(x0,y0+r*s,x0+8*s,y0+r*s);
    for(let c=0;c<9;c++){line(x0+c*s,y0,x0+c*s,y0+4*s);line(x0+c*s,y0+5*s,x0+c*s,y0+9*s);}
    line(x0,y0+4*s,x0,y0+5*s);line(x0+8*s,y0+4*s,x0+8*s,y0+5*s);
    for(const r of [0,7]){line(x0+3*s,y0+r*s,x0+5*s,y0+(r+2)*s);line(x0+5*s,y0+r*s,x0+3*s,y0+(r+2)*s);}
    for(let c=0;c<9;c++){const t=svg('text',{x:x0+c*s,y:575,'text-anchor':'middle',class:'coord-label'});t.textContent='abcdefghi'[c];root.append(t);}
    for(let r=0;r<10;r++){const t=svg('text',{x:25,y:y0+r*s+4,'text-anchor':'middle',class:'coord-label'});t.textContent=9-r;root.append(t);}
    for(const [text,x]of [['楚 河',170],['汉 界',370]]){const t=svg('text',{x,y:304,'text-anchor':'middle',fill:'#b39b75','font-size':20});t.textContent=text;root.append(t);}
    for(let r=0;r<10;r++)for(let c=0;c<9;c++){
      const piece=board[r][c],square=`${'abcdefghi'[c]}${9-r}`,x=x0+c*s,y=y0+r*s;
      const node=svg('g',{role:'button',class:'board-cell',tabindex:focused===square||(!focused&&square==='e0')?'0':'-1','data-import-square':square,'aria-label':`${piece==='.'?'空位':(pieceSide(piece)==='w'?'红':'黑')+pieceName(piece)} ${square}`});
      node.append(svg('rect',{x:x-25,y:y-25,width:50,height:50,fill:'transparent'}));
      if(piece!=='.'){node.append(svg('circle',{cx:x,cy:y,r:22,fill:'#fff8e6',stroke:'#bba079'}));const t=svg('text',{x,y:y+.5,class:'piece-text',fill:pieceSide(piece)==='w'?'#b44e3c':'#405047'});t.textContent=pieceName(piece);node.append(t);}
      const place=()=>{if(pending||modelBusy())return;if (board[r][c] !== brush) { board[r][c] = brush; changed(); }};
      node.onclick=place;
      node.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();place();}const d={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]}[event.key];if(d){event.preventDefault();const nr=Math.max(0,Math.min(9,r+d[0])),nc=Math.max(0,Math.min(8,c+d[1]));node.setAttribute('tabindex','-1');const next=root.querySelector(`[data-import-square="${'abcdefghi'[nc]}${9-nr}"]`);next.setAttribute('tabindex','0');next.focus();}};
      root.append(node);
    }
    if(focused)root.querySelector(`[data-import-square="${focused}"]`)?.focus({preventScroll:true});
  }
  for(const piece of ['K','A','B','N','R','C','P','k','a','b','n','r','c','p','.']){
    const button=el('button',piece==='.'?'擦除':`${pieceSide(piece)==='w'?'红':'黑'}${pieceName(piece)}`);
    button.type='button';button.dataset.importPiece=piece;button.setAttribute('aria-pressed',String(piece===brush));
    button.onclick=()=>{brush=piece;for(const b of $('position-palette').children)b.setAttribute('aria-pressed',String(b===button));};$('position-palette').append(button);
  }
  async function loadImage(file) {
    if (!file || pending || modelBusy()) return;
    pending = true;
    refresh();
    status('正在本机读取图片…', 'pending');
    try{
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>10*1024*1024)throw new Error('请选择不超过 10 MB 的 PNG、JPEG 或 WebP 图片。');
      const bitmap=await createImageBitmap(file);
      if(bitmap.width*bitmap.height>40000000||bitmap.width<90||bitmap.height<100){bitmap.close();throw new Error('图片尺寸不适合识别，请使用清晰棋盘截图。');}
      const scale=Math.min(1,2400/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
      canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
      let prepared=canvas.toDataURL('image/png');
      if(prepared.length>2000000)prepared=canvas.toDataURL('image/jpeg',.94);
      if(prepared.length>2000000)prepared=canvas.toDataURL('image/jpeg',.82);
      if(prepared.length>2000000)throw new Error('压缩后图片仍过大，请选择棋盘区域更集中的截图。');
      image = prepared;
      mode = 'crop';
      choosingImage = false;
      imageTitle = file.name.replace(/\.[^.]+$/, '');
      lastRecognition = null;
      $('position-image-name').textContent = file.name;
      $('position-image-consent').checked = false;
      processing.open = false;
      setCalibration(true);
      grid.load(canvas);
      board = createEmptyBoard();
      changed('');
    } catch (error) {
      status(error.message, 'error');
    } finally {
      pending = false;
      showWorkspace();
      refresh();
      if (mode === 'crop' && $('position-feedback').hidden && !resultPanel.closest('#view-import').hidden) {
        $('position-replace').focus({ preventScroll: true });
      }
    }
  }
  fileInput.onchange = async event => {
    try { await loadImage(event.target.files[0]); }
    finally { event.target.value = ''; }
  };
  for (const id of ['position-file-button', 'position-replace']) {
    $(id).onclick = () => fileInput.click();
  }
  $('position-edit-select').onclick = () => {
    choosingImage = true;
    status();
    showWorkspace();
    saveDraft();
    $('position-file-button').focus();
  };
  const acceptsFileDrop = event => event.dataTransfer.types.includes('Files');
  const clearDrag = () => { delete dropzone.dataset.dragging; };
  dropzone.ondragover = event => {
    if (!acceptsFileDrop(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = pending || modelBusy() ? 'none' : 'copy';
    if (!pending && !modelBusy()) dropzone.dataset.dragging = '';
  };
  dropzone.ondragleave = event => {
    if (!dropzone.contains(event.relatedTarget)) clearDrag();
  };
  dropzone.ondrop = event => {
    if (!acceptsFileDrop(event)) return;
    event.preventDefault();
    clearDrag();
    return loadImage(event.dataTransfer.files[0]);
  };
  $('position-recognize').onclick=async()=>{
    if(pending||modelBusy()||!image||!$('position-image-consent').checked)return;
    if(!canUseModel()){openApiDialog();return;}
    const settings=modelSettings();if(settings.model!=='deepseek-flash'){status('图片识别需要 deepseek-flash，请在「连接与数据设置」中切换模型。','error');openApiDialog();return;}
    if(!gridReady)return;
    const startedFromButton = pageDocument.activeElement === $('position-recognize');
    pending = recognizing = true;
    resetConfirmation();
    lastRecognition = null;
    $('position-result-status').hidden = true;
    setModelBusy(true);
    refresh();
    status('正在识别棋位裁片并复核字形…', 'pending');
    setModelStatus('pending', '正在识别并复核手动裁剪的棋盘：deepseek-flash');
    const corners = grid.corners(), orientation = $('position-orientation').value;
    try{
      validateGridCorners(corners);
      const cells=buildMappedCells(grid.source(),corners);
      const result=await api('/api/import/recognize',{cells,recognitionMode:'mapped',orientation,turn,imageConsent:true,modelSettings:settings});
      board = parseFen(result.fen).board;
      lastRecognition = {app:'qili-vision-diagnostic',version:2,createdAt:new Date().toISOString(),mode:'manual',corners,result};
      mode = 'recognized';
      setCalibration(false);
      showWorkspace();
      renderBoard();
      const uncertain = result.reviewCells?.length || 0;
      const notes = [result.validation.ok ? '' : result.validation.message, uncertain ? `有 ${uncertain} 个位置识别不确定，请在棋盘上校正。` : ''].filter(Boolean);
      status(notes.join(' '), notes.length ? 'warning' : 'idle');
      setModelStatus('success', '图片识别已完成：deepseek-flash。');
      if (startedFromButton && !$('view-import').hidden &&
          [pageDocument.body, $('position-recognize')].includes(pageDocument.activeElement)) resultTitle.focus();
    } catch (error) {
      lastRecognition = {app:'qili-vision-diagnostic',version:2,corners,error:error.message};
      status(`识别失败：${error.message} 可调整四角重试或手动摆棋。`, 'error', true);
      setModelStatus('error', `图片识别失败：${error.message}`);
    } finally {
      pending = recognizing = false;
      setModelBusy(false);
      refresh();
    }
  };
  $('position-diagnostic-link').onclick = () => {
    processing.open = true;
    $('position-vision-diagnostic').focus();
  };
  $('position-vision-diagnostic').onclick=()=>{
    if(!lastRecognition||pending||modelBusy())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(lastRecognition,null,2)],{type:'application/json'})),link=el('a');
    link.href=url;link.download='棋理学伴-识图诊断.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  function clearImage() {
    image = lastRecognition = null;
    imageTitle = '';
    grid.load(null);
    $('position-image-name').textContent = '';
    $('position-image-consent').checked = false;
    processing.open = false;
  }
  function openEditor(nextMode) {
    mode = nextMode;
    choosingImage = false;
    showWorkspace();
    changed('');
    resultTitle.focus();
  }
  $('position-manual').onclick = () => {
    if (choosingImage && mode === 'manual') {
      choosingImage = false;
      status();
      showWorkspace();
      saveDraft();
      resultTitle.focus();
      return;
    }
    if (image) setCalibration(false);
    openEditor('manual');
  };
  $('position-example').onclick = () => {
    if (!exampleFens.length) return;
    const next = (exampleFens.indexOf(lastExampleFen) + 1) % exampleFens.length;
    lastExampleFen = exampleFens[next];
    const example = parseFen(lastExampleFen);
    board = example.board;
    turn = example.turn;
    $('position-turn').value = turn;
    clearImage();
    openEditor('example');
  };
  $('position-clear').onclick = () => {
    board = createEmptyBoard();
    changed();
  };
  $('position-rotate').onclick = () => {
    board = board.slice().reverse().map(row => row.slice().reverse());
    changed();
  };
  $('position-turn').onchange = event => {
    turn = event.target.value;
    changed();
  };
  $('position-orientation').onchange = () => {
    resetConfirmation();
    status(mode === 'recognized' ? '原图方向已修改。可重新识别，或旋转并校正棋盘。' : '');
    refresh();
  };
  $('position-image-consent').onchange = refresh;
  $('position-confirm').onchange = () => { refresh(); saveDraft(); };
  $('position-open-game').onclick = () => openGame(savedGameId);
  $('position-save').onclick = async () => {
    if (pending || modelBusy() || savedGameId || !$('position-confirm').checked) return;
    pending = true;
    refresh();
    saveStatus('正在校验并保存局面…', 'pending');
    try {
      const position = await api('/api/import/validate', { fen: currentFen() });
      const title = imageTitle.trim().slice(0, 120) || ('残局 ' + new Date().toLocaleString('zh-CN', { hour12: false }));
      const saved = await saveGame({ title, fen: position.fen }, legacyAnalysis);
      savedGameId = saved.id;
      legacyAnalysis = null;
      saveDraft();
      saveStatus('已保存到对局练习。', 'success');
    } catch (error) {
      saveStatus('保存失败：' + error.message, 'error');
    } finally {
      pending = false;
      refresh();
    }
  };
  const restored = draftStore.load();
  if (restored) {
    const position = parseFen(restored.fen);
    board = position.board;
    turn = position.turn;
    $('position-turn').value = turn;
    $('position-orientation').value = restored.orientation === 'black-bottom' ? 'black-bottom' : 'red-bottom';
    $('position-confirm').checked = restored.confirmed === true;
    if (typeof restored.brush === 'string' && /^[KABNRCPkabnrcp.]$/.test(restored.brush)) brush = restored.brush;
    for (const node of $('position-palette').children) node.setAttribute('aria-pressed', String(node.dataset.importPiece === brush));
    if (typeof restored.savedGameId === 'string') savedGameId = restored.savedGameId;
    if (typeof restored.imageTitle === 'string') imageTitle = restored.imageTitle;
    else if (restored.image && typeof restored.imageName === 'string') imageTitle = restored.imageName.split(' · 原图尺寸 ')[0].replace(/\.[^.]+$/, '');
    if (restored.report?.fen === restored.fen) {
      const { maxMoves, report, explanation, playback } = restored;
      legacyAnalysis = { maxMoves, report, explanation, playback };
    }
    const hasPieces = board.some(row => row.some(piece => piece !== '.'));
    const knownMode = ['crop', 'manual', 'example', 'recognized'].includes(restored.mode);
    mode = knownMode ? restored.mode : (restored.image ? (hasPieces ? 'recognized' : 'crop') : (hasPieces || savedGameId ? 'manual' : 'start'));
    choosingImage = !restored.image && restored.choosingImage === true;
    if (exampleFens.includes(restored.lastExampleFen)) lastExampleFen = restored.lastExampleFen;
    else if (mode === 'example') {
      const placement = restored.fen.split(' ')[0];
      lastExampleFen = exampleFens.find(fen => fen.split(' ')[0] === placement) ?? null;
    }
    if (restored.image) {
      image = restored.image;
      $('position-image-name').textContent = typeof restored.imageName === 'string' ? restored.imageName : '已恢复的棋盘图片';
      const preview = pageDocument.createElement('img');
      const imageUnavailable = () => {
        if (image !== restored.image) return;
        clearImage();
        if (mode === 'crop') mode = 'start';
        showWorkspace();
        refresh();
        status('原图未能恢复，请重新选择图片。', 'error');
      };
      preview.onload = () => {
        if (image !== restored.image) return;
        const canvas = pageDocument.createElement('canvas');
        canvas.width = preview.naturalWidth;
        canvas.height = preview.naturalHeight;
        if (!canvas.width || !canvas.height || canvas.width * canvas.height > 40000000) {
          imageUnavailable();
          return;
        }
        canvas.getContext('2d').drawImage(preview, 0, 0);
        setCalibration(mode === 'crop');
        grid.load(canvas, restored.corners, restored.selectedCorners);
        refresh();
      };
      preview.onerror = imageUnavailable;
      preview.src = image;
    } else if (mode === 'crop') {
      mode = 'start';
      status('原图未能恢复，请重新选择图片。', 'error');
    }
    if (savedGameId) saveStatus('已保存到对局练习。', 'success');
  }
  pageWindow.addEventListener('pagehide',saveDraft);
  showWorkspace();
  renderBoard();
  refresh();
  function forgetGame(id) {
    if (savedGameId !== id) return;
    mode = 'start';
    choosingImage = false;
    board = createEmptyBoard();
    turn = 'w';
    clearImage();
    fileInput.value = '';
    $('position-turn').value = turn;
    showWorkspace();
    changed('关联对局和导入草稿已删除。');
    pageWindow.clearTimeout(draftTimer);
    draftStore.clear();
    $('position-draft-status').textContent = '';
  }
  return { refresh, forgetGame };
}
