import { createEnhancer, MODEL_SIZE } from './inference.js';
import { canvasContext, readFrame, resizeCanvas, writeFrame } from './media-frames.js';
import { bindCameraCapture } from './camera-capture.js';

const LEVELS = [480, 360, MODEL_SIZE];
const FPS_GOAL = 10;

function dimensions(width, height, tier) {
  if (tier === MODEL_SIZE) return [MODEL_SIZE, MODEL_SIZE];
  const scale = Math.min(tier / Math.min(width, height), tier * 16 / 9 / Math.max(width, height));
  const aligned = side => Math.max(8, Math.round(side * scale / 8) * 8);
  return [aligned(width), aligned(height)];
}

const luma = (rgb, i, plane) => .2126 * rgb[i] + .7152 * rgb[i + plane] + .0722 * rgb[i + 2 * plane];

export function brightnessFilter() {
  let previous = null;
  let previousInput = 0;
  let smoothed = null;
  const current = new Float32Array(16 * 12);

  return {
    reset() { previous = null; smoothed = null; },
    measure(input, output, width, height) {
      const plane = width * height;
      let inputMean = 0;
      let outputMean = 0;
      for (let i = 0; i < current.length; i++) {
        const y = Math.floor((Math.floor(i / 16) + .5) * height / 12);
        const x = Math.floor((i % 16 + .5) * width / 16);
        const pixel = y * width + x;
        current[i] = luma(input, pixel, plane);
        inputMean += current[i];
        outputMean += luma(output, pixel, plane);
      }
      inputMean /= current.length;
      outputMean /= current.length;
      let movement = 0;
      if (previous) {
        // Discount a uniform exposure change. Spatial variation indicates motion.
        for (let i = 0; i < current.length; i++) {
          movement += Math.abs((current[i] - inputMean) - (previous[i] - previousInput));
        }
        movement /= current.length;
      }
      const movementFactor = Math.max(0, Math.min(1, (movement - .025) / .075));
      const weight = .7 - .6 * movementFactor;
      smoothed = smoothed === null ? outputMean : weight * smoothed + (1 - weight) * outputMean;
      if (previous) previous.set(current);
      else previous = current.slice();
      previousInput = inputMean;
      return { gain: Math.max(.72, Math.min(1.34, smoothed / Math.max(outputMean, .001))), movement, weight };
    },
  };
}

function withTimeout(promise, milliseconds, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(message);
      error.name = 'TimeoutError';
      reject(error);
    }, milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function permissionMessage(error) {
  switch (error.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return '摄像头权限被拒绝。请在浏览器地址栏的网站权限中允许摄像头，然后再点「开启摄像头」。';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return '没有找到可用的摄像头，请先连接摄像头或换一台设备。';
    case 'NotReadableError':
    case 'TrackStartError':
      return '摄像头暂时无法使用。请关闭可能占用它的应用后再试。';
    default:
      return error.message || '摄像头无法启动，请重试。';
  }
}

export function bindCamera({ makeEnhancer = createEnhancer } = {}) {
  const get = id => document.getElementById(`camera-${id}`);
  const start = get('start'), stopButton = get('stop'), video = get('feed');
  const empty = get('empty'), result = get('result'), wait = get('wait');
  const rate = get('rate'), error = get('error'), note = get('note');
  const recorder = bindCameraCapture(get);
  let enhancer;
  let stream;
  let generation = 0;
  let cancelFrame;

  function status(message = '') {
    error.textContent = message;
    error.hidden = !message;
  }

  function stop(message = '') {
    generation++;
    recorder.stop();
    cancelFrame?.();
    cancelFrame = undefined;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    video.pause();
    video.srcObject = null;
    empty.hidden = false;
    result.hidden = true;
    note.hidden = true;
    start.disabled = false;
    status(message);
  }

  function nextFrame() {
    return new Promise(resolve => {
      const done = () => { cancelFrame = undefined; resolve(); };
      const id = requestAnimationFrame(done);
      cancelFrame = () => { cancelAnimationFrame(id); done(); };
    });
  }

  async function render(token) {
    const capture = canvasContext();
    const source = canvasContext(undefined, true);
    const corrected = canvasContext();
    const output = canvasContext(get('enhanced'));
    const smoothing = brightnessFilter();
    let level = 0;
    let frameBuffer, image;
    let lastFrame = 0;
    let recent = [];
    let previousTime = -1;
    let lastInput = performance.now();

    while (token === generation) {
      await nextFrame();
      if (token !== generation) break;
      if (video.readyState < 2 || !video.videoWidth || video.currentTime === previousTime) {
        if (performance.now() - lastInput > 12_000) throw new Error('摄像头未传来新画面，请检查摄像头是否被其他应用占用。');
        continue;
      }
      previousTime = video.currentTime;
      lastInput = performance.now();
      const started = performance.now();
      const tier = LEVELS[level];
      const [width, height] = dimensions(video.videoWidth, video.videoHeight, tier);
      if (!frameBuffer || source.canvas.width !== width || source.canvas.height !== height) {
        resizeCanvas(source.canvas, width, height);
        resizeCanvas(corrected.canvas, width, height);
        frameBuffer = new Float32Array(3 * width * height);
        image = corrected.createImageData(width, height);
        smoothing.reset();
        recent = [];
        lastFrame = 0;
      }
      const displayScale = Math.min(1, 864 / Math.max(video.videoWidth, video.videoHeight));
      const displayWidth = Math.max(1, Math.round(displayScale * video.videoWidth));
      const displayHeight = Math.max(1, Math.round(displayScale * video.videoHeight));
      resizeCanvas(capture.canvas, displayWidth, displayHeight);
      capture.drawImage(video, 0, 0, displayWidth, displayHeight);
      resizeCanvas(output.canvas, displayWidth, displayHeight);
      source.drawImage(capture.canvas, 0, 0, width, height);
      readFrame(source, width, height, frameBuffer);
      let prediction;
      try {
        prediction = await withTimeout(enhancer.run(frameBuffer, width, height), 30_000, '模型处理超时');
      } catch (failure) {
        if (token !== generation) break;
        if (failure.name === 'TimeoutError' || level === LEVELS.length - 1) throw failure;
        // Some execution providers cannot handle dynamic sizes. Retry the fixed model size.
        level = LEVELS.length - 1;
        enhancer = makeEnhancer({ live: true });
        note.textContent = '高分辨率增强不可用，正在尝试 256 档。';
        note.hidden = false;
        lastInput = performance.now();
        continue;
      }
      const { pixels, provider } = prediction;
      if (token !== generation) break;
      const { gain, movement, weight } = smoothing.measure(frameBuffer, pixels, width, height);
      writeFrame(corrected, image, pixels, gain * 255);
      output.drawImage(corrected.canvas, 0, 0, displayWidth, displayHeight);
      wait.hidden = true;
      recorder.frame();

      const now = performance.now();
      lastInput = now;
      if (lastFrame) recent.push(now - lastFrame);
      if (recent.length > 8) recent.shift();
      lastFrame = now;
      const fps = recent.length ? (1000 * recent.length / recent.reduce((a, b) => a + b, 0)) : 0;
      rate.value = `${fps ? `${fps.toFixed(1)} 帧/秒` : '正在计算帧率'} · ${tier === MODEL_SIZE ? '256 档' : `${tier}p`}`;
      const slow = recent.length >= 4 && fps < FPS_GOAL;
      result.dispatchEvent(new CustomEvent('camera-frame', { bubbles: true, detail: {
        fps, tier, width, height, milliseconds: now - started, movement, weight, provider,
      } }));
      if (slow && level < LEVELS.length - 1) {
        const next = LEVELS[++level];
        note.textContent = `帧率较低，已切换到 ${next === MODEL_SIZE ? '256 档' : `${next}p`}。`;
        note.hidden = false;
      } else if (slow && level === LEVELS.length - 1) {
        note.textContent = '已使用最低清晰度。当前设备的增强帧率仍低于 10 帧/秒。';
        note.hidden = false;
      } else if (recent.length >= 4) {
        note.hidden = true;
      }
    }
  }

  start.addEventListener('click', async () => {
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      status('当前地址无法调用摄像头。电脑请用 localhost，手机请用已信任证书的 HTTPS 局域网地址。');
      return;
    }
    const token = ++generation;
    status();
    start.disabled = true;
    empty.hidden = true;
    result.hidden = false;
    wait.hidden = false;
    wait.textContent = '等待增强画面';
    rate.value = '等待摄像头授权…';
    resizeCanvas(get('enhanced'), 2, 2);
    try {
      const requested = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { width: { ideal: 854 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
      });
      if (token !== generation) { requested.getTracks().forEach(track => track.stop()); return; }
      stream = requested;
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (token === generation) stop('摄像头已断开。请重新连接后再开启。');
      }, { once: true });
      video.srcObject = stream;
      await withTimeout(video.play(), 12_000, '摄像头没有输出画面，请检查设备或浏览器权限。');
      if (token !== generation) return;
      rate.value = '原画面已连接 · 等待增强';
      enhancer ||= makeEnhancer({ live: true });
      try {
        await render(token);
      } catch (failure) {
        if (token !== generation) return;
        // Keep the live camera visible even if model inference fails.
        enhancer = undefined;
        recorder.stop();
        resizeCanvas(get('enhanced'), 2, 2);
        wait.textContent = '增强暂不可用';
        wait.hidden = false;
        rate.value = '增强暂停';
        status(`增强未完成：${failure.message || failure}。原画面仍可查看，可关闭摄像头后重试。`);
      }
    } catch (error) {
      if (token === generation) stop(permissionMessage(error));
    }
  });

  stopButton.addEventListener('click', () => stop());
  window.addEventListener('pagehide', () => stop());
  return () => stop();
}
