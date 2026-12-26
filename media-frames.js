export function canvasContext(canvas = document.createElement('canvas'), readback = false) {
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: readback });
  if (!context) throw new Error('浏览器无法绘制视频画面。请换新版浏览器重试。');
  return context;
}

export function resizeCanvas(canvas, width, height) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

export function readFrame(context, width, height, target) {
  const rgba = context.getImageData(0, 0, width, height).data;
  const plane = width * height;
  for (let i = 0; i < plane; i++) {
    const p = i * 4;
    target[i] = rgba[p] / 255;
    target[plane + i] = rgba[p + 1] / 255;
    target[2 * plane + i] = rgba[p + 2] / 255;
  }
  return target;
}

export function writeFrame(context, image, rgb, gain) {
  const plane = image.width * image.height;
  const { data } = image;
  for (let i = 0; i < plane; i++) {
    const p = i * 4;
    data[p] = rgb[i] * gain;
    data[p + 1] = rgb[plane + i] * gain;
    data[p + 2] = rgb[2 * plane + i] * gain;
    data[p + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}
