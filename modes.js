import { bindScan } from './scan.js?v=enhance-1';
import { bindVideo } from './video.js';
import { bindCamera } from './camera.js?v=controls-3';

import { bindDetection } from './detection.js?v=detection-8';

const panels = ['photo', 'video', 'camera', 'detection', 'scan'];
const stopScan = bindScan();
const stopDetection = bindDetection();
const stopVideoPlayback = bindVideo();
const stopCamera = bindCamera();
let current = 'photo';

function updateMode() {
  const hash = location.hash.slice(1);
  const selected = panels.includes(hash) ? hash : 'photo';
  if (current !== selected) {
    if (current === 'camera') stopCamera();
    if (current === 'video') stopVideoPlayback();
    if (current === 'detection') stopDetection();
    if (current === 'scan') stopScan();
  }
  current = selected;
  document.body.dataset.activeMode = selected;
  document.getElementById('privacy-text').textContent = selected==='scan'?'文字扫描需上传图片':'照片和视频仅在本机处理';
  document.title = '夜视仪 · ' + ({photo:'照片增强',video:'视频增强',camera:'实时取景',detection:'目标检测',scan:'文字扫描'})[selected];
  for (const name of panels) {
    document.getElementById(`${name}-mode`).hidden = name !== selected;
    const link = document.querySelector(`[data-mode="${name}"]`);
    if (name === selected) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

updateMode();
window.addEventListener('hashchange', updateMode);



