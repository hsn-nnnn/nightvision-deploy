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

export function applyCorrection(pixels, width, height, correction, strength) {
  const cols = interpolationMap(width);
  const rows = interpolationMap(height);
  for (let y = 0; y < height; y++) {
    const top = rows.start[y] * MODEL_SIZE;
    const bottom = rows.end[y] * MODEL_SIZE;
    const wy = rows.fraction[y];
    for (let x = 0; x < width; x++) {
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
        const enhanced = Math.max(0, Math.min(255, old + upper * (1 - wy) + lower * wy));
        pixels[index + c] = old + (enhanced - old) * strength;
      }
    }
  }
}

export function photoCanvas(photo, edge, correction = null, strength = 1) {
  const ratio = Math.min(1, edge / Math.max(photo.width, photo.height));
  const width = Math.max(1, Math.round(photo.width * ratio));
  const height = Math.max(1, Math.round(photo.height * ratio));
  const canvas = canvasAt(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: Boolean(correction && strength) });
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, 0, 0, width, height);
  if (correction && strength > 0) {
    const image = context.getImageData(0, 0, width, height);
    applyCorrection(image.data, width, height, correction, strength);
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
