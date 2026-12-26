(() => {
  'use strict';

  const databaseName = 'infinite-canvas-drafts';
  const draftStore = 'drafts';
  const libraryDatabaseName = 'canvas-library';
  const assetStore = 'assets';
  const historyStore = 'history';
  const libraryCategories = Object.freeze(['角色', '场景', '道具', '风格', '其他']);
  const generationHistoryLimit = 50;
  const referenceFileLimit = 128 * 1024 * 1024;
  const seedFields = ['subject', 'style', 'expression', 'composition', 'action'];
  const documentFormats = { psd: 'PSD', psb: 'PSB', tiff: 'TIFF', tif: 'TIFF', heic: 'HEIC', heif: 'HEIF' };
  const videoExtensions = ['mp4', 'm4v', 'mov', 'webm'];
  const referenceExtensions = {
    'image/vnd.adobe.photoshop': 'psd', 'image/x-photoshop': 'psd', 'application/x-photoshop': 'psd',
    'image/tiff': 'tiff', 'image/heif': 'heif', 'image/heic': 'heic',
    'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v',
  };
  const textDocumentTypes = new Map([
    ['txt', 'text/plain'],
    ['md', 'text/markdown'],
    ['markdown', 'text/markdown'],
    ['pdf', 'application/pdf'],
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ]);
  const textUploadLimit = 32 * 1024 * 1024;
  const textResponseLimit = 4 * 1024 * 1024;
  const textPreviewLimit = 200_000;
  const svgSourceLimit = 256 * 1024;
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const svgElements = new Set(['svg','g','defs','title','desc','path','rect','circle','ellipse','line',
    'polyline','polygon','linearGradient','radialGradient','stop','clipPath','mask','text','tspan']);
  const svgFragment = /^#[A-Za-z_][\w.-]*$/u;
  const previewEdge = 768;
  const previewRaster = /^data:image\/(?:avif|bmp|gif|heic|heif|jpe?g|jxl|png|tiff|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/]/iu;
  const imagePreviews = new Map();
  const previewWorkers = [Promise.resolve(), Promise.resolve()];
  let nextPreviewWorker = 0;

  function readBlob(blob, method) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('无法读取图片文件。'));
      reader[method](blob);
    });
  }

  async function rasterType(blob) {
    const bytes = new Uint8Array(await readBlob(blob.slice(0, 32), 'readAsArrayBuffer'));
    const starts = (...signature) => signature.every((byte, index) => bytes[index] === byte);
    const label = (start, size) => String.fromCharCode(...bytes.slice(start, start + size));

    if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
    if (starts(255, 216, 255)) return 'image/jpeg';
    if (label(0, 6) === 'GIF87a' || label(0, 6) === 'GIF89a') return 'image/gif';
    if (label(0, 4) === 'RIFF' && label(8, 4) === 'WEBP') return 'image/webp';
    if (label(0, 2) === 'BM') return 'image/bmp';
    if (starts(0, 0, 1, 0)) return 'image/x-icon';
    if (starts(73, 73, 42, 0) || starts(77, 77, 0, 42)) return 'image/tiff';
    if (label(4, 4) === 'ftyp') {
      const brands = [label(8, 4), label(16, 4), label(20, 4), label(24, 4), label(28, 4)];
      if (brands.some((brand) => brand === 'avif' || brand === 'avis')) return 'image/avif';
      if (brands.some((brand) => ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand))) {
        return 'image/heic';
      }
    }
    if (starts(255, 10) || starts(0, 0, 0, 12, 74, 88, 76, 32, 13, 10, 135, 10)) {
      return 'image/jxl';
    }
    throw new Error('请选择浏览器支持的位图，例如 PNG、JPEG、WebP 或 GIF。');
  }

  async function readImage(fileOrBlob) {
    if (!(fileOrBlob instanceof Blob) || !fileOrBlob.size) throw new Error('图片文件为空。');
    const mime = await rasterType(fileOrBlob);
    const dataUrl = await readBlob(fileOrBlob.slice(0, fileOrBlob.size, mime), 'readAsDataURL');
    const dimensions = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        if (image.naturalWidth && image.naturalHeight) {
          resolve({ width: image.naturalWidth, height: image.naturalHeight });
        } else {
          reject(new Error('图片没有有效的像素尺寸。'));
        }
      };
      image.onerror = () => reject(new Error('图片无法解码，可能已损坏或格式不受支持。'));
      image.src = dataUrl;
    });
    const defaultExtension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/x-icon' ? 'ico' : mime.slice(6);
    return { name: fileOrBlob.name || `图片.${defaultExtension}`, dataUrl, ...dimensions };
  }

  function previewSize(width, height, edge = previewEdge) {
    const scale = Math.min(1, edge / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  async function previewBitmap(dataUrl, size) {
    if (typeof createImageBitmap === 'function') {
      try {
        const source = await (await fetch(dataUrl)).blob();
        const options = size ? { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' } : undefined;
        return await createImageBitmap(source, options);
      } catch { /* Fall back to the browser image decoder. */ }
    }
    const image = new Image();
    image.decoding = 'async';
    image.src = dataUrl;
    await image.decode();
    return image;
  }

  async function renderImagePreview(dataUrl, size) {
    const image = await previewBitmap(dataUrl, size);
    try {
      const width = image.naturalWidth ?? image.width;
      const height = image.naturalHeight ?? image.height;
      if (!width || !height || (!size && Math.max(width, height) <= previewEdge)) return null;
      const scaled = previewSize(width, height);
      const canvas = document.createElement('canvas');
      canvas.width = scaled.width;
      canvas.height = scaled.height;
      const frame = canvas.getContext('2d');
      if (!frame) return null;
      frame.drawImage(image, 0, 0, scaled.width, scaled.height);
      return await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
    } finally {
      image.close?.();
    }
  }

  function previewImage(dataUrl, width, height) {
    if (typeof dataUrl !== 'string' || !previewRaster.test(dataUrl)) return Promise.resolve('');
    const cached = imagePreviews.get(dataUrl);
    if (cached) {
      cached.live = true;
      return cached.promise;
    }
    const dimensionsKnown = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
    if (dimensionsKnown && Math.max(width, height) <= previewEdge) return Promise.resolve(dataUrl);

    const entry = { live: true, pending: true, url: '', promise: null };
    const size = dimensionsKnown ? previewSize(width, height) : null;
    const worker = nextPreviewWorker;
    nextPreviewWorker = (worker + 1) % previewWorkers.length;
    entry.promise = previewWorkers[worker].then(async () => {
      try {
        if (!entry.live) return dataUrl;
        const preview = await renderImagePreview(dataUrl, size);
        if (!entry.live || !preview) return dataUrl;
        entry.url = URL.createObjectURL(preview);
        return entry.url;
      } catch {
        return dataUrl;
      } finally {
        entry.pending = false;
        if (!entry.live) imagePreviews.delete(dataUrl);
      }
    });
    previewWorkers[worker] = entry.promise.then(() => {});
    imagePreviews.set(dataUrl, entry);
    return entry.promise;
  }

  function prunePreviewImages(liveDataUrls) {
    if (!imagePreviews.size) return;
    const live = liveDataUrls instanceof Set ? liveDataUrls : new Set(liveDataUrls);
    for (const [dataUrl, entry] of imagePreviews) {
      entry.live = live.has(dataUrl);
      if (entry.live || entry.pending) continue;
      if (entry.url) URL.revokeObjectURL(entry.url);
      imagePreviews.delete(dataUrl);
    }
  }

  function textExcerpt(text) {
    if (text.length <= textPreviewLimit) return text;
    const edge = text.charCodeAt(textPreviewLimit - 1);
    return text.slice(0, edge >= 0xd800 && edge <= 0xdbff ? textPreviewLimit - 1 : textPreviewLimit);
  }

  function localCanvasUrl(path, service) {
    const current = new URL(globalThis.location?.href || 'about:blank');
    if (!['http:', 'https:'].includes(current.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(current.hostname)) {
      throw new Error(`请在本机预览中使用${service}。`);
    }
    return new URL(path,current.origin);
  }

  async function postLocalText(path, blob, { signal, service = '文字提取', timeoutMs = 90_000,
    contentType = 'application/octet-stream' } = {}) {
    const url = localCanvasUrl(path,service);
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      return await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body: blob,
        mode: 'same-origin',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      signal?.throwIfAborted();
      throw new Error(`本机${service}服务暂时不可用或请求已超时。`);
    }
  }

  async function readLocalJson(response) {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('本机文字服务返回了无效内容。');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let raw = '';
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > textResponseLimit) throw new Error('提取结果超过大小限制。');
        raw += decoder.decode(value, { stream: true });
      }
      return JSON.parse(raw + decoder.decode());
    } catch {
      throw new Error('无法读取本机文字服务返回的内容。');
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  async function readLocalText(response) {
    const result = await readLocalJson(response);
    if (typeof result?.text !== 'string') throw new Error('无法读取本机文字服务返回的内容。');
    return textExcerpt(result.text);
  }

  async function textInputBitmap(dataUrl, limit) {
    const separator = typeof dataUrl === 'string' ? dataUrl.indexOf(',') : -1;
    if (separator < 0 || !/^data:image\/[\w.+-]+;base64$/iu.test(dataUrl.slice(0, separator))) {
      throw new Error('请选择包含有效位图的图片。');
    }
    if (dataUrl.length - separator - 1 > Math.ceil(limit / 3) * 4) {
      throw new Error(`请选择不超过 ${limit / 1024 / 1024} MiB 的参考图。`);
    }
    let raw;
    try {
      raw = atob(dataUrl.slice(separator + 1));
    } catch {
      throw new Error('图片数据的 Base64 编码无效。');
    }
    if (!raw.length || raw.length > limit) throw new Error(`图片为空或超过 ${limit / 1024 / 1024} MiB。`);
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
    const blob = new Blob([bytes]);
    await rasterType(blob);
    return blob;
  }

  async function recognizeText(dataUrl) {
    const blob = await textInputBitmap(dataUrl, textUploadLimit);
    const response = await postLocalText('/recognize-text', blob);
    if ([400, 413, 415, 422].includes(response.status)) throw new Error('本机文字服务无法读取这张图片。');
    if (!response.ok) throw new Error('本机文字服务暂时无法识图取字。');
    return readLocalText(response);
  }

  async function describeImage(dataUrl, { signal, mode } = {}) {
    const blob = await textInputBitmap(dataUrl, 64 * 1024 * 1024);
    const response = await postLocalText(mode === 'style' ? '/describe-image?mode=style' : '/describe-image', blob, { signal, service: '图像识别', timeoutMs: 210_000 });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(typeof result?.error === 'string' ? result.error : '图像识别服务暂时不可用。');
    }
    const text = (await readLocalText(response)).trim();
    if (!text) throw new Error('图像识别未返回描述，请重试。');
    return text;
  }

  // 画风迁移关键点：本机 Vision 人体关节（0 次调用）。服务不可用时返回 null，由前端本地识别兜底。
  async function bodyKeypoints(dataUrl, { signal } = {}) {
    try {
      const blob = await textInputBitmap(dataUrl, 64 * 1024 * 1024);
      const response = await postLocalText('/keypoints', blob, { signal, service: '关键点识别', timeoutMs: 60_000 });
      if (!response.ok) return null;
      const result = await readLocalJson(response);
      return result && Array.isArray(result.bodies) ? result : null;
    } catch {
      return null;
    }
  }

  // 画风迁移关键点：视觉模型直接给出头、五官、身体各点（1 次调用）。
  async function detectPoints(dataUrl, { signal } = {}) {
    const blob = await textInputBitmap(dataUrl, 64 * 1024 * 1024);
    const response = await postLocalText('/describe-image?mode=points', blob, { signal, service: '关键点识别', timeoutMs: 210_000 });
    const result = await readLocalJson(response).catch(() => null);
    if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : '关键点识别服务暂时不可用。');
    if (!result || typeof result.points !== 'object' || result.points === null) throw new Error('关键点识别没有返回有效结果，请重试。');
    return result;
  }

  async function agentModels() {
    const url = localCanvasUrl('/agent-models','Agent');
    const response = await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(28_000)});
    const result = await response.json();
    if (!response.ok) throw new Error(result?.error || '无法读取 Agent 模型列表。');
    if (!Array.isArray(result?.models) || !result.models.length) throw new Error('本机暂无可用的 Agent 模型。');
    return result;
  }

  async function runAgent(job, { signal } = {}) {
    const response = await postLocalText('/run-agent',JSON.stringify(job),{
      signal,service:'Agent',timeoutMs:345_000,contentType:'application/json',
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(typeof result?.error==='string' ? result.error : 'Agent 运行失败。');
    }
    const text = (await readLocalText(response)).trim();
    if (!text) throw new Error('Agent 没有返回可用文本。');
    return text;
  }

  function validChatText(value) {
    return typeof value === 'string' && !value.includes('\0');
  }

  function validChatName(value) {
    return validChatText(value) && Boolean(value.trim());
  }

  const chatRatios = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9', 'custom'];
  const chatResolutions = ['1K', '2K', '4K', '8K', '16K'];
  const chatAt = { ref: 'ref?', x: 'num?', y: 'num?' };
  // 侧栏 Agent 可执行的动作：字段名 → 类型（? 结尾为可选）。
  const chatShapes = {
    'create-text': { name: 'name', text: 'text', ...chatAt },
    'create-generate': { name: 'name', prompt: 'text', ratio: 'ratio?', resolution: 'resolution?', referenceIds: 'ids?', ...chatAt },
    'create-agent': { name: 'name', instruction: 'text', ...chatAt },
    'create-restyle': { name: 'name', ...chatAt },
    connect: { sourceId: 'id', targetId: 'id', role: 'name?' },
    disconnect: { sourceId: 'id', targetId: 'id' },
    'set-prompt': { nodeId: 'id', prompt: 'text' },
    'set-params': { nodeId: 'id', ratio: 'ratio?', resolution: 'resolution?', count: 'count?' },
    'set-text': { nodeId: 'id', text: 'text' },
    move: { nodeId: 'id', x: 'num', y: 'num' },
    arrange: { nodeIds: 'ids', mode: 'mode' },
    focus: { nodeId: 'id' },
    delete: { nodeId: 'id' },
    'run-generate': { nodeId: 'id' },
    'run-vision': { nodeId: 'id' },
    'run-agent': { nodeId: 'id' },
  };

  function validChatValue(kind, value) {
    switch (kind) {
      case 'name': case 'id': return validChatName(value);
      case 'text': return validChatText(value);
      case 'num': return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e6;
      case 'ref': return typeof value === 'string' && /^\$\d+$/.test(value);
      case 'ids': return Array.isArray(value) && value.every(validChatName);
      case 'ratio': return chatRatios.includes(value);
      case 'resolution': return chatResolutions.includes(value);
      case 'count': return Number.isInteger(value) && value >= 1 && value <= 8;
      case 'mode': return ['left', 'top', 'row', 'column'].includes(value);
      default: return false;
    }
  }

  function validChatAction(action) {
    if (!isRecord(action)) return false;
    const shape = Object.hasOwn(chatShapes, action.type) ? chatShapes[action.type] : null;
    if (!shape) return false;
    if (Object.keys(action).some((key) => key !== 'type' && !Object.hasOwn(shape, key))) return false;
    if (action.type === 'arrange' && !(Array.isArray(action.nodeIds) && action.nodeIds.length >= 2)) return false;
    return Object.entries(shape).every(([key, kind]) => {
      const optional = kind.endsWith('?');
      if (!Object.hasOwn(action, key) || (optional && action[key] === null)) return optional;
      return validChatValue(kind.replace('?', ''), action[key]);
    });
  }

  async function agentChat(request, { signal } = {}) {
    const checkAbort = () => {
      if (signal?.aborted) throw new DOMException('Agent 对话已取消。', 'AbortError');
    };
    checkAbort();
    let body;
    try {
      body = JSON.stringify(request);
      if (typeof body !== 'string') throw new Error();
    } catch {
      throw new Error('无法读取 Agent 对话输入。');
    }
    let result;
    try {
      const response = await postLocalText('/agent-chat', body, {
        signal, service: 'Agent 对话', timeoutMs: 345_000, contentType: 'application/json',
      });
      result = await readLocalJson(response);
      if (!response.ok) {
        const detail = result?.error;
        throw new Error(typeof detail === 'string' && /\p{Script=Han}/u.test(detail) ? detail : 'Agent 对话失败。');
      }
    } catch (error) {
      checkAbort();
      throw error;
    }
    checkAbort();
    if (!isRecord(result) || !validChatName(result.text) || !Array.isArray(result.actions)) {
      throw new Error('Agent 返回了无效的对话结果。');
    }
    // 可选字段的 null 当作没给。
    const actions = result.actions.filter(validChatAction).map((action) => Object.fromEntries(Object.entries(action).filter(([, value]) => value !== null)));
    return { text: textExcerpt(result.text.trim()), actions };
  }

  async function restyleFlat(data, { signal } = {}) {
    const body = JSON.stringify(data);
    if (new Blob([body]).size > 64*1024*1024) throw new Error('平涂素材超过 64 MiB，请先制作等比工作副本。');
    const response = await postLocalText('/restyle/flat',body,{
      signal,service:'本机平涂',timeoutMs:85_000,contentType:'application/json',
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(result?.error || '本机平涂不可用，可导入同尺寸平涂图。'),{status:response.status,code:result?.code});
    const image = result?.image;
    if (result?.version!==1 || !image?.dataUrl?.startsWith('data:image/png;base64,') ||
        image.width!==data.source.width || image.height!==data.source.height ||
        !Array.isArray(result.palette) || !Array.isArray(result.warnings)) {
      throw new Error('本机平涂返回了无效的尺寸或材质数据。');
    }
    const indices=new Set();
    const ids=new Set();
    const parts=new Set(data.parts.map((part) => part.id));
    for (const entry of result.palette) {
      if (!entry || typeof entry.id!=='string' || ids.has(entry.id) || indices.has(entry.index) ||
          !Number.isInteger(entry.index) || entry.index<1 || entry.index>254 || !parts.has(entry.partId) ||
          !/^#[0-9a-f]{6}$/i.test(entry.color) || typeof entry.locked!=='boolean') throw new Error('本机返回的材质表无效。');
      ids.add(entry.id); indices.add(entry.index);
    }
    const [labels,decoded] = await Promise.all([decodeLabelMap(result.materialLabels,image),imagePixels(image.dataUrl,{signal})]);
    if (labels.some((value) => value && !indices.has(value)) || decoded.width!==image.width || decoded.height!==image.height) {
      throw new Error('本机平涂的像素网格或材质编号无效。');
    }
    return result;
  }

  async function repaintImage(job, { signal, preview = false } = {}) {
    const response = await postLocalText(preview ? '/repaint/preview-mask' : '/repaint',JSON.stringify(job),{
      signal,service:preview ? '重绘蒙版预览' : '局部重绘',timeoutMs:preview ? 75_000 : 425_000,contentType:'application/json',
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw Object.assign(new Error(typeof result?.error==='string' ? result.error : '局部重绘失败，请重试。'),
        {status:response.status,modelDispatched:response.headers.get('X-Canvas-Model-Dispatched')});
    }
    if (!/^image\/png(?:;|$)/iu.test(response.headers.get('Content-Type') || '')) {
      throw new Error('局部重绘接口没有返回 PNG。');
    }
    return readImageResponse(response,signal);
  }

  // 精修（本机 anime-art-coach 算法，不调用模型）。后端约 10 秒一张，上限 120 秒；前端多留 30 秒。
  const artCoachTimeoutMs = 150_000;
  async function artCoachStatus({ signal } = {}) {
    const url = localCanvasUrl('/art-coach/status', '精修');
    try {
      const response = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000) });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.ready !== 'boolean') return { ready: false, reason: '当前画布服务不支持精修，请更新后重启本机预览。' };
      return { ready: result.ready, version: typeof result.version === 'string' ? result.version : '',
        reason: typeof result.reason === 'string' ? result.reason : '' };
    } catch {
      signal?.throwIfAborted();
      return { ready: false, reason: '本机画布服务暂时不可用。' };
    }
  }

  async function artCoachImage({ source, strength = 0.65, highlight = 'artist', protectEyes = true } = {}, { signal } = {}) {
    if (typeof source?.dataUrl !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,/u.test(source.dataUrl)) throw new Error('请选择一张 PNG、JPEG 或 WebP 位图。');
    const body = JSON.stringify({
      version: 1, source: { dataUrl: source.dataUrl },
      strength: Math.min(1, Math.max(0.3, Number(strength) || 0.65)),
      highlight: highlight === 'keep' ? 'keep' : 'artist', protectEyes: protectEyes !== false,
    });
    const response = await postLocalText('/art-coach', body, { signal, service: '精修', timeoutMs: artCoachTimeoutMs, contentType: 'application/json' });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(typeof result?.error === 'string' ? result.error : '精修失败，请重试。');
    }
    if (!/^image\/png(?:;|$)/iu.test(response.headers.get('Content-Type') || '')) throw new Error('精修接口没有返回 PNG。');
    const version = response.headers.get('X-Art-Coach-Version') || '';
    const seconds = Number(response.headers.get('X-Art-Coach-Seconds'));
    const image = await readImageResponse(response, signal);
    return { ...image, version, seconds: Number.isFinite(seconds) ? seconds : null };
  }

  // 第 26 轮整图串色修复（本机 anime-art-coach v26，不调用模型）。返回修复图、改动蒙版和四项统计；源图不动。
  const spillSummaryKeys = ['applied', 'changed', 'conflicts', 'deferred'];
  const embeddedPng = (value) => typeof value === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]/u.test(value);
  async function spillRepairStatus({ signal } = {}) {
    try {
      const { response, result } = await getLocalJson('/art-coach/spill-repair/status', '串色修复', { signal });
      if (!response.ok || typeof result?.ready !== 'boolean') return { ready: false, reason: '当前画布服务不支持整图串色修复，请更新后重启本机预览。' };
      return { ready: result.ready, version: typeof result.version === 'string' ? result.version : '',
        reason: typeof result.reason === 'string' ? result.reason : '' };
    } catch {
      signal?.throwIfAborted();
      return { ready: false, reason: '本机画布服务暂时不可用。' };
    }
  }

  async function spillRepairImage({ source, editLock = null, width = 0, height = 0 } = {}, { signal } = {}) {
    if (typeof source?.dataUrl !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,/u.test(source.dataUrl)) throw new Error('请选择一张 PNG、JPEG 或 WebP 位图。');
    if (editLock && !embeddedPng(editLock.dataUrl)) throw new Error('保护蒙版必须是灰度 PNG。');
    const body = JSON.stringify({ version: 1, source: { dataUrl: source.dataUrl }, ...(editLock ? { editLock: { dataUrl: editLock.dataUrl } } : {}) });
    const response = await postLocalText('/art-coach/spill-repair', body, { signal, service: '串色修复', timeoutMs: artCoachTimeoutMs, contentType: 'application/json' });
    const result = await response.json().catch(() => null);
    abortIfRequested(signal);
    if (!response.ok) {
      throw Object.assign(new Error(typeof result?.error === 'string' && result.error ? result.error : '串色修复失败，请重试。'), { status: response.status });
    }
    const summary = result?.summary;
    if (!isRecord(result) || !embeddedPng(result.resultDataUrl) || !embeddedPng(result.changedDataUrl) || !isRecord(summary)
        || !spillSummaryKeys.every((key) => Number.isSafeInteger(summary[key]) && summary[key] >= 0)) {
      throw new Error('串色修复返回了无效结果。');
    }
    const image = await readImage(await (await fetch(result.resultDataUrl)).blob());
    abortIfRequested(signal);
    if (width && height && (image.width !== width || image.height !== height)) throw new Error('串色修复结果与源图尺寸不一致，已保留原图。');
    return {
      ...image,
      changedDataUrl: result.changedDataUrl,
      summary: Object.fromEntries(spillSummaryKeys.map((key) => [key, summary[key]])),
      version: typeof result.version === 'string' ? result.version : '',
      seconds: Number.isFinite(result.seconds) && result.seconds >= 0 ? result.seconds : null,
    };
  }

  // 保护蒙版：白色为保护区。8 位 / 1 位单帧灰度 PNG 原样上传；其他 PNG 或画笔蒙版按亮度乘不透明度转成 8 位灰度。
  // `scale` 只给画布画笔用（画笔蒙版按长边 1536 缩小过）；上传的文件必须与源图同尺寸。
  const spillMaskBytes = 32 * 1024 * 1024;
  function pngHasChunk(bytes, name) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tag = new TextEncoder().encode(name);
    for (let i = 8; i + 8 <= bytes.length;) {
      const length = view.getUint32(i);
      if (tag.every((value, index) => bytes[i + 4 + index] === value)) return true;
      if (bytes[i + 4] === 73 && bytes[i + 5] === 68 && bytes[i + 6] === 65 && bytes[i + 7] === 84) return false;
      i += length + 12;
    }
    return false;
  }

  async function maskGray(blob, width, height) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch {
      throw new Error('无法解码保护蒙版，请上传 PNG。');
    }
    let frame = null;
    return {
      natural: { width: bitmap.width, height: bitmap.height },
      draw() {
        frame = layerCanvas(width, height, { willReadFrequently: true });
        frame.imageSmoothingEnabled = true;
        frame.drawImage(bitmap, 0, 0, width, height);
        const pixels = frame.getImageData(0, 0, width, height).data;
        const gray = new Uint8Array(width * height);
        let covered = 0;
        for (let i = 0; i < gray.length; i += 1) {
          const at = i * 4;
          const value = Math.round((0.299 * pixels[at] + 0.587 * pixels[at + 1] + 0.114 * pixels[at + 2]) * pixels[at + 3] / 255);
          gray[i] = value;
          if (value >= 128) covered += 1;
        }
        return { gray, coverage: covered / gray.length };
      },
      close() {
        bitmap.close?.();
        if (frame) frame.canvas.width = 1;
      },
    };
  }

  async function spillLockMask(input, { width, height, scale = false, signal } = {}) {
    maskSize(width, height);
    if (width > 4096 || height > 4096 || width * height > 16_000_000) throw new Error('串色修复源图单边不能超过 4096 像素，总像素不能超过 1600 万。');
    let blob = input;
    if (typeof input === 'string' && input.startsWith('data:image/')) blob = await (await fetch(input)).blob();
    if (!(blob instanceof Blob) || !blob.size) throw new Error('请上传 PNG 保护蒙版。');
    if (blob.size > spillMaskBytes) throw new Error('保护蒙版不能超过 32 MB。');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    abortIfRequested(signal);
    const png = bytes.length >= 33 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
    if (!png) throw new Error('保护蒙版必须是 PNG 文件。');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const declared = { width: view.getUint32(16), height: view.getUint32(20) };
    if (!scale && (declared.width !== width || declared.height !== height)) {
      throw new Error(`保护蒙版是 ${declared.width}×${declared.height}，需要与源图同为 ${width}×${height}。`);
    }
    const passthrough = !scale && bytes[25] === 0 && [1, 8].includes(bytes[24]) && !pngHasChunk(bytes, 'acTL');
    // 原样上传时只在缩小的画面上估计覆盖率，转换时按原尺寸重编码。
    const preview = passthrough ? previewSize(width, height, 512) : { width, height };
    const decoded = await maskGray(new Blob([bytes], { type: 'image/png' }), preview.width, preview.height);
    try {
      if (!scale && (decoded.natural.width !== width || decoded.natural.height !== height)) {
        throw new Error(`保护蒙版是 ${decoded.natural.width}×${decoded.natural.height}，需要与源图同为 ${width}×${height}。`);
      }
      const { gray, coverage } = decoded.draw();
      abortIfRequested(signal);
      const dataUrl = passthrough ? await readBlob(new Blob([bytes], { type: 'image/png' }), 'readAsDataURL') : await writeMask(gray, { width, height }, false);
      return { dataUrl, width, height, coverage, converted: !passthrough };
    } finally {
      decoded.close();
    }
  }

  // UPdream：只走本机画布服务的 /api/updream/*，凭证留在本机 CLI。提交前必须先 prepare 拿到一次性确认凭证。
  const updreamRoutes = new Set(['status', 'projects', 'models', 'task', 'prepare', 'submit', 'upload']);
  class UpdreamError extends Error {
    constructor(message, status = 0, extra = {}) {
      super(message);
      this.status = status;
      Object.assign(this, extra);
    }
  }

  async function updreamCall(route, { query = null, body = null, signal, timeoutMs = 40_000 } = {}) {
    if (!updreamRoutes.has(route)) throw new UpdreamError('未知的 UPdream 接口。');
    const search = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== '')).toString() : '';
    const url = localCanvasUrl('/api/updream/' + route + (search === '?' ? '' : search), 'UPdream');
    const timeout = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await fetch(url, {
        method: body ? 'POST' : 'GET', cache: 'no-store', mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      signal?.throwIfAborted();
      throw new UpdreamError(timeout.aborted ? 'UPdream 请求超时。' : '本机 UPdream 接口暂时不可用。', 0, { network: true });
    }
    const result = await response.json().catch(() => null);
    signal?.throwIfAborted();
    if (!response.ok) {
      const message = typeof result?.error === 'string' && result.error ? result.error
        : response.status === 404 ? '当前画布服务不支持 UPdream，请更新后重启本机预览。' : `UPdream 请求失败（${response.status}）。`;
      throw new UpdreamError(message, response.status);
    }
    if (!isRecord(result)) throw new UpdreamError('UPdream 接口返回了无效内容。', 502);
    return result;
  }

  const updreamText = (value, limit = 200) => typeof value === 'string' ? value.slice(0, limit) : '';
  const updreamOption = (item) => {
    if (typeof item === 'string' || (Number.isFinite(item) && typeof item === 'number')) return { value: item, label: String(item) };
    if (isRecord(item) && (typeof item.value === 'string' || Number.isFinite(item.value))) {
      return { value: item.value, label: updreamText(item.label, 80) || String(item.value) };
    }
    return null;
  };
  const updreamOptions = (list) => Array.isArray(list) ? list.slice(0, 64).map(updreamOption).filter(Boolean) : [];

  // 生成方式 → [CLI 约束名, 默认图片 min, 默认图片 max]。视频编辑、视频续写属于视频工具，不在画布里提供。
  const updreamModes = Object.freeze({ t2v: ['text_to_video', 0, 0], i2v: ['image_to_video', 1, 1], firstlast: ['first_last_frame', 2, 2],
    multiframe: ['multi_frame', 3, 10], ref2v: ['reference_to_video', 0, 9] });
  function updreamLimit(row, mode) {
    const [name, min, max] = updreamModes[mode];
    const rule = isRecord(row.operation_constraints) && isRecord(row.operation_constraints[name]) ? row.operation_constraints[name] : {};
    const count = (value, fallback) => Number.isSafeInteger(value) && value >= 0 ? value : fallback;
    if (mode === 'firstlast') return { images: [2, 2], audios: [0, 0], total: 0 };
    return { images: [count(rule.images?.min, min), count(rule.images?.max, max)], audios: [count(rule.audios?.min, 0), count(rule.audios?.max, 0)],
      total: count(row.max_total_references, 0) };
  }

  function updreamOutputs(row) {
    const outputs = [];
    if (row.supports_transparency === true) {
      outputs.push({ value: 'transparent', label: '透明 PNG' });
      // 精细透明要把白底图当参考图改成黑底，所以模型至少要收一张参考图。
      if ((row.max_ref_images ?? 1) >= 1) outputs.push({ value: 'fine', label: '精细透明' });
    }
    if (Array.isArray(row.output_formats) && row.output_formats.includes('svg')) outputs.push({ value: 'svg', label: 'SVG' });
    return outputs.length ? [{ value: '', label: '默认' }, ...outputs] : [];
  }

  function updreamModel(row) {
    const strings = (list) => (Array.isArray(list) ? list : []).filter((item) => typeof item === 'string' && item && item.length <= 40).slice(0, 40);
    const range = (value, fallback) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && value[0] < value[1] ? [...value] : fallback;
    if (!isRecord(row) || typeof row.value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/u.test(row.value)) return null;
    const scalar = (value) => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? value : undefined;
    const integer = (value) => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
    return {
      value: row.value, label: updreamText(row.label, 80) || row.value,
      ratios: updreamOptions(row.ratios), defaultRatio: scalar(row.default_ratio),
      resolutions: updreamOptions(row.resolutions), defaultResolution: scalar(row.default_resolution),
      qualities: updreamOptions(row.qualities), defaultQuality: scalar(row.default_quality),
      aspectRatios: updreamOptions(row.aspect_ratios), defaultAspectRatio: scalar(row.default_aspect_ratio),
      durations: updreamOptions(row.durations).filter((item) => Number.isSafeInteger(item.value) && (item.value > 0 || item.value === -1)).map((item) => item.value === -1 ? { value: -1, label: '自动' } : item), defaultDuration: integer(row.default_duration),
      modes: updreamOptions(row.modes), defaultMode: scalar(row.default_mode),
      generateTypes: Array.isArray(row.generate_types) ? row.generate_types.filter((item) => Object.hasOwn(updreamModes, item)) : [],
      limits: Object.fromEntries(Object.keys(updreamModes).map((mode) => [mode, updreamLimit(row, mode)])),
      description: updreamText(row.description, 160), supportsImage: row.supports_image === true,
      formats: (Array.isArray(row.audio_formats) ? row.audio_formats : []).filter((item) => typeof item === 'string' && item !== 'pcm').slice(0, 12), defaultFormat: updreamText(row.default_format, 20),
      supportsVoice: row.supports_voice === true, emotions: strings(row.emotions), styles: strings(row.styles),
      speedRange: range(row.speed_range, [0.5, 2]), volRange: range(row.vol_range, [0.01, 10]), pitchRange: range(row.pitch_range, [-12, 12]),
      maxReferenceAudios: row.supports_reference_audio === true ? integer(row.max_reference_audios) ?? 0 : 0, supportsReferenceImage: row.supports_reference_image === true,
      supportsInstrumental: row.supports_instrumental === true,
      minDuration: integer(row.min_duration), maxDuration: integer(row.max_duration), maxLyricsLength: integer(row.max_lyrics_length),
      supportsAudio: row.supports_audio === true || row.supports_sound === true, defaultAudio: row.default_audio === true,
      maxRefImages: integer(row.max_ref_images), maxPromptLength: integer(row.max_prompt_length),
      // 只列平台目录写明支持的输出；都不支持时为空，界面不显示这一项。
      outputFormats: updreamOutputs(row),
    };
  }

  const updreamTypes = Object.freeze(['image', 'video', 'audio', 'music', 'text']);
  const updreamType = (value) => updreamTypes.includes(value) ? value : 'image';

  // 音频只读时长，不解码波形；读不到时长（例如 MIDI）也照样保留文件。
  function readAudio(blob, name) {
    return new Promise((done) => {
      const url = URL.createObjectURL(blob);
      const audio = new Audio();
      const finish = () => {
        clearTimeout(timer);
        const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
        audio.removeAttribute('src');
        URL.revokeObjectURL(url);
        done({ dataUrl: '', width: 0, height: 0, media: { kind: 'audio', name, mime: blob.type, duration, blob } });
      };
      const timer = setTimeout(finish, 6000);
      audio.preload = 'metadata';
      audio.onloadedmetadata = finish;
      audio.onerror = finish;
      audio.src = url;
    });
  }

  async function blobHasAlpha(blob) {
    try {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const frame = canvas.getContext('2d', { willReadFrequently: true });
      frame.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const { data } = frame.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 3; index < data.length; index += 4) if (data[index] < 250) return true;
    } catch { /* 读不到透明度时按不透明处理 */ }
    return false;
  }

  // UPdream 返回的 SVG：通过安全检查的保留矢量源；含画布不收的内容时只放 PNG 预览，原文件仍可用外链打开。
  async function readUpdreamSvg(blob, signal) {
    const source = (await blob.text()).replace(/^\uFEFF/u, '').replace(/<!DOCTYPE[^>[]*>/iu, '');
    abortIfRequested(signal);
    const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
    if (root?.localName !== 'svg' || root.namespaceURI !== svgNamespace) throw new UpdreamError('UPdream 返回的 SVG 无效。', 502);
    const box = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/u).map(Number);
    const length = (name) => /^\s*[\d.]+(?:px)?\s*$/iu.test(root.getAttribute(name) || '') ? parseFloat(root.getAttribute(name)) : 0;
    let [width, height] = [length('width') || box[2], length('height') || box[3]];
    if (!(width > 0 && height > 0)) [width, height] = [1024, 1024];
    const scale = Math.min(8192 / Math.max(width, height), Math.max(1, 1024 / Math.max(width, height)));
    [width, height] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
    if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${length('width') || width} ${length('height') || height}`);
    const text = new XMLSerializer().serializeToString(root);
    try { return await readSvgResponse(new Response(text), { width, height }, signal); }
    catch { abortIfRequested(signal); }
    root.setAttribute('width', String(width));
    root.setAttribute('height', String(height));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const fit = Math.min(1, 2048 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * fit));
      canvas.height = Math.max(1, Math.round(height * fit));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height, svgSource: '', svgPreviewOnly: true };
    } catch { throw new UpdreamError('浏览器无法预览这个 SVG，请用外链打开。', 502); }
    finally { URL.revokeObjectURL(url); }
  }

  const updream = Object.freeze({
    async status({ signal } = {}) {
      const result = await updreamCall('status', { signal, timeoutMs: 35_000 });
      return { installed: result.installed === true, authenticated: result.authenticated === true };
    },
    async projects({ team = '', page = 1, size = 50, signal } = {}) {
      const result = await updreamCall('projects', { query: { page, size, team }, signal });
      if (!Array.isArray(result.projects)) throw new UpdreamError('UPdream 没有返回项目清单。', 502);
      const projects = result.projects.filter((item) => isRecord(item) && /^[0-9]{1,24}$/u.test(item.project_id ?? ''))
        .map((item) => ({ id: item.project_id, name: updreamText(item.name, 120) || item.project_id,
          teamId: /^[0-9]{1,24}$/u.test(item.team_id ?? '') ? item.team_id : '', permission: updreamText(item.permission, 40) }));
      return { projects, total: Number.isSafeInteger(result.total) ? result.total : projects.length };
    },
    async catalogue(type, { signal } = {}) {
      const result = await updreamCall('models', { query: { type: updreamType(type) }, signal });
      if (!Array.isArray(result.models)) throw new UpdreamError('UPdream 没有返回模型目录。', 502);
      const voices = (Array.isArray(result.voices) ? result.voices : []).filter((item) => isRecord(item) && typeof item.voice_id === 'string' && item.voice_id)
        .map((item) => ({ id: item.voice_id.slice(0, 200), label: updreamText(item.label, 60) || item.voice_id.slice(0, 60),
          previewUrl: typeof item.previewUrl === 'string' && item.previewUrl.startsWith('https://') ? item.previewUrl : '' }));
      return { models: result.models.map(updreamModel).filter(Boolean), voices };
    },
    async models(type, options) {
      return (await updream.catalogue(type, options)).models;
    },
    // 把画布上的图片或音频传到 UPdream 项目素材，换回可当参考的地址。上传不扣积分，失败不自动重传。
    async upload(blob, { name = '', projectId, teamId = '' } = {}, { signal } = {}) {
      const query = new URLSearchParams({ project: projectId, name: String(name).slice(0, 120) || '画布素材' });
      if (teamId) query.set('team', teamId);
      const url = localCanvasUrl('/api/updream/upload?' + query, 'UPdream');
      const timeout = AbortSignal.timeout(200_000);
      let response;
      try {
        response = await fetch(url, { method: 'POST', cache: 'no-store', mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
          headers: { 'Content-Type': 'application/octet-stream' }, body: blob, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      } catch {
        signal?.throwIfAborted();
        throw new UpdreamError(timeout.aborted ? '上传素材超时。' : '本机 UPdream 接口暂时不可用。', 0, { network: true });
      }
      const result = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok) throw new UpdreamError(typeof result?.error === 'string' && result.error ? result.error : response.status === 404 ? '当前画布服务还不能上传素材，请重启本机预览。' : `上传素材失败（${response.status}）。`, response.status);
      if (typeof result?.url !== 'string' || !result.url.startsWith('https://')) throw new UpdreamError('UPdream 没有返回素材地址。', 502);
      return { url: result.url, type: result.type === 'audio' ? 'audio' : 'image', name: updreamText(result.name, 120) };
    },
    async prepare(draft, { signal } = {}) {
      const result = await updreamCall('prepare', { body: draft, signal, timeoutMs: 60_000 });
      if (typeof result.ticket !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(result.ticket) || !isRecord(result.request)) {
        throw new UpdreamError('UPdream 没有返回有效的确认凭证。', 502);
      }
      const credits = result.estimatedCredits;
      return {
        ticket: result.ticket,
        expiresIn: Number.isFinite(result.expiresIn) && result.expiresIn > 0 ? Math.min(result.expiresIn, 3600) : 300,
        estimatedCredits: typeof credits === 'number' && Number.isFinite(credits) && credits >= 0 ? credits : null,
        request: result.request,
      };
    },
    // 提交只发一次：网络中断、超时或 5xx 都视为「状态未确认」，前端不会自动重发。
    async submit(ticket, { signal } = {}) {
      let result;
      try {
        result = await updreamCall('submit', { body: { ticket, confirmed: true }, signal, timeoutMs: 75_000 });
      } catch (error) {
        if (error.network || error.status >= 500 || error.status === 0) error.unconfirmed = true;
        throw error;
      }
      if (typeof result.taskId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(result.taskId)) {
        throw new UpdreamError(`UPdream 未返回任务 ID，请先到项目核对。请求标识 ${ticket}。`, 502, { unconfirmed: true });
      }
      return { taskId: result.taskId, projectId: String(result.projectId ?? ''), teamId: String(result.teamId ?? ''),
        type: updreamType(result.type), idempotencyKey: typeof result.idempotencyKey === 'string' ? result.idempotencyKey : ticket };
    },
    async task({ taskId, projectId, teamId = '' }, { signal } = {}) {
      const result = await updreamCall('task', { query: { id: taskId, project: projectId, team: teamId }, signal });
      return {
        taskId: typeof result.taskId === 'string' ? result.taskId : taskId,
        status: typeof result.status === 'string' ? result.status.slice(0, 32) : '',
        resultText: updreamText(result.resultText, 200_000),
        resultUrls: Array.isArray(result.resultUrls) ? result.resultUrls.filter((url) => typeof url === 'string' && url.startsWith('https://')).slice(0, 16) : [],
      };
    },
    // 结果字节由本机服务按任务 ID 从 CLI 取得，前端不代理任何用户填写的地址。
    async result({ taskId, projectId, teamId = '', index = 0, type = 'image' }, { signal } = {}) {
      const query = new URLSearchParams({ id: taskId, project: projectId, index: String(index) });
      if (teamId) query.set('team', teamId);
      const url = localCanvasUrl('/api/updream/result?' + query, 'UPdream');
      const timeout = AbortSignal.timeout(180_000);
      let response;
      try {
        response = await fetch(url, { cache: 'no-store', mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      } catch {
        signal?.throwIfAborted();
        throw new UpdreamError('无法从本机服务载入 UPdream 结果。', 0, { network: true });
      }
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new UpdreamError(typeof result?.error === 'string' && result.error ? result.error
          : response.status === 404 ? '当前画布服务还不能载入 UPdream 结果。' : `载入 UPdream 结果失败（${response.status}）。`, response.status);
      }
      const mime = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      const declared = Number(response.headers.get('Content-Length'));
      if (declared > referenceFileLimit) throw new UpdreamError('UPdream 结果超过 128 MB，请用外链查看。', 413);
      let blob;
      try { blob = await response.blob(); } catch { signal?.throwIfAborted(); throw new UpdreamError('UPdream 结果传输中断。', 0, { network: true }); }
      abortIfRequested(signal);
      if (!blob.size) throw new UpdreamError('UPdream 结果为空。', 502);
      if (type === 'audio' || type === 'music') {
        if (!mime.startsWith('audio/')) throw new UpdreamError('UPdream 结果不是音频。', 502);
        const extension = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/mp4': 'm4a', 'audio/midi': 'mid' }[mime] || 'mp3';
        const media = await readAudio(blob.type === mime ? blob : blob.slice(0, blob.size, mime), `updream-${taskId}.${extension}`);
        abortIfRequested(signal);
        return { ...media, kind: 'audio' };
      }
      const video = mime.startsWith('video/') || (type === 'video' && !mime.startsWith('image/'));
      if (!video && !mime.startsWith('image/')) throw new UpdreamError('UPdream 结果不是图片或视频。', 502);
      if (mime === 'image/svg+xml') return { ...await readUpdreamSvg(blob, signal), kind: 'image' };
      const extension = video ? ({ 'video/webm': 'webm', 'video/quicktime': 'mov' }[mime] || 'mp4') : (mime.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const file = new File([blob], `updream-${taskId}.${extension}`, { type: mime || (video ? 'video/mp4' : 'image/png') });
      const media = await readReference(file);
      abortIfRequested(signal);
      return { ...media, kind: video ? 'video' : 'image', transparency: mime === 'image/png' && await blobHasAlpha(blob) ? 'native' : '' };
    },
  });

  // 放大到 8K / 16K（本机 Real-ESRGAN 超分，不调用模型）。原图留在本机，浏览器只拿预览和原图 id。
  // 后端超时按源图像素和设备给（GPU 最多 30 分钟、CPU 最多 45 分钟），前端多留 1 分钟。
  const upscaleTimeoutMs = 46 * 60_000;
  async function getLocalJson(path, service, { signal, timeoutMs = 10_000, method = 'GET' } = {}) {
    const url = localCanvasUrl(path, service);
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetch(url, { method, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    return { response, result: method === 'HEAD' ? null : await response.json().catch(() => null) };
  }

  async function upscaleStatus({ signal } = {}) {
    try {
      const { response, result } = await getLocalJson('/upscale/status', '放大', { signal });
      if (!response.ok || typeof result?.ready !== 'boolean') return { ready: false, reason: '当前画布服务不支持放大，请更新后重启本机预览。' };
      return { ready: result.ready, device: typeof result.device === 'string' ? result.device : '',
        reason: typeof result.reason === 'string' ? result.reason : '' };
    } catch {
      signal?.throwIfAborted();
      return { ready: false, reason: '本机画布服务暂时不可用。' };
    }
  }

  async function upscaleProgress({ signal } = {}) {
    try {
      const { response, result } = await getLocalJson('/upscale/progress', '放大', { signal, timeoutMs: 5_000 });
      if (!response.ok || typeof result?.running !== 'boolean') return null;
      return { running: result.running, progress: Number.isFinite(result.progress) ? Math.min(1, Math.max(0, result.progress)) : 0,
        elapsedSeconds: Number.isFinite(result.elapsedSeconds) ? result.elapsedSeconds : 0 };
    } catch {
      return null;
    }
  }

  async function upscaleImage({ source, width, height, previewSide = 3840 } = {}, { signal } = {}) {
    if (typeof source?.dataUrl !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,/u.test(source.dataUrl)) throw new Error('请选择一张 PNG、JPEG 或 WebP 位图。');
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new Error('放大目标尺寸无效。');
    const body = JSON.stringify({ version: 1, source: { dataUrl: source.dataUrl }, width, height, previewSide });
    const response = await postLocalText('/upscale', body, { signal, service: '放大', timeoutMs: upscaleTimeoutMs, contentType: 'application/json' });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : '放大失败，请重试。');
    const preview = result?.preview;
    if (!/^[0-9a-f]{32}$/u.test(result?.originalId || '') || typeof preview?.dataUrl !== 'string' || !preview.dataUrl.startsWith('data:image/png;base64,')) {
      throw new Error('放大接口返回了无效结果。');
    }
    abortIfRequested(signal);
    const image = await readImage(await (await fetch(preview.dataUrl)).blob());
    abortIfRequested(signal);
    return {
      ...image,
      original: { id: result.originalId, width: result.width, height: result.height, bytes: result.bytes, alpha: result.alpha === true },
      seconds: Number.isFinite(result.seconds) ? result.seconds : null,
      device: typeof result.device === 'string' ? result.device : '',
    };
  }

  function originalUrl(id, filename = '') {
    if (!/^[0-9a-f]{32}$/u.test(id)) throw new Error('原图编号无效。');
    const url = localCanvasUrl('/originals/' + id, '原图下载');
    if (filename) url.searchParams.set('download', filename);
    return url.href;
  }

  async function originalExists(id, { signal } = {}) {
    try {
      const { response } = await getLocalJson('/originals/' + id, '原图下载', { signal, method: 'HEAD' });
      return response.ok;
    } catch {
      signal?.throwIfAborted();
      return false;
    }
  }

  async function readTextDocument(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let encoding = 'utf-8';
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      if (text.includes('\0')) throw new Error();
      return textExcerpt(text);
    } catch {
      throw new Error('无法读取这份文本，请使用 UTF-8 或带 BOM 的 UTF-16 编码。');
    }
  }

  async function readDocument(file) {
    if (!(file instanceof Blob) || !file.size) throw new Error('文档文件为空。');
    if (file.size > textUploadLimit) throw new Error('单个文档最大支持 32 MiB。');
    const name = file.name;
    const ext = name?.match(/\.([a-z0-9]+)$/iu)?.[1]?.toLowerCase();
    const mime = textDocumentTypes.get(ext);
    if (!mime) throw new Error('请选择 TXT、Markdown、PDF 或 DOCX 文档。');
    const blob = file.slice(0, file.size, mime);
    if (mime.startsWith('text/')) return { name, mime, text: await readTextDocument(blob), blob };

    const signature = ext === 'pdf' ? [0x25, 0x50, 0x44, 0x46, 0x2d] : [0x50, 0x4b, 0x03, 0x04];
    const header = new Uint8Array(await blob.slice(0, signature.length).arrayBuffer());
    const damaged = '文档格式与扩展名不符，或文件已损坏。';
    if (!signature.every((byte, index) => header[index] === byte)) throw new Error(damaged);

    const response = await postLocalText(`/extract-document?ext=${ext}`, blob).catch(() => null);
    if ([400, 415, 422].includes(response?.status)) throw new Error(damaged);
    if (response?.status === 413) throw new Error('文档超过本机文字服务的大小限制。');
    const text = response?.ok ? await readLocalText(response).catch(() => '') : '';
    return { name, mime, text, blob };
  }

  async function readImageResponse(response, signal) {
    let blob;
    try {
      blob = await response.blob();
    } catch {
      abortIfRequested(signal);
      throw new Error('图片传输中断。');
    }
    abortIfRequested(signal);
    const image = await readImage(blob);
    abortIfRequested(signal);
    return image;
  }

  function safeSvgSource(source, width, height) {
    if (/<!DOCTYPE|<!ENTITY/iu.test(source)) throw new Error('SVG 包含不受支持的声明。');
    const root = new DOMParser().parseFromString(source,'image/svg+xml').documentElement;
    if (root?.localName!=='svg' || root.namespaceURI!==svgNamespace) throw new Error('生成接口未返回有效的 SVG。');

    for (const element of [root,...root.querySelectorAll('*')]) {
      if (element.namespaceURI!==svgNamespace || !svgElements.has(element.localName)) {
        throw new Error('SVG 结果包含不支持的内容。');
      }
      for (const attribute of element.attributes) {
        const key = attribute.localName.toLowerCase();
        const {value} = attribute;
        if (attribute.namespaceURI==='http://www.w3.org/2000/xmlns/') continue;
        const localHref = key==='href' && svgFragment.test(value);
        const gradientHref = localHref && ['linearGradient','radialGradient'].includes(element.localName);
        const localPaint = /^url\(#[A-Za-z_][\w.-]*\)$/iu.test(value.trim());
        if (key.startsWith('on') || key==='style' || (key==='href' && !gradientHref) ||
            (attribute.namespaceURI && !gradientHref) || (/(?:url\s*\(|\\)/iu.test(value) && !localPaint)) {
          throw new Error('SVG 结果包含外部资源或不支持的属性。');
        }
      }
    }
    if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox',`0 0 ${width} ${height}`);
    root.setAttribute('width',String(width));
    root.setAttribute('height',String(height));
    return new XMLSerializer().serializeToString(root);
  }

  async function readSvgResponse(response, output, signal) {
    const {width,height} = output;
    if (![width,height].every((side) => Number.isSafeInteger(side) && side>0 && side<=8192)) {
      throw new Error('SVG 输出尺寸无效。');
    }
    const content = await response.blob();
    abortIfRequested(signal);
    if (!content.size || content.size>svgSourceLimit) throw new Error('SVG 为空或超过 256 KiB。');
    const svgSource = safeSvgSource(await content.text(),width,height);
    const vector = new Blob([svgSource],{type:'image/svg+xml'});
    if (vector.size>svgSourceLimit) throw new Error('SVG 超过 256 KiB。');
    const url = URL.createObjectURL(vector);
    try {
      const image = new Image();
      image.src = url;
      try { await image.decode(); }
      catch { throw new Error('浏览器无法预览该 SVG。'); }
      abortIfRequested(signal);
      const scale = Math.min(1,2048/Math.max(width,height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(width*scale));
      canvas.height = Math.max(1,Math.round(height*scale));
      const frame = canvas.getContext('2d');
      if (!frame) throw new Error('无法建立 SVG 预览。');
      frame.drawImage(image,0,0,canvas.width,canvas.height);
      const preview = await new Promise((resolve) => canvas.toBlob(resolve,'image/png'));
      if (!preview) throw new Error('无法保存 SVG 的预览图。');
      abortIfRequested(signal);
      return {name:'结果.svg',svgSource,width,height,dataUrl:await readBlob(preview,'readAsDataURL')};
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function imageName(url) {
    const file = url.pathname.split('/').pop();
    if (!file) return '';
    try {
      return decodeURIComponent(file);
    } catch {
      return file;
    }
  }

  function abortIfRequested(signal) {
    if (signal?.aborted) throw new DOMException('生成已取消。', 'AbortError');
  }

  function httpUrl(value, base, errorMessage) {
    try {
      if (typeof value !== 'string' || !value.trim()) throw new Error();
      const url = base ? new URL(value, base) : new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
      return url;
    } catch {
      throw new Error(errorMessage);
    }
  }

  async function imageFromDataUrl(dataUrl, name) {
    const match = typeof dataUrl === 'string' && /^data:image\/[\w.+-]+;base64,([\s\S]+)$/i.exec(dataUrl);
    if (!match) throw new Error('图片数据无效。');
    let bytes;
    try {
      bytes = Uint8Array.from(atob(match[1]), (character) => character.charCodeAt(0));
    } catch {
      throw new Error('图片数据的 Base64 编码无效。');
    }
    const image = await readImage(new Blob([bytes]));
    return { ...image, name: name || image.name };
  }

  async function imageFromUrl(url, { name, signal, local } = {}) {
    let response;
    try {
      response = await fetch(url.href, {
        credentials: 'omit',
        mode: local ? 'same-origin' : 'cors',
        redirect: local ? 'error' : 'follow',
        referrerPolicy: 'no-referrer',
        signal,
      });
    } catch {
      abortIfRequested(signal);
      throw new Error(local ? '无法读取本地图片。' : '无法读取接口返回的图片，请检查图片地址及跨域权限。');
    }
    if (!response.ok) throw new Error(`图片读取失败（HTTP ${response.status}）。`);
    const image = await readImageResponse(response, signal);
    return { ...image, name: name || imageName(url) || image.name };
  }

  async function resolveImage(ref) {
    if (ref?.dataUrl) return imageFromDataUrl(ref.dataUrl, ref.name);
    let url;
    try {
      if (typeof ref?.url !== 'string' || !ref.url.trim()) throw new Error();
      url = new URL(ref.url, location.href);
      const sameOrigin = ['http:', 'https:'].includes(url.protocol) && url.origin === location.origin;
      const localFile = url.protocol === 'file:' && location.protocol === 'file:';
      if ((!sameOrigin && !localFile) || url.username || url.password) throw new Error();
    } catch {
      throw new Error('参考图需要内嵌图片数据或同源图片地址。');
    }
    return imageFromUrl(url, { name: ref.name, local: true });
  }

  function referenceExtension(name, mime) {
    const suffix = name?.match(/\.([a-z0-9]+)$/iu)?.[1]?.toLowerCase();
    return suffix && (documentFormats[suffix] || videoExtensions.includes(suffix))
      ? suffix : referenceExtensions[mime] || '';
  }

  async function convertDocument(file, ext) {
    const origin = new URL(location.href);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') {
      throw new Error('请在本机预览中打开这种格式。');
    }
    const url = new URL('/convert-media', origin);
    url.search = new URLSearchParams({ kind: 'image', ext });
    let response;
    try {
      response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
        body: file, mode: 'same-origin', credentials: 'omit', redirect: 'error',
        signal: AbortSignal.timeout(55_000),
      });
    } catch {
      throw new Error('无法连接本机素材转换服务。');
    }
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(typeof result?.error === 'string' ? result.error : '无法读取这种图片格式。');
    }
    return readImage(await response.blob());
  }

  async function readReference(file) {
    if (!(file instanceof Blob) || !file.size) throw new Error('素材文件为空。');
    if (file.size > referenceFileLimit) throw new Error('单个素材最大支持 128 MB。');
    if (CanvasMedia.isVideo(file)) return CanvasMedia.readVideo(file);
    const ext = referenceExtension(file.name, file.type);
    const format = documentFormats[ext];
    if (!format) return readImage(file);
    const localPreview = /^http:\/\/127\.0\.0\.1(?::\d+)?\//u.test(location.href);
    if (CanvasPsd.isPsd(file)) {
      try { return await CanvasPsd.read(file); }
      catch (error) {
        if (!localPreview) throw error;
      }
    } else if (!localPreview && ext !== 'psb') {
      try {
        const image = await readImage(file);
        return { ...image, media: { kind: 'document', format, name: image.name } };
      } catch { /* Native image decoders vary between browsers. */ }
    }
    const image = await convertDocument(file, ext);
    const name = file.name || '参考素材.' + ext;
    return { ...image, name, media: { kind: 'document', format, name } };
  }

  async function resolveReference(ref) {
    if (ref?.dataUrl) {
      const embedded = /^data:((?:image|video|application)\/[\w.+-]+);base64,([\s\S]+)$/iu.exec(ref.dataUrl);
      const ext = embedded && referenceExtension(ref.fileName || ref.name, embedded[1]);
      if (!ext) return resolveImage(ref);
      if (embedded[2].length > Math.ceil(referenceFileLimit / 3) * 4) throw new Error('单个素材最大支持 128 MB。');
      const bytes = Uint8Array.from(atob(embedded[2]), (character) => character.charCodeAt(0));
      const source = new File([bytes], ref.fileName || '参考素材.' + ext, { type: embedded[1] });
      const media = await readReference(source);
      return { ...media, name: ref.name || media.name };
    }
    if (ref?.url) {
      const url = new URL(ref.url, location.href);
      const ext = referenceExtension(url.pathname, '');
      if (ext && url.origin === location.origin && /^https?:$/u.test(url.protocol) && !url.username && !url.password) {
        const response = await fetch(url, { mode: 'same-origin', credentials: 'omit', redirect: 'error' });
        if (!response.ok) throw new Error('本机素材读取失败。');
        const blob = await response.blob();
        const media = await readReference(new File([blob], ref.fileName || imageName(url), { type: blob.type }));
        return { ...media, name: ref.name || media.name };
      }
    }
    return resolveImage(ref);
  }

  // K5: generation requests time out (default 180 s) and can be cancelled by the caller.
  const runtimeConfig = { generationTimeoutMs: 180_000 };

  function configure(options = {}) {
    const ms = options.generationTimeoutMs;
    if (Number.isFinite(ms) && ms > 0) runtimeConfig.generationTimeoutMs = ms;
    return { ...runtimeConfig };
  }

  // 本机 SVG 由 Codex 手写，后端最多等 300 秒；前端多留 30 秒，避免前端先放弃而后端还在画。
  const svgTimeoutMs = 330_000;

  async function execute(endpoint, job, { signal, timeoutMs = runtimeConfig.generationTimeoutMs } = {}) {
    abortIfRequested(signal);
    if (job?.output?.format === 'svg' && Number.isFinite(timeoutMs) && timeoutMs > 0) timeoutMs = Math.max(timeoutMs, svgTimeoutMs);
    const controller = new AbortController();
    const forward = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', forward, { once: true });
    const timer = Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => controller.abort(new DOMException('生成超时。', 'TimeoutError')), timeoutMs) : undefined;
    try {
      return await executeRequest(endpoint, job, controller.signal);
    } catch (error) {
      if (!signal?.aborted && controller.signal.aborted) {
        throw new Error(`生成超时（超过 ${Math.ceil(timeoutMs / 1000)} 秒没有返回），可以重试。`);
      }
      if (signal?.aborted && error?.name !== 'AbortError') throw new DOMException('生成已取消。', 'AbortError');
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forward);
    }
  }

  async function generateVariants(endpoint, job, { count = job?.variants ?? 1, signal, onEach } = {}) {
    if (!Number.isInteger(count) || count < 1 || count > 4) throw new Error('生成数量应为 1 至 4 张。');
    const results = [];
    for (let index = 0; index < count; index += 1) {
      abortIfRequested(signal);
      let outcome;
      try {
        outcome = await execute(endpoint, job, { signal });
      } catch (error) {
        outcome = typeof error?.message === 'string' && /\p{Script=Han}/u.test(error.message)
          ? error : new Error('生成失败，请检查生成接口后重试。', { cause: error });
      }
      abortIfRequested(signal);
      results.push(outcome);
      onEach?.(index, outcome);
    }
    return results;
  }

  function layerCanvas(width, height, options) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
      throw new Error('图层宽高必须是正整数像素。');
    }
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : globalThis.document?.createElement('canvas');
    if (!canvas) throw new Error('当前环境不支持画布图层处理。');
    canvas.width = width;
    canvas.height = height;
    const frame = canvas.getContext('2d', options);
    if (!frame) throw new Error('无法创建图层画布。');
    return frame;
  }

  async function layerPng(frame) {
    const { canvas } = frame;
    try {
      const dataUrl = typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png')
        : await readBlob(await canvas.convertToBlob({ type: 'image/png' }), 'readAsDataURL');
      if (dataUrl.startsWith('data:image/png;base64,')) return dataUrl;
    } catch { /* Present a readable error if the browser cannot encode the canvas. */ }
    throw new Error('无法将图层画布保存为 PNG。');
  }

  async function layerBitmap(dataUrl) {
    if (typeof dataUrl !== 'string' || !/^data:image\/[\w.+-]+(?:;[^,]*)?,\S/iu.test(dataUrl)) {
      throw new Error('图层图片数据无效。');
    }
    try {
      return await previewBitmap(dataUrl);
    } catch {
      throw new Error('无法解码图层图片，请检查图片格式。');
    }
  }

  async function drawLayer(frame, dataUrl, signal) {
    const image = await layerBitmap(dataUrl);
    try {
      abortIfRequested(signal);
      frame.drawImage(image, 0, 0, frame.canvas.width, frame.canvas.height);
    } catch (error) {
      abortIfRequested(signal);
      throw new Error('无法将图片绘制到图层画布。', { cause: error });
    } finally {
      image.close?.();
    }
  }

  async function generateLayer(endpoint, job, signal) {
    const image = await execute(endpoint, job, { signal });
    abortIfRequested(signal);
    const { width, height } = job.output;
    if (image.width === width && image.height === height) return { dataUrl: image.dataUrl };
    const frame = layerCanvas(width, height);
    frame.imageSmoothingQuality = 'high';
    await drawLayer(frame, image.dataUrl, signal);
    return { dataUrl: await layerPng(frame) };
  }

  async function splitLayers(endpoint, request, { signal, onEach } = {}) {
    abortIfRequested(signal);
    const { source, layers, instruction } = request ?? {};
    if (typeof source?.dataUrl !== 'string' || !previewRaster.test(source.dataUrl)) throw new Error('请选择有效的原图。');
    const { width, height } = source;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
        || width > 8192 || height > 8192 || width * height > 32_000_000) {
      throw new Error('原图宽高必须是 1 至 8192 的整数，且最多 3200 万像素。');
    }
    if (!Array.isArray(layers) || !layers.length || layers.length > 12
        || !Array.from(layers).every((layer) => typeof layer?.id === 'string' && layer.id.trim()
          && typeof layer.name === 'string' && layer.name.trim())
        || new Set(layers.map((layer) => layer.id)).size !== layers.length) {
      throw new Error('拆分图层的编号或名称无效，最多可拆分 12 层。');
    }

    const name = (typeof source.name === 'string' && source.name.trim().replace(/\s+/gu, ' ').slice(0, 120)) || '原图';
    const note = typeof instruction === 'string' ? instruction.trim() : '';
    const results = [];
    for (const layer of layers) {
      abortIfRequested(signal);
      const subject = `只保留参考图 @${name} 的「${layer.name}」图层，其余区域全部透明（Alpha 为 0）。补全该部位被遮挡的部分，保持原图画风、比例与像素位置。画布尺寸保持 ${width} × ${height} 像素，输出透明 PNG。`;
      const job = {
        version: 1, type: 'layers', layerId: layer.id, variants: 1,
        nodeName: layer.name, fields: { subject },
        output: { width, height, ratio: 'custom', format: 'png', background: 'transparent' },
        references: [{ name, role: '角色参考', dataUrl: source.dataUrl, width, height }],
        prompt: note ? `${subject}\n拆分说明（仅用于理解当前图层）：${note}` : subject,
      };
      let onAbort;
      let outcome;
      try {
        const cancelled = signal && new Promise((_, reject) => {
          onAbort = () => reject(new DOMException('生成已取消。', 'AbortError'));
          signal.addEventListener('abort', onAbort, { once: true });
        });
        const work = generateLayer(endpoint, job, signal);
        outcome = await (cancelled ? Promise.race([work, cancelled]) : work);
      } catch (error) {
        abortIfRequested(signal);
        outcome = typeof error?.message === 'string' && /\p{Script=Han}/u.test(error.message)
          ? error : new Error('图层生成失败，请检查生成接口后重试。', { cause: error });
      } finally {
        if (onAbort) signal.removeEventListener('abort', onAbort);
      }
      abortIfRequested(signal);
      results.push(outcome);
      onEach?.(layer.id, outcome);
    }
    abortIfRequested(signal);
    return results;
  }

  // Match Graph's palette when Runtime is loaded on its own.
  const defaultPartColors = globalThis.CanvasGraph?.partColors ?? ['#6699ff', '#ffee00', '#334400', '#ff1166', '#44ddee', '#115599',
    '#559900', '#ffbbff', '#660088', '#007777', '#dd11ff', '#55ffaa'];
  const otherLayerId = 'other';
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const rgbHex = (hex) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  const hexRgb = (color) => '#' + color.map((channel) => channel.toString(16).padStart(2, '0')).join('');

  function maskSize(width, height) {
    if (![width, height].every((side) => Number.isInteger(side) && side >= 1 && side <= 8192)
        || width * height > 32_000_000) throw new Error('原图宽高必须是 1 至 8192 的整数，且最多 3200 万像素。');
    return { width, height };
  }

  async function imagePixels(source, { signal, thumbnail, maxSide, maxPixels } = {}) {
    abortIfRequested(signal);
    const dataUrl = typeof source === 'string' ? source : source?.dataUrl;
    const bitmap = await layerBitmap(dataUrl);
    let frame;
    try {
      abortIfRequested(signal);
      const naturalWidth = bitmap.naturalWidth ?? bitmap.width;
      const naturalHeight = bitmap.naturalHeight ?? bitmap.height;
      if ((maxSide && Math.max(naturalWidth,naturalHeight)>maxSide) || (maxPixels && naturalWidth*naturalHeight>maxPixels)) {
        throw new Error('请先制作等比工作副本（长边最多 4096 像素，总计最多 829 万像素）。');
      }
      const size = thumbnail ? previewSize(naturalWidth, naturalHeight, thumbnail)
        : maskSize(source?.width ?? naturalWidth, source?.height ?? naturalHeight);
      const { width, height } = size;
      frame = layerCanvas(width, height, { willReadFrequently: true });
      frame.imageSmoothingEnabled = Boolean(thumbnail);
      frame.drawImage(bitmap, 0, 0, width, height);
      return { width, height, pixels: frame.getImageData(0, 0, width, height).data };
    } catch (error) {
      abortIfRequested(signal);
      throw layerError(error, '无法读取图层图片的像素。');
    } finally {
      bitmap.close?.();
      if (frame) frame.canvas.width = 1;
    }
  }

  function layerError(error, message) {
    return typeof error?.message === 'string' && /\p{Script=Han}/u.test(error.message)
      ? error : new Error(message, { cause: error });
  }

  async function pixelPng(width, height, pixels) {
    const frame = layerCanvas(width, height);
    try {
      const data = frame.createImageData(width, height);
      data.data.set(pixels);
      frame.putImageData(data, 0, 0);
      return await layerPng(frame);
    } finally {
      frame.canvas.width = 1;
    }
  }

  function maskMetadata(bytes, width, height, segments) {
    Object.defineProperties(bytes, {
      width: { value: width, configurable: true },
      height: { value: height, configurable: true },
      segments: { value: segments, configurable: true },
    });
    return bytes;
  }

  function maskDimensions(bytes, options = {}) {
    const { width, height } = maskSize(options.width ?? bytes?.width, options.height ?? bytes?.height);
    if (!(bytes instanceof Uint8Array) || bytes.length !== width * height) throw new Error('蒙版尺寸与原图不符。');
    return { width, height };
  }

  function emptyLabelMap(width, height, segments) {
    maskSize(width, height);
    return maskMetadata(new Uint8Array(width * height), width, height, segments);
  }

  const pngCrcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit += 1) value = value >>> 1 ^ (value & 1 ? 0xedb88320 : 0);
    return value;
  });

  function pngChunk(name, data) {
    const result = new Uint8Array(data.length + 12);
    const view = new DataView(result.buffer);
    view.setUint32(0, data.length);
    result.set(new TextEncoder().encode(name), 4);
    result.set(data, 8);
    let crc = -1;
    for (let i = 4; i < result.length - 4; i += 1) crc = crc >>> 8 ^ pngCrcTable[(crc ^ result[i]) & 255];
    view.setUint32(result.length - 4, ~crc);
    return result;
  }

  async function writeMask(bytes, options, binary) {
    const { width, height } = maskDimensions(bytes, options);
    const rows = new Uint8Array((width + 1) * height);
    for (let y = 0; y < height; y += 1) rows.set(bytes.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
    if (binary) for (let i = 0; i < rows.length; i += 1) if (rows[i]) rows[i] = 255;
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    header[8] = 8;
    try {
      const compressed = await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
      const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', header), pngChunk('IDAT', new Uint8Array(compressed)), pngChunk('IEND', new Uint8Array())],
      { type: 'image/png' });
      return await readBlob(png, 'readAsDataURL');
    } catch (error) {
      throw new Error('无法保存灰度 PNG 蒙版。', { cause: error });
    }
  }

  async function readGrayPng(value, size) {
    const decoded=atob(value.slice('data:image/png;base64,'.length));
    const bytes=Uint8Array.from(decoded,(character) => character.charCodeAt(0));
    if (bytes.length<33 || bytes[24]!==8 || bytes[25]!==0 || bytes[28]!==0) return null;
    const header=new DataView(bytes.buffer);
    if (header.getUint32(0)!==0x89504e47 || header.getUint32(4)!==0x0d0a1a0a || header.getUint32(12)!==0x49484452) {
      throw new Error('无法读取灰度 PNG 蒙版。');
    }
    const {width,height}=maskSize(header.getUint32(16),header.getUint32(20));
    if (size.width!==undefined && (width!==size.width || height!==size.height)) throw new Error('蒙版尺寸与原图不符。');
    const chunks=[];
    let end=false;
    for (let i=8;i+12<=bytes.length;) {
      const length=header.getUint32(i), tag=header.getUint32(i+4);
      if (i+length+12>bytes.length) throw new Error('灰度 PNG 蒙版不完整。');
      if (tag===0x49444154) chunks.push(bytes.subarray(i+8,i+8+length));
      if (tag===0x74524e53 || tag===0x6163544c || tag===0x65584966) return null; // Transparency, frames or orientation use the bitmap decoder.
      if (tag===0x49454e44) { end=true; break; }
      i+=length+12;
    }
    if (!end || !chunks.length) throw new Error('灰度 PNG 蒙版不完整。');
    const scan=new Uint8Array((width+1)*height);
    const reader=new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    let offset=0;
    try {
      while (true) {
        const next=await reader.read();
        if (next.done) break;
        if (next.value.length>scan.length-offset) throw new Error('灰度 PNG 的像素数与尺寸不符。');
        scan.set(next.value,offset);
        offset+=next.value.length;
      }
    } finally { await reader.cancel(); }
    if (offset!==scan.length) throw new Error('灰度 PNG 的像素数与尺寸不符。');
    const pixels=emptyLabelMap(width,height);
    for (let y=0;y<height;y++) {
      const row=y*(width+1), filter=scan[row];
      if (filter>4) throw new Error('灰度 PNG 的滤波格式无效。');
      for (let x=0;x<width;x++) {
        const i=y*width+x, left=x?pixels[i-1]:0, above=y?pixels[i-width]:0, corner=x && y?pixels[i-width-1]:0;
        let predictor=0;
        if (filter===1) predictor=left;
        if (filter===2) predictor=above;
        if (filter===3) predictor=(left+above)>>1;
        if (filter===4) {
          const p=left+above-corner;
          const a=Math.abs(p-left),b=Math.abs(p-above),c=Math.abs(p-corner);
          predictor=a<=b && a<=c?left:b<=c?above:corner;
        }
        pixels[i]=scan[row+x+1]+predictor;
      }
    }
    return pixels;
  }

  async function readMask(value, size = {}, binary = false) {
    if (value instanceof Uint8Array) {
      const { width, height } = maskDimensions(value, size);
      return maskMetadata(value, width, height, value.segments);
    }
    if (typeof value !== 'string' || !value.startsWith('data:image/png;base64,')) throw new Error('蒙版必须是灰度 PNG。');
    if (typeof DecompressionStream==='function') {
      const gray=await readGrayPng(value,size);
      if (gray) {
        if (binary) for (let i=0;i<gray.length;i++) if (gray[i]) gray[i]=255;
        return gray;
      }
    }
    const { width, height, pixels } = await imagePixels(value, size);
    if (size.width !== undefined && (width !== size.width || height !== size.height)) throw new Error('蒙版尺寸与原图不符。');
    const result = emptyLabelMap(width, height);
    for (let i = 0; i < result.length; i += 1) {
      const red = pixels[4 * i];
      if (red !== pixels[4 * i + 1] || red !== pixels[4 * i + 2] || pixels[4 * i + 3] !== 255) {
        throw new Error('蒙版必须为不透明的灰度 PNG。');
      }
      result[i] = binary && red ? 255 : red;
    }
    return result;
  }

  const encodeLabelMap = (bytes, options) => writeMask(bytes, options, false);
  const encodeFillMask = (bytes, options) => writeMask(bytes, options, true);
  const decodeLabelMap = (value, options) => readMask(value, options);
  const decodeFillMask = (value, options) => readMask(value, options, true);

  const partRules = {
    backHair: [/^(?:后发|后髮|后面的头发|后头发|back hair|rear hair)$/iu,
      '头部后方、脸颊或肩背后面的可见发丝和发束，沿实际发际与轮廓分区，排除覆盖额头或脸颊前方的前发。'],
    body: [/^(?:身体|躯干|腿|大腿|小腿|脚|body|torso|legs?|feet)$/iu,
      '裸露的躯干、颈部与两条腿的皮肤，包括露出的大腿、小腿和裸足。两腿用同一规则；衣物、袜鞋、手臂和脸部归各自部位。'],
    clothes: [/^(?:衣服|衣物|服装|衣装|袜子|鞋子|衣着|clothes|clothing|outfit|socks?|shoes?)$/iu,
      '所有可见服装，包括袖子、手套、裙裤、袜子、长筒袜及鞋子。沿布料与裸露皮肤的实际交界分区。'],
    arms: [/^(?:手臂|上臂|前臂|手|臂|arms?|hands?)$/iu,
      '两侧从肩部到手指之间可见的裸露手臂，包含上臂、肘、前臂、手腕、手掌及手指；袖子、手套归衣服。'],
    face: [/^(?:脸|臉|脸部|面部|五官底色|face|facial skin)$/iu,
      '从发际线到下颌的可见脸部皮肤及两耳，包含额头、太阳穴、脸颊、鼻和下巴。沿真实发际线和露肤边缘分区，排除头发、颈部和图例中单列的五官。'],
    eyes: [/^(?:眼|眼睛|眼部|眼白|巩膜|eye(?:s| whites?)?|sclera)$/iu,
      '眼睑轮廓内可见的眼白区域，紧贴虹膜外缘，排除单列的虹膜、瞳孔、眉毛、睫毛及眼周皮肤。'],
    pupils: [/^(?:瞳|眼瞳|眼瞳孔|瞳孔|虹膜|眼球高光|瞳孔[/／、和]虹膜|pupils?|iris|irises)$/iu,
      '双眼可见的虹膜、中央瞳孔和内部高光，沿虹膜外缘分区，排除眼白和眼睑。'],
    eyelids: [/^(?:[上下]?(?:眼睑|眼皮|睫毛)|eyelids?|eyelashes|lashes)$/iu,
      '按名称标出指定眼睑、眼皮或睫毛的可见轮廓，沿眼部边缘分区，排除眼白及虹膜。'],
    brows: [/^(?:眉|眼眉|眉毛|眉部|(?:eye)?brows?)$/iu,
      '眉毛的可见轮廓，包含细窄的眉尾，排除刘海、眼睑和皮肤。'],
    mouth: [/^(?:嘴|嘴巴|嘴唇|嘴部|口|唇|唇部|mouth|lips?)$/iu,
      '可见上下唇及唇间区域，包含露出的牙齿和舌头，闭口时也标出可见唇线，排除周围皮肤。'],
    frontHair: [/^(?:前发|前髮|刘海|瀏海|前额发|额发|front hair|bangs|fringe)$/iu,
      '覆盖额头、眉眼或落在脸颊前方的可见发束及刘海，紧贴遮挡轮廓，发束间露出的皮肤归脸。'],
    accessories: [/^(?:配饰|饰品|饰物|首饰|装饰|发饰|耳饰|耳环|项链|眼镜|帽子|accessor(?:y|ies)|jewell?ery|earrings?|glasses)$/iu,
      '可见独立饰品，例如发饰、眼镜、耳饰、项链及手持装饰。沿饰品本身轮廓分区，排除附着处的头发、皮肤及布料。'],
    appendages: [/^(?:翅膀[/／、]尾巴[/／、]角|翅膀|尾巴|角|犄角|wings?|tails?|horns?)$/iu,
      '所有露出的翅膀（含翼膜）、尾巴和角，沿各自轮廓分区。被其他部位挡住的部分留给实际遮挡物。'],
    background: [/^(?:背景|background)$/iu, '参考图中已存在的场景背景，边界沿主体外轮廓，排除主体、前景部位和透明留白。'],
    subject: [/^(?:主体|subject)$/iu, '图中的主要人物或物体及所带部件，沿可见轮廓分区，排除单列的背景及其他部位。'],
    text: [/^(?:文字|文本|text)$/iu, '参考图中已存在的文字笔画区域，排除笔画间空白，按图例标色。'],
  };
  const facialDetails = new Set(['eyes', 'pupils', 'eyelids', 'brows', 'mouth']);
  const facialParts = new Set(['face', ...facialDetails]);

  function partKind(name) {
    const base = name.toLowerCase().replace(/^(?:[左右双兩两](?:侧|側)?|(?:left|right)\s+)/u, '')
      .replace(/\s*[（(](?:左|右|left|right)[）)]$/u, '');
    return Object.keys(partRules).find((kind) => partRules[kind][0].test(base));
  }

  function partLegend(parts) {
    if (!Array.isArray(parts) || !parts.length || parts.length > 12) throw new Error('请选择 1 至 12 个要标注的部位。');
    const ids = new Set(), indices = new Set(), colors = new Set(['#000000', '#ffffff']);
    return Array.from(parts, (part, order) => {
      const { id, name, index = order + 1 } = part ?? {};
      if (typeof id !== 'string' || !id.trim() || id === otherLayerId || ids.has(id)
          || typeof name !== 'string' || !name.trim() || !Number.isInteger(index) || index < 1 || index > 255 || indices.has(index)) {
        throw new Error('部位名称或编号无效。');
      }
      ids.add(id);
      indices.add(index);
      let color = typeof part.color === 'string' && /^#[0-9a-f]{6}$/iu.test(part.color) ? part.color.toLowerCase() : '';
      if (!color || colors.has(color)) color = defaultPartColors.find((candidate) => !colors.has(candidate));
      colors.add(color);
      return { id, index, name: name.trim(), color, kind: partKind(name.trim()) };
    });
  }

  async function abortableLayer(work, signal) {
    abortIfRequested(signal);
    let cancel;
    const aborted = signal && new Promise((_, reject) => {
      cancel = () => reject(new DOMException('图层处理已取消。', 'AbortError'));
      signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      const pending = work();
      const result = await (aborted ? Promise.race([pending, aborted]) : pending);
      abortIfRequested(signal);
      return result;
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
    }
  }

  function partMapSource(source) {
    if (typeof source?.dataUrl !== 'string' || !previewRaster.test(source.dataUrl)) throw new Error('请选择有效的原图。');
    return maskSize(source.width, source.height);
  }

  async function submitPartMap(endpoint, source, parts, { signal, execute: run = execute } = {}, faceOnly = false) {
    abortIfRequested(signal);
    const { width, height } = partMapSource(source);
    const legend = parts.map(({ name, color }) => `${name} = ${color}`).join('；');
    const rules = parts.map(({ name, kind }) => `${name}：${partRules[kind]?.[1] ?? '按部位名称标出原图对应的可见区域，以与相邻部位的遮挡边界为界。'}`).join('\n');
    const name = typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 120) : '原图';
    const scope = faceOnly ? '只标注这张放大裁片中可见的脸和五官，头发、躯干及裁片留白均填纯白。' : '';
    const subject = `将参考图 @${name} 转为纯色部位分区图。${scope}严格使用图例颜色：${legend}；没有单列的背景和所有未认领像素填纯白 #ffffff。\n`
      + `部位定义与边界规则：\n${rules}\n按实际遮挡分区，每像素只有一个归属；优先标出露出的眼睛、虹膜、眉尾和嘴唇等细小轮廓。纯平涂，色块内颜色恒定，无描边、无阴影、无纹理、无渐变、无图例文字。保持原图构图、画布、像素位置、尺寸和比例。禁止移动、缩放、裁切或重画构图。`;
    const job = {
      version: 1, type: 'generate', variants: 1, nodeName: '部位分区图', fields: { subject }, prompt: subject,
      output: { width, height, ratio: 'custom', format: 'png', background: 'opaque' },
      references: [{ name, role: '角色参考', dataUrl: source.dataUrl, width, height }],
    };
    try {
      const image = await abortableLayer(() => run(endpoint, job, { signal }), signal);
      if (!previewRaster.test(image?.dataUrl ?? '')) throw new Error('没有取得有效的部位分区图。');
      return image.dataUrl;
    } catch (error) {
      abortIfRequested(signal);
      throw layerError(error, '部位分区图生成失败，请重试。');
    }
  }

  async function requestPartMap(endpoint, request, options) {
    abortIfRequested(options?.signal);
    return submitPartMap(endpoint, request?.source, partLegend(request?.parts), options);
  }

  function pixelDifference(pixels, i, j) {
    i *= 4;
    j *= 4;
    const alpha = Math.min(pixels[i + 3], pixels[j + 3]) / 255;
    return Math.max(Math.abs(pixels[i + 3] - pixels[j + 3]),
      alpha * Math.abs(pixels[i] - pixels[j]), alpha * Math.abs(pixels[i + 1] - pixels[j + 1]),
      alpha * Math.abs(pixels[i + 2] - pixels[j + 2]));
  }

  // Build connected tiles by seeding both sides of strong image edges independently.
  function segmentPixels({ width, height, pixels }) {
    const side = clamp(Math.round(Math.min(width, height) / 32), 8, 32);
    const segments = new Int32Array(width * height).fill(-1);
    const queue = new Int32Array(side * side);
    let count = 0;
    for (let top = 0; top < height; top += side) {
      const bottom = Math.min(height, top + side);
      for (let left = 0; left < width; left += side) {
        const right = Math.min(width, left + side);
        for (let y = top; y < bottom; y += 1) {
          for (let x = left; x < right; x += 1) {
            const start = y * width + x;
            if (segments[start] >= 0) continue;
            queue[0] = start;
            segments[start] = count;
            let end = 1;
            for (let step = 0; step < end; step += 1) {
              const i = queue[step], column = i % width, row = (i - column) / width;
              const visit = (j) => {
                if (segments[j] < 0 && pixelDifference(pixels, i, j) <= 25
                    && pixelDifference(pixels, start, j) <= 60) {
                  segments[j] = count;
                  queue[end++] = j;
                }
              };
              if (column > left) visit(i - 1);
              if (column + 1 < right) visit(i + 1);
              if (row > top) visit(i - width);
              if (row + 1 < bottom) visit(i + width);
            }
            count += 1;
          }
        }
      }
    }
    maskMetadata(segments, width, height);
    return { segments, count };
  }

  const segmentCache = new WeakMap();
  async function superpixels(source) {
    const previous = isRecord(source) && segmentCache.get(source);
    if (previous && previous.dataUrl === source.dataUrl && previous.width === source.width && previous.height === source.height) {
      return previous.result;
    }
    const result = segmentPixels(await imagePixels(source));
    if (isRecord(source)) segmentCache.set(source, { dataUrl: source.dataUrl, width: source.width, height: source.height, result });
    return result;
  }

  function quantizedLabels(pixels, parts) {
    // Accept the previous black matte as well as white. Neither is a part.
    const palette = [{ index: 0, color: '#ffffff' }, { index: 0, color: '#000000' }, ...parts]
      .map(({ index, color }) => ({ index, lab: rgbLab(rgbHex(color), 0) }));
    const labels = new Uint8Array(pixels.length / 4);
    const recent = new Map();
    for (let i = 0; i < labels.length; i += 1) {
      const offset = 4 * i;
      if (pixels[offset + 3] < 128) continue;
      const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2];
      const key = (r << 16) | (g << 8) | b;
      if (recent.has(key)) { labels[i] = recent.get(key); continue; }
      const [light, a, bLab] = rgbLab(pixels, offset);
      let distance = Infinity, label = 0;
      for (const { lab, index } of palette) {
        const error = (light - lab[0]) ** 2 + (a - lab[1]) ** 2 + (bLab - lab[2]) ** 2;
        if (error < distance) { distance = error; label = index; }
      }
      labels[i] = label;
      if (recent.size < 8192) recent.set(key, label);
    }
    return labels;
  }

  function registerPartMap(labels, mapWidth, mapHeight, original) {
    const { width, height, pixels } = original;
    const edges = [new Float32Array(width * height), new Float32Array(width * height)];
    const boundary = [];
    const mapAt = (x, y) => labels[Math.floor((y + 0.5) * mapHeight / height) * mapWidth
      + Math.floor((x + 0.5) * mapWidth / width)];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x, label = mapAt(x, y);
        if (x) {
          edges[0][i] = Math.min(1, pixelDifference(pixels, i, i - 1) / 50);
          if (label !== mapAt(x - 1, y)) boundary.push([x, y, 0]);
        }
        if (y) {
          edges[1][i] = Math.min(1, pixelDifference(pixels, i, i - width) / 50);
          if (label !== mapAt(x, y - 1)) boundary.push([x, y, 1]);
        }
      }
    }
    const centerX = width / 2, centerY = height / 2;
    const stride = Math.max(1, Math.ceil(boundary.length / 480));
    const samples = boundary.filter((_, i) => i % stride === 0);
    const edgeAt = (edge, x, y) => {
      const left = Math.floor(x), top = Math.floor(y);
      const at = (column, row) => column >= 0 && column < width && row >= 0 && row < height ? edge[row * width + column] : 0;
      const u = x - left, v = y - top;
      return (1 - v) * ((1 - u) * at(left, top) + u * at(left + 1, top))
        + v * ((1 - u) * at(left, top + 1) + u * at(left + 1, top + 1));
    };
    const score = ([sx, sy, dx, dy]) => {
      let total = 0;
      for (const [x, y, axis] of samples) {
        const a = (x - centerX - dx) / sx + centerX;
        const b = (y - centerY - dy) / sy + centerY;
        const edge = edges[axis];
        total += Math.max(edgeAt(edge, a, b), 0.68 * edgeAt(edge, a + (axis === 0), b + (axis === 1)),
          0.68 * edgeAt(edge, a - (axis === 0), b - (axis === 1)));
      }
      return total / samples.length - 0.07 * (Math.abs(sx - 1) + Math.abs(sy - 1)
        + Math.abs(dx) / width + Math.abs(dy) / height);
    };
    let best = [1, 1, 0, 0];
    if (!samples.length) return best;
    let bestScore = score(best);
    const tryFit = (fit) => {
      if (fit[0] < 0.7 || fit[0] > 1.3 || fit[1] < 0.7 || fit[1] > 1.3
          || Math.abs(fit[2]) > width * 0.2 || Math.abs(fit[3]) > height * 0.2) return;
      const result = score(fit);
      if (result > bestScore + 1e-7) { bestScore = result; best = fit; }
    };
    const stepX = Math.max(1, Math.round(width / 30)), stepY = Math.max(1, Math.round(height / 30));
    for (const scale of [1, 0.92, 1.08, 0.84, 1.16, 0.76, 1.24]) {
      for (let dx = -5 * stepX; dx <= 5 * stepX; dx += stepX) {
        for (let dy = -5 * stepY; dy <= 5 * stepY; dy += stepY) tryFit([scale, scale, dx, dy]);
      }
    }
    for (const factor of [1, 0.5, 0.25]) {
      const steps = [0.045, 0.045, stepX, stepY].map((step) => step * factor);
      for (let pass = 0; pass < 3; pass += 1) {
        for (let axis = 0; axis < steps.length; axis += 1) {
          const base = best;
          for (const direction of [-1, 1]) {
            const fit = [...base];
            fit[axis] += direction * steps[axis];
            tryFit(fit);
          }
        }
      }
    }
    return best;
  }

  async function registeredPartLabels(partMapDataUrl, source, parts, width, height, signal) {
    const [map, thumbnail] = await Promise.all([
      imagePixels(partMapDataUrl, { signal }), imagePixels(source, { thumbnail: 80, signal }),
    ]);
    const quantized = quantizedLabels(map.pixels, parts);
    const [sx, sy, dx, dy] = registerPartMap(quantized, map.width, map.height, thumbnail);
    const result = emptyLabelMap(width, height);
    const columns = Int32Array.from({ length: width }, (_, x) =>
      clamp(Math.floor(((x + 0.5) / width * sx + (1 - sx) / 2 + dx / thumbnail.width) * map.width), 0, map.width - 1));
    for (let y = 0; y < height; y += 1) {
      const b = clamp(Math.floor(((y + 0.5) / height * sy + (1 - sy) / 2 + dy / thumbnail.height) * map.height), 0, map.height - 1);
      for (let x = 0; x < width; x += 1) result[y * width + x] = quantized[b * map.width + columns[x]];
    }
    return result;
  }

  function forEachNeighbor(i, width, height, visit) {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x + 1 < width) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < (height - 1) * width) visit(i + width);
  }

  function forEachLabelComponent(labels, width, height, visit, included) {
    const visited = new Uint8Array(labels.length);
    let queue = new Int32Array(Math.min(256, labels.length));
    for (let start = 0; start < labels.length; start += 1) {
      const index = labels[start];
      if (!index || visited[start] || (included && !included[start])) continue;
      queue[0] = start;
      visited[start] = 1;
      let end = 1;
      const enqueue = (next) => {
        if (labels[next] !== index || visited[next] || (included && !included[next])) return;
        visited[next] = 1;
        if (end === queue.length) {
          const larger = new Int32Array(Math.min(queue.length * 2, labels.length));
          larger.set(queue);
          queue = larger;
        }
        queue[end++] = next;
      };
      for (let step = 0; step < end; step += 1) forEachNeighbor(queue[step], width, height, enqueue);
      visit(index, queue.subarray(0, end));
    }
  }

  function cleanPartFragments(labels, parts, minComponentArea) {
    if (minComponentArea === 0) return labels;
    const { width, height } = labels;
    const minimums = new Uint32Array(256);
    for (const { index, kind } of parts) {
      const fraction = facialDetails.has(kind) ? 0.000001 : 0.00001;
      minimums[index] = minComponentArea ?? clamp(Math.ceil(labels.length * fraction), 2, 32);
    }
    const removed = new Uint8Array(labels.length);
    let fragments = 0;
    forEachLabelComponent(labels, width, height, (index, pixels) => {
      if (pixels.length >= minimums[index]) return;
      fragments += 1;
      for (const i of pixels) removed[i] = 1;
    });
    if (!fragments) return labels;
    const votes = new Uint32Array(256), touched = new Uint8Array(256);
    let winner, touchedCount;
    const countNeighbor = (i) => {
      if (removed[i]) return;
      const index = labels[i];
      if (!votes[index]) touched[touchedCount++] = index;
      votes[index] += 1;
      if (votes[index] > votes[winner] || (votes[index] === votes[winner] && index < winner)) winner = index;
    };
    forEachLabelComponent(labels, width, height, (_index, pixels) => {
      winner = 0;
      touchedCount = 0;
      for (const i of pixels) forEachNeighbor(i, width, height, countNeighbor);
      for (let i = 0; i < touchedCount; i += 1) votes[touched[i]] = 0;
      for (const i of pixels) labels[i] = winner;
    }, removed);
    return labels;
  }

  async function decodePartMap(partMapDataUrl, source, parts, { minComponentArea } = {}) {
    if (minComponentArea !== undefined && (!Number.isSafeInteger(minComponentArea) || minComponentArea < 0 || minComponentArea > 32_000_000)) {
      throw new Error('连通域清理阈值必须是有效的像素数。');
    }
    const legend = partLegend(parts);
    const { segments, count } = await superpixels(source);
    const { width, height } = segments;
    const result = await registeredPartLabels(partMapDataUrl, source, legend, width, height);
    maskMetadata(result, width, height, segments);
    const palette = [0, ...legend.map(({ index }) => index)];
    const denseIndex = new Uint8Array(256);
    palette.forEach((index, slot) => { denseIndex[index] = slot; });
    const details = new Set(legend.filter(({ kind }) => facialDetails.has(kind)).map(({ index }) => index));
    const segmentCounts = new Uint32Array(count);
    for (const segment of segments) segmentCounts[segment] += 1;
    // Single-pixel segments already have their majority. Compact the vote table for all others.
    const voteRows = new Int32Array(count).fill(-1);
    let rows = 0;
    for (let segment = 0; segment < count; segment += 1) if (segmentCounts[segment] > 1) voteRows[segment] = rows++;
    const votes = new Uint16Array(rows * palette.length);
    for (let i = 0; i < result.length; i += 1) {
      const index = result[i], row = voteRows[segments[i]];
      // Small features can be narrower than a single superpixel.
      if (row >= 0 && !details.has(index)) votes[row * palette.length + denseIndex[index]] += 1;
    }
    const winners = new Uint8Array(rows);
    for (let row = 0; row < rows; row += 1) {
      let largest = 0;
      for (let slot = 0; slot < palette.length; slot += 1) {
        const votesForSlot = votes[row * palette.length + slot];
        if (votesForSlot > largest) { largest = votesForSlot; winners[row] = palette[slot]; }
      }
    }
    for (let i = 0; i < result.length; i += 1) {
      const row = voteRows[segments[i]];
      if (row >= 0 && !details.has(result[i])) result[i] = winners[row];
    }
    return cleanPartFragments(result, legend, minComponentArea);
  }

  function faceCropBounds(labels, faceIndices) {
    const { width, height } = labels;
    let left = width, top = height, right = -1, bottom = -1;
    for (let i = 0; i < labels.length; i += 1) {
      if (!faceIndices.has(labels[i])) continue;
      const x = i % width, y = Math.floor(i / width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    if (right < 0) throw new Error('第一遍分区没有标出脸或五官，请先标注脸部区域。');
    const margin = Math.max(2, Math.ceil(Math.max(right - left + 1, bottom - top + 1) / 4));
    const x = Math.max(0, left - margin), y = Math.max(0, top - margin);
    return { x, y, width: Math.min(width, right + 1 + margin) - x,
      height: Math.min(height, bottom + 1 + margin) - y };
  }

  async function faceCropSource(source, crop, modelSize, signal) {
    const scale = modelSize / Math.max(crop.width, crop.height);
    const width = Math.max(1, Math.round(crop.width * scale)), height = Math.max(1, Math.round(crop.height * scale));
    const content = { x: Math.floor((modelSize - width) / 2), y: Math.floor((modelSize - height) / 2), width, height };
    const bitmap = await layerBitmap(source.dataUrl);
    let frame;
    try {
      abortIfRequested(signal);
      const sx = (bitmap.naturalWidth ?? bitmap.width) / source.width;
      const sy = (bitmap.naturalHeight ?? bitmap.height) / source.height;
      frame = layerCanvas(modelSize, modelSize);
      frame.fillStyle = '#ffffff';
      frame.fillRect(0, 0, modelSize, modelSize);
      frame.imageSmoothingQuality = 'high';
      frame.drawImage(bitmap, crop.x * sx, crop.y * sy, crop.width * sx, crop.height * sy,
        content.x, content.y, width, height);
      return { content, source: { name: '脸部放大裁片', width: modelSize, height: modelSize, dataUrl: await layerPng(frame) } };
    } finally {
      bitmap.close?.();
      if (frame) frame.canvas.width = 1;
    }
  }

  function mergeFacePartLabels(labels, refined, crop, content, parts) {
    const allowed = new Set([0, ...parts.filter(({ kind }) => facialParts.has(kind) || kind === 'frontHair' || kind === 'backHair')
      .map(({ index }) => index)]);
    const skin = new Set(parts.filter(({ kind }) => kind === 'face').map(({ index }) => index));
    const details = new Set(parts.filter(({ kind }) => facialDetails.has(kind)).map(({ index }) => index));
    const seen = new Set();
    const patch = new Uint8Array(crop.width * crop.height);
    const columns = Int32Array.from({ length: crop.width }, (_, x) => content.x + Math.floor((x + 0.5) * content.width / crop.width));
    for (let y = 0; y < crop.height; y += 1) {
      const row = content.y + Math.floor((y + 0.5) * content.height / crop.height);
      for (let x = 0; x < crop.width; x += 1) {
        const index = refined[row * refined.width + columns[x]];
        if (!index || !allowed.has(labels[(crop.y + y) * labels.width + crop.x + x])) continue;
        patch[y * crop.width + x] = index;
        seen.add(index);
      }
    }
    for (let y = 0; y < crop.height; y += 1) {
      for (let x = 0; x < crop.width; x += 1) {
        const next = patch[y * crop.width + x];
        const i = (crop.y + y) * labels.width + crop.x + x;
        if (!next || (skin.has(next) && details.has(labels[i]) && !seen.has(labels[i]))) continue;
        labels[i] = next;
      }
    }
    return labels;
  }

  async function requestFacePartMap(endpoint, request, options = {}) {
    const { signal } = options;
    abortIfRequested(signal);
    const { source, parts, labelMap, confirmed, modelSize = 1024 } = request ?? {};
    if (confirmed !== true) throw new Error('请先确认再识别脸部细节。');
    const size = partMapSource(source);
    if (!Number.isInteger(modelSize) || modelSize < 16 || modelSize > 2880) throw new Error('脸部识别的模型边长必须为 16 至 2880 像素。');
    const legend = partLegend(parts);
    const faceParts = legend.filter(({ kind }) => facialParts.has(kind));
    // Keep the first-pass pixels stable while the request is in flight.
    const snapshot = labelMap instanceof Uint8Array
      ? maskMetadata(new Uint8Array(labelMap), size.width, size.height, labelMap.segments) : labelMap;
    const labels = await abortableLayer(() => decodeLabelMap(snapshot, { ...size, signal }), signal);
    const crop = faceCropBounds(labels, new Set(faceParts.map(({ index }) => index)));
    const { source: cropped, content } = await abortableLayer(() => faceCropSource(source, crop, modelSize, signal), signal);
    const partMap = await submitPartMap(endpoint, cropped, faceParts, options, true);
    const refined = await abortableLayer(() => registeredPartLabels(partMap, cropped, faceParts, modelSize, modelSize, signal), signal);
    return mergeFacePartLabels(labels, cleanPartFragments(refined, faceParts), crop, content, legend);
  }

  function partAnchors(labelMap, parts) {
    if (Array.isArray(parts) && !parts.length) return [];
    const { width, height } = maskDimensions(labelMap, {
      width: labelMap?.width ?? parts?.width, height: labelMap?.height ?? parts?.height,
    });
    const order = partLegend(parts);
    const regions = new Map(order.map(({ index }) => [index, { area: 0, left: width, top: height, right: -1, bottom: -1 }]));
    forEachLabelComponent(labelMap, width, height, (index, pixels) => {
      const region = regions.get(index);
      if (!region) return;
      let left = width, top = height, right = -1, bottom = -1;
      for (const i of pixels) {
        const x = i % width, y = Math.floor(i / width);
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      region.area += pixels.length;
      region.left = Math.min(region.left, left);
      region.top = Math.min(region.top, top);
      region.right = Math.max(region.right, right);
      region.bottom = Math.max(region.bottom, bottom);
      if (!region.component || pixels.length > region.component.pixels.length) {
        region.component = { pixels: pixels.slice(), left, top, right, bottom };
      }
    });
    return order.map(({ id: partId, index }) => {
      const { area, left, top, right, bottom, component } = regions.get(index);
      if (!component) return null;
      // The one-pixel border makes the image edge count even for full-bleed parts.
      const w = component.right - component.left + 3, h = component.bottom - component.top + 3;
      const inside = new Uint8Array(w * h);
      for (const i of component.pixels) {
        inside[(Math.floor(i / width) - component.top + 1) * w + i % width - component.left + 1] = 1;
      }
      const { distances } = maskDistances(w, h, (i) => !inside[i]);
      let best = 0;
      for (let i = 0; i < inside.length; i += 1) if (distances[i] > distances[best]) best = i;
      return { partId, index, x: component.left + best % w - 1, y: component.top + Math.floor(best / w) - 1, area,
        bbox: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } };
    });
  }

  function paintLabel(labelMap, options = {}) {
    const { width, height } = maskDimensions(labelMap, options);
    const { mode, segmentId, points, radius = 1, segments = labelMap.segments } = options;
    const index = mode === 'erase' ? 0 : options.index;
    if (!Number.isInteger(index) || index < 0 || index > 255) throw new Error('画笔部位编号无效。');
    const result = maskMetadata(labelMap.slice(), width, height, segments);
    if (mode === 'segment') {
      if (!(segments instanceof Int32Array) || segments.length !== result.length || !Number.isInteger(segmentId) || segmentId < 0) {
        throw new Error('请选择有效的超像素块。');
      }
      for (let i = 0; i < result.length; i += 1) if (segments[i] === segmentId) result[i] = index;
      return result;
    }
    if (!['brush', 'erase'].includes(mode) || !Array.isArray(points) || !Number.isFinite(radius) || radius < 0) {
      throw new Error('蒙版画笔参数无效。');
    }
    const stroke = Array.from(points, (point) => {
      const [x, y] = Array.isArray(point) ? point : [point?.x, point?.y];
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('蒙版画笔坐标无效。');
      return [clamp(x, -width, width * 2), clamp(y, -height, height * 2)];
    });
    if (!stroke.length) return result;
    const brush = Math.min(Math.max(width, height), Math.max(0.5, radius));
    const dab = (x, y) => {
      if (brush <= 0.5) {
        const a = Math.round(x), b = Math.round(y);
        if (a >= 0 && a < width && b >= 0 && b < height) result[b * width + a] = index;
        return;
      }
      for (let b = Math.max(0, Math.ceil(y - brush)); b <= Math.min(height - 1, Math.floor(y + brush)); b += 1) {
        const spread = Math.sqrt(Math.max(0, brush ** 2 - (b - y) ** 2));
        const left = Math.max(0, Math.ceil(x - spread)), right = Math.min(width - 1, Math.floor(x + spread));
        if (right >= left) result.fill(index, b * width + left, b * width + right + 1);
      }
    };
    dab(...stroke[0]);
    for (let point = 1; point < stroke.length; point += 1) {
      const [x, y] = stroke[point - 1], [endX, endY] = stroke[point];
      const steps = Math.ceil(Math.hypot(endX - x, endY - y) / Math.max(0.5, brush / 2));
      for (let i = 1; i <= steps; i += 1) dab(x + (endX - x) * i / steps, y + (endY - y) * i / steps);
    }
    return result;
  }

  function remapLabels(labelMap, replacements, options) {
    const { width, height } = maskDimensions(labelMap, options);
    if (!isRecord(replacements)) throw new Error('请提供部位编号的替换表。');
    const table = Uint8Array.from({ length: 256 }, (_, i) => {
      const index = Object.hasOwn(replacements, i) ? replacements[i] : i;
      if (!Number.isInteger(index) || index < 0 || index > 255) throw new Error('替换后的部位编号无效。');
      return index;
    });
    return maskMetadata(labelMap.map((value) => table[value]), width, height, labelMap.segments);
  }

  // Exact squared Euclidean distance via lower envelopes of 1-D parabolas.
  function maskDistances(width, height, selected, withNearest = false) {
    const distances = new Float32Array(width * height);
    const nearest = withNearest ? new Int32Array(distances.length).fill(-1) : null;
    const size = Math.max(width, height);
    const sites = new Int32Array(size);
    const values = new Float64Array(size);
    const bounds = new Float64Array(size + 1);
    function transform(length, read, write) {
      let last = -1;
      for (let i = 0; i < length; i += 1) {
        const value = read(i);
        if (!Number.isFinite(value)) continue;
        let boundary = -Infinity;
        while (last >= 0) {
          const p = sites[last];
          boundary = ((value + i * i) - (values[last] + p * p)) / (2 * (i - p));
          if (boundary > bounds[last]) break;
          last -= 1;
        }
        sites[++last] = i;
        values[last] = value;
        bounds[last] = last ? boundary : -Infinity;
        bounds[last + 1] = Infinity;
      }
      let site = 0;
      for (let i = 0; i < length; i += 1) {
        while (site < last && bounds[site + 1] < i) site += 1;
        write(i, last < 0 ? Infinity : (i - sites[site]) ** 2 + values[site], last < 0 ? -1 : sites[site]);
      }
    }
    // Carry row-site positions through the column pass before writing final sites.
    const rowSites = withNearest ? new Int32Array(height) : null;
    for (let y = 0; y < height; y += 1) {
      const offset = y * width;
      transform(width, (x) => selected(offset + x) ? 0 : Infinity, (x, value, site) => {
        distances[offset + x] = value;
        if (nearest) nearest[offset + x] = site;
      });
    }
    for (let x = 0; x < width; x += 1) {
      if (nearest) for (let y = 0; y < height; y += 1) rowSites[y] = nearest[y * width + x];
      transform(height, (y) => distances[y * width + x], (y, value, site) => {
        distances[y * width + x] = value;
        if (nearest && site >= 0) nearest[y * width + x] = site * width + rowSites[site];
      });
    }
    return { distances, nearest };
  }

  function suggestFillMask(labelMap, parts, partIndex, options = {}) {
    const { width, height } = maskDimensions(labelMap, {
      width: options.width ?? labelMap?.width ?? parts?.width,
      height: options.height ?? labelMap?.height ?? parts?.height,
    });
    const { radius = Math.min(width, height) * 0.06 } = options;
    const order = partLegend(parts);
    const position = order.findIndex(({ index }) => index === partIndex);
    if (position < 0 || !Number.isFinite(radius) || radius < 0) throw new Error('填补部位或建议半径无效。');
    const upper = new Set(order.slice(position + 1).map(({ index }) => index));
    const mask = emptyLabelMap(width, height);
    if (!upper.size || !radius || !labelMap.includes(partIndex)) return mask;
    const { distances } = maskDistances(width, height, (i) => labelMap[i] === partIndex);
    for (let i = 0; i < mask.length; i += 1) if (upper.has(labelMap[i]) && distances[i] <= radius ** 2) mask[i] = 255;
    return mask;
  }

  function suggestNoFill(labelMap, parts, fillMasks = {}) {
    if (!(labelMap instanceof Uint8Array)) throw new Error('请提供已解码的部位蒙版。');
    if (Array.isArray(parts) && !parts.length) return [];
    const areas = new Uint32Array(256);
    for (const index of labelMap) areas[index] += 1;
    return partLegend(parts).filter(({ id, index, kind }) => {
      if (facialDetails.has(kind) || kind === 'frontHair' || kind === 'accessories') return true;
      const mask = fillMasks && Object.hasOwn(fillMasks, id) ? fillMasks[id] : undefined;
      if (mask == null) return true;
      if (!(mask instanceof Uint8Array) || mask.length !== labelMap.length
          || (mask.width !== undefined && labelMap.width !== undefined && mask.width !== labelMap.width)
          || (mask.height !== undefined && labelMap.height !== undefined && mask.height !== labelMap.height)) {
        throw new Error('请提供与原图同尺寸的已解码填补蒙版。');
      }
      let fillArea = 0;
      for (const pixel of mask) if (pixel) fillArea += 1;
      return fillArea * 100 < areas[index] * 3 || fillArea * 2000 < labelMap.length;
    }).map(({ id }) => id);
  }

  function cutPixels(pixels, labels, partIndex) {
    const result = new Uint8ClampedArray(pixels.length);
    for (let i = 0; i < labels.length; i += 1) {
      if (labels[i] !== partIndex) continue;
      const offset = i * 4;
      result[offset] = pixels[offset];
      result[offset + 1] = pixels[offset + 1];
      result[offset + 2] = pixels[offset + 2];
      result[offset + 3] = pixels[offset + 3];
    }
    return result;
  }

  async function cutLayer(source, labelMap, partIndex) {
    if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex > 255) throw new Error('裁切部位编号无效。');
    const original = await imagePixels(source);
    const labels = await decodeLabelMap(labelMap, original);
    return pixelPng(original.width, original.height, cutPixels(original.pixels, labels, partIndex));
  }

  const seamBand = 24;
  const seamFeather = 4;
  // The visible-seam metric looks only this far into the fill; wider bands mostly measure the picture's own gradients.
  const seamNarrow = seamFeather + 2;
  const matteRadius = 8;
  const alignmentLimits = Object.freeze({ deltaETarget: 3, deltaEWarning: 5, lightness: 5, contrastMin: 0.8,
    contrastMax: 1.25, edgeWidthMin: 0.75, edgeWidthMax: 1.33 });
  const noLayerMetrics = () => ({ deltaE: null, deltaEBand: null, deltaETrusted: null, lightness: null, contrast: null,
    contrastRaw: null, edgeWidthRatio: null });
  const matteDirections = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, -1], [-1, 1], [1, -1]];
  const keyColors = ['#00ff00', '#ff00ff', '#00ffff', '#ff0000', '#0000ff', '#ffff00'].map(rgbHex);
  const srgbLinear = Float64Array.from({ length: 256 }, (_, i) => {
    const value = i / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

  function rgbLab(pixels, offset) {
    const r = srgbLinear[pixels[offset]], g = srgbLinear[pixels[offset + 1]], b = srgbLinear[pixels[offset + 2]];
    const curve = (value) => value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116;
    const x = curve((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
    const y = curve(0.2126729 * r + 0.7151522 * g + 0.0721750 * b);
    const z = curve((0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }

  function writeLab(pixels, offset, [l, a, b]) {
    const y = (clamp(l, 0, 100) + 16) / 116;
    const curve = (value) => value > 6 / 29 ? value ** 3 : (116 * value - 16) / (24389 / 27);
    const x = 0.95047 * curve(y + a / 500), z = 1.08883 * curve(y - b / 200), yy = curve(y);
    const gamma = (value) => 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
    pixels[offset] = gamma(3.2404542 * x - 1.5371385 * yy - 0.4985314 * z);
    pixels[offset + 1] = gamma(-0.9692660 * x + 1.8760108 * yy + 0.0415560 * z);
    pixels[offset + 2] = gamma(0.0556434 * x - 0.2040259 * yy + 1.0572252 * z);
  }

  // writeLab with a tabulated sRGB encode (max error < 0.001 of a level) for the per-pixel spatial pass.
  const srgbEncodeSteps = 16384;
  const srgbEncode = Float64Array.from({ length: srgbEncodeSteps + 1 }, (_, i) => {
    const value = i / srgbEncodeSteps;
    return 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
  });
  function encodeLinear(value) {
    if (!(value > 0)) return 0;
    if (value >= 1) return 255;
    const position = value * srgbEncodeSteps, index = position | 0;
    return srgbEncode[index] + (srgbEncode[index + 1] - srgbEncode[index]) * (position - index);
  }
  function writeLabFast(pixels, offset, l, a, b) {
    const y = (clamp(l, 0, 100) + 16) / 116;
    const fx = y + a / 500, fz = y - b / 200;
    const x = 0.95047 * (fx > 6 / 29 ? fx * fx * fx : (116 * fx - 16) / (24389 / 27));
    const yy = y > 6 / 29 ? y * y * y : (116 * y - 16) / (24389 / 27);
    const z = 1.08883 * (fz > 6 / 29 ? fz * fz * fz : (116 * fz - 16) / (24389 / 27));
    pixels[offset] = encodeLinear(3.2404542 * x - 1.5371385 * yy - 0.4985314 * z);
    pixels[offset + 1] = encodeLinear(-0.9692660 * x + 1.8760108 * yy + 0.0415560 * z);
    pixels[offset + 2] = encodeLinear(0.0556434 * x - 0.2040259 * yy + 1.0572252 * z);
  }

  function deltaE2000([l1, a1, b1], [l2, a2, b2]) {
    const radians = Math.PI / 180;
    const averageC = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
    const chromaRatio = (c) => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
    const g = (1 - chromaRatio(averageC)) / 2;
    const ap1 = (1 + g) * a1, ap2 = (1 + g) * a2;
    const c1 = Math.hypot(ap1, b1), c2 = Math.hypot(ap2, b2);
    const hue = (a, b) => (Math.atan2(b, a) / radians + 360) % 360;
    const h1 = hue(ap1, b1), h2 = hue(ap2, b2);
    const hDifference = h2 - h1;
    const hueStep = !c1 || !c2 ? 0 : hDifference > 180 ? hDifference - 360 : hDifference < -180 ? hDifference + 360 : hDifference;
    const averageH = !c1 || !c2 ? h1 + h2 : (h1 + h2) / 2 + (Math.abs(hDifference) <= 180 ? 0 : h1 + h2 < 360 ? 180 : -180);
    const averageL = (l1 + l2) / 2, averageCp = (c1 + c2) / 2;
    const t = 1 - 0.17 * Math.cos((averageH - 30) * radians) + 0.24 * Math.cos(2 * averageH * radians)
      + 0.32 * Math.cos((3 * averageH + 6) * radians) - 0.20 * Math.cos((4 * averageH - 63) * radians);
    const lWeight = 1 + 0.015 * (averageL - 50) ** 2 / Math.sqrt(20 + (averageL - 50) ** 2);
    const cWeight = 1 + 0.045 * averageCp, hWeight = 1 + 0.015 * averageCp * t;
    const rotation = -2 * chromaRatio(averageCp) * Math.sin(60 * Math.exp(-(((averageH - 275) / 25) ** 2)) * radians);
    const dl = (l2 - l1) / lWeight, dc = (c2 - c1) / cWeight;
    const dh = 2 * Math.sqrt(c1 * c2) * Math.sin(hueStep * radians / 2) / hWeight;
    return Math.sqrt(Math.max(0, dl * dl + dc * dc + dh * dh + rotation * dc * dh));
  }

  function quantile(sorted, fraction) {
    const position = (sorted.length - 1) * fraction;
    const start = Math.floor(position), mix = position - start;
    return sorted[start] * (1 - mix) + sorted[Math.min(start + 1, sorted.length - 1)] * mix;
  }

  function bandStats(samples) {
    const mean = [0, 0, 0], squares = [0, 0, 0], lights = [];
    for (const sample of samples) {
      for (let c = 0; c < 3; c += 1) {
        mean[c] += sample[c];
        squares[c] += sample[c] ** 2;
      }
      lights.push(sample[0]);
    }
    const count = samples.length;
    for (let c = 0; c < 3; c += 1) {
      mean[c] /= count;
      squares[c] = Math.sqrt(Math.max(0, squares[c] / count - mean[c] ** 2));
    }
    lights.sort((a, b) => a - b);
    return { mean, sigma: squares, tones: [0.1, 0.5, 0.9].map((q) => quantile(lights, q)) };
  }

  // Per-channel standard deviation left after removing a low-order spatial trend fitted to this band alone
  // (quadratic surface, or a plane for small bands). The reference band outside the fill and the painted band
  // inside it cover different areas; with each band's own gradient/vignette removed, their spread compares
  // texture with texture instead of "how much of the gradient each band happens to span".
  // `at` holds the pixel index of each sample; the divisor is n − terms so the fit does not eat texture on small bands.
  function detrendedSigma(samples, at, width) {
    const count = samples.length;
    const terms = count >= 48 ? 6 : count >= 12 ? 3 : 1;
    if (terms === 1) return bandStats(samples).sigma;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const i of at) {
      const x = i % width, y = (i - x) / width;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    const cx = (left + right) / 2, cy = (top + bottom) / 2, scale = Math.max(1, (right - left) / 2, (bottom - top) / 2);
    const basis = (i, row) => {
      const x = i % width, u = (x - cx) / scale, v = ((i - x) / width - cy) / scale;
      row[0] = 1; row[1] = u; row[2] = v;
      if (terms === 6) { row[3] = u * u; row[4] = u * v; row[5] = v * v; }
      return row;
    };
    // Normal equations, three right-hand sides (L, a, b). A tiny ridge keeps degenerate shapes (a 1px strip) solvable.
    const matrix = Array.from({ length: terms }, () => new Float64Array(terms + 3)), row = new Float64Array(terms);
    for (let s = 0; s < count; s += 1) {
      basis(at[s], row);
      const lab = samples[s];
      for (let r = 0; r < terms; r += 1) {
        const target = matrix[r];
        for (let c = r; c < terms; c += 1) target[c] += row[r] * row[c];
        for (let c = 0; c < 3; c += 1) target[terms + c] += row[r] * lab[c];
      }
    }
    for (let r = 0; r < terms; r += 1) {
      for (let c = 0; c < r; c += 1) matrix[r][c] = matrix[c][r];
      if (r) matrix[r][r] += 1e-9 * count;
    }
    for (let p = 0; p < terms; p += 1) {
      let pivot = p;
      for (let r = p + 1; r < terms; r += 1) if (Math.abs(matrix[r][p]) > Math.abs(matrix[pivot][p])) pivot = r;
      [matrix[p], matrix[pivot]] = [matrix[pivot], matrix[p]];
      const head = matrix[p];
      if (!head[p]) continue;
      for (let r = 0; r < terms; r += 1) {
        if (r === p || !matrix[r][p]) continue;
        const factor = matrix[r][p] / head[p];
        for (let c = p; c < terms + 3; c += 1) matrix[r][c] -= factor * head[c];
      }
    }
    const coefficients = [0, 1, 2].map((c) => matrix.map((line, r) => line[r] ? line[terms + c] / line[r] : 0));
    const squares = [0, 0, 0];
    for (let s = 0; s < count; s += 1) {
      basis(at[s], row);
      for (let c = 0; c < 3; c += 1) {
        let trend = 0;
        for (let r = 0; r < terms; r += 1) trend += coefficients[c][r] * row[r];
        squares[c] += (samples[s][c] - trend) ** 2;
      }
    }
    return squares.map((sum) => Math.sqrt(sum / (count - terms)));
  }

  function seamColorTransform(reference, patch, referenceAt, patchAt, width) {
    const clean = bandStats(reference), edited = bandStats(patch);
    const gain = (desired, current) => current > 0.25 ? clamp(desired / current, 0.8, 1.25) : 1;
    const offsetLimit = [20, 24, 24];
    const shifts = clean.mean.map((mean, c) => clamp(mean - edited.mean[c], -offsetLimit[c], offsetLimit[c]));
    const cleanSpread = detrendedSigma(reference, referenceAt, width), editedSpread = detrendedSigma(patch, patchAt, width);
    const gains = cleanSpread.map((sigma, c) => gain(sigma, editedSpread[c]));
    const [low, mid, high] = edited.tones, [targetLow, targetMid, targetHigh] = clean.tones;
    const mapTones = Math.min(reference.length, patch.length) >= 12 && targetHigh - targetLow >= 30 && high - low >= 10;
    const lowerGain = gain(targetMid - targetLow, mid - low), upperGain = gain(targetHigh - targetMid, high - mid);
    return (lab) => {
      const result = lab.map((value, c) => edited.mean[c] + (value - edited.mean[c]) * gains[c] + shifts[c]);
      if (mapTones) result[0] = mid + (lab[0] - mid) * (lab[0] < mid ? lowerGain : upperGain) + clamp(targetMid - mid, -20, 20);
      return result;
    };
  }

  function colorDistance(pixels, offset, color) {
    return Math.hypot(pixels[offset] - color[0], pixels[offset + 1] - color[1], pixels[offset + 2] - color[2]);
  }

  function visibleBackdrop({ width, height, pixels }, labels) {
    const perimeter = new Map();
    let opaque = 0;
    const step = Math.max(1, Math.floor((width + height) / 512));
    const collect = (i) => {
      const o = 4 * i;
      if (pixels[o + 3] !== 255) return;
      opaque += 1;
      const index = labels[i];
      if (!perimeter.has(index)) perimeter.set(index, []);
      perimeter.get(index).push([pixels[o], pixels[o + 1], pixels[o + 2]]);
    };
    for (let x = 0; x < width; x += step) { collect(x); collect((height - 1) * width + x); }
    for (let y = 0; y < height; y += step) { collect(y * width); collect(y * width + width - 1); }
    for (const [index, samples] of [...perimeter].sort((a, b) => (a[0] !== 0) - (b[0] !== 0))) {
      if (samples.length < 4 || (index && samples.length < 0.55 * opaque)) continue;
      const color = [0, 1, 2].map((c) => {
        const channel = samples.map((sample) => sample[c]).sort((a, b) => a - b);
        return channel[Math.floor(channel.length / 2)];
      });
      const support = samples.filter((sample) => colorDistance(sample, 0, color) <= 5).length;
      if (support >= (index ? 0.95 : 0.85) * samples.length) return { color, index };
    }
    return null;
  }

  // Recover antialiased RGB from a flat backing color using neighboring solid foreground as a guide.
  function unmixEdge(pixels, i, width, height, background, isCore) {
    const x = i % width, y = (i - x) / width, o = 4 * i;
    const observed = [pixels[o] - background[0], pixels[o + 1] - background[1], pixels[o + 2] - background[2]];
    const energy = observed.reduce((sum, value) => sum + value * value, 0);
    let best = Infinity, alpha = 1;
    for (const [dx, dy] of matteDirections) {
      for (let distance = 1; distance <= matteRadius; distance += 1) {
        const a = x + dx * distance, b = y + dy * distance;
        if (a < 0 || b < 0 || a >= width || b >= height) break;
        const neighbor = b * width + a;
        if (!isCore(neighbor)) continue;
        const n = neighbor * 4;
        const r = pixels[n] - background[0], g = pixels[n + 1] - background[1], blue = pixels[n + 2] - background[2];
        const span = r * r + g * g + blue * blue;
        if (span <= energy || span < 144) continue;
        const projection = observed[0] * r + observed[1] * g + observed[2] * blue;
        const fit = projection / span, residual = energy - projection * fit;
        const score = residual + 0.15 * distance + 10 * fit;
        if (fit >= 0.025 && fit < 0.98 && residual <= 18 + 0.035 * energy && score < best) {
          best = score;
          alpha = fit;
        }
      }
    }
    return alpha;
  }

  function unmixInto(target, pixels, i, background, alpha) {
    const o = 4 * i;
    // Keep the recovering foreground in gamut so the original matte can be composed back.
    for (let c = 0; c < 3; c += 1) {
      const delta = pixels[o + c] - background[c];
      if (delta) alpha = Math.max(alpha, Math.abs(delta) / (delta > 0 ? 255 - background[c] : background[c]));
    }
    const coverage = Math.min(255, Math.max(1, Math.ceil(alpha * 255 - 1e-6)));
    target[o + 3] = coverage;
    for (let c = 0; c < 3; c += 1) target[o + c] = background[c] + (pixels[o + c] - background[c]) * 255 / coverage;
  }

  function visibleLayer(original, labels, partIndex, backdrop, backDistance) {
    const { width, height, pixels } = original;
    const result = cutPixels(pixels, labels, partIndex);
    if (!backdrop || !backDistance || backdrop.index === partIndex) return result;
    const depth = backDistance.distances;
    const isCore = (i) => labels[i] === partIndex && pixels[4 * i + 3] === 255 && depth[i] >= 9;
    for (let i = 0; i < labels.length; i += 1) {
      if (labels[i] !== partIndex || pixels[4 * i + 3] !== 255 || depth[i] > matteRadius ** 2) continue;
      const backdropPixel = backDistance.nearest[i] * 4;
      const local = [pixels[backdropPixel], pixels[backdropPixel + 1], pixels[backdropPixel + 2]];
      const alpha = unmixEdge(pixels, i, width, height, local, isCore);
      if (alpha < 1) unmixInto(result, pixels, i, local, alpha);
    }
    return result;
  }

  function selectKey(visible, partIndex, labels) {
    const samples = [];
    const stride = Math.max(1, Math.floor(labels.length / 32768));
    for (let i = 0; i < labels.length; i += stride) if (labels[i] === partIndex && visible[i * 4 + 3] >= 180) {
      samples.push(i * 4);
    }
    return keyColors.reduce((best, color) => {
      let score = 0;
      for (const offset of samples) {
        const distance = colorDistance(visible, offset, color);
        score += Math.min(235, distance) - Math.max(0, 95 - distance) * 3;
      }
      return score > best.score ? { color, score } : best;
    }, { color: keyColors[0], score: -1 }).color;
  }

  function keyedPatch(original, pixels, fill, key) {
    const { width, height } = original;
    const paint = new Uint8ClampedArray(pixels.length), distances = new Float32Array(fill.length);
    let transparent = false, opaque = false;
    for (let i = 0; i < fill.length; i += 1) {
      if (!fill[i]) continue;
      distances[i] = colorDistance(pixels, 4 * i, key);
      transparent ||= pixels[4 * i + 3] < 255;
      opaque ||= pixels[4 * i + 3] > 0;
    }
    const nativeAlpha = transparent && opaque;
    const keyEdge = nativeAlpha ? null : maskDistances(width, height, (i) => fill[i] && distances[i] <= 18).distances;
    const isCore = (i) => Boolean(fill[i] && distances[i] >= 115 && keyEdge[i] >= 9);
    for (let i = 0; i < fill.length; i += 1) {
      const o = i * 4;
      if (!fill[i] || !pixels[o + 3] || distances[i] <= 18) continue;
      paint[o] = pixels[o];
      paint[o + 1] = pixels[o + 1];
      paint[o + 2] = pixels[o + 2];
      paint[o + 3] = pixels[o + 3];
      if (nativeAlpha || keyEdge[i] > matteRadius ** 2) continue;
      let alpha = unmixEdge(pixels, i, width, height, key, isCore);
      if (alpha === 1 && distances[i] < 100) alpha = (distances[i] - 18) / 82;
      if (alpha < 1) unmixInto(paint, pixels, i, key, alpha);
    }
    return paint;
  }

  function alphaPlane(pixels) {
    const alpha = new Uint8Array(pixels.length / 4);
    for (let i = 0; i < alpha.length; i += 1) alpha[i] = pixels[4 * i + 3];
    return alpha;
  }

  // Measure complete 10–90% crossings rather than counting pixels of partial coverage.
  function alphaEdgeWidth(alpha, width, height, valid) {
    const spans = [];
    const scan = (start, step, length) => {
      let from = null, previous = 0;
      for (let j = 0, i = start; j < length; j += 1, i += step) {
        if (!valid(i)) { from = null; continue; }
        const value = alpha[i];
        if (j > 0 && valid(i - step) && value !== previous) {
          const rising = value > previous;
          const low = rising ? 25.5 : 229.5, high = rising ? 229.5 : 25.5;
          const crosses = (level) => rising ? previous <= level && value > level : previous >= level && value < level;
          if (crosses(low)) from = { rising, at: j - 1 + (low - previous) / (value - previous) };
          if (from && from.rising === rising && crosses(high)) {
            const span = j - 1 + (high - previous) / (value - previous) - from.at;
            if (span > 0 && span <= 32) spans.push(span);
            from = null;
          } else if (from && from.rising !== rising && crosses(from.rising ? 25.5 : 229.5)) from = null;
        }
        previous = value;
      }
    };
    const stride = Math.max(1, Math.floor(Math.max(width, height) / 512));
    for (let y = 0; y < height; y += stride) scan(y * width, 1, width);
    for (let x = 0; x < width; x += stride) scan(x, width, height);
    return spans.length ? quantile(spans.sort((a, b) => a - b), 0.5) : null;
  }

  function blurAlpha(alpha, width, height, radius, mask) {
    const horizontal = new Float32Array(alpha.length), output = new Uint8Array(alpha.length);
    function sweep(input, target, lines, length, lineStep, step) {
      for (let row = 0; row < lines; row += 1) {
        let total = 0, count = 0;
        const start = row * lineStep;
        for (let column = -radius; column < length; column += 1) {
          const add = column + radius, remove = column - radius - 1;
          const a = start + add * step, b = start + remove * step;
          if (add < length && (!mask || mask[a])) { total += input[a]; count += 1; }
          if (remove >= 0 && (!mask || mask[b])) { total -= input[b]; count -= 1; }
          const i = start + column * step;
          if (column >= 0 && (!mask || mask[i])) target[i] = count ? Math.round(total / count) : 0;
        }
      }
    }
    sweep(alpha, horizontal, height, width, width, 1);
    sweep(horizontal, output, width, height, 1, width);
    return output;
  }

  function applyAlpha(pixels, target, width, height) {
    let nearest;
    for (let i = 0; i < target.length; i += 1) {
      const o = i * 4;
      if (target[i] && !pixels[o + 3]) {
        nearest ??= maskDistances(width, height, (n) => pixels[4 * n + 3] > 0, true).nearest;
        // Use only original foreground sites. Distances were computed before any alpha was added.
        const n = nearest[i] * 4;
        if (n < 0) continue;
        pixels[o] = pixels[n];
        pixels[o + 1] = pixels[n + 1];
        pixels[o + 2] = pixels[n + 2];
      }
    }
    for (let i = 0; i < target.length; i += 1) pixels[4 * i + 3] = target[i];
  }

  function matchEdgeWidth(patch, width, height, fill, targetWidth) {
    if (targetWidth === null) return;
    const alpha = alphaPlane(patch), valid = (i) => fill[i] > 0;
    const current = alphaEdgeWidth(alpha, width, height, valid);
    if (current === null) return;
    let best = alpha, difference = Math.abs(Math.log(current / targetWidth));
    if (difference <= 0.07) return;
    const test = (candidate) => {
      const size = alphaEdgeWidth(candidate, width, height, valid);
      if (size !== null && Math.abs(Math.log(size / targetWidth)) < difference) {
        best = candidate;
        difference = Math.abs(Math.log(size / targetWidth));
      }
    };
    if (current > targetWidth) {
      for (const gain of [1.25, 1.6, 2.4, 4]) test(alpha.map((value) => clamp(Math.round(127.5 + (value - 127.5) * gain), 0, 255)));
    } else {
      const radius = clamp(Math.ceil(targetWidth), 1, matteRadius);
      for (const r of new Set([1, Math.ceil(radius / 2), radius])) {
        const blurred = blurAlpha(alpha, width, height, r, fill);
        for (const mix of [0.4, 0.7, 1]) test(alpha.map((value, i) => Math.round(value + mix * (blurred[i] - value))));
      }
    }
    if (best !== alpha) applyAlpha(patch, best, width, height);
  }

  function alignmentGeometry(width, height, labels, partIndex, fill, visible, visibleWidth) {
    const toVisible = maskDistances(width, height, (i) => labels[i] === partIndex && visible[4 * i + 3] >= 128, true);
    const toFill = maskDistances(width, height, (i) => Boolean(fill[i])).distances;
    return { visibleWidth, toVisible, toFill, width };
  }

  function fillBox(fill, width, height) {
    let left = width, top = height, right = -1, bottom = -1;
    for (let i = 0; i < fill.length; i += 1) {
      if (!fill[i]) continue;
      const x = i % width, y = (i - x) / width;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    if (right < 0) return null;
    const margin = seamBand + matteRadius;
    const x = Math.max(0, left - margin), y = Math.max(0, top - margin);
    return { x, y, width: Math.min(width, right + 1 + margin) - x, height: Math.min(height, bottom + 1 + margin) - y };
  }

  function cropLayerBytes(bytes, sourceWidth, { x, y, width, height }, channels) {
    if (width === sourceWidth && height * width * channels === bytes.length) return bytes;
    const result = new bytes.constructor(width * height * channels);
    for (let row = 0; row < height; row += 1) {
      const start = ((row + y) * sourceWidth + x) * channels;
      result.set(bytes.subarray(start, start + width * channels), row * width * channels);
    }
    return result;
  }

  function layerCalibration(original, labels, partIndex, fill, visible, box) {
    const visibleWidth = alphaEdgeWidth(alphaPlane(visible), original.width, original.height, (i) => !fill[i]);
    const localLabels = cropLayerBytes(labels, original.width, box, 1);
    const selection = cropLayerBytes(fill, original.width, box, 1);
    const clean = cropLayerBytes(visible, original.width, box, 4);
    const geometry = alignmentGeometry(box.width, box.height, localLabels, partIndex, selection, clean, visibleWidth);
    return { clean, selection, geometry };
  }

  // `paired` covers the whole 24px band (band statistics and deltaEBand); `seam` only the narrow ring
  // next to the visible pixels, where a color step is what the eye reads as a seam (deltaE).
  // `referenceAt` / `paintedAt` hold the pixel index of each band sample (for the detrended spread).
  function sampleSeam(visible, patch, fill, { toVisible, toFill }) {
    const reference = [], painted = [], paired = [], seam = [], referenceAt = [], paintedAt = [];
    let referenceCount = 0, paintedCount = 0, seamCount = 0;
    const bandSquared = seamBand ** 2, narrowSquared = seamNarrow ** 2;
    for (let i = 0; i < fill.length; i += 1) {
      if (!fill[i] && toFill[i] <= bandSquared && visible[4 * i + 3] >= 128) referenceCount += 1;
      if (fill[i] && toVisible.distances[i] <= bandSquared && patch[4 * i + 3] >= 128) {
        paintedCount += 1;
        if (toVisible.distances[i] <= narrowSquared) seamCount += 1;
      }
    }
    const refStep = Math.max(1, Math.ceil(referenceCount / 8192));
    const patchStep = Math.max(1, Math.ceil(paintedCount / 8192));
    const seamStep = Math.max(1, Math.ceil(seamCount / 8192));
    let r = 0, p = 0, n = 0;
    for (let i = 0; i < fill.length; i += 1) {
      const off = 4 * i;
      if (!fill[i] && toFill[i] <= bandSquared && visible[off + 3] >= 128 && r++ % refStep === 0) {
        reference.push(rgbLab(visible, off));
        referenceAt.push(i);
      }
      if (!fill[i] || toVisible.distances[i] > bandSquared || patch[off + 3] < 128) continue;
      const inBand = p++ % patchStep === 0;
      const inSeam = toVisible.distances[i] <= narrowSquared && n++ % seamStep === 0;
      if (!inBand && !inSeam) continue;
      const lab = rgbLab(patch, off), near = rgbLab(visible, 4 * toVisible.nearest[i]);
      if (inBand) {
        painted.push(lab);
        paintedAt.push(i);
        paired.push([near, lab]);
      }
      if (inSeam) seam.push([near, lab]);
    }
    return { reference, painted, paired, seam, referenceAt, paintedAt };
  }

  const medianDeltaE = (pairs) => quantile(pairs.map(([a, b]) => deltaE2000(a, b)).sort((a, b) => a - b), 0.5);

  // D6: the narrow-band seam ΔE of scoreLayer (same samples, same pairing), except that a doubted seam pixel
  // (fringe, strand; see seamReference) is replaced by the solid background a few px further out. It only ranks
  // alignment candidates against each other; metrics, warnings and the retry check keep using scoreLayer's deltaE.
  // With no doubted seam pixel (every synthetic BENCH scene) it equals deltaE exactly.
  function trustedSeamDeltaE(visible, patch, fill, geometry) {
    const { distances, nearest } = geometry.toVisible, narrowSquared = seamNarrow ** 2;
    const reference = seamReference(visible, fill, geometry);
    if (reference.doubtFree(narrowSquared + 1)) return null;
    // seam(): the fill pixels within the narrow band in index order, i.e. sampleSeam's scan without the far pixels.
    const seam = reference.seam(), source = fillReader(patch, fill);
    let seamCount = 0;
    for (const i of seam) if (patch[4 * i + 3] >= 128) seamCount += 1;
    const seamStep = Math.max(1, Math.ceil(seamCount / 8192)), pairs = [];
    // No doubted seam pixel among the samples: identical to deltaE, the caller falls back to it.
    let doubted = false;
    for (let k = 0, n = 0; k < seam.length && !doubted; k += 1) {
      const i = seam[k];
      if (patch[4 * i + 3] < 128 || n++ % seamStep) continue;
      doubted = reference.doubt(nearest[i]) > 0;
    }
    if (!doubted) return null;
    for (let k = 0, n = 0; k < seam.length; k += 1) {
      const i = seam[k];
      if (patch[4 * i + 3] < 128 || n++ % seamStep) continue;
      const { doubt } = reference.doubtAt(nearest[i], source);
      let near = rgbLab(visible, 4 * nearest[i]);
      if (doubt) {
        const solid = reference.solid(nearest[i]);
        if (!solid) continue;
        near = near.map((value, c) => value + doubt * (solid[c] - value));
      }
      pairs.push([near, rgbLab(patch, 4 * i)]);
    }
    return pairs.length ? medianDeltaE(pairs) : null;
  }

  function scoreLayer(visible, patch, fill, geometry, width, height) {
    const { reference, painted, paired, seam, referenceAt, paintedAt } = sampleSeam(visible, patch, fill, geometry);
    const metrics = noLayerMetrics();
    if (paired.length && reference.length) {
      const clean = bandStats(reference), edited = bandStats(painted);
      metrics.deltaE = seam.length ? medianDeltaE(seam) : null;
      metrics.deltaEBand = medianDeltaE(paired);
      // Display only (limits, retry and ranking never read it): the seam ΔE that ignores doubted foreground-edge pixels.
      metrics.deltaETrusted = metrics.deltaE === null ? null : trustedSeamDeltaE(visible, patch, fill, geometry) ?? metrics.deltaE;
      metrics.lightness = edited.mean[0] - clean.mean[0];
      // Texture contrast: lightness spread after each band's own low-frequency trend is removed.
      const cleanTexture = detrendedSigma(reference, referenceAt, geometry.width);
      const editedTexture = detrendedSigma(painted, paintedAt, geometry.width);
      metrics.contrast = Math.max(1, editedTexture[0]) / Math.max(1, cleanTexture[0]);
      // Diagnostic only: the former whole-band ratio, which also counts the gradient each band spans.
      metrics.contrastRaw = Math.max(1, edited.sigma[0]) / Math.max(1, clean.sigma[0]);
    }
    const edge = alphaEdgeWidth(alphaPlane(patch), width, height, (i) => Boolean(fill[i]));
    if (edge !== null && geometry.visibleWidth !== null) metrics.edgeWidthRatio = edge / geometry.visibleWidth;
    return metrics;
  }

  function needsAlignmentRetry(metrics, patch, fill, geometry) {
    const { deltaE, lightness, contrast, edgeWidthRatio } = metrics;
    const limit = alignmentLimits;
    if (!patch.some((value, i) => i % 4 === 3 && value > 0)) return true;
    // A fully empty seam also needs a retry when the parts actually meet.
    if (deltaE === null && fill.some((on, i) => on && geometry.toVisible.distances[i] <= seamFeather ** 2)) return true;
    return (deltaE !== null && deltaE > limit.deltaEWarning) || (lightness !== null && Math.abs(lightness) > limit.lightness)
      || (contrast !== null && (contrast < limit.contrastMin || contrast > limit.contrastMax))
      || (edgeWidthRatio !== null && (edgeWidthRatio < limit.edgeWidthMin || edgeWidthRatio > limit.edgeWidthMax));
  }

  // D6: which visible seam pixels can be trusted as "the background right next to the fill".
  // On real cut-outs the visible pixel next to the fill is often not background: the occluder's anti-aliased fringe
  // (1–2px mix of subject and background) or a strand of the occluder that the label map gave to the background
  // (hair, a strap edge). Matching the fill to those pixels greys/darkens the whole fill and paints blobs around strands.
  // Two "solid" bands of the visible region back each seam pixel n: visible pixels `near`–`far` px and `far`–`outer` px
  // away from any non-visible pixel (medians over discs around n). n is doubted when its 3×3 median disagrees with the
  // first band by more than `tau` ΔE76 while the two bands agree with each other — the anomaly hugs the seam, so it is
  // the occluder's, not the background's (a background line running along the seam a few px out makes the two bands
  // disagree, and n stays trusted). n without any solid background within `far` px (a thin sliver) is fully doubted.
  // `tau` sits above every seam disagreement of the synthetic BENCH scenes (max 4.03), so clean seams keep the
  // original 3×3 behaviour bit for bit. `inside` is the disc radius for the matching fill-side median.
  const seamSolid = Object.freeze({ near: 3, far: 6, outer: 10, inside: 5, minimum: 6, tau: 4.5, ramp: 2, continued: 0.2 });

  function seamReference(visible, fill, geometry) {
    if (geometry.seamReference) return geometry.seamReference;
    const { width } = geometry, height = fill.length / width, limit = seamSolid;
    const isVisible = (j) => !fill[j] && visible[4 * j + 3] >= 128;
    const labs = new Map(), bands = new Map(), doubts = new Map();
    let depth = null;
    const lab = (j) => {
      let value = labs.get(j);
      if (!value) labs.set(j, value = rgbLab(visible, 4 * j));
      return value;
    };
    // Marginal median of `read(j)` over accepted pixels in a (2r+1)² square, or a disc when `disc` is set.
    const median = (center, radius, accept, read, disc = false, minimum = 1) => {
      const x = center % width, y = (center - x) / width, samples = [];
      for (let dy = -radius; dy <= radius; dy += 1) for (let dx = -radius; dx <= radius; dx += 1) {
        if (disc && dx * dx + dy * dy > radius * radius) continue;
        const a = x + dx, b = y + dy;
        if (a < 0 || b < 0 || a >= width || b >= height) continue;
        const j = b * width + a;
        if (accept(j)) samples.push(read(j));
      }
      return samples.length >= minimum ? marginalMedian(samples) : null;
    };
    const between = (from, to) => (j) => depth[j] >= from * from && depth[j] < to * to;
    // [solid band near–far, 3×3 median at n] for seam pixel n (null: too few pixels).
    const band = (n) => {
      if (!bands.has(n)) {
        // Everything outside the fill opaque (the usual case): "not visible" is the fill, whose distances exist already.
        depth ??= geometry.toFill && fill.every((on, j) => on || visible[4 * j + 3] >= 128) ? geometry.toFill
          : maskDistances(width, height, (j) => !isVisible(j)).distances;
        const first = median(n, limit.far, between(limit.near, limit.far), lab, true, limit.minimum);
        bands.set(n, [first, first && median(n, 1, isVisible, lab)]);
      }
      return bands.get(n);
    };
    const solid = (n) => n < 0 ? null : band(n)[0];
    const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // 0: trust the seam pixel n; 1: do not (ramps of `ramp` ΔE76 units around both conditions).
    const doubt = (n) => {
      if (n < 0) return 1;
      if (!doubts.has(n)) {
        const [first, near] = band(n);
        let value = 1;
        if (first) {
          const off = gap(near, first);
          value = clamp((off - limit.tau) / limit.ramp, 0, 1);
          // The check band far–outer is only needed (and only computed) for a seam pixel that disagrees.
          if (value) {
            const second = median(n, limit.outer, between(limit.far, limit.outer), lab, true, limit.minimum);
            value *= clamp((off / 2 - (second ? gap(first, second) : Infinity)) / limit.ramp, 0, 1);
          }
        }
        doubts.set(n, value);
      }
      return doubts.get(n);
    };
    // Fill side of seam pixel n, for one fill buffer (`reader`, see fillReader): `inside` is the median of the painted
    // fill within `inside` px of n. A structure that crosses the seam and continues into the fill (a real line of the
    // background that the fill paints on as well) is trusted again: when at least `continued` of the fill pixels
    // within 3px of n depart from `inside` the way n departs from its solid band, n is not doubted. A fringe or a strand
    // of the occluder exists only outside, so it stays doubted.
    const doubtAt = (n, reader) => {
      const base = doubt(n);
      if (!base) return { doubt: 0, inside: null };
      let cached = reader.seam.get(n);
      if (cached) return cached;
      const inside = median(n, limit.inside, reader.accept, reader.read, true), [first, near] = band(n);
      let value = base;
      if (inside && first) {
        const step = [0, 1, 2].map((c) => near[c] - first[c]), allowed = Math.max(limit.tau, Math.hypot(...step) / 2);
        const x = n % width, y = (n - x) / width;
        let count = 0, like = 0;
        for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) {
          const a = x + dx, b = y + dy;
          if (dx * dx + dy * dy > 9 || a < 0 || b < 0 || a >= width || b >= height || !reader.accept(b * width + a)) continue;
          const value = reader.read(b * width + a);
          count += 1;
          if (Math.hypot(...[0, 1, 2].map((c) => value[c] - inside[c] - step[c])) <= allowed) like += 1;
        }
        const share = count ? like / count : 0;
        value = base * (1 - clamp((share - limit.continued / 2) / (limit.continued / 2), 0, 1));
      }
      reader.seam.set(n, cached = { doubt: value, inside });
      return cached;
    };
    // Fill pixels within `seamNarrow` px of the visible part, in index order (the order every seam scan uses).
    let seamPixels = null;
    const seam = () => {
      if (!seamPixels) {
        const { distances } = geometry.toVisible, narrowSquared = seamNarrow ** 2, list = [];
        for (let i = 0; i < fill.length; i += 1) if (fill[i] && distances[i] <= narrowSquared) list.push(i);
        seamPixels = Int32Array.from(list);
      }
      return seamPixels;
    };
    // True when no fill pixel closer than sqrt(`below`) px has a doubted seam pixel: the seam is clean there and the
    // D6 lookups would all return 0 (every synthetic BENCH scene), so callers skip them. Speed only, same results.
    const clean = new Map();
    const doubtFree = (below) => {
      if (!clean.has(below)) {
        const { distances, nearest } = geometry.toVisible;
        let free = true;
        for (const i of seam()) if (distances[i] < below && doubt(nearest[i]) > 0) { free = false; break; }
        clean.set(below, free);
      }
      return clean.get(below);
    };
    return (geometry.seamReference = { isVisible, lab, median, solid, doubt, doubtAt, seam, doubtFree });
  }

  // Lab reader with a cache over a fixed pixel buffer, and the "painted fill pixel" test for it.
  function fillReader(pixels, fill) {
    const labs = new Map();
    return {
      seam: new Map(),
      accept: (j) => Boolean(fill[j]) && pixels[4 * j + 3] >= 128,
      read: (j) => {
        let value = labs.get(j);
        if (!value) labs.set(j, value = rgbLab(pixels, 4 * j));
        return value;
      },
    };
  }

  // The ±3 seam feather: pulls fill pixels within `seamFeather` px toward their nearest visible pixel. Doubted seam
  // pixels (fringe, strands) are not pulled toward; there is nothing trustworthy to blend into within 3px.
  // `source` is a fillReader over the fill as it was before this pass (the pass rewrites pixels as it goes), or null
  // when the caller checked that the feather band is doubt-free (seamReference.doubtFree).
  function seamPull(lab, i, weight, visible, fill, geometry, source) {
    const n = geometry.toVisible.nearest[i];
    const reference = source && seamReference(visible, fill, geometry);
    const trust = source ? 1 - (reference.doubt(n) && reference.doubtAt(n, source).doubt) : 1;
    if (!trust) return;
    const target = rgbLab(visible, 4 * n);
    for (let c = 0; c < 3; c += 1) lab[c] += trust * weight * clamp(target[c] - lab[c], -3, 3);
  }

  // The seam feather on its own, for pipelines that apply it after the spatial field (see alignTwoStage).
  function featherSeam(visible, patch, fill, geometry) {
    const { distances } = geometry.toVisible, reference = seamReference(visible, fill, geometry);
    // The fill-side check of a doubted seam pixel reads the fill as it was before this pass.
    const source = reference.doubtFree(seamFeather ** 2) ? null : fillReader(patch.slice(), fill);
    for (const i of reference.seam()) {
      if (distances[i] >= seamFeather ** 2 || !patch[4 * i + 3]) continue;
      const o = 4 * i, weight = clamp((seamFeather - Math.sqrt(distances[i])) / (seamFeather - 1), 0, 1);
      if (!weight) continue;
      const lab = rgbLab(patch, o);
      seamPull(lab, i, weight, visible, fill, geometry, source);
      writeLab(patch, o, lab);
    }
  }

  // `shape` covers edge width, the 1px gap and the alpha feather; `color` the global color transform;
  // `feather` the ±3 color pull toward the seam (only together with `color`).
  // `pulled` (a Map) receives the Lab of every pixel before its seam pull, so the caller can undo the feather.
  function alignPatch(original, visible, patch, fill, geometry, { color = true, shape = true, feather = true, pulled = null } = {}) {
    const { width, height } = original;
    const { reference, painted, referenceAt, paintedAt } = color ? sampleSeam(visible, patch, fill, geometry) : {};
    const shiftColor = color && reference.length && painted.length
      ? seamColorTransform(reference, painted, referenceAt, paintedAt, geometry.width) : null;
    if (!shape && !shiftColor) return;
    if (shape) matchEdgeWidth(patch, width, height, fill, geometry.visibleWidth);
    let paintedDistance;
    const source = shiftColor && feather && !seamReference(visible, fill, geometry).doubtFree(seamFeather ** 2)
      ? fillReader(patch.slice(), fill) : null;
    for (let i = 0; i < fill.length; i += 1) {
      const o = i * 4;
      if (!fill[i]) continue;
      const distance = Math.sqrt(geometry.toVisible.distances[i]);
      const weight = clamp((seamFeather - distance) / (seamFeather - 1), 0, 1);
      const near = 4 * geometry.toVisible.nearest[i];
      if (!patch[o + 3]) {
        if (!shape || distance !== 1) continue;
        paintedDistance ??= maskDistances(width, height, (n) => Boolean(patch[4 * n + 3]), true);
        if (paintedDistance.distances[i] > seamFeather ** 2) continue;
        const from = 4 * paintedDistance.nearest[i];
        for (let c = 0; c < 3; c += 1) patch[o + c] = patch[from + c];
      }
      if (shiftColor) {
        const lab = shiftColor(rgbLab(patch, o));
        if (weight && feather) {
          pulled?.set(i, lab.slice());
          seamPull(lab, i, weight, visible, fill, geometry, source);
        }
        writeLab(patch, o, lab);
      }
      if (weight && shape) patch[o + 3] += weight * (visible[near + 3] - patch[o + 3]);
    }
  }

  // D1: a residual, position-dependent color correction after the global transform. The correction measured on the
  // seam is spread into the fill as a harmonic (Laplace) field on a coarse grid, so only low frequencies change.
  const spatialStrengths = Object.freeze({
    normal: { lightness: 30, chroma: 35, ring: 2, radius: 1 },
    strong: { lightness: 45, chroma: 52.5, ring: 4, radius: 2 },
  });
  const fieldSide = 256;

  function marginalMedian(samples) {
    if (!samples.length) return null;
    const values = new Float64Array(samples.length), middle = samples.length >> 1, result = [0, 0, 0];
    for (let c = 0; c < 3; c += 1) {
      for (let k = 0; k < samples.length; k += 1) values[k] = samples[k][c];
      values.sort();
      result[c] = samples.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    }
    return result;
  }

  function relaxField(state, values, width, height, iterations) {
    const omega = 1.7;
    for (let pass = 0; pass < iterations; pass += 1) {
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (state[i] !== 1) continue;
        let count = 0, l = 0, a = 0, b = 0;
        for (let k = 0; k < 4; k += 1) {
          const j = k === 0 ? (x > 0 ? i - 1 : -1) : k === 1 ? (x + 1 < width ? i + 1 : -1)
            : k === 2 ? (y > 0 ? i - width : -1) : (y + 1 < height ? i + width : -1);
          if (j < 0 || !state[j]) continue;
          count += 1;
          l += values[3 * j];
          a += values[3 * j + 1];
          b += values[3 * j + 2];
        }
        if (!count) continue;
        values[3 * i] += omega * (l / count - values[3 * i]);
        values[3 * i + 1] += omega * (a / count - values[3 * i + 1]);
        values[3 * i + 2] += omega * (b / count - values[3 * i + 2]);
      }
    }
  }

  // Cells: 0 outside the fill (Neumann), 1 free, 2 fixed seam value. Coarse solutions seed the finer level.
  function solveHarmonic(state, values, width, height) {
    if (Math.max(width, height) <= 12) {
      const mean = [0, 0, 0];
      let fixed = 0;
      for (let i = 0; i < state.length; i += 1) {
        if (state[i] !== 2) continue;
        fixed += 1;
        for (let c = 0; c < 3; c += 1) mean[c] += values[3 * i + c];
      }
      for (let i = 0; i < state.length; i += 1) {
        if (state[i] === 1) for (let c = 0; c < 3; c += 1) values[3 * i + c] = fixed ? mean[c] / fixed : 0;
      }
      relaxField(state, values, width, height, 200);
      return;
    }
    const cw = Math.ceil(width / 2), ch = Math.ceil(height / 2);
    const coarseState = new Uint8Array(cw * ch), coarse = new Float32Array(cw * ch * 3), weight = new Uint16Array(cw * ch);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x, j = (y >> 1) * cw + (x >> 1);
      if (state[i] === 2) {
        coarseState[j] = 2;
        weight[j] += 1;
        for (let c = 0; c < 3; c += 1) coarse[3 * j + c] += values[3 * i + c];
      } else if (state[i] && !coarseState[j]) coarseState[j] = 1;
    }
    for (let j = 0; j < weight.length; j += 1) if (weight[j]) for (let c = 0; c < 3; c += 1) coarse[3 * j + c] /= weight[j];
    solveHarmonic(coarseState, coarse, cw, ch);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x, j = (y >> 1) * cw + (x >> 1);
      if (state[i] === 1) for (let c = 0; c < 3; c += 1) values[3 * i + c] = coarse[3 * j + c];
    }
    relaxField(state, values, width, height, 40);
  }

  // Fill regions without any seam sample (islands) keep a zero correction.
  function clearUnanchored(state, values, width, height) {
    const seen = new Uint8Array(state.length), stack = [];
    for (let start = 0; start < state.length; start += 1) {
      if (!state[start] || seen[start]) continue;
      const members = [];
      let anchored = false;
      seen[start] = 1;
      stack.push(start);
      while (stack.length) {
        const i = stack.pop(), x = i % width;
        members.push(i);
        anchored ||= state[i] === 2;
        for (const j of [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width]) {
          if (j >= 0 && j < state.length && state[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
      if (!anchored) for (const i of members) values.fill(0, 3 * i, 3 * i + 3);
    }
  }

  function spatialAlign(visible, patch, raw, fill, geometry, width, height, strength = 'normal', stats = null) {
    const limit = spatialStrengths[strength] ?? spatialStrengths.normal;
    const reference = seamReference(visible, fill, geometry);
    const { distances, nearest } = geometry.toVisible;
    const ringSquared = limit.ring ** 2, radius = limit.radius;
    const scale = Math.max(1, Math.ceil(Math.max(width, height) / fieldSide));
    const gw = Math.ceil(width / scale), gh = Math.ceil(height / scale);
    const state = new Uint8Array(gw * gh), field = new Float32Array(gw * gh * 3), counts = new Uint32Array(gw * gh);
    const cache = (pixels) => {
      const labs = new Map();
      return (i) => {
        let lab = labs.get(i);
        if (!lab) labs.set(i, lab = rgbLab(pixels, 4 * i));
        return lab;
      };
    };
    const patchSide = fillReader(patch, fill), rawSide = fillReader(raw, fill);
    const visibleLab = cache(visible), patchLab = patchSide.read, rawLab = rawSide.read;
    const around = (center, accept, lab) => {
      const x = center % width, y = (center - x) / width, samples = [];
      for (let dy = -radius; dy <= radius; dy += 1) for (let dx = -radius; dx <= radius; dx += 1) {
        const a = x + dx, b = y + dy;
        if (a < 0 || b < 0 || a >= width || b >= height) continue;
        const j = b * width + a;
        if (accept(j)) samples.push(lab(j));
      }
      return marginalMedian(samples);
    };
    const { isVisible } = reference;
    const painted = (j) => fill[j] && patch[4 * j + 3] >= 128, unaligned = (j) => fill[j] && raw[4 * j + 3] >= 128;
    // A doubt-free anchor ring skips the per-anchor D6 lookups (they would all return doubt 0).
    const clean = reference.doubtFree(ringSquared + 1), trusted = { doubt: 0, inside: null };
    let used = 0, mismatched = 0, doubted = 0, unsupported = 0;
    for (let i = 0; i < fill.length; i += 1) {
      if (!fill[i]) continue;
      const x = i % width, y = (i - x) / width, cell = Math.floor(y / scale) * gw + Math.floor(x / scale);
      if (!state[cell]) state[cell] = 1;
      if (patch[4 * i + 3] < 128 || distances[i] > ringSquared || nearest[i] < 0) continue;
      // D6: a doubted seam pixel (fringe, strand) is replaced by window medians on both sides: the solid background a
      // few px out against the fill around this pixel at the same scale, so the pair stays like for like (a real
      // line crossing the seam is in both medians or in neither). No solid background nearby: no anchor here.
      const { doubt, inside } = clean ? trusted : reference.doubtAt(nearest[i], patchSide);
      let target = null, current = null, before = null;
      if (doubt < 1) {
        target = around(nearest[i], isVisible, visibleLab);
        current = around(i, painted, patchLab);
        before = around(i, unaligned, rawLab) ?? current;
      }
      if (doubt > 0) {
        doubted += 1;
        const solid = reference.solid(nearest[i]);
        if (!solid || !inside) {
          unsupported += 1;
          continue;
        }
        const previous = reference.doubtAt(nearest[i], rawSide).inside ?? reference.median(nearest[i], seamSolid.inside, unaligned, rawLab, true) ?? inside;
        const mix = (a, b) => a ? a.map((value, c) => value + doubt * (b[c] - value)) : b;
        target = mix(target, solid);
        current = mix(current, inside);
        before = mix(before, previous);
      }
      if (!target || !current) continue;
      const total = target.map((value, c) => value - before[c]);
      if (Math.abs(total[0]) > limit.lightness || Math.abs(total[1]) > limit.chroma || Math.abs(total[2]) > limit.chroma) {
        mismatched += 1;
        continue;
      }
      used += 1;
      state[cell] = 2;
      counts[cell] += 1;
      field[3 * cell] += clamp(target[0] - current[0], -limit.lightness, limit.lightness);
      field[3 * cell + 1] += clamp(target[1] - current[1], -limit.chroma, limit.chroma);
      field[3 * cell + 2] += clamp(target[2] - current[2], -limit.chroma, limit.chroma);
    }
    if (stats) Object.assign(stats, { anchors: used + mismatched + unsupported, doubted, unsupported });
    // No seam (island, empty fill) or mostly a different subject than its surroundings: leave it to a retry.
    if (!used || mismatched > used) return false;
    for (let j = 0; j < counts.length; j += 1) if (counts[j]) for (let c = 0; c < 3; c += 1) field[3 * j + c] /= counts[j];
    solveHarmonic(state, field, gw, gh);
    clearUnanchored(state, field, gw, gh);
    // Bilinear upsampling that ignores cells outside the fill.
    for (let y = 0, i = 0; y < height; y += 1) {
      const gy = (y + 0.5) / scale - 0.5, y0 = Math.floor(gy), fy = gy - y0;
      for (let x = 0; x < width; x += 1, i += 1) {
        const o = 4 * i;
        if (!fill[i] || !patch[o + 3]) continue;
        const gx = (x + 0.5) / scale - 0.5, x0 = Math.floor(gx), fx = gx - x0;
        let total = 0, l = 0, a = 0, b = 0;
        for (let k = 0; k < 4; k += 1) {
          const cx = x0 + (k & 1), cy = y0 + (k >> 1);
          const w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
          if (!w || cx < 0 || cy < 0 || cx >= gw || cy >= gh) continue;
          const j = cy * gw + cx;
          if (!state[j]) continue;
          total += w;
          l += w * field[3 * j];
          a += w * field[3 * j + 1];
          b += w * field[3 * j + 2];
        }
        if (!total) {
          const j = Math.floor(y / scale) * gw + Math.floor(x / scale);
          total = 1;
          l = field[3 * j];
          a = field[3 * j + 1];
          b = field[3 * j + 2];
        }
        l /= total; a /= total; b /= total;
        if (Math.abs(l) + Math.abs(a) + Math.abs(b) < 0.05) continue;
        const lab = rgbLab(patch, o);
        writeLabFast(patch, o, lab[0] + l, lab[1] + a, lab[2] + b);
      }
    }
    return true;
  }

  // D5: local texture/contrast matching (no model call). A fill painted much grainier than its surroundings cannot be
  // fixed by the global gain (capped at 0.8–1.25) nor by a second model call; instead the fill's Lab is split into a
  // low-pass (kept) and a high-pass (scaled by k) so its detrended spread matches the reference band.
  // - Mostly a suppressor: k ≥ kMin; amplification only up to kMax and only when the whole shortfall fits in that
  //   range — a fill that is far too flat is left as it is (retry and warning still handle it).
  // - |k − 1| < deadband is a no-op, so fills whose texture already matches are not touched.
  // - k is solved per channel so the detrended spread (the contrast metric's own yardstick, incl. its 1-unit floor)
  //   of the result equals the reference band's; protected pixels and mid frequencies are accounted for exactly.
  // - Lines and strong edges (score 3–5 robust σ on the plain high-pass or a lightly smoothed band-pass) are
  //   dilated by the low-pass radius + 1 and kept at full amplitude together with their halo.
  // - The decomposition only sees the fill (normalized convolution), with one twicing pass to cancel the one-sided bias
  //   at the seam; the gain also eases in over the first fill pixel next to the visible part.
  const textureLimits = Object.freeze({ kMin: 0.25, kMax: 1.5, deadband: 0.1, edgeLow: 3, edgeHigh: 5, feather: 2 });

  // Three running-sum box passes per axis ≈ Gaussian with σ = sqrt(((2r+1)² − 1) / 4); zero outside the plane.
  function boxBlur3(source, width, height, radius) {
    const across = new Float32Array(source.length), result = new Float32Array(source.length);
    const sums = new Float64Array(width), scale = 1 / (2 * radius + 1);
    let from = source;
    for (let pass = 0; pass < 3; pass += 1) {
      for (let y = 0; y < height; y += 1) {
        const row = y * width;
        let sum = 0;
        for (let x = 0; x <= radius && x < width; x += 1) sum += from[row + x];
        for (let x = 0; x < width; x += 1) {
          across[row + x] = sum * scale;
          if (x + radius + 1 < width) sum += from[row + x + radius + 1];
          if (x >= radius) sum -= from[row + x - radius];
        }
      }
      sums.fill(0);
      for (let y = 0; y <= radius && y < height; y += 1) for (let x = 0, row = y * width; x < width; x += 1) sums[x] += across[row + x];
      for (let y = 0; y < height; y += 1) {
        const row = y * width, add = (y + radius + 1) * width, drop = (y - radius) * width;
        const adding = y + radius + 1 < height, dropping = y >= radius;
        for (let x = 0; x < width; x += 1) {
          result[row + x] = sums[x] * scale;
          if (adding) sums[x] += across[add + x];
          if (dropping) sums[x] -= across[drop + x];
        }
      }
      from = result;
    }
    return result;
  }

  // Separable running maximum (dilation) of a non-negative plane.
  function maxFilter(source, width, height, radius) {
    const across = new Float32Array(source.length), result = new Float32Array(source.length);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        let best = 0;
        for (let d = Math.max(0, x - radius), end = Math.min(width - 1, x + radius); d <= end; d += 1) best = Math.max(best, source[row + d]);
        across[row + x] = best;
      }
    }
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      let best = 0;
      for (let d = Math.max(0, y - radius), end = Math.min(height - 1, y + radius); d <= end; d += 1) best = Math.max(best, across[d * width + x]);
      result[y * width + x] = best;
    }
    return result;
  }

  // Low-pass of `values` over the support only, plus one twicing pass (low += blur of the residual).
  // `plain` receives the low-pass before twicing (the edge detector wants the wider, untwiced response).
  function supportLowPass(values, support, mass, width, height, radius, plain = null) {
    const weighted = new Float32Array(values.length);
    for (let i = 0; i < values.length; i += 1) if (support[i]) weighted[i] = values[i];
    const first = boxBlur3(weighted, width, height, radius);
    for (let i = 0; i < values.length; i += 1) {
      if (!support[i]) { first[i] = 0; weighted[i] = 0; continue; }
      first[i] /= mass[i];
      weighted[i] = values[i] - first[i];
    }
    plain?.set(first);
    const residual = boxBlur3(weighted, width, height, radius);
    for (let i = 0; i < values.length; i += 1) if (support[i]) first[i] += residual[i] / mass[i];
    return first;
  }

  const textureRadius = (side) => clamp(Math.round(side / 600), 2, 4);

  function matchTexture(visible, raw, fill, geometry, width, height, side) {
    const info = { applied: false, k: [1, 1, 1], needed: [null, null, null], radius: textureRadius(side), protectedShare: 0 };
    const { reference, painted, referenceAt, paintedAt } = sampleSeam(visible, raw, fill, geometry);
    if (reference.length < 12 || painted.length < 12) return { patch: null, info };
    const limit = textureLimits, radius = info.radius;
    const target = detrendedSigma(reference, referenceAt, width).map((sigma) => Math.max(1, sigma));
    const current = detrendedSigma(painted, paintedAt, width);
    // Cheap screen: channels whose painted spread is already within the dead band (or below 1 unit) are left alone.
    const channels = [0, 1, 2].filter((c) => current[c] > 1 && Math.abs(current[c] / target[c] - 1) >= limit.deadband);
    if (!channels.length) return { patch: null, info };
    const support = new Uint8Array(fill.length);
    let supported = 0;
    for (let i = 0; i < fill.length; i += 1) if (fill[i] && raw[4 * i + 3] >= 128) { support[i] = 1; supported += 1; }
    const planes = [0, 1, 2].map(() => new Float32Array(fill.length));
    for (let i = 0; i < fill.length; i += 1) {
      if (!support[i]) continue;
      const lab = rgbLab(raw, 4 * i);
      planes[0][i] = lab[0]; planes[1][i] = lab[1]; planes[2][i] = lab[2];
    }
    const mass = boxBlur3(support.map((on) => on), width, height, radius);
    const lows = [], wide = new Float32Array(fill.length);
    for (const c of [0, ...channels.filter((c) => c)]) {
      lows[c] = supportLowPass(planes[c], support, mass, width, height, radius, c ? null : wide);
    }
    // Protection: two detectors on L against the untwiced low-pass, each normalized by its own robust (median-based)
    // noise level. The plain high-pass catches 1px strokes; the band-pass of a lightly smoothed L catches wider lines
    // and edges whose per-pixel contrast is close to the grain (isolated spikes average out there, strokes do not).
    const smallMass = boxBlur3(support.map((on) => on), width, height, 1);
    const smooth = boxBlur3(planes[0].map((value, i) => support[i] ? value : 0), width, height, 1);
    const edge = new Float32Array(fill.length), band = new Float32Array(fill.length), sampleBand = [], sampleFine = [];
    const stride = Math.max(1, Math.floor(supported / 65536));
    for (let i = 0, n = 0; i < fill.length; i += 1) {
      if (!support[i]) continue;
      band[i] = Math.abs(smooth[i] / smallMass[i] - wide[i]);
      edge[i] = Math.abs(planes[0][i] - wide[i]);
      if (n++ % stride === 0) { sampleBand.push(band[i]); sampleFine.push(edge[i]); }
    }
    const robust = (values) => Math.max(0.2, quantile(Float32Array.from(values).sort(), 0.5) / 0.6745);
    const fineNoise = robust(sampleFine), bandNoise = robust(sampleBand);
    let guard = null, edges = 0, guarded = 0;
    const low = limit.edgeLow, high = limit.edgeHigh;
    for (let i = 0; i < fill.length; i += 1) {
      const score = Math.max(edge[i] / fineNoise, band[i] / bandNoise);
      const t = support[i] ? clamp((score - low) / (high - low), 0, 1) : 0;
      edge[i] = t * t * (3 - 2 * t);
      if (t) edges += 1;
    }
    if (edges) {
      guard = boxBlur3(maxFilter(edge, width, height, radius + 1), width, height, 1);
      for (let i = 0; i < fill.length; i += 1) if (support[i] && guard[i] > 0.5) guarded += 1;
    }
    info.protectedShare = guarded / supported;
    // Solve k per channel so the detrended spread of low + guard·h + k·(1 − guard)·h equals the reference spread.
    // With u = low + guard·h and v = (1 − guard)·h, σ²(k) = σ²(u) + k·(σ²(u + v) − σ²(u) − σ²(v)) + k²·σ²(v).
    for (const c of channels) {
      const u = [], v = [], uv = [];
      for (const i of paintedAt) {
        const h = planes[c][i] - lows[c][i], g = guard ? guard[i] : 0;
        u.push([lows[c][i] + g * h, 0, 0]);
        v.push([(1 - g) * h, 0, 0]);
        uv.push([planes[c][i], 0, 0]);
      }
      const su = detrendedSigma(u, paintedAt, width)[0] ** 2, sv = detrendedSigma(v, paintedAt, width)[0] ** 2;
      const suv = detrendedSigma(uv, paintedAt, width)[0] ** 2, goal = target[c] ** 2;
      if (sv < 1e-6) continue;
      const b = suv - su - sv, discriminant = b * b - 4 * sv * (su - goal);
      const needed = discriminant < 0 ? 0 : (-b + Math.sqrt(discriminant)) / (2 * sv);
      info.needed[c] = needed;
      let k = 1;
      if (needed < 1 - limit.deadband) k = Math.max(limit.kMin, needed);
      else if (needed > 1 + limit.deadband && needed <= limit.kMax) k = needed;
      info.k[c] = k;
    }
    if (info.k.every((k) => k === 1)) return { patch: null, info };
    info.applied = true;
    const patch = raw.slice(), { distances } = geometry.toVisible, lab = [0, 0, 0];
    for (let i = 0; i < fill.length; i += 1) {
      if (!support[i]) continue;
      const ease = clamp(Math.sqrt(distances[i]) / limit.feather, 0, 1), protect = guard ? guard[i] : 0;
      for (let c = 0; c < 3; c += 1) {
        const k = info.k[c];
        lab[c] = planes[c][i];
        if (k === 1) continue;
        const gain = 1 + (k + (1 - k) * protect - 1) * ease;
        lab[c] = lows[c][i] + (planes[c][i] - lows[c][i]) * gain;
      }
      writeLabFast(patch, 4 * i, lab[0], lab[1], lab[2]);
    }
    return { patch, info };
  }

  // Rank alignment candidates: passing the retry check first, then the visible seam.
  // Within the same retry status the trusted seam ΔE decides (equal to deltaE unless the seam has fringe/strands).
  const alignmentRank = ({ metrics, retry, trusted }) => [retry ? 1 : 0, trusted ?? metrics.deltaE ?? Infinity];
  const betterAlignment = (a, b) => {
    const [ra, da] = alignmentRank(a), [rb, db] = alignmentRank(b);
    return ra !== rb ? ra < rb : da < db;
  };

  // D3: global transform → score → (if not settled, or forced) spatial field → score; keep the best candidate.
  // `strong` also evaluates the normal field, so it is never worse than `normal`.
  // D5 runs first, on the untouched fill: the color stages below only change means, gains and low frequencies, and
  // with the grain already at the reference level the global gain no longer has to squash everything (lines included)
  // against its 0.8 cap. Everything downstream starts from the texture-matched fill instead of `raw`.
  function alignTwoStage(box, clean, raw, selection, geometry, { force = false, strength = 'normal', texture = true, side } = {}) {
    const now = () => globalThis.performance?.now() ?? Date.now();
    const { width, height } = box;
    const candidate = (patch, stage) => {
      const metrics = scoreLayer(clean, patch, selection, geometry, width, height);
      const trusted = metrics.deltaETrusted;
      return { patch, metrics, retry: needsAlignmentRetry(metrics, patch, selection, geometry), stage, trusted };
    };
    const settled = ({ metrics, retry }) => !retry && (metrics.deltaE === null || metrics.deltaE <= alignmentLimits.deltaETarget);
    const textureStarted = now();
    const matched = texture ? matchTexture(clean, raw, selection, geometry, width, height, side ?? Math.max(width, height)) : null;
    const textureMs = now() - textureStarted;
    if (matched?.patch) raw = matched.patch;
    const started = now();
    const patch = raw.slice(), pulled = new Map();
    alignPatch(box, clean, patch, selection, geometry, { pulled });
    const stages = { texture: matched ? { ...matched.info, ms: textureMs } : null, global: null, spatial: null,
      globalMs: now() - started, spatialMs: null, fieldPasses: 0, seam: null };
    const global = candidate(patch, 'global');
    stages.global = global.metrics;
    // Diagnostics: trusted seam ΔE (see trustedSeamDeltaE) of the global candidate, the best field and the result.
    stages.trusted = { global: global.trusted, spatial: null, final: global.trusted };
    // Fills that D5 changed used to fail on contrast at every rung and so always ran the whole ladder below (and then a
    // second model call). They may now settle early, just under the ΔE target; keep running the whole ladder for them
    // (best candidate wins) so D5 never costs seam ΔE. That is still cheaper than before: no second call.
    const exhaustive = Boolean(matched?.patch);
    if (!force && !exhaustive && settled(global)) return { ...global, stages };
    const fieldStarted = now();
    // D6: the field is measured on the fill before the ±3 seam feather and the feather is applied last. Measured after
    // it, the anchors within 3px of the seam see a residual already shrunk by up to 3 Lab, the harmonic field carries
    // that smaller value inward, and the interior keeps up to 3 Lab of the error (seam fine, error growing inward).
    const plain = patch.slice();
    for (const [i, lab] of pulled) writeLab(plain, 4 * i, lab);
    const seamStats = {};
    let best = global, bestSpatial = null, shaped = null;
    // `late`: field before the feather (D6). The former order (feather, then field) stays a fallback candidate when the
    // best late field candidate has a clean seam but fails another check: its partial correction can stay inside a
    // limit (e.g. the band lightness, which is not 0 even for the true backdrop on some layouts) that the fuller
    // correction crosses. With the seam itself over the warning line the fallback cannot help and is skipped.
    const ladder = (start, late) => {
      for (const level of strength === 'strong' ? ['normal', 'strong'] : ['normal']) {
        const local = start.slice();
        stages.fieldPasses += 1;
        if (!spatialAlign(clean, local, raw, selection, geometry, width, height, level, seamStats)) continue;
        stages.seam ??= { ...seamStats };
        if (late) featherSeam(clean, local, selection, geometry);
        let spatial = candidate(local, 'spatial');
        if (exhaustive || !settled(spatial)) {
          // The global transform above was fitted before the low-frequency error was removed (its gain uses the
          // detrended spread, but the mean shift and trends beyond a quadratic still see that error). Re-order instead:
          // field on the unscaled fill, then the global transform once, then the field again for its residual.
          if (!shaped) {
            shaped = raw.slice();
            alignPatch(box, clean, shaped, selection, geometry, { color: false });
          }
          const refined = shaped.slice();
          stages.fieldPasses += 2;
          if (spatialAlign(clean, refined, raw, selection, geometry, width, height, level)) {
            alignPatch(box, clean, refined, selection, geometry, { shape: false, feather: !late });
            spatialAlign(clean, refined, raw, selection, geometry, width, height, level);
            if (late) featherSeam(clean, refined, selection, geometry);
            const second = candidate(refined, 'spatial');
            if (betterAlignment(second, spatial)) spatial = second;
          }
        }
        if (!bestSpatial || betterAlignment(spatial, bestSpatial)) bestSpatial = spatial;
        if (betterAlignment(spatial, best)) best = spatial;
      }
    };
    ladder(plain, true);
    const { deltaE: lateSeam = null } = bestSpatial?.metrics ?? {};
    if (bestSpatial?.retry && lateSeam !== null && lateSeam <= alignmentLimits.deltaEWarning) ladder(patch, false);
    stages.spatialMs = now() - fieldStarted;
    stages.spatial = bestSpatial?.metrics ?? null;
    stages.trusted.spatial = bestSpatial?.trusted ?? null;
    stages.trusted.final = best.trusted;
    return { ...best, stages };
  }

  // Describe the visible surroundings of the fill for the second model attempt.
  function surroundingHint(clean, selection, geometry, width) {
    let r = 0, g = 0, b = 0, count = 0, sx = 0, sy = 0, sl = 0, sxx = 0, syy = 0, sxl = 0, syl = 0;
    const bandSquared = seamBand ** 2;
    for (let i = 0; i < selection.length; i += 1) {
      const o = 4 * i;
      if (selection[i] || geometry.toFill[i] > bandSquared || clean[o + 3] < 128) continue;
      const x = i % width, y = (i - x) / width, l = rgbLab(clean, o)[0];
      r += clean[o]; g += clean[o + 1]; b += clean[o + 2]; count += 1;
      sx += x; sy += y; sl += l; sxx += x * x; syy += y * y; sxl += x * l; syl += y * l;
    }
    if (count < 12) return '';
    const mean = [r, g, b].map((value) => Math.round(value / count));
    const slope = (sv, svv, svl) => {
      const variance = svv / count - (sv / count) ** 2;
      return variance > 1 ? (svl / count - sv / count * sl / count) / variance : 0;
    };
    const horizontal = slope(sx, sxx, sxl), vertical = slope(sy, syy, syl);
    const spanX = Math.sqrt(Math.max(0, sxx / count - (sx / count) ** 2)), spanY = Math.sqrt(Math.max(0, syy / count - (sy / count) ** 2));
    const changeX = horizontal * spanX * 2, changeY = vertical * spanY * 2;
    const directions = [];
    if (Math.abs(changeX) >= 4) directions.push(changeX > 0 ? '左暗右亮' : '左亮右暗');
    if (Math.abs(changeY) >= 4) directions.push(changeY > 0 ? '上暗下亮' : '上亮下暗');
    return `周围可见区域平均色约 ${hexRgb(mean)}，明暗${directions.length ? `为${directions.join('、')}` : '较均匀'}，补画须与之衔接。`;
  }

  function combinePatch(visible, patch, fill, sourceWidth, box) {
    const pixels = visible.slice();
    for (let y = 0; y < box.height; y += 1) {
      const sourceRow = ((box.y + y) * sourceWidth + box.x) * 4, patchRow = y * box.width;
      for (let x = 0; x < box.width; x += 1) {
        const i = patchRow + x, from = i * 4, to = sourceRow + 4 * x;
        if (fill[i] && !visible[to + 3]) {
          pixels[to] = patch[from];
          pixels[to + 1] = patch[from + 1];
          pixels[to + 2] = patch[from + 2];
          pixels[to + 3] = patch[from + 3];
        }
      }
    }
    return pixels;
  }

  async function renderFill(original, labels, partIndex, fill, name, visible, options) {
    const { width, height } = original;
    const { signal, repaintImage: repaint = repaintImage, onAttempt, onRetry } = options;
    abortIfRequested(signal);
    const box = fillBox(fill, width, height);
    if (!box) return { dataUrl: await pixelPng(width, height, visible), metrics: noLayerMetrics() };
    const key = selectKey(visible, partIndex, labels);
    const keyColor = hexRgb(key);
    const input = new Uint8ClampedArray(original.pixels.length);
    for (let i = 0; i < input.length; i += 4) {
      const alpha = visible[i + 3] / 255;
      for (let c = 0; c < 3; c += 1) input[i + c] = visible[i + c] * alpha + key[c] * (1 - alpha);
      input[i + 3] = 255;
    }
    const [sourceUrl, maskUrl] = await Promise.all([
      pixelPng(width, height, input), encodeFillMask(fill, original),
    ]);
    const { clean, selection, geometry } = layerCalibration(original, labels, partIndex, fill, visible, box);
    const prompt = `补全被遮挡的「${name}」，延续原有画风、颜色、光照与线条。仅在白色遮挡蒙版内补画当前部位。新内容应接续现有部位。其余区域保留均匀纯色键色 ${keyColor}，不得改成其他颜色、加阴影或出现纹理。保留画布与像素位置。`;
    const job = { source: { dataUrl: sourceUrl }, mask: { dataUrl: maskUrl }, prompt, layerRepaint: { keyColor } };
    const retryJob = () => {
      const hint = surroundingHint(clean, selection, geometry, box.width);
      return hint ? { ...job, prompt: `${prompt}${hint}` } : job;
    };
    let best;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      abortIfRequested(signal);
      if (attempt === 2) onRetry?.(best.metrics);
      onAttempt?.(attempt);
      let paintedPixels;
      try {
        const request = attempt === 1 ? job : retryJob();
        const image = await abortableLayer(() => repaint(request, { signal }), signal);
        const painted = await abortableLayer(() => imagePixels({ dataUrl: image?.dataUrl ?? image, width, height }, { signal }), signal);
        paintedPixels = cropLayerBytes(painted.pixels, width, box, 4);
      } catch (error) {
        abortIfRequested(signal);
        if (best) return { ...best, attempts: attempt, alignmentWarning: '颜色未对齐' };
        throw layerError(error, '图层补画失败，请重试。');
      }
      const raw = keyedPatch(box, paintedPixels, selection, key);
      const rawDataUrl = await pixelPng(width, height, combinePatch(visible, raw, selection, width, box));
      const { patch, metrics, retry, stages } = alignTwoStage(box, clean, raw, selection, geometry,
        { texture: options.textureMatch !== false, side: Math.max(width, height) });
      const dataUrl = await pixelPng(width, height, combinePatch(visible, patch, selection, width, box));
      const current = { dataUrl, rawDataUrl, metrics, attempts: attempt, alignmentWarning: retry ? '颜色未对齐' : '', stages };
      abortIfRequested(signal);
      if (!retry) return current;
      if (!best || (current.metrics.deltaE ?? Infinity) <= (best.metrics.deltaE ?? Infinity)) best = current;
    }
    return { ...best, attempts: 2 };
  }

  function backgroundDistance(original, labels, backdrop) {
    if (!backdrop) return null;
    const { width, height, pixels } = original;
    return maskDistances(width, height, (i) => labels[i] === backdrop.index && pixels[4 * i + 3] === 255
      && colorDistance(pixels, i * 4, backdrop.color) <= 5, true);
  }

  function packFillMask(fill) {
    const packed = new Uint8Array(Math.ceil(fill.length / 8));
    for (let i = 0; i < fill.length; i += 1) if (fill[i]) packed[i >> 3] |= 1 << (i & 7);
    return packed;
  }

  function unpackFillMask(packed, length) {
    const fill = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) fill[i] = packed[i >> 3] & (1 << (i & 7)) ? 255 : 0;
    return fill;
  }

  async function fillLayer(request, options = {}) {
    const { source, labelMap, partIndex, fillMask, name } = request ?? {};
    const { signal } = options;
    if (!Number.isInteger(partIndex) || partIndex < 1 || partIndex > 255) throw new Error('填补部位编号无效。');
    const original = await abortableLayer(() => imagePixels(source, { signal }), signal);
    const [labels, fill] = await abortableLayer(() => Promise.all([
      decodeLabelMap(labelMap, original), decodeFillMask(fillMask, original),
    ]), signal);
    const selection = maskMetadata(fill.map((val, i) => labels[i] === partIndex ? 0 : val), original.width, original.height);
    if (!selection.some(Boolean)) return pixelPng(original.width, original.height, cutPixels(original.pixels, labels, partIndex));
    const backdrop = visibleBackdrop(original, labels);
    const visible = visibleLayer(original, labels, partIndex, backdrop, backgroundDistance(original, labels, backdrop));
    const result = await renderFill(original, labels, partIndex, selection, name || '当前部位', visible, options);
    return result.dataUrl;
  }

  async function layerMetrics(request) {
    const { source, labelMap, partIndex, fillMask, layerDataUrl } = request ?? {};
    if (!Number.isInteger(partIndex) || partIndex < 1 || partIndex > 255) throw new Error('填补部位编号无效。');
    if (!fillMask) return noLayerMetrics();
    const original = await imagePixels(source);
    const { width, height } = original;
    const [labels, fill, result] = await Promise.all([
      decodeLabelMap(labelMap, original), decodeFillMask(fillMask, original), imagePixels({ dataUrl: layerDataUrl, width, height }),
    ]);
    const selection = fill.map((value, i) => labels[i] === partIndex ? 0 : value);
    const backdrop = visibleBackdrop(original, labels);
    const visible = visibleLayer(original, labels, partIndex, backdrop, backgroundDistance(original, labels, backdrop));
    const box = fillBox(selection, width, height);
    if (!box) return noLayerMetrics();
    const local = layerCalibration(original, labels, partIndex, selection, visible, box);
    const patch = cropLayerBytes(result.pixels, width, box, 4);
    return scoreLayer(local.clean, patch, local.selection, local.geometry, box.width, box.height);
  }

  // D4: re-run both alignment stages on the saved pre-alignment fill. No model call.
  async function realignLayer(request = {}) {
    // `texture: false` skips the D5 texture stage (diagnostics and comparisons only; the interface never sets it).
    const { original, labelMap, parts, partId, fillMask, rawDataUrl, strength = 'normal', texture = true } = request ?? {};
    if (!Object.hasOwn(spatialStrengths, strength)) throw new Error('重新对齐强度只能是 normal 或 strong。');
    if (typeof rawDataUrl !== 'string' || !previewRaster.test(rawDataUrl)) throw new Error('缺少对齐前的补画图层，无法重新对齐。');
    if (!fillMask) throw new Error('该图层没有填补区，无需重新对齐。');
    const order = partLegend(parts);
    const rank = order.findIndex(({ id }) => id === partId);
    if (rank < 0) throw new Error('找不到要重新对齐的部位。');
    const source = await imagePixels(original);
    const { width, height, pixels } = source;
    const [rawLabels, userMask, saved] = await Promise.all([
      decodeLabelMap(labelMap, source), decodeFillMask(fillMask, source), imagePixels({ dataUrl: rawDataUrl, width, height }),
    ]);
    const ranks = new Int16Array(256).fill(-1);
    order.forEach(({ index }, i) => { ranks[index] = i; });
    const labels = rawLabels.map((value) => ranks[value] < 0 ? 0 : value);
    const { index } = order[rank];
    // Same selection as splitByMasks: only opaque pixels of parts stacked above this one.
    const selection = maskMetadata(userMask.map((value, i) => ranks[labels[i]] > rank && pixels[4 * i + 3] === 255 ? value : 0),
      width, height);
    const backdrop = visibleBackdrop(source, labels);
    const visible = visibleLayer(source, labels, index, backdrop, backgroundDistance(source, labels, backdrop));
    const box = fillBox(selection, width, height);
    if (!box) return { dataUrl: await pixelPng(width, height, visible), metrics: noLayerMetrics(), alignmentWarning: '' };
    const { clean, selection: local, geometry } = layerCalibration(source, labels, index, selection, visible, box);
    const raw = cropLayerBytes(saved.pixels, width, box, 4).slice();
    for (let i = 0; i < local.length; i += 1) if (!local[i]) raw.fill(0, 4 * i, 4 * i + 4);
    const aligned = alignTwoStage(box, clean, raw, local, geometry,
      { force: true, strength, texture: texture !== false, side: Math.max(width, height) });
    return {
      dataUrl: await pixelPng(width, height, combinePatch(visible, aligned.patch, local, width, box)),
      metrics: aligned.metrics,
      alignmentWarning: aligned.retry ? '颜色未对齐' : '',
      stage: aligned.stage,
      stages: aligned.stages,
    };
  }

  async function splitByMasks(request, options = {}) {
    const { source, labelMap, parts, fillMasks = {}, noFill = [], only } = request ?? {};
    const { signal, onEach, onAttempt, onRetry, layerIds = only } = options;
    const order = Array.isArray(parts) && !parts.length ? [] : partLegend(parts);
    const skip = new Set(Array.isArray(noFill) ? noFill : []);
    const selected = Array.isArray(layerIds) ? new Set(layerIds) : null;
    const original = await abortableLayer(() => imagePixels(source, { signal }), signal);
    const { width, height, pixels } = original;
    const rawLabels = await abortableLayer(() => decodeLabelMap(labelMap, original), signal);
    const ranks = new Int16Array(256).fill(-1);
    order.forEach(({ index }, i) => { ranks[index] = i; });
    const labels = rawLabels.map((value) => ranks[value] < 0 ? 0 : value);

    const backdrop = order.some(({ id }) => !skip.has(id) && fillMasks?.[id]) ? visibleBackdrop(original, labels) : null;
    const backDistance = backgroundDistance(original, labels, backdrop);
    const recovery = new Uint8Array(labels.length);
    const preparation = new Map();
    // Prepare topmost layers first so a lower fill cannot cover restored transparency.
    for (let j = order.length - 1; j >= 0; j -= 1) {
      const part = order[j];
      if (skip.has(part.id) || !fillMasks?.[part.id]) continue;
      try {
        const userMask = await abortableLayer(() => decodeFillMask(fillMasks[part.id], original), signal);
        const fill = userMask.map((value, i) => ranks[labels[i]] > j && pixels[4 * i + 3] === 255 && !recovery[i] ? value : 0);
        if (!fill.some(Boolean)) continue;
        if (backDistance) {
          const visible = visibleLayer(original, labels, part.index, backdrop, backDistance);
          for (let i = 0; i < labels.length; i += 1) {
            if (labels[i] === part.index && visible[4 * i + 3] < pixels[4 * i + 3]) recovery[i] = 1;
          }
        }
        preparation.set(part.id, packFillMask(fill));
      } catch (error) {
        abortIfRequested(signal);
        preparation.set(part.id, layerError(error, '无法读取图层填补蒙版。'));
      }
    }

    const results = [];
    const deliver = (id, outcome) => {
      abortIfRequested(signal);
      results.push(outcome);
      onEach?.(id, outcome);
    };
    // Rebuild the free underlay for selective re-runs as well as for the initial split.
    const compensation = cutPixels(pixels, labels, 0);
    if (backDistance) for (let i = 0; i < labels.length; i += 1) {
      if (!recovery[i]) continue;
      const b = backDistance.nearest[i] * 4;
      compensation.set(pixels.subarray(b, b + 4), i * 4);
    }
    let other;
    try {
      other = { dataUrl: await pixelPng(width, height, compensation), metrics: noLayerMetrics() };
    } catch (error) {
      other = layerError(error, '无法导出其他图层。');
    }
    deliver(otherLayerId, other);
    for (const { id, index, name } of order) {
      if (selected && !selected.has(id)) continue;
      abortIfRequested(signal);
      let outcome;
      try {
        const prepared = preparation.get(id);
        if (prepared instanceof Error) throw prepared;
        if (prepared) {
          const fill = unpackFillMask(prepared, labels.length);
          const visible = visibleLayer(original, labels, index, backdrop, backDistance);
          outcome = await renderFill(original, labels, index, fill, name, visible, {
            ...options,
            onRetry: (metrics) => onRetry?.(id, metrics),
            onAttempt: (attempt) => onAttempt?.(id, attempt),
          });
        } else {
          outcome = { dataUrl: await pixelPng(width, height, cutPixels(pixels, labels, index)), metrics: noLayerMetrics() };
        }
      } catch (error) {
        abortIfRequested(signal);
        outcome = layerError(error, '图层拆分失败，请重试。');
      }
      deliver(id, outcome);
    }
    abortIfRequested(signal);
    return results;
  }

  async function adjustLayer(layerDataUrl, options = {}) {
    const { brightness = 0, contrast = 0, hue = 0, saturation = 0, feather = 0 } = options;
    if (![brightness, contrast, hue, saturation, feather].every(Number.isFinite)) throw new Error('图层微调参数必须为有限数值。');
    if (typeof layerDataUrl !== 'string' || !previewRaster.test(layerDataUrl)) throw new Error('图层图片数据无效。');
    if (!brightness && !contrast && !hue && !saturation && !feather) return layerDataUrl;
    const { width, height, pixels } = await imagePixels(layerDataUrl);
    const angle = (hue % 360) * Math.PI / 180, cosine = Math.cos(angle), sine = Math.sin(angle);
    const chroma = 1 + clamp(saturation, -100, 100) / 100;
    const lightness = clamp(brightness, -100, 100) / 2, spread = 1 + clamp(contrast, -100, 100) / 100;
    if (brightness || contrast || hue || saturation) for (let i = 0; i < pixels.length; i += 4) {
      if (!pixels[i + 3]) continue;
      const [l, a, b] = rgbLab(pixels, i);
      writeLab(pixels, i, [50 + (l - 50) * spread + lightness, chroma * (a * cosine - b * sine),
        chroma * (a * sine + b * cosine)]);
    }
    if (feather) {
      const radius = clamp(Math.abs(feather), 0, 32);
      const alpha = alphaPlane(pixels);
      const mix = radius % 1;
      const current = Math.floor(radius) ? blurAlpha(alpha, width, height, Math.floor(radius)) : alpha;
      const next = mix ? blurAlpha(alpha, width, height, Math.ceil(radius)) : current;
      const target = alpha.map((value, i) => {
        const blurred = current[i] * (1 - mix) + next[i] * mix;
        return Math.round(clamp(feather > 0 ? blurred : 2 * value - blurred, 0, 255));
      });
      applyAlpha(pixels, target, width, height);
    }
    return pixelPng(width, height, pixels);
  }

  async function compositeLayers(layers, width, height) {
    if (!Array.isArray(layers)) throw new Error('合成图层数据无效。');
    const frame = layerCanvas(width, height);
    for (const layer of layers) {
      if (layer?.visible !== false && layer?.dataUrl) await drawLayer(frame, layer.dataUrl);
    }
    return layerPng(frame);
  }

  async function layerDiff(compositeDataUrl, sourceDataUrl) {
    const source = await layerBitmap(sourceDataUrl);
    let size;
    let sourcePixels;
    try {
      size = previewSize(source.naturalWidth ?? source.width, source.naturalHeight ?? source.height, 128);
      const frame = layerCanvas(size.width, size.height);
      frame.drawImage(source, 0, 0, size.width, size.height);
      sourcePixels = frame.getImageData(0, 0, size.width, size.height).data;
    } finally {
      source.close?.();
    }
    const frame = layerCanvas(size.width, size.height);
    await drawLayer(frame, compositeDataUrl);
    const compositePixels = frame.getImageData(0, 0, size.width, size.height).data;
    let difference = 0;
    for (let offset = 0; offset < sourcePixels.length; offset += 4) {
      const sourceAlpha = sourcePixels[offset + 3];
      const compositeAlpha = compositePixels[offset + 3];
      difference += Math.abs(sourceAlpha - compositeAlpha);
      // Premultiply RGB so hidden color in fully transparent pixels has no effect.
      for (let channel = offset; channel < offset + 3; channel += 1) {
        difference += Math.abs(sourcePixels[channel] * sourceAlpha - compositePixels[channel] * compositeAlpha) / 255;
      }
    }
    return difference / (sourcePixels.length * 255);
  }

  // ---------- 重新打光（design-relight.md §3.2、§3.4–3.6）----------
  // Pixel stages are pure functions on { width, height, data } (RGBA, straight alpha) so Node can test them;
  // only relightImage / recomposeRelight touch the browser decoder, the canvas encoder and fetch.
  const relightLimits = Object.freeze({
    version: 1, maxEdge: 2048, maxAspect: 3, matte: 128, promptLimit: 12_000, timeoutMs: 425_000,
    analysisEdge: 256, refineEdge: 512, search: 0.03, driftOk: 0.25, driftLimit: 0.4, minShift: 0.5,
    blur: 0.015, ratioMin: 0.15, ratioMax: 4, darkLow: 0.01, darkHigh: 0.05, alphaFloor: 0.1,
    // Edge-preserving transfer for hard light (light.softness < hardSoft → full, ≥ softSoft → the plain low-pass).
    hardSoft: 0.2, softSoft: 0.6, edgeRange: 0.12, edgeDespeckle: 0.008, edgeEps: 0.01,
  });
  const relightStatusMessages = Object.freeze({
    400: '打光参数无效，请检查源图与光照设置后重试。',
    403: '本机打光服务拒绝了这个请求（来源校验未通过），请从本机预览页面重试。',
    404: '本机预览服务还不支持重新打光，请更新后重试。',
    413: '源图或光照参考图过大，请缩小后重试。',
    415: '图片类型不受支持，请使用 PNG、JPEG 或 WebP。',
    422: '模型拒绝了这次打光请求，可修改补充说明后重试。',
    429: '本机正在生成别的图，请等它完成后再重新打光。',
    503: '本机图像模型服务（Magpie）不可用，请确认服务已启动后重试。',
    504: '模型生成超时，可以重试。',
  });
  const relightNow = () => globalThis.performance?.now() ?? Date.now();
  const relightAbortError = () => new DOMException('重新打光已取消。', 'AbortError');
  const relightSmooth = (low, high, value) => {
    const t = clamp((value - low) / (high - low), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function relightErrorMessage(status, detail) {
    if (typeof detail === 'string' && detail.trim() && /\p{Script=Han}/u.test(detail)) return detail.trim().slice(0, 500);
    return relightStatusMessages[status] ?? `重新打光失败（HTTP ${status}），请重试。`;
  }

  function relightPixels(image, label = '图片') {
    const { width, height, data } = image ?? {};
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
        || !(data instanceof Uint8ClampedArray || data instanceof Uint8Array) || data.length !== width * height * 4) {
      throw new Error(`${label}的像素数据无效。`);
    }
    return image;
  }

  function relightHasAlpha({ data }) {
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
  }

  // Composite straight-alpha RGBA over a flat matte in sRGB (what a 2D canvas does).
  function flattenRelight({ width, height, data }, matte = relightLimits.matte) {
    const [mr, mg, mb] = Array.isArray(matte) ? matte : [matte, matte, matte];
    const out = new Uint8ClampedArray(data.length);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255, b = 1 - a;
      out[i] = data[i] * a + mr * b;
      out[i + 1] = data[i + 1] * a + mg * b;
      out[i + 2] = data[i + 2] * a + mb * b;
      out[i + 3] = 255;
    }
    return { width, height, data: out };
  }

  // Separable resampling taps: area average when shrinking, bilinear when enlarging; samples clamp at the edges.
  function resampleTaps(size, start, span, count) {
    const scale = span / count;
    const taps = scale > 1 ? Math.ceil(scale) + 1 : 2;
    const index = new Int32Array(count * taps), weight = new Float32Array(count * taps);
    for (let j = 0; j < count; j += 1) {
      const base = j * taps;
      if (scale > 1) {
        const from = start + j * scale, to = from + scale;
        for (let k = Math.floor(from), t = 0; k < to && t < taps; k += 1, t += 1) {
          index[base + t] = clamp(k, 0, size - 1);
          weight[base + t] = (Math.min(to, k + 1) - Math.max(from, k)) / scale;
        }
      } else {
        const center = start + (j + 0.5) * scale - 0.5, k = Math.floor(center), f = center - k;
        index[base] = clamp(k, 0, size - 1);
        weight[base] = 1 - f;
        index[base + 1] = clamp(k + 1, 0, size - 1);
        weight[base + 1] = f;
      }
    }
    return { index, weight, taps };
  }

  // Resample `region` (floating-point box in source pixels) of an opaque image to width × height.
  function resampleRelight(image, region, width, height) {
    const { width: sw, height: sh, data } = image;
    const { x = 0, y = 0, width: rw = sw, height: rh = sh } = region ?? {};
    if (!x && !y && rw === sw && rh === sh && width === sw && height === sh) return { width, height, data: data.slice() };
    const across = resampleTaps(sw, x, rw, width), down = resampleTaps(sh, y, rh, height);
    let top = sh - 1, bottom = 0;
    for (let k = 0; k < down.index.length; k += 1) {
      if (!down.weight[k]) continue;
      top = Math.min(top, down.index[k]);
      bottom = Math.max(bottom, down.index[k]);
    }
    const rows = Math.max(0, bottom - top + 1), stride = width * 4;
    const temp = new Float32Array(rows * stride);
    for (let r = 0; r < rows; r += 1) {
      const source = (top + r) * sw * 4, target = r * stride;
      for (let j = 0; j < width; j += 1) {
        let c0 = 0, c1 = 0, c2 = 0, c3 = 0;
        for (let t = 0, base = j * across.taps; t < across.taps; t += 1) {
          const w = across.weight[base + t];
          if (!w) continue;
          const o = source + across.index[base + t] * 4;
          c0 += data[o] * w; c1 += data[o + 1] * w; c2 += data[o + 2] * w; c3 += data[o + 3] * w;
        }
        const o = target + j * 4;
        temp[o] = c0; temp[o + 1] = c1; temp[o + 2] = c2; temp[o + 3] = c3;
      }
    }
    const out = new Uint8ClampedArray(height * stride), row = new Float32Array(stride);
    for (let i = 0; i < height; i += 1) {
      row.fill(0);
      for (let t = 0, base = i * down.taps; t < down.taps; t += 1) {
        const w = down.weight[base + t];
        if (!w) continue;
        const from = (down.index[base + t] - top) * stride;
        for (let k = 0; k < stride; k += 1) row[k] += temp[from + k] * w;
      }
      out.set(row, i * stride);
    }
    return { width, height, data: out };
  }

  function relightPrep(prep) {
    const numbers = [prep?.sourceWidth, prep?.sourceHeight, prep?.width, prep?.height, prep?.crop?.x, prep?.crop?.y,
      prep?.crop?.width, prep?.crop?.height];
    if (!numbers.every(Number.isFinite) || !(prep.sourceWidth >= 1 && prep.sourceHeight >= 1 && prep.width >= 1
        && prep.height >= 1 && prep.crop.width > 0 && prep.crop.height > 0)) {
      throw new Error('打光的还原几何信息无效。');
    }
    return prep;
  }

  // §3.2 step 1–3: flatten transparency on neutral grey, pad to 1:3–3:1, shrink the long edge to ≤ 2048.
  function prepareRelightSource(source, { maxEdge = relightLimits.maxEdge, matte = relightLimits.matte } = {}) {
    relightPixels(source, '源图');
    const { width, height } = source, aspect = relightLimits.maxAspect;
    const hasAlpha = relightHasAlpha(source);
    const flat = hasAlpha ? flattenRelight(source, matte) : source;
    let paddedWidth = width, paddedHeight = height;
    if (width > aspect * height) paddedHeight = Math.ceil(width / aspect);
    else if (height > aspect * width) paddedWidth = Math.ceil(height / aspect);
    const left = (paddedWidth - width) >> 1, top = (paddedHeight - height) >> 1;
    let padded = flat;
    if (paddedWidth !== width || paddedHeight !== height) {
      const data = new Uint8ClampedArray(paddedWidth * paddedHeight * 4).fill(matte);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      for (let y = 0; y < height; y += 1) {
        data.set(flat.data.subarray(y * width * 4, (y + 1) * width * 4), ((y + top) * paddedWidth + left) * 4);
      }
      padded = { width: paddedWidth, height: paddedHeight, data };
    }
    const scale = Math.min(1, maxEdge / Math.max(paddedWidth, paddedHeight));
    let modelWidth = Math.max(1, Math.round(paddedWidth * scale)), modelHeight = Math.max(1, Math.round(paddedHeight * scale));
    if (modelWidth > aspect * modelHeight) modelHeight = Math.ceil(modelWidth / aspect);
    if (modelHeight > aspect * modelWidth) modelWidth = Math.ceil(modelHeight / aspect);
    const image = modelWidth === paddedWidth && modelHeight === paddedHeight ? padded
      : resampleRelight(padded, null, modelWidth, modelHeight);
    const scaleX = modelWidth / paddedWidth, scaleY = modelHeight / paddedHeight;
    return {
      image: { width: image.width, height: image.height, data: image.data },
      changed: image !== source,
      prep: {
        version: 1, sourceWidth: width, sourceHeight: height, width: modelWidth, height: modelHeight,
        paddedWidth, paddedHeight, pad: { left, top, right: paddedWidth - width - left, bottom: paddedHeight - height - top },
        scale: Math.min(scaleX, scaleY), scaleX, scaleY,
        crop: { x: left * scaleX, y: top * scaleY, width: width * scaleX, height: height * scaleY },
        alphaFrom: hasAlpha ? 'source' : null, matte,
      },
    };
  }

  function relightModelRegion(model, prep) {
    const kx = model.width / prep.width, ky = model.height / prep.height;
    if (Math.abs(kx / ky - 1) > 0.02) throw new Error('打光接口返回的图片宽高比与源图不符。');
    return { x: prep.crop.x * kx, y: prep.crop.y * ky, width: prep.crop.width * kx, height: prep.crop.height * ky };
  }

  // §3.6 step 1: drop the padding and scale back to the source size; `shift` (source pixels) undoes model drift.
  function restoreRelightGeometry(model, prep, { shift = null } = {}) {
    relightPixels(model, '打光结果');
    relightPrep(prep);
    const region = relightModelRegion(model, prep);
    const sx = region.width / prep.sourceWidth, sy = region.height / prep.sourceHeight;
    region.x += (shift?.x || 0) * sx;
    region.y += (shift?.y || 0) * sy;
    return resampleRelight(model, region, prep.sourceWidth, prep.sourceHeight);
  }

  // Gradient magnitude of log luminance: a slowly varying light multiplies the image and barely moves these edges.
  function relightEdges(image, region, width, height) {
    const small = resampleRelight(image, region, width, height), d = small.data, n = width * height;
    const lum = new Float32Array(n), edges = new Float32Array(n);
    for (let i = 0, o = 0; i < n; i += 1, o += 4) {
      lum[i] = Math.log(0.2126 * srgbLinear[d[o]] + 0.7152 * srgbLinear[d[o + 1]] + 0.0722 * srgbLinear[d[o + 2]] + 0.02);
    }
    for (let y = 0; y < height; y += 1) {
      const up = Math.max(0, y - 1) * width, row = y * width, down = Math.min(height - 1, y + 1) * width;
      for (let x = 0; x < width; x += 1) {
        const l = Math.max(0, x - 1), r = Math.min(width - 1, x + 1);
        const gx = lum[up + r] + 2 * lum[row + r] + lum[down + r] - lum[up + l] - 2 * lum[row + l] - lum[down + l];
        const gy = lum[down + l] + 2 * lum[down + x] + lum[down + r] - lum[up + l] - 2 * lum[up + x] - lum[up + r];
        edges[row + x] = Math.sqrt(gx * gx + gy * gy);
      }
    }
    return boxBlur3(edges, width, height, 1);
  }

  // Normalised cross-correlation of a(x) with b(x + d) over the interior that every searched shift covers.
  function shiftCorrelation(a, b, width, height, dx, dy, mx, my) {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let y = my; y < height - my; y += 1) {
      const ra = y * width, rb = (y + dy) * width + dx;
      for (let x = mx; x < width - mx; x += 1) {
        const va = a[ra + x], vb = b[rb + x];
        sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb;
      }
    }
    const n = (height - 2 * my) * (width - 2 * mx);
    if (n < 1) return 0;
    const cov = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n;
    return va > 1e-12 && vb > 1e-12 ? cov / Math.sqrt(va * vb) : 0;
  }

  function searchShift(a, b, width, height, cx, cy, rx, ry) {
    const mx = Math.abs(cx) + rx, my = Math.abs(cy) + ry, span = 2 * rx + 1;
    const grid = new Float64Array(span * (2 * ry + 1));
    let best = { dx: cx, dy: cy, ncc: -Infinity };
    for (let dy = cy - ry; dy <= cy + ry; dy += 1) for (let dx = cx - rx; dx <= cx + rx; dx += 1) {
      const ncc = shiftCorrelation(a, b, width, height, dx, dy, mx, my);
      grid[(dy - cy + ry) * span + dx - cx + rx] = ncc;
      if (ncc > best.ncc) best = { dx, dy, ncc };
    }
    const at = (dx, dy) => grid[(dy - cy + ry) * span + dx - cx + rx];
    const vertex = (low, mid, high) => {
      const curve = low - 2 * mid + high;
      return curve < 0 ? clamp(0.5 * (low - high) / curve, -0.5, 0.5) : 0;
    };
    const ix = best.dx - cx, iy = best.dy - cy;
    const ox = Math.abs(ix) < rx ? vertex(at(best.dx - 1, best.dy), best.ncc, at(best.dx + 1, best.dy)) : 0;
    const oy = Math.abs(iy) < ry ? vertex(at(best.dx, best.dy - 1), best.ncc, at(best.dx, best.dy + 1)) : 0;
    return { ...best, x: best.dx + ox, y: best.dy + oy, edge: Math.abs(ix) === rx || Math.abs(iy) === ry };
  }

  // §3.6 step 2: edge correlation at 256 px after the best shift within ±3 %; drift = 1 − correlation.
  function measureRelightDrift(source, model, prep) {
    relightPixels(source, '源图');
    relightPixels(model, '打光结果');
    relightPrep(prep);
    const W = prep.sourceWidth, H = prep.sourceHeight;
    if (source.width !== W || source.height !== H) throw new Error('源图尺寸与打光几何信息不符。');
    const limits = relightLimits;
    const base = { searchRatio: limits.search, thresholds: { ok: limits.driftOk, limit: limits.driftLimit } };
    const coarse = previewSize(W, H, limits.analysisEdge);
    if (coarse.width < 16 || coarse.height < 16) {
      return { ...base, status: 'aligned', score: null, correlation: null, shift: { x: 0, y: 0 },
        shiftRatio: { x: 0, y: 0 }, applied: false, flagged: false, warning: false, skipped: true, message: '' };
    }
    const flat = relightHasAlpha(source) ? flattenRelight(source, prep.matte ?? limits.matte) : source;
    const region = relightModelRegion(model, prep);
    const rx = Math.max(1, Math.ceil(limits.search * coarse.width)), ry = Math.max(1, Math.ceil(limits.search * coarse.height));
    const first = searchShift(relightEdges(flat, null, coarse.width, coarse.height),
      relightEdges(model, region, coarse.width, coarse.height), coarse.width, coarse.height, 0, 0, rx, ry);
    const score = clamp(1 - first.ncc, 0, 2);
    const flagged = score > limits.driftLimit || (first.edge && score > limits.driftOk);
    let x = first.x * W / coarse.width, y = first.y * H / coarse.height, refined = false;
    const fine = previewSize(W, H, limits.refineEdge);
    if (!flagged && fine.width > coarse.width) {
      const kx = fine.width / coarse.width, ky = fine.height / coarse.height;
      const second = searchShift(relightEdges(flat, null, fine.width, fine.height),
        relightEdges(model, region, fine.width, fine.height), fine.width, fine.height,
        Math.round(first.dx * kx), Math.round(first.dy * ky), Math.ceil(kx) + 1, Math.ceil(ky) + 1);
      x = second.x * W / fine.width;
      y = second.y * H / fine.height;
      refined = true;
    }
    const applied = !flagged && Math.hypot(x, y) >= limits.minShift;
    return {
      ...base, score, correlation: first.ncc, refined,
      status: flagged ? 'drift' : applied ? 'corrected' : 'aligned',
      shift: flagged ? { x: 0, y: 0 } : { x, y },
      measuredShift: { x, y },
      shiftRatio: { x: x / W, y: y / H },
      applied, flagged, warning: !flagged && score > limits.driftOk,
      message: flagged ? '角色可能有改动' : '',
    };
  }

  // Low-resolution grid for the wide low-pass (sigma ≈ radius) used by the matte estimate and the light transfer.
  function relightGrid(width, height, radius) {
    const factor = Math.max(1, Math.floor(radius / 4));
    const gw = Math.ceil(width / factor), gh = Math.ceil(height / factor);
    const axis = (size, cells) => {
      const low = new Int32Array(size), high = new Int32Array(size), mix = new Float32Array(size);
      for (let i = 0; i < size; i += 1) {
        const u = clamp((i + 0.5) / factor - 0.5, 0, cells - 1), k = Math.floor(u);
        low[i] = k;
        high[i] = Math.min(cells - 1, k + 1);
        mix[i] = u - k;
      }
      return { low, high, mix };
    };
    return { factor, width: gw, height: gh, radius: Math.max(1, Math.round(radius / factor)), x: axis(width, gw), y: axis(height, gh) };
  }

  const gridSample = (plane, gw, x0, x1, fx, r0, r1, fy) => {
    const top = plane[r0 + x0] + (plane[r0 + x1] - plane[r0 + x0]) * fx;
    const bottom = plane[r1 + x0] + (plane[r1 + x1] - plane[r1 + x0]) * fx;
    return top + (bottom - top) * fy;
  };

  // §3.6 step 4: alpha comes from the source; edge colours are un-mixed from the model's (locally estimated) backdrop.
  function restoreRelightAlpha(model, source, { matte = relightLimits.matte } = {}) {
    relightPixels(model, '打光结果');
    relightPixels(source, '源图');
    if (model.width !== source.width || model.height !== source.height) throw new Error('打光结果与源图尺寸不同。');
    const { width, height } = source, m = model.data, s = source.data, floor = relightLimits.alphaFloor * 255;
    const grid = relightGrid(width, height, Math.max(2, Math.round(0.03 * Math.min(width, height))));
    const cells = grid.width * grid.height;
    const planes = [0, 1, 2, 3].map(() => new Float32Array(cells));
    const total = [0, 0, 0, 0];
    for (let y = 0, o = 0; y < height; y += 1) {
      const row = ((y / grid.factor) | 0) * grid.width;
      for (let x = 0; x < width; x += 1, o += 4) {
        // Only fully transparent pixels show the backdrop alone; edge pixels would bleed the character colour in.
        if (s[o + 3]) continue;
        const c = row + ((x / grid.factor) | 0);
        for (let k = 0; k < 3; k += 1) {
          planes[k][c] += m[o + k];
          total[k] += m[o + k];
        }
        planes[3][c] += 1;
        total[3] += 1;
      }
    }
    const fallback = Array.isArray(matte) ? matte : [matte, matte, matte];
    const global = total[3] > 0 ? total.slice(0, 3).map((value) => value / total[3]) : fallback;
    const blurred = planes.map((plane) => boxBlur3(plane, grid.width, grid.height, grid.radius));
    const localWeight = blurred[3];
    for (let c = 0; c < cells; c += 1) {
      const weight = localWeight[c], trust = clamp(weight / 0.05, 0, 1);
      for (let k = 0; k < 3; k += 1) {
        blurred[k][c] = weight > 1e-6 ? (blurred[k][c] / weight) * trust + global[k] * (1 - trust) : global[k];
      }
    }
    const out = new Uint8ClampedArray(m.length), gw = grid.width;
    const [br, bg, bb] = blurred;
    for (let y = 0, o = 0; y < height; y += 1) {
      const r0 = grid.y.low[y] * gw, r1 = grid.y.high[y] * gw, fy = grid.y.mix[y];
      for (let x = 0; x < width; x += 1, o += 4) {
        const alpha = s[o + 3];
        out[o + 3] = alpha;
        if (alpha === 255) {
          out[o] = m[o]; out[o + 1] = m[o + 1]; out[o + 2] = m[o + 2];
        } else if (alpha < floor) {
          out[o] = s[o]; out[o + 1] = s[o + 1]; out[o + 2] = s[o + 2];
        } else {
          const a = alpha / 255, b = 1 - a, x0 = grid.x.low[x], x1 = grid.x.high[x], fx = grid.x.mix[x];
          out[o] = (m[o] - b * gridSample(br, gw, x0, x1, fx, r0, r1, fy)) / a;
          out[o + 1] = (m[o + 1] - b * gridSample(bg, gw, x0, x1, fx, r0, r1, fy)) / a;
          out[o + 2] = (m[o + 2] - b * gridSample(bb, gw, x0, x1, fx, r0, r1, fy)) / a;
        }
      }
    }
    return { image: { width, height, data: out }, matte: global.map((value) => Math.round(value)) };
  }

  // How strongly the light transfer keeps hard terminators: 1 for hard light (softness < 0.2), easing to 0 at
  // softness 0.6; 0 (the plain low-pass of §3.6) for soft light or when the softness is not known.
  function relightEdgeAmount(softness) {
    if (typeof softness !== 'number' || !Number.isFinite(softness)) return 0;
    return 1 - relightSmooth(relightLimits.hardSoft, relightLimits.softSoft, clamp(softness, 0, 1));
  }

  // Guide for the hard-light transfer, on the transfer grid: log of the luminance light ratio M/S per cell, then
  // a median over (2·despeckle + 1)² cells. The median keeps the plateaus and the terminator between them but
  // drops anything thinner than half the window: line art the model lost, moved or redrew, and the ratio flicker
  // along strong source edges that a sub-pixel misalignment leaves. Cells with no opaque pixel are NaN.
  function relightEdgeGuide(planes, gw, gh, despeckle) {
    const [sr, sg, sb, mr, mg, mb, weight] = planes, n = gw * gh, eps = relightLimits.edgeEps, raw = new Float32Array(n);
    for (let c = 0; c < n; c += 1) {
      const w = weight[c];
      if (!(w > 1e-6)) { raw[c] = NaN; continue; }
      const s = (0.2126 * sr[c] + 0.7152 * sg[c] + 0.0722 * sb[c]) / w, m = (0.2126 * mr[c] + 0.7152 * mg[c] + 0.0722 * mb[c]) / w;
      raw[c] = Math.log((m + eps) / (s + eps));
    }
    const guide = new Float32Array(n), window = new Float32Array((2 * despeckle + 1) ** 2);
    for (let y = 0; y < gh; y += 1) {
      const top = Math.max(0, y - despeckle), bottom = Math.min(gh - 1, y + despeckle);
      for (let x = 0; x < gw; x += 1) {
        const c = y * gw + x;
        if (raw[c] !== raw[c]) { guide[c] = NaN; continue; }
        const left = Math.max(0, x - despeckle), right = Math.min(gw - 1, x + despeckle);
        let count = 0;
        for (let yy = top; yy <= bottom; yy += 1) for (let k = yy * gw + left, end = yy * gw + right; k <= end; k += 1) {
          const value = raw[k];
          if (value !== value) continue;
          let i = count++;
          while (i > 0 && window[i - 1] > value) { window[i] = window[i - 1]; i -= 1; }
          window[i] = value;
        }
        guide[c] = count & 1 ? window[count >> 1] : 0.5 * (window[(count >> 1) - 1] + window[count >> 1]);
      }
    }
    return guide;
  }

  // Separable cross-bilateral low-pass of the transfer planes: Gaussian in space with the variance of boxBlur3 at
  // `radius` (so inside a light plateau it matches the plain transfer), times a range weight on the guide that
  // keeps the far side of a light-ratio jump out (a share 1 − amount of it still leaks in for medium softness).
  function relightEdgeBlur(planes, guide, gw, gh, radius, amount, range) {
    const sigma = Math.sqrt(radius * (radius + 1)), reach = Math.max(1, Math.ceil(2.5 * sigma));
    const spatial = Float32Array.from({ length: reach + 1 }, (_, j) => Math.exp(-j * j / (2 * sigma * sigma)));
    const steps = 1024, top = 16, scale = steps / (top * range * range);
    const rangeWeight = Float32Array.from({ length: steps + 1 }, (_, i) => 1 - amount + amount * Math.exp(-0.5 * i * top / steps));
    const n = gw * gh;
    // The seven planes (S rgb, M rgb, weight) are unrolled: this loop is the whole cost of the hard-light path.
    const pass = ([i0, i1, i2, i3, i4, i5, i6], horizontal) => {
      const output = Array.from({ length: 7 }, () => new Float32Array(n)), [o0, o1, o2, o3, o4, o5, o6] = output;
      const lines = horizontal ? gh : gw, length = horizontal ? gw : gh, stride = horizontal ? 1 : gw;
      for (let line = 0; line < lines; line += 1) {
        const base = horizontal ? line * gw : line;
        for (let i = 0; i < length; i += 1) {
          const c = base + i * stride, g = guide[c];
          let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0;
          for (let j = Math.max(0, i - reach), end = Math.min(length - 1, i + reach); j <= end; j += 1) {
            const k = base + j * stride, d = g - guide[k];
            // NaN (no opaque pixel on either side): plain spatial weight; the empty cell's sums are zero anyway.
            const w = spatial[i > j ? i - j : j - i] * (d === d ? rangeWeight[Math.min(steps, (d * d * scale) | 0)] : 1);
            a0 += w * i0[k]; a1 += w * i1[k]; a2 += w * i2[k]; a3 += w * i3[k]; a4 += w * i4[k]; a5 += w * i5[k]; a6 += w * i6[k];
          }
          o0[c] = a0; o1[c] = a1; o2[c] = a2; o3[c] = a3; o4[c] = a4; o5[c] = a5; o6[c] = a6;
        }
      }
      return output;
    };
    return pass(pass(planes, true), false);
  }

  // §3.6 step 3: final = S × blur(M)/blur(S) per channel in linear light, ratio clamped to [0.15, 4];
  // where the source is very dark at low frequency the ratio is unstable and the model colour fades in.
  // A model that already carries alpha is taken as straight colour (e.g. the stored aligned model image).
  // `softness` is relight.light.softness: for hard light the low-pass becomes edge-preserving (relightEdgeBlur),
  // so the model's terminator stays sharp instead of being smeared over ±1.5 % of the short edge.
  function transferLighting(source, model, { strength = 1, keepAlpha = true, matte = relightLimits.matte, radius, softness } = {}) {
    relightPixels(source, '源图');
    relightPixels(model, '打光结果');
    if (model.width !== source.width || model.height !== source.height) throw new Error('打光结果与源图尺寸不同。');
    const limits = relightLimits, { width, height } = source;
    const sourceAlpha = relightHasAlpha(source), useAlpha = keepAlpha && sourceAlpha;
    const s = sourceAlpha && !useAlpha ? flattenRelight(source, matte).data : source.data;
    const m = useAlpha && !relightHasAlpha(model) ? restoreRelightAlpha(model, source, { matte }).image.data : model.data;
    const power = Number.isFinite(strength) ? clamp(strength, 0, 2) : 1;
    const blurRadius = Number.isFinite(radius) && radius > 0 ? radius : Math.max(2, Math.round(limits.blur * Math.min(width, height)));
    const grid = relightGrid(width, height, blurRadius), gw = grid.width, cells = gw * grid.height;
    const planes = Array.from({ length: 7 }, () => new Float32Array(cells));
    const [sr, sg, sb, mr, mg, mb, weight] = planes;
    for (let y = 0, o = 0; y < height; y += 1) {
      const row = ((y / grid.factor) | 0) * gw;
      for (let x = 0; x < width; x += 1, o += 4) {
        const a = useAlpha ? s[o + 3] / 255 : 1;
        if (!a) continue;
        const c = row + ((x / grid.factor) | 0);
        sr[c] += srgbLinear[s[o]] * a; sg[c] += srgbLinear[s[o + 1]] * a; sb[c] += srgbLinear[s[o + 2]] * a;
        mr[c] += srgbLinear[m[o]] * a; mg[c] += srgbLinear[m[o + 1]] * a; mb[c] += srgbLinear[m[o + 2]] * a;
        weight[c] += a;
      }
    }
    const edge = relightEdgeAmount(softness);
    const despeckle = clamp(Math.round(limits.edgeDespeckle * Math.min(width, height) / grid.factor), 1, 3);
    const [bsr, bsg, bsb, bmr, bmg, bmb, bw] = edge > 0
      ? relightEdgeBlur(planes, relightEdgeGuide(planes, gw, grid.height, despeckle), gw, grid.height, grid.radius, edge, limits.edgeRange)
      : planes.map((plane) => boxBlur3(plane, gw, grid.height, grid.radius));
    const ratios = [new Float32Array(cells), new Float32Array(cells), new Float32Array(cells)], dark = new Float32Array(cells);
    const eps = 1e-4, fade = Math.min(1, power);
    const stats = { mean: [0, 0, 0], min: Infinity, max: 0, weight: 0, dark: 0 };
    for (let c = 0; c < cells; c += 1) {
      const pairs = [[bsr[c], bmr[c]], [bsg[c], bmg[c]], [bsb[c], bmb[c]]];
      for (let k = 0; k < 3; k += 1) {
        const ratio = clamp((pairs[k][1] + eps) / (pairs[k][0] + eps), limits.ratioMin, limits.ratioMax);
        ratios[k][c] = power === 1 ? ratio : ratio ** power;
      }
      const w = bw[c];
      if (w > 1e-6) {
        const lowLight = (0.2126 * bsr[c] + 0.7152 * bsg[c] + 0.0722 * bsb[c]) / w;
        dark[c] = (1 - relightSmooth(limits.darkLow, limits.darkHigh, lowLight)) * fade;
        const lum = 0.2126 * ratios[0][c] + 0.7152 * ratios[1][c] + 0.0722 * ratios[2][c];
        stats.min = Math.min(stats.min, lum);
        stats.max = Math.max(stats.max, lum);
        for (let k = 0; k < 3; k += 1) stats.mean[k] += ratios[k][c] * w;
        stats.weight += w;
        stats.dark += dark[c] * w;
      }
    }
    const out = new Uint8ClampedArray(s.length), floor = limits.alphaFloor * 255;
    const [rr, rg, rb] = ratios;
    for (let y = 0, o = 0; y < height; y += 1) {
      const r0 = grid.y.low[y] * gw, r1 = grid.y.high[y] * gw, fy = grid.y.mix[y];
      for (let x = 0; x < width; x += 1, o += 4) {
        const alpha = useAlpha ? s[o + 3] : 255;
        if (!alpha) {
          out[o] = s[o]; out[o + 1] = s[o + 1]; out[o + 2] = s[o + 2];
          continue;
        }
        const x0 = grid.x.low[x], x1 = grid.x.high[x], fx = grid.x.mix[x];
        const w = alpha < floor ? 0 : gridSample(dark, gw, x0, x1, fx, r0, r1, fy), keep = 1 - w;
        out[o] = encodeLinear(srgbLinear[s[o]] * gridSample(rr, gw, x0, x1, fx, r0, r1, fy) * keep + srgbLinear[m[o]] * w);
        out[o + 1] = encodeLinear(srgbLinear[s[o + 1]] * gridSample(rg, gw, x0, x1, fx, r0, r1, fy) * keep + srgbLinear[m[o + 1]] * w);
        out[o + 2] = encodeLinear(srgbLinear[s[o + 2]] * gridSample(rb, gw, x0, x1, fx, r0, r1, fy) * keep + srgbLinear[m[o + 2]] * w);
        out[o + 3] = alpha;
      }
    }
    const total = stats.weight || 1;
    return {
      image: { width, height, data: out },
      stats: {
        radius: blurRadius, gridFactor: grid.factor, strength: power, alpha: useAlpha,
        edge, ...(edge > 0 ? { despeckle } : {}),
        ratio: { mean: stats.mean.map((value) => value / total), min: stats.weight ? stats.min : 1, max: stats.weight ? stats.max : 1 },
        darkFraction: stats.dark / total,
      },
    };
  }

  // Post-processing in steps so the async caller can yield (and notice cancellation) between them.
  function* relightStages(source, model, prep, { compose = 'transfer', keepAlpha = true, strength = 1, softness } = {}) {
    relightPixels(source, '源图');
    relightPixels(model, '打光结果');
    relightPrep(prep);
    const timings = {};
    let mark = relightNow();
    const lap = (name) => { const now = relightNow(); timings[name] = now - mark; mark = now; };
    const drift = measureRelightDrift(source, model, prep);
    lap('drift');
    yield 'drift';
    const matte = prep.matte ?? relightLimits.matte;
    if (drift.flagged) {
      // The model moved or replaced the character: keep its picture as is (no transfer, no source alpha cut-out).
      const restored = restoreRelightGeometry(model, prep);
      lap('restore');
      return { image: restored, model: restored, drift, mode: 'raw', alphaApplied: false, stats: { timings } };
    }
    const restored = restoreRelightGeometry(model, prep, { shift: drift.applied ? drift.shift : null });
    lap('restore');
    yield 'restore';
    const applyAlpha = keepAlpha && relightHasAlpha(source);
    let raw = restored, rawMatte = null;
    if (applyAlpha) {
      const recovered = restoreRelightAlpha(restored, source, { matte });
      raw = recovered.image;
      rawMatte = recovered.matte;
      lap('alpha');
      yield 'alpha';
    }
    let image = raw, transfer = null;
    if (compose !== 'raw') {
      const result = transferLighting(source, raw, { strength, keepAlpha, matte, softness });
      image = result.image;
      transfer = result.stats;
      lap('transfer');
    }
    return { image, model: raw, drift, mode: compose === 'raw' ? 'raw' : 'transfer', alphaApplied: applyAlpha,
      stats: { timings, matte: rawMatte, transfer } };
  }

  function relightPostprocess(source, model, prep, options = {}) {
    const started = relightNow();
    const stages = relightStages(source, model, prep, options);
    let step;
    while (!(step = stages.next()).done) { /* run every stage synchronously */ }
    step.value.stats.timings.total = relightNow() - started;
    return step.value;
  }

  const relightSoftness = (value) => (Number.isFinite(value) ? clamp(value, 0, 1) : undefined);

  // Race any pending work against cancellation, so a stalled decode cannot keep the request alive.
  function relightRace(work, signal) {
    const pending = Promise.resolve(work);
    if (!signal) return pending;
    pending.catch(() => {});
    if (signal.aborted) return Promise.reject(relightAbortError());
    let onAbort;
    const cancelled = new Promise((_, reject) => {
      onAbort = () => reject(relightAbortError());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return Promise.race([pending, cancelled]).finally(() => signal.removeEventListener('abort', onAbort));
  }

  // Let the page breathe between post-processing stages; a cancellation clears the pending tick at once.
  function relightYield(signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(relightAbortError()); return; }
      let timer;
      const stop = () => { clearTimeout(timer); reject(relightAbortError()); };
      timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, 0);
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) { signal.removeEventListener('abort', stop); stop(); }
    });
  }

  async function requestRelight(url, body, { signal, timeoutMs }) {
    const controller = new AbortController();
    const forward = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', forward, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('重新打光超时。', 'TimeoutError'));
    }, timeoutMs);
    try {
      let response;
      try {
        response = await relightRace(fetch(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
          mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
          signal: controller.signal,
        }), controller.signal);
      } catch (error) {
        if (controller.signal.aborted) throw error;
        throw new Error('无法连接本机打光服务，请确认本机预览服务正在运行后重试。', { cause: error });
      }
      if (!response.ok) {
        const json = /^application\/json(?:;|$)/iu.test(response.headers.get('Content-Type') || '');
        const result = json ? await relightRace(response.json().catch(() => null), controller.signal) : null;
        throw new Error(relightErrorMessage(response.status, result?.error));
      }
      if (!/^image\/png(?:;|$)/iu.test(response.headers.get('Content-Type') || '')) throw new Error('打光接口没有返回 PNG。');
      const image = await relightRace(readImageResponse(response, controller.signal), controller.signal);
      if (!image.dataUrl.startsWith('data:image/png;')) throw new Error('打光接口没有返回 PNG。');
      return image;
    } catch (error) {
      if (signal?.aborted) throw relightAbortError();
      if (timedOut) throw new Error(`重新打光超时（超过 ${Math.ceil(timeoutMs / 1000)} 秒没有返回），可以重试。`);
      throw layerError(error, '打光结果无法读取，请重试。');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forward);
    }
  }

  // §3.4: one POST /relight (one model call), then local post-processing. No retries.
  // request = { source: { dataUrl, width?, height? }, lighting: { dataUrl } | null, prompt,
  //             processing?: { denoise }, output?: { keepAlpha = true, compose = 'transfer' | 'raw', strength = 1,
  //             softness?: 0–1 (relight.light.softness; hard light keeps the terminator sharp in the transfer) } }
  async function relightImage(request, { signal, timeoutMs = relightLimits.timeoutMs } = {}) {
    const started = relightNow();
    if (signal?.aborted) throw relightAbortError();
    const { source, lighting = null, prompt, processing, output } = request ?? {};
    if (typeof source?.dataUrl !== 'string' || !previewRaster.test(source.dataUrl)) throw new Error('请选择有效的立绘图片。');
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('光照描述不能为空。');
    if (prompt.length > relightLimits.promptLimit) throw new Error(`光照描述不能超过 ${relightLimits.promptLimit} 个字符。`);
    if (prompt.includes('\0')) throw new Error('光照描述包含无效字符。');
    if (lighting != null && (typeof lighting.dataUrl !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]/u.test(lighting.dataUrl))) {
      throw new Error('光照参考图必须是 PNG 图片。');
    }
    if (processing?.denoise !== undefined && typeof processing.denoise !== 'boolean') throw new Error('降噪选项必须是开或关。');
    const compose = output?.compose === 'raw' ? 'raw' : 'transfer';
    const keepAlpha = output?.keepAlpha !== false;
    const strength = Number.isFinite(output?.strength) ? clamp(output.strength, 0, 2) : 1;
    const softness = relightSoftness(output?.softness);
    const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : relightLimits.timeoutMs;
    const url = localCanvasUrl('/relight', '重新打光');
    const timings = {};
    try {
      let mark = relightNow();
      const lap = (name) => { const now = relightNow(); timings[name] = now - mark; mark = now; };
      const decoded = await relightRace(imagePixels(source, { signal }), signal);
      const original = { width: decoded.width, height: decoded.height, data: decoded.pixels };
      const prepared = prepareRelightSource(original);
      const { prep } = prepared;
      lap('prepare');
      const preparedDataUrl = await relightRace(pixelPng(prep.width, prep.height, prepared.image.data), signal);
      lap('encodeSource');
      const body = JSON.stringify({
        version: relightLimits.version, source: { dataUrl: preparedDataUrl },
        ...(lighting ? { lighting: { dataUrl: lighting.dataUrl } } : {}),
        prompt, processing: { denoise: processing?.denoise === true },
      });
      const returned = await requestRelight(url, body, { signal, timeoutMs: limit });
      lap('request');
      const pixels = await relightRace(imagePixels(returned.dataUrl, { signal }), signal);
      const model = { width: pixels.width, height: pixels.height, data: pixels.pixels };
      lap('decodeModel');
      const stages = relightStages(original, model, prep, { compose, keepAlpha, strength, softness });
      let step;
      while (!(step = stages.next()).done) await relightYield(signal);
      const post = step.value;
      Object.assign(timings, post.stats.timings);
      mark = relightNow();
      await relightYield(signal);
      const dataUrl = await relightRace(pixelPng(post.image.width, post.image.height, post.image.data), signal);
      const modelDataUrl = post.model === post.image ? dataUrl
        : await relightRace(pixelPng(post.model.width, post.model.height, post.model.data), signal);
      lap('encodeResult');
      timings.total = relightNow() - started;
      return {
        dataUrl, modelDataUrl, width: original.width, height: original.height,
        mode: post.mode, transparency: post.alphaApplied ? 'source' : null,
        drift: post.drift,
        prepared: { dataUrl: preparedDataUrl, width: prep.width, height: prep.height, prep },
        stats: { timings, model: { width: model.width, height: model.height }, matte: post.stats.matte, transfer: post.stats.transfer },
      };
    } catch (error) {
      if (signal?.aborted) throw relightAbortError();
      throw layerError(error, '重新打光失败，请重试。');
    }
  }

  // Switch the composition without another model call: `model` is the aligned model image (modelDataUrl).
  async function recomposeRelight({ source, model, output } = {}, { signal } = {}) {
    try {
      const [first, second] = await relightRace(Promise.all([imagePixels(source, { signal }), imagePixels(model, { signal })]), signal);
      const original = { width: first.width, height: first.height, data: first.pixels };
      const aligned = { width: second.width, height: second.height, data: second.pixels };
      if (aligned.width !== original.width || aligned.height !== original.height) throw new Error('打光结果与源图尺寸不同。');
      const compose = output?.compose === 'raw' ? 'raw' : 'transfer';
      const keepAlpha = output?.keepAlpha !== false;
      const strength = Number.isFinite(output?.strength) ? clamp(output.strength, 0, 2) : 1;
      const softness = relightSoftness(output?.softness);
      const applyAlpha = keepAlpha && relightHasAlpha(original);
      const image = compose === 'raw'
        ? (applyAlpha && !relightHasAlpha(aligned) ? restoreRelightAlpha(aligned, original).image : aligned)
        : transferLighting(original, aligned, { strength, keepAlpha, softness }).image;
      return { dataUrl: await relightRace(pixelPng(image.width, image.height, image.data), signal), mode: compose,
        transparency: applyAlpha ? 'source' : null };
    } catch (error) {
      if (signal?.aborted) throw relightAbortError();
      throw layerError(error, '无法切换打光合成方式。');
    }
  }

  async function executeRequest(endpoint, job, signal) {
    const url = httpUrl(endpoint, null, '生成接口必须是完整的 HTTP 或 HTTPS 地址。');
    let body;
    try {
      body = JSON.stringify(job);
      if (typeof body !== 'string') throw new Error();
    } catch {
      throw new Error('无法将生图任务转换成 JSON。');
    }

    abortIfRequested(signal);
    let response;
    try {
      response = await fetch(url.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal,
      });
    } catch {
      abortIfRequested(signal);
      throw new Error('无法连接生成接口，请检查接口地址、跨域权限及服务状态。');
    }
    if (!response.ok) {
      const result = response.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')
        ? await response.json().catch(() => null) : null;
      abortIfRequested(signal);
      const detail = typeof result?.error === 'string' ? result.error.trim() : '';
      // 带上状态码：前端据此判断是否值得自动重试（只有 500/502 这类偶发失败会重试）。
      throw Object.assign(new Error(detail || `生成接口请求失败（HTTP ${response.status}）。`), { status: response.status, modelDispatched: response.headers.get('X-Canvas-Model-Dispatched') });
    }
    const kind = response.headers.get('Content-Type')?.split(';',1)[0].trim().toLowerCase();
    if (job.output?.format==='svg') {
      if (kind!=='image/svg+xml') throw new Error('生成接口没有返回 SVG 矢量文件。');
      const transparent = job.output.background==='transparent' && response.headers.get('X-Canvas-Transparency')==='native';
      const vector = await readSvgResponse(response,job.output,signal);
      return transparent ? {...vector,transparency:'native'} : vector;
    }
    const checkFormat = (image) => {
      if (job.output?.format==='png' && !image.dataUrl.startsWith('data:image/png;')) {
        throw new Error('生成接口没有返回 PNG 文件。');
      }
      return image;
    };
    if (kind?.startsWith('image/')) {
      const image = checkFormat(await readImageResponse(response, signal));
      const transparency = response.headers.get('X-Canvas-Transparency');
      if (job.output?.background==='transparent' && (transparency==='native' || transparency==='matte')) {
        image.transparency = transparency;
      }
      if (response.headers.get('X-Canvas-Generation-Warning')==='flat-reference-too-similar') {
        image.generationWarning='flat-reference-too-similar';
      }
      return image;
    }

    let result;
    try {
      result = await response.json();
    } catch {
      abortIfRequested(signal);
      throw new Error('生成接口需要返回图片文件或包含图片的 JSON。');
    }
    const name = typeof result?.name === 'string' ? result.name : undefined;
    if (typeof result?.imageDataUrl === 'string' && result.imageDataUrl) {
      const image = await imageFromDataUrl(result.imageDataUrl, name);
      abortIfRequested(signal);
      return checkFormat(image);
    }
    if (typeof result?.imageUrl === 'string' && result.imageUrl) {
      const imageUrl = httpUrl(result.imageUrl, response.url || url.href, '生成接口返回的图片地址无效。');
      return checkFormat(await imageFromUrl(imageUrl, { name, signal }));
    }
    throw new Error('生成接口的 JSON 缺少 imageDataUrl 或 imageUrl。');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
    } catch {
      // Local files and some embedded browsers require the selection-based clipboard API.
    }
    const previous = document.activeElement;
    const selection = window.getSelection();
    const ranges = Array.from({ length: selection?.rangeCount || 0 }, (_, index) => selection.getRangeAt(index));
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(field);
    try {
      field.focus({ preventScroll: true });
      field.select();
      field.setSelectionRange(0, field.value.length);
      if (document.execCommand('copy')) return;
    } catch {
      // The caller can surface the copy failure in the workbench.
    } finally {
      field.remove();
      previous?.focus?.({ preventScroll: true });
      if (selection && ranges.length) {
        selection.removeAllRanges();
        ranges.forEach((range) => selection.addRange(range));
      }
    }
    throw new Error('当前浏览器无法写入剪贴板。');
  }

  function downloadJson(value, filename) {
    let json;
    try {
      json = JSON.stringify(value, null, 2);
      if (typeof json !== 'string') throw new Error();
    } catch {
      throw new Error('无法将任务导出为 JSON。');
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || '生图交接.json';
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }

  function connectDatabase(name = databaseName, upgrade = (database) => {
    if (!database.objectStoreNames.contains(draftStore)) database.createObjectStore(draftStore);
  }) {
    return new Promise((resolve) => {
      let request;
      try {
        request = indexedDB.open(name, 1);
      } catch {
        resolve(null);
        return;
      }
      let finished = false;
      const timeout = setTimeout(() => finish(null), 1500);
      function finish(database) {
        if (finished) {
          database?.close();
          return;
        }
        finished = true;
        clearTimeout(timeout);
        resolve(database);
      }
      request.onupgradeneeded = () => upgrade(request.result);
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        finish(request.result);
      };
      request.onerror = request.onblocked = () => finish(null);
    });
  }

  const flowCallStore = 'attempts';
  const flowLeaseMs = 20_000;
  let flowDatabase;

  async function flowCallTransaction(workflowId, update) {
    if (!flowDatabase) flowDatabase=connectDatabase('canvas-restyle-flow-calls',(db) => {
      if (!db.objectStoreNames.contains(flowCallStore)) db.createObjectStore(flowCallStore,{keyPath:['workflowId','attemptId']});
    });
    const db=await flowDatabase;
    if (!db) {
      flowDatabase=null;
      throw new Error('无法打开流程用量记录，请检查浏览器存储后重试。');
    }
    return new Promise((resolve,reject) => {
      let transaction;
      let result;
      let failure;
      try {
        transaction=db.transaction(flowCallStore,'readwrite');
        const store=transaction.objectStore(flowCallStore);
        const range=IDBKeyRange.bound([workflowId,''],[workflowId,'\uffff']);
        const request=store.getAll(range);
        request.onsuccess=() => {
          try {
            result=update(request.result,(item) => store.put(item));
          } catch (error) { failure=error; transaction.abort(); }
        };
      } catch (error) {
        flowDatabase=null;
        reject(new Error('无法写入流程用量记录，请检查浏览器存储后重试。',{cause:error}));
        return;
      }
      transaction.oncomplete=() => resolve(result);
      transaction.onabort=() => reject(failure || new Error('无法写入流程用量记录，请检查浏览器存储后重试。'));
    });
  }

  const flowPending = (attempt) => attempt.outcome==='reserved' || attempt.outcome==='sent';
  const flowLockName = (id) => 'canvas-restyle-flow:' + id;

  function recoverFlowCalls(records,put,owned=false) {
    for (const attempt of records) {
      if (!flowPending(attempt) || (!owned && attempt.leaseUntil>Date.now())) continue;
      attempt.outcome=attempt.outcome==='sent'?'unknown':'skipped';
      attempt.detail=attempt.outcome==='unknown'?'页面中断，模型状态待确认':'发送前页面中断';
      attempt.finishedAt=Date.now();
      put(attempt);
    }
  }

  function flowUsageFrom(records) {
    const counts={partition:0,generate:0,repaint:0,total:0,unknown:0,pending:0};
    for (const record of records) {
      if (flowPending(record)) counts.pending++;
      if (record.outcome==='skipped' || record.outcome==='reserved') continue;
      if (Object.hasOwn(counts,record.stage)) counts[record.stage]++;
      counts.total++;
      if (record.outcome==='unknown') counts.unknown++;
    }
    return {counts,records:records.sort((a,b) => b.time-a.time)};
  }

  async function flowUsage(workflowId) {
    const locks=globalThis.navigator?.locks;
    if (locks) {
      return locks.request(flowLockName(workflowId),{ifAvailable:true},(lock) =>
        flowCallTransaction(workflowId,(records,put) => {
          if (lock) recoverFlowCalls(records,put,true);
          return flowUsageFrom(records);
        }));
    }
    return flowCallTransaction(workflowId,(records,put) => {
      recoverFlowCalls(records,put);
      return flowUsageFrom(records);
    });
  }

  async function runFlowAttempt(workflowId,details,work,{signal,onUsage}={}) {
    const locked = async (lock) => {
      if (lock===null) throw new Error('当前流程已有请求，完成后可再次确认提交。');
      const attemptId=globalThis.crypto.randomUUID();
      const initial=await flowCallTransaction(workflowId,(records,put) => {
        recoverFlowCalls(records,put,Boolean(lock));
        if (records.some(flowPending)) throw new Error('当前流程已有请求，完成后可再次确认提交。');
        const usage=flowUsageFrom(records);
        const attempt={...details,workflowId,attemptId,id:attemptId,time:Date.now(),outcome:'reserved',
          sequence:usage.counts.total+1,leaseUntil:Date.now()+flowLeaseMs};
        put(attempt);
        return attempt;
      });
      const change=(outcome,detail,guard) => flowCallTransaction(workflowId,(records,put) => {
        const record=records.find((item) => item.attemptId===attemptId);
        if (!record || (guard && !guard(record))) return {attempt:record || initial,usage:flowUsageFrom(records)};
        if (outcome) record.outcome=outcome;
        if (detail) record.detail=detail;
        if (flowPending(record)) record.leaseUntil=Date.now()+flowLeaseMs;
        else record.finishedAt=Date.now();
        put(record);
        return {attempt:record,usage:flowUsageFrom(records)};
      });
      let dispatched=false;
      let heartbeat;
      try {
        if (signal?.aborted) return null;
        const started=await change('sent','',(record) => record.outcome==='reserved');
        if (started.attempt.outcome!=='sent') throw new Error('该流程请求已被中断，请重新确认。');
        if (signal?.aborted) return null;
        heartbeat=setInterval(() => { change(null,'',flowPending).catch(() => {}); },4500);
        onUsage?.(started.usage);
        dispatched=true;
        const image=await work(started.attempt);
        const finished=await change('success','',flowPending);
        onUsage?.(finished.usage);
        return {image,attempt:finished.attempt};
      } catch (error) {
        const unstarted=!dispatched || error?.modelDispatched==='0' || (error?.status===429 && details.local &&
          typeof error.message==='string' && error.message.includes('已有图片正在生成'));
        const outcome=unstarted?'skipped':error?.status || error?.modelDispatched==='1'?'failed':'unknown';
        try {
          const {usage}=await change(outcome,error.message,flowPending);
          onUsage?.(usage);
        } catch { /* Keep the last durable record for recovery. */ }
        throw error;
      } finally {
        clearInterval(heartbeat);
        if (!dispatched) {
          const {usage}=await change('skipped','发送前已取消',flowPending);
          onUsage?.(usage);
        }
      }
    };
    const locks=globalThis.navigator?.locks;
    return locks ? locks.request(flowLockName(workflowId),{ifAvailable:true},locked) : locked(undefined);
  }

  function readStoredDraft(database, key) {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(draftStore, 'readonly');
      const store = transaction.objectStore(draftStore);
      const request = store.get(key);
      let images;
      request.onsuccess = () => {
        if (!request.result?.imageRevision) return;
        const assets = store.get([key, 'images']);
        assets.onsuccess = () => { images = assets.result; };
      };
      transaction.oncomplete = () => resolve(request.result && { ...request.result, images });
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function writeStoredDraft(database, key, revision) {
    const { images, leaving, ...record } = revision;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(draftStore, 'readwrite');
      const store = transaction.objectStore(draftStore);
      const request = store.get(key);
      let written = false;
      request.onsuccess = () => {
        if (request.result?.order > record.order) return;
        if (request.result?.imageRevision !== record.imageRevision) {
          if (images) store.put(images, [key, 'images']);
          else store.delete([key, 'images']);
        }
        store.put(record, key);
        written = true;
      };
      transaction.oncomplete = () => resolve(written);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function libraryTransaction(storeName, mode, operation) {
    const failure = () => new Error(storeName === historyStore ? '无法读取或保存本机生成历史。' : '无法读取或保存本机素材库。');
    const database = await connectDatabase(libraryDatabaseName, (connection) => {
      connection.createObjectStore(assetStore, { keyPath: 'id' }).createIndex('category', 'category');
      connection.createObjectStore(historyStore, { autoIncrement: true }).createIndex('createdAt', 'createdAt');
    });
    if (!database) throw failure();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(storeName, mode);
        let value;
        transaction.oncomplete = () => resolve(value);
        transaction.onabort = () => reject(failure());
        operation(transaction.objectStore(storeName), (result) => { value = result; });
      });
    } catch {
      throw failure();
    } finally {
      database.close();
    }
  }

  function libraryCategory(category) {
    if (!libraryCategories.includes(category)) throw new Error('请选择有效的素材分类。');
    return category;
  }

  function requiredLabel(value, label) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`请填写有效的${label}。`);
    return value.trim();
  }

  function validateStoredImage(dataUrl) {
    const separator = typeof dataUrl === 'string' ? dataUrl.indexOf(',') : -1;
    if (separator < 0 || !/^data:image\/[\w.+-]+;base64$/iu.test(dataUrl.slice(0, separator))) {
      throw new Error('请选择包含有效图像数据的图片。');
    }
    const length = dataUrl.length - separator - 1;
    const padding = dataUrl.endsWith('==') ? 2 : Number(dataUrl.endsWith('='));
    if (Math.floor(length * 3 / 4) - padding > referenceFileLimit) throw new Error('单张图片最大支持 128 MB。');
    if (length - padding < 2 || (padding ? length % 4 !== 0 : length % 4 === 1)
        || !/^[A-Za-z0-9+/]+=*$/u.test(dataUrl.slice(separator + 1)) || dataUrl.endsWith('===')) {
      throw new Error('图片数据的 Base64 编码无效。');
    }
  }

  async function updateAsset(id, fields) {
    const key = requiredLabel(id, '素材编号');
    const asset = await libraryTransaction(assetStore, 'readwrite', (store, setResult) => {
      const request = store.get(key);
      request.onsuccess = () => {
        if (!request.result) return;
        const updated = { ...request.result, ...fields };
        store.put(updated);
        setResult(updated);
      };
    });
    if (!asset) throw new Error('素材不存在。');
    return asset;
  }

  const library = Object.freeze({
    categories: libraryCategories,
    async list(options) {
      const { category } = options ?? {};
      if (category !== undefined) libraryCategory(category);
      return libraryTransaction(assetStore, 'readonly', (store, setResult) => {
        const request = category === undefined ? store.getAll() : store.index('category').getAll(category);
        request.onsuccess = () => setResult(request.result.sort((a, b) => b.createdAt - a.createdAt));
      });
    },
    async add(input) {
      const { name, category, blob } = input ?? {};
      let dataUrl = input?.dataUrl;
      const title = requiredLabel(name, '素材名称');
      libraryCategory(category);
      if (dataUrl === undefined) {
        if (!(blob instanceof Blob) || !blob.size) throw new Error('请选择要保存的图片。');
        if (blob.size > referenceFileLimit) throw new Error('单张图片最大支持 128 MB。');
        try {
          ({ dataUrl } = await readImage(blob));
        } catch {
          throw new Error('无法读取要保存的图片。');
        }
      }
      validateStoredImage(dataUrl);
      const createdAt = Date.now();
      const id = globalThis.crypto?.randomUUID?.() ?? `${createdAt}-${Math.random()}`;
      const asset = { id, name: title, category, dataUrl, createdAt };
      return libraryTransaction(assetStore, 'readwrite', (store, setResult) => {
        store.add(asset);
        setResult(asset);
      });
    },
    async remove(id) {
      const key = requiredLabel(id, '素材编号');
      await libraryTransaction(assetStore, 'readwrite', (store) => store.delete(key));
    },
    async rename(id, name) {
      return updateAsset(id, { name: requiredLabel(name, '素材名称') });
    },
    async move(id, category) {
      return updateAsset(id, { category: libraryCategory(category) });
    },
    async get(id) {
      const key = requiredLabel(id, '素材编号');
      return libraryTransaction(assetStore, 'readonly', (store, setResult) => {
        const request = store.get(key);
        request.onsuccess = () => setResult(request.result);
      });
    },
  });

  const history = Object.freeze({
    async list(options) {
      const { limit = generationHistoryLimit } = options ?? {};
      if (!Number.isInteger(limit) || limit < 0) throw new Error('历史记录数量应为非负整数。');
      const entries = [];
      if (!limit) return entries;
      return libraryTransaction(historyStore, 'readonly', (store, setResult) => {
        setResult(entries);
        const request = store.index('createdAt').openCursor(null, 'prev');
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          entries.push(cursor.value);
          if (entries.length < Math.min(limit, generationHistoryLimit)) cursor.continue();
        };
      });
    },
    async add(input) {
      const { nodeId, name, dataUrl, prompt = '', createdAt = Date.now() } = input ?? {};
      const entry = { nodeId: requiredLabel(nodeId, '结果节点编号'), name: requiredLabel(name, '结果名称'), dataUrl, prompt, createdAt };
      validateStoredImage(dataUrl);
      if (typeof prompt !== 'string' || !Number.isFinite(createdAt) || createdAt < 0) throw new Error('生成历史的提示词或时间无效。');
      return libraryTransaction(historyStore, 'readwrite', (store, setResult) => {
        store.add(entry);
        setResult(entry);
        // Prune in the same write transaction and scan only index keys, not the image payloads.
        const request = store.index('createdAt').openKeyCursor(null, 'prev');
        let skippedNewest = false;
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (!skippedNewest) {
            skippedNewest = true;
            cursor.advance(generationHistoryLimit);
          } else {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
      });
    },
  });

  async function openStorage(key) {
    const storageKey = `${databaseName}:${location.pathname}:${key || 'default'}`;
    const recoveryKey = `${storageKey}\0recovery`;
    const recoveryLimit = 256 * 1024;
    // New images (typically a fresh generation result) may be inlined into the
    // localStorage checkpoint while IndexedDB has not committed them yet.
    const recoveryImageLimit = 3 * 1024 * 1024;
    const imageReference = /^canvas-draft-image:(\d+)$/u;
    let database = await connectDatabase();
    let pending;
    let writing;
    let lastOrder = 0;
    let lastImagePack;
    let lastAttachments;
    let committed;

    const assetRevision = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

    function sameBlobs(current, previous = {}) {
      const ids = Object.keys(current);
      return ids.length === Object.keys(previous).length && ids.every((id) => current[id] === previous[id]);
    }

    function readBody({ body, images, imageRevision }) {
      if (!imageRevision) return JSON.parse(body);
      return JSON.parse(body, (key, value) => {
        const reference = key === 'dataUrl' && typeof value === 'string' && imageReference.exec(value);
        if (!reference) return value;
        const dataUrl = images?.[Number(reference[1])];
        if (typeof dataUrl !== 'string') throw new Error('草稿图片数据缺失。');
        return dataUrl;
      });
    }

    function localDraft(key = storageKey) {
      try {
        const draft = JSON.parse(localStorage.getItem(key));
        if (Number.isFinite(draft?.order) && typeof draft.body === 'string') return draft;
      } catch {
        // The primary store remains usable if localStorage access is disabled.
      }
      return undefined;
    }

    // Rewrites image references so the checkpoint only depends on images already
    // committed to IndexedDB; images that are not committed yet are inlined.
    function recoveryBody(revision) {
      const { body, images, imageRevision } = revision;
      if (!imageRevision || imageRevision === committed?.imageRevision) return { body, imageRevision };
      const durable = Array.isArray(committed?.images) ? committed.images : [];
      let inlined = 0;
      let usesDurable = false;
      const rewritten = body.replace(/"canvas-draft-image:(\d+)"/gu, (match, index) => {
        const image = images?.[Number(index)];
        if (typeof image !== 'string') throw new Error('missing image');
        const position = durable.indexOf(image);
        if (position >= 0) {
          usesDurable = true;
          return `"canvas-draft-image:${position}"`;
        }
        inlined += image.length;
        if (inlined > recoveryImageLimit) throw new Error('too large');
        return JSON.stringify(image);
      });
      return { body: rewritten, imageRevision: usesDurable ? committed.imageRevision : undefined, inlined };
    }

    function writeRecovery(revision) {
      const { order, videos, documents } = revision;
      let body, imageRevision, inlined = 0;
      try {
        ({ body, imageRevision, inlined = 0 } = recoveryBody(revision));
      } catch {
        return;
      }
      if (body.length - inlined > recoveryLimit) return;
      const recovery = { order, body, imageRevision };
      if (revision.attachmentRevision) {
        if (!committed || !sameBlobs(videos, committed.videos) || !sameBlobs(documents, committed.documents)) return;
        if (committed.attachmentRevision) recovery.attachmentRevision = committed.attachmentRevision;
        else recovery.attachmentOrder = committed.order;
      }
      try {
        const previous = localDraft(recoveryKey);
        if (!previous || previous.order <= order) localStorage.setItem(recoveryKey, JSON.stringify(recovery));
      } catch {
        // IndexedDB can still finish the full save if the page stays active.
      }
    }

    function readRecovery(recovery, durable) {
      if (!recovery) return;
      if (recovery.imageRevision && recovery.imageRevision !== durable?.imageRevision) return;
      const hasAttachments = recovery.attachmentRevision || recovery.attachmentOrder !== undefined;
      if (recovery.attachmentRevision && recovery.attachmentRevision !== durable?.attachmentRevision) return;
      if (recovery.attachmentOrder !== undefined && recovery.attachmentOrder !== durable?.order) return;
      return {
        ...recovery,
        images: recovery.imageRevision ? durable.images : undefined,
        videos: hasAttachments ? durable.videos : undefined,
        documents: hasAttachments ? durable.documents : undefined,
      };
    }

    function discardLocalDraft(key, throughOrder) {
      try {
        const draft = localDraft(key);
        if (draft && draft.order <= throughOrder) localStorage.removeItem(key);
      } catch {
        // A failure here does not undo the committed save.
      }
    }

    function disableDatabase() {
      database?.close();
      database = null;
    }

    async function persist(revision) {
      if (database) {
        try {
          if (await writeStoredDraft(database, storageKey, revision)) committed = revision;
          discardLocalDraft(storageKey, revision.order);
          discardLocalDraft(recoveryKey, revision.order);
          return;
        } catch {
          disableDatabase();
        }
      }
      // Leaving saves fall back to localStorage too, so the save status never reports a write that did not happen.
      try {
        const fallback = localDraft();
        if (!fallback || fallback.order <= revision.order) {
          const body = revision.imageRevision ? JSON.stringify(readBody(revision)) : revision.body;
          localStorage.setItem(storageKey, JSON.stringify({ order: revision.order, body }));
        }
        discardLocalDraft(recoveryKey, revision.order);
      } catch {
        throw new Error('草稿保存失败，浏览器的本地存储可能已禁用或空间不足。');
      }
    }

    async function flush() {
      while (pending) {
        const batch = pending;
        pending = undefined;
        try {
          await persist(batch.revision);
          batch.waiters.forEach(({ resolve }) => resolve());
        } catch (error) {
          if (pending) pending.waiters.unshift(...batch.waiters);
          else batch.waiters.forEach(({ reject }) => reject(error));
        }
      }
      writing = undefined;
    }

    return {
      async load() {
        while (writing) await writing;
        let saved;
        if (database) {
          try {
            saved = await readStoredDraft(database, storageKey);
            committed = saved;
          } catch {
            disableDatabase();
          }
        }
        const fallback = localDraft();
        const checkpoint = localDraft(recoveryKey);
        const recovery = readRecovery(checkpoint, saved);
        if (fallback && (!saved || fallback.order > saved.order)) saved = fallback;
        if (recovery && (!saved || recovery.order > saved.order)) saved = recovery;
        lastOrder = Math.max(lastOrder, saved?.order ?? 0, checkpoint?.order ?? 0);
        if (!saved) return undefined;
        try {
          const draft = readBody(saved);
          if (Array.isArray(saved.images)) {
            lastImagePack = { imageRevision: saved.imageRevision, images: saved.images };
          }
          lastAttachments = saved.attachmentRevision ? saved : undefined;
          const nodes = Array.isArray(draft?.state?.nodes) ? draft.state.nodes : [];
          for (const node of nodes) {
            if (['video', 'audio'].includes(node?.media?.kind)) {
              const blob = saved.videos?.[node.id];
              if (blob instanceof Blob) node.media.blob = blob;
            }
            if (node?.document) {
              const blob = saved.documents?.[node.id];
              if (blob instanceof Blob) node.document.blob = blob;
            }
          }
          return draft;
        } catch {
          return undefined;
        }
      },
      async save(saved, { leaving = false } = {}) {
        let body;
        let imagePack;
        try {
          const imageIds = new Map();
          body = JSON.stringify(saved, (key, value) => {
            if (value instanceof Blob) return undefined;
            if ((!database && !leaving) || key !== 'dataUrl' || typeof value !== 'string'
                || value.length < 8192 || !value.startsWith('data:image/')) return value;
            if (!imageIds.has(value)) imageIds.set(value, imageIds.size);
            return `canvas-draft-image:${imageIds.get(value)}`;
          });
          if (typeof body !== 'string') throw new Error();
          if (imageIds.size) {
            const images = [...imageIds.keys()];
            // Keep bitmap bytes out of revisions that only edit text or canvas state.
            if (images.length !== lastImagePack?.images.length
                || images.some((image, index) => image !== lastImagePack.images[index])) {
              const imageRevision = assetRevision();
              lastImagePack = { imageRevision, images };
            }
            imagePack = lastImagePack;
          } else {
            lastImagePack = undefined;
          }
        } catch {
          throw new Error('草稿中有无法保存的数据。');
        }
        // The fractional offset keeps rapid writes from one document strictly ordered.
        lastOrder = Math.max(Date.now(), lastOrder + 0.125);
        return new Promise((resolve, reject) => {
          if (!pending) pending = { revision: null, waiters: [] };
          const nodes = Array.isArray(saved?.state?.nodes) ? saved.state.nodes : [];
          const videos = Object.fromEntries(nodes.filter((node) => ['video', 'audio'].includes(node?.media?.kind) && node.media.blob instanceof Blob)
            .map((node) => [node.id, node.media.blob]));
          const documents = Object.fromEntries(nodes.filter((node) => node?.document?.blob instanceof Blob)
            .map((node) => [node.id, node.document.blob]));
          if (Object.keys(videos).length || Object.keys(documents).length) {
            if (!lastAttachments || !sameBlobs(videos, lastAttachments.videos) || !sameBlobs(documents, lastAttachments.documents)) {
              lastAttachments = { attachmentRevision: assetRevision(), videos, documents };
            }
          } else {
            lastAttachments = undefined;
          }
          pending.revision = { order: lastOrder, body, videos, documents,
            attachmentRevision: lastAttachments?.attachmentRevision, leaving, ...imagePack };
          if (leaving) writeRecovery(pending.revision);
          pending.waiters.push({ resolve, reject });
          if (!writing) writing = Promise.resolve().then(flush);
        });
      },
    };
  }

  function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function validateStrings(record, fields, label) {
    for (const field of fields) {
      if (field in record && typeof record[field] !== 'string') throw new Error(`${label} ${field} 需要是文本。`);
    }
  }

  function validateDimensions(record, fields, label) {
    for (const field of fields) {
      if (field in record && (!Number.isSafeInteger(record[field]) || record[field] < 1)) {
        throw new Error(`${label} ${field} 需要是正整数。`);
      }
    }
  }

  function validateImageReference(ref, label) {
    if (!isRecord(ref)) throw new Error(`${label}需要是图片对象。`);
    validateStrings(ref, ['name', 'role', 'dataUrl', 'url'], label);
    validateDimensions(ref, ['width', 'height'], label);
  }

  function parseSeed(raw) {
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error('画布种子必须是有效的 JSON。');
    }
    if (!isRecord(value)) throw new Error('画布种子必须是 JSON 对象。');
    validateStrings(value, ['title', 'ratio', 'resolution'], '种子字段');
    validateDimensions(value, ['customWidth', 'customHeight'], '种子字段');
    if ('fields' in value) {
      if (!isRecord(value.fields)) throw new Error('种子的 fields 需要是对象。');
      validateStrings(value.fields, seedFields, '提示词字段');
    }
    if ('references' in value) {
      if (!Array.isArray(value.references)) throw new Error('种子的 references 需要是数组。');
      value.references.forEach((ref) => validateImageReference(ref, '参考图'));
    }
    if (value.result !== undefined && value.result !== null) validateImageReference(value.result, '结果图');
    return value;
  }

  function packedId(text) {
    let hash = 0xcbf29ce484222325n;
    for (let index = 0; index < text.length; index++) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n);
    }
    return hash.toString(16);
  }

  function unpackSeed(packed) {
    try {
      if (!/^[A-Za-z0-9_-]+={0,2}$/.test(packed)) throw new Error();
      const base64 = packed.replace(/-/g, '+').replace(/_/g, '/');
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('链接中的画布种子编码无效。');
    }
  }

  async function readSeed() {
    const current = new URL(location.href);
    const queryId = current.searchParams.get('seed');
    const packed = new URLSearchParams(current.hash.slice(1)).get('seed');
    const embedded = document.getElementById('canvas-seed');
    let key = 'default';
    try {
      if (queryId !== null) {
        key = `task:${queryId}`;
        if (!queryId.trim()) throw new Error('链接缺少画布种子的任务 ID。');
        if (!['http:', 'https:'].includes(current.protocol)) throw new Error('通过本地预览打开链接后才能读取任务种子。');
        const response = await fetch(new URL(`/seed/${encodeURIComponent(queryId)}.json`, current), {
          credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        }).catch(() => {
          throw new Error('无法读取任务种子，请检查本地预览是否仍在运行。');
        });
        if (!response.ok) throw new Error(`无法读取任务种子（HTTP ${response.status}）。`);
        const raw = await response.text().catch(() => {
          throw new Error('任务种子传输中断。');
        });
        return { key, value: parseSeed(raw) };
      }
      if (packed !== null) {
        key = `fragment:${packedId(packed)}`;
        return { key, value: parseSeed(unpackSeed(packed)) };
      }
      if (embedded?.matches('script[type="application/json"]') && embedded.textContent.trim()) {
        key = `embedded:${packedId(embedded.textContent)}`;
        return { key, value: parseSeed(embedded.textContent) };
      }
      return { key, value: null };
    } catch (error) {
      error.seedKey = key;
      throw error;
    }
  }

  function polishLocally(prompt) {
    const lines = prompt.trim().split(/\r?\n/u);
    lines[0] = lines[0]
      .replace(/^(?:(?:请\s*)?帮我\s*|请\s*)(?:生成|绘制|画|制作)(?:一下|出)?[，：:\s]*/u, '')
      .replace(/^(?:please\s+)?(?:help me\s+)?(?:create|generate|draw|make)\s+(?:an?\s+)?(?:image|picture|illustration)\s+(?:of|showing)\s+/iu, '');
    const revised = lines.join('\n').split(/([“「『][^”」』\n]*[”」』]|"[^"\n]*"|@[\p{L}\p{N}_-]+)/gu)
      .map((part, index) => index % 2 ? part : part
        .replace(/在画面中可以看到/gu, '画面呈现')
        .replace(/看起来有一点(?:点)?/gu, '略带')
        .replace(/非常非常/gu, '非常')
        .replace(/[，,]{2,}/gu, '，'))
      .join('').trim();
    return revised || prompt.trim();
  }

  // 不指定模型时由后端选默认模型。后端改写失败时带回 error，让界面说明原因，再给出本地润色的结果。
  async function optimizePrompt(prompt, model = '') {
    const source = prompt.trim();
    let error = '';
    const url = new URL(location.href);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1') {
      try {
        const response = await fetch(new URL('/optimize-prompt', url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(model ? { prompt: source, model } : { prompt: source }),
          credentials: 'omit',
          mode: 'same-origin',
          redirect: 'error',
          signal: AbortSignal.timeout(45_000),
        });
        const result = await response.json();
        if (response.ok && typeof result?.prompt === 'string' && result.prompt.trim()) {
          return { prompt: result.prompt.trim(), mode: 'model' };
        }
        error = typeof result?.error === 'string' ? result.error : '模型没有返回可用的改写。';
      } catch { error = model ? '改写服务没有响应。' : ''; /* A standalone copy can still polish the text locally. */ }
    }
    return { prompt: polishLocally(source), mode: 'local', ...(error ? { error } : {}) };
  }

  globalThis.CanvasRuntime = Object.freeze({ configure, readImage, previewImage, prunePreviewImages, readReference, resolveReference, recognizeText, describeImage, bodyKeypoints, detectPoints, agentModels, runAgent, agentChat, repaintImage, restyleFlat, readDocument, artCoachStatus, artCoachImage, spillRepairStatus, spillRepairImage, spillLockMask, updream, upscaleStatus, upscaleProgress, upscaleImage, originalUrl, originalExists, execute, generateVariants, splitLayers, compositeLayers, layerDiff,
    requestPartMap, decodePartMap, requestFacePartMap, partAnchors, superpixels, emptyLabelMap, paintLabel, remapLabels,
    encodeLabelMap, decodeLabelMap, encodeFillMask, decodeFillMask, suggestFillMask, suggestNoFill,
    imagePixels, pixelPng, cutLayer, fillLayer, splitByMasks, adjustLayer, realignLayer, layerMetrics, alignmentLimits,
    flowUsage, runFlowAttempt, library, history, copyText, downloadJson, openStorage, readSeed, resolveImage, optimizePrompt,
    relightImage, recomposeRelight, relightLimits, relightErrorMessage, prepareRelightSource, restoreRelightGeometry,
    measureRelightDrift, transferLighting, restoreRelightAlpha, relightPostprocess });
})();
