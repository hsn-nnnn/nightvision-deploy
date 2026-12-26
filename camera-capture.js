// Capture the enhanced canvas only. No microphone or server upload.
const RECORD_LIMIT_MS = 180_000;

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function recordingType() {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1.42001f', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4', 'video/webm']
    .find(type => MediaRecorder.isTypeSupported(type)) || '';
}

export function bindCameraCapture(get) {
  const canvas = get('enhanced');
  const snapshot = get('snapshot'), record = get('record'), label = get('record-label');
  const panel = get('export'), status = get('export-status'), save = get('download');
  const supported = typeof canvas.captureStream === 'function' && recordingType() !== null;
  let ready = false;
  let active = null;
  let completed = null;
  let snapping = false;

  function message(text) {
    panel.hidden = false;
    status.textContent = text;
  }

  function controls() {
    snapshot.disabled = !ready || snapping;
    record.disabled = !supported || (!ready && !active) || Boolean(active?.stopping);
    record.dataset.recording = String(Boolean(active && !active.stopping));
    record.setAttribute('aria-pressed', String(Boolean(active && !active.stopping)));
    label.textContent = active?.stopping ? '正在生成录像…' : active ? '结束录像' : '开始录像';
    record.title = supported ? '' : '当前浏览器不支持画布录像，请尝试新版 Edge 或 Chrome。';
    save.hidden = !completed;
  }

  function stop() {
    if (!active || active.stopping) return;
    const job = active;
    job.stopping = true;
    clearTimeout(job.limit);
    clearInterval(job.timer);
    controls();
    try {
      if (job.recorder.state !== 'inactive') job.recorder.stop();
      // An inactive recorder will already have queued its stop event.
      message('正在生成增强录像…');
    } catch (error) {
      finish(job, error);
    }
  }

  function finish(job, error = null) {
    if (active !== job) return;
    clearTimeout(job.limit);
    clearInterval(job.timer);
    job.stream.getTracks().forEach(track => track.stop());
    active = null;
    if (error || !job.chunks.length) {
      message(error ? `录像失败：${error.message || error}` : '录像为空，请录制几秒后重试。');
    } else {
      const type = job.recorder.mimeType || job.chunks[0].type || 'video/webm';
      const blob = new Blob(job.chunks, { type });
      const extension = type.includes('mp4') ? 'mp4' : 'webm';
      completed = { blob, name: `夜视录像-${stamp()}.${extension}` };
      message(`录像已完成 · ${(blob.size / 1024 / 1024).toFixed(2)} MB，点击下载保存。`);
    }
    controls();
  }

  function start() {
    if (!supported || !ready || active) return;
    let stream;
    try {
      const recordingCanvas = document.createElement('canvas');
      // Keep recording dimensions fixed even when adaptive live inference changes tier.
      recordingCanvas.width = canvas.width;
      recordingCanvas.height = canvas.height;
      const context = recordingCanvas.getContext('2d');
      context.drawImage(canvas, 0, 0, recordingCanvas.width, recordingCanvas.height);
      stream = recordingCanvas.captureStream(30);
      const mimeType = recordingType();
      const options = { videoBitsPerSecond: 2_500_000 };
      if (mimeType) options.mimeType = mimeType;
      const recorder = new MediaRecorder(stream, options);
      const job = { recorder, stream, context, chunks: [], stopping: false, started: performance.now() };
      recorder.ondataavailable = event => { if (event.data.size) job.chunks.push(event.data); };
      recorder.onerror = event => finish(job, event.error || new Error('浏览器编码失败。'));
      recorder.onstop = () => finish(job);
      recorder.start(1000);
      completed = null;
      active = job;
      job.limit = setTimeout(stop, RECORD_LIMIT_MS);
      job.timer = setInterval(() => {
        const elapsed = Math.floor((performance.now() - job.started) / 1000);
        message(`正在录制增强画面 · ${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')} / 03:00（无音频）`);
      }, 250);
      message('正在录制增强画面 · 最长 3 分钟（无音频）');
      controls();
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop());
      message(`无法开始录像：${error.message || error}`);
      controls();
    }
  }

  snapshot.addEventListener('click', () => {
    if (!ready || snapping) return;
    snapping = true;
    controls();
    canvas.toBlob(blob => {
      snapping = false;
      if (blob) {
        download(blob, `夜视照片-${stamp()}.png`);
        if (!active) message('增强照片已生成。');
      } else message('无法生成照片，请重试。');
      controls();
    }, 'image/png');
  });
  record.addEventListener('click', () => active ? stop() : start());
  save.addEventListener('click', () => { if (completed) download(completed.blob, completed.name); });

  controls();
  return {
    frame() {
      if (active && !active.stopping) {
        const { context } = active;
        context.drawImage(canvas, 0, 0, context.canvas.width, context.canvas.height);
      }
      if (!ready) {
        ready = true;
        controls();
        if (!supported) message('当前浏览器不支持录像，仍可拍照。');
      }
    },
    stop() {
      ready = false;
      stop();
      controls();
    },
  };
}
