import { createEmptyBoard, boardToFen, parseFen, pieceName, pieceSide } from '../vendor/xiangqi.js';
import { mountGridEditor, validateGridCorners } from './vision-grid.js';
import { buildMappedCells } from './vision-cells.js';
import { createImportDraftStore } from './import-draft.js';

const $ = id => document.getElementById(id), NS = 'http://www.w3.org/2000/svg';
function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
function svg(tag, attrs) { const node = document.createElementNS(NS, tag); for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value); return node; }

export function mountImportLab({ api, canUseModel, modelSettings, modelBusy, setModelBusy, setModelStatus, openApiDialog, exampleFen, saveGame, openGame }) {
  const pageDocument = document, pageWindow = pageDocument.defaultView, $ = id => pageDocument.getElementById(id);
  let board = createEmptyBoard(), turn = 'w', brush = 'R', image = null, pending = false;
  let lastRecognition = null, imageTitle = '', savedGameId = null, legacyAnalysis = null;
  const draftStore = createImportDraftStore(() => pageWindow.sessionStorage);
  let draftTimer = null;
  function saveDraft() {
    pageWindow.clearTimeout(draftTimer);
    const saved = draftStore.save({
      ...legacyAnalysis, fen: currentFen(), brush, orientation: $('position-orientation').value,
      confirmed: $('position-confirm').checked, image, imageTitle, savedGameId,
      imageName: $('position-image-name').textContent, corners: gridReady ? grid.corners() : null
    });
    const note = $('position-draft-status');
    if (note) note.textContent = saved === 'full' ? '残局草稿已暂存在本标签页，刷新后可恢复。' : saved ? '棋盘草稿已暂存，图片可能需要重新选择。' : '草稿暂存失败。核对局面后可保存到「对局练习」。';
  }
  const scheduleDraft = () => { pageWindow.clearTimeout(draftTimer); draftTimer = pageWindow.setTimeout(saveDraft, 200); };
  let gridReady=false;
  const grid=mountGridEditor($('position-grid-canvas'),(points,index,count)=>{
    $('position-grid-corner').value=String(index);
    $('position-grid-x').value=(points[index].x*100).toFixed(1);
    $('position-grid-y').value=(points[index].y*100).toFixed(1);
    try{validateGridCorners(points);gridReady=count===4;}catch{gridReady=false;}
    $('position-grid-hint').textContent=gridReady?'四角已定位。检查绿色网格是否与原图交叉点重合，尤其是最下面一行；可直接拖动角点微调。':'按左上、右上、右下、左下点选四个最外侧交叉点（已设置 '+count+'/4）。边框和网格会实时跟随。';
    refresh();
    scheduleDraft();
  },()=>pending||modelBusy());
  $('position-grid-corner').onchange=event=>grid.select(Number(event.target.value));
  const updateGrid=()=>grid.update(Number($('position-grid-x').value)/100,Number($('position-grid-y').value)/100);
  $('position-grid-x').oninput=updateGrid;$('position-grid-y').oninput=updateGrid;
  const currentFen = () => boardToFen(board, turn);
  function status(message, kind = 'idle') {
    $('position-status').textContent = message;
    $('position-status').dataset.state = kind;
    scheduleDraft();
  }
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
  function changed(message = '局面已修改，请重新核对棋盘并确认。') {
    resetConfirmation();
    status(message);
    renderBoard();
    refresh();
  }
  function refresh() {
    const locked = pending || modelBusy();
    for (const id of ['position-grid-corner','position-grid-x','position-grid-y','position-image-file','position-orientation','position-turn','position-image-consent','position-confirm','position-example','position-clear','position-rotate']) $(id).disabled = locked;
    for (const node of $('position-palette').children) node.disabled = locked;
    $('position-recognize').disabled = locked || !image || !gridReady || !$('position-image-consent').checked;
    $('position-save').disabled = locked || !$('position-confirm').checked || Boolean(savedGameId);
    $('position-open-game').hidden = !savedGameId;
    $('position-vision-diagnostic').disabled = locked || !lastRecognition;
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
  $('position-image-file').onchange = async event => {
    const file=event.target.files[0];if(!file)return;
    $('position-image-consent').checked=false;
    pending=true;refresh();status('正在本机读取并压缩图片…','pending');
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
      grid.load(canvas);lastRecognition=null;imageTitle=file.name.replace(/\.[^.]+$/, '');$('position-grid-editor').hidden=false;$('position-grid-panel').open=true;
      image=prepared;$('position-image-preview').src=image;$('position-image-preview').hidden=true;$('position-image-empty').hidden=true;
      $('position-image-name').textContent=`${file.name} · 原图尺寸 ${canvas.width}×${canvas.height}`;$('position-image-consent').checked=false;
      board=createEmptyBoard();changed('图片已载入。请手动选四个最外侧交叉点，检查网格重合；确认原图方向后，点击裁剪并识别。');
    }catch(error){status(error.message,'error');}finally{pending=false;event.target.value='';refresh();}
  };
  $('position-file-button').onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();if(!pending&&!modelBusy())$('position-image-file').click();}};
  $('position-recognize').onclick=async()=>{
    if(pending||modelBusy()||!image||!$('position-image-consent').checked)return;
    if(!canUseModel()){openApiDialog();return;}
    const settings=modelSettings();if(settings.model!=='deepseek-flash'){status('图片识别需要 deepseek-flash，请在「连接与数据设置」中切换模型。','error');openApiDialog();return;}
    if(!gridReady)return;
    pending=true;resetConfirmation();lastRecognition=null;setModelBusy(true);refresh();status('已按四角裁剪，DS 正在读字并独立复核棋子类型（最多 3 次调用）…','pending');setModelStatus('pending','正在识别并复核手动裁剪的棋盘：deepseek-flash');
    const corners=grid.corners(),orientation=$('position-orientation').value,started=Date.now();
    try{
      validateGridCorners(corners);
      const cells=buildMappedCells(grid.source(),corners);
      const result=await api('/api/import/recognize',{cells,recognitionMode:'mapped',orientation,turn,imageConsent:true,modelSettings:settings});
      lastRecognition={app:'qili-vision-diagnostic',version:2,createdAt:new Date().toISOString(),mode:'manual',corners,result};
      board=parseFen(result.fen).board;renderBoard();
      const uncertain=result.reviewCells?.length||0;
      status('识别完成（'+((Date.now()-started)/1000).toFixed(1)+' 秒；'+(orientation==='red-bottom'?'红方在下':'黑方在下')+'）。'+result.validation.message+(uncertain?' 有 '+uncertain+' 个位置识别不确定，请直接在棋盘上校正。':'')+' 核对棋盘后可保存到「对局练习」。',result.validation.ok?'success':'error');
      setModelStatus('success','图片识别已完成：deepseek-flash。');
    }
    catch(error){lastRecognition={app:'qili-vision-diagnostic',version:2,corners,error:error.message};status(`识别失败：${error.message} 可调整四角重试或手动摆棋。`,'error');setModelStatus('error',`图片识别失败：${error.message}`);}
    finally{pending=false;setModelBusy(false);refresh();}
  };
  $('position-vision-diagnostic').onclick=()=>{
    if(!lastRecognition||pending||modelBusy())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(lastRecognition,null,2)],{type:'application/json'})),link=el('a');
    link.href=url;link.download='棋理学伴-识图诊断.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  $('position-example').onclick=()=>{const p=parseFen(exampleFen);board=p.board;turn=p.turn;image=null;imageTitle='';lastRecognition=null;$('position-grid-editor').hidden=true;$('position-image-preview').hidden=true;$('position-image-preview').removeAttribute('src');$('position-image-empty').hidden=false;$('position-image-empty').textContent='当前为示例残局，没有原图。选择棋盘图片后，可在这里手动选四角裁剪。';$('position-image-name').textContent='内置两步将杀示例（非图片识别结果）';$('position-image-consent').checked=false;$('position-turn').value=turn;changed('已载入两步将杀示例。核对后可保存到我的对局。');};
  $('position-clear').onclick=()=>{board=createEmptyBoard();changed('已清空当前摆棋。请从棋子选择区摆放完整残局。');};
  $('position-rotate').onclick=()=>{board=board.slice().reverse().map(row=>row.slice().reverse());changed();};
  $('position-turn').onchange=event=>{turn=event.target.value;changed('行棋方已修改，请重新确认局面。');};
  $('position-orientation').onchange = () => changed('原图方向已修改。请重新识别，或自行旋转并校正棋子。');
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
    if (restored.image) {
      image = restored.image; const preview = document.createElement('img');
      preview.onload = () => {
        if (image !== restored.image) return;
        const canvas = document.createElement('canvas'); canvas.width=preview.naturalWidth; canvas.height=preview.naturalHeight;
        if (!canvas.width || !canvas.height || canvas.width * canvas.height > 40000000) return;
        canvas.getContext('2d').drawImage(preview,0,0);
        let corners = null; try { if(restored.corners) corners=validateGridCorners(restored.corners); } catch {}
        grid.load(canvas,corners); $('position-grid-editor').hidden=false; $('position-grid-panel').open=true;
        $('position-image-empty').hidden=true; $('position-image-preview').hidden=true;
        $('position-image-name').textContent = typeof restored.imageName === 'string' ? restored.imageName : '已恢复的棋盘图片';
        refresh();
      };
      preview.onerror = () => { if(image===restored.image) { image=null; status('棋盘草稿已恢复，但图片未能恢复，请重新选择原图。'); } };
      preview.src=image;
    }
    status('已恢复本标签页的残局草稿。');
    if (savedGameId) saveStatus('已保存到对局练习。', 'success');
  }
  pageWindow.addEventListener('pagehide',saveDraft);
  renderBoard();refresh();
  function forgetGame(id) {
    if (savedGameId !== id) return;
    board = createEmptyBoard();
    turn = 'w';
    image = lastRecognition = null;
    imageTitle = '';
    grid.load(null);
    $('position-grid-canvas').width = 0;
    $('position-grid-editor').hidden = true;
    $('position-image-file').value = '';
    $('position-image-preview').removeAttribute('src');
    $('position-image-empty').hidden = false;
    $('position-image-empty').textContent = '请选择棋盘图片。';
    $('position-image-name').textContent = '尚未选择图片。';
    $('position-image-consent').checked = false;
    $('position-turn').value = turn;
    changed('关联对局和导入草稿已删除。');
    pageWindow.clearTimeout(draftTimer);
    draftStore.clear();
    $('position-draft-status').textContent = '';
  }
  return { refresh, forgetGame };
}
