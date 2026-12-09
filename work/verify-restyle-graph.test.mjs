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

test('画风迁移模板一步撤销，专用连线和草稿可重开', () => {
  const {state,a,b} = board();
  const history = G.createHistory();
  history.record(state);
  const layers = G.makeRestyleFlow(state,a);
  const id = layers.flow.id;
  const step = (name) => state.nodes.find((node) => node.flow?.id===id && node.flow.step===name);
  const flat = step('flat'), generate = step('generate'), proportions = step('proportions');
  assert.equal(G.flowInputs(state,layers)[0].node,a);
  assert.throws(() => G.connect(state,b.id,flat.id), /专用输入/);
  assert.throws(() => G.connect(state,proportions.id,generate.id), /只接受平涂/);
  assert.throws(() => G.connect(state,step('result').id,layers.id), /循环|一个来源|参考图/);
  assert.throws(() => G.buildJob(state,generate.id), /确认平涂/);
  layers.flow.draft = {part:'tail_L'};
  const reloaded = G.create(JSON.parse(JSON.stringify(state)));
  assert.equal(reloaded.edges.length,6);
  assert.deepEqual(reloaded.nodes.find((node) => node.id===layers.id).flow.draft,{part:'tail_L'});
  history.undo(state);
  assert.equal(state.nodes.length,2);
});

test('空流程可分别载入原图与主风格图，复制后使用新流程 ID', () => {
  const state = G.create(), layers = G.makeRestyleFlow(state);
  const character = G.flowInputs(state,layers)[0].node;
  const generator = state.nodes.find((node) => node.type==='generate');
  assert.equal(G.flowSourceRevision(state,layers),'');
  assert.equal(G.flowStyleInputs(state,generator).main.name,'主风格图');
  Object.assign(character,{dataUrl:png,width:1,height:1});
  assert.ok(G.flowSourceRevision(state,layers));
  const copied = G.pasteNodes(state,G.copyNodes(state,state.nodes.map((node) => node.id)),{x:20,y:40});
  const copiedGenerator = state.nodes.find((node) => copied.includes(node.id) && node.type==='generate');
  assert.notEqual(copiedGenerator.flow.id,generator.flow.id);
  assert.ok(copied.includes(G.flowStyleInputs(state,copiedGenerator).main.id));
});

test('阶段二分区的 12 个部位可排序，支持裁切标签和检测透明层冲突', () => {
  const Flow = new Function('CanvasGraph',readFileSync(new URL('./restyle-flow.js',import.meta.url),'utf8') + '\nreturn RestyleFlow;')(G);
  const parts = Flow.validateParts(Flow.phase2Parts);
  assert.equal(parts.length,12);
  assert.deepEqual(parts.map((part) => part.index),Array.from({length:12},(_,i) => i+1));
  const layers = new Map([['back_hair',Uint8Array.of(255,0,255)],['leg_L',Uint8Array.of(0,255,255)]]);
  const size = {width:3,height:1};
  assert.deepEqual(Flow.partition(size,parts,null,layers),{labels:null,overlap:1,mismatches:0});
  assert.deepEqual(Flow.partition(size,parts,null,layers,true).labels,Uint8Array.of(1,2,2));
  assert.deepEqual(Flow.partition(size,[...parts].reverse(),null,layers,true).labels,Uint8Array.of(1,2,1));
  assert.equal(Flow.partition(size,parts,Uint8Array.of(1,2,1),layers).mismatches,1);
  assert.throws(() => Flow.partition(size,parts,Uint8Array.of(1,2,255),layers),/未声明/);
});

test('生图只使用已确认平涂、主风格、裁片，旧输入的结果不填充新占位', () => {
  const {state,a,b} = board();
  const layers=G.makeRestyleFlow(state,a), id=layers.flow.id;
  const byStep=(step) => state.nodes.find((node) => node.flow?.id===id && node.flow.step===step);
  const props=byStep('proportions'),flat=byStep('flat'),gen=byStep('generate'),slot=byStep('result'),main=byStep('style');
  const asset={dataUrl:png,width:11,height:23};
  Object.assign(main,asset);
  G.connect(state,b.id,gen.id,'画风参考');
  G.publishFlow(state,layers,G.flowSourceRevision(state,layers),asset);
  G.publishFlow(state,props,G.flowSourceRevision(state,props),asset);
  G.publishFlow(state,flat,G.flowSourceRevision(state,flat),asset);
  gen.customWidth=1125;
  gen.customHeight=2000;
  const first=G.buildJob(state,gen.id), revision=G.flowSourceRevision(state,gen);
  assert.deepEqual(first.references.map(({id,role}) => [id,role]),[[flat.id,'构图参考'],[main.id,'画风参考'],[b.id,'画风参考']]);
  assert.deepEqual(first.output,{width:1125,height:2000,ratio:'custom',format:'png',background:'opaque'});
  assert.equal(first.variants,1);
  main.dataUrl=png.replace('go=','AA=');
  const old=G.saveFlowGeneration(state,gen,first,asset,{id:'attempt-old',inputRevision:revision,sequence:1});
  assert.equal(old.flow.archived,true);
  assert.equal(slot.dataUrl,'');
  const next=G.buildJob(state,gen.id);
  assert.equal(G.saveFlowGeneration(state,gen,next,asset,{id:'attempt-new',inputRevision:G.flowSourceRevision(state,gen),sequence:2}),slot);
  // Unpublished edits retain the published version until the upstream explicitly confirms.
  layers.flow.draft={changed:true};
  assert.equal(G.buildJob(state,gen.id).references[0].dataUrl,png);
  G.publishFlow(state,layers,G.flowSourceRevision(state,layers),asset);
  assert.throws(() => G.buildJob(state,gen.id),/确认平涂/);
});

test('已采纳候选和定稿可独立撤销，修整候选不覆盖旧稿', () => {
  const {state,a} = board();
  const entry=G.makeRestyleFlow(state,a);
  const generator=state.nodes.find((node) => node.flow?.id===entry.flow.id && node.type==='generate');
  const base=state.nodes.find((node) => node.flow?.id===entry.flow.id && node.type==='result');
  Object.assign(base,{dataUrl:png,width:10,height:20,status:'ready'});
  G.flowPick(state,base,'accept');
  G.flowPick(state,base,'final');
  const candidate=G.flowDerivedResult(state,base,{dataUrl:png,width:10,height:20},{effect:'copy'});
  assert.equal(candidate.flow.baseId,base.id);
  assert.equal(G.flowInputs(state,candidate)[0].edge.role,G.flowLocalRole);
  const history=G.createHistory();
  history.record(state);
  G.flowPick(state,candidate,'accept');
  assert.equal(generator.flow.final,base.id);
  history.undo(state);
  assert.equal(generator.flow.accepted,base.id);
  const restored=G.create(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.nodes.find((node) => node.id===generator.id).flow.final,base.id);
  assert.equal(restored.nodes.find((node) => node.id===base.id).dataUrl,png);
  assert.throws(() => G.connect(state,candidate.id,base.id,G.flowLocalRole),/一个输入|循环/);
});
