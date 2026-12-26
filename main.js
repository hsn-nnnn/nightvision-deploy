import { createEnhancer } from './inference.js';
import { calculateCorrection, decodePhoto, MAX_EXPORT_EDGE, modelInput, photoCanvas, png, PREVIEW_EDGE } from './photo.js';

const get = id => document.getElementById(id);
const ui = Object.fromEntries([
  'file', 'choose', 'replace', 'sample', 'filename', 'stage-frame', 'empty', 'compare', 'original', 'enhanced',
  'split', 'loading', 'status', 'error', 'strength', 'strength-value', 'save', 'history', 'history-empty',
].map(id => [id, get(id)]));

const enhancer = createEnhancer();
const records = [];
let current = null;
let working = false;
let saving = false;
let dragDepth = 0;

function note(text) { ui.status.textContent = text; }

function showError(text = '') {
  ui.error.textContent = text;
  ui.error.hidden = !text;
}

function updateControls() {
  ui.choose.disabled = working;
  ui.replace.disabled = working;
  ui.sample.disabled = working;
  ui.strength.disabled = !current || working;
  ui.save.disabled = !current || working || saving;
  ui.loading.hidden = !working;
  ui['stage-frame'].setAttribute('aria-busy', String(working));
}

function updateSplit() {
  const split = Number(ui.split.value);
  ui.compare.style.setProperty('--split', `${split}%`);
  ui.compare.dataset.edge = split < 12 ? 'left' : split > 88 ? 'right' : '';
  ui.split.setAttribute('aria-valuetext', `${split}% 原图，${100 - split}% 增强后`);
}

function updateStrength() {
  const value = Number(ui.strength.value);
  if (current) current.strength = value;
  ui['strength-value'].value = `${value}%`;
  ui.strength.style.setProperty('--fill', `${value}%`);
  ui.compare.style.setProperty('--amount', value / 100);
}

function select(entry) {
  if (current) current.button.removeAttribute('aria-current');
  current = entry;
  entry.button.setAttribute('aria-current', 'true');
  ui.filename.textContent = entry.file.name;
  ui.filename.title = entry.file.name;
  ui.original.src = entry.original;
  ui.enhanced.src = entry.enhanced;
  ui.compare.hidden = false;
  ui.empty.hidden = true;
  ui.replace.hidden = false;
  ui['stage-frame'].dataset.stage = 'photo';
  ui.strength.value = entry.strength;
  ui.split.value = 46;
  updateStrength();
  updateSplit();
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
    select(entry);
    note(`已打开 ${entry.file.name}`);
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
    const [original, enhanced, thumbnail] = await Promise.all([
      png(photoCanvas(bitmap, PREVIEW_EDGE)),
      png(photoCanvas(bitmap, PREVIEW_EDGE, correction)),
      png(photoCanvas(bitmap, 192, correction)),
    ]);
    const entry = { file, correction, strength: 100, original: URL.createObjectURL(original),
      enhanced: URL.createObjectURL(enhanced), thumbnail: URL.createObjectURL(thumbnail) };
    addHistory(entry);
    select(entry);
    await Promise.all([ui.original.decode(), ui.enhanced.decode()]);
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
  if (!current || saving || working) return;
  const { file, correction, strength } = current;
  saving = true;
  showError();
  updateControls();
  let photo;
  try {
    photo = await decodePhoto(file);
    const output = await png(photoCanvas(photo, MAX_EXPORT_EDGE, correction, strength / 100));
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
    for (const key of ['original', 'enhanced', 'thumbnail']) URL.revokeObjectURL(record[key]);
  }
});

enhancer.preload().catch(() => {});
