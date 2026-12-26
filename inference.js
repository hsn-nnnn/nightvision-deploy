export const MODEL_SIZE = 256;
const VENDOR = new URL('./vendor/', import.meta.url);
const models = new Map();

function supportsWebGL() {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2');
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return Boolean(context);
}

// Keep one session per app. If a provider fails to initialize or run, continue
// with the next provider using the exact same model and input.
export function createEnhancer({ live = false } = {}) {
  const file = live ? 'nightvision_live.onnx' : 'best_unet.onnx';
  const model = new URL(`./model/${file}`, import.meta.url);
  let session;
  let provider;
  let next = 0;
  const providers = ['webgpu', 'webgl', 'wasm'];

  async function resources() {
    if (!models.has(file)) {
      models.set(file, (async () => {
        let response;
        try { response = await fetch(model); }
        catch { throw new Error('无法读取增强模型。请通过项目启动命令打开页面。'); }
        if (response.status === 404) {
          throw new Error(`找不到增强模型。请确认项目的 weights 文件夹里有 ${file}。`);
        }
        if (!response.ok) throw new Error('读取增强模型失败。请检查项目文件和启动窗口。');
        let ort;
        try { ort = await import(new URL('ort.all.min.mjs', VENDOR)); }
        catch { throw new Error('本地组件加载失败。请保留 app/vendor 文件夹并重新启动页面。'); }
        ort.env.wasm.wasmPaths = VENDOR.href;
        ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
        ort.env.webgl.pack = true;
        ort.env.logLevel = 'error';
        return { ort, weights: await response.arrayBuffer() };
      })().catch(error => {
        models.delete(file);
        throw error;
      }));
    }
    return models.get(file);
  }

  async function loadSession(ort, weights) {
    while (!session && next < providers.length) {
      const candidate = providers[next++];
      if (candidate === 'webgpu') {
        try { if (!navigator.gpu || !await navigator.gpu.requestAdapter()) continue; }
        catch { continue; }
      }
      if (candidate === 'webgl' && !supportsWebGL()) continue;
      try {
        session = await ort.InferenceSession.create(weights, { executionProviders: [candidate] });
        provider = candidate;
      } catch (error) {
        console.debug(`Night Vision: ${candidate} initialization unavailable`, error);
      }
    }
    if (!session) {
      next = 0;
      throw new Error('浏览器暂时无法增强照片。请用新版 Edge、Chrome、Safari 或 Firefox 打开后重试。');
    }
  }

  return {
    // Loading local assets ahead of the selection keeps the first interaction quick.
    preload: resources,
    async run(pixels, width = MODEL_SIZE, height = MODEL_SIZE) {
      const { ort, weights } = await resources();
      const tensor = new ort.Tensor('float32', pixels, [1, 3, height, width]);
      try {
        for (;;) {
          await loadSession(ort, weights);
          try {
            const { enhanced } = await session.run({ photo: tensor });
            try { return { pixels: enhanced.data.slice(), provider }; }
            finally { enhanced.dispose(); }
          } catch (error) {
            console.debug(`Night Vision: ${provider} run unavailable`, error);
            const failed = session;
            session = undefined;
            await failed.release().catch(() => {});
          }
        }
      } finally {
        tensor.dispose();
      }
    },
  };
}
