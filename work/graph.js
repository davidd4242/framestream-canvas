(function () {
  'use strict';

  const ratios = Object.freeze(['1:1', '16:9', '9:16', '4:3', '3:4', '21:9', 'custom']);
  const resolutions = Object.freeze(['1K', '2K', '4K', '8K', '16K']);
  const outputFormatLabels = {
    'png-transparent': '透明 PNG',
    'png-opaque': '不透明 PNG',
    svg: 'SVG 矢量图',
  };
  const outputFormats = Object.freeze(Object.keys(outputFormatLabels));
  const maxSvgSourceBytes = 256 * 1024;
  const roles = Object.freeze(['角色参考', '画风参考', '构图参考', '动作参考']);
  const resultRole = '生成结果';
  const repaintRole = '局部重绘';
  const artCoachRole = '精修';
  const upscaleRole = '放大';
  const layerRole = '图层拆分';
  const relightSourceRole = '打光源图';
  const restyleTargetRole = '迁移目标图';
  const restyleStyleRole = '迁移风格图';
  const flowLayerRole = '可见层与标签';
  const flowProportionRole = '比例图与标签';
  const flowLocalRole = '局部修整';
  const flowSteps = ['character', 'layers', 'proportions', 'flat', 'generate', 'result'];
  const ocrRole = '图片转文字';
  const visionImageRole = '识别参考图';
  const visionTextRole = '识别文本';
  const documentRole = '文档上下文';
  const agentImageRole = 'Agent 参考图';
  const agentContextRole = 'Agent 上下文';
  const agentTextRole = 'Agent 输出';
  const longEdges = { '1K': 1024, '2K': 1920, '4K': 3840, '8K': 7680, '16K': 15360 };
  // 8K / 16K：模型先按自身上限出图（gpt-image-2 长边 3840、约 830 万像素），再由本机超分放大到目标尺寸。
  // 与 outputs/preview-canvas.py 的 /upscale 上限一致；超出总像素时按比例缩短（例如 16K 方图约 11897 × 11897）。
  const upscaleResolutions = Object.freeze(['8K', '16K']);
  const maxUpscaleSide = 16384;
  const maxUpscalePixels = 141_557_760;
  const maxUpscaleFactor = 8;
  const modelMaxSide = 3840;
  const modelMaxPixels = 8_294_400;
  // Same limits as the local /generate endpoint (outputs/preview-canvas.py GENERATION_MAX_*).
  const maxOutputSide = 8192;
  const maxOutputPixels = 32_000_000;
  const historyLimit = 50;
  const nodeNames = { reference: '参考图', generate: '生图', result: '结果', text: '文本', vision: '图像识别', agent: 'Agent', layers: '图层组', relight: '打光', restyle: '画风迁移', 'restyle-proportions': '比例调整', 'restyle-flat': '平涂设计图' };
  const nodePins = {
    reference: '#67dfd0', generate: '#5faef2', result: '#efa270', text: '#c7a5e8', vision: '#c7a5e8', agent: '#9fa9f0', layers: '#e6bd72',
    relight: '#f3d67a', restyle: '#f29ac0', 'restyle-proportions': '#f29ac0', 'restyle-flat': '#e6bd72',
  };
  const outgoingRoles = {
    reference: { generate: roles[0], text: ocrRole, vision: visionImageRole, agent: agentImageRole },
    generate: { result: resultRole },
    text: { generate: documentRole, agent: agentContextRole },
    vision: { text: visionTextRole, agent: agentContextRole },
    agent: { text: agentTextRole, generate: documentRole, agent: agentContextRole },
  };
  // The relight card only ever outputs to result nodes. Like the layer group, its input and output are
  // kept out of `outgoingRoles` so the generic wire picker (wireChoices) of existing node types is unchanged.
  const relightOutgoing = { result: resultRole };
  const statuses = ['waiting', 'running', 'ready', 'error'];
  const maxLayers = 12;
  const layerStages = ['mask', 'fill', 'split', 'done'];
  const otherLayerId = 'other';
  // Maximin CIEDE2000 on an sRGB grid in increments of 17, excluding colors within ΔE 25
  // of the matte or representative skin and hair colors.
  const partColors = Object.freeze(['#6699ff', '#ffee00', '#334400', '#ff1166', '#44ddee', '#115599',
    '#559900', '#ffbbff', '#660088', '#007777', '#dd11ff', '#55ffaa']);
  const layerPresets = Object.freeze({
    portrait: Object.freeze(['后发', '身体', '衣服', '手臂', '脸', '眼白', '瞳孔', '眉毛', '嘴', '前发', '配饰', '翅膀/尾巴/角']),
    'subject-bg': Object.freeze(['背景', '主体']),
  });
  const fieldLabels = {
    subject: '主体', style: '画风', expression: '表情', composition: '构图', action: '肢体动作',
  };
  const downstreamOffset = 420;
  const rowOffset = 300;
  const nameCharacter = /^[\p{L}\p{M}\p{N}_]/u;
  const mentionPrefix = /[A-Za-z0-9_.+%\-@]$/;
  let nextId = 0;

  function uid(prefix) {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return `${prefix}-${globalThis.crypto.randomUUID()}`;
    }
    nextId += 1;
    return `${prefix}-${Date.now().toString(36)}-${nextId.toString(36)}`;
  }

  function string(value) {
    return typeof value === 'string' ? value : '';
  }

  function normalizeSvgSource(value) {
    const source = string(value);
    if (source.length > maxSvgSourceBytes || !source.trim()) return '';
    return new TextEncoder().encode(source).byteLength <= maxSvgSourceBytes ? source : '';
  }

  function identifier(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : string(value);
  }

  function positiveInteger(value) {
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value);
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }

  function nodeById(state, id) {
    return state.nodes.find((node) => node.id === id);
  }

  function cleanName(name) {
    return string(name).trim().replace(/^[\s@＠]+/u, '').replace(/\s+/gu, ' ');
  }

  function uniqueName(state, proposed, fallback, ownId) {
    const name = cleanName(proposed) || fallback;
    const used = new Set(state.nodes.filter((node) => node.id !== ownId).map((node) => node.name));
    let available = name;
    let suffix = 2;
    while (used.has(available)) {
      available = `${name} ${suffix}`;
      suffix += 1;
    }
    return available;
  }

  function fieldsFrom(fields) {
    return Object.fromEntries(Object.keys(fieldLabels).map((key) => [key, string(fields?.[key])]));
  }

  function hasImage(node) {
    return /^data:image\/[\w.+-]+(?:;[^,]*)?,\S/iu.test(string(node?.dataUrl));
  }

  function layerPreset(value) {
    return typeof value === 'string' && Object.hasOwn(layerPresets, value) ? value : 'custom';
  }

  function planLayers(options) {
    const { preset, count, instruction, ocr } = options ?? {};
    const defaults = layerPresets[layerPreset(preset)];
    const requested = typeof count === 'number' || (typeof count === 'string' && count.trim()) ? Number(count) : NaN;
    const total = Math.max(2, Math.min(maxLayers, Number.isFinite(requested)
      ? Math.trunc(requested) : (defaults?.length ?? 2)));
    const described = string(instruction).split(/[、,，\r\n]+/u).map(cleanName).filter(Boolean);
    const names = (defaults ?? described).filter((name) => ocr !== true || name !== '文字');
    const imageCount = ocr === true ? Math.min(total, maxLayers - 1) : total;
    const layers = Array.from({ length: imageCount }, (_, index) => ({ name: names[index] ?? `图层 ${index + 1}` }));
    if (ocr === true) layers.push({ name: '文字' });
    return layers;
  }

  function normalizeLayer(layer, id, fallbackName) {
    const dataUrl = layerPngUrl(layer.dataUrl);
    const status = statuses.includes(layer.status) && (layer.status !== 'ready' || dataUrl)
      ? layer.status : (dataUrl ? 'ready' : 'waiting');
    const result = { id, name: cleanName(layer.name) || fallbackName, dataUrl, visible: layer.visible !== false, status, error: string(layer.error) };
    if (layerPngUrl(layer.rawDataUrl)) result.rawDataUrl = layer.rawDataUrl;
    const metrics = ['deltaE', 'lightness', 'contrast', 'edgeWidthRatio'];
    if (isRecord(layer.metrics) && metrics.every((key) => layer.metrics[key] === null || Number.isFinite(layer.metrics[key]))) {
      result.metrics = Object.fromEntries(metrics.map((key) => [key, layer.metrics[key]]));
      // Wide-band ΔE and the trend-inclusive contrast are diagnostic only; older saves do not have them.
      for (const key of ['deltaEBand', 'deltaETrusted', 'contrastRaw']) {
        const value = layer.metrics[key];
        if (value === null || Number.isFinite(value)) result.metrics[key] = value;
      }
    }
    if (layer.attempts === 1 || layer.attempts === 2) result.attempts = layer.attempts;
    if (typeof layer.alignmentWarning === 'string') result.alignmentWarning = layer.alignmentWarning;
    return result;
  }

  function layerPngUrl(value) {
    return /^data:image\/png;base64,[A-Za-z0-9+/]/iu.test(string(value)) ? value : null;
  }

  function normalizeLayers(value, interrupt = false, limit = maxLayers) {
    const layers = [];
    const ids = new Set();
    for (const candidate of Array.isArray(value) ? value : []) {
      if (!isRecord(candidate)) continue;
      const savedId = identifier(candidate.id).trim();
      const id = savedId && !ids.has(savedId) ? savedId : uid('layer');
      const layer = normalizeLayer(candidate, id, `图层 ${layers.length + 1}`);
      if (interrupt && layer.status === 'running') {
        layer.status = layer.dataUrl ? 'ready' : 'waiting';
        layer.error = '';
      }
      layers.push(layer);
      ids.add(id);
      if (layers.length === limit) break;
    }
    return layers;
  }

  function normalizeParts(value) {
    const parts = [], ids = new Set([otherLayerId]), indices = new Set(), colors = new Set();
    for (const item of Array.isArray(value) ? value : []) {
      if (!isRecord(item) || parts.length === maxLayers) continue;
      const { index } = item;
      if (!Number.isInteger(index) || index < 1 || index > 255 || indices.has(index)) continue;
      const id = identifier(item.id);
      if (!id.trim() || ids.has(id)) continue;
      const color = /^#[0-9a-f]{6}$/iu.test(string(item.color)) ? item.color.toLowerCase() : '';
      const chosen = color && color !== '#000000' && color !== '#ffffff' && !colors.has(color)
        ? color : partColors.find((candidate) => !colors.has(candidate));
      parts.push({ id, index, color: chosen, name: cleanName(item.name) || `图层 ${parts.length + 1}` });
      ids.add(id);
      indices.add(index);
      colors.add(chosen);
    }
    return parts;
  }

  function maskedLayers(parts, layers, includeOther) {
    const existing = new Map(layers.map((layer) => [layer.id, layer]));
    const order = includeOther ? [{ id: otherLayerId, name: '其他' }, ...parts] : parts;
    return order.map(({ id, name }) => {
      const layer = existing.get(id);
      return layer ? Object.assign(layer, { name }) : normalizeLayer({ name }, id, name);
    });
  }

  function layerMaskFields(source, layers, interrupt) {
    if (!layerStages.includes(source.stage) && !Array.isArray(source.parts) && !layerPngUrl(source.labelMap)) return { layers };
    const parts = normalizeParts(Array.isArray(source.parts) ? source.parts : layers
      .filter(({ id }) => id !== otherLayerId).map((layer, index) => ({ ...layer, index: index + 1 })));
    const stage = layerStages.includes(source.stage) ? source.stage : 'mask';
    const labelMap = layerPngUrl(source.labelMap);
    const fillMasks = Object.fromEntries(parts.map(({ id }) => [id, layerPngUrl(source.fillMasks?.[id])]).filter(([, mask]) => mask));
    const noFill = parts.filter(({ id }) => Array.isArray(source.noFill) && source.noFill.includes(id)).map(({ id }) => id);
    return {
      stage: interrupt && stage === 'split' ? (labelMap ? 'fill' : 'mask') : stage,
      parts, labelMap, fillMasks, noFill,
      layers: maskedLayers(parts, layers, Boolean(labelMap) || layers.some(({ id }) => id === otherLayerId)),
    };
  }

  function bindPartDimensions(node) {
    if (!Array.isArray(node.parts) || Object.getOwnPropertyDescriptor(node, 'parts')?.set) return;
    let parts;
    const assign = (value) => {
      parts = value;
      if (Array.isArray(value) && Object.isExtensible(value)) {
        Object.defineProperties(value, {
          width: { value: node.width, configurable: true },
          height: { value: node.height, configurable: true },
        });
      }
    };
    assign(node.parts);
    Object.defineProperty(node, 'parts', { get: () => parts, set: assign, enumerable: true, configurable: true });
  }

  function mediaCardSize(node) {
    if (node.flow && !['reference','result'].includes(node.type)) return { width: 296, height: 284 };
    if (node.type === 'generate') return { width: 296, height: 192 };
    if (node.type === 'vision') return { width: 312, height: 300 };
    if (node.type === 'relight' || node.type === 'restyle') return { width: 280, height: 260 };
    if (['text', 'agent'].includes(node.type)) return { width: 284, height: 176 };
    const maxWidth = node.type === 'result' ? 258 : 232;
    const placeholderHeight = node.type === 'result' ? 168 : 152;
    const width = positiveInteger(node.width);
    const height = positiveInteger(node.height);
    if (!width || !height || (node.type !== 'layers' && !hasImage(node))) {
      return { width: maxWidth, height: placeholderHeight + 2, imageHeight: placeholderHeight };
    }
    const scale = Math.min((maxWidth - 2) / width, 460 / height);
    const imageHeight = Math.max(14, height * scale);
    return { width: Math.max(108, width * scale) + 2, height: imageHeight + 30, imageHeight };
  }

  function normalizeMedia(media) {
    if (media?.kind === 'document' && /^[A-Z0-9]+$/u.test(string(media.format))) {
      return { kind: 'document', format: media.format, name: string(media.name) };
    }
    if (media?.kind === 'video') {
      const duration = Number.isFinite(media.duration) ? Math.max(0, media.duration) : 0;
      const time = Number.isFinite(media.time) ? Math.max(0, Math.min(duration || Infinity, media.time)) : 0;
      const blob = typeof Blob === 'function' && media.blob instanceof Blob && media.blob.size > 0 ? media.blob : null;
      return { kind: 'video', name: string(media.name), mime: string(media.mime), duration, time, blob };
    }
    if (media?.kind === 'audio') {
      const duration = Number.isFinite(media.duration) ? Math.max(0, media.duration) : 0;
      const blob = typeof Blob === 'function' && media.blob instanceof Blob && media.blob.size > 0 ? media.blob : null;
      return { kind: 'audio', name: string(media.name), mime: string(media.mime), duration, blob };
    }
    return null;
  }

  function normalizeDocument(document) {
    if (!document || typeof document !== 'object' || Array.isArray(document)) return null;
    const name = string(document.name);
    const mime = string(document.mime);
    const text = string(document.text);
    const blob = typeof Blob === 'function' && document.blob instanceof Blob && document.blob.size > 0 ? document.blob : null;
    return name || mime || text || blob ? { name, mime, text, blob } : null;
  }

  // UPdream 的语音、音乐和文本结果没有画面，不能当参考图。
  const updreamKinds = Object.freeze({ image: '图片', video: '视频', audio: '语音', music: '音乐', text: '文本' });
  const pictureless = (node) => ['audio', 'music', 'text'].includes(node.updream?.type);

  function canReference(node) {
    return node.type === 'reference' || (node.type === 'result' && node.status === 'ready' && !pictureless(node));
  }

  function imageProcessing(value) {
    const amount = (number) => Number.isFinite(number) ? Math.max(-100, Math.min(100, Math.round(number))) : 0;
    return {
      colorCorrection: value?.colorCorrection !== false,
      saturation: amount(value?.saturation),
      brightness: amount(value?.brightness),
      contrast: amount(value?.contrast),
      denoise: value?.denoise !== false,
    };
  }

  function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function variantCount(value) {
    return Number.isInteger(value) && value >= 1 && value <= 4 ? value : 1;
  }

  function nodeAnnotations(type, source) {
    return {
      mark: ['ok', 'ng'].includes(source.mark) ? source.mark : null,
      color: type === 'text' && /^#[\da-f]{6}$/iu.test(string(source.color)) ? source.color : null,
      ...(type === 'generate' ? { variants: variantCount(source.variants) } : {}),
    };
  }

  // 按比例把 width × height 缩到长边 longEdge、总像素不超过 maxPixels 以内。
  function fitSize(relativeWidth, relativeHeight, longEdge, maxPixels) {
    const largest = Math.max(relativeWidth, relativeHeight);
    let width = longEdge * relativeWidth / largest;
    let height = longEdge * relativeHeight / largest;
    const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)));
    width = Math.floor(width * scale);
    height = Math.floor(height * scale);
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }

  // 8K/16K 生成时先让模型按自身上限出图（16 像素对齐，避免后端再缩放一次）。
  function modelSize(width, height) {
    const scale = Math.min(1, modelMaxSide / Math.max(width, height), Math.sqrt(modelMaxPixels / (width * height)));
    const w = Math.max(16, Math.floor(width * scale / 16) * 16);
    const h = Math.max(16, Math.min(Math.floor(modelMaxPixels / w / 16) * 16, Math.round(height * w / width / 16) * 16));
    return { width: w, height: h };
  }

  function normalizeUpscaleTarget(value) {
    if (!isRecord(value)) return null;
    const width = positiveInteger(value.width);
    const height = positiveInteger(value.height);
    if (!width || !height || width > maxUpscaleSide || height > maxUpscaleSide || width * height > maxUpscalePixels) return null;
    return { width, height, ...(upscaleResolutions.includes(value.resolution) ? { resolution: value.resolution } : {}) };
  }

  // 放大设置：目标尺寸 + （右键放大时）冻结的源图快照，失败后按同一份设置重试。
  function normalizeUpscale(value) {
    const target = normalizeUpscaleTarget(value);
    if (!target) return null;
    const source = string(value.source?.dataUrl);
    if (source && hasImage({ dataUrl: source })) target.source = { dataUrl: source };
    if (Number.isFinite(value.seconds) && value.seconds >= 0) target.seconds = Math.round(Math.min(value.seconds, 7200) * 10) / 10;
    if (['mps', 'cuda', 'cpu'].includes(value.device)) target.device = value.device;
    return target;
  }

  // 放在本机的放大原图（浏览器里只保存预览）。
  function normalizeOriginal(value) {
    if (!isRecord(value) || !/^[0-9a-f]{32}$/u.test(string(value.id))) return null;
    const width = positiveInteger(value.width);
    const height = positiveInteger(value.height);
    if (!width || !height || width > maxUpscaleSide || height > maxUpscaleSide) return null;
    const bytes = positiveInteger(value.bytes);
    return { id: value.id, width, height, ...(bytes ? { bytes } : {}), alpha: value.alpha === true };
  }

  // 以源图比例算放大目标；目标不比源图大、或倍数过大时返回 null。
  function upscaleTarget(source, resolution) {
    const width = positiveInteger(source?.width);
    const height = positiveInteger(source?.height);
    if (!width || !height || !upscaleResolutions.includes(resolution)) return null;
    const target = fitSize(width, height, longEdges[resolution], maxUpscalePixels);
    if (target.width < width || target.height < height || (target.width === width && target.height === height)) return null;
    if (Math.max(target.width / width, target.height / height) > maxUpscaleFactor) return null;
    return { ...target, resolution };
  }

  function checkOutputSize(width, height) {
    if (width > maxOutputSide || height > maxOutputSide) throw new Error(`自定义宽高单边不能超过 ${maxOutputSide} 像素`);
    if (width * height > maxOutputPixels) throw new Error('输出最多支持 3200 万像素，请调小宽度或高度');
  }

  // Relight card parameters (docs: work/design-relight.md §4.3). Every field is validated, clamped or
  // replaced by its default, so a damaged or hand-edited value can never reach the renderer or the prompt.
  const relightLightTypes = Object.freeze(['sun', 'moon', 'lamp']);
  const relightPresetKeys = Object.freeze(['top', 'left', 'right', 'back', 'under', 'rembrandt', 'butterfly', 'noon', 'dusk', 'moonlit']);
  const relightShadings = Object.freeze(['study', 'soft']);
  const relightBuilds = Object.freeze(['head', 'bust', 'full']);
  const relightComposes = Object.freeze(['transfer', 'raw']);
  const relightFacings = Object.freeze([-90, -45, 0, 45, 90]);
  const relightDefaultSoftness = Object.freeze({ sun: 0.1, moon: 0.3, lamp: 0.4 });
  const relightNoteLimit = 500;
  const relightPromptLimit = 12000;
  const relightLimits = Object.freeze({
    azimuth: Object.freeze([-180, 180]), elevation: Object.freeze([-85, 85]), distance: Object.freeze([0.8, 4]),
    intensity: Object.freeze([0, 2]), temperature: Object.freeze([1800, 12000]), softness: Object.freeze([0, 1]),
    time: Object.freeze([5, 19]), moonPhase: Object.freeze([0, 1]), ambient: Object.freeze([0, 1]), fill: Object.freeze([0, 1]),
    rim: Object.freeze([0, 1]), pitch: Object.freeze([-20, 20]), variants: Object.freeze([1, 4]),
  });

  // Finite numbers and numeric strings only; booleans, null, '' and NaN are not numbers here.
  function finiteNumber(value) {
    if (typeof value === 'string' && value.trim()) value = Number(value);
    return typeof value === 'number' && Number.isFinite(value) ? value + 0 : null; // + 0 turns -0 into 0
  }

  function clampedNumber(value, [min, max], fallback) {
    const number = finiteNumber(value);
    return number === null ? fallback : Math.min(max, Math.max(min, number));
  }

  // Azimuth is an angle: 190 means 170 degrees the other way round, not "the limit".
  function wrappedAzimuth(value, fallback) {
    const number = finiteNumber(value);
    if (number === null) return fallback;
    const wrapped = ((((number + 180) % 360) + 360) % 360) - 180;
    return wrapped === -180 && number > 0 ? 180 : wrapped;
  }

  function choice(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
  }

  function relightNote(value) {
    return Array.from(string(value).replaceAll('\0', '')).slice(0, relightNoteLimit).join('');
  }

  function normalizeRelight(value) {
    const source = isRecord(value) ? value : {};
    const light = isRecord(source.light) ? source.light : {};
    const proxy = isRecord(source.proxy) ? source.proxy : {};
    const output = isRecord(source.output) ? source.output : {};
    const type = choice(light.type, relightLightTypes, 'sun');
    const temperature = finiteNumber(light.temperature);
    const facing = finiteNumber(proxy.facing);
    return {
      v: 1,
      preset: choice(source.preset, relightPresetKeys, ''),
      light: {
        type,
        azimuth: wrappedAzimuth(light.azimuth, 35),
        elevation: clampedNumber(light.elevation, relightLimits.elevation, 35),
        distance: clampedNumber(light.distance, relightLimits.distance, 2),
        intensity: clampedNumber(light.intensity, relightLimits.intensity, 1),
        temperature: temperature === null ? null : clampedNumber(temperature, relightLimits.temperature, null),
        softness: clampedNumber(light.softness, relightLimits.softness, relightDefaultSoftness[type]),
        time: clampedNumber(light.time, relightLimits.time, 12.5),
        moonPhase: clampedNumber(light.moonPhase, relightLimits.moonPhase, 1),
      },
      ambient: clampedNumber(source.ambient, relightLimits.ambient, 0.25),
      fill: clampedNumber(source.fill, relightLimits.fill, 0.2),
      rim: clampedNumber(source.rim, relightLimits.rim, 0),
      shading: choice(source.shading, relightShadings, 'study'),
      proxy: {
        facing: facing !== null && relightFacings.includes(Math.round(facing)) ? Math.round(facing) + 0 : 0,
        pitch: clampedNumber(proxy.pitch, relightLimits.pitch, 0),
        build: choice(proxy.build, relightBuilds, 'bust'),
      },
      output: {
        keepAlpha: output.keepAlpha !== false,
        compose: choice(output.compose, relightComposes, 'transfer'),
        withReference: output.withReference !== false,
        note: relightNote(output.note),
      },
      variants: Math.round(clampedNumber(source.variants, relightLimits.variants, 1)),
    };
  }

  // Alignment check written next to a relight result: how far the model drifted from the source, and how it was composed.
  function normalizeRelightCheck(value) {
    const drift = isRecord(value) ? finiteNumber(value.drift) : null;
    if (drift === null) return null;
    return { drift: Math.max(0, drift), mode: string(value.mode).trim().slice(0, 32) };
  }

  const relightImage = (value) => isRecord(value) && hasImage(value) ? { ...value, dataUrl: value.dataUrl } : null;

  // Keeps only finite numbers of a free-form record (the crop box recorded while preparing the source image).
  function finiteRecord(value) {
    if (!isRecord(value)) return null;
    const entries = Object.entries(value).filter(([, item]) => typeof item === 'number' && Number.isFinite(item));
    return entries.length ? Object.fromEntries(entries) : null;
  }

  // A relight job is frozen at submit time: the flattened source, the optional lighting reference and the
  // prompt are exactly what is sent again on retry. Anything that cannot be resent safely drops the job.
  function normalizeRelightJob(job, normalized) {
    const source = relightImage(job.source);
    const lighting = job.lighting === undefined || job.lighting === null ? null : relightImage(job.lighting);
    const { output, prompt } = normalized;
    if (!source || (job.lighting != null && !lighting) || !isRecord(job.relight)) return null;
    if (!prompt.trim() || prompt.length > relightPromptLimit || prompt.includes('\0')) return null;
    if (output.format !== 'png' || !['transparent', 'opaque'].includes(output.background)) return null;
    const prep = isRecord(job.prep) ? job.prep : {};
    const scale = finiteNumber(prep.scale);
    delete normalized.textReferences;
    return Object.assign(normalized, {
      type: 'relight',
      variants: 1,
      references: [],
      nodeId: identifier(job.nodeId),
      sourceId: identifier(job.sourceId),
      source,
      lighting,
      prep: { ...prep, crop: finiteRecord(prep.crop), scale: scale !== null && scale > 0 ? scale : 1, alphaFrom: prep.alphaFrom === 'source' ? 'source' : null },
      relight: normalizeRelight(job.relight),
    });
  }

  // Saved drafts may carry a job written by older versions or damaged on disk.
  // A job that cannot be resent safely is dropped instead of breaking retry or hand-off.
  function normalizeJob(job) {
    if (!isRecord(job)) return null;
    const { output } = job;
    const relightJob = job.type === 'relight';
    if (!isRecord(output) || typeof job.prompt !== 'string' || (!relightJob && !Array.isArray(job.references))) return null;
    const width = positiveInteger(output.width);
    const height = positiveInteger(output.height);
    if (!width || !height || width > maxOutputSide || height > maxOutputSide || width * height > maxOutputPixels) return null;
    const upscale = normalizeUpscaleTarget(job.upscale);
    const references = relightJob ? [] : job.references.filter((ref) => isRecord(ref) && typeof ref.dataUrl === 'string');
    const textReferences = Array.isArray(job.textReferences)
      ? job.textReferences.filter((ref) => isRecord(ref) && typeof ref.text === 'string') : [];
    const normalized = { ...job, variants: variantCount(job.variants), fields: fieldsFrom(job.fields), output: { ...output, width, height }, references };
    if (upscale && !relightJob) normalized.upscale = upscale;
    else delete normalized.upscale;
    if (relightJob) return normalizeRelightJob(job, normalized);
    if (job.type === 'layers') {
      const layerId = identifier(job.layerId).trim();
      if (!layerId || output.format !== 'png' || output.background !== 'transparent'
          || references.length !== 1 || !hasImage(references[0])) return null;
      Object.assign(normalized, { variants: 1, layerId });
    }
    if (textReferences.length) normalized.textReferences = textReferences;
    else delete normalized.textReferences;
    return normalized;
  }

  // Undo/redo snapshots. Plain objects and arrays are copied; strings (including
  // large data URLs) and Blobs are shared by reference, so snapshots stay cheap.
  function cloneGraphValue(value) {
    if (Array.isArray(value)) return value.map(cloneGraphValue);
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneGraphValue(item)]));
  }

  function snapshotGraph(state) {
    const nodes = state.nodes.map((node) => Object.assign(cloneGraphValue(node), nodeAnnotations(node.type, node)));
    return { title: state.title, nodes, edges: cloneGraphValue(state.edges) };
  }

  // Fields written by background work (generation, repaint, recognition, Agent).
  const asyncFields = ['status', 'error', 'dataUrl', 'width', 'height', 'svgSource', 'transparency', 'media', 'repaint', 'artCoach', 'updream', 'upscale', 'original', 'text', 'rawDataUrl', 'relightCheck'];

  // Restores a snapshot into the live state while keeping the view. Nodes that
  // still exist keep their object identity (async work holds references to them).
  // Results of background work that was running in either version are taken from
  // the live node, so undoing an unrelated step never rolls a finished image back
  // to "running" and an in-flight job keeps reporting into the restored node.
  function restoreGraph(state, snapshot) {
    const live = new Map(state.nodes.map((node) => [node.id, node]));
    state.nodes = snapshot.nodes.map((saved) => {
      const copy = Object.assign(cloneGraphValue(saved), nodeAnnotations(saved.type, saved));
      const current = live.get(copy.id);
      if (!current || current.type !== copy.type) {
        if (copy.type === 'layers') bindPartDimensions(copy);
        return copy;
      }
      const keepAsync = copy.status === 'running' || current.status === 'running';
      const kept = keepAsync ? Object.fromEntries(asyncFields.filter((key) => Object.hasOwn(current, key)).map((key) => [key, current[key]])) : {};
      if (copy.type === 'layers') {
        const liveLayers = new Map(current.layers.map((layer) => [layer.id, layer]));
        copy.layers = copy.layers.map((layer) => {
          const active = liveLayers.get(layer.id);
          if (!active) return layer;
          if (keepAsync || layer.status === 'running' || active.status === 'running') {
            for (const key of ['dataUrl', 'status', 'error', 'rawDataUrl', 'metrics', 'attempts', 'alignmentWarning']) {
              if (Object.hasOwn(active, key)) layer[key] = active[key];
              else delete layer[key];
            }
          }
          for (const key of Object.keys(active)) if (!Object.hasOwn(layer, key)) delete active[key];
          return Object.assign(active, layer);
        });
      }
      for (const key of Object.keys(current)) if (!Object.hasOwn(copy, key)) delete current[key];
      Object.assign(current, copy, kept);
      if (copy.type === 'layers') bindPartDimensions(current);
      return current;
    });
    state.title = snapshot.title;
    state.edges = cloneGraphValue(snapshot.edges);
    return state;
  }

  function createHistory(limit = historyLimit) {
    const past = [];
    const future = [];
    let lastKey = null;
    return {
      // Call before a user edit. Consecutive records with the same key (for example
      // typing into one prompt field) collapse into a single undo step.
      record(state, key = null) {
        if (key !== null && key === lastKey) return false;
        return this.push(snapshotGraph(state), key);
      },
      // Adds a snapshot taken before an edit that has already been applied.
      push(snapshot, key = null) {
        past.push(snapshot);
        if (past.length > limit) past.splice(0, past.length - limit);
        future.length = 0;
        lastKey = key;
        return true;
      },
      // Drops the newest step without touching the state (the edit turned out to be a no-op).
      discard() {
        past.pop();
        lastKey = null;
      },
      seal() { lastKey = null; },
      undo(state) {
        if (!past.length) return false;
        future.push(snapshotGraph(state));
        restoreGraph(state, past.pop());
        lastKey = null;
        return true;
      },
      redo(state) {
        if (!future.length) return false;
        past.push(snapshotGraph(state));
        restoreGraph(state, future.pop());
        lastKey = null;
        return true;
      },
      clear() { past.length = 0; future.length = 0; lastKey = null; },
      get canUndo() { return past.length > 0; },
      get canRedo() { return future.length > 0; },
      get size() { return past.length; },
    };
  }

  function normalizeRepaint(settings) {
    if (!settings || typeof settings !== 'object') return null;
    const prompt = string(settings.prompt).trim();
    const source = string(settings.source?.dataUrl);
    const mask = string(settings.mask?.dataUrl);
    if (!prompt || !hasImage({dataUrl:source}) || !mask.startsWith('data:image/png;base64,')) return null;
    return {prompt,source:{dataUrl:source},mask:{dataUrl:mask}};
  }

  // 精修（anime-art-coach 本机算法，0 次调用）：冻结的参数和源图，失败后按同一份设置重试。
  const artCoachHighlights = Object.freeze(['artist', 'keep']);
  // 第 26 轮整图串色修复（mode: 'spills'）：冻结源图和可选保护蒙版；完成后记改动蒙版、四项统计和耗时。
  const spillSummaryKeys = Object.freeze(['applied', 'changed', 'conflicts', 'deferred']);
  const pngDataUrl = (value) => /^data:image\/png;base64,[A-Za-z0-9+/]/u.test(string(value));
  function spillSummary(value) {
    if (!isRecord(value) || !spillSummaryKeys.every((key) => Number.isSafeInteger(value[key]) && value[key] >= 0)) return null;
    return Object.fromEntries(spillSummaryKeys.map((key) => [key, value[key]]));
  }

  function normalizeSpillRepair(settings, source) {
    const result = { mode: 'spills', source: { dataUrl: source } };
    if (pngDataUrl(settings.editLock?.dataUrl)) result.editLock = { dataUrl: settings.editLock.dataUrl };
    if (pngDataUrl(settings.changed?.dataUrl)) result.changed = { dataUrl: settings.changed.dataUrl };
    const summary = spillSummary(settings.summary);
    if (summary) result.summary = summary;
    if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/u.test(string(settings.version))) result.version = settings.version;
    if (Number.isFinite(settings.seconds) && settings.seconds >= 0) result.seconds = Math.round(Math.min(settings.seconds, 3600) * 10) / 10;
    return result;
  }

  function normalizeArtCoach(settings) {
    if (!isRecord(settings)) return null;
    const source = string(settings.source?.dataUrl);
    if (!hasImage({ dataUrl: source })) return null;
    if (settings.mode === 'spills') return normalizeSpillRepair(settings, source);
    const strength = Number.isFinite(settings.strength) ? Math.round(Math.min(1, Math.max(0.3, settings.strength)) * 100) / 100 : 0.65;
    const result = {
      strength,
      highlight: artCoachHighlights.includes(settings.highlight) ? settings.highlight : 'artist',
      protectEyes: settings.protectEyes !== false,
      source: { dataUrl: source },
    };
    if (/^[0-9a-f]{7,40}$/u.test(string(settings.version))) result.version = settings.version;
    if (Number.isFinite(settings.seconds) && settings.seconds >= 0) result.seconds = Math.round(Math.min(settings.seconds, 3600) * 10) / 10;
    return result;
  }

  // UPdream 任务结果节点：只记已提交任务的标识和摘要。重试只会重新查询任务，永远不会再提交一次。
  const updreamIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
  const updreamProjectPattern = /^[0-9]{1,24}$/u;
  const updreamModelPattern = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/u;
  function normalizeUpdreamSettings(value) {
    if (!isRecord(value) || value.version !== 1) return null;
    const params = {};
    for (const key of ['ratio', 'resolution', 'quality', 'mode', 'duration', 'audio', 'generateType', 'outputFormat']) {
      const option = value.params?.[key];
      if (typeof option === 'string' && option.length <= 128 || typeof option === 'boolean' || Number.isSafeInteger(option)) {
        params[key] = option;
      }
    }
    return {
      version: 1,
      type: value.type === 'video' ? 'video' : 'image',
      model: updreamModelPattern.test(string(value.model)) ? value.model : '',
      label: string(value.label).slice(0, 100),
      projectId: updreamProjectPattern.test(string(value.projectId)) ? value.projectId : '',
      teamId: updreamProjectPattern.test(string(value.teamId)) ? value.teamId : '',
      refs: string(value.refs).slice(0, 70000),
      params,
    };
  }
  const updreamDone = Object.freeze(['completed', 'complete', 'succeeded', 'success', 'successful', 'done', 'finished']);
  const updreamFailed = Object.freeze(['failed', 'failure', 'error', 'errored', 'cancelled', 'canceled', 'timeout', 'timed_out', 'expired', 'rejected', 'aborted']);
  function updreamPhase(status) {
    const value = string(status).toLowerCase();
    return updreamDone.includes(value) ? 'done' : updreamFailed.includes(value) ? 'failed' : 'pending';
  }

  function publicHttpsUrl(value) {
    if (typeof value !== 'string' || value.length > 4096 || /[\s\\]/u.test(value)) return false;
    try {
      const url = new URL(value);
      const host = url.hostname.toLowerCase().replace(/\.$/u, '');
      if (url.protocol !== 'https:' || !host || url.username || url.password || (url.port && url.port !== '443')) return false;
      if (host.startsWith('[')) return !/^\[(?:::1?|f[cd]|fe[89ab])/u.test(host);
      const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host);
      if (ipv4) {
        const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
        return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
          (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)));
      }
      return host.includes('.') && !/\.(?:localhost|local|internal)$/u.test(host) && host !== 'localhost';
    } catch {
      return false;
    }
  }

  // 精细透明：step 是 white（白底图）、submitting（黑底图已发出、还没收到任务 ID）、black（黑底图）。limit 是用户确认过的黑底图积分。
  function normalizeFine(value) {
    if (!isRecord(value) || !['white', 'submitting', 'black'].includes(value.step) || !Number.isFinite(value.limit) || value.limit < 0) return null;
    const fine = { step: value.step, limit: value.limit };
    if (updreamIdPattern.test(string(value.whiteTaskId))) fine.whiteTaskId = value.whiteTaskId;
    if (publicHttpsUrl(value.whiteUrl)) fine.whiteUrl = value.whiteUrl;
    if (fine.step !== 'white' && !fine.whiteTaskId) return null;
    const problem = string(value.problem).slice(0, 200);
    if (problem) fine.problem = problem;
    return fine;
  }

  function normalizeUpdream(value) {
    if (!isRecord(value)) return null;
    const taskId = string(value.taskId);
    const projectId = string(value.projectId);
    if (!updreamIdPattern.test(taskId) || !updreamProjectPattern.test(projectId)) return null;
    const params = isRecord(value.params) ? Object.fromEntries(Object.entries(value.params).slice(0, 16)
      .filter(([key, item]) => /^[a-z][a-z_]{0,31}$/u.test(key) && ((typeof item === 'string' && item.length <= 128) || typeof item === 'boolean' || Number.isFinite(item)))) : {};
    const listed = (list, limit = 16) => Array.isArray(list) ? list.filter(publicHttpsUrl).slice(0, limit) : [];
    const result = {
      taskId,
      projectId,
      teamId: updreamProjectPattern.test(string(value.teamId)) ? value.teamId : '',
      type: Object.hasOwn(updreamKinds, string(value.type)) ? value.type : 'image',
      model: updreamModelPattern.test(string(value.model)) ? value.model : '',
      prompt: Array.from(string(value.prompt)).slice(0, 12000).join(''),
      params,
      references: listed(value.references, 50),
      estimatedCredits: Number.isFinite(value.estimatedCredits) && value.estimatedCredits >= 0 ? value.estimatedCredits : null,
      idempotencyKey: updreamIdPattern.test(string(value.idempotencyKey)) ? value.idempotencyKey : '',
      taskStatus: /^[A-Za-z][A-Za-z_-]{0,31}$/u.test(string(value.taskStatus)) ? value.taskStatus.toLowerCase() : '',
      resultUrls: listed(value.resultUrls),
      submittedAt: Number.isFinite(value.submittedAt) && value.submittedAt > 0 ? value.submittedAt : 0,
      checkedAt: Number.isFinite(value.checkedAt) && value.checkedAt > 0 ? value.checkedAt : 0,
    };
    // 只有带参考音频或文本结果的任务才多这两个字段，旧草稿保持原样。
    const audios = listed(value.audios);
    if (audios.length) result.audios = audios;
    const resultText = string(value.resultText).slice(0, 200000);
    if (resultText) result.resultText = resultText;
    const fine = normalizeFine(value.fine);
    if (fine) result.fine = fine;
    return result;
  }

  // 画风迁移卡片参数（design-style-transfer.md §6）。关键点为归一化坐标；坏数据一律规范化。
  const restyleMetricKeys = Object.freeze(['heads', 'legRatio', 'shoulder', 'faceWidth', 'eyeWidth', 'eyeHeight', 'eyeGap', 'eyePos', 'mouthPos']);
  const restylePresetKeys = Object.freeze(['q3', 'moe5', 'std65', 'real75']);

  function restylePoints(value) {
    if (!isRecord(value)) return null;
    const entries = Object.entries(value).slice(0, 40).filter(([key, p]) => /^[A-Za-z]{1,20}$/.test(key)
      && Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (!entries.length) return null;
    return Object.fromEntries(entries.map(([key, p]) => [key, [Math.min(1, Math.max(0, p[0])), Math.min(1, Math.max(0, p[1]))]]));
  }

  // 用户手动调过的点名，重新识别时保留。
  function restyleManual(value) {
    return Array.isArray(value) ? [...new Set(value.filter((name) => typeof name === 'string' && /^[A-Za-z]{1,20}$/.test(name)))].slice(0, 40) : [];
  }

  // 自动识别给出的每点置信度（0–1），编辑器据此把没把握的点标黄。
  function restyleConfidence(value) {
    if (!isRecord(value)) return {};
    return Object.fromEntries(Object.entries(value).slice(0, 40)
      .filter(([key, c]) => /^[A-Za-z]{1,20}$/.test(key) && Number.isFinite(c))
      .map(([key, c]) => [key, Math.round(Math.min(1, Math.max(0, c)) * 100) / 100]));
  }

  // 画风迁移的输出格式：PNG 走本地比例变形；SVG 由本机 Codex 直接画矢量，不做本地变形。
  // SVG 画风迁移暂不开放（本机 Codex 手写 SVG 超过 300 秒上限），旧卡片里的 SVG 选项回落到 PNG。
  const restyleFormats = ['png', 'png-transparent'];
  // 同一位画师的风格图最多 4 张。
  const restyleStyleLimit = 4;

  // 非当前风格图的关键点等按节点 id 存放；当前那张仍在 points.style 等字段里。
  function restyleBank(value) {
    if (!isRecord(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([id, entry]) => /^[\w-]{1,80}$/.test(id) && isRecord(entry))
      .slice(0, restyleStyleLimit * 2).map(([id, entry]) => [id, {
        points: restylePoints(entry.points), bodyUnmeasured: entry.bodyUnmeasured === true, turned: entry.turned === true,
        manual: restyleManual(entry.manual), confidence: restyleConfidence(entry.confidence),
      }]));
  }

  function normalizeRestyle(value) {
    const source = isRecord(value) ? value : {};
    const part = (key) => isRecord(source[key]) ? source[key] : {};
    const overrides = Object.fromEntries(restyleMetricKeys
      .filter((key) => Number.isFinite(part('overrides')[key]) && part('overrides')[key] > 0 && part('overrides')[key] <= 12)
      .map((key) => [key, part('overrides')[key]]));
    return {
      points: { target: restylePoints(part('points').target), style: restylePoints(part('points').style) },
      bodyUnmeasured: { target: part('bodyUnmeasured').target === true, style: part('bodyUnmeasured').style === true },
      turned: { target: part('turned').target === true, style: part('turned').style === true },
      manual: { target: restyleManual(part('manual').target), style: restyleManual(part('manual').style) },
      confidence: { target: restyleConfidence(part('confidence').target), style: restyleConfidence(part('confidence').style) },
      strength: Number.isFinite(source.strength) ? Math.min(1, Math.max(0, source.strength)) : 0.8,
      preset: restylePresetKeys.includes(source.preset) ? source.preset : '',
      overrides,
      notes: Array.from(string(source.notes).replaceAll('\0', '')).slice(0, 2000).join(''),
      detail: ['strict', 'balanced', 'loose'].includes(source.detail) ? source.detail : 'balanced',
      wholeStyle: source.wholeStyle === true,
      force: ['light', 'medium', 'strong'].includes(source.force) ? source.force : 'medium',
      format: restyleFormats.includes(source.format) ? source.format : 'png',
      styleBank: restyleBank(source.styleBank),
      activeStyle: typeof source.activeStyle === 'string' && /^[\w-]{1,80}$/.test(source.activeStyle) ? source.activeStyle : '',
      ratioFrom: source.ratioFrom === 'average' ? 'average' : 'active',
    };
  }

  function addNode(state, type, overrides = {}, interruptLayers = false) {
    if (!Object.hasOwn(nodeNames, type)) throw new Error('未知的节点类型');

    const id = identifier(overrides.id);
    const dataUrl = string(overrides.dataUrl);
    const node = {
      id: id && !nodeById(state, id) ? id : uid('node'),
      type,
      name: uniqueName(state, overrides.name, nodeNames[type]),
      x: Number.isFinite(overrides.x) ? overrides.x : 0,
      y: Number.isFinite(overrides.y) ? overrides.y : 0,
      pin: string(overrides.pin) || nodePins[type],
      dataUrl,
      width: positiveInteger(overrides.width),
      height: positiveInteger(overrides.height),
      media: type === 'reference' || type === 'result' ? normalizeMedia(overrides.media) : null,
      fields: fieldsFrom(overrides.fields),
      ratio: ratios.includes(overrides.ratio) ? overrides.ratio : '16:9',
      resolution: resolutions.includes(overrides.resolution) ? overrides.resolution : '1K',
      customWidth: overrides.customWidth ?? 1024,
      customHeight: overrides.customHeight ?? 1024,
      status: statuses.includes(overrides.status) ? overrides.status : (hasImage({ dataUrl }) || type === 'relight' || type === 'restyle' ? 'ready' : 'waiting'),
      error: string(overrides.error),
      job: type === 'relight' ? null : normalizeJob(overrides.job),
      example: overrides.example === true,
      ...nodeAnnotations(type, overrides),
    };
    if (type === 'generate') {
      node.outputFormat = outputFormats.includes(overrides.outputFormat) ? overrides.outputFormat : '';
      node.processing = imageProcessing(overrides.processing);
      const settings = normalizeUpdreamSettings(overrides.updreamSettings);
      if (settings && !overrides.flow) node.updreamSettings = settings;
    }
    if (type === 'result') {
      node.svgSource = normalizeSvgSource(overrides.svgSource);
      node.repaint = normalizeRepaint(overrides.repaint);
      const artCoach = normalizeArtCoach(overrides.artCoach);
      if (artCoach) node.artCoach = artCoach;
      const updream = normalizeUpdream(overrides.updream);
      if (updream) node.updream = updream;
      const upscale = normalizeUpscale(overrides.upscale);
      if (upscale) node.upscale = upscale;
      const original = normalizeOriginal(overrides.original);
      if (original) node.original = original;
      node.transparency = ['native','matte'].includes(overrides.transparency) ? overrides.transparency : '';
      // Relight results keep the model's raw image and the drift check; other results never carry these keys.
      if (hasImage({ dataUrl: overrides.rawDataUrl })) node.rawDataUrl = overrides.rawDataUrl;
      const relightCheck = normalizeRelightCheck(overrides.relightCheck);
      if (relightCheck) node.relightCheck = relightCheck;
    }
    if (['text', 'vision', 'agent'].includes(type)) node.text = string(overrides.text);
    if (type === 'text') node.document = normalizeDocument(overrides.document);
    if (type === 'agent') {
      node.instruction = string(overrides.instruction);
      node.agentModel = string(overrides.agentModel);
      node.agentEffort = string(overrides.agentEffort);
      // 读整张画布 / 输出到文本：默认开，只有明确关掉才记 false。
      node.agentCanvas = overrides.agentCanvas !== false;
      node.agentOutput = overrides.agentOutput !== false;
    }
    if (type === 'layers') {
      node.sourceId = identifier(overrides.sourceId);
      node.preset = layerPreset(overrides.preset);
      node.instruction = string(overrides.instruction);
      node.ocr = overrides.ocr === true;
      const limit = Array.isArray(overrides.parts) ? maxLayers + 1 : maxLayers;
      Object.assign(node, layerMaskFields(overrides, normalizeLayers(overrides.layers, interruptLayers, limit), interruptLayers));
      bindPartDimensions(node);
    }
    if (type === 'relight') {
      // The card shows a live render, never an image of its own; its source is whatever feeds it.
      Object.assign(node, { dataUrl: '', width: 0, height: 0, sourceId: identifier(overrides.sourceId), relight: normalizeRelight(overrides.relight) });
    }
    if (type === 'restyle') Object.assign(node, { dataUrl: '', width: 0, height: 0, job: null, restyle: normalizeRestyle(overrides.restyle) });
    if (isRecord(overrides.flow) && identifier(overrides.flow.id)) node.flow = cloneGraphValue(overrides.flow);
    state.nodes.push(node);
    return node;
  }

  function assertAcyclic(state, source, target) {
    const reachable = [target];
    const visited = new Set();
    while (reachable.length > 0) {
      const current = reachable.pop();
      if (current === source) throw new Error('这条连线会形成循环');
      if (visited.has(current)) continue;
      visited.add(current);
      for (const edge of state.edges) {
        if (edge.source === current) reachable.push(edge.target);
      }
    }
  }

  function rolesFrom(source, restoring = false) {
    if (source.type === 'layers' && source.flow) return { 'restyle-proportions': flowLayerRole };
    if (source.type === 'restyle-proportions') return source.flow?.step === 'reshape' ? { result: flowLocalRole } : { 'restyle-flat': flowProportionRole };
    if (source.type === 'restyle-flat') return { generate: roles[2] };
    if (source.type === 'relight' || source.type === 'restyle') return relightOutgoing;
    if (source.type === 'result') return canReference(source) || restoring ? outgoingRoles.reference : undefined;
    return outgoingRoles[source.type];
  }

  function checkConnection(state, sourceId, targetId, role, restoring = false) {
    const source = nodeById(state, sourceId);
    const target = nodeById(state, targetId);
    if (!source || !target) throw new Error('连线端点不存在');
    if (source === target) throw new Error('节点不能连接到自身');

    const existing = state.edges.find((edge) => edge.source === sourceId && edge.target === targetId);
    if (existing) return { existing };

    let purpose = rolesFrom(source, restoring)?.[target.type];
    if ((role === repaintRole || role === artCoachRole || role === upscaleRole) && target.type === 'result' && (canReference(source) || (restoring && source.type === 'result'))) {
      purpose = role;
    }
    if (target.type === 'layers' && (canReference(source) || (restoring && source.type === 'result'))) {
      purpose = layerRole;
    }
    if (target.type === 'relight' && (canReference(source) || (restoring && source.type === 'result'))) {
      purpose = relightSourceRole;
    }
    if (target.type === 'restyle' && (canReference(source) || (restoring && source.type === 'result'))) {
      // 两个输入口：优先用指定的那个，否则目标图在前、风格图在后。
      const used = state.edges.filter((edge) => edge.target === targetId).map((edge) => edge.role);
      const wanted = role === restyleTargetRole || role === restyleStyleRole ? role : used.includes(restyleTargetRole) ? restyleStyleRole : restyleTargetRole;
      if (wanted === restyleTargetRole && used.includes(wanted)) throw new Error('画风迁移只接受一张目标图，风格图最多 ' + restyleStyleLimit + ' 张');
      if (wanted === restyleStyleRole && used.filter((item) => item === wanted).length >= restyleStyleLimit) throw new Error('画风迁移的风格图最多 ' + restyleStyleLimit + ' 张（同一位画师）');
      assertAcyclic(state, sourceId, targetId);
      return { purpose: wanted };
    }
    if (target.type === 'restyle-proportions' && target.flow?.step === 'reshape' && source.type === 'result'
        && source.flow?.id === target.flow.id && (restoring || canReference(source))) purpose = flowLocalRole;
    if (role === flowLocalRole && source.type === 'result' && target.type === 'result'
        && source.flow?.id && source.flow.id === target.flow?.id && (restoring || canReference(source))) purpose = flowLocalRole;
    if (target.type === 'restyle-proportions' || target.type === 'restyle-flat' || purpose === flowLocalRole) {
      if (!purpose || (role && role !== purpose)) throw new Error('请连接此步骤的专用输入');
      if (state.edges.some((edge) => edge.target === targetId)) throw new Error('此步骤只接受一个输入');
      if (source.flow?.id !== target.flow?.id) throw new Error('准备节点须属于同一流程');
      assertAcyclic(state, sourceId, targetId);
      return { purpose };
    }
    if (target.type === 'generate' && target.flow?.step === 'generate') {
      const wanted = source.type === 'restyle-flat' && source.flow?.id === target.flow.id ? roles[2]
        : source.type === 'reference' && (!role || role === roles[1]) ? roles[1] : null;
      if (!wanted || (role && role !== wanted)) throw new Error('生图流程只接受平涂和画风参考');
      const count = state.edges.filter((edge) => edge.target === targetId && edge.role === wanted).length;
      if (count >= (wanted === roles[1] ? 2 : 1)) throw new Error('此类参考的数量已达上限');
      assertAcyclic(state, sourceId, targetId);
      return { purpose: wanted };
    }
    if (source.type === 'restyle-flat') throw new Error('平涂只连接本流程的生图节点');
    if (purpose === roles[0]) {
      purpose = role ?? purpose;
      if (!roles.includes(purpose)) throw new Error('请选择可用的参考用途');
    } else if (purpose === resultRole || purpose === repaintRole || purpose === artCoachRole || purpose === upscaleRole) {
      if (state.edges.some((edge) => edge.target === targetId)) throw new Error('结果只能连接一个来源');
    } else if (purpose === layerRole) {
      if (state.edges.some((edge) => edge.target === targetId)) throw new Error('图层组只能连接一个来源');
    } else if (purpose === relightSourceRole) {
      if (state.edges.some((edge) => edge.target === targetId)) throw new Error('打光只能连接一个图片来源');
    } else if (!purpose) {
      if (target.type === 'relight') throw new Error('打光只接受一张参考图或已完成的结果作为图片来源');
      if (source.type === 'relight') throw new Error('打光只能输出到结果节点');
      if (target.type === 'restyle') throw new Error('画风迁移只接受参考图或已完成的结果');
      if (source.type === 'restyle') throw new Error('画风迁移只能输出到结果节点');
      throw new Error('参考图或已完成结果可以连到生图、文本、图像识别、Agent、图层组或打光，图像识别可以连到文本节点或 Agent，文本可以连到生图或 Agent，Agent 可以连到文本、生图或 Agent，生图节点可以连到结果节点');
    }

    assertAcyclic(state, sourceId, targetId);
    return { purpose };
  }

  function canConnect(state, sourceId, targetId) {
    try {
      checkConnection(state, sourceId, targetId);
      return true;
    } catch {
      return false;
    }
  }

  function connectNodes(state, sourceId, targetId, role, savedId, restoring = false) {
    const { existing, purpose } = checkConnection(state, sourceId, targetId, role, restoring);
    if (existing) return existing;
    const id = savedId && !state.edges.some((edge) => edge.id === savedId) ? savedId : uid('edge');
    const edge = { id, source: sourceId, target: targetId, role: purpose };
    state.edges.push(edge);
    if (purpose === layerRole || purpose === relightSourceRole) nodeById(state, targetId).sourceId = sourceId;
    return edge;
  }

  function connect(state, sourceId, targetId, role) {
    return connectNodes(state, sourceId, targetId, role);
  }

  function removeNode(state, id) {
    const index = state.nodes.findIndex((node) => node.id === id);
    if (index < 0) return null;
    const [removed] = state.nodes.splice(index, 1);
    state.edges = state.edges.filter((edge) => edge.source !== id && edge.target !== id);
    for (const node of state.nodes) if (node.type === 'relight' && node.sourceId === id) node.sourceId = '';
    return removed;
  }

  function removeEdge(state, id) {
    const index = state.edges.findIndex((edge) => edge.id === id);
    if (index < 0) return null;
    const [removed] = state.edges.splice(index, 1);
    if (removed.role === relightSourceRole) {
      const target = nodeById(state, removed.target);
      if (target?.type === 'relight') target.sourceId = '';
    }
    return removed;
  }

  function setRole(state, id, role) {
    const edge = state.edges.find((candidate) => candidate.id === id);
    if (!edge) throw new Error('这条连线不存在');
    if (edge.role === role) return edge;
    if (!roles.includes(edge.role)) throw new Error(`${edge.role}连线没有参考用途`);
    if (!roles.includes(role)) throw new Error('请选择可用的参考用途');
    if (nodeById(state, edge.target)?.flow) throw new Error('流程连线的用途固定');
    edge.role = role;
    return edge;
  }

  function setReferenceRole(state, edgeId, role) {
    if (!roles.includes(role)) throw new Error('请选择可用的参考用途');
    const edge = state.edges.find((candidate) => candidate.id === edgeId);
    if (edge?.role === role) return false;
    setRole(state, edgeId, role);
    return true;
  }

  function linkedSources(state, targetId, type) {
    if (nodeById(state, targetId)?.type !== type) return [];
    return state.edges.filter((edge) => edge.target === targetId)
      .map((edge) => ({ edge, node: nodeById(state, edge.source) }))
      .filter(({ node }) => node);
  }

  function imageBinding({ edge, node }) {
    return { id: node.id, name: node.name, role: edge.role, dataUrl: node.dataUrl, width: node.width, height: node.height };
  }

  function referencesOf(state, generateId) {
    return linkedSources(state, generateId, 'generate')
      .filter(({ edge }) => roles.includes(edge.role))
      .map(({ edge, node }) => ({ edgeId: edge.id, node, role: edge.role }));
  }

  function refBindings(state, generateId) {
    return linkedSources(state, generateId, 'generate')
      .filter(({ edge, node }) => roles.includes(edge.role) && canReference(node))
      .map(imageBinding);
  }

  function ocrSources(state, textId) {
    return linkedSources(state, textId, 'text')
      .filter(({ edge, node }) => edge.role === ocrRole && canReference(node) && hasImage(node))
      .map(({ node }) => ({ id: node.id, name: node.name, dataUrl: node.dataUrl, width: node.width, height: node.height }));
  }

  function visionSources(state, visionId) {
    return linkedSources(state, visionId, 'vision')
      .filter(({ edge, node }) => edge.role === visionImageRole && canReference(node) && node.status === 'ready' && hasImage(node))
      .map(({ node }) => ({ id: node.id, name: node.name, dataUrl: node.dataUrl, width: node.width, height: node.height }));
  }

  function outputTextBindings(state, textId, outputRoles) {
    return linkedSources(state, textId, 'text')
      .filter(({ edge }) => outputRoles.includes(edge.role))
      .map(({ node }) => ({ id: node.id, name: node.name, text: string(node.text).trim() }))
      .filter(({ text }) => text);
  }

  function visionTextBindings(state, textId) {
    return outputTextBindings(state, textId, [visionTextRole]);
  }

  function agentTextBindings(state, textId) {
    return outputTextBindings(state, textId, [agentTextRole]);
  }

  function textContent(state, textId) {
    const node = nodeById(state, textId);
    if (node?.type !== 'text') return '';
    const written = string(node.text).trim() || string(node.document?.text).trim();
    const descriptions = outputTextBindings(state, textId, [visionTextRole, agentTextRole]).map(({ text }) => text);
    return [...new Set([written, ...descriptions].filter(Boolean))].join('\n\n');
  }

  function contextText(state, node) {
    return node.type === 'text' ? textContent(state, node.id) : string(node.text).trim();
  }

  function textBindings(state, generateId) {
    return linkedSources(state, generateId, 'generate')
      .filter(({ edge }) => edge.role === documentRole)
      .map(({ node }) => ({
        id: node.id,
        name: node.name,
        text: contextText(state, node),
        documentName: string(node.document?.name),
      }))
      .filter(({ text }) => text);
  }

  function agentInputs(state, agentId) {
    const inputs = linkedSources(state, agentId, 'agent');
    const references = inputs
      .filter(({ edge, node }) => edge.role === agentImageRole && canReference(node) && hasImage(node))
      .map(imageBinding);
    const texts = inputs
      .filter(({ edge }) => edge.role === agentContextRole)
      .map(({ node }) => ({ id: node.id, name: node.name, text: contextText(state, node) }))
      .filter(({ text }) => text);
    return { references, texts };
  }

  function mentionRanges(text, bindings) {
    if (typeof text !== 'string' || !text.includes('@')) return [];
    const names = new Map();
    for (const binding of bindings ?? []) {
      if (!string(binding?.name)) continue;
      if (names.has(binding.name) && names.get(binding.name)?.id !== binding.id) {
        names.set(binding.name, null);
      } else {
        names.set(binding.name, binding);
      }
    }

    const candidates = [...names.keys()].sort((left, right) => right.length - left.length);
    const matches = [];
    for (let start = text.indexOf('@'); start !== -1; start = text.indexOf('@', start + 1)) {
      if (mentionPrefix.test(text[start - 1] ?? '')) continue;
      for (const name of candidates) {
        if (!text.startsWith(name, start + 1)) continue;
        const end = start + 1 + name.length;
        const trailing = text.slice(end);
        if (nameCharacter.test(trailing) || (/^[.-]/.test(trailing) && nameCharacter.test(trailing.slice(1)))) continue;
        const binding = names.get(name);
        if (binding) matches.push({ start, end, id: binding.id, name });
        start = end - 1;
        break;
      }
    }
    return matches;
  }

  function replaceMentions(value, bindings, replacements) {
    const matches = mentionRanges(value, bindings);
    let start = 0;
    let updated = '';
    for (const match of matches) {
      const name = replacements.get(match.id);
      if (!name || name === match.name) continue;
      updated += value.slice(start, match.start) + `@${name}`;
      start = match.end;
    }
    return updated + value.slice(start);
  }

  function updatePromptMentions(node, bindings, replacements) {
    for (const key of Object.keys(fieldLabels)) {
      node.fields[key] = replaceMentions(node.fields[key], bindings, replacements);
    }
  }

  function renameNode(state, id, proposed) {
    const node = nodeById(state, id);
    if (!node) return null;
    const name = uniqueName(state, proposed, node.name, id);
    if (name === node.name) return node;

    const replacements = new Map([[id, name]]);
    for (const edge of state.edges) {
      if (edge.source !== id || (!roles.includes(edge.role) && edge.role !== documentRole)) continue;
      const target = nodeById(state, edge.target);
      if (!target || target.type !== 'generate') continue;
      const bindings = linkedSources(state, target.id, 'generate').map(({ node: source }) => source);
      updatePromptMentions(target, bindings, replacements);
    }
    node.name = name;
    return node;
  }

  function duplicateNode(state, id) {
    const original = nodeById(state, id);
    if (!original) return null;
    return addNode(state, original.type, {
      ...original,
      id: null,
      name: `${original.name} 副本`,
      x: original.x + 36,
      y: original.y + 36,
      status: original.status === 'ready' ? 'ready' : 'waiting',
      error: '',
      job: null,
      repaint: null,
      // A copy starts unconnected; the caller decides whether to wire it to the same image.
      ...(original.type === 'relight' ? { sourceId: '' } : {}),
      ...(original.flow ? { flow: { id: uid('flow'), step: original.flow.step } } : {}),
    }, true);
  }

  function copyNodes(state, ids) {
    const selected = new Set(Array.isArray(ids) || ids instanceof Set ? ids : []);
    const nodes = state.nodes.filter((node) => selected.has(node.id));
    const edges = state.edges.filter((edge) => selected.has(edge.source) && selected.has(edge.target));
    // File attachments are stored separately in drafts. Clipboard JSON keeps embedded images and text.
    return JSON.parse(JSON.stringify({ nodes, edges }, (_key, value) =>
      typeof Blob === 'function' && value instanceof Blob ? null : value));
  }

  function pasteNodes(state, clip, point) {
    const invalidClip = () => new Error('剪贴内容中的节点或连线无效。');
    if (!isRecord(clip) || !Array.isArray(clip.nodes) || !Array.isArray(clip.edges)) throw invalidClip();
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw new Error('粘贴位置无效。');
    if (!clip.nodes.length && !clip.edges.length) return [];

    let left = Infinity;
    let top = Infinity;
    const ids = new Map();
    for (const node of clip.nodes) {
      if (!isRecord(node) || !Object.hasOwn(nodeNames, node.type) || typeof node.id !== 'string' || !node.id.trim()
          || ids.has(node.id) || !Number.isFinite(node.x) || !Number.isFinite(node.y)) throw invalidClip();
      ids.set(node.id, null);
      left = Math.min(left, node.x);
      top = Math.min(top, node.y);
    }

    const staged = { nodes: state.nodes.slice(), edges: [] };
    const names = new Map();
    const replacements = new Map();
    const newIds = [];
    const flowIds = new Map();
    for (const original of clip.nodes) {
      const x = point.x + (original.x - left);
      const y = point.y + (original.y - top);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw invalidClip();
      const node = addNode(staged, original.type, {
        ...cloneGraphValue(original), id: null, x, y,
        status: original.status === 'running' ? undefined : original.status,
      }, true);
      if (node.flow) {
        if (!flowIds.has(node.flow.id)) flowIds.set(node.flow.id, uid('flow'));
        node.flow.id = flowIds.get(node.flow.id);
        delete node.flow.attempt;
      }
      ids.set(original.id, node.id);
      names.set(node.id, original.name);
      replacements.set(node.id, node.name);
      newIds.push(node.id);
    }

    for (const edge of clip.edges) {
      if (!isRecord(edge) || !ids.has(edge.source) || !ids.has(edge.target)) throw invalidClip();
      const source = ids.get(edge.source);
      const target = ids.get(edge.target);
      const { existing, purpose } = checkConnection(staged, source, target, edge.role, true);
      if (existing || purpose !== edge.role) throw invalidClip();
      staged.edges.push({ id: uid('edge'), source, target, role: purpose });
      if (purpose === layerRole || purpose === relightSourceRole) nodeById(staged, target).sourceId = source;
    }

    const originalGraph = { nodes: clip.nodes, edges: clip.edges };
    const copiedGraph = { nodes: staged.nodes, edges: staged.edges };
    const copiedSources = new Map([...ids].map(([from,to]) => [to,nodeById(originalGraph,from)]));
    const copies = staged.nodes.slice(state.nodes.length)
      .sort((a,b) => flowSteps.indexOf(a.flow?.step)-flowSteps.indexOf(b.flow?.step));
    for (const target of copies) {
      if (target.flow) {
        for (const key of ['accepted','final','baseId','mainStyle','faceStyle']) {
          if (target.flow[key]) target.flow[key] = ids.get(target.flow[key]) || '';
        }
        const original=copiedSources.get(target.id);
        if (target.flow.published && flowPublished(originalGraph,original)) {
          const revision=flowSourceRevision(copiedGraph,target);
          if (revision) target.flow.published.sourceRevision=revision;
        }
        const previous=flowSourceRevision(originalGraph,original);
        const revision=flowSourceRevision(copiedGraph,target);
        if (previous && revision && target.flow.draft?.sourceRevision===previous) target.flow.draft.sourceRevision=revision;
      }
      if (target.type === 'layers' && !staged.edges.some((edge) => edge.target === target.id)) {
        target.sourceId = ids.get(target.sourceId) ?? target.sourceId;
      }
      if (target.type === 'relight' && !staged.edges.some((edge) => edge.target === target.id)) target.sourceId = '';
      if (target.type !== 'generate') continue;
      const bindings = linkedSources(staged, target.id, 'generate')
        .map(({ node }) => ({ id: node.id, name: names.get(node.id) }));
      updatePromptMentions(target, bindings, replacements);
    }
    state.nodes = staged.nodes;
    state.edges = state.edges.concat(staged.edges);
    return newIds;
  }

  function create(saved = {}) {
    const source = saved ?? {};
    const state = {
      title: string(source.title).trim() || '无限画布',
      nodes: [],
      edges: [],
      view: {
        x: Number.isFinite(source.view?.x) ? source.view.x : 0,
        y: Number.isFinite(source.view?.y) ? source.view.y : 0,
        scale: Number.isFinite(source.view?.scale) && source.view.scale > 0 ? source.view.scale : 1,
      },
    };

    const oldNames = new Map();
    const legacyDrafts = new Map();
    for (const entry of Array.isArray(source.nodes) ? source.nodes : []) {
      if (!entry || !Object.hasOwn(nodeNames, entry.type)) continue;
      const node = addNode(state, entry.type, entry, true);
      oldNames.set(node.id, cleanName(entry.name) || nodeNames[entry.type]);
      if (node.type === 'generate' && typeof entry.promptDraft?.text === 'string') {
        legacyDrafts.set(node.id, entry.promptDraft.text);
      }
    }
    for (const edge of Array.isArray(source.edges) ? source.edges : []) {
      if (!edge) continue;
      const role = roles.includes(edge.role) || [repaintRole, artCoachRole, upscaleRole, restyleTargetRole, restyleStyleRole, flowLayerRole, flowProportionRole, flowLocalRole].includes(edge.role) ? edge.role : undefined;
      try {
        connectNodes(state, identifier(edge.source), identifier(edge.target), role, identifier(edge.id), true);
      } catch {
        // Invalid saved links cannot prevent the rest of the board from opening.
      }
    }

    // A relight card is fed only through its connection; a stale saved sourceId must not outlive a dropped edge.
    for (const node of state.nodes) if (node.type === 'relight') node.sourceId = relightSource(state, node.id)?.id ?? '';

    const replacements = new Map(state.nodes.map((node) => [node.id, node.name]));
    for (const target of state.nodes) {
      if (target.type !== 'generate') continue;
      const bindings = linkedSources(state, target.id, 'generate').map(({ node }) => ({ id: node.id, name: oldNames.get(node.id) }));
      updatePromptMentions(target, bindings, replacements);
      if (legacyDrafts.has(target.id)) {
        const draft = replaceMentions(legacyDrafts.get(target.id), bindings, replacements);
        target.fields.subject = legacySubject(state, target, draft);
      }
    }
    return state;
  }

  function dimensions(node) {
    const { ratio, resolution } = node;
    if (!resolutions.includes(resolution)) throw new Error('请选择 1K、2K、4K、8K 或 16K 解析度');
    if (ratio === 'custom') {
      const width = positiveInteger(node.customWidth);
      const height = positiveInteger(node.customHeight);
      if (!width || !height) throw new Error('自定义宽高必须是正整数像素');
      checkOutputSize(width, height);
      return { width, height, ratio, resolution };
    }
    if (!ratios.includes(ratio)) throw new Error('请选择可用的画幅比例');
    const [relativeWidth, relativeHeight] = ratio.split(':').map(Number);
    if (upscaleResolutions.includes(resolution)) {
      return { ...fitSize(relativeWidth, relativeHeight, longEdges[resolution], maxUpscalePixels), ratio, resolution, upscale: true };
    }
    const largestSide = Math.max(relativeWidth, relativeHeight);
    const longEdge = longEdges[resolution];
    return {
      width: Math.round(longEdge * relativeWidth / largestSide),
      height: Math.round(longEdge * relativeHeight / largestSide),
      ratio,
      resolution,
    };
  }

  function formatPrompt(fields, references, output, textReferences = []) {
    const lines = Object.entries(fieldLabels)
      .filter(([key]) => fields[key].trim())
      .map(([key, label]) => `${label}：${fields[key].trim()}`);
    for (const reference of references) {
      const size = reference.width && reference.height ? `${reference.width} × ${reference.height} 像素` : '尺寸未知';
      lines.push(`${reference.role}：@${reference.name}（${size}）`);
    }
    for (const reference of textReferences) {
      lines.push(`${documentRole}：@${reference.name}\n${reference.text}`);
    }
    if (output) {
      const settings = output.ratio === 'custom' ? '自定义' : `${output.ratio}，${output.resolution}`;
      const format = output.format === 'svg' ? outputFormatLabels.svg : outputFormatLabels[`png-${output.background}`];
      const description = format ? `${settings}，${format}` : settings;
      lines.push(`输出：${output.width} × ${output.height} 像素（${description}）`);
    }
    return lines.join('\n');
  }

  function legacySubject(state, node, draft) {
    const generated = new Set(formatPrompt({ ...node.fields, subject: '' }, refBindings(state, node.id).filter(hasImage)).split('\n'));
    const outputLine = /^输出：\d+ × \d+ 像素（(?:自定义|\d+:\d+，[124]K)(?:，(?:透明 PNG|不透明 PNG|SVG 矢量图))?）$/u;
    return draft.replace(/^主体：/u, '').split(/\r?\n/u)
      .filter((line) => !line.trim() || (!generated.has(line.trim()) && !outputLine.test(line.trim())))
      .join('\n').trim();
  }

  function makeRestyleFlow(state, character, point = { x: 0, y: 0 }) {
    if (character && (character.type !== 'reference' || !hasImage(character) || character.media?.kind === 'video')) {
      throw new Error('请选择一张角色原图');
    }
    const id = uid('flow');
    const x = character?.x ?? point.x;
    const y = character?.y ?? point.y;
    const add = (type, step, name, column, extra = {}) => addNode(state, type, {
      name, x: x + column * 386, y, flow: { id, step }, ...extra,
    });
    const source = character || add('reference', 'character', '角色原图', 0);
    if (!source.flow) source.flow = { id, step: 'character' };
    const layers = add('layers', 'layers', '图层组', 1);
    const proportions = add('restyle-proportions', 'proportions', '比例调整', 2);
    const flat = add('restyle-flat', 'flat', '平涂设计图', 3);
    const style = add('reference', 'style', '主风格图', 4, { y: y - 354 });
    const generate = add('generate', 'generate', '生图', 4, { ratio: 'custom', customWidth: 1125, customHeight: 2000, outputFormat: 'png-opaque' });
    generate.flow.mainStyle = style.id;
    const result = add('result', 'result', '候选底稿', 5);
    for (const [from,to,role] of [[source,layers], [layers,proportions], [proportions,flat], [flat,generate], [style,generate,roles[1]], [generate,result]]) {
      connect(state, from.id, to.id, role);
    }
    return layers;
  }

  function flowInputs(state, node) {
    return state.edges.filter((edge) => edge.target === node.id).map((edge) => ({ edge, node: nodeById(state, edge.source) })).filter((entry) => entry.node);
  }

  // A bounded cache avoids hashing large embedded images again during drawer and card renders.
  const flowImageHashes = new Map();
  function flowImageRevision(node) {
    const url = node?.dataUrl;
    if (!url) return '';
    if (!flowImageHashes.has(url)) {
      let hash = 2166136261;
      for (let i = 0; i < url.length; i++) hash = Math.imul(hash ^ url.charCodeAt(i), 16777619);
      if (flowImageHashes.size >= 20) flowImageHashes.delete(flowImageHashes.keys().next().value);
      flowImageHashes.set(url, url.length + ':' + (hash >>> 0));
    }
    return [node.id, node.width, node.height, flowImageHashes.get(url)].join(':');
  }

  function flowSourceRevision(state, node) {
    if (!node?.flow) return '';
    const entries = flowInputs(state, node);
    if (node.type === 'generate') {
      const flat = entries.find((entry) => entry.edge.role === roles[2])?.node;
      const { main, face } = flowStyleInputs(state, node);
      return JSON.stringify([flat?.id, flowPublished(state, flat)?.revision, flowImageRevision(main), flowImageRevision(face),
        node.customWidth, node.customHeight, node.fields, node.flow.draft?.checklist]);
    }
    const source = entries[0]?.node;
    if (node.type === 'layers' || node.flow.step === 'reshape') return flowImageRevision(source);
    const publication = flowPublished(state, source);
    return publication ? source.id + ':' + publication.revision : '';
  }

  function flowPublished(state, node) {
    const product = node?.flow?.published;
    return product && product.sourceRevision && product.sourceRevision === flowSourceRevision(state, node) ? product : null;
  }

  function publishFlow(state, node, sourceRevision, value) {
    if (!sourceRevision || sourceRevision !== flowSourceRevision(state, node)) throw new Error('上游版本已变化，请重新编辑并确认');
    node.flow.published = { ...value, sourceRevision, revision: uid('revision') };
    return node.flow.published;
  }

  function flowStyleInputs(state, node) {
    const styles = flowInputs(state, node).filter(({edge}) => edge.role === roles[1]).map((entry) => entry.node);
    const main = styles.find((item) => item.id === node.flow.mainStyle) || styles.find((item) => item.id !== node.flow.faceStyle);
    return { main, face: styles.find((item) => item.id === node.flow.faceStyle && item !== main) || styles.find((item) => item !== main) };
  }

  function buildFlowJob(state, node) {
    const flat = flowInputs(state, node).find(({ edge }) => edge.role === roles[2])?.node;
    const product = flowPublished(state, flat);
    const { main, face } = flowStyleInputs(state, node);
    if (!product?.dataUrl) throw new Error('请先确认平涂设计图');
    if (!hasImage(main) || main.media?.kind === 'video') throw new Error('请先载入主风格图');
    if (hasImage(face) && face.media?.kind === 'video') throw new Error('脸部裁片须为图片');
    const { width, height } = dimensions({ ...node, ratio: 'custom' });
    const output = { width, height, ratio: 'custom', format: 'png', background: 'opaque' };
    const references = [
      imageBinding({ edge: { role: roles[2] }, node: { ...flat, ...product } }),
      imageBinding({ edge: { role: roles[1] }, node: main }),
      ...(hasImage(face) ? [imageBinding({ edge: { role: roles[1] }, node: face })] : []),
    ];
    const fields = fieldsFrom(node.fields);
    const checklist = node.flow.draft?.checklist || product.checklist || '';
    const prompt = ['以第一张平涂设计图为构图和角色设计规范。第二张图提供画法，第三张（如有）仅提供面部画法。保留角色比例、姿态、衣饰和站位。',
      checklist && '设计清单：' + checklist, formatPrompt(fields, references, output)].filter(Boolean).join('\n');
    return { version: 1, id: uid('job'), nodeId: node.id, nodeName: node.name, variants: 1, fields, output, references, prompt, flowChecklist: checklist };
  }

  function buildJob(state, generateId) {
    const node = nodeById(state, generateId);
    if (node?.type !== 'generate') throw new Error('请选择要生成图像的节点');
    if (node.flow) return buildFlowJob(state, node);
    const target = dimensions(node);
    // 8K/16K：模型按自身上限出图，结果节点再在本机放大到 target（SVG 不放大）。
    const upscale = target.upscale && node.outputFormat !== 'svg'
      ? { width: target.width, height: target.height, resolution: target.resolution } : null;
    const output = target.upscale ? { ...modelSize(target.width, target.height), ratio: target.ratio, resolution: '4K' } : target;
    if (node.outputFormat === 'svg') output.format = 'svg';
    if (node.outputFormat === 'png-transparent' || node.outputFormat === 'png-opaque') {
      output.format = 'png';
      output.background = node.outputFormat === 'png-transparent' ? 'transparent' : 'opaque';
    }
    const fields = fieldsFrom(node.fields);
    const references = refBindings(state, generateId).filter(hasImage);
    const textReferences = textBindings(state, generateId);
    return {
      version: 1,
      id: uid('job'),
      nodeId: node.id,
      nodeName: node.name,
      variants: variantCount(node.variants),
      fields,
      output,
      references,
      processing: imageProcessing(node.processing),
      ...(textReferences.length ? { textReferences } : {}),
      prompt: formatPrompt(fields, references, output, textReferences),
      ...(upscale ? { upscale } : {}),
    };
  }

  function downstreamPosition(state, origin) {
    const x = origin.x + downstreamOffset;
    let y = origin.y;
    let overlap;
    do {
      overlap = state.nodes.find((node) => Math.abs(node.x - x) < 300 &&
        node.y < y + rowOffset && node.y + Math.max(rowOffset, mediaCardSize(node).height + 48) > y);
      if (overlap) y = overlap.y + Math.max(rowOffset, mediaCardSize(overlap).height + 48);
    } while (overlap);
    return { x, y };
  }

  function flowInputsForResult(state, generatorId) {
    return state.edges.filter((edge) => edge.source === generatorId && edge.role === resultRole)
      .map((edge) => nodeById(state, edge.target)).filter(Boolean);
  }

  function makeResult(state, generateId, job = null) {
    const generator = nodeById(state, generateId);
    if (generator?.type !== 'generate') throw new Error('请选择要生成结果的生图节点');
    const placeholder = generator.flow && flowInputsForResult(state, generator.id).find((node) => node.flow?.id===generator.flow.id && !node.flow.attempt && !hasImage(node));
    if (placeholder) return Object.assign(placeholder, { job, width: job?.output?.width || 0, height: job?.output?.height || 0 });
    const result = addNode(state, 'result', {
      ...downstreamPosition(state, generator),
      ...(generator.flow ? { flow: { id: generator.flow.id, step: 'result' } } : {}),
      name: `${generator.name}结果`,
      width: job?.output?.width,
      height: job?.output?.height,
      job,
    });
    connect(state, generator.id, result.id);
    return result;
  }

  function saveFlowGeneration(state, generator, job, image, attempt) {
    if (generator?.type!=='generate' || !generator.flow || !hasImage(image)) throw new Error('无法保存流程候选。');
    const archived=attempt.inputRevision!==flowSourceRevision(state,generator);
    const result=archived ? addNode(state,'result',{
      ...downstreamPosition(state,generator), name:'旧版本候选', flow:{id:generator.flow.id,step:'result'},
    }) : makeResult(state,generator.id,job);
    if (archived) connect(state,generator.id,result.id,resultRole);
    Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',error:'',job});
    Object.assign(result.flow,{archived,attempt,sourceRevision:attempt.inputRevision});
    if (image.generationWarning) result.flow.generationWarning=image.generationWarning;
    return result;
  }

  function flowDerivedResult(state, source, image, details = {}) {
    if (!source?.flow || !hasImage(image)) throw new Error('请选择有图像的流程结果。');
    const baseId = details.baseId || source.id;
    const result=addNode(state,'result',{...downstreamPosition(state,source),name:details.name || '局部修整候选',
      dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',
      flow:{...details,id:source.flow.id,step:'result',baseId}});
    connect(state,source.id,result.id,details.effect==='repaint' ? repaintRole : flowLocalRole);
    return result;
  }

  function flowPick(state, node, action) {
    const owner=state.nodes.find((item) => item.type==='generate' && item.flow?.id===node?.flow?.id);
    if (!owner || node.type!=='result' || !hasImage(node)) throw new Error('请选择有图像的流程候选。');
    if (action==='final' && owner.flow.accepted!==node.id) throw new Error('请先选为当前底稿。');
    if (action==='final') owner.flow.final=node.id;
    else if (action==='accept') owner.flow.accepted=node.id;
    else throw new Error('未知的候选操作。');
    return owner;
  }

  function makeRepaintResult(state, sourceId, settings) {
    const source = nodeById(state, sourceId);
    const repaint = normalizeRepaint(settings);
    if (!source || !canReference(source) || !hasImage(source) || !repaint) throw new Error('请选择有效的局部重绘选区');
    const result = addNode(state, 'result', {
      ...downstreamPosition(state, source),
      name: `${source.name}重绘`,
      width: source.width,
      height: source.height,
      repaint,
    });
    connect(state, sourceId, result.id, repaintRole);
    return result;
  }

  // 精修结果：放在源图右侧，以「精修」连线；源图快照随结果保存，删掉源图后仍可重试。
  function makeArtCoachResult(state, sourceId, settings) {
    const source = nodeById(state, sourceId);
    const artCoach = normalizeArtCoach({ ...settings, source: { dataUrl: source?.dataUrl } });
    if (!source || !canReference(source) || !hasImage(source) || !artCoach) throw new Error('请选择一张已就绪的位图');
    for (const key of ['version', 'seconds', 'summary', 'changed']) delete artCoach[key];
    const result = addNode(state, 'result', {
      ...downstreamPosition(state, source),
      name: artCoach.mode === 'spills' ? `${source.name}串色修复` : `${source.name}精修`,
      width: source.width,
      height: source.height,
      artCoach,
    });
    connect(state, sourceId, result.id, artCoachRole);
    return result;
  }

  function updreamPrompt(state, generator) {
    const fields = fieldsFrom(generator.fields);
    const texts = textBindings(state, generator.id);
    if (!texts.length && !Object.entries(fields).some(([key, value]) => key !== 'subject' && value.trim())) {
      return withReferenceRoles(state, generator, fields.subject.trim());
    }
    return withReferenceRoles(state, generator, formatPrompt(fields, [], null, texts));
  }

  // UPdream 只收图片地址，不知道每张图的用途，所以按上传顺序写在提示词开头。
  // 同一张图只上传一次（以图片内容为准），连了多个用途时合并成一行，编号才对得上。
  function withReferenceRoles(state, generator, prompt) {
    if (!prompt) return prompt;
    const images = new Map();
    for (const reference of refBindings(state, generator.id).filter(hasImage)) {
      const image = images.get(reference.dataUrl) || { names: new Set(), roles: new Set() };
      image.names.add(`@${reference.name.replace(/\s+/g, ' ').trim()}`);
      image.roles.add(reference.role);
      images.set(reference.dataUrl, image);
    }
    if (!images.size) return prompt;
    const lines = [...images.values()].map(({ names, roles: uses }, index) =>
      `参考图 ${index + 1}：${[...names].join('、')}（${[...uses].join('、')}）`);
    return `附图按以下顺序对应，请按标明的用途使用各图。\n${lines.join('\n')}\n\n${prompt}`;
  }

  // 独立面板在空位新建结果；从提示词栏提交时，结果接到原生图节点下游。
  function makeUpdreamResult(state, settings, position = {}, generator = null) {
    const updream = normalizeUpdream(settings);
    if (!updream) throw new Error('UPdream 任务信息无效');
    const result = addNode(state, 'result', {
      ...(generator ? downstreamPosition(state, generator) : { x: position.x, y: position.y }),
      name: `UPdream ${updreamKinds[updream.type]}${updream.model ? ' · ' + updream.model : ''}`,
      status: 'running',
      updream,
    });
    if (generator) connect(state, generator.id, result.id, resultRole);
    return result;
  }

  // 放大结果：放在源图右侧，以「放大」连线；冻结源图快照（浏览器里的位图，长边通常 ≤ 4K）。
  function makeUpscaleResult(state, sourceId, resolution) {
    const source = nodeById(state, sourceId);
    if (!source || !canReference(source) || !hasImage(source)) throw new Error('请选择一张已就绪的位图');
    const target = upscaleTarget(source, resolution);
    if (!target) throw new Error(`这张图已经不小于 ${resolution}，或放大倍数超过 ${maxUpscaleFactor} 倍`);
    const upscale = normalizeUpscale({ ...target, source: { dataUrl: source.dataUrl } });
    if (!upscale?.source) throw new Error('请选择一张已就绪的位图');
    const result = addNode(state, 'result', {
      ...downstreamPosition(state, source),
      name: `${source.name}${resolution}`,
      width: source.width,
      height: source.height,
      upscale,
    });
    connect(state, sourceId, result.id, upscaleRole);
    return result;
  }

  // The image node feeding a relight card (null when it is not connected). The connection is authoritative;
  // `node.sourceId` mirrors it for convenience.
  function relightSource(state, relightId) {
    if (nodeById(state, relightId)?.type !== 'relight') return null;
    const edge = state.edges.find((item) => item.target === relightId && item.role === relightSourceRole);
    return (edge && nodeById(state, edge.source)) || null;
  }

  // Relight cards fed by an image node, in canvas order (the toolbar reuses the card when there is exactly one).
  function relightOf(state, sourceId) {
    return state.edges
      .filter((edge) => edge.source === sourceId && edge.role === relightSourceRole)
      .map((edge) => nodeById(state, edge.target))
      .filter((node) => node?.type === 'relight')
      .sort((left, right) => state.nodes.indexOf(left) - state.nodes.indexOf(right));
  }

  // Adds a relight card to the right of an image and connects it. `overrides` may carry relight (parameters), name, x, y.
  function addRelight(state, sourceId, overrides = {}) {
    const source = nodeById(state, sourceId);
    if (!source || !canReference(source) || !hasImage(source)) throw new Error('请选择要重新打光的图片。');
    const position = downstreamPosition(state, source);
    const node = addNode(state, 'relight', {
      name: overrides?.name,
      relight: overrides?.relight,
      x: Number.isFinite(overrides?.x) ? overrides.x : position.x,
      y: Number.isFinite(overrides?.y) ? overrides.y : position.y,
    });
    try {
      connect(state, source.id, node.id);
    } catch (error) {
      removeNode(state, node.id);
      throw error;
    }
    return node;
  }

  // Undo key shared by every write of one gesture: call `history.record(state, relightCheckpointKey(id, 'drag'))`
  // before each write and `history.seal()` when the gesture ends, so a whole drag (or one slider pull) is one step.
  function relightCheckpointKey(relightId, field) {
    return `relight:${string(relightId)}:${string(field)}`;
  }

  const relightTuning = (relight) => JSON.stringify([relight.light, relight.ambient, relight.fill, relight.rim]);

  // Applies a partial parameter patch (nested light / proxy / output objects are merged, not replaced) through
  // normalizeRelight. Changing the light itself clears the preset name unless the patch names one. Returns whether
  // anything changed, so a no-op edit can be discarded from the undo history.
  function updateRelight(state, relightId, patch) {
    const node = nodeById(state, relightId);
    if (node?.type !== 'relight') throw new Error('请选择打光卡片。');
    if (!isRecord(patch)) return false;
    const before = normalizeRelight(node.relight);
    const part = (key) => isRecord(patch[key]) ? patch[key] : {};
    const next = normalizeRelight({
      ...before, ...patch,
      light: { ...before.light, ...part('light') },
      proxy: { ...before.proxy, ...part('proxy') },
      output: { ...before.output, ...part('output') },
    });
    if (!Object.hasOwn(patch, 'preset') && relightTuning(next) !== relightTuning(before)) next.preset = '';
    if (JSON.stringify(next) === JSON.stringify(node.relight)) return false;
    node.relight = next;
    return true;
  }

  // Creates the result node below a relight card (one per requested variant). `job` is the frozen relight job.
  function makeRelightResult(state, relightId, job = null) {
    const card = nodeById(state, relightId);
    if (card?.type !== 'relight') throw new Error('请选择要生成结果的打光卡片');
    const source = relightSource(state, relightId);
    const output = normalizeJob(job)?.output;
    const result = addNode(state, 'result', {
      ...downstreamPosition(state, card),
      name: `${card.name}结果`,
      width: output?.width ?? source?.width,
      height: output?.height ?? source?.height,
      job,
    });
    connect(state, card.id, result.id);
    return result;
  }

  // 画风迁移卡片的输入：目标图、全部风格图（按连线顺序），style 是当前那张（未连接为 null）。
  function restyleSources(state, restyleId) {
    const pick = (role) => state.edges.filter((item) => item.target === restyleId && item.role === role)
      .map((edge) => nodeById(state, edge.source)).filter(Boolean);
    const styles = pick(restyleStyleRole);
    const active = nodeById(state, restyleId)?.restyle?.activeStyle;
    return { target: pick(restyleTargetRole)[0] || null, style: styles.find((node) => node.id === active) || styles[0] || null, styles };
  }

  // 在目标图右侧新建卡片并接上目标图，风格图可选。
  function addRestyle(state, targetId, styleId = '') {
    const target = nodeById(state, targetId);
    if (!target || !canReference(target) || !hasImage(target)) throw new Error('请选择要迁移的目标图片。');
    const node = addNode(state, 'restyle', downstreamPosition(state, target));
    try {
      connect(state, target.id, node.id, restyleTargetRole);
      if (styleId) connect(state, styleId, node.id, restyleStyleRole);
    } catch (error) {
      removeNode(state, node.id);
      throw error;
    }
    return node;
  }

  // 交换两张输入图；关键点与不可测标记跟着图走。
  function swapRestyleSources(state, restyleId) {
    const node = nodeById(state, restyleId);
    if (node?.type !== 'restyle') return false;
    const edges = state.edges.filter((edge) => edge.target === restyleId);
    // 多张风格图时没有「另一张」可换。
    if (!edges.length || edges.filter((edge) => edge.role === restyleStyleRole).length > 1) return false;
    for (const edge of edges) edge.role = edge.role === restyleTargetRole ? restyleStyleRole : restyleTargetRole;
    const params = normalizeRestyle(node.restyle);
    node.restyle = {
      ...params,
      points: { target: params.points.style, style: params.points.target },
      bodyUnmeasured: { target: params.bodyUnmeasured.style, style: params.bodyUnmeasured.target },
      turned: { target: params.turned.style, style: params.turned.target },
      manual: { target: params.manual.style, style: params.manual.target },
      confidence: { target: params.confidence.style, style: params.confidence.target },
      activeStyle: '',
    };
    return true;
  }

  // 卡片下游结果：比例变形直接带图（0 次调用）；画风重绘带冻结的生图任务。
  function makeRestyleResult(state, restyleId, image, job = null) {
    const card = nodeById(state, restyleId);
    if (card?.type !== 'restyle') throw new Error('请选择画风迁移卡片');
    if (!job && !hasImage(image)) throw new Error('没有可输出的图片');
    const result = addNode(state, 'result', {
      ...downstreamPosition(state, card), name: `${card.name}${job ? '结果' : '比例'}`,
      dataUrl: job ? '' : image.dataUrl, width: job ? job.output.width : image.width, height: job ? job.output.height : image.height, job,
    });
    connect(state, card.id, result.id);
    return result;
  }

  function addLayerGroup(state, sourceId, plan) {
    const source = nodeById(state, sourceId);
    if (!source || !canReference(source) || !hasImage(source)) throw new Error('请选择要拆分的图片。');
    if (!source.width || !source.height) throw new Error('无法获取原图尺寸，请重新载入图片。');
    checkOutputSize(source.width, source.height);
    const layers = Array.isArray(plan) ? plan : plan?.layers ?? planLayers(plan);
    if (!Array.isArray(layers) || layers.filter(isRecord).length < 2) throw new Error('至少需要两个图层。');
    const node = addNode(state, 'layers', {
      ...downstreamPosition(state, source),
      sourceId, preset: plan?.preset, instruction: plan?.instruction, ocr: plan?.ocr, layers, stage: 'mask',
      width: source.width, height: source.height,
    });
    connect(state, sourceId, node.id, layerRole);
    return node;
  }

  function updateLayer(state, nodeId, layerId, patch) {
    const group = nodeById(state, nodeId);
    const layer = group?.layers?.find((item) => item.id === layerId);
    if (!layer || !isRecord(patch)) return null;
    const next = normalizeLayer({ ...layer, ...patch }, layer.id, layer.name);
    const part = group.parts?.find(({ id }) => id === layerId);
    if (part) part.name = next.name;
    for (const key of Object.keys(layer)) if (!Object.hasOwn(next, key)) delete layer[key];
    return Object.assign(layer, next);
  }

  function moveLayer(state, nodeId, layerId, toIndex) {
    const group = nodeById(state, nodeId);
    const layers = group?.layers;
    const from = layers?.findIndex((layer) => layer.id === layerId) ?? -1;
    if (from < 0 || !Number.isInteger(toIndex)) return null;
    const hasOther = group.parts && layers[0]?.id === otherLayerId;
    if (hasOther && layerId === otherLayerId) return layers[0];
    const [layer] = layers.splice(from, 1);
    layers.splice(Math.max(hasOther ? 1 : 0, Math.min(layers.length, toIndex)), 0, layer);
    if (group.parts) {
      const parts = new Map(group.parts.map((part) => [part.id, part]));
      group.parts = layers.map(({ id }) => parts.get(id)).filter(Boolean);
    }
    return layer;
  }

  function partGroup(state, nodeId) {
    const group = nodeById(state, nodeId);
    if (group?.type !== 'layers') throw new Error('请选择图层组。');
    if (!group.parts) Object.assign(group, layerMaskFields({ stage: 'mask' }, group.layers));
    bindPartDimensions(group);
    return group;
  }

  function setPartLabel(state, nodeId, value) {
    const group = partGroup(state, nodeId);
    const patch = isRecord(value) ? value : { labelMap: value };
    if (Object.hasOwn(patch, 'labelMap') && patch.labelMap !== null && !layerPngUrl(patch.labelMap)) {
      throw new Error('部位蒙版必须是 PNG 图片。');
    }
    if (Array.isArray(patch.affectedIds)) {
      for (const id of patch.affectedIds) updateLayer(state, group.id, id, {
        dataUrl: null, rawDataUrl: null, metrics: null, attempts: null, alignmentWarning: null, status: 'waiting', error: '',
      });
    }
    const { labelMap = group.labelMap, fillMasks = group.fillMasks, noFill = group.noFill, stage = group.stage } = patch;
    return Object.assign(group, layerMaskFields({ parts: group.parts, labelMap, fillMasks, noFill, stage }, group.layers));
  }

  function addPart(state, nodeId, value) {
    const group = partGroup(state, nodeId);
    if (group.parts.length >= maxLayers) throw new Error('最多可标注 12 个部位。');
    const used = new Set(group.parts.map(({ index }) => index));
    let index = 1;
    while (used.has(index)) index += 1;
    const id = uid('layer');
    const name = typeof value === 'string' ? value : value?.name;
    const parts = normalizeParts([...group.parts, { id, index, name, color: value?.color }]);
    Object.assign(group, layerMaskFields({ ...group, parts }, group.layers));
    return group.parts.at(-1);
  }

  function renamePart(state, nodeId, partId, name) {
    const group = partGroup(state, nodeId);
    const part = group.parts.find(({ id }) => id === partId);
    if (!part) throw new Error('找不到要改名的部位。');
    if (!cleanName(name)) throw new Error('请输入部位名称。');
    part.name = cleanName(name);
    group.layers.find(({ id }) => id === partId).name = part.name;
    return part;
  }

  function editPartCoverage(state, group, ids, labelMap, targetId) {
    if (group.labelMap && !layerPngUrl(labelMap)) throw new Error('请同时提供重新分配像素后的部位蒙版。');
    if (labelMap != null && !layerPngUrl(labelMap)) throw new Error('部位蒙版必须是 PNG 图片。');
    const parts = group.parts.filter(({ id }) => !ids.includes(id));
    const fillMasks = { ...group.fillMasks };
    delete fillMasks[targetId];
    group.parts = parts;
    return setPartLabel(state, group.id, {
      labelMap: labelMap ?? null, fillMasks, affectedIds: [targetId, otherLayerId].filter(Boolean),
    });
  }

  function mergeParts(state, nodeId, sourceIds, targetId, labelMap) {
    const group = partGroup(state, nodeId);
    const ids = Array.isArray(sourceIds) ? sourceIds : [sourceIds];
    const target = group.parts.find(({ id }) => id === targetId);
    if (!target || !ids.length || ids.includes(targetId) || ids.some((id) => !group.parts.some((part) => part.id === id))) {
      throw new Error('请选择要合并的部位和合并目标。');
    }
    return editPartCoverage(state, group, ids, labelMap, targetId);
  }

  function removePart(state, nodeId, partId, labelMap) {
    const group = partGroup(state, nodeId);
    if (!group.parts.some(({ id }) => id === partId)) throw new Error('找不到要删除的部位。');
    return editPartCoverage(state, group, [partId], labelMap);
  }

  // 把一层并入它下面那层：像素用调用方合成好的图，分区编号随之并掉；其他层和阶段保持原样。
  function mergeLayerDown(state, nodeId, layerId, dataUrl, labelMap = null) {
    const group = nodeById(state, nodeId);
    const layers = group?.type === 'layers' ? group.layers : [];
    const index = layers.findIndex(({ id }) => id === layerId);
    if (index < 1) throw new Error('下面没有可以合并的图层。');
    if (!layerPngUrl(dataUrl)) throw new Error('合并后的图层必须是 PNG 图片。');
    const target = layers[index - 1];
    const rest = layers.filter(({ id }) => id !== layerId);
    if (group.parts?.some(({ id }) => id === layerId)) {
      if (group.labelMap && !layerPngUrl(labelMap)) throw new Error('请同时提供重新分配像素后的部位蒙版。');
      group.parts = group.parts.filter(({ id }) => id !== layerId);
      if (labelMap) group.labelMap = labelMap;
      const fillMasks = { ...group.fillMasks };
      delete fillMasks[layerId];
      delete fillMasks[target.id];
      group.fillMasks = fillMasks;
      group.noFill = (group.noFill ?? []).filter((id) => id !== layerId);
    }
    group.layers = rest;
    return updateLayer(state, nodeId, target.id, {
      dataUrl, rawDataUrl: null, metrics: null, attempts: null, alignmentWarning: null, visible: true, status: 'ready', error: '',
    });
  }

  function layerToReference(state, nodeId, layerId, point) {
    const group = nodeById(state, nodeId);
    const layer = group?.layers?.find((item) => item.id === layerId);
    if (!layer?.dataUrl) throw new Error('请选择已经生成的图层。');
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw new Error('图层拖放位置无效。');
    return addNode(state, 'reference', {
      name: layer.name, dataUrl: layer.dataUrl, width: group.width, height: group.height, x: point.x, y: point.y,
    });
  }

  function ensureTextOutput(state, source, role) {
    const edge = state.edges.find((edge) => edge.source === source.id && edge.role === role);
    if (edge) return nodeById(state, edge.target);
    const text = addNode(state, 'text', downstreamPosition(state, source));
    connect(state, source.id, text.id);
    return text;
  }

  // The text node already fed by a recognition node (null when nothing is connected yet).
  function visionTextOutput(state, visionId) {
    const vision = nodeById(state, visionId);
    if (vision?.type !== 'vision') return null;
    const edge = state.edges.find((item) => item.source === vision.id && item.role === visionTextRole);
    return (edge && nodeById(state, edge.target)) || null;
  }

  function ensureVisionText(state, visionId) {
    const vision = nodeById(state, visionId);
    if (vision?.type !== 'vision') throw new Error('请选择要输出识别文本的图像识别节点');
    return ensureTextOutput(state, vision, visionTextRole);
  }

  function ensureAgentText(state, agentId) {
    const agent = nodeById(state, agentId);
    if (agent?.type !== 'agent') throw new Error('请选择要输出文本的 Agent 节点');
    return ensureTextOutput(state, agent, agentTextRole);
  }

  function derive(state, id) {
    const origin = nodeById(state, id);
    if (!origin) throw new Error('请选择要派生的节点');
    if (origin.type === 'generate') return makeResult(state, id);
    if (origin.type === 'vision') return ensureVisionText(state, id);
    if (origin.type === 'agent') return ensureAgentText(state, id);
    if (origin.type === 'relight') return makeRelightResult(state, id);
    if (origin.type !== 'text' && (!canReference(origin) || !hasImage(origin))) throw new Error('请先为此节点载入图片');

    const generator = addNode(state, 'generate', downstreamPosition(state, origin));
    connect(state, origin.id, generator.id);
    return generator;
  }

  function wireChoices(state, id, direction) {
    const origin = nodeById(state, id);
    if (!origin) return [];
    if (direction === 'out') return Object.keys(rolesFrom(origin) ?? {});
    if (direction !== 'in') return [];
    if (origin.type === 'restyle-flat') return ['restyle-proportions'];
    if (origin.type === 'restyle-proportions') return origin.flow?.step==='reshape' ? ['result'] : ['layers'];
    if (origin.type === 'layers' && origin.flow) return ['reference'];
    if (origin.type === 'generate' && origin.flow) return ['reference','restyle-flat'];
    if (origin.type === 'relight') return ['reference'];
    if (origin.type === 'result' && state.edges.some((edge) => edge.target === id)) return [];
    return Object.keys(outgoingRoles).filter((type) => outgoingRoles[type][origin.type]);
  }

  function createAtWireEnd(state, existingId, direction, point, newType) {
    const origin = nodeById(state, existingId);
    if (!origin) throw new Error('拖线的节点不存在');
    if (direction !== 'in' && direction !== 'out') throw new Error('无效的拖线方向');
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw new Error('无效的拖线落点');

    const outgoing = direction === 'out';
    const choices = wireChoices(state, existingId, direction);
    const type = newType === undefined ? choices[0] : newType;
    if (!choices.includes(type)) {
      if (origin.type === 'result' && !choices.length) {
        throw new Error(outgoing ? '结果完成后才能用作参考' : '结果只能由一个生图节点生成');
      }
      if (newType !== undefined) throw new Error('此端口无法创建指定类型的节点');
      throw new Error('此节点没有可用的拖线端口');
    }

    const { width, height } = mediaCardSize({ type });
    const flow = origin.flow && (type==='reference' ? undefined : { id: origin.flow.id,
      step: {'layers':'layers','restyle-proportions':'proportions','restyle-flat':'flat',generate:'generate',result:'result'}[type] });
    const node = addNode(state, type, {
      name: type === 'result' ? `${origin.name}结果` : undefined,
      ...(flow?.step ? { flow } : {}),
      x: outgoing ? point.x : point.x - width,
      y: point.y - height / 2,
    });
    try {
      const edge = outgoing ? connect(state, origin.id, node.id) : connect(state, node.id, origin.id);
      return { node, edge };
    } catch (error) {
      state.nodes.pop();
      throw error;
    }
  }

  globalThis.CanvasGraph = Object.freeze({
    makeRestyleFlow, saveFlowGeneration, flowDerivedResult, flowPick, flowInputs, flowSteps, flowSourceRevision, flowPublished, publishFlow, flowStyleInputs, flowImageRevision, flowLocalRole,
    create, addNode, removeNode, duplicateNode, copyNodes, pasteNodes, renameNode, canConnect, connect, removeEdge, setRole, setReferenceRole,
    referencesOf, refBindings, ocrSources, visionSources, visionTextBindings, agentInputs, agentTextBindings, textContent, textBindings,
    dimensions, mediaCardSize, buildJob, makeResult, makeRepaintResult, makeArtCoachResult, normalizeArtCoach, artCoachRole,
    canReference, normalizeUpdream, normalizeUpdreamSettings, updreamPrompt, makeUpdreamResult, updreamPhase, updreamKinds, publicHttpsUrl,
    makeUpscaleResult, normalizeUpscale, normalizeOriginal, upscaleTarget, upscaleRole, upscaleResolutions, maxUpscalePixels, normalizeRelight, addRelight, relightOf, relightSource,
    updateRelight, relightCheckpointKey, makeRelightResult, normalizeRestyle, addRestyle, restyleSources, swapRestyleSources, makeRestyleResult, ensureVisionText, visionTextOutput, ensureAgentText, derive, wireChoices, createAtWireEnd,
    mentionRanges, normalizeSvgSource, normalizeJob, createHistory, snapshotGraph, restoreGraph,
    layerPresets, partColors, otherLayerId, planLayers, addLayerGroup, updateLayer, moveLayer, mergeLayerDown, layerToReference,
    setPartLabel, addPart, renamePart, mergeParts, removePart,
    relightSourceRole, relightLimits, relightPresetKeys, relightDefaultSoftness,
    ratios, maxOutputSide, maxOutputPixels, historyLimit, resolutions, roles, outputFormats, maxSvgSourceBytes,
  });
})();
