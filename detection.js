import { createEnhancer } from './inference.js';
import { decodePhoto, modelInput, calculateCorrection, applyCorrection } from './photo.js?v=controls-3';
import { CLASS_NAMES, CLASSES, SETTINGS, letterbox, decodeYolo, fuse, visibleBoxes, exportBoxes } from './detection-core.js';

// Inline original sample bytes so loading does not depend on a second HTTP request.
const SAMPLE_WEBP = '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';
const FILES = { B: 'B_original_finetuned.onnx', C: 'C_mixed_finetuned.onnx' };
const sessions = new Map();
const enhancer = createEnhancer();
const makeCanvas = (width, height) => Object.assign(document.createElement('canvas'), {width, height});

async function detector(model) {
  if (!sessions.has(model)) {
    sessions.set(model, (async () => {
      const vendor = new URL('./vendor/', import.meta.url);
      const ort = await import(new URL('ort.all.min.mjs', vendor));
      ort.env.wasm.wasmPaths = vendor.href;
      ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      ort.env.logLevel = 'error';
      const response = await fetch(new URL('./model/' + FILES[model], import.meta.url));
      if (!response.ok) throw new Error('无法加载检测模型，请刷新页面后重试。');
      // WASM supports all operators in the exported YOLO graph; local and offline.
      const session = await ort.InferenceSession.create(await response.arrayBuffer(), {executionProviders: ['wasm']});
      return {ort, session};
    })().catch(error => { sessions.delete(model); throw error; }));
  }
  return sessions.get(model);
}

function tensorInput(image) {
  const geometry = letterbox(image.width, image.height);
  const {size} = SETTINGS;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.fillStyle = '#727272';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(image, geometry.left, geometry.top, geometry.width, geometry.height);
  const rgba = ctx.getImageData(0, 0, size, size).data;
  const plane = size * size, pixels = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) pixels[c * plane + i] = rgba[i * 4 + c] / 255;
  return {pixels, geometry};
}

async function branch(image, model) {
  const {ort, session} = await detector(model);
  const {pixels, geometry} = tensorInput(image);
  const tensor = new ort.Tensor('float32', pixels, [1, 3, SETTINGS.size, SETTINGS.size]);
  let outputs;
  try {
    outputs = await session.run({[session.inputNames[0]]: tensor});
    const output = outputs[session.outputNames[0]];
    return decodeYolo(output.data, output.dims, geometry);
  } finally {
    tensor.dispose();
    if (outputs) Object.values(outputs).forEach(t => t.dispose());
  }
}

function rgbCanvas(image) {
  const width = image.width || image.naturalWidth, height = image.height || image.naturalHeight;
  // Keep native resolution for the evaluation preprocessing; reject enormous pictures rather than silently rescale.
  if (width * height > 24_000_000 || Math.max(width, height) > 8192) throw new Error('图片尺寸过大，请缩小至 2400 万像素以内（最长边不超过 8192）。');
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0);
  return canvas;
}

async function enhancedImage(raw) {
  const input = modelInput(raw), result = await enhancer.run(input);
  const correction = calculateCorrection(input, result.pixels);
  const canvas = makeCanvas(raw.width, raw.height);
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(raw, 0, 0);
  const data = ctx.getImageData(0, 0, raw.width, raw.height);
  const original = new Uint8ClampedArray(data.data);
  // Match the experiment: clip and round full correction to uint8, then blend at 75%.
  applyCorrection(data.data, raw.width, raw.height, correction, 1);
  for (let i = 0; i < data.data.length; i++) data.data[i] = (1 - SETTINGS.strength) * original[i] + SETTINGS.strength * data.data[i];
  ctx.putImageData(data, 0, 0);
  return canvas;
}

const colors = ['#e7c85b', '#65dbd4', '#c7a8ff', '#f6a06a', '#79c5ff', '#f6a6cb', '#9de47c', '#e5d5a0', '#adbbff', '#f08f81', '#68dfbf', '#9bd3ec'];
function draw(canvas, image, boxes) {
  // Limit only presentation dimensions, not inference or exported coordinates.
  const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const sx = canvas.width / image.width, sy = canvas.height / image.height;
  const font = Math.max(12, Math.round(canvas.width / 50));
  ctx.font = '600 ' + font + 'px sans-serif';
  ctx.lineWidth = Math.max(2, font / 7);
  for (const b of [...boxes].reverse()) {
    const x = b.x1 * sx, y = b.y1 * sy, w = (b.x2 - b.x1) * sx, h = (b.y2 - b.y1) * sy;
    ctx.strokeStyle = colors[b.cls];
    ctx.strokeRect(x, y, w, h);
    const label = CLASSES[b.cls] + ' ' + Math.round(b.score * 100) + '%';
    const labelWidth = Math.min(canvas.width, ctx.measureText(label).width + 8), labelHeight = font + 6;
    const lx = Math.max(0, Math.min(x, canvas.width - labelWidth)), ly = Math.max(0, y - labelHeight);
    ctx.fillStyle = colors[b.cls];
    ctx.fillRect(lx, ly, labelWidth, labelHeight);
    ctx.fillStyle = '#10161d';
    ctx.fillText(label, lx + 4, ly + font + 1, labelWidth - 8);
  }
}

export function bindDetection() {
  const get = id => document.getElementById('detect-' + id);
  const ui = Object.fromEntries(['file', 'choose', 'sample', 'mode', 'run', 'status', 'error', 'confidence', 'confidence-value', 'results', 'raw', 'enhanced', 'fused', 'raw-card', 'enhanced-card', 'fused-card', 'raw-count', 'enhanced-count', 'fused-count', 'summary', 'save', 'empty', 'name'].map(id => [id,get(id)]));
  let image = null, result = null, busy = false, revision = 0, fileName = '';
  const views = [...ui.results.querySelectorAll('[data-detect-view]')];
  function selectView(view) {
    ui.results.dataset.view = view;
    for (const button of views) button.setAttribute('aria-pressed', String(button.dataset.detectView === view));
  }
  for (const button of views) button.addEventListener('click', () => selectView(button.dataset.detectView));
  const controls = () => {
    for (const key of ['choose','sample','mode','file']) ui[key].disabled = busy;
    ui.run.disabled = busy || !image;
    ui.save.disabled = busy || !result;
    ui.confidence.disabled = busy || !result;
  };
  const status = s => { ui.status.textContent = s; };
  const error = s => { ui.error.textContent = s; ui.error.hidden = !s; };
  function refresh() {
    if (!result) return;
    const threshold = Number(ui.confidence.value) / 100;
    const raw = visibleBoxes(result.raw, threshold);
    draw(ui.raw, image, raw);
    ui['raw-count'].textContent = raw.length + ' 个目标';
    const dual = result.model === 'C';
    ui['enhanced-card'].hidden = ui['fused-card'].hidden = !dual;
    ui.results.dataset.dual = String(dual);
    if (dual) {
      const enhanced = visibleBoxes(result.enhanced, threshold), fused = visibleBoxes(result.fused, threshold);
      draw(ui.enhanced, result.enhancedImage, enhanced);
      draw(ui.fused, image, fused);
      ui['enhanced-count'].textContent = enhanced.length + ' 个目标';
      ui['fused-count'].textContent = fused.length + ' 个目标';
    }
    const final = dual ? visibleBoxes(result.fused, threshold) : raw;
    const counts = Array.from({length: CLASSES.length}, (_, i) => final.filter(b => b.cls === i).length);
    ui.summary.textContent = final.length ? counts.map((n,i) => n ? CLASSES[i] + ' × ' + n : '').filter(Boolean).join(' · ') : '当前置信度下没有检测到目标';
  }
  function clearResult() {
    result = null;
    ui.results.dataset.dual = 'false';
    selectView('raw');
    ui['enhanced-card'].hidden = ui['fused-card'].hidden = true;
    ui['raw-count'].textContent = '待检测';
    ui.summary.textContent = '';
    if (image) draw(ui.raw, image, []);
  }
  async function load(file) {
    if (busy || !file) return;
    busy = true; controls(); error(''); status('正在读取图片…');
    let bitmap;
    try {
      if (file.size > 50 * 1024 ** 2) throw new Error('照片超过 50 MB。');
      bitmap = await decodePhoto(file);
      image = rgbCanvas(bitmap);
      fileName = file.name;
      ui.name.textContent = fileName;
      revision++;
      ui.empty.hidden = true; ui.results.hidden = false; clearResult();
      status('图片已就绪，请选择模式并开始检测。');
    } catch (e) { error(e.message || '无法读取照片。'); status('读取失败'); }
    finally { bitmap?.close?.(); busy = false; controls(); }
  }
  async function run() {
    if (!image || busy) return;
    busy = true; controls(); error(''); clearResult();
    const id = revision, model = ui.mode.value, started = performance.now();
    try {
      status('正在检测原图…');
      const raw = await branch(image, model);
      let enhanced, fused, enhancedImg;
      if (model === 'C') {
        status('正在增强图像…');
        enhancedImg = await enhancedImage(image);
        status('正在检测增强图并进行双路融合…');
        enhanced = await branch(enhancedImg, model);
        fused = fuse(raw, enhanced);
      }
      if (revision !== id) return;
      result = {model, raw, enhanced, fused, enhancedImage: enhancedImg};
      selectView(model === 'C' ? 'fused' : 'raw');
      refresh();
      status('检测完成 · 本机总耗时 ' + ((performance.now() - started) / 1000).toFixed(2) + ' 秒（含模型加载）');
    } catch (e) { error(e.message || '检测失败，请重试。'); status('检测失败'); }
    finally { busy = false; controls(); }
  }
  ui.choose.addEventListener('click', () => ui.file.click());
  ui.file.addEventListener('change', () => { const file = ui.file.files[0]; ui.file.value = ''; if (file) load(file); });
  ui.sample.addEventListener('click', () => {
    if (busy) return;
    const bytes = Uint8Array.from(atob(SAMPLE_WEBP), char => char.charCodeAt(0));
    load(new File([bytes], '暗光猫咪.webp', {type: 'image/webp'}));
  });
  ui.mode.addEventListener('change', () => { clearResult(); controls(); if (image) status('模式已切换，请重新检测。'); });
  ui.run.addEventListener('click', run);
  ui.confidence.addEventListener('input', () => { ui['confidence-value'].value = ui.confidence.value + '%'; refresh(); });
  ui.save.addEventListener('click', () => {
    if (!result) return;
    const threshold = Number(ui.confidence.value) / 100;
    const filter = boxes => exportBoxes(visibleBoxes(boxes, threshold));
    const output = { model: result.model, image: fileName, width: image.width, height: image.height, threshold, class_names: CLASS_NAMES,
      raw: filter(result.raw), ...(result.model === 'C' ? {enhanced: filter(result.enhanced), fused: filter(result.fused), settings: SETTINGS} : {}) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], {type:'application/json'}));
    const a = document.createElement('a'); a.href = url; a.download = fileName.replace(/\.[^.]+$/, '') + '-检测.json';
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  controls();
}
