// Pure scan helpers. Rectangles are normalized in the oriented image, never CSS pixels.
export function normalizedRect(a, b, width, height) {
  const clamp = v => Math.max(0, Math.min(1, v));
  const x1 = clamp(Math.min(a.x, b.x) / width), y1 = clamp(Math.min(a.y, b.y) / height);
  const x2 = clamp(Math.max(a.x, b.x) / width), y2 = clamp(Math.max(a.y, b.y) / height);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
export function cropPixels(rect, width, height) {
  const x = Math.max(0, Math.floor(rect.x * width)), y = Math.max(0, Math.floor(rect.y * height));
  return { x, y, width: Math.max(1, Math.min(width - x, Math.ceil(rect.width * width))), height: Math.max(1, Math.min(height - y, Math.ceil(rect.height * height))) };
}
export function scanSize(width, height) {
  const scale = Math.min(1, 3200 / Math.max(width, height), Math.sqrt(6000000 / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
export function brightenPixels(pixels) {
  // Mild luminance lift, no hard threshold or neural 256px downsampling of small text.
  for (let i = 0; i < pixels.length; i += 4) {
    for (let c = 0; c < 3; c++) pixels[i + c] = Math.round(255 * Math.pow(pixels[i + c] / 255, 0.65));
  }
  return pixels;
}
export function cleanText(text) { return String(text || '').replace(/\r\n?/g, '\n').replace(/[\t ]+\n/g, '\n').trim(); }
export function exportStem(name) { return (String(name || '文字扫描').replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80) || '文字扫描') + '-识别结果'; }
