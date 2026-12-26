import { createEnhancer } from './inference.js';
import { calculateCorrection, decodePhoto, MAX_EXPORT_EDGE, modelInput, photoCanvas, png, PREVIEW_EDGE } from './photo.js';

const get = id => document.getElementById(id);
const ui = Object.fromEntries([
  'file', 'choose', 'replace', 'sample', 'filename', 'stage-frame', 'empty', 'compare', 'original', 'enhanced',
  'split', 'loading', 'status', 'error', 'strength', 'strength-value', 'save', 'history', 'history-empty',
  'scene', 'scene-help', 'region-select', 'region-clear', 'region-overlay', 'region-box', 'region-help',
  'region-controls', 'region-strength', 'region-value', 'region-only',
].map(id => [id, get(id)]));

const enhancer = createEnhancer();
const records = [];
let current = null;
let working = false;
let saving = false;
let dragDepth = 0;
let ready = false;
let selecting = false;
let draft = null;
let pointer = null;
let previewFrame = 0;
const SCENE_HELP = {
  standard: '原始模型增强结果。',
  portrait: '柔和高光和色彩，适合人像照片。',
  landscape: '适度加强对比度和饱和度，突出景物层次。',
  text: '灰度化并提升对比度，便于阅读文字。',
};

function note(text) { ui.status.textContent = text; }

function showError(text = '') {
  ui.error.textContent = text;
  ui.error.hidden = !text;
}

function updateControls() {
  ui.choose.disabled = working;
  ui.replace.disabled = working || saving;
  ui.sample.disabled = working;
  const disabled = !current || !ready || working || saving;
  ui.strength.disabled = disabled;
  ui.scene.disabled = disabled;
  ui['region-select'].disabled = disabled;
  ui['region-clear'].disabled = disabled || !current?.region || selecting;
  ui['region-controls'].hidden = !current?.region;
  ui['region-strength'].disabled = disabled || !current?.region || selecting;
  ui['region-only'].disabled = disabled || !current?.region || selecting;
  ui.save.disabled = disabled || selecting;
  ui.loading.hidden = !working;
  ui['stage-frame'].setAttribute('aria-busy', String(working));
}

function updateSplit() {
  const split = selecting ? 0 : Number(ui.split.value);
  ui.compare.style.setProperty('--split', `${split}%`);
  ui.compare.dataset.edge = split < 12 ? 'left' : split > 88 ? 'right' : '';
  ui.split.disabled = selecting;
  ui.split.setAttribute('aria-valuetext', `${split}% 原图，${100 - split}% 增强后`);
}

function optionsFor(entry) {
  return { scene: entry.scene, region: entry.region, localStrength: entry.localStrength / 100 };
}

function renderPreview() {
  if (!current || !ready) return;
  const canvas = photoCanvas(ui.original, PREVIEW_EDGE, current.correction, current.strength / 100, optionsFor(current));
  ui.enhanced.width = canvas.width;
  ui.enhanced.height = canvas.height;
  ui.enhanced.getContext('2d').drawImage(canvas, 0, 0);
}

function schedulePreview() {
  if (previewFrame) return;
  previewFrame = requestAnimationFrame(() => { previewFrame = 0; renderPreview(); });
}

function updateStrength() {
  const value = Number(ui.strength.value);
  if (current) current.strength = value;
  ui['strength-value'].value = `${value}%`;
  ui.strength.style.setProperty('--fill', `${value}%`);
  schedulePreview();
}

function updateRegionStrength() {
  if (!current) return;
  current.localStrength = Number(ui['region-strength'].value);
  ui['region-value'].value = `${current.localStrength}%`;
  ui['region-strength'].style.setProperty('--fill', `${current.localStrength}%`);
  schedulePreview();
}

// object-fit: contain may introduce letterboxing. Map only the actual image.
function imageBounds() {
  const rect = ui.original.getBoundingClientRect();
  const w = ui.original.naturalWidth, h = ui.original.naturalHeight;
  if (!w || !h || !rect.width || !rect.height) return null;
  const scale = Math.min(rect.width / w, rect.height / h);
  const width = w * scale, height = h * scale;
  return { left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2, width, height };
}

const clamp01 = value => Math.max(0, Math.min(1, value));
function pointAt(event, inside = false) {
  const bounds = imageBounds();
  if (!bounds) return null;
  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;
  if (inside && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: clamp01(x), y: clamp01(y) };
}

function drawRegion() {
  const box = selecting ? draft : current?.region;
  ui['region-overlay'].hidden = !selecting && !box;
  ui['region-overlay'].classList.toggle('selecting', selecting);
  ui['region-overlay'].tabIndex = selecting ? 0 : -1;
  ui['region-box'].hidden = !box;
  const bounds = imageBounds();
  if (!box || !bounds) return;
  const overlay = ui['region-overlay'].getBoundingClientRect();
  Object.assign(ui['region-box'].style, {
    left: `${bounds.left - overlay.left + box.x * bounds.width}px`,
    top: `${bounds.top - overlay.top + box.y * bounds.height}px`,
    width: `${box.w * bounds.width}px`,
    height: `${box.h * bounds.height}px`,
  });
}

function setSelecting(active) {
  selecting = active;
  draft = active ? current?.region ? { ...current.region } : null : null;
  pointer = null;
  ui.compare.dataset.selecting = String(active);
  ui['region-select'].setAttribute('aria-pressed', String(active));
  ui['region-select'].textContent = active ? '取消框选' : '框选区域';
  ui['region-help'].textContent = active
    ? '在照片上拖出矩形；键盘方向键调整，Enter 确认，Esc 取消。'
    : '框选后独立调整选区；区域外使用全局强度。';
  updateSplit();
  updateControls();
  drawRegion();
  if (active) ui['region-overlay'].focus({ preventScroll: true });
}

function acceptRegion() {
  if (!draft || draft.w < .02 || draft.h < .02 || !current) return false;
  current.region = { ...draft };
  setSelecting(false);
  schedulePreview();
  note('已选择局部增强区域');
  ui['region-strength'].focus({ preventScroll: true });
  return true;
}

async function select(entry) {
  if (current) current.button.removeAttribute('aria-current');
  current = entry;
  ready = false;
  setSelecting(false);
  entry.button.setAttribute('aria-current', 'true');
  ui.filename.textContent = entry.file.name;
  ui.filename.title = entry.file.name;
  ui.original.src = entry.original;
  ui.enhanced.width = 1;
  ui.enhanced.height = 1;
  ui.compare.hidden = false;
  ui.empty.hidden = true;
  ui.replace.hidden = false;
  ui['stage-frame'].dataset.stage = 'photo';
  ui.strength.value = entry.strength;
  ui.scene.value = entry.scene;
  ui['scene-help'].textContent = SCENE_HELP[entry.scene];
  ui['region-strength'].value = entry.localStrength;
  ui.split.value = 46;
  updateStrength();
  updateRegionStrength();
  updateSplit();
  updateControls();
  await ui.original.decode();
  if (current !== entry) return;
  ready = true;
  renderPreview();
  drawRegion();
  updateControls();
}

function addHistory(entry) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'history-item';
  button.title = `回看 ${entry.file.name}`;
  const image = document.createElement('img');
  image.alt = '';
  image.src = entry.thumbnail;
  const label = document.createElement('span');
  label.textContent = entry.file.name;
  button.append(image, label);
  button.addEventListener('click', () => {
    if (working) return;
    showError();
    select(entry).then(() => note(`已打开 ${entry.file.name}`)).catch(error => showError(error.message || '无法打开历史照片。'));
  });
  item.append(button);
  ui.history.prepend(item);
  ui.history.hidden = false;
  ui['history-empty'].hidden = true;
  entry.button = button;
  records.push(entry);
}

async function enhance(loadPhoto) {
  if (working) return;
  working = true;
  if (selecting) setSelecting(false);
  showError();
  updateControls();
  note('正在增强照片');
  const started = performance.now();
  let bitmap;
  try {
    const file = await loadPhoto();
    if (file.size > 50 * 1024 ** 2) throw new Error('这张照片超过 50 MB。请选一张较小的照片。');
    if (file.type && !file.type.startsWith('image/') && !/\.(png|jpe?g|webp|avif|gif|bmp|heic|heif)$/i.test(file.name)) {
      throw new Error('请选择照片文件，例如 JPG、PNG 或 WebP。');
    }
    bitmap = await decodePhoto(file);
    const input = modelInput(bitmap);
    const { pixels, provider } = await enhancer.run(input);
    const correction = calculateCorrection(input, pixels);
    const [original, thumbnail] = await Promise.all([
      png(photoCanvas(bitmap, PREVIEW_EDGE)),
      png(photoCanvas(bitmap, 192, correction)),
    ]);
    const entry = { file, correction, strength: 100, scene: 'standard', region: null, localStrength: 100,
      original: URL.createObjectURL(original), thumbnail: URL.createObjectURL(thumbnail) };
    addHistory(entry);
    await select(entry);
    note(`已增强 ${file.name}，可以对比或保存。`);
    // Developer tools and automated checks can measure the real processing path.
    ui.compare.dispatchEvent(new CustomEvent('photo-enhanced', {
      bubbles: true, detail: { milliseconds: performance.now() - started, provider, width: bitmap.width, height: bitmap.height },
    }));
  } catch (error) {
    showError(error.message || '暂时无法增强这张照片，请重试。');
    note('增强失败');
  } finally {
    bitmap?.close?.();
    working = false;
    updateControls();
  }
}

async function save() {
  if (!current || !ready || saving || working || selecting) return;
  const { file, correction, strength } = current;
  const options = optionsFor(current);
  saving = true;
  showError();
  updateControls();
  let photo;
  try {
    photo = await decodePhoto(file);
    const output = await png(photoCanvas(photo, MAX_EXPORT_EDGE, correction, strength / 100, options));
    const url = URL.createObjectURL(output);
    const download = document.createElement('a');
    download.href = url;
    download.download = `${file.name.replace(/\.[^.]+$/, '') || '照片'}-增强.png`;
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    note('已生成照片文件');
  } catch (error) {
    showError(error.message || '保存失败，请重试。');
  } finally {
    photo?.close?.();
    saving = false;
    updateControls();
  }
}

ui.choose.addEventListener('click', () => ui.file.click());
ui.replace.addEventListener('click', () => ui.file.click());
ui.file.addEventListener('change', () => {
  const [file] = ui.file.files;
  ui.file.value = '';
  if (file) enhance(() => file);
});
ui.sample.addEventListener('click', () => enhance(async () => {
  const response = await fetch(new URL('./assets/sample.png', import.meta.url));
  if (!response.ok) throw new Error('样片暂时无法打开，也可以选择自己的照片。');
  return new File([await response.blob()], '室内暗景.png', { type: 'image/png' });
}));
ui.split.addEventListener('input', updateSplit);
ui.strength.addEventListener('input', updateStrength);
ui.save.addEventListener('click', save);
ui.scene.addEventListener('change', () => {
  if (!current) return;
  current.scene = ui.scene.value;
  ui['scene-help'].textContent = SCENE_HELP[current.scene];
  schedulePreview();
});
ui['region-select'].addEventListener('click', () => setSelecting(!selecting));
ui['region-clear'].addEventListener('click', () => {
  if (!current) return;
  current.region = null;
  setSelecting(false);
  schedulePreview();
});
ui['region-strength'].addEventListener('input', updateRegionStrength);
ui['region-only'].addEventListener('click', () => {
  ui.strength.value = 0;
  ui['region-strength'].value = 100;
  updateStrength();
  updateRegionStrength();
});

const overlay = ui['region-overlay'];
overlay.addEventListener('pointerdown', event => {
  if (!selecting || !event.isPrimary || event.button !== 0) return;
  const point = pointAt(event, true);
  if (!point) return;
  event.preventDefault();
  pointer = { id: event.pointerId, start: point };
  draft = { ...point, w: 0, h: 0 };
  overlay.setPointerCapture(event.pointerId);
  drawRegion();
});
overlay.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const point = pointAt(event);
  if (!point) return;
  const { start } = pointer;
  draft = { x: Math.min(start.x, point.x), y: Math.min(start.y, point.y),
    w: Math.abs(point.x - start.x), h: Math.abs(point.y - start.y) };
  drawRegion();
});
overlay.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  pointer = null;
  if (!acceptRegion()) {
    draft = null;
    drawRegion();
    note('请拖出更大的区域');
  }
});
overlay.addEventListener('pointercancel', () => {
  pointer = null;
  draft = current?.region ? { ...current.region } : null;
  drawRegion();
});
overlay.addEventListener('keydown', event => {
  if (!selecting) return;
  if (event.key === 'Escape') { event.preventDefault(); setSelecting(false); ui['region-select'].focus(); return; }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!draft) { draft = { x: .25, y: .25, w: .5, h: .5 }; drawRegion(); }
    acceptRegion();
    return;
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (!arrows[event.key]) return;
  event.preventDefault();
  draft ||= { x: .25, y: .25, w: .5, h: .5 };
  const [dx, dy] = arrows[event.key].map(v => v * .025);
  if (event.shiftKey) {
    draft.w = Math.min(1 - draft.x, Math.max(.05, draft.w + dx));
    draft.h = Math.min(1 - draft.y, Math.max(.05, draft.h + dy));
  } else {
    draft.x = Math.min(1 - draft.w, Math.max(0, draft.x + dx));
    draft.y = Math.min(1 - draft.h, Math.max(0, draft.y + dy));
  }
  drawRegion();
});
new ResizeObserver(drawRegion).observe(ui.compare);
window.addEventListener('resize', drawRegion);


document.addEventListener('dragenter', event => {
  if (get('photo-mode').hidden || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dragDepth++;
  ui['stage-frame'].classList.add('is-dragging');
});
document.addEventListener('dragover', event => {
  if (get('photo-mode').hidden || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = working ? 'none' : 'copy';
});
document.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) ui['stage-frame'].classList.remove('is-dragging');
});
document.addEventListener('drop', event => {
  if (get('photo-mode').hidden || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dragDepth = 0;
  ui['stage-frame'].classList.remove('is-dragging');
  const [file] = event.dataTransfer.files;
  if (file) enhance(() => file);
});
document.addEventListener('paste', event => {
  if (get('photo-mode').hidden) return;
  const file = Array.from(event.clipboardData?.items || []).find(item => item.type.startsWith('image/'))?.getAsFile();
  if (!file) return;
  event.preventDefault();
  enhance(() => file);
});

window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  for (const record of records) {
    for (const key of ['original', 'thumbnail']) URL.revokeObjectURL(record[key]);
  }
});

enhancer.preload().catch(() => {});
