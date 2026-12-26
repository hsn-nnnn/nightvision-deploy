import { MODEL_SIZE } from './inference.js';

const PLANE = MODEL_SIZE ** 2;
export const PREVIEW_EDGE = 1200;
export const MAX_EXPORT_EDGE = 4096;

function canvasAt(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function decodePhoto(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const picture = new Image();
      picture.src = url;
      await picture.decode();
      return picture;
    } catch {
      throw new Error('无法打开这张照片。请试试 JPG、PNG 或 WebP 图片。');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export function modelInput(photo) {
  const canvas = canvasAt(MODEL_SIZE, MODEL_SIZE);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(photo, 0, 0, MODEL_SIZE, MODEL_SIZE);
  const rgba = context.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;
  const input = new Float32Array(3 * PLANE);
  for (let pixel = 0; pixel < PLANE; pixel++) {
    const index = pixel * 4;
    input[pixel] = rgba[index] / 255;
    input[PLANE + pixel] = rgba[index + 1] / 255;
    input[2 * PLANE + pixel] = rgba[index + 2] / 255;
  }
  return input;
}

export function calculateCorrection(input, output) {
  if (output.length !== input.length) throw new Error('增强模型返回了无法使用的照片。');
  const correction = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const value = output[i] - input[i];
    if (!Number.isFinite(value)) throw new Error('增强模型返回了无法使用的照片。');
    correction[i] = 255 * value;
  }
  return correction;
}

function interpolationMap(length) {
  const start = new Uint16Array(length);
  const end = new Uint16Array(length);
  const fraction = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const source = Math.max(0, Math.min(MODEL_SIZE - 1, (i + 0.5) * MODEL_SIZE / length - 0.5));
    start[i] = Math.floor(source);
    end[i] = Math.min(MODEL_SIZE - 1, start[i] + 1);
    fraction[i] = source - start[i];
  }
  return { start, end, fraction };
}

const clampByte = value => Math.max(0, Math.min(255, value));

// Selective strength operates on normalized original-image coordinates.
// Feather inside the box so the surrounding pixels remain unchanged.
export function regionalStrength(x, y, globalStrength, region, localStrength) {
  if (!region) return globalStrength;
  const distance = Math.min(x - region.x, region.x + region.w - x,
    y - region.y, region.y + region.h - y);
  if (distance <= 0) return globalStrength;
  const feather = Math.max(.001, Math.min(region.w, region.h) * .06);
  const t = Math.min(1, distance / feather);
  const blend = t * t * (3 - 2 * t);
  return globalStrength + (localStrength - globalStrength) * blend;
}

// These deterministic adjustments are scene-specific postprocessing,
// not separate learned models or automatic scene recognition.
function adjustScene(values, scene) {
  if (scene === 'standard') return;
  const y = .2126 * values[0] + .7152 * values[1] + .0722 * values[2];
  if (scene === 'text') {
    values.fill(clampByte((y - 128) * 1.32 + 128));
    return;
  }
  if (scene === 'portrait' || scene === 'landscape') {
    const brightness = scene === 'portrait'
      ? (y > 180 ? 180 + (y - 180) * .78 : y)
      : clampByte((y - 128) * 1.08 + 128);
    const saturation = scene === 'portrait' ? .92 : 1.13;
    for (let c = 0; c < 3; c++) values[c] = clampByte(brightness + (values[c] - y) * saturation);
  }
}

export function sceneRGB(r, g, b, scene) {
  const values = [r, g, b];
  adjustScene(values, scene);
  return values;
}

export function applyCorrection(pixels, width, height, correction, strength, options = {}) {
  const { scene = 'standard', region = null, localStrength = 1 } = options;
  const cols = interpolationMap(width);
  const rows = interpolationMap(height);
  const values = new Float64Array(3);
  for (let y = 0; y < height; y++) {
    const top = rows.start[y] * MODEL_SIZE;
    const bottom = rows.end[y] * MODEL_SIZE;
    const wy = rows.fraction[y];
    for (let x = 0; x < width; x++) {
      const alpha = region ? regionalStrength((x + .5) / width, (y + .5) / height, strength, region, localStrength) : strength;
      if (alpha <= 0) continue;
      const index = (y * width + x) * 4;
      const left = cols.start[x];
      const right = cols.end[x];
      const wx = cols.fraction[x];
      for (let c = 0; c < 3; c++) {
        const a = c * PLANE + top;
        const b = c * PLANE + bottom;
        const upper = correction[a + left] * (1 - wx) + correction[a + right] * wx;
        const lower = correction[b + left] * (1 - wx) + correction[b + right] * wx;
        const old = pixels[index + c];
        values[c] = clampByte(old + upper * (1 - wy) + lower * wy);
        if (scene === 'standard') pixels[index + c] = old + (values[c] - old) * alpha;
      }
      if (scene !== 'standard') {
        adjustScene(values, scene);
        for (let c = 0; c < 3; c++) {
          const old = pixels[index + c];
          pixels[index + c] = old + (values[c] - old) * alpha;
        }
      }
    }
  }
}

// A selection is an exclusive editing mode: pixels outside it must stay original.
export function photoEdit(entry) {
  return {
    strength: entry.region ? 0 : entry.strength / 100,
    options: { scene: entry.scene, region: entry.region, localStrength: entry.localStrength / 100 },
  };
}

export function photoCanvas(photo, edge, correction = null, strength = 1, options = {}) {
  const originalWidth = photo.naturalWidth || photo.width;
  const originalHeight = photo.naturalHeight || photo.height;
  const ratio = Math.min(1, edge / Math.max(originalWidth, originalHeight));
  const width = Math.max(1, Math.round(originalWidth * ratio));
  const height = Math.max(1, Math.round(originalHeight * ratio));
  const canvas = canvasAt(width, height);
  const shouldAdjust = Boolean(correction && (strength > 0 || (options.region && (options.localStrength ?? 1) > 0)));
  const context = canvas.getContext('2d', { willReadFrequently: shouldAdjust });
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, 0, 0, width, height);
  if (shouldAdjust) {
    const image = context.getImageData(0, 0, width, height);
    applyCorrection(image.data, width, height, correction, strength, options);
    context.putImageData(image, 0, 0);
  }
  return canvas;
}

export function png(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('浏览器无法生成照片文件，请换一张较小的图片。')),
    'image/png',
  ));
}
