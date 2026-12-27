import { createEnhancer } from './inference.js';
import { decodePhoto, modelInput, calculateCorrection, applyCorrection } from './photo.js?v=controls-3';
import { CLASS_NAMES, CLASSES, SETTINGS, letterbox, decodeYolo, fuse, visibleBoxes, exportBoxes } from './detection-core.js';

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
  ui.sample.addEventListener('click', async () => {
    if (busy) return;
    busy = true; controls(); error(''); status('正在读取样片…');
    try {
      const response = await fetch(new URL('./assets/detection-sample.webp', import.meta.url));
      if (!response.ok) throw new Error('样片读取失败。');
      const file = new File([await response.blob()], '暗光猫咪.webp', {type:'image/webp'});
      busy = false; await load(file);
    } catch(e) { error(e.message); status('读取失败'); }
    finally { busy = false; controls(); }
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
