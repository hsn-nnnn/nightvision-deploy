// Camera-only inference. No DOM access and no accumulating frame queue.
import { SETTINGS, LIVE_CANDIDATE, letterbox, decodeYolo, fuse, autoNeedsPrecision, liveAutoRoute } from './detection-core.js?v=detection-8';
import { calculateCorrection, applyCorrection } from './photo.js?v=controls-3';

const vendor = new URL('./vendor/', import.meta.url);
const files = {B:'B_original_finetuned.onnx', C:'C_mixed_finetuned.onnx', U:'best_unet.onnx'};
const cache = new Map();
let ortPromise, gpuPromise, precisionUntil = 0;

async function runtime() {
  if (!ortPromise) ortPromise = import(new URL('ort.all.min.mjs', vendor)).then(ort => {
    ort.env.wasm.wasmPaths = vendor.href;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    ort.env.wasm.proxy = false; // already off the UI thread
    ort.env.logLevel = 'error';
    return ort;
  });
  return ortPromise;
}
async function hasGpu() {
  if (!gpuPromise) gpuPromise = (async () => {
    try { return Boolean(navigator.gpu && await navigator.gpu.requestAdapter()); }
    catch { return false; }
  })();
  return gpuPromise;
}
async function model(key) {
  if (!cache.has(key)) cache.set(key, (async () => {
    const ort = await runtime();
    const response = await fetch(new URL('./model/' + files[key], import.meta.url));
    if (!response.ok) throw new Error('实时检测模型加载失败。');
    const bytes = await response.arrayBuffer();
    let session, provider = 'wasm';
    if (await hasGpu()) {
      try { session = await ort.InferenceSession.create(bytes, {executionProviders:['webgpu']}); provider = 'webgpu'; }
      catch { /* browsers/graphs without support use CPU */ }
    }
    if (!session) session = await ort.InferenceSession.create(bytes, {executionProviders:['wasm']});
    return {ort, bytes, session, provider};
  })().catch(error => { cache.delete(key); throw error; }));
  return cache.get(key);
}
async function run(key, data, dims) {
  const state = await model(key);
  const tensor = new state.ort.Tensor('float32', data, dims);
  let outputs;
  try {
    try { outputs = await state.session.run({[state.session.inputNames[0]]:tensor}); }
    catch(error) {
      if (state.provider !== 'webgpu') throw error;
      await state.session.release().catch(() => {});
      state.session = await state.ort.InferenceSession.create(state.bytes, {executionProviders:['wasm']});
      state.provider = 'wasm';
      outputs = await state.session.run({[state.session.inputNames[0]]:tensor});
    }
    const output = outputs[state.session.outputNames[0]];
    return {data: Float32Array.from(await output.getData()), dims: output.dims.slice(), provider: state.provider};
  } finally {
    tensor.dispose();
    if (outputs) Object.values(outputs).forEach(t => t.dispose());
  }
}
const detectorCanvas = new OffscreenCanvas(640,640);
const detectorCtx = detectorCanvas.getContext('2d',{willReadFrequently:true});
const detectorPixels = new Float32Array(3*640*640);
const enhanceCanvas = new OffscreenCanvas(256,256);
const enhanceCtx = enhanceCanvas.getContext('2d',{willReadFrequently:true});
const enhancePixels = new Float32Array(3*256*256);
const lumaCanvas = new OffscreenCanvas(32,32);
const lumaCtx = lumaCanvas.getContext('2d',{willReadFrequently:true});
function rgb(rgba, dest) {
  const plane = dest.length/3;
  for (let i=0,j=0;i<plane;i++,j+=4) {
    dest[i] = rgba[j]/255; dest[plane+i] = rgba[j+1]/255; dest[2*plane+i] = rgba[j+2]/255;
  }
}
function luma(frame) {
  lumaCtx.drawImage(frame,0,0,32,32);
  const pixels=lumaCtx.getImageData(0,0,32,32).data;
  let sum=0;
  for(let i=0;i<pixels.length;i+=4) sum+=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
  return sum/(32*32*255);
}
async function branch(frame,key) {
  const geometry = letterbox(frame.width,frame.height);
  detectorCtx.fillStyle='#727272';detectorCtx.fillRect(0,0,640,640);
  detectorCtx.imageSmoothingQuality='low';
  detectorCtx.drawImage(frame,geometry.left,geometry.top,geometry.width,geometry.height);
  rgb(detectorCtx.getImageData(0,0,640,640).data,detectorPixels);
  const result=await run(key,detectorPixels,[1,3,640,640]);
  return {boxes:decodeYolo(result.data,result.dims,geometry,LIVE_CANDIDATE),provider:result.provider};
}
async function enhance(frame) {
  enhanceCtx.drawImage(frame,0,0,256,256);
  rgb(enhanceCtx.getImageData(0,0,256,256).data,enhancePixels);
  const out=await run('U',enhancePixels,[1,3,256,256]);
  const correction=calculateCorrection(enhancePixels,out.data);
  const canvas=new OffscreenCanvas(frame.width,frame.height), ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(frame,0,0);
  const image=ctx.getImageData(0,0,canvas.width,canvas.height), original=new Uint8ClampedArray(image.data);
  applyCorrection(image.data,canvas.width,canvas.height,correction,1);
  for(let i=0;i<image.data.length;i++) image.data[i]=(1-SETTINGS.strength)*original[i]+SETTINGS.strength*image.data[i];
  ctx.putImageData(image,0,0);
  return canvas;
}
self.onmessage=async ({data})=>{
  const {id, bitmap, requested}=data;
  try {
    const start=performance.now();
    let selected=requested,reason=null;
    if(requested==='auto') ({model:selected,reason}=liveAutoRoute(luma(bitmap),precisionUntil,start));
    const raw=await branch(bitmap,selected);
    if(requested==='auto' && selected==='B' && autoNeedsPrecision(1,raw.boxes)) precisionUntil=performance.now()+1700;
    let fused;
    if(selected==='C'){
      const enhanced=await enhance(bitmap);
      fused=fuse(raw.boxes,(await branch(enhanced,'C')).boxes);
    }
    self.postMessage({id,result:{model:selected,requested,reason,raw:raw.boxes,fused,provider:raw.provider}});
  }catch(error){ self.postMessage({id,error:error?.message||'后台推理失败'}); }
  finally{bitmap?.close();}
};
