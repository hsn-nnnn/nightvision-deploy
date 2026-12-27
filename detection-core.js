// ExDark class order and locked validation settings from c_fusion_config.json.
export const CLASSES = ['自行车', '船', '瓶子', '公交车', '汽车', '猫', '椅子', '杯子', '狗', '摩托车', '人', '餐桌'];
export const CLASS_NAMES = ['bicycle', 'boat', 'bottle', 'bus', 'car', 'cat', 'chair', 'cup', 'dog', 'motorcycle', 'person', 'dining table'];
export const SETTINGS = Object.freeze({ size: 640, candidate: .001, branchIou: .7, fusionIou: .5, maxDet: 100, strength: .75, rawWeight: 1, enhancedWeight: 1, display: .25 });
const clamp = (v, max) => Math.max(0, Math.min(max, v));

export function letterbox(width, height, size = SETTINGS.size) {
  if (!(width > 0 && height > 0)) throw new Error('无效图片尺寸');
  const scale = Math.min(size / width, size / height);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  return { scale, width: Math.max(1, w), height: Math.max(1, h), left: Math.floor((size - Math.max(1, w)) / 2), top: Math.floor((size - Math.max(1, h)) / 2), originalWidth: width, originalHeight: height };
}

export function overlap(a, b) {
  const w = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const h = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const intersection = w * h;
  return intersection / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - intersection || 1);
}

export function nms(boxes, threshold, maxDet = SETTINGS.maxDet) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const box of sorted) {
    if (!kept.some(other => other.cls === box.cls && overlap(other, box) > threshold)) kept.push(box);
    if (kept.length === maxDet) break;
  }
  return kept;
}

// YOLO11 detection output: [1, 4 + 12, 8400]. No objectness channel.
export function decodeYolo(data, dims, geometry, candidate = SETTINGS.candidate) {
  if (dims.length !== 3 || dims[0] !== 1 || dims[1] !== 16 || dims[2] !== 8400 || data.length !== 16 * 8400) {
    throw new Error('检测模型输出尺寸不匹配，预期 1×16×8400。');
  }
  const count = dims[2], boxes = [];
  for (let i = 0; i < count; i++) {
    let cls = 0, score = -Infinity;
    for (let c = 0; c < CLASS_NAMES.length; c++) {
      const s = data[(4 + c) * count + i];
      if (s > score) { score = s; cls = c; }
    }
    if (!Number.isFinite(score) || score <= candidate) continue;
    const cx = data[i], cy = data[count + i], w = data[2 * count + i], h = data[3 * count + i];
    if (![cx, cy, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
    boxes.push({ cls, score, x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2 });
  }
  // Match branch NMS before removing padding, as in the Ultralytics pipeline.
  const { scale, left, top, originalWidth, originalHeight } = geometry;
  return nms(boxes, SETTINGS.branchIou).map(box => ({
    ...box, x1: clamp((box.x1 - left) / scale, originalWidth),
    x2: clamp((box.x2 - left) / scale, originalWidth),
    y1: clamp((box.y1 - top) / scale, originalHeight),
    y2: clamp((box.y2 - top) / scale, originalHeight),
  })).filter(b => b.x2 > b.x1 && b.y2 > b.y1);
}

export function fuse(raw, enhanced) {
  const boxes = [...raw.map(b => ({...b, score: b.score * SETTINGS.rawWeight, source: 'raw'})),
    ...enhanced.map(b => ({...b, score: b.score * SETTINGS.enhancedWeight, source: 'enhanced'}))];
  return nms(boxes.filter(b => b.score >= SETTINGS.candidate), SETTINGS.fusionIou);
}

export function visibleBoxes(boxes, threshold = SETTINGS.display) {
  return boxes.filter(b => b.score >= threshold);
}

export function exportBoxes(boxes) {
  return boxes.map(b => ({ category_id: b.cls + 1, category_name: CLASS_NAMES[b.cls], score: b.score,
    bbox: [b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1], ...(b.source ? {source: b.source} : {}) }));
}


// Auto routing is a heuristic, not an experimentally calibrated accuracy claim.
export const AUTO = Object.freeze({ darkLuma: .20, reliable: .45 });
export function autoNeedsPrecision(luma, rawBoxes = null) {
  if (luma < AUTO.darkLuma) return '暗光';
  if (rawBoxes === null) return null;
  const visible = visibleBoxes(rawBoxes);
  return !visible.length || visible.some(b => b.score < AUTO.reliable) ? '低置信度或未检出' : null;
}
export function nextSampleTime(index, fps, duration) {
  const time = index / fps;
  return Number.isFinite(duration) && time < duration ? time : null;
}


// Camera routing deliberately performs at most one model route per sampled frame.
// A weak bright-scene fast result requests precision on subsequent frames for a short window.
export function liveAutoRoute(luma, precisionUntil, now) {
  if (luma < AUTO.darkLuma) return {model:'C', reason:'暗光'};
  if (now < precisionUntil) return {model:'C', reason:'近期快速检测置信度不足'};
  return {model:'B', reason:null};
}
export const LIVE_CANDIDATE = .05;
