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

  function previewSize(width, height) {
    const scale = Math.min(1, previewEdge / Math.max(width, height));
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

  async function describeImage(dataUrl, { signal } = {}) {
    const blob = await textInputBitmap(dataUrl, 64 * 1024 * 1024);
    const response = await postLocalText('/describe-image', blob, { signal, service: '图像识别', timeoutMs: 165_000 });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(typeof result?.error === 'string' ? result.error : '图像识别服务暂时不可用。');
    }
    const text = (await readLocalText(response)).trim();
    if (!text) throw new Error('图像识别未返回描述，请重试。');
    return text;
  }

  async function agentModels() {
    const url = localCanvasUrl('/agent-models','Agent');
    const response = await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(28_000)});
    const result = await response.json();
    if (!response.ok) throw new Error(result?.error || '无法读取 Codex 模型列表。');
    if (!Array.isArray(result?.models) || !result.models.length) throw new Error('本机 Codex 暂无可用模型。');
    return result;
  }

  async function runAgent(job, { signal } = {}) {
    const response = await postLocalText('/run-agent',JSON.stringify(job),{
      signal,service:'Agent',timeoutMs:345_000,contentType:'application/json',
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(typeof result?.error==='string' ? result.error : 'Codex Agent 运行失败。');
    }
    const text = (await readLocalText(response)).trim();
    if (!text) throw new Error('Codex Agent 没有返回可用文本。');
    return text;
  }

  function validChatText(value) {
    return typeof value === 'string' && !value.includes('\0');
  }

  function validChatName(value) {
    return validChatText(value) && Boolean(value.trim());
  }

  function validChatAction(action) {
    if (!isRecord(action)) return false;
    const keys = Object.keys(action);
    switch (action.type) {
      case 'create-text':
        return keys.length === 3 && validChatName(action.name) && validChatText(action.text);
      case 'create-generate':
        return keys.every((key) => ['type', 'name', 'prompt', 'ratio', 'resolution', 'referenceIds'].includes(key))
          && validChatName(action.name) && validChatText(action.prompt)
          && (!Object.hasOwn(action, 'ratio') || ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9', 'custom'].includes(action.ratio))
          && (!Object.hasOwn(action, 'resolution') || ['1K', '2K', '4K'].includes(action.resolution))
          && (!Object.hasOwn(action, 'referenceIds') || Array.isArray(action.referenceIds) && action.referenceIds.every(validChatName));
      case 'set-prompt':
        return keys.length === 3 && validChatName(action.nodeId) && validChatText(action.prompt);
      default:
        return false;
    }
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
        throw new Error(typeof detail === 'string' && /\p{Script=Han}/u.test(detail) ? detail : 'Codex Agent 对话失败。');
      }
    } catch (error) {
      checkAbort();
      throw error;
    }
    checkAbort();
    if (!isRecord(result) || !validChatName(result.text) || !Array.isArray(result.actions)) {
      throw new Error('Codex Agent 返回了无效的对话结果。');
    }
    return { text: textExcerpt(result.text.trim()), actions: result.actions.filter(validChatAction) };
  }

  async function repaintImage(job, { signal } = {}) {
    const response = await postLocalText('/repaint',JSON.stringify(job),{
      signal,service:'局部重绘',timeoutMs:425_000,contentType:'application/json',
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(typeof result?.error==='string' ? result.error : '局部重绘失败，请重试。');
    }
    if (!/^image\/png(?:;|$)/iu.test(response.headers.get('Content-Type') || '')) {
      throw new Error('局部重绘接口没有返回 PNG。');
    }
    return readImageResponse(response,signal);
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

  async function execute(endpoint, job, { signal, timeoutMs = runtimeConfig.generationTimeoutMs } = {}) {
    abortIfRequested(signal);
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
      throw new Error(detail || `生成接口请求失败（HTTP ${response.status}）。`);
    }
    const kind = response.headers.get('Content-Type')?.split(';',1)[0].trim().toLowerCase();
    if (job.output?.format==='svg') {
      if (kind!=='image/svg+xml') throw new Error('生成接口没有返回 SVG 矢量文件。');
      return readSvgResponse(response,job.output,signal);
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
            if (node?.media?.kind === 'video') {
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
          const videos = Object.fromEntries(nodes.filter((node) => node?.media?.kind === 'video' && node.media.blob instanceof Blob)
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

  async function optimizePrompt(prompt) {
    const source = prompt.trim();
    const url = new URL(location.href);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1') {
      try {
        const response = await fetch(new URL('/optimize-prompt', url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: source }),
          credentials: 'omit',
          mode: 'same-origin',
          redirect: 'error',
          signal: AbortSignal.timeout(45_000),
        });
        const result = await response.json();
        if (response.ok && typeof result?.prompt === 'string' && result.prompt.trim()) {
          return { prompt: result.prompt.trim(), mode: 'model' };
        }
      } catch { /* A standalone copy can still polish the text locally. */ }
    }
    return { prompt: polishLocally(source), mode: 'local' };
  }

  globalThis.CanvasRuntime = Object.freeze({ configure, readImage, previewImage, prunePreviewImages, readReference, resolveReference, recognizeText, describeImage, agentModels, runAgent, agentChat, repaintImage, readDocument, execute, generateVariants, library, history, copyText, downloadJson, openStorage, readSeed, resolveImage, optimizePrompt });
})();
