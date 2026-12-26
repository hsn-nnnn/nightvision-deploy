import { createEnhancer, MODEL_SIZE } from './inference.js';
import { canvasContext, readFrame, resizeCanvas } from './media-frames.js';
import { applyCorrection, calculateCorrection } from './photo.js';

const MAX_BYTES = 150 * 1024 ** 2;
const MAX_SECONDS = 180;
const FRAME_PIXELS = MODEL_SIZE * MODEL_SIZE;

function clock(seconds) {
  const time = Math.floor(Number.isFinite(seconds) ? seconds : 0);
  return `${String(Math.floor(time / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')}`;
}

function ready(video) {
  if (video.error) return Promise.reject(new Error('浏览器无法播放这个视频文件。请尝试 H.264 MP4 或 WebM。'));
  if (video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('浏览器加载视频超时。请换一段较短的视频。')), 10_000);
    const loaded = () => finish();
    const failed = () => finish(new Error('浏览器无法播放这个视频文件。请尝试 H.264 MP4 或 WebM。'));
    function finish(message) {
      clearTimeout(timeout);
      video.removeEventListener('loadeddata', loaded);
      video.removeEventListener('error', failed);
      if (message) reject(message);
      else resolve();
    }
    video.addEventListener('loadeddata', loaded);
    video.addEventListener('error', failed);
  });
}

function createVideoProcessor(enhancer, width, height, signal, onFrame) {
  const small = canvasContext(undefined, true);
  const output = canvasContext(undefined, true);
  resizeCanvas(small.canvas, MODEL_SIZE, MODEL_SIZE);
  resizeCanvas(output.canvas, width, height);
  const input = new Float32Array(3 * FRAME_PIXELS);
  return async sample => {
    signal.throwIfAborted();
    sample.draw(small, 0, 0, MODEL_SIZE, MODEL_SIZE);
    readFrame(small, MODEL_SIZE, MODEL_SIZE, input);
    const { pixels, provider } = await enhancer.run(input);
    signal.throwIfAborted();
    sample.draw(output, 0, 0, width, height);
    const frame = output.getImageData(0, 0, width, height);
    applyCorrection(frame.data, width, height, calculateCorrection(input, pixels), 1);
    output.putImageData(frame, 0, 0);
    onFrame(provider);
    // Mediabunny snapshots this canvas for encoding before requesting the next sample.
    return output.canvas;
  };
}

async function convert(file, enhancer, signal, update) {
  if (!isSecureContext || !globalThis.VideoEncoder || !globalThis.VideoDecoder) {
    throw new Error('这个浏览器或地址无法编解码视频。请用新版 Edge 或 Chrome，并通过 localhost 或 HTTPS 打开。');
  }
  const media = await import('./vendor/mediabunny.min.mjs');
  const input = new media.Input({ formats: media.ALL_FORMATS, source: new media.BlobSource(file) });
  let cancellation;
  let chosen;
  try {
    signal.throwIfAborted();
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    if (!video || !await video.canDecode()) throw new Error('这段视频的格式无法解码。请选择 H.264 MP4 或 WebM。');
    const duration = await input.computeDuration();
    if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS) {
      throw new Error('请选择一段不超过 3 分钟的视频。');
    }
    const [sourceWidth, sourceHeight] = await Promise.all([video.getDisplayWidth(), video.getDisplayHeight()]);
    const factor = Math.min(1, 1280 / Math.max(sourceWidth, sourceHeight), 720 / Math.min(sourceWidth, sourceHeight));
    const width = Math.max(2, Math.round(sourceWidth * factor / 2) * 2);
    const height = Math.max(2, Math.round(sourceHeight * factor / 2) * 2);
    let frames = 0;
    let provider;
    const process = createVideoProcessor(enhancer, width, height, signal, used => { frames++; provider = used; });
    const formats = [['mp4', 'avc', media.Mp4OutputFormat], ['webm', 'vp8', media.WebMOutputFormat]];
    for (const [extension, codec, Format] of formats) {
      signal.throwIfAborted();
      if (!await media.canEncodeVideo(codec, { width, height })) continue;
      const output = new media.Output({ format: new Format(), target: new media.BufferTarget() });
      const conversion = await media.Conversion.init({ input, output, showWarnings: false,
        video: track => track.id === video.id ? { codec, forceTranscode: true, process,
          processedWidth: width, processedHeight: height, allowTransformationMetadata: false } : { discard: true },
        audio: track => track.id === audio?.id ? {} : { discard: true },
      });
      const videoPresent = conversion.utilizedTracks.some(track => track.id === video.id);
      if (!conversion.isValid || !videoPresent) continue;
      const audioKept = !audio || conversion.utilizedTracks.some(track => track.id === audio.id);
      chosen ??= { conversion, output, extension, audioKept };
      if (audioKept) { chosen = { conversion, output, extension, audioKept }; break; }
    }
    if (!chosen) throw new Error('这个浏览器无法导出视频。请用新版 Edge 或 Chrome 重试。');
    const { conversion, output, extension, audioKept } = chosen;
    cancellation = () => { if (conversion.state === 'executing') conversion.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancellation, { once: true });
    conversion.onProgress = progress => update(Math.min(99, Math.floor(progress * 100)), frames);
    signal.throwIfAborted();
    update(0, 0);
    await conversion.execute();
    signal.throwIfAborted();
    if (!frames || !output.target.buffer) throw new Error('视频里没有可处理的画面。');
    const blob = new Blob([output.target.buffer], { type: `video/${extension}` });
    return { blob, extension, frames, provider, width, height, audioKept };
  } finally {
    if (cancellation) signal.removeEventListener('abort', cancellation);
    input.dispose();
  }
}

export function bindVideo() {
  const get = id => document.getElementById(`video-${id}`);
  const input = get('file'), choose = get('choose'), replace = get('replace'), save = get('save');
  const original = get('original'), enhanced = get('enhanced'), name = get('name');
  const empty = get('empty'), result = get('result'), transport = get('transport');
  const panel = get('progress'), percent = get('percent'), status = get('status'), note = get('note'), error = get('error');
  const play = get('play'), seek = get('seek'), time = get('time');
  const enhancer = createEnhancer();
  let job;
  let sourceUrl;
  let outputUrl;
  let downloadName;
  let tick;
  let playing = false;

  function alert(message = '') { error.textContent = message; error.hidden = !message; }
  function showNote(message = '') { note.textContent = message; note.hidden = !message; }

  function setPlaying(active) {
    playing = active;
    play.querySelector('span').textContent = active ? '暂停' : '播放';
    play.querySelector('use').setAttribute('href', active ? '#pause' : '#play');
  }

  function position() {
    if (!Number.isFinite(original.duration)) return;
    seek.value = original.currentTime;
    const fraction = original.duration ? 100 * original.currentTime / original.duration : 0;
    seek.style.setProperty('--fill', `${fraction}%`);
    time.value = `${clock(original.currentTime)} / ${clock(original.duration)}`;
  }

  function pause() {
    setPlaying(false);
    cancelAnimationFrame(tick);
    original.pause();
    enhanced.pause();
    enhanced.playbackRate = 1;
    position();
  }

  function align(seconds) {
    if (Number.isFinite(enhanced.duration)) enhanced.currentTime = Math.max(0, Math.min(seconds, enhanced.duration));
    enhanced.playbackRate = 1;
  }

  function synchronize() {
    if (!playing) return;
    const offset = original.currentTime - enhanced.currentTime;
    if (Math.abs(offset) > .12) align(original.currentTime);
    else enhanced.playbackRate = Math.max(.92, Math.min(1.08, 1 + offset * .65));
    position();
    tick = requestAnimationFrame(synchronize);
  }

  function clear() {
    pause();
    for (const video of [original, enhanced]) { video.removeAttribute('src'); video.load(); }
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    sourceUrl = outputUrl = downloadName = undefined;
    save.disabled = true;
    transport.hidden = true;
  }

  async function start(file) {
    if (job) return;
    alert();
    showNote();
    if (file.size > MAX_BYTES) { alert('请选择小于 150 MB 的视频。'); return; }
    if (file.type && !file.type.startsWith('video/') && !/\.(mp4|m4v|mov|webm|mkv)$/i.test(file.name)) {
      alert('请选择视频文件，例如 MP4 或 WebM。');
      return;
    }
    clear();
    job = new AbortController();
    const { signal } = job;
    const started = performance.now();
    name.textContent = file.name;
    name.title = file.name;
    empty.hidden = true;
    result.hidden = false;
    panel.hidden = false;
    percent.removeAttribute('value');
    status.textContent = '正在读取视频…';
    replace.disabled = true;
    sourceUrl = URL.createObjectURL(file);
    original.src = sourceUrl;
    enhancer.preload().catch(() => {});
    try {
      const completed = await convert(file, enhancer, signal, (progress, frames) => {
        percent.value = progress;
        status.textContent = `正在逐帧增强… ${progress}%${frames ? ` · 已处理 ${frames} 帧` : ''}`;
      });
      outputUrl = URL.createObjectURL(completed.blob);
      enhanced.src = outputUrl;
      await Promise.all([ready(original), ready(enhanced)]);
      signal.throwIfAborted();
      downloadName = `${file.name.replace(/\.[^.]+$/, '') || '视频'}-增强.${completed.extension}`;
      seek.max = original.duration;
      position();
      save.disabled = false;
      transport.hidden = false;
      panel.hidden = true;
      showNote(completed.audioKept ? `已增强 ${completed.frames} 帧。` : '视频已增强，但当前浏览器无法导出这段视频的音轨。');
      result.dispatchEvent(new CustomEvent('video-completed', { bubbles: true, detail: {
        frames: completed.frames, provider: completed.provider, width: completed.width, height: completed.height,
        extension: completed.extension, audioKept: completed.audioKept, milliseconds: performance.now() - started,
      } }));
    } catch (failure) {
      clear();
      empty.hidden = false;
      result.hidden = true;
      if (signal.aborted) showNote('已取消处理，可以重新选择视频。');
      else alert(failure.message || '视频增强失败，请换一段较短的视频重试。');
    } finally {
      job = undefined;
      replace.disabled = false;
    }
  }

  choose.addEventListener('click', () => input.click());
  replace.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const [file] = input.files;
    input.value = '';
    if (file) start(file);
  });
  get('cancel').addEventListener('click', () => job?.abort());
  play.addEventListener('click', async () => {
    if (playing) { pause(); return; }
    if (!outputUrl) return;
    if (original.ended) original.currentTime = 0;
    align(original.currentTime);
    try {
      setPlaying(true);
      await Promise.all([original.play(), enhanced.play()]);
      if (playing) synchronize();
      else { original.pause(); enhanced.pause(); }
    } catch { pause(); alert('视频未能开始播放，请再点一次播放。'); }
  });
  seek.addEventListener('input', () => {
    original.currentTime = Number(seek.value);
    align(original.currentTime);
    position();
  });
  original.addEventListener('ended', pause);
  original.addEventListener('timeupdate', position);
  save.addEventListener('click', () => {
    if (!outputUrl) return;
    const link = document.createElement('a');
    link.href = outputUrl;
    link.download = downloadName;
    document.body.append(link);
    link.click();
    link.remove();
  });
  window.addEventListener('pagehide', event => {
    if (event.persisted) { pause(); return; }
    job?.abort();
    clear();
  });
  return pause;
}
