// Graph-level contracts for the v26 spill-repair results and UPdream task results (no browser, no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const G = new Function(readFileSync(new URL('./graph.js', import.meta.url), 'utf8') + '\nreturn CanvasGraph;')();
const png = 'data:image/png;base64,iVBORw0KGgo=';
const mask = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

test('串色修复参数：mode=spills 保留源图、保护蒙版、改动蒙版、统计和耗时；坏字段丢弃', () => {
  const n = (value) => G.normalizeArtCoach({ mode: 'spills', source: { dataUrl: png }, ...value });
  assert.deepEqual(n({}), { mode: 'spills', source: { dataUrl: png } });
  const full = n({ editLock: { dataUrl: mask }, changed: { dataUrl: mask }, summary: { applied: 2, changed: 120, conflicts: 1, deferred: 0, extra: 9 },
    version: 'codex-v26', seconds: 3.456, strength: 0.9 });
  assert.deepEqual(full, { mode: 'spills', source: { dataUrl: png }, editLock: { dataUrl: mask }, changed: { dataUrl: mask },
    summary: { applied: 2, changed: 120, conflicts: 1, deferred: 0 }, version: 'codex-v26', seconds: 3.5 });
  assert.equal(n({ editLock: { dataUrl: 'data:image/jpeg;base64,AAAA' } }).editLock, undefined);
  assert.equal(n({ summary: { applied: 1, changed: -1, conflicts: 0, deferred: 0 } }).summary, undefined);
  assert.equal(n({ summary: { applied: 1, changed: 2, conflicts: 0 } }).summary, undefined);
  assert.equal(n({ version: '../x' }).version, undefined);
  assert.equal(G.normalizeArtCoach({ mode: 'spills' }), null);
});

test('旧草稿的经典精修（没有 mode）仍按原格式规范化', () => {
  assert.deepEqual(G.normalizeArtCoach({ strength: 0.8, source: { dataUrl: png }, summary: { applied: 1 } }),
    { strength: 0.8, highlight: 'artist', protectEyes: true, source: { dataUrl: png } });
});

test('串色修复结果：新节点在源图右侧，以「精修」连线，源图不变，草稿往返与撤销都保留统计', () => {
  const state = G.create({});
  const source = G.addNode(state, 'reference', { name: '立绘', dataUrl: png, width: 64, height: 48 });
  const result = G.makeArtCoachResult(state, source.id, { mode: 'spills', editLock: { dataUrl: mask }, summary: { applied: 1, changed: 1, conflicts: 0, deferred: 0 } });
  assert.equal(result.name, '立绘串色修复');
  assert.deepEqual(result.artCoach, { mode: 'spills', source: { dataUrl: png }, editLock: { dataUrl: mask } });
  assert.equal(state.edges.find((edge) => edge.target === result.id).role, G.artCoachRole);
  assert.equal(source.dataUrl, png);
  result.status = 'running';
  const snapshot = G.snapshotGraph(state);
  Object.assign(result, { status: 'ready', artCoach: G.normalizeArtCoach({ ...result.artCoach, changed: { dataUrl: mask },
    summary: { applied: 2, changed: 9, conflicts: 0, deferred: 1 }, version: 'codex-v26', seconds: 2 }) });
  G.restoreGraph(state, snapshot);
  assert.equal(state.nodes.find((node) => node.id === result.id).artCoach.summary.deferred, 1);
  const restored = G.create(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored.nodes.find((node) => node.id === result.id).artCoach, result.artCoach);
});

test('UPdream 任务：只接受合法 ID，外链只留公网 HTTPS，参数只留标量', () => {
  const base = { taskId: 'task-one', projectId: '123', type: 'video', model: 'video-exact', prompt: 'p' };
  assert.equal(G.normalizeUpdream({ ...base, taskId: '../x' }), null);
  assert.equal(G.normalizeUpdream({ ...base, projectId: 'abc' }), null);
  const value = G.normalizeUpdream({ ...base, teamId: 'x', model: 'bad model', params: { duration: 5, audio: true, nested: { a: 1 }, 'Bad-Key': 1, image: 'https://cdn.example.com/a.png' },
    resultUrls: ['https://cdn.example.com/out.mp4', 'http://cdn.example.com/x', 'https://127.0.0.1/x', 'https://10.0.0.2/x', 'https://localhost/x', 'https://a.internal/x', 'https://u:p@cdn.example.com/x'],
    references: ['https://cdn.example.com/start.png', 'javascript:alert(1)'], estimatedCredits: -3, taskStatus: 'RUNNING', submittedAt: 5 });
  assert.equal(value.teamId, '');
  assert.equal(value.model, '');
  assert.deepEqual(value.params, { duration: 5, audio: true, image: 'https://cdn.example.com/a.png' });
  assert.deepEqual(value.resultUrls, ['https://cdn.example.com/out.mp4']);
  assert.deepEqual(value.references, ['https://cdn.example.com/start.png']);
  assert.equal(value.estimatedCredits, null);
  assert.equal(value.taskStatus, 'running');
  assert.equal(value.type, 'video');
});

test('UPdream 终态：完成、失败、取消与超时；其余都视为仍在进行', () => {
  for (const status of ['completed', 'SUCCEEDED', 'success', 'done']) assert.equal(G.updreamPhase(status), 'done');
  for (const status of ['failed', 'error', 'cancelled', 'canceled', 'timeout', 'expired']) assert.equal(G.updreamPhase(status), 'failed');
  for (const status of ['', 'queued', 'running', 'processing', 'submitted', undefined]) assert.equal(G.updreamPhase(status), 'pending');
});

test('UPdream 结果节点：提交后为 running；查询中撤销其他步骤不回退；旧草稿的坏 updream 字段被丢弃', () => {
  const state = G.create({});
  const node = G.makeUpdreamResult(state, { taskId: 'task-one', projectId: '123', model: 'image-exact', prompt: '雨夜', submittedAt: 1 }, { x: 10, y: 20 });
  assert.equal(node.status, 'running');
  assert.equal(node.name, 'UPdream 图片 · image-exact');
  assert.deepEqual([node.x, node.y], [10, 20]);
  assert.equal(state.edges.length, 0);
  const snapshot = G.snapshotGraph(state);
  Object.assign(node, { status: 'ready', dataUrl: png, width: 4, height: 4, updream: { ...node.updream, taskStatus: 'completed', resultUrls: ['https://cdn.example.com/out.png'] } });
  G.restoreGraph(state, snapshot);
  const live = state.nodes.find((item) => item.id === node.id);
  assert.equal(live.status, 'ready');
  assert.equal(live.updream.taskStatus, 'completed');
  const restored = G.create(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored.nodes[0].updream, live.updream);
  const old = G.create({ nodes: [{ id: 'old', type: 'result', status: 'ready', dataUrl: png, width: 4, height: 4, updream: { taskId: '', projectId: 7 } }] });
  assert.equal(old.nodes[0].updream, undefined);
  assert.equal(old.nodes[0].status, 'ready');
  assert.throws(() => G.makeUpdreamResult(state, { taskId: 'x y' }), /无效/);
});
