// One frame in flight. The caller captures the next frame only after completion,
// so a slow model never creates a queue of obsolete images.
export function createLiveDetector() {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') return null;
  let worker;
  try { worker = new Worker(new URL('./detection-live-worker.js?v=detection-8', import.meta.url), {type:'module'}); }
  catch { return null; }
  let serial=0, pending=null, closed=false, reserved=false, fatalError=null;
  function finish(error,result) {
    if (!pending) return;
    const {resolve,reject,timer}=pending; pending=null; clearTimeout(timer);
    error ? reject(error) : resolve(result);
  }
  worker.onmessage=({data})=>{
    if(pending?.id!==data.id)return;
    finish(data.error ? new Error(data.error) : null, data.result);
  };
  worker.onerror=event=>{event.preventDefault();fatalError=new Error(event.message||'后台检测线程不可用。');finish(fatalError);};
  worker.onmessageerror=()=>{fatalError=new Error('后台检测结果读取失败。');finish(fatalError);};
  return {
    async run(frame,mode){
      if (fatalError) throw fatalError;
      if(closed || pending || reserved) throw new Error('后台检测线程不可用。');
      reserved=true;
      try {
        const bitmap=await createImageBitmap(frame);
        if(closed || fatalError){bitmap.close();throw fatalError || new DOMException('已停止检测','AbortError');}
        const id=++serial;
        return await new Promise((resolve,reject)=>{
          pending={id,resolve,reject,timer:setTimeout(()=>finish(new Error('后台检测超时。')),45000)};
          try {worker.postMessage({id,bitmap,requested:mode},[bitmap]);}
          catch(error){bitmap.close();finish(error);}
        });
      } finally {reserved=false;}
    },
    close(){
      if(closed)return;closed=true;worker.terminate();
      finish(new DOMException('已停止检测','AbortError'));
    }
  };
}
