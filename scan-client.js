// The OCR endpoint is explicit and public; no credentials or third-party API key in the frontend.
let endpointPromise;
async function endpoint() {
  if (!endpointPromise) endpointPromise = fetch(new URL('./scan-config.json', import.meta.url), {cache:'no-store'})
    .then(async response => {if (!response.ok) throw new Error('无法读取识别服务配置。');const config=await response.json();const url=new URL(config.apiUrl);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw new Error('识别服务地址无效。');return url.href;})
    .catch(error=>{endpointPromise=null;throw error;});
  return endpointPromise;
}
export async function recognizeImage(canvas,{signal,onStatus,source}={}) {
  const url=await endpoint();if(signal?.aborted)throw new DOMException('已取消','AbortError');
  onStatus?.('正在准备识别图片…');
  // Unmodified originals need no re-encoding. Processed pixels stay lossless.
  const blob=source||await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('图片转换失败，请重新选择图片。');
  if(blob.size>10*1024*1024)throw new Error('识别图片超过10MB，请缩小选区。');
  if(signal?.aborted)throw new DOMException('已取消','AbortError');
  onStatus?.('正在上传并识别文字…');
  let response;
  try { response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:blob,signal,credentials:'omit',cache:'no-store'}); }
  catch(error){if(error.name==='AbortError')throw error;throw new Error('无法连接识别服务，请检查网络后重试。');}
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(typeof result?.detail==='string'?result.detail:'识别服务暂不可用，请稍后重试。');
  if(!result||typeof result.text!=='string'||!Array.isArray(result.lines))throw new Error('识别服务返回了无效结果。');
  return result;
}
export function resultText(result,mode) {
  const text=result.text.replace(/\r\n?/g,'\n').trim();
  if(mode!=='digits')return text;
  return text.split('\n').map(line=>line.replace(/[^0-9０-９.,，。:/：+\-()%％\s]/g,'').trim()).filter(Boolean).join('\n');
}
