# 夜视仪 · 在线低光增强与目标检测

在线访问：[https://hsn-nnnn.github.io/nightvision-deploy/](https://hsn-nnnn.github.io/nightvision-deploy/)

这是一个纯前端静态部署仓库，包含：

- **照片增强**：支持选图、拖图或粘贴，调节增强强度、前后对比、导出 PNG，并回看本次记录；支持局部区域增强和标准、人像、风景、文字场景模式。
- **视频增强**：在支持 WebCodecs 的浏览器中逐帧增强视频，支持同步对比播放与导出。
- **实时取景**：调用摄像头进行本地实时夜视增强，根据帧率自动切换清晰度档位，并支持增强画面拍照与最长 3 分钟录像。

- **暗光目标检测**：B 组快速检测，C 组原图与 75% 增强图双路融合，支持三路结果对比、置信度筛选、12 类统计与 JSON 导出；支持视频按 1 / 2 / 5 帧每秒采样检测、摄像头实时采样检测以及基于亮度和置信度的自动模式；移动端在一屏中切换结果。暗光猫咪演示图保留用户提供的原始 JPEG 字节，不作为实验测试集。

所有推理均在浏览器本地完成（增强尝试 WebGPU、WebGL、WebAssembly；检测使用 WebAssembly），**不会上传任何图片、视频或摄像头画面**。

## 模型与第三方依赖

- `model/best_unet.onnx`：照片与视频增强模型
- `model/nightvision_live.onnx`：实时取景可变尺寸模型
- `model/B_original_finetuned.onnx`：B 组原图微调检测模型
- `model/C_mixed_finetuned.onnx`：C 组混合微调检测模型
- 浏览器运行库：`onnxruntime-web@1.22.0`（MIT License）、`mediabunny@1.66.8`（MPL 2.0 License），许可文件位于 `vendor/` 目录。


当前网页功能同步自 `nightvision-cv` 的提交 `54a703d6418ddc95fae49e28f7e720f1318e8b81`。仅同步静态前端与 ONNX 模型。

实时检测默认快速模式，后台 Worker 优先 WebGPU、兼容 WASM；仅处理最新帧，实时采样最长边 640 像素。预览的检测框可能有延时。

界面采用预编译的 Tailwind 与 Motion 组件；移动端导航独立占位，调整与历史记录通过面板访问。
