import { createLiveDetector } from './detection-live-client.js?v=detection-8';
import { CLASSES, CLASS_NAMES, visibleBoxes, exportBoxes, nextSampleTime } from './detection-core.js?v=detection-8';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const formatTime = value => {
  const seconds = Math.max(0, Math.floor(value || 0));
  return [Math.floor(seconds / 60), seconds % 60].map(v => String(v).padStart(2, '0')).join(':');
};

function awaitMedia(video, event, timeout = 12000, start = () => {}) {
  return new Promise((resolve, reject) => {
    let timer;
    const finish = error => {
      clearTimeout(timer);
      video.removeEventListener(event, done);
      video.removeEventListener('error', failed);
      error ? reject(error) : resolve();
    };
    const done = () => finish();
    const failed = () => finish(new Error('无法解码视频，请尝试 MP4 或 WebM。'));
    video.addEventListener(event, done);
    video.addEventListener('error', failed);
    timer = setTimeout(() => finish(new Error('读取视频帧超时，请重试。')), timeout);
    try { start(); } catch (e) { finish(e); }
  });
}

function frameOf(video, edge = 1280) {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) throw new Error('视频画面尚未就绪。');
  const scale = Math.min(1, edge / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function seekFrame(video, time) {
  if (Math.abs(video.currentTime - time) > .002) {
    await awaitMedia(video, 'seeked', 12000, () => { video.currentTime = time; });
  } else if (video.seeking) {
    await awaitMedia(video, 'seeked');
  }
  if (video.readyState < 2) await awaitMedia(video, 'loadeddata');
  return frameOf(video);
}

export function bindDetectionMedia({detectImage, draw, modeLabel}) {
  const get = id => document.getElementById('dm-' + id);
  const ui = Object.fromEntries(['file','choose','start','pause','mode','fps','confidence','confidence-value',
    'seek','time','status','error','name','raw','canvas','overlay','output','count','summary','export','camera-start','video-options',
    'empty','result','preview','source-label','view-raw','view-detect'].map(id => [id,get(id)]));
  let source = 'photo', url = null, stream = null, fileName = '', running = false, loading = false, generation = 0;
  let sampleIndex = 0, records = [], latest = null, fps = 2, cameraStart = 0;
  let live = null, videoMode = 'auto', cameraMode = 'B', overlayTimer = null;
  const threshold = () => Number(ui.confidence.value) / 100;
  const status = text => { ui.status.textContent = text; };
  const error = message => { ui.error.hidden = !message; ui.error.textContent = message || ''; };
  const active = id => id === generation;
  const ready = () => source === 'video' && !!url && Number.isFinite(ui.raw.duration) && ui.raw.readyState >= 2;
  function controls() {
    ui.choose.hidden = source !== 'video';
    ui['camera-start'].hidden = source !== 'camera';
    ui['video-options'].hidden = source !== 'video';
    ui.seek.parentElement.hidden = source !== 'video';
    ui.start.hidden = source !== 'video';
    ui.pause.hidden = !running && !stream && !loading;
    ui.pause.textContent = source === 'camera' ? '关闭摄像头' : '暂停';
    ui.choose.disabled = loading || running;
    ui['camera-start'].disabled = loading || !!stream;
    ui.start.disabled = !ready() || running || loading;
    ui.start.textContent = sampleIndex && nextSampleTime(sampleIndex, fps, ui.raw.duration) !== null ? '继续检测' : '开始检测';
    ui.mode.disabled = loading || (running && source !== 'camera');
    ui.fps.disabled = running || loading;
    ui.seek.disabled = !ready() || running || loading;
    ui.export.disabled = !records.length && !latest;
    ui.confidence.disabled = !latest;
    ui.empty.hidden = !!url || !!stream;
    ui.result.hidden = !url && !stream;
  }
  function setView(view) {
    ui.result.dataset.view = view;
    ui['view-raw'].setAttribute('aria-pressed', String(view === 'raw'));
    ui['view-detect'].setAttribute('aria-pressed', String(view === 'detect'));
  }
  function clearOverlay() {
    clearTimeout(overlayTimer); overlayTimer=null;
    const context=ui.overlay.getContext('2d');
    context.clearRect(0,0,ui.overlay.width,ui.overlay.height);
  }
  function resetOutput() {
    clearOverlay();
    latest = null; records = []; sampleIndex = 0;
    ui.count.textContent = '待检测'; ui.summary.textContent = '';
    ui.canvas.width = 1; ui.canvas.height = 1;
    setView('raw');
  }
  function timeText(time = 0) {
    ui.time.textContent = formatTime(time) + ' / ' + formatTime(ui.raw.duration);
    ui.seek.value = String(Math.min(Number(ui.seek.max) || 0, time));
  }
  function render() {
    if (!latest) return;
    const {frame, result} = latest;
    const boxes = visibleBoxes(result.model === 'C' ? result.fused : result.raw, threshold());
    draw(ui.canvas, frame, boxes);
    if (source === 'camera' && stream) {
      clearOverlay();
      const remaining=1500-(performance.now()-(cameraStart+latest.time*1000));
      if (remaining > 0) {
        draw(ui.overlay, frame, boxes, true);
        overlayTimer=setTimeout(clearOverlay,remaining);
      }
    }
    ui.count.textContent = boxes.length + ' 个目标';
    const counts = Array(CLASSES.length).fill(0);
    for (const box of boxes) counts[box.cls]++;
    ui.summary.textContent = (counts.map((n,i) => n ? CLASSES[i] + ' × ' + n : '').filter(Boolean).join(' · ') || '当前置信度下未检测到目标') + ' · ' + modeLabel(result);
  }
  function stop(closeCamera = false) {
    const interruptedLoad = loading && source === 'video' && !ready();
    generation++;
    live?.close(); live = null; clearOverlay();
    running = false; loading = false;
    if (interruptedLoad) releaseVideo();
    if (stream || closeCamera && source === 'camera') {
      stream?.getTracks().forEach(track => track.stop());
      stream = null; ui.raw.pause(); ui.raw.srcObject = null;
      status('摄像头已关闭。');
    } else if (source === 'video' && url) {
      ui.raw.pause(); status('已暂停，继续检测可从当前进度开始。');
    }
    controls();
  }
  function releaseVideo() {
    ui.raw.pause();
    ui.raw.removeAttribute('src'); ui.raw.srcObject = null; ui.raw.load();
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  function setSource(next) {
    if (source === next) return;
    if (source === 'camera') cameraMode=ui.mode.value;
    if (source === 'video') videoMode=ui.mode.value;
    stop(true); releaseVideo(); resetOutput(); source = next; fileName = '';
    ui.mode.value = next === 'camera' ? cameraMode : videoMode;
    ui.confidence.min = next === 'camera' ? '5' : '0';
    if (Number(ui.confidence.value) < Number(ui.confidence.min)) ui.confidence.value = ui.confidence.min;
    ui['confidence-value'].value = ui.confidence.value+'%';
    error(''); ui.name.textContent = '';
    ui.overlay.hidden=next!=='camera';
    ui['source-label'].textContent = next === 'camera' ? '实时画面（最近检测框）' : '原视频采样帧';
    status(next === 'camera' ? '实时默认快速检测，后台处理最新画面。' : '选择视频后按采样频率逐帧检测，可暂停或导出结果。');
    controls();
  }
  async function loadVideo(file) {
    if (!file || source !== 'video') return;
    stop(); releaseVideo(); resetOutput(); error('');
    const id = ++generation; loading = true;
    try {
      if (file.size > 300 * 1024 ** 2) throw new Error('请选择 300 MB 以内的视频。');
      url = URL.createObjectURL(file); fileName = file.name; ui.name.textContent = fileName;
      controls(); status('正在读取视频…');
      await awaitMedia(ui.raw, 'loadeddata', 15000, () => { ui.raw.src = url; ui.raw.load(); });
      if (!active(id)) return;
      if (!Number.isFinite(ui.raw.duration) || ui.raw.duration <= 0) throw new Error('无法读取有效视频时长。');
      if (ui.raw.duration > 600) throw new Error('请先截取 10 分钟以内的视频。');
      ui.seek.max = String(Math.max(0, ui.raw.duration - .001));
      timeText(0); status('视频已就绪，点击开始检测。');
    } catch (e) {
      if (active(id)) { releaseVideo(); error(e.message); status('视频读取失败。'); }
    } finally {
      if (active(id)) { loading = false; controls(); }
    }
  }
  async function infer(frame, time, id) {
    const mode = ui.mode.value;
    let result;
    if (source === 'camera' && live) {
      try { result = await live.run(frame, mode); }
      catch(e) {
        if (!active(id)) return false;
        live.close(); live=null; status('后台推理不可用，切换兼容模式…');
      }
    }
    if (!result) result = await detectImage(frame, mode, message => {
      if (active(id) && (source !== 'camera' || !latest)) status(message);
    }, () => active(id));
    if (!active(id)) return false;
    const first = !latest;
    latest = {frame, result, time};
    // Retain candidate boxes so exported results use the current confidence setting.
    const record = {time: Number(time.toFixed(3)), width: frame.width, height: frame.height,
      model: result.model, requested_mode: result.requested, auto_reason: result.reason,
      boxes: result.model === 'C' ? result.fused : result.raw};
    if (source === 'video') records.push(record); else records = [record];
    render(); if (first && source !== 'camera') setView('detect'); controls();
    return true;
  }
  async function runVideo() {
    if (!ready() || running || loading) return;
    if (nextSampleTime(sampleIndex, fps, ui.raw.duration) === null) { resetOutput(); timeText(0); }
    const id = ++generation; running = true; error(''); controls();
    try {
      let time;
      while (active(id) && (time = nextSampleTime(sampleIndex, fps, ui.raw.duration)) !== null) {
        timeText(time);
        const frame = await seekFrame(ui.raw, time);
        if (!active(id) || !await infer(frame, time, id)) return;
        sampleIndex++;
        status('已检测 ' + records.length + ' 帧 · ' + formatTime(time) + ' / ' + formatTime(ui.raw.duration) + ' · ' + modeLabel(latest.result));
        // Yield between frames to allow pause, navigation, and rendering.
        await sleep(30);
      }
      if (active(id)) { timeText(ui.raw.duration); status('视频检测完成 · 共 ' + records.length + ' 个采样帧。'); }
    } catch (e) { if (active(id)) { error(e.message || '视频检测失败'); status('检测已停止。'); } }
    finally { if (active(id)) { running = false; controls(); } }
  }
  async function startCamera() {
    if (source !== 'camera' || stream || loading) return;
    if (!navigator.mediaDevices?.getUserMedia) { error('当前浏览器不支持摄像头，请使用 HTTPS 或 localhost。'); return; }
    const id = ++generation; loading = true; error(''); resetOutput(); controls();
    status('等待摄像头权限…');
    try {
      const incoming = await navigator.mediaDevices.getUserMedia({video:{width:{ideal:960},height:{ideal:540},frameRate:{ideal:30,max:30},facingMode:{ideal:'environment'}},audio:false});
      if (!active(id)) { incoming.getTracks().forEach(track => track.stop()); return; }
      stream = incoming; controls();
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => { if (active(id)) stop(true); });
      await awaitMedia(ui.raw, 'loadeddata', 12000, () => { ui.raw.srcObject = stream; ui.raw.play().catch(() => {}); });
      if (!active(id)) return;
      cameraStart = performance.now(); loading = false; running = true; live = createLiveDetector(); controls();
      status(live ? '预览已开启 · 正在加载后台检测模型…' : '预览已开启 · 兼容检测模式…');
      let smoothFps=0;
      while (active(id) && stream) {
        if (ui.raw.readyState < 2) { await sleep(100); continue; }
        const time = (performance.now() - cameraStart) / 1000;
        const started = performance.now();
        if (!await infer(frameOf(ui.raw,640), time, id)) return;
        const elapsed = (performance.now() - started) / 1000;
        const rate=1/Math.max(.016,elapsed+.016);
        smoothFps=smoothFps ? smoothFps*.7+rate*.3 : rate;
        const engine=live ? (latest.result.provider==='webgpu'?'后台 GPU':'后台 CPU') : '兼容模式';
        status(modeLabel(latest.result)+' · '+engine+' · 检测 '+smoothFps.toFixed(1)+' 帧/秒 · 延迟 '+Math.round(elapsed*1000)+' ms');
        await sleep(16);
      }
    } catch (e) {
      if (active(id)) {
        const message = e.name === 'NotAllowedError' ? '未获得摄像头权限，请在浏览器设置中允许后重试。' :
          e.name === 'NotFoundError' ? '未找到可用摄像头。' : (e.message || '摄像头启动失败。');
        stop(true); error(message); status('摄像头检测已停止。');
      }
    } finally { if (active(id)) { loading = false; running = false; controls(); } }
  }
  // Seeking can temporarily lower readyState. Restore enabled controls when the
  // decoder has a frame again, including after mode changes and paused seeks.
  for (const event of ['loadeddata','canplay','seeked']) {
    ui.raw.addEventListener(event, () => { if (!running && !loading) controls(); });
  }
  ui.choose.addEventListener('click', () => ui.file.click());
  ui.file.addEventListener('change', () => { const file = ui.file.files[0]; ui.file.value = ''; if (file) loadVideo(file); });
  ui.start.addEventListener('click', runVideo);
  ui.pause.addEventListener('click', () => stop(source === 'camera'));
  ui['camera-start'].addEventListener('click', startCamera);
  ui.mode.addEventListener('change', () => {
    if (source === 'video') { videoMode=ui.mode.value; resetOutput(); if (ready() && Math.abs(ui.raw.currentTime) > .002) ui.raw.currentTime = 0; timeText(0); }
    if (source === 'camera') cameraMode=ui.mode.value;
    status('检测模式已切换。'); controls();
  });
  ui.fps.addEventListener('change', () => { fps = Number(ui.fps.value); resetOutput(); if (ready() && Math.abs(ui.raw.currentTime) > .002) ui.raw.currentTime = 0; timeText(0); controls(); });
  ui.seek.addEventListener('input', () => { ui.time.textContent = formatTime(Number(ui.seek.value)) + ' / ' + formatTime(ui.raw.duration); });
  ui.seek.addEventListener('change', async () => {
    if (!ready() || running || loading) return;
    const id = ++generation; loading = true;
    const selected = Math.min(Math.floor(Number(ui.seek.value) * fps), Math.ceil(ui.raw.duration * fps) - 1);
    resetOutput(); sampleIndex = Math.max(0, selected); controls();
    try {
      const time = nextSampleTime(sampleIndex, fps, ui.raw.duration);
      if (time !== null) { await seekFrame(ui.raw, time); if (active(id)) timeText(time); }
    } catch(e) { if(active(id)) error(e.message); }
    finally { if (active(id)) { loading = false; controls(); } }
  });
  ui.confidence.addEventListener('input', () => { ui['confidence-value'].value = ui.confidence.value + '%'; render(); });
  ui.export.addEventListener('click', () => {
    if (!records.length) return;
    const data = {source, filename:fileName || 'camera', sampling_fps:source === 'video' ? fps : null, threshold:threshold(), class_names:CLASS_NAMES,
      frames:records.map(({boxes,...rest}) => ({...rest, detections:exportBoxes(visibleBoxes(boxes, threshold()))}))};
    const href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)], {type:'application/json'}));
    const a = document.createElement('a'); a.href = href; a.download = (fileName || '实时取景').replace(/\.[^.]+$/, '')+'-检测.json';
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(href), 30000);
  });
  ui['view-raw'].addEventListener('click', () => setView('raw'));
  ui['view-detect'].addEventListener('click', () => setView('detect'));
  document.addEventListener('visibilitychange', () => { if (document.hidden && (running || loading || stream)) stop(true); });
  window.addEventListener('pagehide', () => { stop(true); releaseVideo(); });
  controls();
  return {setSource, stop};
}

