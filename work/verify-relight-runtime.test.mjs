// F5（design-relight.md §3.4–3.6）：重新打光的运行时与本地后处理。
// 全部使用合成图与 mock fetch：不联网、不调用真实模型。RELIGHT_BENCH=1 时额外跑 3 次 1440×2560 取中位数。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import './graph.js';
import './runtime.js';

const R = globalThis.CanvasRuntime;
const L = R.relightLimits;

function useGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  });
}

// ---------- 合成图 ----------
const toLinear = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const fromLinear = (v) => 255 * (v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noise(x, y, seed = 1) {
  let h = Math.imul(x + 0x9e37 * seed, 0x85ebca6b) ^ Math.imul(y + 0x7f4a * seed, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0x7fffffff - 1;
}

// 一个「立绘」：头 / 躯干 / 手臂组成轮廓，内部有随机色块、深色线稿和逐像素纹理；
// alpha=true 时背景透明、轮廓带约 3 px 的半透明过渡。(ox, oy) 为整数像素平移，用来模拟模型挪动角色。
function character(W, H, { seed = 1, alpha = false, ox = 0, oy = 0 } = {}) {
  const rand = mulberry32(seed);
  const unit = Math.min(W, H);
  const shape = (cx, cy, rx, ry, color) => ({ cx: cx * W, cy: cy * H, rx: rx * unit, ry: ry * unit, color });
  const body = [
    shape(0.5, 0.2, 0.2, 0.22, [236, 200, 176]),
    shape(0.5, 0.58, 0.3, 0.42, [70, 110, 190]),
    shape(0.24 + rand() * 0.04, 0.55, 0.08, 0.3, [220, 180, 160]),
    shape(0.74 + rand() * 0.04, 0.55, 0.08, 0.3, [220, 180, 160]),
  ];
  const details = Array.from({ length: 26 }, () => shape(0.3 + rand() * 0.4, 0.08 + rand() * 0.8,
    0.015 + rand() * 0.06, 0.015 + rand() * 0.06,
    [60 + rand() * 190, 60 + rand() * 190, 60 + rand() * 190].map(Math.round)));
  const backdrop = alpha ? [] : Array.from({ length: 10 }, () => shape(rand(), rand(), 0.05 + rand() * 0.12,
    0.05 + rand() * 0.12, [120 + rand() * 120, 120 + rand() * 120, 120 + rand() * 120].map(Math.round)));
  const line = Math.max(1.5, unit / 300), ink = [34, 26, 40];
  const distance = (s, px, py) => {
    const dx = (px - s.cx) / s.rx, dy = (py - s.cy) / s.ry;
    return (Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(s.rx, s.ry);
  };
  const near = (s, px, py) => Math.abs(px - s.cx) <= s.rx + line && Math.abs(py - s.cy) <= s.ry + line;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const px = x - ox + 0.5, py = y - oy + 0.5, o = 4 * (y * W + x);
    let silhouette = Infinity;
    for (const s of body) if (near(s, px, py) || silhouette === Infinity) silhouette = Math.min(silhouette, distance(s, px, py));
    let color = alpha ? [0, 0, 0] : [150 + 70 * (px / W), 168, 200 - 50 * (py / H)];
    let inked = false;
    for (const s of backdrop) {
      if (!near(s, px, py)) continue;
      const d = distance(s, px, py);
      if (d < 0) color = s.color;
    }
    for (const s of [...body, ...details]) {
      if (!near(s, px, py)) continue;
      const d = distance(s, px, py);
      if (d < 0) { color = s.color; inked = false; }
      if (Math.abs(d) < line / 2 && silhouette < line) inked = true;
    }
    const grain = noise(Math.floor(px), Math.floor(py), seed) * 14;
    const value = inked ? ink : silhouette < 0 || !alpha ? color.map((c) => c + grain) : color;
    data[o] = value[0]; data[o + 1] = value[1]; data[o + 2] = value[2];
    data[o + 3] = alpha ? Math.round(255 * Math.min(1, Math.max(0, 0.5 - silhouette / 3))) : 255;
  }
  return { width: W, height: H, data };
}

// 暖色、左暗右亮且上亮下暗的目标光照（线性光倍率）。
const warmLight = (W, H) => (x, y, c) => {
  const t = 0.7 * (x / W) + 0.3 * (1 - y / H);
  return [[0.45, 1.15], [0.4, 1.0], [0.35, 0.8]][c].reduce((low, high) => low + (high - low) * t);
};
const nightLight = (W, H) => (x, y, c) => [0.32, 0.38, 0.55][c] * (0.8 + 0.4 * (x / W));

function flatten({ width, height, data }, matte = 128) {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    for (let c = 0; c < 3; c += 1) out[i + c] = data[i + c] * a + matte * (1 - a);
    out[i + 3] = 255;
  }
  return { width, height, data: out };
}

function applyLight({ width, height, data }, light) {
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0, o = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, o += 4) {
    for (let c = 0; c < 3; c += 1) out[o + c] = fromLinear(toLinear[data[o + c]] * light(x + 0.5, y + 0.5, c));
    out[o + 3] = data[o + 3];
  }
  return { width, height, data: out };
}

// 模拟模型丢细节：RGB 盒式模糊 + 一点噪声。
function degrade({ width, height, data }, radius, seed = 9) {
  const blurred = new Float32Array(data.length);
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const xx = Math.min(width - 1, Math.max(0, x + k)), o = 4 * (y * width + xx);
      for (let c = 0; c < 3; c += 1) sum[c] += data[o + c];
      n += 1;
    }
    for (let c = 0; c < 3; c += 1) blurred[4 * (y * width + x) + c] = sum[c] / n;
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const o = 4 * (y * width + x), sum = [0, 0, 0];
    let n = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const yy = Math.min(height - 1, Math.max(0, y + k)), p = 4 * (yy * width + x);
      for (let c = 0; c < 3; c += 1) sum[c] += blurred[p + c];
      n += 1;
    }
    for (let c = 0; c < 3; c += 1) out[o + c] = sum[c] / n + noise(x, y, seed) * 4;
    out[o + 3] = 255;
  }
  return { width, height, data: out };
}

// ---------- 指标 ----------
function meanAbs(a, b) {
  let sum = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (!a.data[i + 3] && !b.data[i + 3]) continue;
    for (let c = 0; c < 3; c += 1) sum += Math.abs(a.data[i + c] - b.data[i + c]);
    n += 3;
  }
  return sum / n;
}

function luminance({ width, height, data }) {
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i += 1) out[i] = 0.2126 * data[4 * i] + 0.7152 * data[4 * i + 1] + 0.0722 * data[4 * i + 2];
  return out;
}

// 高频（像素 − 7×7 均值）的相关系数，衡量线稿 / 纹理是否保留。
function detailCorrelation(a, b) {
  const { width, height } = a;
  const high = (plane) => {
    const out = new Float32Array(plane.length);
    for (let y = 3; y < height - 3; y += 1) for (let x = 3; x < width - 3; x += 1) {
      let sum = 0;
      for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) sum += plane[(y + dy) * width + x + dx];
      out[y * width + x] = plane[y * width + x] - sum / 49;
    }
    return out;
  };
  const ha = high(luminance(a)), hb = high(luminance(b));
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < ha.length; i += 1) { sab += ha[i] * hb[i]; saa += ha[i] ** 2; sbb += hb[i] ** 2; }
  return sab / Math.sqrt(saa * sbb);
}

// 逐像素恢复出来的光照倍率 result/source（线性光）与真值的误差，只统计源图不太暗的通道。
function gainError(source, result, light) {
  const errors = [];
  const { width, height } = source;
  for (let y = 0, o = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, o += 4) {
    if (source.data[o + 3] < 255) continue;
    for (let c = 0; c < 3; c += 1) {
      const s = toLinear[source.data[o + c]];
      if (s < 0.05) continue;
      errors.push(Math.abs(toLinear[result.data[o + c]] / s - light(x + 0.5, y + 0.5, c)));
    }
  }
  errors.sort((a, b) => a - b);
  return { mean: errors.reduce((sum, v) => sum + v, 0) / errors.length, p95: errors[Math.floor(errors.length * 0.95)] };
}

const fixed = (value, digits = 3) => Number(value).toFixed(digits);

// ---------- 迁移 ----------
test('源图 × 渐变：迁移后恢复渐变，线稿与纹理来自原图', (t) => {
  const W = 720, H = 1280, light = warmLight(W, H);
  const source = character(W, H, { seed: 3 });
  const ideal = applyLight(source, light);
  const model = degrade(ideal, 2);
  const { image: prepared, prep } = R.prepareRelightSource(source);
  assert.deepEqual([prepared.width, prepared.height, prep.alphaFrom], [W, H, null]);
  const post = R.relightPostprocess(source, model, prep);
  assert.equal(post.mode, 'transfer');
  assert.equal(post.drift.flagged, false);
  assert.ok(post.drift.score < L.driftOk, `drift ${post.drift.score}`);
  assert.ok(Math.hypot(post.drift.measuredShift.x, post.drift.measuredShift.y) < 0.75);

  const gain = gainError(source, post.image, light);
  const errResult = meanAbs(post.image, ideal), errModel = meanAbs(model, ideal);
  const detailResult = detailCorrelation(post.image, ideal), detailModel = detailCorrelation(model, ideal);
  const detailSource = detailCorrelation(post.image, source);
  t.diagnostic(`迁移 720×1280：倍率误差 mean ${fixed(gain.mean, 4)} p95 ${fixed(gain.p95, 4)}；`
    + `与理想图平均差 ${fixed(errResult, 2)} 级（模型原图 ${fixed(errModel, 2)} 级）；`
    + `高频相关 ${fixed(detailResult, 4)}（模型原图 ${fixed(detailModel, 4)}，与源图 ${fixed(detailSource, 4)}）；`
    + `drift ${fixed(post.drift.score)}；耗时 ${fixed(post.stats.timings.total, 1)} ms`);
  assert.ok(gain.mean < 0.02 && gain.p95 < 0.05, '渐变倍率被恢复');
  assert.ok(errResult < 1.5, '与理想结果平均差 < 1.5 级');
  assert.ok(errResult < errModel / 3, '比模型原图更接近理想结果');
  assert.ok(detailResult > 0.995 && detailModel < 0.9, '细节来自原图而不是模型');

  const raw = R.relightPostprocess(source, model, prep, { compose: 'raw' });
  assert.equal(raw.mode, 'raw');
  assert.deepEqual(raw.image.data, raw.model.data);
  assert.ok(meanAbs(raw.image, model) < 0.01, 'raw 模式直接给模型原图');
  const half = R.relightPostprocess(source, model, prep, { strength: 0 });
  assert.ok(meanAbs(half.image, source) < 0.6, '强度 0 等于原图');
});

test('源图极暗处按低频亮度渐变混入模型结果，比值裁在 [0.15, 4]', () => {
  const W = 320, H = 320;
  const source = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0, o = 0; y < H; y += 1) for (let x = 0; x < W; x += 1, o += 4) {
    const value = x < W / 2 ? 4 : 180;
    source.data.set([value, value, value, 255], o);
  }
  const model = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let o = 0; o < model.data.length; o += 4) model.data.set([90, 60, 30, 255], o);
  const { image, stats } = R.transferLighting(source, model);
  const at = (x, y) => Array.from(image.data.slice(4 * (y * W + x), 4 * (y * W + x) + 3));
  assert.deepEqual(at(10, 160), [90, 60, 30], '暗区用模型颜色');
  const right = at(310, 160);
  const expected = [90, 60, 30].map((m) => Math.round(fromLinear(toLinear[180] * Math.min(4, Math.max(0.15, toLinear[m] / toLinear[180])))));
  right.forEach((value, c) => assert.ok(Math.abs(value - expected[c]) <= 1, `亮区 = S × ratio，通道 ${c}`));
  assert.ok(stats.darkFraction > 0.4 && stats.darkFraction < 0.6);
  assert.ok(stats.ratio.min >= L.ratioMin - 1e-6 && stats.ratio.max <= L.ratioMax + 1e-6);
});

// ---------- 硬光：保边迁移（light.softness < 0.2） ----------
// 阶跃光照：x < edge 为冷色暗部（约 0.3 倍），右侧为暖色亮部；交界是一条竖直硬边。
const stepLight = (edge) => (x, y, c) => (x < edge ? [0.3, 0.34, 0.45] : [1.15, 1.0, 0.8])[c];
// 三档（亮 / 半调 / 暗）的倾斜硬边，交界线为斜线：用来检查斜向交界也不被磨平。
const tierLight = (W, H) => (x, y, c) => {
  const u = x / W + 0.35 * (y / H);
  return (u < 0.42 ? [0.28, 0.32, 0.42] : u < 0.62 ? [0.62, 0.6, 0.58] : [1.15, 1.0, 0.8])[c];
};

// 交界处的过渡宽度（像素）：逐列平均恢复出来的亮度倍率 result/source（线性光），
// 取左右平台（距交界 span−20～span px）作 0 / 100 %，统计落在 10 %–90 % 之间的列数。
function transitionWidth(source, result, edge, span = 80) {
  const { width, height } = source, sum = new Float64Array(2 * span), count = new Float64Array(2 * span);
  const lum = (d, o) => 0.2126 * toLinear[d[o]] + 0.7152 * toLinear[d[o + 1]] + 0.0722 * toLinear[d[o + 2]];
  for (let y = Math.round(height * 0.1); y < height * 0.9; y += 1) for (let i = 0; i < 2 * span; i += 1) {
    const x = edge - span + i, o = 4 * (y * width + x), s = lum(source.data, o);
    if (source.data[o + 3] < 255 || s < 0.05) continue;
    sum[i] += lum(result.data, o) / s;
    count[i] += 1;
  }
  const profile = Array.from(sum, (value, i) => value / count[i]);
  const plateau = (from, to) => profile.slice(from, to).reduce((a, b) => a + b, 0) / (to - from);
  const low = plateau(0, 20), high = plateau(2 * span - 20, 2 * span);
  const ramp = profile.filter((value) => { const t = (value - low) / (high - low); return t > 0.1 && t < 0.9; }).length;
  return { width: ramp, low, high };
}

// 在模型图上「改画」几条源图没有的深色细线（模拟模型改了线稿 / 五官描线）。
function redraw(image, seed = 5) {
  const { width, height } = image, out = { width, height, data: image.data.slice() }, rand = mulberry32(seed);
  const marks = new Uint8Array(width * height);
  for (let stroke = 0; stroke < 14; stroke += 1) {
    const x0 = width * (0.2 + 0.6 * rand()), y0 = height * (0.1 + 0.8 * rand()), angle = rand() * Math.PI, length = 40 + 80 * rand();
    for (let t = 0; t <= length; t += 0.5) for (let k = -1; k <= 1; k += 1) {
      const x = Math.round(x0 + Math.cos(angle) * t - Math.sin(angle) * k), y = Math.round(y0 + Math.sin(angle) * t + Math.cos(angle) * k);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const o = 4 * (y * width + x);
      out.data[o] = 34; out.data[o + 1] = 26; out.data[o + 2] = 40;
      marks[y * width + x] = 1;
    }
  }
  return { image: out, marks };
}

function meanAbsAt(a, b, marks) {
  let sum = 0, n = 0;
  for (let i = 0; i < marks.length; i += 1) {
    if (!marks[i]) continue;
    for (let c = 0; c < 3; c += 1) sum += Math.abs(a.data[4 * i + c] - b.data[4 * i + c]);
    n += 3;
  }
  return sum / n;
}

test('硬光：阶跃光照的交界保持锐利（旧低通把它磨成渐变），细节仍来自原图', (t) => {
  const W = 720, H = 1280, edge = 400, light = stepLight(edge);
  const source = character(W, H, { seed: 3 });
  const ideal = applyLight(source, light);
  const model = degrade(ideal, 2);
  const { prep } = R.prepareRelightSource(source);
  const soft = R.relightPostprocess(source, model, prep);
  const hard = R.relightPostprocess(source, model, prep, { softness: 0.1 });
  assert.equal(soft.stats.transfer.edge, 0, '不给 softness 时是原来的低通');
  assert.equal(hard.stats.transfer.edge, 1);
  const before = transitionWidth(source, soft.image, edge), after = transitionWidth(source, hard.image, edge);
  const own = transitionWidth(source, model, edge), truth = transitionWidth(source, ideal, edge);
  const detailBefore = detailCorrelation(soft.image, ideal), detailAfter = detailCorrelation(hard.image, ideal);
  const errBefore = meanAbs(soft.image, ideal), errAfter = meanAbs(hard.image, ideal);
  t.diagnostic(`阶跃 720×1280（交界 x=${edge}）：过渡宽度 旧 ${before.width} px → 新 ${after.width} px`
    + `（模型图自身 ${own.width} px，理想 ${truth.width} px；倍率平台 ${fixed(after.low)} / ${fixed(after.high)}，理想 ${fixed(truth.low)} / ${fixed(truth.high)}）；`
    + `与理想图平均差 旧 ${fixed(errBefore, 2)} → 新 ${fixed(errAfter, 2)} 级；高频相关 旧 ${fixed(detailBefore, 4)} → 新 ${fixed(detailAfter, 4)}；`
    + `迁移耗时 ${fixed(hard.stats.timings.transfer, 1)} ms（旧 ${fixed(soft.stats.timings.transfer, 1)} ms）`);
  assert.ok(before.width >= 20, `对照：旧实现把硬边磨成 ${before.width} px 的渐变`);
  assert.ok(after.width <= 6 && after.width <= own.width + 3, `新实现过渡 ${after.width} px`);
  assert.ok(before.width >= 5 * after.width, '过渡宽度至少缩到旧实现的 1/5');
  assert.ok(Math.abs(after.low - truth.low) < 0.03 && Math.abs(after.high - truth.high) < 0.03, '两侧平台的倍率被恢复');
  assert.ok(errAfter < errBefore * 0.6 && errAfter < 1.5, '更接近理想图');
  // 理想图的高频里含那条硬边，而模型图自身的交界有约 4 px 宽，所以这里的上限略低于渐变光照的 0.995。
  assert.ok(detailAfter > 0.99 && detailAfter >= detailBefore, '细节来自原图');

  // 中等软硬（0.4）介于两者之间；柔光（≥ 0.6）与原来逐字节相同。
  const medium = R.relightPostprocess(source, model, prep, { softness: 0.4 });
  const mid = transitionWidth(source, medium.image, edge).width;
  t.diagnostic(`softness 0.4（保边 ${fixed(medium.stats.transfer.edge, 2)}）：过渡 ${mid} px`);
  assert.ok(mid > after.width && mid < before.width);
  for (const softness of [0.6, 1]) {
    const same = R.relightPostprocess(source, model, prep, { softness });
    assert.equal(same.stats.transfer.edge, 0);
    assert.deepEqual(same.image.data, soft.image.data, `softness ${softness} 与原实现一致`);
  }
});

test('硬光：斜向三档交界、渐变光照、改画的线稿与透明立绘', (t) => {
  const W = 720, H = 1280;
  const source = character(W, H, { seed: 3 });
  const { prep } = R.prepareRelightSource(source);
  // 斜向的亮 / 半调 / 暗三档
  {
    const light = tierLight(W, H), ideal = applyLight(source, light), model = degrade(ideal, 2);
    const soft = R.relightPostprocess(source, model, prep), hard = R.relightPostprocess(source, model, prep, { softness: 0 });
    const errSoft = meanAbs(soft.image, ideal), errHard = meanAbs(hard.image, ideal);
    const detail = detailCorrelation(hard.image, ideal);
    t.diagnostic(`斜向三档：与理想图差 旧 ${fixed(errSoft, 2)} → 新 ${fixed(errHard, 2)} 级；高频相关 旧 ${fixed(detailCorrelation(soft.image, ideal), 4)} → 新 ${fixed(detail, 4)}`);
    assert.ok(errHard < errSoft * 0.6 && errHard < 1.5);
    assert.ok(detail > 0.995);
  }
  // 渐变光照在硬光模式下仍被正确恢复（与「源图 × 渐变」同一标准）
  {
    const light = warmLight(W, H), ideal = applyLight(source, light), model = degrade(ideal, 2);
    const post = R.relightPostprocess(source, model, prep, { softness: 0.1 });
    const gain = gainError(source, post.image, light), detail = detailCorrelation(post.image, ideal);
    t.diagnostic(`硬光 × 渐变：倍率误差 mean ${fixed(gain.mean, 4)} p95 ${fixed(gain.p95, 4)}；与理想图差 ${fixed(meanAbs(post.image, ideal), 2)} 级；高频相关 ${fixed(detail, 4)}`);
    assert.ok(gain.mean < 0.02 && gain.p95 < 0.05, '渐变倍率被恢复');
    assert.ok(meanAbs(post.image, ideal) < 1.5);
    assert.ok(detail > 0.995);
  }
  // 模型改画了源图没有的细线：硬光模式也不把它搬进结果
  {
    const light = stepLight(400), ideal = applyLight(source, light);
    const { image: model, marks } = redraw(degrade(ideal, 2));
    const soft = R.relightPostprocess(source, model, prep), hard = R.relightPostprocess(source, model, prep, { softness: 0.1 });
    const leakSoft = meanAbsAt(soft.image, ideal, marks), leakHard = meanAbsAt(hard.image, ideal, marks);
    const leakModel = meanAbsAt(model, ideal, marks), detail = detailCorrelation(hard.image, ideal);
    t.diagnostic(`改画细线处与理想图差：模型原图 ${fixed(leakModel, 2)}，旧 ${fixed(leakSoft, 2)}，新 ${fixed(leakHard, 2)} 级；新高频相关 ${fixed(detail, 4)}`);
    assert.equal(hard.drift.flagged, false);
    assert.ok(leakHard < leakModel / 10 && leakHard < leakSoft * 1.25, '改画的细线没有被搬进结果（与旧低通相当）');
    assert.ok(detail > 0.99);
  }
  // 透明立绘：alpha 逐像素等于源，交界同样保持锐利
  {
    const figure = character(480, 720, { seed: 6, alpha: true }), { prep: alphaPrep, image: prepared } = R.prepareRelightSource(figure);
    const light = stepLight(250), ideal = applyLight(figure, light);
    const post = R.relightPostprocess(figure, applyLight(prepared, light), alphaPrep, { softness: 0.1 });
    const soft = R.relightPostprocess(figure, applyLight(prepared, light), alphaPrep);
    assert.equal(post.alphaApplied, true);
    for (let i = 3; i < figure.data.length; i += 4) if (post.image.data[i] !== figure.data[i]) assert.fail('alpha 不等');
    const width = transitionWidth(figure, post.image, 250, 70).width, before = transitionWidth(figure, soft.image, 250, 70).width;
    t.diagnostic(`透明 480×720：过渡 旧 ${before} px → 新 ${width} px；与理想图差 ${fixed(meanAbs(post.image, ideal), 2)} 级`);
    assert.ok(width <= 5 && before >= 3 * width);
  }
});

// ---------- 漂移 ----------
function shiftedModel(W, H, shift, { seed = 3, light = warmLight(W, H), alpha = false } = {}) {
  const moved = character(W, H, { seed, alpha, ox: shift.x, oy: shift.y });
  return applyLight(alpha ? flatten(moved) : moved, light);
}

test('平移 2% 以内被测出并校正，校正后迁移结果仍接近理想图', (t) => {
  const W = 720, H = 1280, light = warmLight(W, H);
  const source = character(W, H, { seed: 3 });
  const ideal = applyLight(source, light);
  const { prep } = R.prepareRelightSource(source);
  for (const shift of [{ x: 14, y: 0 }, { x: -10, y: 18 }, { x: 0, y: -25 }]) {
    const model = shiftedModel(W, H, shift);
    const drift = R.measureRelightDrift(source, model, prep);
    const error = Math.hypot(drift.shift.x - shift.x, drift.shift.y - shift.y);
    const post = R.relightPostprocess(source, model, prep);
    const aligned = R.restoreRelightGeometry(model, prep, { shift: drift.shift });
    const unaligned = R.restoreRelightGeometry(model, prep);
    t.diagnostic(`平移 (${shift.x}, ${shift.y}) px = (${fixed(shift.x / W * 100, 2)}%, ${fixed(shift.y / H * 100, 2)}%)：`
      + `测得 (${fixed(drift.shift.x, 2)}, ${fixed(drift.shift.y, 2)})，误差 ${fixed(error, 2)} px；drift ${fixed(drift.score)}；`
      + `对齐后与理想图差 ${fixed(meanAbs(aligned, ideal), 2)} 级（未对齐 ${fixed(meanAbs(unaligned, ideal), 2)}）；`
      + `迁移结果差 ${fixed(meanAbs(post.image, ideal), 2)} 级`);
    assert.equal(drift.status, 'corrected');
    assert.equal(drift.flagged, false);
    assert.ok(error < 1, '平移估计误差 < 1 px');
    assert.ok(meanAbs(aligned, ideal) < meanAbs(unaligned, ideal) / 4);
    assert.equal(post.drift.status, 'corrected');
    assert.ok(meanAbs(post.image, ideal) < 1.5);
  }
});

test('硬光：平移被测出并校正，交界随角色一起对齐且保持锐利', (t) => {
  const W = 720, H = 1280, edge = 400, light = stepLight(edge);
  const source = character(W, H, { seed: 3 });
  const ideal = applyLight(source, light);
  const { prep } = R.prepareRelightSource(source);
  for (const shift of [{ x: 14, y: 0 }, { x: -10, y: 18 }]) {
    // 模型把角色连同它身上的光影一起挪了：光照在角色坐标里，校正后应与理想图对齐。
    const moved = character(W, H, { seed: 3, ox: shift.x, oy: shift.y });
    const model = degrade(applyLight(moved, (x, y, c) => light(x - shift.x, y - shift.y, c)), 2);
    const post = R.relightPostprocess(source, model, prep, { softness: 0.1 });
    const width = transitionWidth(source, post.image, edge).width;
    t.diagnostic(`平移 (${shift.x}, ${shift.y})：${post.drift.status}，测得 (${fixed(post.drift.shift.x, 2)}, ${fixed(post.drift.shift.y, 2)})；`
      + `过渡 ${width} px；与理想图差 ${fixed(meanAbs(post.image, ideal), 2)} 级`);
    assert.equal(post.drift.status, 'corrected');
    assert.ok(Math.hypot(post.drift.shift.x - shift.x, post.drift.shift.y - shift.y) < 1);
    assert.ok(width <= 6, `过渡 ${width} px`);
    assert.ok(meanAbs(post.image, ideal) < 1.5);
  }
});

test('平移 10% 与内容被替换判为漂移：不迁移、不套源 alpha，并给出标记', (t) => {
  const W = 720, H = 1280;
  const source = character(W, H, { seed: 3 });
  const { prep } = R.prepareRelightSource(source);
  const cases = [
    ['平移 x 10%', shiftedModel(W, H, { x: 72, y: 0 })],
    ['平移 y 10%', shiftedModel(W, H, { x: 0, y: -128 })],
    ['平移 (7%, 7%)', shiftedModel(W, H, { x: 50, y: 90 })],
    ['换了内容', applyLight(character(W, H, { seed: 11 }), warmLight(W, H))],
  ];
  for (const [label, model] of cases) {
    const post = R.relightPostprocess(source, model, prep);
    t.diagnostic(`${label}：drift ${fixed(post.drift.score)}（相关 ${fixed(post.drift.correlation)}）→ ${post.drift.status}`);
    assert.equal(post.drift.status, 'drift', label);
    assert.equal(post.drift.flagged, true);
    assert.equal(post.drift.message, '角色可能有改动');
    assert.equal(post.mode, 'raw');
    assert.equal(post.alphaApplied, false);
    assert.equal(post.image, post.model);
    assert.ok(meanAbs(post.image, model) < 0.01, '直接使用模型原图');
  }
  const transparent = character(400, 640, { seed: 4, alpha: true });
  const moved = shiftedModel(400, 640, { x: 40, y: 0 }, { seed: 4, alpha: true, light: nightLight(400, 640) });
  const post = R.relightPostprocess(transparent, moved, R.prepareRelightSource(transparent).prep);
  assert.equal(post.drift.status, 'drift');
  assert.equal(post.alphaApplied, false);
  assert.ok(post.image.data.every((value, i) => i % 4 !== 3 || value === 255), '漂移时不套用源 alpha');
});

// ---------- 透明 ----------
function redDisk(W, H) {
  const data = new Uint8ClampedArray(W * H * 4), r = Math.min(W, H) * 0.35;
  for (let y = 0, o = 0; y < H; y += 1) for (let x = 0; x < W; x += 1, o += 4) {
    const d = Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2) - r;
    const grain = noise(x, y, 5) * 10;
    data.set([215 + grain, 35 + grain / 2, 45], o);
    data[o + 3] = Math.round(255 * Math.min(1, Math.max(0, 0.5 - d / 4)));
  }
  return { width: W, height: H, data };
}

const saturation = (data, o) => {
  const max = Math.max(data[o], data[o + 1], data[o + 2]), min = Math.min(data[o], data[o + 1], data[o + 2]);
  return max ? (max - min) / max : 0;
};

function edgeSaturation(image, source, floor = 0.1) {
  let sum = 0, n = 0, worst = 1;
  for (let o = 0; o < source.data.length; o += 4) {
    const a = source.data[o + 3];
    if (a === 0 || a === 255 || a < floor * 255) continue;
    const value = saturation(image.data, o);
    sum += value; n += 1; worst = Math.min(worst, value);
  }
  return { mean: sum / n, worst, count: n };
}

test('透明立绘：alpha 逐像素等于源，边缘去灰边', (t) => {
  const W = 400, H = 600;
  for (const [name, light] of [['暖光', warmLight(W, H)], ['夜景', nightLight(W, H)]]) {
    const source = redDisk(W, H);
    const { prep, image: prepared } = R.prepareRelightSource(source);
    assert.equal(prep.alphaFrom, 'source');
    assert.ok(prepared.data.every((value, i) => i % 4 !== 3 || value === 255), '发给模型的是压平的不透明图');
    const model = applyLight(prepared, light);
    const core = saturation(source.data, 4 * (H / 2 * W + W / 2));
    const naive = edgeSaturation(model, source);
    for (const compose of ['transfer', 'raw']) {
      const post = R.relightPostprocess(source, model, prep, { compose });
      assert.equal(post.alphaApplied, true);
      for (let i = 3; i < source.data.length; i += 4) {
        if (post.image.data[i] !== source.data[i]) assert.fail(`${compose} alpha 第 ${(i - 3) / 4} 像素不等`);
        if (post.model.data[i] !== source.data[i]) assert.fail(`${compose} model alpha 第 ${(i - 3) / 4} 像素不等`);
      }
      const edge = edgeSaturation(post.image, source);
      t.diagnostic(`${name} ${compose}：边缘 ${edge.count} 像素饱和度 mean ${fixed(edge.mean)} 最低 ${fixed(edge.worst)}；`
        + `中心 ${fixed(core)}；不去灰边时 mean ${fixed(naive.mean)}；估计背景 ${post.stats.matte}`);
      assert.ok(edge.mean > core * 0.95 && edge.worst > core * 0.85, `${name} ${compose} 边缘无灰`);
      assert.ok(naive.mean < core * 0.8, '对照：直接套 alpha 会发灰');
    }
  }
  const figure = character(480, 720, { seed: 6, alpha: true });
  const { prep, image: prepared } = R.prepareRelightSource(figure);
  const post = R.relightPostprocess(figure, applyLight(prepared, nightLight(480, 720)), prep);
  assert.equal(post.drift.status, 'aligned');
  for (let i = 3; i < figure.data.length; i += 4) assert.equal(post.image.data[i], figure.data[i]);
  const flat = R.relightPostprocess(figure, applyLight(prepared, nightLight(480, 720)), prep, { keepAlpha: false });
  assert.equal(flat.alphaApplied, false);
  assert.ok(flat.image.data.every((value, i) => i % 4 !== 3 || value === 255), '不保持透明时输出不透明');
});

// ---------- 几何 ----------
test('准备与还原几何：补边到 1:3～3:1、长边 ≤ 2048，裁回后与源一致', () => {
  const wide = character(900, 200, { seed: 7, alpha: true });
  const a = R.prepareRelightSource(wide);
  assert.deepEqual([a.image.width, a.image.height], [900, 300]);
  assert.deepEqual(a.prep.pad, { left: 0, top: 50, right: 0, bottom: 50 });
  assert.deepEqual(Array.from(a.image.data.slice(0, 4)), [128, 128, 128, 255], '补边用中性灰');
  assert.ok(meanAbs(R.restoreRelightGeometry(a.image, a.prep), flatten(wide)) < 0.01);

  const tall = character(400, 2400, { seed: 8 });
  const b = R.prepareRelightSource(tall);
  assert.deepEqual([b.prep.paddedWidth, b.prep.paddedHeight, b.image.width, b.image.height], [800, 2400, 683, 2048]);
  assert.ok(b.image.width * 3 >= b.image.height);
  const back = R.restoreRelightGeometry(b.image, b.prep);
  assert.deepEqual([back.width, back.height], [400, 2400]);
  assert.ok(detailCorrelation(back, tall) > 0.6 && meanAbs(back, tall) < 8, '缩小再放大后仍对得上');

  const big = character(1440, 2560, { seed: 9 });
  const c = R.prepareRelightSource(big);
  assert.deepEqual([c.image.width, c.image.height, c.prep.crop.width, c.prep.crop.height], [1152, 2048, 1152, 2048]);
  // 模型若返回 2 倍尺寸（宽高比一致），仍能还原；宽高比不符时报中文错误。
  const doubled = { width: 2304, height: 4096, data: new Uint8ClampedArray(2304 * 4096 * 4).fill(200) };
  assert.deepEqual([R.restoreRelightGeometry(doubled, c.prep).width, R.restoreRelightGeometry(doubled, c.prep).height], [1440, 2560]);
  assert.throws(() => R.restoreRelightGeometry({ width: 1000, height: 1000, data: new Uint8ClampedArray(4e6) }, c.prep), /宽高比/u);
  assert.throws(() => R.prepareRelightSource({ width: 2, height: 2, data: new Uint8ClampedArray(3) }), /像素数据无效/u);
});

// ---------- 运行时（mock 浏览器边界 + mock /relight） ----------
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];

function browserSandbox(t, { onDecode, onSchedule } = {}) {
  const registry = new Map();
  const counts = { encode: 0 };
  const timers = new Set();
  let serial = 0;
  const register = (image) => {
    const bytes = Buffer.from([...pngSignature, ...Buffer.from(`relight-test-${serial += 1}`)]);
    const dataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
    registry.set(dataUrl, { width: image.width, height: image.height, data: Uint8ClampedArray.from(image.data) });
    return { dataUrl, bytes };
  };
  const nativeSet = globalThis.setTimeout, nativeClear = globalThis.clearTimeout;
  useGlobal(t, 'setTimeout', (callback, ms, ...args) => {
    const id = nativeSet(() => { timers.delete(id); callback(...args); }, ms);
    timers.add(id);
    onSchedule?.(ms);
    return id;
  });
  useGlobal(t, 'clearTimeout', (id) => { timers.delete(id); nativeClear(id); });
  useGlobal(t, 'location', { href: 'http://127.0.0.1:8765/canvas.html' });
  useGlobal(t, 'createImageBitmap', undefined);
  useGlobal(t, 'OffscreenCanvas', undefined);
  useGlobal(t, 'FileReader', class {
    readAsArrayBuffer(blob) { blob.arrayBuffer().then((data) => { this.result = data; this.onload(); }); }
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
      const image = registry.get(dataUrl);
      if (!image) { queueMicrotask(() => this.onerror?.()); return; }
      this.naturalWidth = image.width;
      this.naturalHeight = image.height;
      this.data = image.data;
      queueMicrotask(() => this.onload?.());
    }
    async decode() {
      if (!registry.has(this.dataUrl)) throw new Error('decode failed');
      await onDecode?.(this.dataUrl);
    }
  });
  useGlobal(t, 'document', { createElement(tag) {
    assert.equal(tag, 'canvas');
    let pixels;
    const canvas = {
      width: 0, height: 0,
      toDataURL(type) {
        assert.equal(type, 'image/png');
        counts.encode += 1;
        return register({ width: canvas.width, height: canvas.height, data: pixels }).dataUrl;
      },
      getContext: () => ({
        canvas,
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: ({ data }) => { pixels = Uint8ClampedArray.from(data); },
        getImageData: () => ({ data: Uint8ClampedArray.from(pixels) }),
        drawImage(image, x, y, w, h) {
          assert.deepEqual([x, y, w, h], [0, 0, image.naturalWidth, image.naturalHeight]);
          pixels = Uint8ClampedArray.from(image.data);
        },
      }),
    };
    return canvas;
  } });
  return { registry, register, counts, timers };
}

function trackListeners(signal) {
  const live = new Set();
  const add = signal.addEventListener.bind(signal), remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (type, listener, options) => { live.add(listener); add(type, listener, options); };
  signal.removeEventListener = (type, listener, options) => { live.delete(listener); remove(type, listener, options); };
  return live;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('relightImage：按 §3.4 契约发 1 次 POST /relight，回写透明结果与模型原图', async (t) => {
  const box = browserSandbox(t);
  const W = 240, H = 384, light = warmLight(W, H);
  const source = character(W, H, { seed: 12, alpha: true });
  const { dataUrl: sourceUrl } = box.register(source);
  const lighting = box.register({ width: 4, height: 3, data: new Uint8ClampedArray(48).fill(90) }).dataUrl;
  const requests = [];
  useGlobal(t, 'fetch', async (url, options) => {
    requests.push({ url: String(url), options, body: JSON.parse(options.body) });
    const sent = box.registry.get(requests.at(-1).body.source.dataUrl);
    const { bytes } = box.register(applyLight(sent, light));
    return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
  });
  const result = await R.relightImage({
    source: { dataUrl: sourceUrl, width: W, height: H }, lighting: { dataUrl: lighting },
    prompt: '目标光照：\n- 主光：直射阳光，从画面右前方斜上方照射。', processing: { denoise: false },
  });
  assert.equal(requests.length, 1);
  const [{ url, options, body }] = requests;
  assert.equal(url, 'http://127.0.0.1:8765/relight');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.deepEqual([options.mode, options.credentials, options.redirect], ['same-origin', 'omit', 'error']);
  assert.deepEqual(Object.keys(body).sort(), ['lighting', 'processing', 'prompt', 'source', 'version']);
  assert.equal(body.version, 1);
  assert.deepEqual(body.processing, { denoise: false });
  assert.deepEqual(body.lighting, { dataUrl: lighting });
  assert.match(body.prompt, /画面右前方/u);
  const sent = box.registry.get(body.source.dataUrl);
  assert.deepEqual([sent.width, sent.height], [W, H]);
  assert.ok(sent.data.every((value, i) => i % 4 !== 3 || value === 255), '发送的是压平的不透明图');
  assert.equal(body.source.dataUrl, result.prepared.dataUrl);

  assert.deepEqual([result.width, result.height, result.mode, result.transparency], [W, H, 'transfer', 'source']);
  assert.equal(result.drift.status, 'aligned');
  const final = box.registry.get(result.dataUrl), model = box.registry.get(result.modelDataUrl);
  for (let i = 3; i < source.data.length; i += 4) {
    assert.equal(final.data[i], source.data[i]);
    assert.equal(model.data[i], source.data[i]);
  }
  assert.ok(meanAbs(final, applyLight(source, light)) < 2.5);
  assert.ok(result.stats.timings.total >= 0 && result.stats.model.width === W);
  assert.equal(box.timers.size, 0, '不留定时器');

  requests.length = 0;
  const textOnly = await R.relightImage({ source: { dataUrl: sourceUrl }, lighting: null, prompt: '仅文字', output: { compose: 'raw' } });
  assert.equal(requests.length, 1);
  assert.equal('lighting' in requests[0].body, false, '仅文字模式省略 lighting');
  assert.equal(textOnly.mode, 'raw');
  assert.equal(textOnly.dataUrl, textOnly.modelDataUrl);

  const switched = await R.recomposeRelight({ source: { dataUrl: sourceUrl }, model: result.modelDataUrl, output: { compose: 'transfer' } });
  assert.ok(meanAbs(box.registry.get(switched.dataUrl), final) < 0.75, '0 次调用切回迁移结果');
  assert.equal(requests.length, 1, 'recompose 不发请求');
});

test('取消：发送前、请求中、解码挂起、后处理中取消都不留状态，也不再写结果', async (t) => {
  const W = 160, H = 240;
  const source = character(W, H, { seed: 13, alpha: true });
  const request = (url) => ({ source: { dataUrl: url }, lighting: null, prompt: '月光' });

  await t.test('已取消的信号：0 次请求', async (t) => {
    const box = browserSandbox(t);
    const { dataUrl } = box.register(source);
    let calls = 0;
    useGlobal(t, 'fetch', async () => { calls += 1; });
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(R.relightImage(request(dataUrl), { signal: controller.signal }), { name: 'AbortError', message: '重新打光已取消。' });
    assert.equal(calls, 0);
  });

  await t.test('请求进行中取消', async (t) => {
    const box = browserSandbox(t);
    const { dataUrl } = box.register(source);
    const controller = new AbortController();
    const listeners = trackListeners(controller.signal);
    let fetchSignal;
    const started = Promise.withResolvers();
    useGlobal(t, 'fetch', (_url, options) => {
      fetchSignal = options.signal;
      started.resolve();
      return new Promise((_, reject) => fetchSignal.addEventListener('abort', () => reject(fetchSignal.reason), { once: true }));
    });
    const pending = R.relightImage(request(dataUrl), { signal: controller.signal });
    await started.promise;
    const encodes = box.counts.encode;
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError', message: '重新打光已取消。' });
    await settle();
    assert.equal(fetchSignal.aborted, true);
    assert.equal(box.timers.size, 0, '超时定时器已清除');
    assert.equal(listeners.size, 0, '调用方 signal 上的监听已移除');
    assert.equal(box.counts.encode, encodes, '没有写出结果');
  });

  await t.test('模型图解码挂起时取消', async (t) => {
    const hang = Promise.withResolvers();
    let modelUrl;
    const box = browserSandbox(t, { onDecode: (url) => (url === modelUrl ? hang.promise : undefined) });
    t.after(() => hang.resolve());
    const { dataUrl } = box.register(source);
    const controller = new AbortController();
    const listeners = trackListeners(controller.signal);
    const decoding = Promise.withResolvers();
    useGlobal(t, 'fetch', async (_url, options) => {
      const sent = box.registry.get(JSON.parse(options.body).source.dataUrl);
      const registered = box.register(sent);
      modelUrl = registered.dataUrl;
      queueMicrotask(decoding.resolve);
      return new Response(registered.bytes, { headers: { 'Content-Type': 'image/png' } });
    });
    const pending = R.relightImage(request(dataUrl), { signal: controller.signal });
    await decoding.promise;
    await settle();
    const encodes = box.counts.encode;
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await settle();
    assert.equal(box.timers.size, 0);
    assert.equal(listeners.size, 0);
    hang.resolve();
    await settle();
    assert.equal(box.counts.encode, encodes);
  });

  await t.test('后处理阶段之间取消', async (t) => {
    const controller = new AbortController();
    let armed = false;
    const box = browserSandbox(t, { onSchedule: (ms) => { if (armed && ms === 0) controller.abort(); } });
    const { dataUrl } = box.register(source);
    const listeners = trackListeners(controller.signal);
    useGlobal(t, 'fetch', async (_url, options) => {
      const sent = box.registry.get(JSON.parse(options.body).source.dataUrl);
      armed = true;
      return new Response(box.register(sent).bytes, { headers: { 'Content-Type': 'image/png' } });
    });
    const pending = R.relightImage(request(dataUrl), { signal: controller.signal });
    await assert.rejects(pending, { name: 'AbortError', message: '重新打光已取消。' });
    await settle();
    assert.equal(box.counts.encode, 1, '只编码过发送的源图，结果没有写出');
    assert.equal(listeners.size, 0);
    assert.equal(box.timers.size, 0);
  });
});

test('超时与错误映射为中文消息，输入无效时不发请求', async (t) => {
  const box = browserSandbox(t);
  const source = character(64, 96, { seed: 14 });
  const { dataUrl } = box.register(source);
  const base = { source: { dataUrl }, lighting: null, prompt: '顶光' };

  useGlobal(t, 'fetch', (_url, options) => new Promise((_, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  }));
  await assert.rejects(R.relightImage(base, { timeoutMs: 30 }), { message: '重新打光超时（超过 1 秒没有返回），可以重试。' });
  await settle();
  assert.equal(box.timers.size, 0);

  const statuses = [
    [400, '打光参数无效'], [403, '来源校验'], [404, '还不支持重新打光'], [413, '过大'], [415, '类型不受支持'],
    [422, '模型拒绝'], [429, '正在生成别的图'], [503, 'Magpie'], [504, '超时'], [500, 'HTTP 500'],
  ];
  for (const [status, text] of statuses) {
    useGlobal(t, 'fetch', async () => Response.json({ error: 'internal detail' }, { status }));
    await assert.rejects(R.relightImage(base), (error) => error.message.includes(text) && /\p{Script=Han}/u.test(error.message), String(status));
  }
  useGlobal(t, 'fetch', async () => Response.json({ error: '模型拒绝：内容不合规。' }, { status: 422 }));
  await assert.rejects(R.relightImage(base), { message: '模型拒绝：内容不合规。' });
  useGlobal(t, 'fetch', async () => new Response('busy', { status: 429, headers: { 'Content-Type': 'text/plain' } }));
  await assert.rejects(R.relightImage(base), /正在生成别的图/u);
  useGlobal(t, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(R.relightImage(base), { message: '无法连接本机打光服务，请确认本机预览服务正在运行后重试。' });
  useGlobal(t, 'fetch', async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(R.relightImage(base), { message: '打光接口没有返回 PNG。' });
  useGlobal(t, 'fetch', async () => new Response(Buffer.from('not png'), { headers: { 'Content-Type': 'image/png' } }));
  await assert.rejects(R.relightImage(base), (error) => /\p{Script=Han}/u.test(error.message));
  const square = box.register({ width: 50, height: 50, data: new Uint8ClampedArray(50 * 50 * 4).fill(200) });
  useGlobal(t, 'fetch', async () => new Response(square.bytes, { headers: { 'Content-Type': 'image/png' } }));
  await assert.rejects(R.relightImage(base), /宽高比与源图不符/u);
  assert.equal(box.timers.size, 0);

  let calls = 0;
  useGlobal(t, 'fetch', async () => { calls += 1; });
  const invalid = [
    [{ ...base, prompt: '  ' }, /光照描述不能为空/u],
    [{ ...base, prompt: 'x'.repeat(12_001) }, /不能超过 12000/u],
    [{ ...base, prompt: 'a\0b' }, /无效字符/u],
    [{ ...base, lighting: { dataUrl: 'data:image/jpeg;base64,AAAA' } }, /光照参考图必须是 PNG/u],
    [{ ...base, source: { dataUrl: 'https://example.com/a.png' } }, /有效的立绘/u],
    [{ ...base, processing: { denoise: 'yes' } }, /降噪/u],
  ];
  for (const [request, message] of invalid) await assert.rejects(R.relightImage(request), message);
  useGlobal(t, 'location', { href: 'file:///Users/me/canvas.html' });
  await assert.rejects(R.relightImage(base), { message: '请在本机预览中使用重新打光。' });
  assert.equal(calls, 0);
  assert.equal(R.relightErrorMessage(503, null), '本机图像模型服务（Magpie）不可用，请确认服务已启动后重试。');
});

test('性能：1440×2560 透明立绘的本地准备与后处理（柔光低通 / 硬光保边）', (t) => {
  const W = 1440, H = 2560, light = warmLight(W, H);
  const source = character(W, H, { seed: 21, alpha: true });
  const runs = process.env.RELIGHT_BENCH ? 3 : 1;
  for (const softness of [undefined, 0.1]) {
    const samples = [];
    let last;
    for (let run = 0; run < runs; run += 1) {
      const prepareStart = performance.now();
      const { image, prep } = R.prepareRelightSource(source);
      const prepareMs = performance.now() - prepareStart;
      const model = applyLight(image, light);
      const post = R.relightPostprocess(source, model, prep, { softness });
      samples.push({ prepareMs, postMs: post.stats.timings.total, timings: post.stats.timings });
      last = { post, prep };
    }
    samples.sort((a, b) => a.postMs - b.postMs);
    const median = samples[Math.floor(samples.length / 2)];
    const { post, prep } = last;
    t.diagnostic(`${softness === undefined ? '低通' : `硬光 softness ${softness}`} 1440×2560（模型 ${prep.width}×${prep.height}）：`
      + `准备 ${fixed(median.prepareMs, 0)} ms；后处理 ${fixed(median.postMs, 0)} ms`
      + `（${Object.entries(median.timings).filter(([key]) => key !== 'total').map(([key, ms]) => `${key} ${fixed(ms, 0)}`).join('，')}）；`
      + `drift ${fixed(post.drift.score)} ${post.drift.status}；与理想图差 ${fixed(meanAbs(post.image, applyLight(source, light)), 2)} 级`);
    for (let i = 3; i < source.data.length; i += 4) if (post.image.data[i] !== source.data[i]) assert.fail('alpha 不等');
    assert.equal(post.drift.flagged, false);
    assert.equal(post.stats.transfer.edge, softness === undefined ? 0 : 1);
    assert.ok(median.postMs < 3000, `后处理 ${median.postMs} ms（目标 ≤ 1500 ms，留出测试机负载余量）`);
  }
});
