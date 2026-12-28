import { normalizedRect, cropPixels, scanSize, brightenPixels, cleanText, exportStem } from './scan-core.js';
import { buildDocx } from './scan-docx.js';

export function bindScan() {
  const $ = id => document.getElementById('scan-' + id);
  const panel = $('mode'), canvas = $('canvas'), ctx = canvas.getContext('2d');
  let image = null, filename = '', selection = null, dragging = null, imageBox = null;
  let job = 0, busy = false, worker = null, workerLang = '', boot = null, lastScan = null, fileJob = 0;
  const status = message => { $('status').textContent = message; };
  function fail(error) { $('error').textContent = error instanceof Error ? error.message : String(error); $('error').hidden = false; }
  function clearError() { $('error').hidden = true; $('error').textContent = ''; }
  function resultState() {
    const has = Boolean($('text').value.trim());
    for (const id of ['copy','txt','word']) $(id).disabled = !has;
    $('count').textContent = `${$('text').value.length} 字符`;
  }
  function controls(value) {
    busy = value;
    $('text').readOnly = value;
    $('sample').disabled = value;
    for (const id of ['recognize','rotate','clear-region','input','camera','language','treatment','pick','capture']) $(id).disabled = value || (['recognize','rotate','clear-region'].includes(id) && !image);
    $('cancel').hidden = !value;
    $('progress').hidden = !value;
    canvas.style.touchAction = value ? 'auto' : 'none';
    canvas.setAttribute('aria-disabled', String(value));
  }
  async function disposeWorker() {
    const previous = worker; worker = null; workerLang = '';
    if (previous) await previous.terminate().catch(() => {});
  }
  function cancel() {
    job++; fileJob++; boot = null; void disposeWorker(); controls(false); status('已取消，可以重新识别。');
  }
  function draw() {
    const bounds = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(1, Math.floor(bounds.width)), h = Math.max(1, Math.floor(bounds.height));
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h);
    if (!image) return;
    const s = Math.min(w / image.width, h / image.height);
    imageBox = { x:(w-image.width*s)/2, y:(h-image.height*s)/2, width:image.width*s, height:image.height*s };
    const b = imageBox; ctx.drawImage(image,b.x,b.y,b.width,b.height);
    if (selection) {
      const x=b.x+selection.x*b.width,y=b.y+selection.y*b.height,rw=selection.width*b.width,rh=selection.height*b.height;
      ctx.fillStyle='rgba(0,0,0,.42)';ctx.beginPath();ctx.rect(b.x,b.y,b.width,b.height);ctx.rect(x,y,rw,rh);ctx.fill('evenodd');ctx.strokeStyle='#90e4cd';ctx.lineWidth=2;ctx.strokeRect(x,y,rw,rh);
    }
  }
  function point(event) {
    const b=canvas.getBoundingClientRect();
    return { x: Math.max(0,Math.min(imageBox.width,event.clientX-b.left-imageBox.x)), y:Math.max(0,Math.min(imageBox.height,event.clientY-b.top-imageBox.y)) };
  }
  canvas.addEventListener('pointerdown',e=>{
    if (!image || busy || !imageBox) return;
    const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
    if(x<imageBox.x||y<imageBox.y||x>imageBox.x+imageBox.width||y>imageBox.y+imageBox.height)return;
    canvas.setPointerCapture(e.pointerId);dragging=point(e);selection=null;draw();
  });
  canvas.addEventListener('pointermove',e=>{if(!dragging)return;selection=normalizedRect(dragging,point(e),imageBox.width,imageBox.height);draw();});
  function endSelection(){
    if(!dragging)return;dragging=null;
    if(selection&&(selection.width*image.width<12||selection.height*image.height<12))selection=null;
    $('region').textContent=selection?'仅识别框选区域':'识别整张图片';draw();
  }
  canvas.addEventListener('pointerup',endSelection);canvas.addEventListener('pointercancel',endSelection);
  $('clear-region').addEventListener('click',()=>{selection=null;$('region').textContent='识别整张图片';draw();});
  canvas.addEventListener('keydown',e=>{if(e.key==='Escape')$('clear-region').click();});
  $('rotate').addEventListener('click',()=>{
    const next=document.createElement('canvas');next.width=image.height;next.height=image.width;
    const c=next.getContext('2d');c.translate(next.width,0);c.rotate(Math.PI/2);c.drawImage(image,0,0);image=next;selection=null;
    $('region').textContent='识别整张图片';status('已旋转90°，请重新框选或识别。');draw();
  });
  async function loadFile(file) {
    if (!file || busy) return;
    clearError();const id=++fileJob;
    if(!file.type.startsWith('image/')){fail(new Error('请选择 JPG、PNG、WebP 等图片文件。'));return;}
    if(file.size>25*1024*1024){fail(new Error('图片超过25MB，请先缩小文件。'));return;}
    controls(true); $('progress').value=0; status('正在读取图片…');
    let bitmap;
    try {
      bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
      if(id!==fileJob){bitmap.close();return;}
      if(bitmap.width*bitmap.height>24000000)throw new Error('图片超过2400万像素，请先裁剪或缩小后重试。');
      const next=document.createElement('canvas');next.width=bitmap.width;next.height=bitmap.height;next.getContext('2d').drawImage(bitmap,0,0);
      image=next; filename=file.name;selection=null;lastScan=null;
      $('text').value='';resultState();$('empty').hidden=true;$('preview').hidden=false;
      $('filename').textContent=filename;$('region').textContent='识别整张图片';controls(false);requestAnimationFrame(draw);
      status('可直接识别，也可以在图片上拖动框选文字。');
    } catch(error){if(id===fileJob){fail(new Error(error.message?.includes('2400')?error.message:'无法读取图片，请换用 JPG、PNG 或 WebP。'));status('读取失败，请重新选择图片。');}}
    finally{bitmap?.close();if(id===fileJob)controls(false);}
  }
  for(const id of ['input','camera']) $(id).addEventListener('change',e=>{void loadFile(e.target.files?.[0]);e.target.value='';});
  $('pick').addEventListener('click',()=>$('input').click());$('capture').addEventListener('click',()=>$('camera').click());
  panel.addEventListener('dragover',e=>{e.preventDefault();});
  panel.addEventListener('drop',e=>{e.preventDefault();void loadFile(e.dataTransfer.files?.[0]);});
  window.addEventListener('paste',e=>{
    if(location.hash!=='#scan'||busy||['TEXTAREA','INPUT'].includes(document.activeElement?.tagName))return;
    const file=Array.from(e.clipboardData?.items||[]).find(i=>i.type.startsWith('image/'))?.getAsFile();if(file){e.preventDefault();void loadFile(file);}
  });
  // A built-in original text card, generated locally. Its OCR is real, not a canned result.
  $('sample').addEventListener('click',()=>{
    const card=document.createElement('canvas');card.width=1400;card.height=850;const c=card.getContext('2d');
    c.fillStyle='#30332f';c.fillRect(0,0,1400,850);c.fillStyle='#a5aaa1';c.textBaseline='top';
    c.font='bold 72px sans-serif';c.fillText('夜间文字扫描',100,120);c.font='52px sans-serif';
    c.fillText('保留原图，记录每一个细节。',100,280);c.fillText('Night Vision 2026',100,420);c.fillText('扫描编号：1234567890',100,560);
    card.toBlob(blob=>void loadFile(new File([blob],'夜间扫描样片.png',{type:'image/png'})));
  });
  async function acquire(lang, id) {
    if(worker&&workerLang===lang)return worker;
    await disposeWorker();
    const { default: Tesseract }=await import('./vendor/ocr/tesseract.esm.min.js');
    const { createWorker }=Tesseract;
    if(id!==job)throw new Error('cancelled');
    const base=new URL('./vendor/ocr/',import.meta.url);
    let rejectFatal;
    const fatal=new Promise((_,reject)=>{rejectFatal=reject;});
    const task=createWorker(lang,1,{
      workerPath:new URL('worker.min.js',base).href,corePath:base.href,langPath:new URL('lang/',base).href,
      workerBlobURL:false,cacheMethod:'write',gzip:true,
      logger:m=>{if(id!==job)return;if(m.status==='recognizing text'){status('正在识别文字…');$('progress').value=0.35+0.65*m.progress;}else{status('正在加载本地识别组件与语言包…');$('progress').value=Math.max(0.03,0.3*(m.progress||0));}},
      errorHandler:error=>rejectFatal(new Error(String(error)))
    });
    boot=task;
    // A canceled initialization must still terminate if it completes later.
    task.then(w=>{if(id!==job)void w.terminate();},()=>{});
    const instance=await Promise.race([task,fatal]);
    if(id!==job){void instance.terminate();throw new Error('cancelled');}
    worker=instance;workerLang=lang;boot=null;return instance;
  }
  function prepare() {
    const r=cropPixels(selection||{x:0,y:0,width:1,height:1},image.width,image.height),size=scanSize(r.width,r.height);
    const output=document.createElement('canvas');output.width=size.width;output.height=size.height;
    const c=output.getContext('2d',{willReadFrequently:true});c.drawImage(image,r.x,r.y,r.width,r.height,0,0,size.width,size.height);
    if($('treatment').value==='lift'){const pixels=c.getImageData(0,0,size.width,size.height);brightenPixels(pixels.data);c.putImageData(pixels,0,0);}
    return output;
  }
  $('recognize').addEventListener('click',async()=>{
    if(!image||busy)return;
    if($('text').value.trim()&&!confirm('重新识别会替换当前编辑的文字，是否继续？'))return;
    clearError();controls(true);$('progress').value=0;const id=++job,start=performance.now();
    const timeout=setTimeout(()=>{if(id===job){cancel();fail(new Error('识别超时，已停止。请缩小选区或选择英文模式后重试。'));}},150000);
    try{
      const prepared=prepare(),lang=$('language').value==='chi_sim+eng'?'chi_sim+eng':'eng';
      const engine=await acquire(lang,id);if(id!==job)return;
      await engine.setParameters({preserve_interword_spaces:'1',tessedit_pageseg_mode:'3',tessedit_char_whitelist:$('language').value==='digits'?'0123456789.,:/+-()% ':''});
      const {data}=await engine.recognize(prepared);if(id!==job)return;
      lastScan=prepared;$('text').value=cleanText(data.text);resultState();
      const took=((performance.now()-start)/1000).toFixed(1);
      status($('text').value?`识别完成，用时 ${took} 秒。请核对文字后导出。`:'未识别到文字。请框选清晰文字，或切换原图/提亮后重试。');
    }catch(error){if(id===job){await disposeWorker();fail(new Error('识别失败。请确认文件完整，或缩小选区后重试。'));status('识别未完成，原有文字已保留。');}}
    finally{clearTimeout(timeout);if(id===job)controls(false);}
  });
  $('cancel').addEventListener('click',cancel);$('text').addEventListener('input',resultState);
  function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  $('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('text').value);status('文字已复制。');}catch{$('text').focus();$('text').select();status('无法自动复制，已选中文字，请手动复制。');}});
  $('txt').addEventListener('click',()=>download(new Blob(['\ufeff',$('text').value],{type:'text/plain;charset=utf-8'}),exportStem(filename)+'.txt'));
  $('word').addEventListener('click',async()=>{
    clearError();$('word').disabled=true;
    try{
      // Snapshot the edited text before any asynchronous image encoding.
      const text=$('text').value,name=filename,attach=$('attach').checked,scan=lastScan|| (image?prepare():null);
      let picture=null;
      if(attach&&scan){const blob=await new Promise(resolve=>scan.toBlob(resolve,'image/png'));if(!blob)throw new Error('附图转换失败');picture={bytes:new Uint8Array(await blob.arrayBuffer()),width:scan.width,height:scan.height};}
      download(buildDocx({text,title:'夜间文字扫描',source:name,image:picture}),exportStem(name)+'.docx');status('Word文件已生成，请在下载列表查看。');
    }catch(error){fail(error);}finally{resultState();}
  });
  new ResizeObserver(()=>{if(image&&!panel.hidden)draw();}).observe(canvas.parentElement);
  window.addEventListener('pagehide',()=>{job++;void disposeWorker();});
  controls(false);resultState();
  return ()=>{if(busy)cancel();else void disposeWorker();};
}
