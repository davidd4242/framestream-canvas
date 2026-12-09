import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const W = new Function(readFileSync(new URL('./restyle-warp.js', import.meta.url), 'utf8') + '\nreturn RestyleWarp;')();
const size = { width: 400, height: 700 };
const aspect = size.width / size.height;
const box = { x: 0.2, y: 0.08, width: 0.6, height: 0.86 };
const points = W.autoPoints(box, aspect);
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const image = () => {
  const data = new Uint8ClampedArray(size.width * size.height * 4).fill(255);
  for (let y = 56; y < 658; y++) for (let x = 120; x < 280; x++) data.set([40 + (x % 80), y % 200, 90, 255], (y * size.width + x) * 4);
  return { data, ...size };
};

test('人物框与模板初始点', () => {
  const found = W.silhouette(image());
  near(found.x, 0.3, 0.01, 'x');
  near(found.y, 0.08, 0.01, 'y');
  near(found.height, 0.86, 0.01, 'h');
  near(W.measure(points, aspect).heads, 6, 0.05, 'heads');
});

test('缺点或身体不可测时对应项为 null', () => {
  const m = W.measure(points, aspect, { bodyUnmeasured: true });
  assert.equal(m.heads, null);
  assert.equal(m.shoulder, null);
  assert.ok(m.eyeWidth > 0);
  assert.equal(W.measure({}, aspect).faceWidth, null);
});

test('强度 0 时变形为恒等', () => {
  const plan = W.plan({ points, size, box, styleMetrics: { heads: 3, eyeWidth: 0.4 }, strength: 0 });
  const source = image();
  const out = W.render(source, plan.grid);
  assert.equal(out.height, size.height);
  let worst = 0;
  for (let i = 0; i < out.data.length; i++) worst = Math.max(worst, Math.abs(out.data[i] - source.data[i]));
  assert.ok(worst <= 1, String(worst));
});

test('强度 1 时量出的比例等于目标比例，脚底与总高不变', () => {
  const style = { heads: 4.5, legRatio: 0.6, shoulder: 1.2, faceWidth: 0.72, eyeWidth: 0.31, eyeHeight: 0.2, eyeGap: 0.3, eyePos: 0.66, mouthPos: 0.84 };
  const plan = W.plan({ points, size, box, styleMetrics: style, strength: 1 });
  assert.equal(plan.factor, 1);
  const got = W.measure(plan.points, aspect);
  for (const key of W.metricKeys.filter((k) => k !== 'eyeHeight')) near(got[key], style[key], style[key] * 0.02, key);
  const own = W.measure(points, aspect);
  near(got.eyeHeight / (got.eyeWidth * got.faceWidth), own.eyeHeight / (own.eyeWidth * own.faceWidth), 0.02 * own.eyeHeight / (own.eyeWidth * own.faceWidth), '眼睛等比');
  near(plan.points.footL[1], points.footL[1], 1e-9, 'foot');
  near(plan.points.headTop[1], points.headTop[1], 1e-9, 'top');
});

test('预设只改头身比，覆盖值优先', () => {
  const own = W.measure(points, aspect);
  near(W.blend(own, own, 1, { preset: 'moe5' }).heads, 5, 1e-9, 'preset');
  near(W.blend(own, own, 1, { preset: 'moe5', overrides: { heads: 4 } }).heads, 4, 1e-9, 'override');
});

test('头顶空间不够时画布向上扩展且不超过 15%', () => {
  const tight = { x: 0.2, y: 0, width: 0.6, height: 0.98 };
  const p = W.autoPoints({ ...tight, y: 0.001 }, aspect);
  for (const key of Object.keys(p)) p[key] = [p[key][0], Math.min(1, p[key][1] + 0.01)];
  const plan = W.plan({ points: p, size, box: tight, styleMetrics: { heads: 3.5 }, strength: 1 });
  assert.ok(plan.grid.pad > 0 && plan.grid.pad <= Math.round(size.height * 0.15), String(plan.grid.pad));
  assert.equal(W.render(image(), plan.grid).height, size.height + plan.grid.pad);
});

test('极端比例会自动降低强度到不折叠', () => {
  const plan = W.plan({ points, size, box, strength: 1, overrides: { heads: 2, eyeWidth: 0.45, eyeGap: 0.1, mouthPos: 0.6, eyePos: 0.8 } });
  assert.ok(plan.factor < 1, String(plan.factor));
  assert.equal(plan.fold.folded, false);
  assert.ok(plan.grid.map.every(Number.isFinite));
});

test('透明底的透明像素不渗色', () => {
  const source = image();
  for (let i = 0; i < source.data.length; i += 4) if (source.data[i] === 255 && source.data[i + 2] === 255) source.data[i + 3] = 0;
  const plan = W.plan({ points, size, box, styleMetrics: { heads: 5 }, strength: 1 });
  const out = W.render(source, plan.grid);
  for (let i = 0; i < out.data.length; i += 4) if (out.data[i + 3] > 200) assert.ok(out.data[i + 2] < 200);
});

test('重绘提示词与脸部裁切', () => {
  const text = W.buildPrompt({ notes: '细棕线，眼睛细长半阖，虹膜分层', detail: 'strict', styleNames: ['画风脸部', '画风局部'] });
  for (const part of ['@角色原图', '@画风脸部', '@画风局部', '细棕线', '虹膜分层', '禁止', '完全一致']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('半阖') && !text.includes('@画风图') && !text.includes('@比例图'));
  const own = W.measure(points, aspect);
  near(W.blend(own, { eyeHeight: own.eyeHeight * 0.4 }, 1).eyeHeight, own.eyeHeight, 1e-9, '风格眼高不单独迁移');
  const turned = W.blend(own, { faceWidth: 0.5, eyeGap: 0.5, eyeWidth: 0.1, eyeSpan: 0.2 }, 1, { styleTurned: true });
  near(turned.faceWidth, own.faceWidth, 1e-9, '斜脸不迁移脸宽');
  near(turned.eyeGap, own.eyeGap, 1e-9, '斜脸不迁移眼距');
  near(turned.eyeWidth, 0.2 / own.faceWidth, 1e-9, '斜脸按近侧眼');
  const below = W.patchBox(points, size);
  assert.ok(below.y >= points.chin[1] * size.height - 1 && below.y + below.height <= size.height);
  const plain = W.buildPrompt({ notes: '  ', detail: 'x' });
  assert.ok(!plain.includes('画法要点') && !plain.includes('@画风脸部'));
  const crop = W.faceBox(points, size);
  assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.width <= size.width && crop.height > 0);
  assert.equal(W.faceBox({}, size), null);
});

test('出图后按人物框重新对齐关键点', () => {
  const moved = { x: 0.1, y: 0.02, width: 0.72, height: 1.032 * 0.92 };
  const mapped = W.remapPoints(points, box, moved);
  near(mapped.headTop[1], moved.y + (points.headTop[1] - box.y) / box.height * moved.height, 1e-9, 'top');
  near(mapped.footL[0], moved.x + (points.footL[0] - box.x) / box.width * moved.width, 1e-9, 'foot');
  const same = W.remapPoints(points, box, box);
  for (const name of Object.keys(points)) { near(same[name][0], points[name][0], 1e-12, name); near(same[name][1], points[name][1], 1e-12, name); }
  assert.equal(W.remapPoints(points, null, moved), points);
});

test('画风分级转成程度描述，本图没有的进禁止项', () => {
  const notes = '线稿：深棕细线。线宽 2/5，线色深度 2/5\n阴影：浅粉阴影。反差 2/5，边缘硬度 1/5，层数 2\n本图没有：纯黑粗描边、边缘光';
  const parsed = W.parseGrades(notes);
  assert.deepEqual(parsed.grades, { lineWidth: 2, lineDark: 2, shadeContrast: 2, shadeHard: 1 });
  assert.equal(parsed.absent, '纯黑粗描边、边缘光');
  assert.ok(!parsed.text.includes('/5') && parsed.text.includes('深棕细线'));
  const text = W.buildPrompt({ notes, detail: 'balanced', styleNames: ['画风脸部'] });
  for (const part of ['不要加粗描边', '不用纯黑', '阴影浅淡', '完全柔和', '不要出现：纯黑粗描边、边缘光、高反差硬边阴影', '不要比参考更重']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('明显变化') && !text.includes('2/5'));
  assert.equal(text.split('纯黑粗描边').length, 2, '去重');
  assert.ok(W.buildPrompt({ notes: '', detail: 'x', force: 'light' }).includes('轻度靠拢'));
  const vector = W.buildPrompt({ notes: '', detail: 'balanced', transparent: true, vector: true });
  assert.ok(vector.includes('透明背景') && vector.includes('矢量：'));
  assert.ok(!W.buildPrompt({ notes: '', detail: 'balanced' }).includes('矢量：'));
  assert.ok(!W.buildPrompt({ notes: '线稿：粗黑线。线宽 4/5', detail: 'x' }).includes('不要出现'));
});

test('多张风格图：比例逐项平均，量不到的项跳过', () => {
  const avg = W.averageMetrics([{ heads: 7.45, legRatio: 3.6, eyeGap: null }, { heads: 6.1, legRatio: 3.0, eyeGap: null }, { heads: 6.4 }, null]);
  near(avg.heads, (7.45 + 6.1 + 6.4) / 3, 1e-9, 'heads');
  near(avg.legRatio, 3.3, 1e-9, 'legRatio');
  assert.equal(avg.eyeGap, null);
  assert.equal(W.averageMetrics([]), null);
  const real = W.measure(points, aspect);
  assert.deepEqual(W.averageMetrics([real]), real);
});

test('多张风格图：提示词写明同一位画师，单张时不写', () => {
  const many = W.buildPrompt({ notes: '', detail: 'balanced', styleNames: ['画风脸部 1', '画风脸部 2', '画风局部 1'], sameArtist: true });
  assert.match(many, /同一位画师/);
  assert.match(many, /@画风脸部 1 与 @画风脸部 2 与 @画风局部 1/);
  assert.match(many, /禁止：/);
  const one = W.buildPrompt({ notes: '', detail: 'balanced', styleNames: ['画风脸部'] });
  assert.doesNotMatch(one, /同一位画师/);
});
