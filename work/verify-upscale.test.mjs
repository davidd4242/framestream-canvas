import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const G = new Function(readFileSync(new URL('./graph.js', import.meta.url), 'utf8') + '\nreturn CanvasGraph;')();
const png = 'data:image/png;base64,iVBORw0KGgo=';

test('8K/16K 档位：目标尺寸按长边，16K 方图受总像素上限约束', () => {
  const state = G.create({});
  const gen = G.addNode(state, 'generate', { ratio: '16:9', resolution: '8K', fields: { subject: '立绘' } });
  assert.deepEqual(G.dimensions(gen), { width: 7680, height: 4320, ratio: '16:9', resolution: '8K', upscale: true });
  gen.resolution = '16K';
  assert.deepEqual([G.dimensions(gen).width, G.dimensions(gen).height], [15360, 8640]);
  gen.ratio = '1:1';
  const square = G.dimensions(gen);
  assert.ok(square.width * square.height <= G.maxUpscalePixels);
  assert.equal(square.width, square.height);
  assert.ok(square.width > 11800 && square.width < 11900);
});

test('8K 生成任务：模型按自身上限出图，任务带放大目标；SVG 不放大', () => {
  const state = G.create({});
  const gen = G.addNode(state, 'generate', { ratio: '16:9', resolution: '8K', fields: { subject: '立绘' } });
  const job = G.buildJob(state, gen.id);
  assert.deepEqual(job.upscale, { width: 7680, height: 4320, resolution: '8K' });
  assert.equal(job.output.resolution, '4K');
  assert.ok(job.output.width <= 3840 && job.output.width * job.output.height <= 8_294_400);
  assert.equal(job.output.width % 16, 0);
  assert.equal(job.output.height % 16, 0);
  assert.match(job.prompt, /输出：\d+ × \d+ 像素（16:9，4K）/u);
  gen.ratio = '1:1';
  const squareJob = G.buildJob(state, gen.id);
  assert.ok(squareJob.output.width * squareJob.output.height <= 8_294_400);
  assert.ok(Math.abs(squareJob.output.width - squareJob.output.height) <= 16);
  // 草稿往返后保留放大目标
  assert.deepEqual(G.normalizeJob(JSON.parse(JSON.stringify(job))).upscale, job.upscale);
  assert.equal(G.normalizeJob({ ...job, upscale: { width: 99999, height: 1 } }).upscale, undefined);
  gen.outputFormat = 'svg';
  assert.equal(G.buildJob(state, gen.id).upscale, undefined);
  gen.resolution = '4K';
  gen.outputFormat = '';
  assert.equal(G.buildJob(state, gen.id).upscale, undefined);
});

test('右键放大：按源图比例算目标，不比源图大或倍数过大时不可放大', () => {
  assert.deepEqual(G.upscaleTarget({ width: 1125, height: 2000 }, '8K'), { width: 4320, height: 7680, resolution: '8K' });
  assert.deepEqual(G.upscaleTarget({ width: 1125, height: 2000 }, '16K'), { width: 8640, height: 15360, resolution: '16K' });
  assert.equal(G.upscaleTarget({ width: 500, height: 800 }, '16K'), null); // 19.2 倍，超过 8 倍
  assert.equal(G.upscaleTarget({ width: 8000, height: 4000 }, '8K'), null); // 不比源图大
});

test('右键放大结果：「放大」连线、冻结源图、原图信息草稿往返', () => {
  const state = G.create({});
  const a = G.addNode(state, 'reference', { name: '立绘', dataUrl: png, width: 2160, height: 3840 });
  assert.throws(() => G.makeUpscaleResult(state, a.id, '4K'), /不小于/);
  const result = G.makeUpscaleResult(state, a.id, '16K');
  assert.equal(result.name, '立绘16K');
  assert.deepEqual(result.upscale, { width: 8640, height: 15360, resolution: '16K', source: { dataUrl: png } });
  const edge = state.edges.find((item) => item.target === result.id);
  assert.equal(edge.role, G.upscaleRole);
  Object.assign(result, { status: 'ready', original: { id: 'a'.repeat(32), width: 8640, height: 15360, bytes: 123, alpha: false } });
  const restored = G.create(JSON.parse(JSON.stringify(state)));
  const again = restored.nodes.find((node) => node.id === result.id);
  assert.deepEqual(again.original, result.original);
  assert.deepEqual(again.upscale, result.upscale);
  assert.equal(restored.edges.find((item) => item.target === result.id)?.role, G.upscaleRole);
  assert.equal(G.normalizeOriginal({ id: '../x', width: 1, height: 1 }), null);
});

test('放大进行中撤销其他步骤，不会把原图信息退回', () => {
  const state = G.create({});
  const a = G.addNode(state, 'reference', { dataUrl: png, width: 1000, height: 1000 });
  const result = G.makeUpscaleResult(state, a.id, '8K');
  result.status = 'running';
  const snapshot = G.snapshotGraph(state);
  Object.assign(result, { status: 'ready', dataUrl: png, original: { id: 'b'.repeat(32), width: 7680, height: 7680 } });
  G.restoreGraph(state, snapshot);
  assert.equal(state.nodes.find((node) => node.id === result.id).original.id, 'b'.repeat(32));
});
