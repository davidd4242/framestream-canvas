import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Script } from 'node:vm';
import { test } from 'node:test';

import './graph.js';
import './runtime.js';

const graph = globalThis.CanvasGraph;
const runtime = globalThis.CanvasRuntime;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=', 'base64');
const dataUrl = `data:image/png;base64,${png.toString('base64')}`;

function makeState() {
  const state = graph.create({ title: '验收', view: { x: -100, y: 140, scale: 0.5 } });
  const first = graph.addNode(state, 'reference', { name: '参考', dataUrl, width: 1, height: 1 });
  const second = graph.addNode(state, 'reference', { name: '参考', dataUrl, width: 1, height: 1 });
  const ignored = graph.addNode(state, 'reference', { name: '未连接', dataUrl });
  const missing = graph.addNode(state, 'reference', { name: '缺图' });
  const gen = graph.addNode(state, 'generate', { name: '生图', x: 354, y: 105, fields: {
    subject: '对照 @参考 和 @参考 2，保持人物一致。', style: '胶片', expression: '自信', composition: '三分法', action: '挥手',
  }});
  const character = graph.connect(state, first.id, gen.id, '角色参考');
  const composition = graph.connect(state, second.id, gen.id, '构图参考');
  const empty = graph.connect(state, missing.id, gen.id, '画风参考');
  return { state, first, second, ignored, missing, gen, character, composition, empty };
}

test('reference roles, visibility, isolated IDs, duplicate connections, deletion and round trip', () => {
  const { state, first, second, ignored, missing, gen, character, composition, empty } = makeState();
  assert.equal(second.name, '参考 2');
  assert.equal(graph.connect(state, first.id, gen.id, '动作参考'), character);
  assert.throws(() => graph.connect(state, gen.id, gen.id), /自身/);
  assert.throws(() => graph.connect(state, first.id, second.id), /参考图或已完成结果/);
  assert.throws(() => graph.connect(state, ignored.id, gen.id, '其他'), /参考用途/);
  assert.deepEqual(graph.refBindings(state, gen.id).map((ref) => ref.id), [first.id, second.id, missing.id]);
  graph.setRole(state, composition.id, '动作参考');
  const job = graph.buildJob(state, gen.id);
  assert.deepEqual(job.references.map((ref) => [ref.id, ref.role, ref.dataUrl]), [
    [first.id, '角色参考', dataUrl], [second.id, '动作参考', dataUrl],
  ]);
  assert.deepEqual(graph.create(JSON.parse(JSON.stringify(state))), state);
  graph.removeEdge(state, empty.id);
  graph.removeNode(state, second.id);
  assert.deepEqual(state.edges.map((edge) => edge.id), [character.id]);
  assert.deepEqual(graph.buildJob(state, gen.id).references.map((ref) => ref.id), [first.id]);
});

test('all six aspect ratios, preset long edges, and precise custom output', () => {
  const expected = {
    // 8K / 16K 由本机放大得到；16K 超过 1.4 亿像素时按比例缩短。
    '1:1': [[1024, 1024], [1920, 1920], [3840, 3840], [7680, 7680], [11897, 11897]],
    '16:9': [[1024, 576], [1920, 1080], [3840, 2160], [7680, 4320], [15360, 8640]],
    '9:16': [[576, 1024], [1080, 1920], [2160, 3840], [4320, 7680], [8640, 15360]],
    '4:3': [[1024, 768], [1920, 1440], [3840, 2880], [7680, 5760], [13738, 10303]],
    '3:4': [[768, 1024], [1440, 1920], [2880, 3840], [5760, 7680], [10303, 13738]],
    '21:9': [[1024, 439], [1920, 823], [3840, 1646], [7680, 3291], [15360, 6582]],
  };
  for (const [ratio, sizes] of Object.entries(expected)) {
    graph.resolutions.forEach((resolution, index) => {
      const { width, height } = graph.dimensions({ ratio, resolution });
      assert.deepEqual([width, height], sizes[index], `${ratio} ${resolution}`);
    });
  }
  const custom = { ratio: 'custom', resolution: '2K', customWidth: '1001', customHeight: 777 };
  assert.deepEqual(graph.dimensions(custom), { width: 1001, height: 777, ratio: 'custom', resolution: '2K' });
  for (const value of [0, -1, NaN, Infinity, '1.5', 'abc', '', 2 ** 54]) {
    assert.throws(() => graph.dimensions({ ...custom, customWidth: value }), /正整数像素/);
  }
});

test('generation format settings survive duplication and storage while jobs capture their original selection', () => {
  const state = graph.create({ nodes: [{ id: 'old-generator', type: 'generate' }] });
  const [gen] = state.nodes;
  const dimensions = { width: 1024, height: 576, ratio: '16:9', resolution: '1K' };
  assert.equal(gen.outputFormat, '');
  assert.deepEqual(graph.buildJob(state, gen.id).output, dimensions);
  assert.equal(graph.buildJob(state, gen.id).prompt, '输出：1024 × 576 像素（16:9，1K）');

  const formats = [
    ['png-transparent', { format: 'png', background: 'transparent' }, '透明 PNG'],
    ['png-opaque', { format: 'png', background: 'opaque' }, '不透明 PNG'],
    ['svg', { format: 'svg' }, 'SVG 矢量图'],
  ];
  assert.deepEqual(graph.outputFormats, formats.map(([value]) => value));
  for (const [value, settings, label] of formats) {
    gen.outputFormat = value;
    const job = graph.buildJob(state, gen.id);
    assert.deepEqual(job.output, { ...dimensions, ...settings });
    assert.equal(job.prompt, `输出：1024 × 576 像素（16:9，1K，${label}）`);
    assert.equal(graph.duplicateNode(state, gen.id).outputFormat, value);
  }
  assert.deepEqual(graph.dimensions(gen), dimensions);

  const job = graph.buildJob(state, gen.id);
  const result = graph.makeResult(state, gen.id, job);
  gen.outputFormat = '';
  assert.deepEqual(graph.buildJob(state, gen.id).output, dimensions);
  assert.deepEqual(result.job.output, { ...dimensions, format: 'svg' });
  assert.deepEqual(graph.create(JSON.parse(JSON.stringify(state))), state);
  assert.equal(graph.addNode(state, 'generate', { outputFormat: 'jpeg' }).outputFormat, '');
});

test('generation jobs retain a snapshot of color and denoise options', () => {
  const {state,gen} = makeState();
  assert.deepEqual(graph.buildJob(state,gen.id).processing, {
    colorCorrection: true, saturation: 0, brightness: 0, contrast: 0, denoise: true,
  });
  Object.assign(gen.processing,{saturation:22,brightness:-18,contrast:15,denoise:false});
  const job = graph.buildJob(state,gen.id);
  gen.processing.brightness = 5;
  assert.equal(job.processing.brightness,-18);
  const restored = graph.create(JSON.parse(JSON.stringify(state))).nodes.find((node) => node.id===gen.id);
  assert.deepEqual(restored.processing,{colorCorrection:true,saturation:22,brightness:5,contrast:15,denoise:false});
});

test('a repaint result restores its original raster and explicit source link', () => {
  const {state,first} = makeState();
  const job = {prompt:'修改蓝色区域',source:{dataUrl},mask:{dataUrl}};
  const result = graph.makeRepaintResult(state,first.id,job);
  assert.equal(first.dataUrl,dataUrl);
  assert.equal(result.name,'参考重绘');
  assert.deepEqual(result.repaint,job);
  const edge = state.edges.find((item) => item.target===result.id);
  assert.equal(edge.role,'局部重绘');
  assert.equal(edge.source,first.id);
  const restored = graph.create(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored.edges.find((item) => item.id===edge.id),edge);
  assert.deepEqual(restored.nodes.find((item) => item.id===result.id).repaint,job);
});

test('SVG source persists only on results and downstream generation uses the raster preview', () => {
  const state = graph.create();
  const svgSource = '<svg xmlns="http://www.w3.org/2000/svg"><text>猫</text></svg>';
  const attrs = { svgSource, dataUrl, width: 1, height: 1 };
  const result = graph.addNode(state, 'result', attrs);
  assert.equal(Object.hasOwn(graph.addNode(state, 'reference', attrs), 'svgSource'), false);
  assert.equal(result.svgSource, svgSource);
  assert.equal(graph.duplicateNode(state, result.id).svgSource, svgSource);
  const gen = graph.derive(state, result.id);
  assert.deepEqual(graph.buildJob(state, gen.id).references, [{
    id: result.id, name: result.name, role: '角色参考', dataUrl, width: 1, height: 1,
  }]);
  assert.deepEqual(graph.create(JSON.parse(JSON.stringify(state))), state);

  const exactLimit = `<svg>${'x'.repeat(graph.maxSvgSourceBytes - '<svg></svg>'.length)}</svg>`;
  assert.equal(graph.addNode(state, 'result', { svgSource: exactLimit }).svgSource, exactLimit);
  assert.equal(graph.addNode(state, 'result', { svgSource: `${exactLimit}x` }).svgSource, '');
  const oversizedUtf8 = `<svg>${'猫'.repeat(Math.ceil(graph.maxSvgSourceBytes / 3))}</svg>`;
  assert.equal(graph.addNode(state, 'result', { svgSource: oversizedUtf8 }).svgSource, '');
});

test('renaming a reference updates exact connected mentions and preserves the job snapshots', () => {
  const { state, first, second, gen } = makeState();
  const prior = graph.buildJob(state, gen.id);
  graph.renameNode(state, first.id, '@新参考');
  assert.equal(gen.fields.subject, '对照 @新参考 和 @参考 2，保持人物一致。');
  assert.match(prior.prompt, /@参考 和 @参考 2/);
  const job = graph.buildJob(state, gen.id);
  assert.deepEqual(job.prompt.split('\n').map((line) => line.split('：')[0]), [
    '主体', '画风', '表情', '构图', '肢体动作', '角色参考', '构图参考', '输出',
  ]);
  assert.deepEqual(job.references.map(({ name }) => name), ['新参考', '参考 2']);
  const bindings = graph.refBindings(state, gen.id);
  assert.deepEqual(graph.mentionRanges('x@新参考 @新参考图 @新参考， @参考 2。 @未连接', bindings)
    .map(({ id }) => id), [first.id, second.id]);
});

test('previous structured drafts restore the author’s text without folding fields into the subject', () => {
  const { state, gen } = makeState();
  const saved = JSON.parse(JSON.stringify(state));
  const savedGen = saved.nodes.find((node) => node.id === gen.id);
  const edited = '逆光中的 @参考 。\n地面还有积水。';
  savedGen.promptDraft = { text: graph.buildJob(state, gen.id).prompt.replace(gen.fields.subject, edited) };
  const restored = graph.create(saved);
  assert.deepEqual(graph.buildJob(restored, gen.id).fields, { ...gen.fields, subject: edited });
  savedGen.promptDraft = { text: null };
  assert.equal(graph.buildJob(graph.create(saved), gen.id).fields.subject, gen.fields.subject);
});

test('waiting result becomes reusable, duplicate is detached, and downstream cycles are rejected', () => {
  const { state, gen } = makeState();
  const job = graph.buildJob(state, gen.id);
  const firstResult = graph.makeResult(state, gen.id, job);
  const secondResult = graph.makeResult(state, gen.id, job);
  assert.equal(firstResult.status, 'waiting');
  assert.equal(firstResult.width, job.output.width);
  assert.ok(firstResult.x > gen.x);
  assert.ok(secondResult.y > firstResult.y);
  assert.throws(() => graph.derive(state, firstResult.id), /载入图片/);
  Object.assign(firstResult, { status: 'ready', dataUrl, width: 1, height: 1 });
  assert.throws(() => graph.connect(state, firstResult.id, gen.id), /循环/);
  const next = graph.derive(state, firstResult.id);
  assert.equal(graph.buildJob(state, next.id).references[0].id, firstResult.id);
  const copy = graph.duplicateNode(state, firstResult.id);
  assert.equal(copy.dataUrl, dataUrl);
  assert.equal(copy.job, null);
  assert.equal(state.edges.some((edge) => edge.source === copy.id || edge.target === copy.id), false);
  graph.removeNode(state, firstResult.id);
  assert.deepEqual(graph.buildJob(state, next.id).references, []);
});

test('wire drops attach compatible blank nodes at the requested world coordinates', () => {
  const state = graph.create({ view: { x: 100, y: -200, scale: 0.5 } });
  const ref = graph.addNode(state, 'reference');
  const unlinkedResult = graph.addNode(state, 'result');
  const readyResult = graph.addNode(state, 'result', { dataUrl });
  const point = { x: -45.5, y: 320.25 };

  function drop(origin, direction, type, role) {
    const { node, edge } = graph.createAtWireEnd(state, origin.id, direction, point);
    const { width, height } = graph.mediaCardSize(node);
    const outgoing = direction === 'out';
    assert.equal(node.type, type);
    assert.equal(node.x + (outgoing ? 0 : width), point.x);
    assert.equal(node.y + height / 2, point.y);
    assert.deepEqual([edge.source, edge.target, edge.role], [
      outgoing ? origin.id : node.id,
      outgoing ? node.id : origin.id,
      role,
    ]);
    assert.equal(state.nodes.at(-1), node);
    assert.equal(state.edges.at(-1), edge);
    return node;
  }

  const gen = drop(ref, 'out', 'generate', '角色参考');
  const result = drop(gen, 'out', 'result', '生成结果');
  assert.equal(result.name, `${gen.name}结果`);
  assert.equal(result.status, 'waiting');
  assert.equal(drop(gen, 'in', 'reference', '角色参考').dataUrl, '');
  drop(unlinkedResult, 'in', 'generate', '生成结果');
  drop(readyResult, 'out', 'generate', '角色参考');
  assert.deepEqual(graph.create(JSON.parse(JSON.stringify(state))), state);
});

test('rejected wire drops leave existing nodes and edges intact', () => {
  const { state, gen, first } = makeState();
  const result = graph.makeResult(state, gen.id);
  const point = { x: 800, y: 500 };
  const before = structuredClone(state);

  assert.throws(() => graph.createAtWireEnd(state, result.id, 'in', point), /只能由一个生图节点生成/);
  assert.throws(() => graph.createAtWireEnd(state, result.id, 'out', point), /完成后才能用作参考/);
  assert.throws(() => graph.createAtWireEnd(state, first.id, 'in', point), /没有可用的拖线端口/);
  assert.throws(() => graph.createAtWireEnd(state, 'missing', 'out', point), /节点不存在/);
  assert.throws(() => graph.createAtWireEnd(state, gen.id, 'side', point), /拖线方向/);
  assert.throws(() => graph.createAtWireEnd(state, gen.id, 'out', { x: 1, y: Infinity }), /拖线落点/);
  assert.throws(() => graph.createAtWireEnd(state, gen.id, 'out', null), /拖线落点/);
  assert.deepEqual(state, before);
});

test('text nodes can take images for OCR and attach written context to generation jobs', () => {
  const state = graph.create();
  const picture = graph.addNode(state, 'reference', { name: '扫描件', dataUrl, width: 1, height: 1 });
  const blank = graph.addNode(state, 'reference');
  const blob = new Blob(['附件原文'], { type: 'text/plain' });
  const doc = graph.addNode(state, 'text', {
    name: '活动说明', text: ' 校订文本\n第二段 ',
    document: { name: '活动说明.txt', mime: blob.type, text: '附件原文', blob },
  });
  const fallback = graph.addNode(state, 'text', { document: { name: '补充.txt', text: '补充文本', blob: {} } });
  const empty = graph.addNode(state, 'text', { text: ' ', document: { name: 2, blob: {} } });
  const ocr = graph.connect(state, picture.id, doc.id);
  graph.connect(state, blank.id, doc.id);
  const gen = graph.derive(state, doc.id);
  const context = state.edges.at(-1);
  graph.connect(state, fallback.id, gen.id);
  graph.connect(state, empty.id, gen.id);
  assert.equal(ocr.role, '图片转文字');
  assert.equal(context.role, '文档上下文');
  assert.equal(context.target, gen.id);
  assert.throws(() => graph.setRole(state, ocr.id, '角色参考'), /没有参考用途/);
  assert.throws(() => graph.setRole(state, context.id, '动作参考'), /没有参考用途/);
  assert.deepEqual(graph.ocrSources(state, doc.id), [{ id: picture.id, name: '扫描件', dataUrl, width: 1, height: 1 }]);
  assert.deepEqual(graph.refBindings(state, gen.id), []);
  assert.equal(graph.duplicateNode(state, doc.id).document.blob, blob);
  assert.equal(fallback.document.blob, null);
  assert.equal(empty.document, null);
  const job = graph.buildJob(state, gen.id);
  assert.deepEqual(job.textReferences, [
    { id: doc.id, name: '活动说明', text: '校订文本\n第二段', documentName: '活动说明.txt' },
    { id: fallback.id, name: '文本', text: '补充文本', documentName: '补充.txt' },
  ]);
  assert.match(job.prompt, /文档上下文：@活动说明\n校订文本\n第二段\n文档上下文：@文本\n补充文本\n输出：/);
  assert.equal(Object.hasOwn(graph.buildJob(state, graph.derive(state, empty.id).id), 'textReferences'), false);
  gen.fields.subject = '依照 @活动说明 。';
  graph.renameNode(state, doc.id, '校订说明');
  assert.equal(gen.fields.subject, '依照 @校订说明 。');
  const restored = graph.create(structuredClone(state));
  assert.deepEqual(restored, state);
  assert.deepEqual(graph.ocrSources(restored, doc.id), graph.ocrSources(state, doc.id));
});

test('text wire drops and OCR links preserve port direction and reject graph cycles', () => {
  const state = graph.create();
  const point = { x: 500, y: 300 };
  const img = graph.addNode(state, 'reference', { dataUrl });
  const { node: doc, edge: ocr } = graph.createAtWireEnd(state, img.id, 'out', point, 'text');
  assert.equal(doc.type, 'text');
  assert.equal(doc.x, point.x);
  assert.equal(doc.y + graph.mediaCardSize(doc).height / 2, point.y);
  assert.equal(ocr.role, '图片转文字');

  const { node: ref, edge: inbound } = graph.createAtWireEnd(state, doc.id, 'in', point);
  assert.equal(ref.type, 'reference');
  assert.equal(ref.x + graph.mediaCardSize(ref).width, point.x);
  assert.equal(inbound.target, doc.id);
  const { node: gen, edge: outbound } = graph.createAtWireEnd(state, doc.id, 'out', point);
  assert.equal(gen.type, 'generate');
  assert.equal(outbound.role, '文档上下文');

  const result = graph.makeResult(state, gen.id);
  assert.throws(() => graph.connect(state, result.id, doc.id), /已完成结果/);
  Object.assign(result, { status: 'ready', dataUrl });
  assert.throws(() => graph.connect(state, result.id, doc.id), /循环/);
  assert.throws(() => graph.createAtWireEnd(state, doc.id, 'out', point, 'text'), /指定类型/);
  const nextDoc = graph.createAtWireEnd(state, result.id, 'out', point, 'text').node;
  assert.equal(graph.ocrSources(state, nextDoc.id)[0].id, result.id);
  result.status = 'running';
  const restored = graph.create(structuredClone(state));
  assert.deepEqual(restored.edges, state.edges);
  assert.deepEqual(graph.ocrSources(restored, nextDoc.id), []);
});

test('vision accepts multiple ready image sources and restores links while a source is unavailable', () => {
  const state = graph.create();
  const jpegUrl = 'data:image/jpeg;base64,/9j/';
  const photo = graph.addNode(state, 'reference', { name: '照片', dataUrl: jpegUrl, width: 200, height: 100 });
  const still = graph.addNode(state, 'reference', { dataUrl, media: { kind: 'video', name: 'video.mp4' } });
  const waiting = graph.addNode(state, 'result');
  const blank = graph.addNode(state, 'reference');
  const unlinked = graph.addNode(state, 'reference', { dataUrl });
  const vision = graph.addNode(state, 'vision', { text: '图像特征', document: { text: '附件' } });
  assert.equal(vision.name, '图像识别');
  assert.equal(Object.hasOwn(vision, 'document'), false);

  const photoEdge = graph.connect(state, photo.id, vision.id);
  graph.connect(state, still.id, vision.id);
  graph.connect(state, blank.id, vision.id);
  assert.equal(graph.connect(state, photo.id, vision.id), photoEdge);
  assert.equal(photoEdge.role, '识别参考图');
  assert.throws(() => graph.setRole(state, photoEdge.id, '角色参考'), /没有参考用途/);
  assert.throws(() => graph.connect(state, waiting.id, vision.id), /已完成结果/);

  Object.assign(waiting, { status: 'ready', dataUrl, width: 1, height: 1 });
  graph.connect(state, waiting.id, vision.id);
  assert.deepEqual(graph.visionSources(state, vision.id), [
    { id: photo.id, name: '照片', dataUrl: jpegUrl, width: 200, height: 100 },
    { id: still.id, name: still.name, dataUrl, width: 0, height: 0 },
    { id: waiting.id, name: waiting.name, dataUrl, width: 1, height: 1 },
  ]);
  assert.deepEqual(graph.visionSources(state, unlinked.id), []);
  assert.deepEqual(graph.ocrSources(state, vision.id), []);

  waiting.status = 'running';
  const restored = graph.create(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored, state);
  assert.deepEqual(graph.visionSources(restored, vision.id).map(({ id }) => id), [photo.id, still.id]);
  graph.removeNode(restored, still.id);
  graph.removeEdge(restored, photoEdge.id);
  assert.deepEqual(graph.visionSources(restored, vision.id), []);
});

test('vision descriptions follow connected editable text into generation and reuse the first output', () => {
  const state = graph.create();
  const vision = graph.addNode(state, 'vision', { text: ' 轮廓和色彩 ' });
  const matching = graph.addNode(state, 'vision', { text: '轮廓和色彩' });
  const extra = graph.addNode(state, 'vision', { text: '镜头角度' });
  const pending = graph.addNode(state, 'vision', { text: ' ' });
  const text = graph.addNode(state, 'text', { document: { name: '补充.txt', text: '附件上下文' } });
  const edge = graph.connect(state, vision.id, text.id);
  const another = graph.addNode(state, 'text');
  graph.connect(state, vision.id, another.id);
  graph.connect(state, matching.id, text.id);
  graph.connect(state, extra.id, text.id);
  graph.connect(state, pending.id, text.id);
  assert.equal(edge.role, '识别文本');
  assert.throws(() => graph.setRole(state, edge.id, '动作参考'), /没有参考用途/);
  assert.equal(graph.ensureVisionText(state, vision.id), text);
  assert.equal(graph.derive(state, vision.id), text);
  assert.deepEqual(graph.visionTextBindings(state, text.id), [
    { id: vision.id, name: vision.name, text: '轮廓和色彩' },
    { id: matching.id, name: matching.name, text: '轮廓和色彩' },
    { id: extra.id, name: extra.name, text: '镜头角度' },
  ]);
  assert.equal(graph.textContent(state, text.id), '附件上下文\n\n轮廓和色彩\n\n镜头角度');
  assert.equal(graph.textContent(state, another.id), '轮廓和色彩');
  assert.equal(graph.textContent(state, vision.id), '');

  text.text = ' 轮廓和色彩 ';
  const gen = graph.derive(state, text.id);
  const job = graph.buildJob(state, gen.id);
  assert.throws(() => graph.connect(state, vision.id, gen.id), /可以连到文本节点/);
  assert.deepEqual(job.textReferences, [{ id: text.id, name: text.name, text: '轮廓和色彩\n\n镜头角度', documentName: '补充.txt' }]);
  assert.match(job.prompt, /文档上下文：@文本\n轮廓和色彩\n\n镜头角度\n输出：/);

  vision.text = '更新后的描述';
  assert.equal(graph.ensureVisionText(state, vision.id), text);
  assert.equal(text.text, ' 轮廓和色彩 ');
  assert.equal(graph.textContent(state, text.id), '轮廓和色彩\n\n更新后的描述\n\n镜头角度');
  assert.equal(graph.textContent(state, another.id), '更新后的描述');
  assert.equal(job.textReferences[0].text, '轮廓和色彩\n\n镜头角度');
  assert.deepEqual(graph.create(JSON.parse(JSON.stringify(state))), state);

  graph.removeEdge(state, edge.id);
  graph.removeNode(state, extra.id);
  assert.equal(graph.textContent(state, text.id), '轮廓和色彩');
  assert.equal(graph.ensureVisionText(state, vision.id), another);
  graph.removeNode(state, another.id);
  const replacement = graph.ensureVisionText(state, vision.id);
  assert.ok(replacement.x > vision.x);
  assert.equal(replacement.type, 'text');
  assert.equal(graph.ensureVisionText(state, vision.id), replacement);
  assert.equal(graph.textContent(state, replacement.id), '更新后的描述');
});

test('vision wire drops preserve defaults and reject cycles without changing the board', () => {
  const state = graph.create();
  const point = { x: 500, y: 300 };
  const ref = graph.addNode(state, 'reference', { dataUrl });
  const { node: vision, edge: input } = graph.createAtWireEnd(state, ref.id, 'out', point, 'vision');
  assert.deepEqual([vision.type, vision.x, input.role], ['vision', 500, '识别参考图']);
  const { node: blank, edge: additionalInput } = graph.createAtWireEnd(state, vision.id, 'in', point);
  assert.equal(blank.type, 'reference');
  assert.equal(blank.x + graph.mediaCardSize(blank).width, point.x);
  assert.deepEqual([additionalInput.source, additionalInput.target], [blank.id, vision.id]);
  const { node: text, edge: output } = graph.createAtWireEnd(state, vision.id, 'out', point);
  assert.deepEqual([text.type, output.role], ['text', '识别文本']);
  assert.equal(text.y + graph.mediaCardSize(text).height / 2, point.y);
  const { node: second, edge: secondOutput } = graph.createAtWireEnd(state, text.id, 'in', point, 'vision');
  assert.deepEqual([second.type, secondOutput.source, secondOutput.target], ['vision', second.id, text.id]);
  assert.equal(second.x + graph.mediaCardSize(second).width, point.x);
  const defaultTarget = graph.createAtWireEnd(state, ref.id, 'out', point).node;
  assert.equal(defaultTarget.type, 'generate');
  assert.equal(graph.createAtWireEnd(state, second.id, 'out', point, 'text').edge.role, '识别文本');
  const result = graph.makeResult(state, graph.derive(state, text.id).id);
  Object.assign(result, { dataUrl, status: 'ready' });
  const before = structuredClone(state);
  assert.equal(graph.canConnect(state, ref.id, second.id), true);
  assert.equal(graph.canConnect(state, ref.id, vision.id), true);
  assert.equal(graph.canConnect(state, 'missing', text.id), false);
  assert.equal(graph.canConnect(state, text.id, text.id), false);
  assert.equal(graph.canConnect(state, text.id, vision.id), false);
  assert.equal(graph.canConnect(state, result.id, vision.id), false);
  assert.equal(graph.canConnect(state, defaultTarget.id, result.id), false);
  assert.throws(() => graph.connect(state, result.id, vision.id), /循环/);
  assert.throws(() => graph.createAtWireEnd(state, text.id, 'out', point, 'vision'), /指定类型/);
  assert.throws(() => graph.createAtWireEnd(state, vision.id, 'in', point, 'vision'), /指定类型/);
  assert.deepEqual(state, before);
});

test('empty wire drops offer compatible nodes and connect the selected type at the drop point', () => {
  const state = graph.create();
  const point = { x: 620, y: 400 };
  const cases = [
    ['reference', ['generate', 'text', 'vision', 'agent'], []],
    ['generate', ['result'], ['reference', 'text', 'agent']],
    ['result', [], ['generate']],
    ['text', ['generate', 'agent'], ['reference', 'vision', 'agent']],
    ['vision', ['text', 'agent'], ['reference']],
    ['agent', ['text', 'generate', 'agent'], ['reference', 'text', 'vision', 'agent']],
  ];
  for (const [type, out, inbound] of cases) {
    const node = graph.addNode(state, type);
    assert.deepEqual(graph.wireChoices(state, node.id, 'out'), out);
    assert.deepEqual(graph.wireChoices(state, node.id, 'in'), inbound);
  }
  const readyResult = graph.addNode(state, 'result', { dataUrl });
  assert.deepEqual(graph.wireChoices(state, readyResult.id, 'out'), cases[0][1]);
  const { node: gen } = graph.createAtWireEnd(state, readyResult.id, 'in', point, 'generate');
  assert.deepEqual(graph.wireChoices(state, readyResult.id, 'in'), []);
  const { node: agent, edge: input } = graph.createAtWireEnd(state, readyResult.id, 'out', point, 'agent');
  assert.equal(agent.type, 'agent');
  assert.equal(agent.x, point.x);
  assert.equal(agent.y + graph.mediaCardSize(agent).height / 2, point.y);
  assert.deepEqual([input.source, input.target, input.role], [readyResult.id, agent.id, 'Agent 参考图']);
  const { node: agentInput, edge: context } = graph.createAtWireEnd(state, agent.id, 'in', point, 'agent');
  assert.equal(agentInput.x + graph.mediaCardSize(agentInput).width, point.x);
  assert.deepEqual([context.source, context.target, context.role], [agentInput.id, agent.id, 'Agent 上下文']);
  assert.throws(() => graph.createAtWireEnd(state, gen.id, 'in', point, 'result'), /指定类型/);
  assert.equal(graph.canConnect(state, readyResult.id, gen.id), false);
});

test('Agent takes image and live text context and shares its saved output with downstream nodes', () => {
  const state = graph.create();
  const ref = graph.addNode(state, 'reference', { dataUrl, width: 1, height: 1 });
  const blank = graph.addNode(state, 'reference');
  const result = graph.addNode(state, 'result', { dataUrl, width: 1, height: 1 });
  const vision = graph.addNode(state, 'vision', { text: ' 画面描述 ' });
  const upstream = graph.addNode(state, 'agent', { text: ' 编辑提纲 ', status: 'ready' });
  const agent = graph.addNode(state, 'agent', {
    instruction: '编写主体提示词', agentModel: 'gpt-6.2-sol', agentEffort: 'high',
  });
  const doc = graph.addNode(state, 'text', { document: { name: '题纲.txt', text: '文档说明' } });
  graph.connect(state, vision.id, doc.id);
  for (const node of [ref, blank, result, doc, vision, upstream]) graph.connect(state, node.id, agent.id);
  assert.equal(agent.status, 'waiting');
  assert.equal(agent.text, '');
  assert.deepEqual(graph.agentInputs(state, agent.id), {
    references: [ref, result].map(({ id, name }) => ({ id, name, role: 'Agent 参考图', dataUrl, width: 1, height: 1 })),
    texts: [
      { id: doc.id, name: doc.name, text: '文档说明\n\n画面描述' },
      { id: vision.id, name: vision.name, text: '画面描述' },
      { id: upstream.id, name: upstream.name, text: '编辑提纲' },
    ],
  });

  const output = graph.derive(state, agent.id);
  assert.equal(graph.ensureAgentText(state, agent.id), output);
  const gen = graph.derive(state, output.id);
  graph.connect(state, agent.id, gen.id);
  assert.equal(graph.buildJob(state, gen.id).textReferences, undefined);
  Object.assign(agent, { status: 'ready', text: ' 第一版 ' });
  assert.equal(output.text, '');
  assert.deepEqual(graph.agentTextBindings(state, output.id), [{ id: agent.id, name: agent.name, text: '第一版' }]);
  assert.equal(graph.textContent(state, output.id), '第一版');
  const job = graph.buildJob(state, gen.id);
  assert.deepEqual(job.textReferences.map(({ id, text }) => [id, text]), [[output.id, '第一版'], [agent.id, '第一版']]);
  agent.text = '第二版';
  assert.equal(graph.textContent(state, output.id), '第二版');
  assert.equal(job.textReferences[1].text, '第一版');
  assert.throws(() => graph.connect(state, output.id, agent.id), /循环/);
  assert.throws(() => graph.connect(state, agent.id, upstream.id), /循环/);

  result.status = 'running';
  const restored = graph.create(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored, state);
  assert.deepEqual(graph.agentInputs(restored, agent.id).references.map(({ id }) => id), [ref.id]);
  const copy = graph.duplicateNode(restored, agent.id);
  assert.deepEqual([copy.instruction, copy.agentModel, copy.agentEffort, copy.text], [agent.instruction, 'gpt-6.2-sol', 'high', '第二版']);
  assert.deepEqual(graph.agentInputs(restored, copy.id), { references: [], texts: [] });
});

test('portrait media cards preserve the source ratio and generation receives the chosen still frame', () => {
  const state = graph.create();
  const video = new Blob(['test clip'], { type: 'video/mp4' });
  const portrait = graph.addNode(state, 'reference', {
    name: '长图', dataUrl, width: 1440, height: 2560,
    media: { kind: 'video', blob: video, name: 'test.mp4', mime: 'video/mp4', duration: 3, time: 1.25 },
  });
  const size = graph.mediaCardSize(portrait);
  assert.ok(Math.abs((size.width - 2) / size.imageHeight - 1440 / 2560) < 1e-6);
  assert.ok(size.imageHeight > 400);
  const gen = graph.derive(state, portrait.id);
  assert.deepEqual(graph.buildJob(state, gen.id).references[0], {
    id: portrait.id, name: '长图', role: '角色参考', dataUrl, width: 1440, height: 2560,
  });
  const result = graph.makeResult(state, gen.id);
  Object.assign(result, { dataUrl, width: 1440, height: 2560, status: 'ready' });
  const next = graph.makeResult(state, gen.id);
  assert.ok(next.y > result.y + graph.mediaCardSize(result).height);
  assert.equal(graph.duplicateNode(state, portrait.id).media.blob, video);
});

class TestFileReader {
  readAsArrayBuffer(blob) {
    this.read(blob, (bytes) => bytes);
  }

  readAsDataURL(blob) {
    this.read(blob, (bytes) => `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`);
  }

  async read(blob, transform) {
    try {
      this.result = transform(await blob.arrayBuffer());
      this.onload();
    } catch (error) {
      this.error = error;
      this.onerror();
    }
  }
}

class TestImage {
  set src(data) {
    queueMicrotask(() => {
      const bytes = Buffer.from(data.split(',')[1], 'base64');
      if (bytes.length < 24 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
        this.onerror();
        return;
      }
      this.naturalWidth = bytes.readUInt32BE(16);
      this.naturalHeight = bytes.readUInt32BE(20);
      this.onload();
    });
  }
}

globalThis.FileReader = TestFileReader;
globalThis.Image = TestImage;

test('offline raster import validates signature and reports real pixel values from PNG headers', async () => {
  const file = new File([png], '测试.png', { type: 'application/octet-stream' });
  assert.deepEqual(await runtime.readImage(file), { name: '测试.png', dataUrl, width: 1, height: 1 });
  await assert.rejects(runtime.readImage(new Blob()), /为空/);
  await assert.rejects(runtime.readImage(new Blob(['<svg/>'])), /位图/);
  await assert.rejects(runtime.readImage(new Blob([png.subarray(0, 12)])), /损坏/);
  await assert.rejects(runtime.resolveImage({ dataUrl: 'data:image/png;base64,AAAA' }), /位图/);
});

test('transparent generation records the backend output provenance in the draft', async (t) => {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'image/png', 'X-Canvas-Transparency': 'native' }).end(png);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const {state,gen} = makeState();
  gen.outputFormat = 'png-transparent';
  const url = `http://127.0.0.1:${server.address().port}/generate`;
  const image = await runtime.execute(url,graph.buildJob(state,gen.id));
  assert.equal(image.transparency,'native');
  const result = graph.addNode(state,'result',image);
  const restored = graph.create(JSON.parse(JSON.stringify(state))).nodes.find((node)=>node.id===result.id);
  assert.equal(restored.transparency,'native');
  gen.outputFormat = 'png-opaque';
  assert.equal((await runtime.execute(url,graph.buildJob(state,gen.id))).transparency,undefined);
});

test('real loopback POST handles binary, both JSON forms, HTTP failures and cancellation', async (t) => {
  const seen = [];
  const server = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/seed/test.json') {
      response.end(JSON.stringify({ title: 'HTTP 种子', references: [{ url: '/output.png' }] }));
      return;
    }
    if (request.method === 'GET' && request.url === '/output.png') {
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
      return;
    }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    seen.push([request.method, request.url, request.headers['content-type'], JSON.parse(raw)]);
    if (request.url === '/optimize-prompt') response.end(JSON.stringify({ prompt: '雨水漫过站台，@人物 的倒影清晰可见。' }));
    else if (request.url === '/binary') response.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
    else if (request.url === '/data') response.end(JSON.stringify({ name: '结果', imageDataUrl: dataUrl }));
    else if (request.url === '/url') response.end(JSON.stringify({ imageUrl: 'output.png' }));
    else if (request.url === '/failure') response.writeHead(500).end('error');
    else if (request.url === '/malformed') response.end('not JSON');
    else if (request.url === '/missing') response.end('{}');
    else if (request.url === '/invalid-url') response.end(JSON.stringify({ imageUrl: 'data:image/png;base64,AAAA' }));
    else if (request.url === '/slow') setTimeout(() => response.end('{}'), 120).unref();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { state, gen } = makeState();
  const job = graph.buildJob(state, gen.id);
  assert.equal((await runtime.execute(`${base}/binary`, job)).dataUrl, dataUrl);
  assert.equal((await runtime.execute(`${base}/data`, job)).name, '结果');
  assert.equal((await runtime.execute(`${base}/url`, job)).name, 'output.png');
  await assert.rejects(runtime.execute(`${base}/failure`, job), /HTTP 500/);
  await assert.rejects(runtime.execute(`${base}/malformed`, job), /包含图片的 JSON/);
  await assert.rejects(runtime.execute(`${base}/missing`, job), /缺少 imageDataUrl/);
  await assert.rejects(runtime.execute(`${base}/invalid-url`, job), /图片地址无效/);
  const signal = AbortSignal.timeout(25);
  await assert.rejects(runtime.execute(`${base}/slow`, job, { signal }), { name: 'AbortError' });
  for (const [method, , type, received] of seen) {
    assert.equal(method, 'POST');
    assert.equal(type, 'application/json');
    assert.deepEqual(received, job);
  }
  assert.equal(seen.length, 8);
  globalThis.location = new URL(`${base}/?seed=test`);
  const prompt = '帮我画一张站台有积水和 @人物 倒影的图';
  assert.deepEqual(await runtime.optimizePrompt(prompt), { prompt: '雨水漫过站台，@人物 的倒影清晰可见。', mode: 'model' });
  assert.deepEqual(seen.at(-1), ['POST', '/optimize-prompt', 'application/json', { prompt }]);
  globalThis.document = { getElementById: () => null };
  const seed = await runtime.readSeed();
  assert.equal(seed.key, 'task:test');
  assert.equal(seed.value.title, 'HTTP 种子');
  assert.equal((await runtime.resolveImage(seed.value.references[0])).dataUrl, dataUrl);
  await assert.rejects(runtime.resolveImage({ url: 'https://example.invalid/image.png' }), /同源图片/);
});

test('standalone prompt polish preserves references, numeric details and quoted text', async () => {
  globalThis.location = new URL('file:///test/workbench.html');
  const prompt = '请帮我画 3 只猫在 @雨夜站台 ，牌子上写“非常非常安静”。';
  const result = await runtime.optimizePrompt(prompt);
  assert.equal(result.mode, 'local');
  assert.equal(result.prompt, '3 只猫在 @雨夜站台 ，牌子上写“非常非常安静”。');
});

test('seed validation, fragment parsing, and storage fallback keep board revisions isolated', async () => {
  const source = { title: '片段中文', fields: { subject: '猫' }, references: [{ dataUrl }] };
  globalThis.document = { getElementById: () => null };
  globalThis.location = new URL(`file:///tmp/frame.html#seed=${Buffer.from(JSON.stringify(source)).toString('base64url')}`);
  const seed = await runtime.readSeed();
  assert.match(seed.key, /^fragment:[\da-f]+$/);
  assert.deepEqual(seed.value, source);
  globalThis.location = new URL('file:///tmp/frame.html?seed=abc');
  await assert.rejects(runtime.readSeed(), (error) => /本地预览/.test(error.message) && error.seedKey === 'task:abc');
  globalThis.location = new URL('file:///tmp/frame.html#seed=' + Buffer.from('{"customWidth":0}').toString('base64url'));
  await assert.rejects(runtime.readSeed(), /需要是正整数/);

  const records = new Map();
  globalThis.localStorage = {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: (key) => records.delete(key),
  };
  const draft = await runtime.openStorage(seed.key);
  assert.equal(await draft.load(), undefined);
  await Promise.all([draft.save({ revision: 1 }), draft.save({ revision: 2 }), draft.save({ revision: 3 })]);
  const other = await runtime.openStorage('default');
  await other.save({ reference: 'separate' });
  const reopened = await runtime.openStorage(seed.key);
  assert.deepEqual(await reopened.load(), { revision: 3 });
  assert.deepEqual(await other.load(), { reference: 'separate' });
  const invalid = { self: null };
  invalid.self = invalid;
  await assert.rejects(draft.save(invalid), /无法保存/);
});

test('single HTML embeds all dependencies and three correctly typed demo assets', async () => {
  const html = await readFile(new URL('../outputs/infinite-canvas.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 3);
  scripts.forEach((script, index) => new Script(script[1], { filename: `embedded-${index}.js` }));
  assert.doesNotMatch(html, /<script[^>]+\bsrc\s*=|<link[^>]+\brel="stylesheet"/i);
  assert.doesNotMatch(html, /\/\* (GRAPH|RUNTIME|UI|DEMO|STYLES) \*\//);
  const demo = JSON.parse(html.match(/<script id="canvas-demo" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(demo.references.length, 2);
  for (const image of [...demo.references, demo.result]) {
    assert.ok(image.dataUrl.startsWith('data:image/webp;base64,'));
    assert.equal(Buffer.from(image.dataUrl.split(',')[1], 'base64').toString('ascii', 8, 12), 'WEBP');
  }
});

// ---- 2026-12-05 P0 regressions (K1, K5, K7, K8); browser-level K1–K8 checks live in verify-ui-regressions.test.mjs ----

test('K7 custom output size follows the server limits and damaged saved jobs are normalized', () => {
  const custom = { ratio: 'custom', resolution: '2K' };
  assert.deepEqual(graph.dimensions({ ...custom, customWidth: 8192, customHeight: 3906 }).width, 8192);
  assert.throws(() => graph.dimensions({ ...custom, customWidth: 8193, customHeight: 10 }), /8192/);
  assert.throws(() => graph.dimensions({ ...custom, customWidth: 10, customHeight: 9000 }), /8192/);
  assert.throws(() => graph.dimensions({ ...custom, customWidth: 8000, customHeight: 4001 }), /3200 万像素/);
  assert.equal(graph.maxOutputPixels, 32_000_000);

  const { state, gen } = makeState();
  const job = graph.buildJob(state, gen.id);
  assert.deepEqual(graph.normalizeJob(job), job);
  const damaged = [
    'job', [], { prompt: 'x', output: { width: 1, height: 1 } }, { prompt: 'x', references: {}, output: { width: 1, height: 1 } },
    { prompt: 1, references: [], output: { width: 1, height: 1 } }, { prompt: 'x', references: [], output: { width: 0, height: 1 } },
    { prompt: 'x', references: [], output: { width: 9000, height: 1 } }, { prompt: 'x', references: [], output: null },
  ];
  const saved = JSON.parse(JSON.stringify(state));
  saved.nodes.push(...damaged.map((bad, index) => ({ id: `bad-${index}`, type: 'result', job: bad })));
  saved.nodes.push({ id: 'partly', type: 'result', job: { ...job, fields: null, references: [null, job.references[0], 'x'], textReferences: 'x' } });
  const restored = graph.create(saved);
  for (let index = 0; index < damaged.length; index++) assert.equal(restored.nodes.find((node) => node.id === `bad-${index}`).job, null);
  const partly = restored.nodes.find((node) => node.id === 'partly').job;
  assert.deepEqual(partly.references, [job.references[0]]);
  assert.equal(partly.references.length, 1);
  assert.equal(Object.hasOwn(partly, 'textReferences'), false);
  assert.deepEqual(Object.keys(partly.fields), ['subject', 'style', 'expression', 'composition', 'action']);
});

test('K8 history: steps, coalesced typing, limit 50, redo cleared by a new edit, view untouched', () => {
  const { state, first, gen } = makeState();
  const history = graph.createHistory();
  assert.equal(graph.historyLimit, 50);
  assert.equal(history.undo(state), false);
  const view = { ...state.view };

  history.record(state);
  first.x += 100;
  history.record(state, `field:${gen.id}:subject`);
  gen.fields.subject = 'a';
  assert.equal(history.record(state, `field:${gen.id}:subject`), false);
  gen.fields.subject = 'ab';
  history.record(state);
  graph.removeNode(state, first.id);
  history.record(state);
  graph.renameNode(state, gen.id, '改名');
  state.view.x = 999;

  assert.equal(history.size, 4);
  assert.ok(history.undo(state));
  assert.equal(gen.name, '生图');
  assert.ok(history.undo(state));
  const restoredFirst = state.nodes.find((node) => node.id === first.id);
  assert.ok(restoredFirst);
  assert.ok(state.edges.some((edge) => edge.source === first.id && edge.target === gen.id));
  assert.ok(history.undo(state));
  assert.equal(gen.fields.subject, '对照 @参考 和 @参考 2，保持人物一致。');
  assert.ok(history.undo(state));
  assert.equal(restoredFirst.x, first.x - 100);
  assert.equal(history.canUndo, false);
  assert.equal(state.view.x, 999);
  assert.notDeepEqual(state.view, view);

  assert.ok(history.redo(state));
  assert.equal(restoredFirst.x, first.x);
  assert.ok(history.redo(state));
  assert.equal(gen.fields.subject, 'ab');
  history.record(state);
  gen.ratio = '1:1';
  assert.equal(history.canRedo, false);
  assert.ok(history.undo(state));
  assert.equal(gen.ratio, '16:9');

  const limited = graph.createHistory();
  for (let index = 0; index < 60; index++) { limited.record(state); gen.x = index + 1; }
  assert.equal(limited.size, 50);
  while (limited.undo(state));
  assert.equal(gen.x, 10);
  limited.record(state);
  limited.discard();
  assert.equal(limited.canUndo, false);
});

test('K8 undo keeps live node objects and never rolls finished background work back', () => {
  const { state, gen } = makeState();
  const history = graph.createHistory();
  history.record(state);
  const result = graph.makeResult(state, gen.id, graph.buildJob(state, gen.id));
  result.status = 'running';
  history.record(state);
  gen.fields.style = '水彩';
  Object.assign(result, { status: 'ready', dataUrl, width: 1, height: 1 });
  const blob = new Blob(['x']);
  const ref = state.nodes[0];
  ref.media = { kind: 'video', blob, name: 'a.mp4', mime: 'video/mp4', duration: 1, time: 0 };
  history.record(state);
  ref.name = '新';
  assert.ok(history.undo(state));
  assert.equal(state.nodes[0], ref);
  assert.equal(ref.media.blob, blob);
  assert.ok(history.undo(state));
  assert.equal(gen.fields.style, '胶片');
  assert.equal(state.nodes.find((node) => node.id === result.id), result);
  assert.deepEqual([result.status, result.dataUrl, result.width], ['ready', dataUrl, 1]);
  assert.ok(history.undo(state));
  assert.equal(state.nodes.some((node) => node.id === result.id), false);
  assert.ok(history.redo(state));
  assert.equal(state.nodes.find((node) => node.id === result.id).status, 'ready');
});

test('K5 generation requests time out with a clear message and stay cancellable', async (t) => {
  const open = new Set();
  const server = createServer((request, response) => { open.add(response); request.on('close', () => open.delete(response)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}/generate`;
  const { state, gen } = makeState();
  const job = graph.buildJob(state, gen.id);
  assert.equal(runtime.configure().generationTimeoutMs, 180_000);
  await assert.rejects(runtime.execute(url, job, { timeoutMs: 60 }), /生成超时/);
  const previous = runtime.configure({ generationTimeoutMs: 80 }).generationTimeoutMs;
  assert.equal(previous, 80);
  await assert.rejects(runtime.execute(url, job), /生成超时（超过 1 秒/);
  runtime.configure({ generationTimeoutMs: 180_000 });
  const controller = new AbortController();
  const pending = runtime.execute(url, job, { signal: controller.signal });
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(pending, { name: 'AbortError' });
  // SVG 由本机 Codex 手写，前端等待不短于后端的 300 秒。
  const svgController = new AbortController();
  const svgJob = { ...job, output: { ...job.output, format: 'svg' } };
  let settled = false;
  const svgPending = runtime.execute(url, svgJob, { signal: svgController.signal, timeoutMs: 60 }).finally(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(settled, false);
  svgController.abort();
  await assert.rejects(svgPending, { name: 'AbortError' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(open.size, 0);
});

function fakeIndexedDB(records = new Map()) {
  const control = { hangWrites: false, records };
  const key = (value) => JSON.stringify(value);
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    close() {},
    transaction(_name, mode) {
      const writes = [];
      const transaction = {};
      const store = {
        get(id) {
          const request = {};
          queueMicrotask(() => { request.result = structuredClone(records.get(key(id))); request.onsuccess?.(); });
          return request;
        },
        put(value, id) { writes.push(() => records.set(key(id), structuredClone(value))); },
        delete(id) { writes.push(() => records.delete(key(id))); },
      };
      transaction.objectStore = () => store;
      setTimeout(() => {
        if (mode === 'readwrite' && control.hangWrites) return;
        writes.forEach((write) => write());
        transaction.oncomplete?.();
      }, 5);
      return transaction;
    },
  };
  control.indexedDB = {
    open() {
      const request = {};
      setTimeout(() => { request.result = database; request.onsuccess?.(); }, 0);
      return request;
    },
  };
  return control;
}

test('K1 a result finished just before the page closes survives reload even if IndexedDB never commits', async () => {
  const saved = new Map();
  globalThis.localStorage = {
    getItem: (id) => saved.get(id) ?? null,
    setItem: (id, value) => saved.set(id, value),
    removeItem: (id) => saved.delete(id),
  };
  globalThis.location = new URL('http://127.0.0.1/k1-recovery.html');
  const big = (letter) => `data:image/png;base64,${letter.repeat(20_000)}`;
  const reference = big('A');
  const finished = big('B');
  const board = (result) => ({ state: { title: 'K1', nodes: [
    { id: 'ref', type: 'reference', dataUrl: reference, width: 2, height: 2 },
    { id: 'gen', type: 'generate' },
    { id: 'out', type: 'result', ...result },
  ], edges: [] } });

  const idb = fakeIndexedDB();
  globalThis.indexedDB = idb.indexedDB;
  const draft = await runtime.openStorage('k1');
  await draft.save(board({ status: 'running' }));
  idb.hangWrites = true;
  draft.save(board({ status: 'ready', dataUrl: finished, width: 3, height: 3 }), { leaving: true });
  await new Promise((resolve) => setTimeout(resolve, 20));

  const reopened = fakeIndexedDB(idb.records);
  globalThis.indexedDB = reopened.indexedDB;
  const loaded = await (await runtime.openStorage('k1')).load();
  const out = loaded.state.nodes.find((node) => node.id === 'out');
  assert.deepEqual([out.status, out.dataUrl, out.width], ['ready', finished, 3]);
  assert.equal(loaded.state.nodes[0].dataUrl, reference);
  delete globalThis.indexedDB;
});

import './verify-ui-regressions.test.mjs';
import './verify-kernel-tapnow.test.mjs';
import './verify-layers.test.mjs';

test('visionTextOutput finds the connected text node without creating one', () => {
  const state = graph.create();
  const vision = graph.addNode(state, 'vision', { text: '描述' });
  assert.equal(graph.visionTextOutput(state, vision.id), null);
  assert.equal(state.nodes.length, 1);
  const text = graph.ensureVisionText(state, vision.id);
  assert.equal(graph.visionTextOutput(state, vision.id), text);
  assert.equal(graph.visionTextOutput(state, text.id), null);
  assert.deepEqual(graph.mediaCardSize(vision), { width: 312, height: 300 });
});

test('UPdream 提示词按上传顺序写明每张参考图的用途；同图合并；没有文字时仍算空提示词', () => {
  const G = globalThis.CanvasGraph, state = { nodes: [], edges: [] };
  const image = (n) => `data:image/png;base64,iVBORw0KGgo${n}`;
  const generator = G.addNode(state, 'generate', { name: '生图' });
  const add = (name, data, role) => { const node = G.addNode(state, 'reference', { name, dataUrl: image(data), width: 8, height: 8 }); G.connect(state, node.id, generator.id, role); return node; };
  generator.fields.subject = '女孩站在街头';
  assert.equal(G.updreamPrompt(state, generator), '女孩站在街头', '没有参考图时不加说明');
  add('人物图', 'A', '角色参考'); add('风格图', 'B', '画风参考'); add('草图', 'C', '构图参考'); add('人物图副本', 'A', '动作参考');
  const head = '附图按以下顺序对应，请按标明的用途使用各图。\n参考图 1：@人物图、@人物图副本（角色参考、动作参考）\n参考图 2：@风格图（画风参考）\n参考图 3：@草图（构图参考）\n\n';
  assert.equal(G.updreamPrompt(state, generator), `${head}女孩站在街头`);
  generator.fields.composition = 'shot on Leica M11, 38mm, f/1.9';
  assert.equal(G.updreamPrompt(state, generator), `${head}主体：女孩站在街头\n构图：shot on Leica M11, 38mm, f/1.9`);
  generator.fields.subject = ''; generator.fields.composition = '';
  assert.equal(G.updreamPrompt(state, generator), '');
});
