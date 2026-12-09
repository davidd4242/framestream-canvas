import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const G = new Function(readFileSync(new URL('./graph.js', import.meta.url), 'utf8') + '\nreturn CanvasGraph;')();
const png = 'data:image/png;base64,iVBORw0KGgo=';
const board = () => {
  const state = G.create({});
  const a = G.addNode(state, 'reference', { name: '目标', dataUrl: png, width: 10, height: 20 });
  const b = G.addNode(state, 'reference', { name: '风格', dataUrl: png, width: 10, height: 20 });
  return { state, a, b };
};

test('两个输入口按连线顺序分配；风格图最多 4 张，目标图只能一张', () => {
  const { state, a, b } = board();
  const card = G.addRestyle(state, a.id);
  G.connect(state, b.id, card.id);
  const sources = G.restyleSources(state, card.id);
  assert.equal(sources.target, a);
  assert.equal(sources.style, b);
  assert.deepEqual(sources.styles, [b]);
  const more = [1, 2, 3].map(() => G.addNode(state, 'reference', { dataUrl: png }));
  for (const node of more) G.connect(state, node.id, card.id);
  assert.deepEqual(G.restyleSources(state, card.id).styles.map((node) => node.id), [b.id, ...more.map((node) => node.id)]);
  const fifth = G.addNode(state, 'reference', { dataUrl: png });
  assert.throws(() => G.connect(state, fifth.id, card.id), /最多 4 张/);
  assert.throws(() => G.connect(state, fifth.id, card.id, '迁移目标图'), /一张目标图/);
  const edges = state.edges.length;
  G.connect(state, b.id, card.id, '迁移风格图');
  assert.equal(state.edges.length, edges, '重复连线沿用原有连线');
});

test('多张风格图：当前那张按 activeStyle 取；不能互换；参数规范化', () => {
  const { state, a, b } = board();
  const c = G.addNode(state, 'reference', { name: '风格2', dataUrl: png, width: 10, height: 20 });
  const card = G.addRestyle(state, a.id, b.id);
  G.connect(state, c.id, card.id);
  card.restyle = G.normalizeRestyle({ activeStyle: c.id, ratioFrom: 'average',
    styleBank: { [b.id]: { points: { chin: [0.4, 0.3] }, turned: true, manual: ['chin'] }, 'bad id!': { points: {} } } });
  assert.equal(G.restyleSources(state, card.id).style, c);
  assert.equal(card.restyle.ratioFrom, 'average');
  assert.deepEqual(Object.keys(card.restyle.styleBank), [b.id]);
  assert.deepEqual(card.restyle.styleBank[b.id].points, { chin: [0.4, 0.3] });
  assert.equal(card.restyle.styleBank[b.id].turned, true);
  assert.equal(G.swapRestyleSources(state, card.id), false);
  card.restyle = G.normalizeRestyle({ activeStyle: 'gone', ratioFrom: 'x' });
  assert.equal(G.restyleSources(state, card.id).style, b);
  assert.equal(card.restyle.ratioFrom, 'active');
  assert.deepEqual(G.normalizeRestyle({}).styleBank, {});
});

test('互换时关键点跟着图走；草稿往返保留角色', () => {
  const { state, a, b } = board();
  const card = G.addRestyle(state, a.id, b.id);
  card.restyle = G.normalizeRestyle({ points: { target: { chin: [0.5, 0.2] } }, bodyUnmeasured: { target: true }, strength: 9,
    manual: { target: ['chin'] }, confidence: { target: { chin: 0.4 } } });
  assert.equal(card.restyle.strength, 1);
  assert.ok(G.swapRestyleSources(state, card.id));
  assert.equal(G.restyleSources(state, card.id).target, b);
  assert.deepEqual(card.restyle.points.style, { chin: [0.5, 0.2] });
  assert.equal(card.restyle.bodyUnmeasured.style, true);
  assert.deepEqual(card.restyle.manual.style, ['chin']);
  assert.deepEqual(card.restyle.confidence.style, { chin: 0.4 });
  const restored = G.create(JSON.parse(JSON.stringify(state)));
  assert.equal(G.restyleSources(restored, card.id).target.id, b.id);
  assert.equal(G.restyleSources(restored, card.id).style.id, a.id);
});

test('输出结果节点、复制粘贴与撤销', () => {
  const { state, a, b } = board();
  const card = G.addRestyle(state, a.id, b.id);
  const history = G.createHistory();
  history.record(state, 'restyle:x');
  card.restyle = G.normalizeRestyle({ strength: 0.3 });
  history.undo(state);
  assert.equal(state.nodes.find((n) => n.id === card.id).restyle.strength, 0.8);
  const result = G.makeRestyleResult(state, card.id, { dataUrl: png, width: 10, height: 22 });
  assert.equal(result.status, 'ready');
  assert.equal(result.height, 22);
  const ids = G.pasteNodes(state, G.copyNodes(state, [a.id, b.id, card.id]), { x: 0, y: 900 });
  const copy = ids.find((id) => state.nodes.find((n) => n.id === id).type === 'restyle');
  assert.ok(G.restyleSources(state, copy).style);
});

test('手动点、置信度、画风力度随卡片保存，互换时跟着图走', () => {
  const n = G.normalizeRestyle({ manual: { target: ['chin', 'chin', 'bad name', 3] }, confidence: { style: { chin: 1.7, mouth: 0.333, x: 'a' } }, force: 'heavy' });
  assert.deepEqual(n.manual, { target: ['chin'], style: [] });
  assert.deepEqual(n.confidence, { target: {}, style: { chin: 1, mouth: 0.33 } });
  assert.equal(n.force, 'medium');
  assert.equal(G.normalizeRestyle({ force: 'light' }).force, 'light');
  assert.equal(n.format, 'png');
  for (const f of ['png', 'png-transparent']) assert.equal(G.normalizeRestyle({ format: f }).format, f);
  for (const f of ['svg', 'svg-transparent']) assert.equal(G.normalizeRestyle({ format: f }).format, 'png');
  assert.equal(G.normalizeRestyle({ format: 'gif' }).format, 'png');
});
