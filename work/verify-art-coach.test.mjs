import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const G = new Function(readFileSync(new URL('./graph.js', import.meta.url), 'utf8') + '\nreturn CanvasGraph;')();
const png = 'data:image/png;base64,iVBORw0KGgo=';

test('精修参数规范化：强度夹到 0.3–1，坏值回落默认，没有源图返回 null', () => {
  assert.equal(G.normalizeArtCoach({ strength: 0.65 }), null);
  const n = (v) => G.normalizeArtCoach({ ...v, source: { dataUrl: png } });
  assert.deepEqual(n({}), { strength: 0.65, highlight: 'artist', protectEyes: true, source: { dataUrl: png } });
  assert.equal(n({ strength: 9 }).strength, 1);
  assert.equal(n({ strength: 0 }).strength, 0.3);
  assert.equal(n({ strength: 0.654 }).strength, 0.65);
  assert.equal(n({ highlight: 'keep' }).highlight, 'keep');
  assert.equal(n({ highlight: 'x' }).highlight, 'artist');
  assert.equal(n({ protectEyes: false }).protectEyes, false);
  assert.equal(n({ version: '27f03d1', seconds: 9.44 }).version, '27f03d1');
  assert.equal(n({ version: '27f03d1', seconds: 9.44 }).seconds, 9.4);
  assert.equal(n({ version: '../x' }).version, undefined);
});

test('精修结果在源图右侧，以「精修」连线，只接一个来源，草稿往返保留', () => {
  const state = G.create({});
  const a = G.addNode(state, 'reference', { name: '立绘', dataUrl: png, width: 10, height: 20 });
  const result = G.makeArtCoachResult(state, a.id, { strength: 0.8, highlight: 'keep', protectEyes: false, version: 'abcdef0' });
  assert.equal(result.type, 'result');
  assert.equal(result.name, '立绘精修');
  assert.equal(result.width, 10);
  assert.equal(result.height, 20);
  assert.ok(result.x > a.x);
  assert.deepEqual(result.artCoach, { strength: 0.8, highlight: 'keep', protectEyes: false, source: { dataUrl: png } });
  const edge = state.edges.find((item) => item.target === result.id);
  assert.equal(edge.source, a.id);
  assert.equal(edge.role, G.artCoachRole);
  const b = G.addNode(state, 'reference', { dataUrl: png, width: 10, height: 20 });
  assert.throws(() => G.connect(state, b.id, result.id, G.artCoachRole), /一个来源/);
  const restored = G.create(JSON.parse(JSON.stringify(state)));
  const again = restored.nodes.find((node) => node.id === result.id);
  assert.deepEqual(again.artCoach, result.artCoach);
  assert.equal(restored.edges.find((item) => item.target === result.id)?.role, G.artCoachRole);
});

test('没有图片的节点不能精修', () => {
  const state = G.create({});
  const empty = G.addNode(state, 'reference', {});
  assert.throws(() => G.makeArtCoachResult(state, empty.id, {}), /位图/);
  assert.throws(() => G.makeArtCoachResult(state, 'missing', {}), /位图/);
});

test('精修进行中撤销其他步骤，不会把已完成的结果和版本号退回', () => {
  const state = G.create({});
  const a = G.addNode(state, 'reference', { dataUrl: png, width: 10, height: 20 });
  const result = G.makeArtCoachResult(state, a.id, {});
  result.status = 'running';
  const snapshot = G.snapshotGraph(state);
  Object.assign(result, { status: 'ready', dataUrl: png, artCoach: { ...result.artCoach, version: '27f03d1', seconds: 9.5 } });
  G.restoreGraph(state, snapshot);
  const live = state.nodes.find((node) => node.id === result.id);
  assert.equal(live.artCoach.version, '27f03d1');
});
