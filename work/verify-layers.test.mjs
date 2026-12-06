import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

import './graph.js';
import './runtime.js';

const G = globalThis.CanvasGraph;
const R = globalThis.CanvasRuntime;
const endpoint = 'http://mock.invalid/generate';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=', 'base64');
const pngUrl = `data:image/png;base64,${png.toString('base64')}`;
const resizedUrl = 'data:image/png;base64,AABB';

function useGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  });
}

function makeGroup({ dataUrl = pngUrl, type = 'reference' } = {}) {
  const state = G.create();
  const source = G.addNode(state, type, { name: '立绘', width: 4, height: 3, dataUrl, x: 20, y: 40 });
  const group = G.addLayerGroup(state, source.id, { preset: 'subject-bg', instruction: '保持构图' });
  return { state, source, group };
}

test('拆分清单按预设顺序、自定义分隔符、层数上下限和文字层生成', () => {
  const names = (plan) => G.planLayers(plan).map(({ name }) => name);
  const portrait = ['后发', '身体', '衣服', '手臂', '脸', '眼白', '瞳孔', '眉毛', '嘴', '前发', '配饰', '翅膀/尾巴/角'];
  assert.deepEqual(G.layerPresets.portrait, portrait);
  assert.deepEqual(G.layerPresets['subject-bg'], ['背景', '主体']);
  assert.deepEqual(names({ preset: 'portrait' }), portrait);
  assert.deepEqual(names({ preset: 'portrait', count: '4' }), portrait.slice(0, 4));
  assert.deepEqual(names({ preset: 'portrait', count: 0 }), portrait.slice(0, 2));
  assert.deepEqual(names({ preset: 'portrait', count: 40 }), portrait);
  assert.deepEqual(names({ preset: 'subject-bg', ocr: true }), ['背景', '主体', '文字']);
  assert.deepEqual(names({ preset: 'portrait', count: 12, ocr: true }), [...portrait.slice(0, 11), '文字']);
  assert.deepEqual(names({ preset: 'custom', count: 6, instruction: ' 粗线、亮面，网纱,\r\n 鞋\n' }),
    ['粗线', '亮面', '网纱', '鞋', '图层 5', '图层 6']);
  assert.deepEqual(names({ preset: 'custom', count: 2, instruction: '底图、文字、边框', ocr: true }), ['底图', '边框', '文字']);
  assert.deepEqual(names({ preset: '__proto__' }), ['图层 1', '图层 2']);
  assert.deepEqual(names(null), ['图层 1', '图层 2']);
});

test('图层组以原图尺寸创建和连线，可更新、排序并拖出单层', () => {
  const { state, source, group } = makeGroup({ type: 'result' });
  assert.equal(group.type, 'layers');
  assert.equal(group.name, '图层组');
  assert.ok(group.x > source.x);
  assert.deepEqual([group.sourceId, group.preset, group.instruction, group.ocr, group.width, group.height],
    [source.id, 'subject-bg', '保持构图', false, 4, 3]);
  assert.deepEqual(state.edges.map(({ source, target, role }) => [source, target, role]), [[source.id, group.id, '图层拆分']]);
  const other = G.addNode(state, 'reference', { dataUrl: pngUrl });
  assert.throws(() => G.connect(state, other.id, group.id), /只能连接一个来源/u);
  assert.throws(() => G.addLayerGroup(state, other.id, []), /原图尺寸/u);
  assert.throws(() => G.addLayerGroup(state, source.id, [{ name: '一层' }]), /至少需要两个图层/u);
  const [back, front] = group.layers;
  assert.deepEqual(back, { id: back.id, name: '背景', dataUrl: null, visible: true, status: 'waiting', error: '' });
  assert.notEqual(front.id, back.id);
  assert.throws(() => G.layerToReference(state, group.id, front.id, { x: 3, y: 4 }), /已经生成/u);
  assert.equal(G.updateLayer(state, group.id, front.id, { id: '坏编号', name: ' 发饰 ', status: 'ready', dataUrl: pngUrl, visible: false }), front);
  assert.deepEqual([front.name, front.status, front.visible], ['发饰', 'ready', false]);
  assert.notEqual(front.id, '坏编号');
  assert.equal(G.updateLayer(state, group.id, 'missing', { name: '无' }), null);
  assert.equal(G.moveLayer(state, group.id, front.id, 0), front);
  assert.deepEqual(group.layers.map(({ id }) => id), [front.id, back.id]);
  G.moveLayer(state, group.id, front.id, 9);
  assert.deepEqual(group.layers.map(({ id }) => id), [back.id, front.id]);
  assert.equal(G.moveLayer(state, group.id, front.id, NaN), null);
  const extracted = G.layerToReference(state, group.id, front.id, { x: 830, y: 12 });
  assert.deepEqual([extracted.type, extracted.name, extracted.dataUrl, extracted.width, extracted.height, extracted.x, extracted.y],
    ['reference', '发饰', pngUrl, 4, 3, 830, 12]);
  const directPlan = G.planLayers({ preset: 'custom', count: 2, instruction: '轮廓、阴影' });
  assert.deepEqual(G.addLayerGroup(state, source.id, directPlan).layers.map(({ name }) => name), ['轮廓', '阴影']);
});

test('图层组和图层任务能归一化存档中的损坏值', () => {
  const state = G.create({
    nodes: [
      { id: 12, type: 'reference', dataUrl: pngUrl },
      { id: 'group', type: 'layers', sourceId: 'bad', preset: '__proto__', instruction: 7, ocr: 'true', width: '5', height: -4,
        layers: [null, '坏层', { id: 'same', name: ' 亮部 ', dataUrl: pngUrl, status: 'unknown', visible: false, error: [] },
          { id: 'same', dataUrl: 'data:image/jpeg;base64,AAAA', status: 'ready' },
          { id: 3, dataUrl: pngUrl, status: 'running' }, { id: 4, status: 'running', error: '旧错误' },
          ...Array.from({ length: 15 }, () => ({}))] },
      { type: 'layers', layers: {} },
    ],
    edges: [{ source: 12, target: 'group', role: '图层拆分' }],
  });
  const [, group, empty] = state.nodes;
  assert.deepEqual([group.sourceId, group.preset, group.instruction, group.ocr, group.width, group.height], ['12', 'custom', '', false, 5, 0]);
  assert.equal(state.edges[0].role, '图层拆分');
  assert.equal(group.layers.length, 12);
  assert.equal(new Set(group.layers.map(({ id }) => id)).size, 12);
  assert.deepEqual(group.layers[0], { id: 'same', name: '亮部', dataUrl: pngUrl, visible: false, status: 'ready', error: '' });
  assert.deepEqual(group.layers.slice(1, 4).map(({ name, dataUrl, status, error }) => [name, dataUrl, status, error]),
    [['图层 2', null, 'waiting', ''], ['图层 3', pngUrl, 'ready', ''], ['图层 4', null, 'waiting', '']]);
  assert.deepEqual(empty.layers, []);
  const layerJob = { type: 'layers', layerId: 8, variants: 3, prompt: '透明图层', output: { width: '4', height: 3, format: 'png', background: 'transparent' }, references: [{ dataUrl: pngUrl }] };
  const job = G.normalizeJob(layerJob);
  assert.deepEqual([job.layerId, job.variants, job.output.width], ['8', 1, 4]);
  assert.equal(G.normalizeJob({ ...layerJob, layerId: null }), null);
  assert.equal(G.normalizeJob({ ...layerJob, output: { ...job.output, background: 'opaque' } }), null);
  assert.equal(G.normalizeJob({ ...layerJob, references: [{ dataUrl: '损坏数据' }] }), null);
});

test('K8 恢复按图层编号跟踪运行进度，同时撤销显隐和顺序', () => {
  const { state, group } = makeGroup();
  const [back, front] = group.layers;
  const history = G.createHistory();
  group.status = 'running';
  G.updateLayer(state, group.id, back.id, { status: 'running' });
  history.record(state);
  G.updateLayer(state, group.id, back.id, { visible: false });
  G.moveLayer(state, group.id, front.id, 0);
  G.updateLayer(state, group.id, back.id, { status: 'ready', dataUrl: pngUrl });
  G.updateLayer(state, group.id, front.id, { status: 'error', error: '生成失败' });
  group.status = 'ready';
  assert.ok(history.undo(state));
  assert.equal(state.nodes[1], group);
  assert.equal(group.layers[0], back);
  assert.deepEqual([group.status, back.visible, back.status, back.dataUrl, front.status, front.error],
    ['ready', true, 'ready', pngUrl, 'error', '生成失败']);
  assert.ok(history.redo(state));
  assert.deepEqual(group.layers, [front, back]);
  assert.equal(back.visible, false);
  const snapshot = G.snapshotGraph(state);
  G.updateLayer(state, group.id, front.id, { status: 'running' });
  G.restoreGraph(state, snapshot);
  assert.equal(front.status, 'running');
  assert.equal(snapshot.nodes[1].layers[0].status, 'error');
});

test('复制粘贴和复制副本保留图层，但不会复制进行中的请求', () => {
  const { state, source, group } = makeGroup();
  const [back, front] = group.layers;
  G.updateLayer(state, group.id, back.id, { dataUrl: pngUrl, status: 'ready', visible: false });
  G.updateLayer(state, group.id, front.id, { status: 'running' });
  group.status = 'running';
  const clip = G.copyNodes(state, [source.id, group.id]);
  const [sourceId, groupId] = G.pasteNodes(state, clip, { x: 812, y: 86 });
  const pasted = state.nodes.find(({ id }) => id === groupId);
  assert.notEqual(pasted.id, group.id);
  assert.equal(pasted.sourceId, sourceId);
  assert.deepEqual(state.edges.filter(({ target }) => target === groupId).map(({ source, role }) => [source, role]), [[sourceId, '图层拆分']]);
  assert.equal(pasted.status, 'waiting');
  assert.deepEqual(pasted.layers[0], back);
  assert.notEqual(pasted.layers[0], back);
  assert.equal(pasted.layers[1].status, 'waiting');
  pasted.layers[0].visible = true;
  assert.equal(back.visible, false);
  const [single] = G.pasteNodes(state, G.copyNodes(state, [group.id]), { x: 20, y: 40 });
  assert.equal(state.nodes.find(({ id }) => id === single).sourceId, source.id);
  assert.equal(state.edges.some(({ target }) => target === single), false);
  assert.deepEqual(G.duplicateNode(state, group.id).layers.map(({ status }) => status), ['ready', 'waiting']);
});

// Mock only the platform boundary. The generation tests run the normal execute path and never connect to a server.
function useBitmapStubs(t, { images = new Map(), decode, offscreen = false } = {}) {
  const frames = [];
  useGlobal(t, 'createImageBitmap', undefined);
  useGlobal(t, 'FileReader', class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((data) => { this.result = data; this.onload(); });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((data) => {
        this.result = `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`;
        this.onload();
      });
    }
  });
  useGlobal(t, 'Image', class {
    set src(dataUrl) {
      this.dataUrl = dataUrl;
      const image = images.get(dataUrl) ?? { width: 1, height: 1, pixels: [0, 0, 0, 0] };
      this.naturalWidth = image.width;
      this.naturalHeight = image.height;
      this.pixels = image.pixels;
      queueMicrotask(() => this.onload?.());
    }
    async decode() { await decode?.(this.dataUrl); }
  });
  class Canvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      const draws = [];
      this.frame = {
        canvas: this, draws,
        drawImage(image, ...box) { draws.push({ dataUrl: image.dataUrl, box, pixels: image.pixels }); },
        getImageData() { return { data: Uint8ClampedArray.from(draws.at(-1).pixels) }; },
      };
      frames.push(this.frame);
    }
    getContext(kind) { assert.equal(kind, '2d'); return this.frame; }
  }
  useGlobal(t, 'OffscreenCanvas', offscreen ? class extends Canvas {
    async convertToBlob({ type }) {
      assert.equal(type, 'image/png');
      return new Blob([Buffer.from('AABB', 'base64')], { type });
    }
  } : undefined);
  useGlobal(t, 'document', { createElement(tag) {
    assert.equal(tag, 'canvas');
    const canvas = new Canvas();
    canvas.toDataURL = (type) => {
      assert.equal(type, 'image/png');
      return resizedUrl;
    };
    return canvas;
  } });
  return frames;
}

test('逐层调用现有生图接口，隔离失败并仅重采样尺寸不同的 PNG', async (t) => {
  const frames = useBitmapStubs(t, { offscreen: true });
  const source = { dataUrl: pngUrl, width: 4, height: 3, name: '原图' };
  const layers = [{ id: 'a', name: '后发' }, { id: 'b', name: '瞳孔' }, { id: 'c', name: '嘴' }];
  const calls = [];
  const delivered = [];
  useGlobal(t, 'fetch', async (url, options) => {
    assert.equal(url, endpoint);
    assert.equal(options.method, 'POST');
    assert.equal(delivered.length, calls.length, '下一层在前一层回调后才提交');
    const job = JSON.parse(options.body);
    calls.push(job);
    if (job.layerId === 'b') return Response.json({ error: 'mock failure' }, { status: 502 });
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  });
  const outcomes = await R.splitLayers(endpoint, { source, layers, instruction: '保留描边' }, {
    onEach(id, outcome) { delivered.push([id, outcome]); },
  });
  assert.deepEqual(delivered, layers.map(({ id }, index) => [id, outcomes[index]]));
  assert.deepEqual(outcomes[0], { dataUrl: resizedUrl });
  assert.match(outcomes[1].message, /图层生成失败/u);
  assert.deepEqual(outcomes[2], { dataUrl: resizedUrl });
  assert.deepEqual(frames.map(({ draws }) => draws[0].box), [[0, 0, 4, 3], [0, 0, 4, 3]]);
  for (const [index, job] of calls.entries()) {
    assert.equal(job.layerId, layers[index].id);
    assert.equal(job.variants, 1);
    assert.ok(G.normalizeJob(job));
    for (const text of [layers[index].name, '透明', '补全', '画风', '像素位置', '4 × 3', '保留描边']) assert.ok(job.prompt.includes(text));
    assert.deepEqual(job.references, [{ ...source, role: '角色参考' }]);
    assert.deepEqual(job.output, { width: 4, height: 3, ratio: 'custom', format: 'png', background: 'transparent' });
  }
  delivered.length = calls.length = 0;
  const [unchanged] = await R.splitLayers(endpoint, { source: { ...source, width: 1, height: 1 }, layers: layers.slice(0, 1) });
  assert.deepEqual(unchanged, { dataUrl: pngUrl });
  assert.equal(frames.length, 2);
});

test('abort 取消当前请求并停止提交或回调后续图层', async (t) => {
  const source = { dataUrl: pngUrl, width: 4, height: 3 };
  const layers = [{ id: 'a', name: '背景' }, { id: 'b', name: '主体' }];
  const controller = new AbortController();
  let calls = 0;
  let signal;
  useGlobal(t, 'fetch', (_url, options) => {
    calls += 1;
    signal = options.signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const pending = R.splitLayers(endpoint, { source, layers }, { signal: controller.signal, onEach: () => assert.fail('取消后仍回调') });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError', message: '生成已取消。' });
  await assert.rejects(R.splitLayers(endpoint, { source, layers }, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls, 1);
  assert.equal(signal.aborted, true);
});

test('损坏的拆分输入显示中文错误，且不会提交请求', async (t) => {
  const source = { dataUrl: pngUrl, width: 4, height: 3 };
  let calls = 0;
  useGlobal(t, 'fetch', async () => { calls += 1; throw new Error('Unexpected request'); });
  await assert.rejects(R.splitLayers(endpoint, null), /请选择有效的原图/u);
  await assert.rejects(R.splitLayers(endpoint, { source: { ...source, width: 8193 }, layers: [] }), /原图宽高/u);
  const hole = [{ id: 'a', name: '背景' }];
  hole.length = 2;
  await assert.rejects(R.splitLayers(endpoint, { source, layers: hole }), /图层的编号或名称无效/u);
  await assert.rejects(R.compositeLayers(null, 4, 3), /合成图层数据无效/u);
  assert.equal(calls, 0);
});

test('在浏览器解码还未返回时，abort 也会结束拆分', { timeout: 1000 }, async (t) => {
  const started = Promise.withResolvers();
  const decoded = Promise.withResolvers();
  const frames = useBitmapStubs(t, { decode() { started.resolve(); return decoded.promise; } });
  t.after(() => decoded.resolve());
  const controller = new AbortController();
  let calls = 0;
  useGlobal(t, 'fetch', async () => {
    calls += 1;
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  });
  const pending = R.splitLayers(endpoint, {
    source: { dataUrl: pngUrl, width: 4, height: 3 }, layers: [{ id: 'a', name: '背景' }, { id: 'b', name: '主体' }],
  }, { signal: controller.signal, onEach: () => assert.fail('取消后仍回调') });
  await started.promise;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  decoded.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.deepEqual(frames[0].draws, []);
});

test('合成保持由下到上的绘制顺序，差异比对缩小并考虑透明度', async (t) => {
  const black = 'data:image/png;base64,AAAA';
  const white = 'data:image/png;base64,AAAB';
  const transparentRed = 'data:image/png;base64,AAAC';
  const transparentBlue = 'data:image/png;base64,AAAD';
  const images = new Map([
    [black, { width: 500, height: 250, pixels: [0, 0, 0, 255] }],
    [white, { width: 500, height: 250, pixels: [255, 255, 255, 255] }],
    [transparentRed, { width: 2, height: 1, pixels: [255, 0, 0, 0] }],
    [transparentBlue, { width: 2, height: 1, pixels: [0, 0, 255, 0] }],
  ]);
  const frames = useBitmapStubs(t, { images });
  assert.equal(await R.compositeLayers([{ dataUrl: black }, { dataUrl: white, visible: false }, { dataUrl: null }, { dataUrl: transparentRed }], 4, 3), resizedUrl);
  assert.deepEqual(frames[0].draws.map(({ dataUrl, box }) => [dataUrl, box]), [[black, [0, 0, 4, 3]], [transparentRed, [0, 0, 4, 3]]]);
  assert.equal(await R.layerDiff(black, black), 0);
  assert.equal(await R.layerDiff(white, black), 0.75);
  assert.equal(await R.layerDiff(transparentRed, transparentBlue), 0);
  assert.equal(await R.layerDiff(transparentRed, white), 1);
  assert.deepEqual(frames[1].draws[0].box, [0, 0, 128, 64]);
});

function useDraftStorageStub(t) {
  const records = new Map();
  const local = new Map();
  const control = { records, local, waitForWrites: null };
  useGlobal(t, 'location', new URL('http://mock.invalid/layers.html'));
  useGlobal(t, 'localStorage', {
    getItem: (key) => local.get(key) ?? null,
    setItem: (key, value) => local.set(key, value),
    removeItem: (key) => local.delete(key),
  });
  useGlobal(t, 'indexedDB', { open() {
    const request = { result: {
      close() {},
      transaction(_store, mode) {
        const transaction = {};
        const writes = [];
        transaction.objectStore = () => ({
          get(key) {
            const entry = {};
            queueMicrotask(() => { entry.result = structuredClone(records.get(JSON.stringify(key))); entry.onsuccess(); });
            return entry;
          },
          put(value, key) { writes.push(() => records.set(JSON.stringify(key), structuredClone(value))); },
          delete(key) { writes.push(() => records.delete(JSON.stringify(key))); },
        });
        const wait = mode === 'readwrite' && control.waitForWrites;
        setImmediate(async () => {
          if (wait) await wait;
          writes.forEach((write) => write());
          transaction.oncomplete();
        });
        return transaction;
      },
    } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } });
  return control;
}

test('K1 大图层走 image pack，刷新可恢复已落盘和退出前刚生成的图层', async (t) => {
  const control = useDraftStorageStub(t);
  const big = (letter) => `data:image/png;base64,${letter.repeat(16_000)}`;
  const { state, source, group } = makeGroup({ dataUrl: big('A') });
  const [back, front] = group.layers;
  const storage = await R.openStorage('layers-test');
  const key = 'infinite-canvas-drafts:/layers.html:layers-test';
  G.updateLayer(state, group.id, back.id, { dataUrl: big('B'), status: 'ready', visible: false });
  await storage.save({ state });
  const recordKey = JSON.stringify(key);
  const record = control.records.get(recordKey);
  assert.match(record.body, /"layers":\[\{"id":.*?"dataUrl":"canvas-draft-image:1"/u);
  assert.ok(record.imageRevision);
  assert.deepEqual(control.records.get(JSON.stringify([key, 'images'])), [source.dataUrl, back.dataUrl]);

  const reload = await (await R.openStorage('layers-test')).load();
  assert.deepEqual(G.create(reload.state).nodes[1].layers, [back, front]);

  const held = Promise.withResolvers();
  control.waitForWrites = held.promise;
  t.after(() => held.resolve());
  G.updateLayer(state, group.id, front.id, { dataUrl: big('C'), status: 'ready' });
  G.moveLayer(state, group.id, front.id, 0);
  const leavingSave = storage.save({ state }, { leaving: true });
  assert.equal(control.records.get(recordKey), record);
  const checkpoint = JSON.parse(control.local.get(`${key}\0recovery`));
  assert.equal(checkpoint.imageRevision, record.imageRevision);
  assert.ok(checkpoint.body.includes(front.dataUrl));
  assert.ok(!checkpoint.body.includes(back.dataUrl));
  const restored = G.create((await (await R.openStorage('layers-test')).load()).state);
  assert.deepEqual(restored.nodes[1].layers, [front, back]);
  assert.equal(restored.nodes[0].dataUrl, source.dataUrl);
  assert.equal(restored.edges[0].role, '图层拆分');
  held.resolve();
  await leavingSave;
  assert.equal(control.local.has(`${key}\0recovery`), false);
});

function pixelSandbox(t) {
  const registered = new Map();
  const save = (width, height, pixels) => {
    const dataUrl = `data:image/png;base64,${Buffer.from(`mock canvas ${registered.size}`).toString('base64')}`;
    registered.set(dataUrl, { width, height, pixels: pixels.slice() });
    return dataUrl;
  };
  function image(dataUrl) {
    if (registered.has(dataUrl)) return registered.get(dataUrl);
    const png = Buffer.from(dataUrl.split(',')[1], 'base64');
    assert.equal(png.toString('ascii', 1, 4), 'PNG');
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    assert.equal(png.readUInt8(24), 8);
    assert.equal(png.readUInt8(25), 0, '蒙版以 PNG 灰度通道存储');
    const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      assert.equal(raw[y * (width + 1)], 0);
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4, gray = raw[y * (width + 1) + x + 1];
        pixels.set([gray, gray, gray, 255], offset);
      }
    }
    return { width, height, pixels };
  }
  useGlobal(t, 'fetch', () => assert.fail('像素测试不能发出网络请求'));
  useGlobal(t, 'createImageBitmap', undefined);
  useGlobal(t, 'OffscreenCanvas', undefined);
  useGlobal(t, 'Image', class {
    set src(dataUrl) {
      const { width, height, pixels } = image(dataUrl);
      this.naturalWidth = width;
      this.naturalHeight = height;
      this.pixels = pixels;
      queueMicrotask(() => this.onload?.());
    }
    async decode() {}
  });
  useGlobal(t, 'FileReader', class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then((bytes) => {
        this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
        this.onload();
      });
    }
  });
  useGlobal(t, 'document', { createElement: () => {
    let pixels;
    const canvas = {
      toDataURL: () => save(canvas.width, canvas.height, pixels),
      getContext: () => ({
        canvas,
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        getImageData: () => ({ data: pixels.slice() }),
        putImageData: ({ data }) => { pixels = data.slice(); },
        fillRect(x, y, width, height) {
          assert.equal(this.fillStyle, '#ffffff');
          pixels ??= new Uint8ClampedArray(canvas.width * canvas.height * 4);
          for (let row = y; row < y + height; row += 1) {
            const start = (row * canvas.width + x) * 4;
            pixels.fill(255, start, start + width * 4);
          }
        },
        drawImage(bitmap, ...rect) {
          const [sx, sy, sw, sh, dx, dy, width, height] = rect.length === 4
            ? [0, 0, bitmap.naturalWidth, bitmap.naturalHeight, ...rect] : rect;
          pixels ??= new Uint8ClampedArray(canvas.width * canvas.height * 4);
          for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
            const from = (Math.floor(sy + (y + 0.5) * sh / height) * bitmap.naturalWidth
              + Math.floor(sx + (x + 0.5) * sw / width)) * 4;
            const to = ((y + dy) * canvas.width + x + dx) * 4, alpha = bitmap.pixels[from + 3] / 255;
            if (!alpha) continue;
            const under = pixels[to + 3] * (1 - alpha) / 255, total = alpha + under;
            for (let c = 0; c < 3; c += 1) {
              pixels[to + c] = Math.round((bitmap.pixels[from + c] * alpha + pixels[to + c] * under) / total);
            }
            pixels[to + 3] = Math.round(total * 255);
          }
        },
      }),
    };
    return canvas;
  } });
  const raster = (width, height, color) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      pixels.set(color(x, y), 4 * (y * width + x));
    }
    return { width, height, dataUrl: save(width, height, pixels) };
  };
  const at = (dataUrl, x, y) => {
    const { width, pixels } = image(dataUrl);
    return Array.from(pixels.subarray(4 * (y * width + x), 4 * (y * width + x + 1)));
  };
  return { image, raster, at };
}

function maskFixture(width, height, value) {
  const result = R.emptyLabelMap(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) result[y * width + x] = value(x, y);
  return result;
}

const parts = [
  { id: 'back', name: '后发', index: 7, color: '#f43643' },
  { id: 'mid', name: '脸', index: 2, color: '#24d65a' },
  { id: 'front', name: '前发', index: 4, color: '#3273ff' },
];

const rgba = (hex) => [...[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)), 255];

test('部位图只请求一次 execute，为人物预设逐项提交定义、边界和纯白底要求', async (t) => {
  const { raster } = pixelSandbox(t);
  const source = raster(5, 4, () => [255, 255, 255, 255]);
  const portrait = G.layerPresets.portrait.map((name, i) => ({ id: String(i), name, index: i + 1 }));
  const definingTerms = [/肩背/u, /躯干.*两条腿/u, /袖子.*袜子.*鞋子/u, /上臂.*手掌.*手指/u,
    /发际线.*两耳.*排除头发/u, /眼白.*排除单列的虹膜/u, /虹膜.*瞳孔/u, /细窄的眉尾/u, /上下唇.*牙齿/u,
    /刘海.*皮肤归脸/u, /眼镜.*耳饰/u, /翅膀.*尾巴.*角/u];
  let calls = 0;
  assert.equal(await R.requestPartMap(endpoint, { source, parts: portrait }, {
    execute: async (url, job) => {
      calls += 1;
      assert.equal(url, endpoint);
      assert.equal(job.references[0].dataUrl, source.dataUrl);
      assert.deepEqual([job.output.width, job.output.height, job.output.background], [5, 4, 'opaque']);
      for (const [i, { name }] of portrait.entries()) {
        assert.ok(job.prompt.includes(`${name} = ${G.partColors[i]}`));
        const definition = job.prompt.split('\n').find((line) => line.startsWith(`${name}：`));
        assert.match(definition, definingTerms[i]);
      }
      assert.match(job.prompt, /背景.*纯白 #ffffff/u);
      assert.match(job.prompt, /纯平涂.*无描边、无阴影.*保持原图构图.*禁止移动、缩放、裁切/u);
      return source;
    },
  }), source.dataUrl);
  assert.equal(calls, 1);
});

test('默认 12 色图例的最小 CIEDE2000 距离及对常见肤发色的避让', async (t) => {
  const { raster } = pixelSandbox(t);
  const { state, source } = makeGroup();
  const group = G.addLayerGroup(state, source.id, { preset: 'portrait' });
  const colors = group.parts.map(({ color }) => color);
  assert.deepEqual(colors, G.partColors);
  assert.equal(new Set(colors).size, 12);
  const references = ['#ffffff', '#000000', '#242029', '#51352e', '#754b38', '#b18457', '#8b5140',
    '#c18a6c', '#e1a887', '#f6c7a3', '#ffe0ca', '#ffecd9', '#ac8a53'];
  const labelMap = maskFixture(6, 4, (x) => x < 3 ? 1 : 2);
  const fillMask = maskFixture(6, 4, (x) => x >= 3 ? 255 : 0);
  const measure = async (from, to) => {
    const source = raster(6, 4, (x) => x < 3 ? rgba(from) : [100, 100, 100, 255]);
    const layer = raster(6, 4, (x) => x < 3 ? [0, 0, 0, 0] : rgba(to));
    return (await R.layerMetrics({ source, labelMap, fillMask, partIndex: 1, layerDataUrl: layer.dataUrl })).deltaE;
  };
  const pairs = [], reserved = [];
  for (const [i, color] of colors.entries()) {
    for (const other of colors.slice(i + 1)) pairs.push(await measure(color, other));
    for (const other of references) reserved.push(await measure(color, other));
  }
  assert.ok(Math.min(...pairs) >= 26.5, `图例最小 ΔE = ${Math.min(...pairs)}`);
  assert.ok(Math.min(...reserved) >= 25, `避让最小 ΔE = ${Math.min(...reserved)}`);
});

test('decodePartMap 量化图例，校正平移、缩放并把噪声吸附到原图边界', async (t) => {
  const { raster } = pixelSandbox(t);
  const width = 72, height = 56;
  const label = (x, y) => {
    if (x >= 13 && x < 32 && y >= 8 && y < 45) return 7;
    if (x >= 32 && x < 56 && y >= 15 && y < 40) return 2;
    if (x >= 13 && x < 27 && y >= 45 && y < 50) return 4;
    return 0;
  };
  const sourceColor = { 0: [249, 249, 246, 255], 7: [48, 43, 55, 255], 2: [201, 152, 126, 255], 4: [78, 118, 178, 255] };
  const palette = { 0: [6, 5, 4, 255], 7: [232, 66, 69, 255], 2: [43, 207, 90, 255], 4: [52, 120, 240, 255] };
  const source = raster(width, height, (x, y) => sourceColor[label(x, y)]);
  const moved = raster(width, height, (x, y) => {
    const a = (x + 0.5 - width / 2 - 5) / 1.14 + width / 2;
    const b = (y + 0.5 - height / 2 + 3) / 1.14 + height / 2;
    const index = label(Math.floor(a), Math.floor(b));
    if ((x * 19 + y * 13) % 151 === 0) return palette[index === 7 ? 2 : 7];
    return palette[index];
  });
  const expected = maskFixture(width, height, label);
  const decoded = await R.decodePartMap(moved.dataUrl, source, parts);
  assert.deepEqual(decoded, expected);
  const blocks = await R.superpixels(source);
  assert.equal((await R.superpixels(source)).segments, blocks.segments);
  assert.notEqual(blocks.segments[22 * width + 31], blocks.segments[22 * width + 32]);
  assert.ok(blocks.count > 3);
  assert.deepEqual(await R.decodeLabelMap(await R.encodeLabelMap(decoded)), expected);
  assert.deepEqual(await R.decodeFillMask(await R.encodeFillMask(maskFixture(3, 1, (x) => x))),
    Uint8Array.of(0, 255, 255));
});

test('分区清理按连通域外缘多数票回填，并保留小于原图超像素的五官', async (t) => {
  const { raster } = pixelSandbox(t);
  const width = 32, height = 24;
  const anatomy = [
    { id: 'face', name: '脸', index: 2 },
    { id: 'hair', name: '后发', index: 7 },
    { id: 'eye', name: '左眼白', index: 12 },
    { id: 'body', name: '身体', index: 20 },
  ].map((part, i) => ({ ...part, color: G.partColors[i] }));
  function label(x, y) {
    if (x < 3 || x >= 28 || y < 3 || y >= 20) return x === 2 && y === 10 ? 7 : 0;
    if (x === 14 && (y === 8 || y === 9)) return 7;
    if (x === 9 && y === 6) return 12;
    if (y === 12 && x >= 9 && x <= 11) return 12;
    return x < 15 ? 2 : 20;
  }
  const mapColors = { 0: '#ffffff', ...Object.fromEntries(anatomy.map(({ index, color }) => [index, color])) };
  const originalColors = { 0: '#ffffff', 2: '#ebae98', 7: '#24202b', 20: '#7f3b28' };
  const source = raster(width, height, (x, y) => rgba(originalColors[label(x, y) === 12 ? 2 : label(x, y)]));
  const model = raster(width, height, (x, y) => rgba(mapColors[label(x, y)]));
  const raw = await R.decodePartMap(model.dataUrl, source, anatomy, { minComponentArea: 0 });
  assert.deepEqual(raw, maskFixture(width, height, label));
  const defaults = await R.decodePartMap(model.dataUrl, source, anatomy);
  assert.equal(defaults[8 * width + 14], 7, '等于阈值的部位保留');
  assert.equal(defaults[6 * width + 9], 2, '单像素五官噪点由脸回填');
  assert.equal(defaults[10 * width + 2], 0, '靠近白底的碎点由背景回填');
  const cleaned = await R.decodePartMap(model.dataUrl, source, anatomy, { minComponentArea: 3 });
  assert.deepEqual(cleaned, maskFixture(width, height, (x, y) => {
    const index = label(x, y);
    if (x === 2) return 0;
    if (index === 7 || (index === 12 && y === 6)) return 2;
    return index;
  }));
  assert.equal(cleaned.segments, raw.segments);
});

test('锚点位于最大连通域，C 形缺口和较小孤岛均不会成为锚点', () => {
  const width = 19, height = 14;
  const cShape = (x, y) => x >= 0 && x < 10 && y >= 1 && y < 12 && (x < 3 || y < 4 || y >= 9);
  const island = (x, y) => x >= 12 && x < 18 && y >= 2 && y < 8;
  const labelMap = maskFixture(width, height, (x, y) => cShape(x, y) || island(x, y) ? 7 : x === 18 && y === 13 ? 2 : 0);
  const [anchor, dot, absent] = R.partAnchors(labelMap, parts);
  assert.equal(anchor.partId, 'back');
  assert.equal(anchor.index, 7);
  assert.equal(anchor.area, labelMap.filter((n) => n === 7).length);
  assert.deepEqual(anchor.bbox, { x: 0, y: 1, width: 18, height: 11 });
  assert.ok(cShape(anchor.x, anchor.y));
  assert.equal(labelMap[anchor.y * width + anchor.x], 7);
  assert.equal(labelMap[6 * width + 4], 0, 'C 形中心在缺口中');
  const distanceFromOutside = (inside) => {
    const outside = [];
    for (let y = -1; y <= height; y += 1) for (let x = -1; x <= width; x += 1) if (!inside(x, y)) outside.push([x, y]);
    return (x, y) => Math.min(...outside.map(([a, b]) => (x - a) ** 2 + (y - b) ** 2));
  };
  const distance = distanceFromOutside(cShape);
  const best = Math.max(...Array.from(labelMap, (_, i) => cShape(i % width, Math.floor(i / width))
    ? distance(i % width, Math.floor(i / width)) : 0));
  assert.equal(distance(anchor.x, anchor.y), best);
  assert.ok(distanceFromOutside(island)(14, 4) > best, '较小的孤岛有更深的内部点');
  assert.deepEqual(dot, { partId: 'mid', index: 2, x: 18, y: 13, area: 1, bbox: { x: 18, y: 13, width: 1, height: 1 } });
  assert.equal(absent, null);
  const full = R.partAnchors(maskFixture(5, 5, () => 7), parts)[0];
  assert.deepEqual([full.x, full.y], [2, 2], '全幅部位将画布边缘视为边界');
});

test('免补画建议使用两个严格面积阈值、五官前发配饰规则及空填补区', () => {
  const names = ['身体', '衣服', '脸', '后发', '手臂', '左眼白', '瞳孔', '右眉毛', '嘴', '刘海', '耳饰', '翅膀'];
  const anatomy = names.map((name, i) => ({ id: `p${i}`, index: i + 1, name }));
  const labelMap = maskFixture(100, 100, (x, y) => y < 10 ? 1 : y < 11 ? 2 : y < 12 ? 3 : y < 22 ? 4 : 0);
  const fillAreas = [29, 4, 5, 30, 40, 40, 40, 40, 40, 40, 40];
  const fillMasks = Object.fromEntries(fillAreas.map((area, i) => [`p${i}`, maskFixture(100, 100,
    (x, y) => y === 50 && x < area ? 255 : 0)]));
  assert.deepEqual(R.suggestNoFill(labelMap, anatomy, fillMasks),
    ['p0', 'p1', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11']);
  assert.throws(() => R.suggestNoFill(labelMap, anatomy, { p0: new Uint8Array(5000) }), /同尺寸/u);
  assert.deepEqual(R.suggestNoFill(labelMap, [], {}), []);
});

test('脸部复识别经确认才请求，将放大的脸与五官映回原位并保护其他部位', async (t) => {
  const { raster, at } = pixelSandbox(t);
  const source = raster(24, 18, (x, y) => [244 + x % 6, 244 + y % 5, 247, 255]);
  const names = ['脸', '后发', '眼白', '眉毛', '嘴', '衣服'];
  const anatomy = names.map((name, i) => ({ id: String(i), index: i + 1, name, color: G.partColors[i] }));
  const first = maskFixture(24, 18, (x, y) => {
    if (x === 5 && y === 4) return 4;
    if (x === 11 && y === 7) return 3;
    if (x === 11 && y === 8) return 5;
    if (x === 7 && y === 9) return 6;
    if (x >= 8 && x <= 13 && y >= 5 && y <= 9) return 1;
    return x < 18 && y < 15 ? 2 : 0;
  });
  const snapshot = first.slice();
  const { dataUrl } = raster(24, 18, (x, y) => rgba(anatomy[first[y * 24 + x] - 1]?.color ?? '#ffffff'));
  let calls = 0;
  const options = { execute: async (url, job) => {
    assert.equal(url, endpoint);
    calls += 1;
    if (calls === 1) return { dataUrl };
    assert.equal(calls, 2);
    const crop = job.references[0];
    assert.deepEqual([crop.width, crop.height, job.output.width, job.output.height], [60, 60, 60, 60]);
    assert.deepEqual(at(crop.dataUrl, 0, 5), [255, 255, 255, 255]);
    assert.deepEqual(at(crop.dataUrl, 0, 6), at(source.dataUrl, 2, 1));
    assert.deepEqual(at(crop.dataUrl, 59, 53), at(source.dataUrl, 16, 12));
    assert.match(job.prompt, /只标注这张放大裁片.*头发.*填纯白/u);
    assert.ok(!job.prompt.includes('后发 =') && !job.prompt.includes('衣服 ='));
    return raster(60, 60, (a, b) => {
      if (b < 6 || b >= 54) return rgba('#ffffff');
      const x = 2 + Math.floor(a / 4), y = 1 + Math.floor((b - 6) / 4);
      if (x >= 6 && x <= 7 && y === 6) return rgba(anatomy[2].color);
      if (x >= 6 && x <= 13 && y >= 5 && y <= 9) return rgba(anatomy[0].color);
      return rgba('#ffffff');
    });
  } };
  await R.decodePartMap(await R.requestPartMap(endpoint, { source, parts: anatomy }, options), source, anatomy);
  assert.equal(calls, 1, '整图识别及解码没有自动请求脸部');
  const request = { source, parts: anatomy, labelMap: first, modelSize: 60 };
  await assert.rejects(R.requestFacePartMap(endpoint, request, options), /请先确认/u);
  await assert.rejects(R.requestFacePartMap(endpoint, { ...request, confirmed: true,
    labelMap: R.emptyLabelMap(24, 18) }, options), /没有标出脸或五官/u);
  await assert.rejects(R.requestFacePartMap(endpoint, { ...request, confirmed: true },
    { ...options, signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(calls, 1);
  const merged = await R.requestFacePartMap(endpoint, { ...request, confirmed: true }, options);
  assert.equal(calls, 2);
  assert.deepEqual(first, snapshot, '合并不修改第一遍蒙版');
  assert.deepEqual(merged, maskFixture(24, 18, (x, y) => {
    if (x >= 6 && x <= 7 && y === 6) return 3;
    if (x >= 6 && x <= 13 && y >= 5 && y <= 9 && !(x === 7 && y === 9) && !(x === 11 && y === 8)) return 1;
    return first[y * 24 + x];
  }));
});

test('画笔、橡皮和点块不修改旧蒙版，填补建议只含欧氏半径内的上层部位', async (t) => {
  const { raster } = pixelSandbox(t);
  const source = raster(12, 10, (x) => x < 5 ? [0, 0, 0, 255] : [255, 255, 255, 255]);
  const { segments } = await R.superpixels(source);
  const original = R.emptyLabelMap(12, 10, segments);
  const stroke = R.paintLabel(original, { mode: 'brush', points: [[2, 2], { x: 9, y: 2 }], radius: 1, index: 2 });
  assert.equal(original[2 * 12 + 5], 0);
  assert.deepEqual(Array.from(stroke.slice(26, 34)), Array(8).fill(2));
  const erased = R.paintLabel(stroke, { mode: 'erase', points: [[5, 2]], radius: 1 });
  assert.equal(erased[2 * 12 + 5], 0);
  assert.equal(erased[2 * 12 + 7], 2);
  const block = R.paintLabel(erased, { mode: 'segment', segmentId: segments[0], index: 7 });
  for (let i = 0; i < segments.length; i += 1) assert.equal(block[i], segments[i] === segments[0] ? 7 : erased[i]);
  const labelMap = maskFixture(12, 10, (x, y) => x === 3 && y === 4 ? 2 : x > 3 ? 4 : x < 3 ? 7 : 0);
  const fill = R.suggestFillMask(labelMap, parts, 2, { radius: 2 });
  assert.deepEqual(fill, maskFixture(12, 10, (x, y) => x > 3 && (x - 3) ** 2 + (y - 4) ** 2 <= 4 ? 255 : 0));
  assert.deepEqual(R.suggestFillMask(labelMap, parts, 4, { radius: 20 }), R.emptyLabelMap(12, 10));
});

test('cutLayer 保留每个选中原像素的 RGBA，未选区域透明', async (t) => {
  const { raster, at } = pixelSandbox(t);
  const source = raster(8, 6, (x, y) => [80 + x, 40 + y, 105, x > 5 ? 95 : 255]);
  const labelMap = maskFixture(8, 6, (x, y) => (x + y) % 2 ? 2 : 0);
  const cut = await R.cutLayer(source, labelMap, 2);
  for (let y = 0; y < 6; y += 1) for (let x = 0; x < 8; x += 1) {
    assert.deepEqual(at(cut, x, y), (x + y) % 2 ? at(source.dataUrl, x, y) : [0, 0, 0, 0]);
  }
});

function flatSplit(raster, transparent = false) {
  const width = 32, height = 24;
  const labelMap = maskFixture(width, height, (x) => x < 2 ? 0 : x < 12 ? 7 : x < 22 ? 2 : 4);
  const colors = { 0: [47, 56, 83, 255], 7: [135, 76, 84, 255], 2: [180, 151, 122, 255], 4: [43, 59, 129, 255] };
  const source = raster(width, height, (x, y) => {
    const rgba = colors[labelMap[y * width + x]];
    return transparent && x === 22 && y === 3 ? [...rgba.slice(0, 3), 125] : rgba;
  });
  const fillMasks = {
    back: maskFixture(width, height, (x) => x >= 12 && x < 16 ? 255 : 0),
    mid: maskFixture(width, height, (x) => x >= 22 && x < 26 ? 255 : 0),
    front: maskFixture(width, height, () => 255),
  };
  return { source, labelMap, parts, fillMasks, colors, width, height };
}

test('按蒙版逐层补画且无补画层零次调用，其他在底层，叠回原图逐像素一致', async (t) => {
  const { raster, at, image } = pixelSandbox(t);
  const { source, labelMap, fillMasks, colors, width, height } = flatSplit(raster, true);
  const calls = [], delivered = [];
  const results = await R.splitByMasks({ source, labelMap, parts, fillMasks, noFill: ['front'] }, {
    onEach: (id, outcome) => delivered.push([id, outcome]),
    onRetry: () => assert.fail('相同颜色不需要重试'),
    repaintImage: async (job) => {
      const name = job.prompt.includes('后发') ? 'back' : 'mid';
      calls.push(name);
      const key = job.layerRepaint.keyColor.match(/[a-f0-9]{2}/gu).map((byte) => parseInt(byte, 16));
      assert.deepEqual(at(job.source.dataUrl, 0, 0), [...key, 255]);
      assert.deepEqual(at(job.source.dataUrl, name === 'back' ? 10 : 20, 4), colors[name === 'back' ? 7 : 2]);
      assert.equal(at(job.mask.dataUrl, 22, 3)[0], 0, '半透明上层下不能补入不透明像素');
      return raster(width, height, (x, y) => at(job.mask.dataUrl, x, y)[0] ? colors[name === 'back' ? 7 : 2] : [...key, 255]);
    },
  });
  assert.deepEqual(calls, ['back', 'mid']);
  assert.deepEqual(delivered.map(([id]) => id), ['other', 'back', 'mid', 'front']);
  assert.deepEqual(delivered.map(([, outcome]) => outcome), results);
  assert.deepEqual(at(results[0].dataUrl, 0, 0), colors[0]);
  assert.deepEqual(at(results[0].dataUrl, 10, 0), [0, 0, 0, 0]);
  assert.deepEqual(at(results[1].dataUrl, 13, 10), colors[7]);
  assert.deepEqual(at(results[3].dataUrl, 22, 3), at(source.dataUrl, 22, 3));
  const composite = await R.compositeLayers(results, width, height);
  assert.deepEqual(image(composite).pixels, image(source.dataUrl).pixels);
});

test('按蒙版拆分隔离单层重绘错误和无效蒙版，支持立即取消及选择性重跑', async (t) => {
  const { raster } = pixelSandbox(t);
  const request = flatSplit(raster);
  const seen = [];
  const results = await R.splitByMasks({ ...request, fillMasks: { ...request.fillMasks, mid: '错误蒙版' } }, {
    repaintImage: async () => { throw new Error('mock error'); },
    onEach: (id) => seen.push(id),
  });
  assert.deepEqual(seen, ['other', 'back', 'mid', 'front']);
  assert.match(results[1].message, /图层补画失败/u);
  assert.match(results[2].message, /蒙版/u);
  assert.ok(results[3].dataUrl);
  const entered = Promise.withResolvers();
  const controller = new AbortController();
  let calls = 0;
  const cancelled = [];
  const pending = R.splitByMasks(request, {
    signal: controller.signal,
    repaintImage: (_job, { signal }) => {
      calls += 1;
      assert.equal(signal, controller.signal);
      entered.resolve();
      return new Promise(() => {});
    },
    onEach: (id) => cancelled.push(id),
  });
  await entered.promise;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls, 1);
  assert.deepEqual(cancelled, ['other']);
  const changed = [];
  await R.splitByMasks({ ...request, only: ['mid'] }, {
    repaintImage: async () => { throw new Error('模拟重新执行中途失败'); },
    onEach: (id) => changed.push(id),
  });
  assert.deepEqual(changed, ['other', 'mid']);
});

test('Lab 接缝校正消除偏色、偏亮和低对比度，指标可独立重算', async (t) => {
  const { raster, at } = pixelSandbox(t);
  const width = 64, height = 56;
  const color = (x) => {
    const tone = [0, 20, 43, 70, 105, 125, 156, 165][Math.floor(x / 8)];
    return [55 + tone, 40 + tone, 48 + tone, 255];
  };
  const source = raster(width, height, (x, y) => y < 28 ? color(x) : [12, 160, 121, 255]);
  const labelMap = maskFixture(width, height, (_x, y) => y < 28 ? 7 : 2);
  const fillMask = maskFixture(width, height, (_x, y) => y >= 28 ? 255 : 0);
  const baseline = raster(width, height, (x) => color(x));
  const changed = await R.adjustLayer(baseline.dataUrl, { brightness: 18, contrast: -17, hue: 18, saturation: -12 });
  let calls = 0;
  const results = await R.splitByMasks({ source, labelMap, parts: parts.slice(0, 2), fillMasks: { back: fillMask } }, {
    repaintImage: async () => { calls += 1; return { dataUrl: changed }; },
  });
  const layer = results[1];
  assert.equal(calls, 1);
  const before = await R.layerMetrics({ source, labelMap, partIndex: 7, fillMask, layerDataUrl: layer.rawDataUrl });
  const after = await R.layerMetrics({ source, labelMap, partIndex: 7, fillMask, layerDataUrl: layer.dataUrl });
  assert.ok(before.deltaE > 5, JSON.stringify(before));
  assert.ok(after.deltaE <= 3, JSON.stringify(after));
  assert.ok(Math.abs(after.lightness) < Math.abs(before.lightness));
  // Contrast: the raw fill is too flat (0.84). The D5 texture stage scales the 8px tone steps up as if they were grain
  // (k ≈ 1.35; without D5 every version lands at 1.01), so the result may overshoot slightly on the other side.
  // What is asserted: within the limits, and the color stages do not add contrast on top of the global stage.
  const { contrastMin, contrastMax } = R.alignmentLimits;
  assert.ok(after.contrast >= contrastMin && after.contrast <= contrastMax, JSON.stringify(after));
  assert.ok(Math.abs(after.contrast - 1) <= Math.abs(layer.stages.global.contrast - 1) + 1e-9, JSON.stringify(layer.stages.global));
  assert.deepEqual(after, layer.metrics);
  assert.deepEqual(at(layer.dataUrl, 17, 5), color(17));
  assert.notEqual(layer.rawDataUrl, layer.dataUrl);
});

test('白底反解 alpha 去白边，键色抠出软边并匹配边缘宽度，叠回白底原图', async (t) => {
  const { raster, at, image } = pixelSandbox(t);
  const width = 56, height = 54;
  const fg = [155, 72, 61], white = [255, 255, 255];
  const mix = (bg, alpha) => [...fg.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha))), 255];
  const coverage = [0.2, 0.5, 0.8, 1];
  const labelMap = maskFixture(width, height, (x, y) => y < 27 ? (x >= 10 && x < 46 ? 7 : 0) : 2);
  const fillMask = maskFixture(width, height, (_x, y) => y >= 27 ? 255 : 0);
  const source = raster(width, height, (x, y) => {
    if (y >= 27) return [111, 160, 151, 255];
    const distance = Math.min(x - 10, 45 - x);
    return distance < 0 ? [...white, 255] : mix(white, coverage[Math.min(3, distance)]);
  });
  let calls = 0;
  const mockRepaint = async ({ layerRepaint }) => {
    calls += 1;
    const key = layerRepaint.keyColor.match(/[a-f0-9]{2}/gu).map((byte) => parseInt(byte, 16));
    return raster(width, height, (x, y) => {
      const dist = Math.min(x - 10, 45 - x);
      return y >= 27 && dist >= 0 ? mix(key, dist === 0 ? 0.55 : 1) : [...key, 255];
    });
  };
  const layers = await R.splitByMasks({ source, labelMap, parts: parts.slice(0, 2), fillMasks: { back: fillMask } },
    { repaintImage: mockRepaint });
  assert.equal(calls, 1, JSON.stringify(layers[1].metrics));
  const layer = layers[1], whiteEdge = at(layer.dataUrl, 11, 12);
  assert.ok(whiteEdge[3] >= 118 && whiteEdge[3] <= 140, whiteEdge);
  assert.ok(whiteEdge.slice(0, 3).every((v, c) => Math.abs(v - fg[c]) <= 5), whiteEdge);
  const keyEdge = at(layer.dataUrl, 10, 45);
  assert.ok(keyEdge[3] > 0 && keyEdge[3] < 255, keyEdge);
  assert.ok(keyEdge.slice(0, 3).every((v, c) => Math.abs(v - fg[c]) <= 5), keyEdge);
  assert.ok(Math.abs(layer.metrics.edgeWidthRatio - 1) <= 0.25, JSON.stringify(layer.metrics));
  const composite = await R.compositeLayers(layers, width, height);
  assert.deepEqual(image(composite).pixels, image(source.dataUrl).pixels);
  const directlyFilled = await R.fillLayer({ source, labelMap, partIndex: 7, fillMask, name: '后发' }, { repaintImage: mockRepaint });
  assert.equal(calls, 2);
  assert.deepEqual(image(directlyFilled).pixels, image(layer.dataUrl).pixels);
});

test('小选区裁片保留坐标，补画首行缺口与原图 alpha 接合', async (t) => {
  const { raster, at, image } = pixelSandbox(t);
  const width = 128, height = 120;
  const skin = [167, 111, 98, 255], hair = [90, 72, 112, 255], background = [245, 247, 250, 255];
  const labelMap = maskFixture(width, height, (x, y) => x < 55 || x > 72 || y < 49 || y > 70 ? 0 : y < 60 ? 7 : 2);
  const source = raster(width, height, (x, y) => ({ 0: background, 7: hair, 2: skin })[labelMap[y * width + x]]);
  const fillMask = maskFixture(width, height, (x, y) => x >= 55 && x <= 72 && y >= 60 && y <= 70 ? 255 : 0);
  const layers = await R.splitByMasks({ source, labelMap, parts: parts.slice(0, 2), fillMasks: { back: fillMask } }, {
    repaintImage: async ({ layerRepaint }) => {
      const key = layerRepaint.keyColor.match(/[a-f0-9]{2}/gu).map((byte) => parseInt(byte, 16));
      return raster(width, height, (x, y) => y !== 60 && fillMask[y * width + x] ? hair : [...key, 255]);
    },
  });
  assert.deepEqual(at(layers[1].rawDataUrl, 63, 60), [0, 0, 0, 0]);
  assert.deepEqual(at(layers[1].dataUrl, 63, 60), hair);
  assert.deepEqual(at(layers[1].dataUrl, 63, 70), hair);
  assert.deepEqual(at(layers[1].dataUrl, 63, 71), [0, 0, 0, 0]);
  assert.deepEqual(image(await R.compositeLayers(layers, width, height)).pixels, image(source.dataUrl).pixels);
});

test('质量超阈值先通知再自动重试一次，仍超阈值时保留结果和中文提示', async (t) => {
  const { raster } = pixelSandbox(t);
  const request = flatSplit(raster);
  const bad = raster(request.width, request.height, () => [2, 2, 2, 255]);
  const events = [];
  const layers = await R.splitByMasks({ ...request, noFill: ['mid', 'front'] }, {
    repaintImage: async () => { events.push('请求'); return bad; },
    onRetry: (id, metrics) => { assert.ok(metrics.deltaE > 5); events.push(`重试-${id}`); },
    onAttempt: (id, attempt) => events.push(`${id}-${attempt}`),
  });
  assert.deepEqual(events, ['back-1', '请求', '重试-back', 'back-2', '请求']);
  assert.equal(layers[1].attempts, 2);
  assert.equal(layers[1].alignmentWarning, '颜色未对齐');
  assert.ok(layers[1].dataUrl);
  let calls = 0;
  const acceptable = raster(request.width, request.height, () => request.colors[7]);
  const recovered = await R.splitByMasks({ ...request, noFill: ['mid', 'front'] }, {
    repaintImage: async () => ++calls === 1 ? bad : acceptable,
  });
  assert.equal(calls, 2);
  assert.equal(recovered[1].attempts, 2);
  assert.equal(recovered[1].alignmentWarning, '');
  assert.ok(recovered[1].metrics.deltaE <= 3);
});

test('adjustLayer 的明度、对比度、色相、饱和度和羽化按滑条方向变化，零值返回原图', async (t) => {
  const { raster, at } = pixelSandbox(t);
  const source = raster(21, 7, (x) => x < 6 ? [50, 50, 50, 255] : x < 11
    ? [208, 208, 208, 255] : x < 16 ? [164, 107, 113, 255] : [0, 0, 0, 0]).dataUrl;
  const values = async (parameter, ranges, metric) => {
    const result = [];
    for (const value of ranges) result.push(metric(await R.adjustLayer(source, { [parameter]: value })));
    return result;
  };
  const ordered = (results) => assert.ok(results[0] < results[1] && results[1] < results[2], results.join(', '));
  const hue = ([r, g, b]) => Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b);
  const chroma = (rgb) => Math.max(...rgb.slice(0, 3)) - Math.min(...rgb.slice(0, 3));
  ordered(await values('brightness', [-12, 0, 12], (url) => at(url, 3, 3)[0]));
  ordered(await values('contrast', [-20, 0, 20], (url) => at(url, 8, 3)[0] - at(url, 3, 3)[0]));
  ordered(await values('hue', [-10, 0, 10], (url) => hue(at(url, 13, 3))));
  ordered(await values('saturation', [-30, 0, 30], (url) => chroma(at(url, 13, 3))));
  ordered(await values('feather', [0, 1, 3], (url) => at(url, 16, 3)[3]));
  assert.equal(await R.adjustLayer(source, { brightness: 0, contrast: 0, hue: 0, saturation: 0, feather: 0 }), source);
});

test('蒙版阶段、填补掩码、图层指标与对齐前 PNG 随草稿、撤销和粘贴恢复', async (t) => {
  useDraftStorageStub(t);
  pixelSandbox(t);
  const { state, group } = makeGroup();
  const [back, front] = group.parts;
  group.parts = [...group.parts];
  const labels = maskFixture(4, 3, (x) => x < 2 ? back.index : front.index);
  assert.deepEqual(R.suggestFillMask(Uint8Array.from(labels), group.parts, back.index, { radius: 1 }),
    maskFixture(4, 3, (x) => x === 2 ? 255 : 0));
  const labelMap = await R.encodeLabelMap(labels);
  const fillMask = await R.encodeFillMask(maskFixture(4, 3, (x) => x === 2 ? 255 : 0));
  G.setPartLabel(state, group.id, { labelMap, fillMasks: { [back.id]: fillMask }, noFill: [front.id], stage: 'done' });
  const patch = { dataUrl: pngUrl, rawDataUrl: resizedUrl, status: 'ready', attempts: 1,
    metrics: { deltaE: 1, lightness: 0.2, contrast: 0.96, edgeWidthRatio: null }, alignmentWarning: '' };
  G.updateLayer(state, group.id, back.id, patch);
  assert.deepEqual(group.layers.map(({ id }) => id), [G.otherLayerId, back.id, front.id]);
  const storage = await R.openStorage('mask-draft-test');
  await storage.save({ state });
  const fromStorage = G.create((await storage.load()).state).nodes[1];
  assert.deepEqual(fromStorage, group);
  assert.deepEqual(await R.decodeLabelMap(fromStorage.labelMap), labels);
  assert.deepEqual(await R.decodeFillMask(fromStorage.fillMasks[back.id]), maskFixture(4, 3, (x) => x === 2 ? 255 : 0));
  const [pastedId] = G.pasteNodes(state, G.copyNodes(state, [group.id]), { x: 40, y: 10 });
  const pasted = state.nodes.find(({ id }) => id === pastedId);
  assert.deepEqual(pasted.parts, group.parts);
  assert.notEqual(pasted.parts, group.parts);
  assert.deepEqual(pasted.layers, group.layers);

  const history = G.createHistory();
  history.record(state);
  const added = G.addPart(state, group.id, '配饰');
  G.renamePart(state, group.id, added.id, '耳饰');
  assert.throws(() => G.mergeParts(state, group.id, front.id, back.id), /重新分配/u);
  const merged = await R.encodeLabelMap(R.remapLabels(labels, { [front.index]: back.index }));
  G.mergeParts(state, group.id, [front.id], back.id, merged);
  assert.deepEqual(group.parts.map(({ name }) => name), [back.name, '耳饰']);
  assert.deepEqual(group.noFill, []);
  assert.deepEqual(group.fillMasks, {});
  assert.equal(group.layers.find(({ id }) => id === back.id).dataUrl, null);
  G.removePart(state, group.id, added.id, merged);
  assert.equal(group.parts.length, 1);
  assert.ok(history.undo(state));
  assert.equal(group.labelMap, labelMap);
  assert.deepEqual(group.layers, fromStorage.layers);
  assert.ok(history.redo(state));
  assert.equal(group.labelMap, merged);
  assert.deepEqual(await R.decodeLabelMap(group.labelMap), maskFixture(4, 3, () => back.index));
});
