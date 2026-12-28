import { createEnhancer } from './inference.js?v=scan-1';
import { modelInput, calculateCorrection, applyCorrection } from './photo.js?v=controls-3';

// A single scan avoids WebGL shader compilation, especially costly on software GPUs.
const enhancer = createEnhancer({ providers: ['webgpu', 'wasm'] });
let queue = Promise.resolve();

function check(signal) {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
}

// Reuse the photo enhancement model's low-resolution correction field at the
// scan's own resolution. Never replace small characters with a stretched 256px image.
export function enhanceScan(canvas, { signal, onStatus } = {}) {
  const task = queue.catch(() => {}).then(async () => {
    check(signal);
    onStatus?.('正在用暗光模型增强，首次使用需加载模型…');
    const input = modelInput(canvas);
    const { pixels } = await enhancer.run(input);
    check(signal);
    onStatus?.('正在保留文字细节并生成增强图…');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    applyCorrection(image.data, canvas.width, canvas.height, calculateCorrection(input, pixels), 0.75);
    check(signal);
    context.putImageData(image, 0, 0);
    return canvas;
  });
  // An abandoned GPU/WASM call may finish, but jobs never share a concurrent session run.
  queue = task.then(() => {}, () => {});
  return task;
}
