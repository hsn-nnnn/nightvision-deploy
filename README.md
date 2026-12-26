# 夜视仪 · 在线低光增强

在线访问：[https://hsn-nnnn.github.io/nightvision-deploy/](https://hsn-nnnn.github.io/nightvision-deploy/)

这是一个纯前端静态部署仓库，包含：

- **照片增强**：支持选图、拖图或粘贴，调节增强强度、前后对比、导出 PNG，并回看本次记录；支持局部区域增强和标准、人像、风景、文字场景模式。
- **视频增强**：在支持 WebCodecs 的浏览器中逐帧增强视频，支持同步对比播放与导出。
- **实时取景**：调用摄像头进行本地实时夜视增强，根据帧率自动切换清晰度档位，并支持增强画面拍照与最长 3 分钟录像。

所有推理均在浏览器本地完成（依次尝试 WebGPU、WebGL、WebAssembly），**不会上传任何图片、视频或摄像头画面**。

## 模型与第三方依赖

- `model/best_unet.onnx`：照片与视频增强模型
- `model/nightvision_live.onnx`：实时取景可变尺寸模型
- 浏览器运行库：`onnxruntime-web@1.22.0`（MIT License）、`mediabunny@1.66.8`（MPL 2.0 License），许可文件位于 `vendor/` 目录。


当前网页功能同步自 `nightvision-cv` 的提交 `9bce7b2`。模型文件和训练结果未变更。
