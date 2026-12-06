// Spatial color alignment (D1–D4 of design-color-align.md). All repaints are mocks; no network, no model.
// ALIGN_BENCH=1 prints the comparison table used in report-color-align.md;
// ALIGN_BENCH_OLD=<path to the pre-change runtime.js> adds the old pipeline as a column.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import './graph.js';
import './runtime.js';

const R = globalThis.CanvasRuntime;
const limits = R.alignmentLimits;

function useGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  });
}

// Same platform boundary as verify-layers.test.mjs: canvases keep raw RGBA under a fake data URL.
function pixelSandbox(t) {
  const registered = new Map();
  const save = (width, height, pixels) => {
    const dataUrl = `data:image/png;base64,${Buffer.from(`spatial canvas ${registered.size}`).toString('base64')}`;
    registered.set(dataUrl, { width, height, pixels: pixels.slice() });
    return dataUrl;
  };
  const image = (dataUrl) => {
    assert.ok(registered.has(dataUrl), '只读取测试登记过的图像');
    return registered.get(dataUrl);
  };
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
        drawImage(bitmap, x, y, width, height) {
          assert.deepEqual([x, y, width, height], [0, 0, bitmap.naturalWidth, bitmap.naturalHeight]);
          pixels = bitmap.pixels.slice();
        },
      }),
    };
    return canvas;
  } });
  const raster = (width, height, color) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) pixels.set(color(x, y), 4 * (y * width + x));
    return { width, height, dataUrl: save(width, height, pixels) };
  };
  return { image, raster };
}

const parts = [
  { id: 'back', name: '背景', index: 7, color: '#f43643' },
  { id: 'subject', name: '主体', index: 2, color: '#24d65a' },
];

function maskFixture(width, height, value) {
  const result = R.emptyLabelMap(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) result[y * width + x] = value(x, y);
  return result;
}

// Deterministic per-pixel texture in [-1, 1].
function noise(x, y, seed = 1) {
  let h = Math.imul(x + 0x9e37 * seed, 0x85ebca6b) ^ Math.imul(y + 0x7f4a * seed, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0x7fffffff - 1;
}
const lerp = (a, b, t) => a.map((v, c) => v + (b[c] - v) * t);
const add = (rgb, offset) => rgb.map((v, c) => v + (Array.isArray(offset) ? offset[c] : offset));

function srgbLab([r, g, b]) {
  const linear = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [lr, lg, lb] = [r, g, b].map(linear);
  const f = (v) => v > 216 / 24389 ? Math.cbrt(v) : (24389 / 27 * v + 16) / 116;
  const x = f((0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047);
  const y = f(0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb);
  const z = f((0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const deltaE76 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// CIEDE2000, written out independently of the runtime (the metric's own difference formula).
function deltaE2000([l1, a1, b1], [l2, a2, b2]) {
  const rad = Math.PI / 180, ratio = (c) => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const g = (1 - ratio((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2)) / 2;
  const [p1, p2] = [(1 + g) * a1, (1 + g) * a2], [c1, c2] = [Math.hypot(p1, b1), Math.hypot(p2, b2)];
  const hue = (a, b) => (Math.atan2(b, a) / rad + 360) % 360, h1 = hue(p1, b1), h2 = hue(p2, b2), dh0 = h2 - h1;
  const step = !c1 || !c2 ? 0 : dh0 > 180 ? dh0 - 360 : dh0 < -180 ? dh0 + 360 : dh0;
  const h = !c1 || !c2 ? h1 + h2 : (h1 + h2) / 2 + (Math.abs(dh0) <= 180 ? 0 : h1 + h2 < 360 ? 180 : -180);
  const l = (l1 + l2) / 2, c = (c1 + c2) / 2;
  const t = 1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) - 0.2 * Math.cos((4 * h - 63) * rad);
  const dl = (l2 - l1) / (1 + 0.015 * (l - 50) ** 2 / Math.sqrt(20 + (l - 50) ** 2)), dc = (c2 - c1) / (1 + 0.045 * c);
  const dh = 2 * Math.sqrt(c1 * c2) * Math.sin(step * rad / 2) / (1 + 0.015 * c * t);
  const rotation = -2 * ratio(c) * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * rad);
  return Math.sqrt(Math.max(0, dl * dl + dc * dc + dh * dh + rotation * dc * dh));
}

/*
 * A background layer (index 7) under a subject (index 2). The fill is what the subject hides.
 * `background(x, y)` is the visible backdrop and also the ground truth behind the subject;
 * `painted(x, y, attempt)` is what the mock model returns inside the hole.
 */
function layerScene(sandbox, { width = 160, height = 128, inside, background, painted }) {
  const { raster } = sandbox;
  const labelMap = maskFixture(width, height, (x, y) => inside(x, y) ? 2 : 7);
  const fillMask = maskFixture(width, height, (x, y) => inside(x, y) ? 255 : 0);
  const source = raster(width, height, (x, y) => inside(x, y) ? [200, 60, 80, 255] : [...background(x, y), 255]);
  const calls = [];
  const repaintImage = async (job) => {
    calls.push(job.prompt);
    const key = job.layerRepaint.keyColor.match(/[a-f0-9]{2}/gu).map((byte) => parseInt(byte, 16));
    const attempt = calls.length;
    return raster(width, height, (x, y) => inside(x, y) ? [...painted(x, y, attempt), 255] : [...key, 255]);
  };
  const request = { source, labelMap, parts, fillMasks: { back: fillMask } };
  // `textureMatch: false` reproduces the pipeline without the D5 texture stage, for side-by-side comparisons.
  const split = async (runtime = R, extra = {}) => (await runtime.splitByMasks(request, { repaintImage, ...extra }))[1];
  const metrics = (layerDataUrl, runtime = R) => runtime.layerMetrics({ source, labelMap, partIndex: 7, fillMask, layerDataUrl });
  const realign = (rawDataUrl, strength) => R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask, rawDataUrl, strength });
  return { width, height, inside, background, source, labelMap, fillMask, calls, split, metrics, realign };
}

const circle = (cx, cy, radius) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
const horizontal = (width) => (x) => lerp([62, 88, 138], [214, 170, 112], x / (width - 1));

const samples = {
  // Spec test 1: horizontal gradient, the fill has an overall cast, a vertical ramp and texture.
  gradient: () => {
    const width = 240, ramp = horizontal(width);
    return {
      width, height: 200, inside: circle(120, 100, 60),
      background: (x, y) => add(ramp(x), 5 * noise(x, y, 3)),
      painted: (x, y) => add(add(ramp(x), [24, -6, 18]), 0.4 * (y - 100) + 5 * noise(x, y, 5)),
    };
  },
  // Control: the true backdrop with its own texture. Whatever it scores is the floor of each metric.
  'gradient-ideal': () => {
    const width = 240, ramp = horizontal(width);
    return {
      width, height: 200, inside: circle(120, 100, 60),
      background: (x, y) => add(ramp(x), 5 * noise(x, y, 3)),
      painted: (x, y) => add(ramp(x), 5 * noise(x, y, 5)),
    };
  },
  // Same defects in a small hole (radius 34 < 1.5 × the 24px band) with stronger texture inside.
  'gradient-small': () => {
    const width = 160, ramp = horizontal(width);
    return {
      width, height: 128, inside: circle(80, 64, 34),
      background: (x, y) => add(ramp(x), 2 * noise(x, y, 3)),
      painted: (x, y) => add(add(ramp(x), [24, -6, 18]), 0.6 * (y - 64) + 9 * noise(x, y, 5)),
    };
  },
  'gradient-small-ideal': () => {
    const width = 160, ramp = horizontal(width);
    return {
      width, height: 128, inside: circle(80, 64, 34),
      background: (x, y) => add(ramp(x), 2 * noise(x, y, 3)),
      painted: (x, y) => add(ramp(x), 9 * noise(x, y, 5)),
    };
  },
  // A vignette (radial falloff) backdrop; the model painted it flat with texture.
  vignette: () => {
    const width = 180, height = 140;
    const back = (x, y) => add([150, 132, 118], -95 * (((x - 90) / 90) ** 2 + ((y - 70) / 70) ** 2) / 2);
    return {
      width, height, inside: (x, y) => ((x - 70) / 46) ** 2 + ((y - 80) / 36) ** 2 <= 1,
      background: (x, y) => add(back(x, y), 2 * noise(x, y, 7)),
      painted: (x, y) => add([128, 112, 104], 8 * noise(x, y, 8)),
    };
  },
  // `gradient-small-ideal` and `vignette` paint 4–4.5× the backdrop's texture amplitude (9 or 8 vs 2), which is a real
  // contrast difference. These two keep their low-frequency setup but paint the backdrop's own texture amplitude.
  'gradient-small-matched': () => {
    const width = 160, ramp = horizontal(width);
    return {
      width, height: 128, inside: circle(80, 64, 34),
      background: (x, y) => add(ramp(x), 8 * noise(x, y, 3)),
      painted: (x, y) => add(ramp(x), 8 * noise(x, y, 5)),
    };
  },
  'vignette-matched': () => {
    const width = 180, height = 140;
    const back = (x, y) => add([150, 132, 118], -95 * (((x - 90) / 90) ** 2 + ((y - 70) / 70) ** 2) / 2);
    return {
      width, height, inside: (x, y) => ((x - 70) / 46) ** 2 + ((y - 80) / 36) ** 2 <= 1,
      background: (x, y) => add(back(x, y), 8 * noise(x, y, 7)),
      painted: (x, y) => add([128, 112, 104], 8 * noise(x, y, 8)),
    };
  },
  // Spec test 3: flat background, the model got it right.
  flat: () => ({
    width: 120, height: 96, inside: circle(60, 48, 26),
    background: () => [118, 140, 164],
    painted: () => [118, 140, 164],
  }),
  // Flat background with a pure cast; the global transform alone already handles it.
  'flat-cast': () => ({
    width: 120, height: 96, inside: circle(60, 48, 26),
    background: () => [118, 140, 164],
    painted: (x, y) => add([140, 128, 150], 4 * noise(x, y, 2)),
  }),
  // Spec test 4: the fill is a different subject than its surroundings.
  mismatch: () => {
    const width = 160, ramp = horizontal(width);
    return {
      width, height: 128, inside: circle(80, 64, 34),
      background: (x, y) => add(ramp(x), 2 * noise(x, y, 3)),
      painted: (x, y) => add([24, 190, 52], 6 * noise(x, y, 4)),
    };
  },
  // Spec performance size: 1344×1776, diagonal gradient plus vignette behind a large subject.
  large: () => {
    const width = 1344, height = 1776;
    const back = (x, y) => add(lerp([52, 78, 128], [218, 176, 120], (x + 0.4 * y) / (width + 0.4 * height)),
      -70 * (((x - 672) / 672) ** 2 + ((y - 888) / 888) ** 2) / 2);
    return {
      width, height, inside: (x, y) => ((x - 640) / 430) ** 2 + ((y - 1000) / 700) ** 2 <= 1,
      background: (x, y) => add(back(x, y), 2 * noise(x, y, 11)),
      painted: (x, y) => add(add(back(640, 1000), [14, -4, 10]), 0.02 * (y - 1000) + 8 * noise(x, y, 12)),
    };
  },
  // The hole touches two image borders.
  corner: () => {
    const width = 140, ramp = horizontal(width);
    return {
      width, height: 110, inside: circle(128, 6, 40),
      background: (x, y) => add(ramp(x), -0.4 * y),
      painted: (x, y) => add(add(ramp(x), [16, 4, 12]), 0.5 * y + 6 * noise(x, y, 9)),
    };
  },
};

// Interior fill pixels only (all four neighbours filled), luminance Laplacian variance.
function laplacianVariance({ pixels, width, height }, inside, margin = 1) {
  const luma = (x, y) => {
    const o = 4 * (y * width + x);
    return 0.299 * pixels[o] + 0.587 * pixels[o + 1] + 0.114 * pixels[o + 2];
  };
  const values = [];
  for (let y = margin; y < height - margin; y += 1) for (let x = margin; x < width - margin; x += 1) {
    if (![[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => inside(x + dx, y + dy))) continue;
    values.push(4 * luma(x, y) - luma(x + 1, y) - luma(x - 1, y) - luma(x, y + 1) - luma(x, y - 1));
  }
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
}

// Median over 8×8 blocks inside the fill of ΔE76(block mean, ground-truth block mean): low-frequency color error.
function groundTruthError({ pixels, width, height }, inside, background) {
  const errors = [];
  for (let by = 0; by + 8 <= height; by += 8) for (let bx = 0; bx + 8 <= width; bx += 8) {
    const got = [0, 0, 0], want = [0, 0, 0];
    let full = true;
    for (let y = by; y < by + 8 && full; y += 1) for (let x = bx; x < bx + 8; x += 1) {
      if (!inside(x, y)) { full = false; break; }
      const o = 4 * (y * width + x), truth = background(x, y);
      for (let c = 0; c < 3; c += 1) { got[c] += pixels[o + c] / 64; want[c] += truth[c] / 64; }
    }
    if (full) errors.push(deltaE76(srgbLab(got), srgbLab(want)));
  }
  errors.sort((a, b) => a - b);
  return errors[errors.length >> 1];
}

function meanFillDelta(a, b, inside, width, height) {
  let total = 0, count = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!inside(x, y)) continue;
    const o = 4 * (y * width + x);
    total += deltaE76(srgbLab(a.pixels.subarray(o, o + 3)), srgbLab(b.pixels.subarray(o, o + 3)));
    count += 1;
  }
  return total / count;
}

test('S1 横向渐变 + 圆形主体：偏色、纵向错位和噪声的补画一次调用即对齐（窄带 ΔE ≤ 3）', async (t) => {
  const sandbox = pixelSandbox(t);
  const scene = layerScene(sandbox, samples.gradient());
  const layer = await scene.split();
  assert.equal(scene.calls.length, 1, JSON.stringify(layer.metrics));
  assert.equal(layer.attempts, 1);
  assert.equal(layer.alignmentWarning, '');
  const { metrics } = layer;
  assert.ok(metrics.deltaE <= limits.deltaETarget, JSON.stringify(metrics));
  assert.ok(Math.abs(metrics.lightness) <= limits.lightness, JSON.stringify(metrics));
  assert.ok(metrics.contrast >= limits.contrastMin && metrics.contrast <= limits.contrastMax, JSON.stringify(metrics));
  assert.ok(Number.isFinite(metrics.deltaEBand));
  assert.deepEqual(await scene.metrics(layer.dataUrl), metrics, '图层指标可由结果图独立重算');
  const before = await scene.metrics(layer.rawDataUrl);
  assert.ok(before.deltaE > limits.deltaEWarning, `补画原图本身应明显不对齐：${JSON.stringify(before)}`);
  // Real calibration, not a new yardstick: the low-frequency error against the true backdrop drops too.
  const { image } = sandbox;
  const truth = groundTruthError(image(layer.dataUrl), scene.inside, scene.background);
  const raw = groundTruthError(image(layer.rawDataUrl), scene.inside, scene.background);
  assert.ok(truth < raw / 4, `真值误差 ${raw} → ${truth}`);
});

test('S2 空间校色只改低频：补画内部拉普拉斯方差保留 ≥ 70%', async (t) => {
  const sandbox = pixelSandbox(t);
  // `vignette` paints 4× the backdrop's texture amplitude (8 vs 2). Since D5 the texture stage deliberately scales that
  // grain down by k before any color stage (variance × k²), and the global gain may still trim it by its 0.8 cap.
  // Its floor is therefore k² · 0.8² · 0.95 with the k actually used; the field itself must not remove texture on top.
  const floors = { gradient: 0.7, 'gradient-ideal': 0.7, 'gradient-small-matched': 0.7, 'vignette-matched': 0.7, vignette: null };
  for (let [name, floor] of Object.entries(floors)) {
    const scene = layerScene(sandbox, samples[name]());
    const layer = await scene.split();
    const inside = (x, y) => x >= 0 && y >= 0 && x < scene.width && y < scene.height && scene.inside(x, y);
    const ratio = laplacianVariance(sandbox.image(layer.dataUrl), inside) / laplacianVariance(sandbox.image(layer.rawDataUrl), inside);
    const k = layer.stages.texture.k[0];
    t.diagnostic(`${name} 纹理保留率 ${ratio.toFixed(3)}（纹理阶段 k=${k.toFixed(2)}）`);
    // Fills whose texture already matches are not touched by D5 (k = 1), so the old floor applies unchanged.
    if (floor !== null) assert.equal(k, 1, name);
    floor ??= k ** 2 * 0.8 ** 2 * 0.95;
    assert.ok(ratio >= floor, `${name} 纹理保留率 ${ratio}`);
    // The global transform may raise the spread by its 1.25 gain cap once; the field must not compound it.
    assert.ok(ratio <= 1.25 ** 2 + 0.05, `${name} 纹理被放大 ${ratio}`);
    // A fill already more textured than its surroundings is never amplified further.
    if (name === 'vignette') assert.ok(ratio <= 1, `${name} 纹理被放大 ${ratio}`);
    const realigned = await scene.realign(layer.rawDataUrl, 'strong');
    const strongRatio = laplacianVariance(sandbox.image(realigned.dataUrl), inside)
      / laplacianVariance(sandbox.image(layer.rawDataUrl), inside);
    assert.ok(strongRatio >= floor, `${name} strong 纹理保留率 ${strongRatio}`);
  }
});

test('S3 平坦纯色背景且补画正确：校色前后几乎不变，不过度校正', async (t) => {
  const sandbox = pixelSandbox(t);
  const scene = layerScene(sandbox, samples.flat());
  const layer = await scene.split();
  assert.equal(scene.calls.length, 1);
  const { image } = sandbox;
  assert.ok(meanFillDelta(image(layer.dataUrl), image(layer.rawDataUrl), scene.inside, scene.width, scene.height) < 1);
  for (const strength of ['normal', 'strong']) {
    const realigned = await scene.realign(layer.rawDataUrl, strength);
    assert.notEqual(realigned.stages.spatial, null, '手动重新对齐总会执行空间校色阶段');
    const change = meanFillDelta(image(realigned.dataUrl), image(layer.rawDataUrl), scene.inside, scene.width, scene.height);
    assert.ok(change < 1, `${strength} 平均 ΔE 变化 ${change}`);
    assert.ok(realigned.metrics.deltaE < 1, JSON.stringify(realigned.metrics));
  }
});

test('S4 补画与周围语义不符：不强行校色，第 2 次调用带周围颜色描述，两次后标「颜色未对齐」', async (t) => {
  const sandbox = pixelSandbox(t);
  const scene = layerScene(sandbox, samples.mismatch());
  const layer = await scene.split();
  assert.equal(scene.calls.length, 2);
  assert.equal(layer.attempts, 2);
  assert.equal(layer.alignmentWarning, '颜色未对齐');
  assert.ok(layer.metrics.deltaE > limits.deltaEWarning, JSON.stringify(layer.metrics));
  assert.doesNotMatch(scene.calls[0], /周围可见区域/u);
  assert.match(scene.calls[1], /周围可见区域平均色约 #[0-9a-f]{6}，明暗为左暗右亮/u);
  const realigned = await scene.realign(layer.rawDataUrl, 'strong');
  assert.equal(realigned.stages.spatial, null, '超过幅度上限时 strong 也不强行校色');
  assert.equal(realigned.alignmentWarning, '颜色未对齐');
});

test('S5 孤立岛、空补画区、补画区贴图像边缘都不抛错', async (t) => {
  const sandbox = pixelSandbox(t);
  const { raster } = sandbox;
  // Hole in a corner touching two borders.
  const corner = layerScene(sandbox, samples.corner());
  const layer = await corner.split();
  assert.ok(Number.isFinite(layer.metrics.deltaE), JSON.stringify(layer.metrics));
  const realigned = await corner.realign(layer.rawDataUrl);
  assert.ok(realigned.metrics.deltaE <= limits.deltaETarget, JSON.stringify(realigned.metrics));

  // Island: the background is only a left strip; one hole touches it, another is far away from any visible pixel.
  const width = 150, height = 90;
  const near = (x, y) => x >= 30 && x < 60 && y >= 20 && y < 70;
  const island = (x, y) => x >= 110 && x < 140 && y >= 30 && y < 60;
  const labels = (x, y) => x < 30 ? 7 : 2;
  const source = raster(width, height, (x, y) => labels(x, y) === 7 ? [90 + x, 120, 150 - y, 255] : [200, 60, 80, 255]);
  const labelMap = maskFixture(width, height, labels);
  let calls = 0;
  for (const holes of [(x, y) => near(x, y) || island(x, y), island]) {
    const fillMask = maskFixture(width, height, (x, y) => holes(x, y) ? 255 : 0);
    const repaintImage = async ({ layerRepaint }) => {
      calls += 1;
      const key = layerRepaint.keyColor.match(/[a-f0-9]{2}/gu).map((byte) => parseInt(byte, 16));
      return raster(width, height, (x, y) => holes(x, y) ? [140 + x / 4, 110 + y / 3, 120, 255] : [...key, 255]);
    };
    const [, back] = await R.splitByMasks({ source, labelMap, parts, fillMasks: { back: fillMask } }, { repaintImage });
    assert.ok(back.dataUrl && back.rawDataUrl, back.message);
    const again = await R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask, rawDataUrl: back.rawDataUrl });
    assert.ok(again.dataUrl);
    if (holes === island) {
      assert.equal(again.metrics.deltaE, null, '孤立岛没有接缝');
      assert.equal(again.stages.spatial, null, '孤立岛跳过空间校色');
    }
  }
  assert.equal(calls, 2);

  // Empty fill: nothing to paint, nothing to align.
  const emptyMask = maskFixture(width, height, () => 0);
  const none = await R.splitByMasks({ source, labelMap, parts, fillMasks: { back: emptyMask } }, {
    repaintImage: () => assert.fail('空补画区不调用模型'),
  });
  assert.ok(none[1].dataUrl);
  const empty = await R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask: emptyMask, rawDataUrl: none[1].dataUrl });
  assert.equal(empty.metrics.deltaE, null);
  await assert.rejects(R.realignLayer({ original: source, labelMap, parts, partId: 'nope', fillMask: emptyMask, rawDataUrl: none[1].dataUrl }),
    /找不到/u);
  await assert.rejects(R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask: emptyMask, rawDataUrl: none[1].dataUrl,
    strength: 'extreme' }), /normal 或 strong/u);
  await assert.rejects(R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask: emptyMask }), /对齐前/u);
});

test('S6 realignLayer：ΔE>5 的对齐前图层零调用重新对齐到更低 ΔE，strong 不比 normal 差', async (t) => {
  const sandbox = pixelSandbox(t);
  for (const name of ['gradient', 'gradient-small', 'corner']) {
    const scene = layerScene(sandbox, samples[name]());
    const layer = await scene.split();
    const calls = scene.calls.length;
    const raw = await scene.metrics(layer.rawDataUrl);
    assert.ok(raw.deltaE > limits.deltaEWarning, `${name} ${JSON.stringify(raw)}`);
    const normal = await scene.realign(layer.rawDataUrl, 'normal');
    const strong = await scene.realign(layer.rawDataUrl, 'strong');
    assert.equal(scene.calls.length, calls, '重新对齐不调用模型');
    t.diagnostic(`${name}: raw ${raw.deltaE.toFixed(2)} → normal ${normal.metrics.deltaE.toFixed(2)} ${normal.alignmentWarning || 'OK'}, `
      + `strong ${strong.metrics.deltaE.toFixed(2)} ${strong.alignmentWarning || 'OK'}`);
    assert.ok(normal.metrics.deltaE < raw.deltaE, `${name} ${JSON.stringify(normal.metrics)}`);
    if (name !== 'gradient-small') {
      assert.ok(normal.metrics.deltaE <= limits.deltaETarget, `${name} ${JSON.stringify(normal.metrics)}`);
      assert.equal(normal.alignmentWarning, '');
    }
    // strong also evaluates the normal field, so it can only rank equal or better.
    assert.ok(!strong.alignmentWarning || normal.alignmentWarning, name);
    if (strong.alignmentWarning === normal.alignmentWarning) assert.ok(strong.metrics.deltaE <= normal.metrics.deltaE, name);
    assert.deepEqual(await scene.metrics(normal.dataUrl), normal.metrics);
  }
});

test('S7 拆分结果的 deltaEBand 随图层保存，旧存档没有该字段也能读回', () => {
  const G = globalThis.CanvasGraph;
  const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
  const metrics = { deltaE: 1.5, deltaEBand: 7.25, lightness: 0.4, contrast: 1.02, contrastRaw: 0.7, edgeWidthRatio: null };
  const state = G.create({ nodes: [
    { id: 'g', type: 'layers', layers: [{ id: 'a', dataUrl, metrics },
      { id: 'b', dataUrl, metrics: { ...metrics, deltaEBand: undefined, contrastRaw: undefined } },
      { id: 'c', dataUrl, metrics: { ...metrics, deltaEBand: 'bad', contrastRaw: 'bad' } },
      { id: 'd', dataUrl, metrics: { ...metrics, contrastRaw: null } }] },
  ] });
  const [a, b, c, d] = state.nodes[0].layers;
  assert.deepEqual(a.metrics, metrics);
  for (const layer of [b, c]) {
    assert.equal('deltaEBand' in layer.metrics, false);
    assert.equal('contrastRaw' in layer.metrics, false);
    assert.equal(layer.metrics.contrast, 1.02);
  }
  assert.equal(d.metrics.contrastRaw, null);
});

test('S8 性能：1344×1776 背景层的一次空间校色 ≤ 400ms', { timeout: 120_000 }, async (t) => {
  const sandbox = pixelSandbox(t);
  const scene = layerScene(sandbox, samples.large());
  const layer = await scene.split();
  const runs = [];
  for (let i = 0; i < 5; i += 1) runs.push(await scene.realign(layer.rawDataUrl));
  // One field pass = one spatialAlign call; a stage may run two (refit) and `strong` up to four.
  const perPass = runs.map(({ stages }) => stages.spatialMs / stages.fieldPasses).sort((a, b) => a - b);
  const spatial = runs.map(({ stages }) => stages.spatialMs).sort((a, b) => a - b);
  const global = runs.map(({ stages }) => stages.globalMs).sort((a, b) => a - b);
  const strong = await scene.realign(layer.rawDataUrl, 'strong');
  t.diagnostic(`fill ${scene.fillMask.filter(Boolean).length} px; passes ${runs[0].stages.fieldPasses}; per pass median ${perPass[2].toFixed(1)}ms `
    + `(${perPass.map((v) => v.toFixed(1)).join(', ')}); spatial stage median ${spatial[2].toFixed(1)}ms; global median ${global[2].toFixed(1)}ms; `
    + `strong: ${strong.stages.fieldPasses} passes ${strong.stages.spatialMs.toFixed(1)}ms; split attempts ${layer.attempts} ${JSON.stringify(layer.metrics)}`);
  t.diagnostic(`metrics raw→final ${JSON.stringify((await scene.metrics(layer.rawDataUrl)))} → ${JSON.stringify(runs[0].metrics)}`);
  assert.ok(perPass[2] <= 400, `一次空间校色 ${perPass[2]}ms`);
  assert.ok(runs[0].metrics.deltaE <= limits.deltaETarget, JSON.stringify(runs[0].metrics));
  // The mock paints 4× the backdrop's texture amplitude (8 vs 2). Detrended, the fill is clearly too grainy and the 0.8
  // gain cap alone cannot bring it into range (before D5: second call spent, layer flagged). The D5 texture stage now
  // scales the grain down locally, so one call suffices. Thresholds are unchanged.
  assert.equal(layer.attempts, 1, JSON.stringify(layer.metrics));
  assert.equal(layer.alignmentWarning, '');
  assert.equal(layer.stages.texture.applied, true);
  assert.ok(layer.metrics.deltaE <= limits.deltaETarget, JSON.stringify(layer.metrics));
  assert.ok(layer.metrics.contrast >= limits.contrastMin && layer.metrics.contrast <= limits.contrastMax, JSON.stringify(layer.metrics));
});

// Fixtures for the contrast yardstick: backdrop = trend + 12 · texture; the fill = the same trend + k · 12 · texture
// (another noise seed). k = 1 is a perfect fill, 0.5 a flattened one, 2 an over-sharpened one.
const contrastBackdrops = {
  flat: { width: 160, height: 128, inside: circle(80, 64, 34), trend: () => [118, 140, 164] },
  gradient: { width: 160, height: 128, inside: circle(80, 64, 34), trend: horizontal(160) },
  'gradient-large-hole': { width: 240, height: 200, inside: circle(120, 100, 60), trend: horizontal(240) },
  vignette: {
    width: 180, height: 140, inside: (x, y) => ((x - 70) / 46) ** 2 + ((y - 80) / 36) ** 2 <= 1,
    trend: (x, y) => add([150, 132, 118], -95 * (((x - 90) / 90) ** 2 + ((y - 70) / 70) ** 2) / 2),
  },
};
const textureScene = (sandbox, backdrop, k, painted = (x, y) => add(backdrop.trend(x, y), k * 12 * noise(x, y, 5))) => layerScene(sandbox, {
  ...backdrop, background: (x, y) => add(backdrop.trend(x, y), 12 * noise(x, y, 3)), painted,
});

test('S9 对比度去趋势：完美补画在 0.8–1.25，纹理压平到 50% 判 <0.8、放大到 200% 判 >1.25（平/渐变/暗角背景）', async (t) => {
  const sandbox = pixelSandbox(t);
  for (const [name, backdrop] of Object.entries(contrastBackdrops)) {
    const values = {};
    for (const k of [1, 0.5, 2]) {
      const scene = textureScene(sandbox, backdrop, k);
      // Score the fill as painted, without any alignment: this tests the yardstick itself.
      const layer = sandbox.raster(scene.width, scene.height, (x, y) => [...(scene.inside(x, y)
        ? add(backdrop.trend(x, y), k * 12 * noise(x, y, 5)) : scene.background(x, y)), 255]);
      values[k] = await scene.metrics(layer.dataUrl);
    }
    t.diagnostic(`${name}: ${[1, 0.5, 2].map((k) => `×${k} 新 ${values[k].contrast.toFixed(2)} 旧 ${values[k].contrastRaw.toFixed(2)}`).join('，')}`);
    assert.ok(values[1].contrast >= limits.contrastMin && values[1].contrast <= limits.contrastMax, `${name} 完美补画 ${values[1].contrast}`);
    assert.ok(values[0.5].contrast < limits.contrastMin, `${name} 压平 ${values[0.5].contrast}`);
    assert.ok(values[2].contrast > limits.contrastMax, `${name} 放大 ${values[2].contrast}`);
    // Each band's own trend is removed, so the perfect fill sits close to 1 whatever area the two bands cover.
    assert.ok(Math.abs(values[1].contrast - 1) < 0.1, `${name} 完美补画 ${values[1].contrast}`);
  }
  // The former whole-band ratio misjudges the perfect fill on the vignette (the reference ring spans more of the falloff).
  const vignette = textureScene(sandbox, contrastBackdrops.vignette, 1);
  const perfect = sandbox.raster(vignette.width, vignette.height, (x, y) => [...(vignette.inside(x, y)
    ? add(contrastBackdrops.vignette.trend(x, y), 12 * noise(x, y, 5)) : vignette.background(x, y)), 255]);
  const measured = await vignette.metrics(perfect.dataUrl);
  assert.ok(measured.contrastRaw < limits.contrastMin, JSON.stringify(measured));
});

test('S10 对比度门槛经完整拆分流程仍抓得住：压平纹理两次调用后告警；放大纹理由 D5 本地压回、一次通过；完美纹理一次通过', async (t) => {
  const sandbox = pixelSandbox(t);
  for (const name of ['flat', 'gradient']) {
    const backdrop = contrastBackdrops[name];
    for (const k of [1, 0.5, 2]) {
      const scene = textureScene(sandbox, backdrop, k);
      const layer = await scene.split();
      const { metrics } = layer;
      t.diagnostic(`${name} ×${k}: 调用 ${scene.calls.length} ${layer.alignmentWarning || 'OK'} 对比度 ${metrics.contrast.toFixed(2)} `
        + `(旧口径 ${metrics.contrastRaw.toFixed(2)}) ΔE ${metrics.deltaE.toFixed(2)}`);
      const texture = layer.stages.texture;
      if (k >= 1) {
        // ×1: nothing to do (k = 1). ×2: too grainy — the D5 texture stage scales the high-pass down (k ≈ 0.5) without a
        // model call. The yardstick is unchanged (S9 still flags the unaligned ×2 fill); the fill is now actually fixed.
        assert.equal(scene.calls.length, 1, `${name} ×${k} ${JSON.stringify(metrics)}`);
        assert.equal(layer.alignmentWarning, '');
        assert.ok(metrics.contrast >= limits.contrastMin && metrics.contrast <= limits.contrastMax, JSON.stringify(metrics));
        assert.equal(texture.applied, k === 2, `${name} ×${k} ${JSON.stringify(texture)}`);
        if (k === 2) assert.ok(texture.k[0] < 0.75, JSON.stringify(texture));
      } else {
        // Too flat: D5 does not invent grain beyond kMax (needed ≈ 2 > 1.5), and the global gain is capped at 1.25,
        // so the error stays visible: second call and warning, as before.
        assert.equal(texture.k[0], 1, JSON.stringify(texture));
        assert.ok(texture.needed[0] > 1.5, JSON.stringify(texture));
        assert.equal(scene.calls.length, 2, `${name} ×${k} ${JSON.stringify(metrics)}`);
        assert.equal(layer.alignmentWarning, '颜色未对齐');
        assert.ok(metrics.contrast < limits.contrastMin, `${name} ×${k} ${JSON.stringify(metrics)}`);
      }
    }
  }
});

test('S11 BENCH 样例在新对比度口径下的结果与模型调用次数', async (t) => {
  const sandbox = pixelSandbox(t);
  const inRange = (c) => c >= limits.contrastMin && c <= limits.contrastMax;
  // [calls, warning, contrast check]. `large` is asserted in S8 (same split).
  const expected = {
    gradient: [1, '', inRange],
    'gradient-ideal': [1, '', inRange],
    // Old yardstick: 2 calls + warning (0.68 / 0.59). The fills carry the backdrop's own texture amplitude.
    'gradient-small-matched': [1, '', inRange],
    'vignette-matched': [1, '', inRange],
    // 4–4.5× the backdrop's texture amplitude: a real contrast error (before D5: 2 calls + warning, contrast 1.49–1.52);
    // the D5 texture stage now fixes it locally with one call.
    'gradient-small': [1, '', inRange],
    'gradient-small-ideal': [1, '', inRange],
    vignette: [1, '', inRange],
    flat: [1, '', (c) => Math.abs(c - 1) < 0.01],
    'flat-cast': [1, '', (c) => Math.abs(c - 1) < 0.01],
    corner: [1, '', inRange],
    mismatch: [2, '颜色未对齐', () => true],
  };
  for (const [name, [calls, warning, contrastOk]] of Object.entries(expected)) {
    const scene = layerScene(sandbox, samples[name]());
    const layer = await scene.split();
    const { metrics } = layer;
    t.diagnostic(`${name}: 调用 ${scene.calls.length} ${layer.alignmentWarning || 'OK'} ΔE ${metrics.deltaE.toFixed(2)} `
      + `对比度 ${metrics.contrast.toFixed(2)}（旧口径 ${metrics.contrastRaw.toFixed(2)}）`);
    assert.equal(scene.calls.length, calls, `${name} ${JSON.stringify(metrics)}`);
    assert.equal(layer.alignmentWarning, warning, name);
    assert.ok(contrastOk(metrics.contrast), `${name} ${JSON.stringify(metrics)}`);
    assert.ok(Number.isFinite(metrics.contrastRaw), name);
    assert.ok(Math.abs(metrics.deltaETrusted - metrics.deltaE) < 1e-6, `${name} 干净接缝两种口径应相等：${metrics.deltaETrusted} vs ${metrics.deltaE}`);
    if (name === 'mismatch') assert.ok(metrics.deltaE > limits.deltaEWarning, JSON.stringify(metrics));
    else assert.ok(metrics.deltaE <= limits.deltaETarget, `${name} ${JSON.stringify(metrics)}`);
    assert.deepEqual(await scene.metrics(layer.dataUrl), metrics, `${name} 指标可由结果图独立重算`);
  }
});

// D5 texture stage. Each sample is split twice through the same runtime: as shipped, and with `textureMatch: false`
// (the pipeline before D5). Texture retention = Laplacian variance of the result / of the raw fill, interior pixels.
async function splitBoth(sandbox, make) {
  const scene = layerScene(sandbox, make());
  const within = (x, y) => x >= 0 && y >= 0 && x < scene.width && y < scene.height && scene.inside(x, y);
  const retention = (layer) => laplacianVariance(sandbox.image(layer.dataUrl), within) / laplacianVariance(sandbox.image(layer.rawDataUrl), within);
  const off = await scene.split(R, { textureMatch: false });
  const offCalls = scene.calls.length;
  scene.calls.length = 0;
  const on = await scene.split();
  return { scene, on, off, onCalls: scene.calls.length, offCalls, retention, within };
}

const overTextured = ['gradient-small', 'large', 'vignette', 'gradient-small-ideal'];
const textureMatched = ['gradient', 'gradient-ideal', 'gradient-small-matched', 'vignette-matched', 'flat', 'flat-cast'];

test('S12 D5 补画纹理远强于背景（约 4×）：本地纹理匹配后对比度回到 0.8–1.25，一次调用、无告警，ΔE/明度不变差', { timeout: 120_000 }, async (t) => {
  const sandbox = pixelSandbox(t);
  const inRange = (c) => c >= limits.contrastMin && c <= limits.contrastMax;
  for (const name of overTextured) {
    const { on, off, onCalls, offCalls, retention } = await splitBoth(sandbox, samples[name]);
    const texture = on.stages.texture;
    t.diagnostic(`${name}: 无纹理阶段 调用 ${offCalls} ${off.alignmentWarning || 'OK'} 对比度 ${off.metrics.contrast.toFixed(2)} `
      + `ΔE ${off.metrics.deltaE.toFixed(2)} 明度 ${off.metrics.lightness.toFixed(2)} 纹理 ${(100 * retention(off)).toFixed(0)}% → `
      + `D5 调用 ${onCalls} ${on.alignmentWarning || 'OK'} 对比度 ${on.metrics.contrast.toFixed(2)} ΔE ${on.metrics.deltaE.toFixed(2)} `
      + `明度 ${on.metrics.lightness.toFixed(2)} 纹理 ${(100 * retention(on)).toFixed(0)}%；k ${texture.k.map((k) => k.toFixed(2)).join('/')} `
      + `需要 ${texture.needed.map((k) => k === null ? '—' : k.toFixed(2)).join('/')} ${texture.ms.toFixed(1)}ms`);
    // Before D5 the 0.8 gain cap could not bring these into range: a second call was spent and the layer flagged.
    assert.equal(offCalls, 2, name);
    assert.equal(off.alignmentWarning, '颜色未对齐', name);
    assert.ok(off.metrics.contrast > limits.contrastMax, `${name} ${JSON.stringify(off.metrics)}`);
    assert.equal(onCalls, 1, `${name} ${JSON.stringify(on.metrics)}`);
    assert.equal(on.attempts, 1, name);
    assert.equal(on.alignmentWarning, '', name);
    assert.ok(inRange(on.metrics.contrast), `${name} ${JSON.stringify(on.metrics)}`);
    assert.ok(on.metrics.deltaE <= limits.deltaETarget, `${name} ${JSON.stringify(on.metrics)}`);
    assert.ok(on.metrics.deltaE <= off.metrics.deltaE + 0.3, `${name} ΔE ${off.metrics.deltaE} → ${on.metrics.deltaE}`);
    assert.ok(Math.abs(on.metrics.lightness) <= Math.abs(off.metrics.lightness) + 0.3, `${name} 明度 ${off.metrics.lightness} → ${on.metrics.lightness}`);
    assert.equal(texture.applied, true, name);
    assert.ok(texture.k[0] >= 0.25 && texture.k[0] < 0.9, `${name} k ${texture.k}`);
    assert.ok(on.metrics.contrast >= 0.8 && on.metrics.contrast <= 1.25, name);
  }
});

test('S13 D5 纹理本已匹配的样例：k≈1 不动作，对比度/ΔE/纹理保留与无纹理阶段几乎相同', async (t) => {
  const sandbox = pixelSandbox(t);
  for (const name of textureMatched) {
    const { on, off, onCalls, offCalls, retention } = await splitBoth(sandbox, samples[name]);
    const texture = on.stages.texture;
    const kept = [retention(on), retention(off)].map((v) => Number.isFinite(v) ? v : 1);
    t.diagnostic(`${name}: 调用 ${offCalls}→${onCalls} 对比度 ${off.metrics.contrast.toFixed(3)}→${on.metrics.contrast.toFixed(3)} `
      + `ΔE ${off.metrics.deltaE.toFixed(3)}→${on.metrics.deltaE.toFixed(3)} 纹理保留 ${(100 * kept[1]).toFixed(1)}%→${(100 * kept[0]).toFixed(1)}% `
      + `k ${texture.k.map((k) => k.toFixed(2)).join('/')} 需要 ${texture.needed.map((k) => k === null ? '—' : k.toFixed(2)).join('/')}`);
    assert.equal(onCalls, offCalls, name);
    assert.equal(on.alignmentWarning, off.alignmentWarning, name);
    assert.ok(Math.abs(on.metrics.contrast - off.metrics.contrast) < 0.05, name);
    assert.ok(Math.abs(on.metrics.deltaE - off.metrics.deltaE) < 0.3, name);
    assert.ok(Math.abs(kept[0] - kept[1]) < 0.05, `${name} 纹理保留 ${kept}`);
  }
});

// Continuous dark strokes (period 60 along x + 2y, so `span` 2 ≈ 0.9px and 4 ≈ 1.8px thick, −60 RGB) run through
// backdrop and fill; the fill carries `grain` (8–12×) the backdrop's ±2 texture. The strokes dominate the reference
// spread, so with the strokes kept the grain has to come down to almost nothing (k at kMin).
const strokeSample = (span = 4, grain = 24) => () => {
  const width = 160, ramp = horizontal(width), strokes = (x, y) => (x + 2 * y) % 60 < span;
  return {
    width, height: 128, inside: circle(80, 64, 40), span,
    background: (x, y) => add(ramp(x), (strokes(x, y) ? -60 : 0) + 2 * noise(x, y, 3)),
    painted: (x, y) => add(ramp(x), (strokes(x, y) ? -60 : 0) + grain * noise(x, y, 5)),
  };
};
// Mean L between strokes minus mean L on strokes, over the fill interior.
function strokeContrast({ pixels, width }, inside, span) {
  let on = 0, onCount = 0, off = 0, offCount = 0;
  for (let y = 0; y < 128; y += 1) for (let x = 0; x < width; x += 1) {
    if (!inside(x, y)) continue;
    const phase = (x + 2 * y) % 60, o = 4 * (y * width + x), l = srgbLab(pixels.subarray(o, o + 3))[0];
    if (phase < span) { on += l; onCount += 1; } else if (phase >= 16 && phase < 48) { off += l; offCount += 1; }
  }
  return off / offCount - on / onCount;
}

test('S14 D5 线稿保护：带细线的过强纹理补画，噪点压回参考水平而线条对比度保留 ≥ 80%', async (t) => {
  const sandbox = pixelSandbox(t);
  const interior = (x, y) => (x - 80) ** 2 + (y - 64) ** 2 <= 32 ** 2;
  for (const [span, grain] of [[4, 24], [2, 16]]) {
    const { scene, on, off, onCalls, offCalls } = await splitBoth(sandbox, strokeSample(span, grain));
    const raw = strokeContrast(sandbox.image(on.rawDataUrl), interior, span);
    const kept = strokeContrast(sandbox.image(on.dataUrl), interior, span) / raw;
    const keptOff = strokeContrast(sandbox.image(off.dataUrl), interior, span) / raw;
    // Grain between the strokes (phase 16–48): L spread of the result around the true backdrop.
    const grainLeft = (layer) => {
      const { pixels, width } = sandbox.image(layer.dataUrl), values = [];
      for (let y = 0; y < 128; y += 1) for (let x = 0; x < width; x += 1) {
        const phase = (x + 2 * y) % 60;
        if (!interior(x, y) || phase < 16 || phase >= 48) continue;
        const o = 4 * (y * width + x);
        values.push(srgbLab(pixels.subarray(o, o + 3))[0] - srgbLab(scene.background(x, y))[0]);
      }
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
    };
    const texture = on.stages.texture;
    t.diagnostic(`线宽≈${(span / Math.sqrt(5)).toFixed(1)}px 噪点×${grain / 2}：线条对比度 原图 ${raw.toFixed(1)} L，保留 D5 ${(100 * kept).toFixed(1)}%`
      + `（无纹理阶段 ${(100 * keptOff).toFixed(1)}%）；线间颗粒 σ ${grainLeft(off).toFixed(2)} → ${grainLeft(on).toFixed(2)} L；`
      + `k ${texture.k.map((k) => k.toFixed(2)).join('/')} 保护面积 ${(100 * texture.protectedShare).toFixed(1)}%；`
      + `对比度 ${off.metrics.contrast.toFixed(2)} → ${on.metrics.contrast.toFixed(2)}；ΔE ${off.metrics.deltaE.toFixed(2)} → ${on.metrics.deltaE.toFixed(2)}；`
      + `调用 ${offCalls} → ${onCalls} ${on.alignmentWarning || 'OK'}`);
    assert.equal(texture.applied, true);
    assert.ok(texture.k[0] <= 0.6, `纹理阶段确实在压噪点 k=${texture.k[0]}`);
    assert.ok(texture.protectedShare > 0.02 && texture.protectedShare < 0.6, `保护面积 ${texture.protectedShare}`);
    assert.ok(kept >= 0.8, `线条对比度保留 ${kept}`);
    assert.ok(grainLeft(on) < 0.75 * grainLeft(off), '线间颗粒确实被压低');
    assert.ok(on.metrics.contrast >= limits.contrastMin && on.metrics.contrast <= limits.contrastMax, JSON.stringify(on.metrics));
    assert.ok(on.metrics.deltaE <= off.metrics.deltaE + 0.3, JSON.stringify([off.metrics, on.metrics]));
  }
});

test('S15 D5 接缝无光晕：接缝内侧 1–3px 与内部的明度偏差一致，窄带 ΔE 不变差', async (t) => {
  const sandbox = pixelSandbox(t);
  for (const name of ['gradient-small-ideal', 'vignette', 'gradient-small']) {
    const { scene, on, off } = await splitBoth(sandbox, samples[name]);
    // Mean signed L error against the noise-free truth: ring (1–3px inside the seam) vs. interior band (8–20px).
    const truthTrend = samples[name]().background;
    const ringError = (layer) => {
      const { pixels, width } = sandbox.image(layer.dataUrl);
      const sums = { ring: [0, 0], inner: [0, 0] };
      const visible = (x, y) => x >= 0 && y >= 0 && x < scene.width && y < scene.height && !scene.inside(x, y);
      for (let y = 0; y < scene.height; y += 1) for (let x = 0; x < scene.width; x += 1) {
        if (!scene.inside(x, y)) continue;
        let d = Infinity;
        for (let dy = -20; dy <= 20; dy += 1) for (let dx = -20; dx <= 20; dx += 1) if (visible(x + dx, y + dy)) d = Math.min(d, Math.hypot(dx, dy));
        const key = d <= 3 ? 'ring' : d >= 8 && d <= 20 ? 'inner' : null;
        if (!key) continue;
        // `background` carries its own ±2 texture; it averages out over the ring and the band.
        const o = 4 * (y * width + x);
        const lab = srgbLab(pixels.subarray(o, o + 3))[0], truth = srgbLab(truthTrend(x, y))[0];
        sums[key][0] += lab - truth;
        sums[key][1] += 1;
      }
      return sums.ring[0] / sums.ring[1] - sums.inner[0] / sums.inner[1];
    };
    const halo = ringError(on), haloOff = ringError(off);
    t.diagnostic(`${name}: 接缝环相对内部的明度偏差 D5 ${halo.toFixed(2)} L（无纹理阶段 ${haloOff.toFixed(2)} L）；`
      + `窄带 ΔE ${off.metrics.deltaE.toFixed(2)} → ${on.metrics.deltaE.toFixed(2)}`);
    // The ring-vs-interior offset that the color stages leave (vignette: the field follows the falloff only partly)
    // is not D5's; what D5 itself may add is the difference between the two pipelines.
    assert.ok(Math.abs(halo - haloOff) < 0.5, `${name} 光晕 ${halo} vs ${haloOff}`);
    if (name === 'gradient-small-ideal') assert.ok(Math.abs(halo) < 0.5, `${name} 光晕 ${halo}`);
    assert.ok(on.metrics.deltaE <= off.metrics.deltaE + 0.3, `${name} ΔE ${off.metrics.deltaE} → ${on.metrics.deltaE}`);
  }
});

test('S16 D5 孤立岛、空补画区、贴图像边：纹理阶段不抛错，诊断字段齐全', async (t) => {
  const sandbox = pixelSandbox(t);
  const { raster } = sandbox;
  const corner = layerScene(sandbox, samples.corner());
  const layer = await corner.split();
  assert.ok(layer.stages?.texture, '拆分结果带 stages.texture');
  for (const strength of ['normal', 'strong']) {
    const again = await corner.realign(layer.rawDataUrl, strength);
    assert.equal(typeof again.stages.texture.applied, 'boolean');
    assert.equal(again.stages.texture.k.length, 3);
    assert.ok(again.metrics.deltaE <= limits.deltaETarget, JSON.stringify(again.metrics));
  }
  // An over-textured fill that touches two image borders.
  const grainyCorner = layerScene(sandbox, { ...samples.corner(),
    background: (x, y) => add(horizontal(140)(x), -0.4 * y + 2 * noise(x, y, 4)),
    painted: (x, y) => add(horizontal(140)(x), -0.4 * y + 10 * noise(x, y, 9)) });
  const grainy = await grainyCorner.split();
  t.diagnostic(`贴边过强纹理：调用 ${grainyCorner.calls.length} ${grainy.alignmentWarning || 'OK'} k ${grainy.stages.texture.k.map((k) => k.toFixed(2))} `
    + `${JSON.stringify(grainy.metrics)}`);
  assert.equal(grainy.stages.texture.applied, true);
  assert.equal(grainyCorner.calls.length, 1);
  // Island only (no seam, no reference band) and island + seam.
  const width = 150, height = 90;
  const near = (x, y) => x >= 30 && x < 60 && y >= 20 && y < 70;
  const island = (x, y) => x >= 110 && x < 140 && y >= 30 && y < 60;
  const labels = (x, y) => x < 30 ? 7 : 2;
  const source = raster(width, height, (x, y) => labels(x, y) === 7 ? [90 + x + 2 * noise(x, y, 1), 120, 150 - y, 255] : [200, 60, 80, 255]);
  const labelMap = maskFixture(width, height, labels);
  for (const holes of [(x, y) => near(x, y) || island(x, y), island]) {
    const fillMask = maskFixture(width, height, (x, y) => holes(x, y) ? 255 : 0);
    const repaintImage = async ({ layerRepaint }) => {
      const key = layerRepaint.keyColor.match(/[a-f0-9]{2}/gu).map((byte) => parseInt(byte, 16));
      return raster(width, height, (x, y) => holes(x, y) ? [90 + x + 12 * noise(x, y, 2), 120, 150 - y, 255] : [...key, 255]);
    };
    const [, back] = await R.splitByMasks({ source, labelMap, parts, fillMasks: { back: fillMask } }, { repaintImage });
    assert.ok(back.dataUrl && back.stages?.texture, back.message);
    const again = await R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask, rawDataUrl: back.rawDataUrl });
    if (holes === island) assert.equal(again.stages.texture.applied, false, '孤立岛没有参考带，纹理阶段跳过');
    else assert.equal(again.stages.texture.applied, true, '有接缝的部分照常匹配，孤立岛随同一个 k');
  }
  // Empty fill: no alignment at all.
  const emptyMask = maskFixture(width, height, () => 0);
  const none = await R.splitByMasks({ source, labelMap, parts, fillMasks: { back: emptyMask } }, { repaintImage: () => assert.fail('不调用') });
  const empty = await R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask: emptyMask, rawDataUrl: none[1].dataUrl });
  assert.equal(empty.metrics.deltaE, null);
});

test('S17 D5 性能：1344×1776 背景层一次纹理阶段 ≤ 300ms', { timeout: 120_000 }, async (t) => {
  const sandbox = pixelSandbox(t);
  const scene = layerScene(sandbox, samples.large());
  const layer = await scene.split();
  const runs = [];
  for (let i = 0; i < 5; i += 1) runs.push((await scene.realign(layer.rawDataUrl)).stages.texture);
  const times = runs.map(({ ms }) => ms).sort((a, b) => a - b);
  t.diagnostic(`fill ${scene.fillMask.filter(Boolean).length} px，半径 ${runs[0].radius}px，纹理阶段 ${times.map((v) => v.toFixed(1)).join(', ')} ms`
    + `（中位 ${times[2].toFixed(1)}）；拆分时 ${layer.stages.texture.ms.toFixed(1)}ms，k ${runs[0].k.map((k) => k.toFixed(2))}`);
  assert.ok(runs.every(({ applied }) => applied));
  assert.ok(times[2] <= 300, `纹理阶段 ${times[2]}ms`);
});

/*
 * D6: a thin ring fill, as on real cut-outs: the model repaints only the background within `band` px of a subject, the
 * rest of the subject keeps its own label and is not part of this layer. The model's cast turns along the contour.
 * Options add contaminations of the visible side of the seam: the subject's anti-aliased fringe, strap slivers that the
 * label map gives to the background, a coloured outline hugging the seam (`line: [from, width]` px outside), and a real
 * background line that crosses the seam and continues behind the subject (`cross`, painted by the model as well).
 * `truth(x, y)` is the backdrop behind the subject: it never contains the fringe, the slivers or the outline.
 */
function ringScene(sandbox, { band = 12, fringe = false, slivers = false, line = null, cross = false } = {}) {
  const width = 320, height = 240, cx = 160, cy = 150;
  const radiusAt = (t) => 78 + 10 * Math.sin(3 * t) + 6 * Math.cos(5 * t + 1);
  // > 0 inside the subject (radial distance to its contour).
  const depth = (x, y) => { const dx = x - cx, dy = (y - cy) * 1.15; return radiusAt(Math.atan2(dy, dx)) - Math.hypot(dx, dy); };
  const streak = (x, y) => 6 * Math.max(0, noise(x, Math.floor(y / 9), 21)) ** 6;
  const crossing = (x, y) => cross && Math.abs(x - 0.35 * y - 150) < 1.6;
  const truth = (x, y) => crossing(x, y) ? [235, 225, 90]
    : [40 + 0.15 * x + 0.05 * y, 104 + 0.08 * y, 118 + 0.1 * x].map((v) => v + 3 * noise(x, y, 3) + 30 * streak(x, y));
  const subjectColor = (x, y) => [28 + 4 * noise(x, y, 4), 34, 38];
  const sliver = (x, y) => slivers && depth(x, y) > 3 && depth(x, y) < band - 2
    && Math.abs((Math.atan2(y - cy, x - cx) * 180 / Math.PI) % 40) < 1.2;
  const visible = (x, y) => depth(x, y) < 0 || sliver(x, y);
  const inside = (x, y) => !visible(x, y) && depth(x, y) <= band;
  const shown = (x, y) => {
    if (depth(x, y) >= 0) return sliver(x, y) ? [150, 110, 70] : subjectColor(x, y);
    const out = -depth(x, y), back = truth(x, y);
    if (line && out > line[0] && out <= line[0] + line[1]) return [205, 45, 60];
    if (fringe && out < 2.2) {
      const a = out < 1.1 ? 0.45 : 0.2, s = subjectColor(x, y);
      return back.map((v, c) => v * (1 - a) + s[c] * a);
    }
    return back;
  };
  const cast = (x, y) => {
    const t = Math.atan2(y - cy, x - cx);
    return [10 * Math.sin(t) + 6, -6 * Math.cos(2 * t), 8 * Math.cos(t) - 4];
  };
  const layer = (fill) => sandbox.raster(width, height, (x, y) => inside(x, y) ? [...fill(x, y), 255]
    : visible(x, y) ? [...shown(x, y), 255] : [0, 0, 0, 0]);
  const source = sandbox.raster(width, height, (x, y) => [...shown(x, y), 255]);
  const labelMap = maskFixture(width, height, (x, y) => visible(x, y) ? 7 : 2);
  const fillMask = maskFixture(width, height, (x, y) => inside(x, y) ? 255 : 0);
  const raw = layer((x, y) => add(add(truth(x, y), cast(x, y)), 3 * noise(x, y, 5)));
  const ideal = layer(truth);
  const metrics = (layerDataUrl) => R.layerMetrics({ source, labelMap, partIndex: 7, fillMask, layerDataUrl });
  const realign = (strength) => R.realignLayer({ original: source, labelMap, parts, partId: 'back', fillMask, rawDataUrl: raw.dataUrl, strength });
  // Independent of the runtime: per distance d = 1…8 px from the visible part, the median ΔE76 of a fill pixel against
  // its nearest visible pixel (`seam`) and against the truth (`truth`); the 8×8-tile low-frequency error against the
  // truth (sorted); the interior Laplacian variance relative to the unaligned fill.
  const offsets = [];
  for (let dy = -9; dy <= 9; dy += 1) for (let dx = -9; dx <= 9; dx += 1) offsets.push([dx, dy, Math.hypot(dx, dy)]);
  offsets.sort((a, b) => a[2] - b[2]);
  const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
  const report = (dataUrl) => {
    const { pixels } = sandbox.image(dataUrl), labAt = (data, x, y) => srgbLab(data.subarray(4 * (y * width + x), 4 * (y * width + x) + 3));
    const seam = Array.from({ length: 9 }, () => []), toTruth = Array.from({ length: 9 }, () => []), tiles = new Map();
    const shownPixels = sandbox.image(source.dataUrl).pixels;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (!inside(x, y)) continue;
      const lab = labAt(pixels, x, y), want = srgbLab(truth(x, y));
      const near = offsets.find(([dx, dy]) => x + dx >= 0 && y + dy >= 0 && x + dx < width && y + dy < height && visible(x + dx, y + dy));
      const d = near ? Math.round(near[2]) : 0;
      if (d >= 1 && d <= 8) {
        seam[d].push(deltaE76(lab, labAt(shownPixels, x + near[0], y + near[1])));
        toTruth[d].push(deltaE76(lab, want));
      }
      const key = `${x >> 3},${y >> 3}`;
      if (!tiles.has(key)) tiles.set(key, [0, 0, 0, 0]);
      const tile = tiles.get(key);
      for (let c = 0; c < 3; c += 1) tile[c] += lab[c] - want[c];
      tile[3] += 1;
    }
    const blocks = [...tiles.values()].filter((tile) => tile[3] >= 24).map((tile) => Math.hypot(tile[0], tile[1], tile[2]) / tile[3]).sort((a, b) => a - b);
    const texture = laplacianVariance({ pixels, width, height }, inside) / laplacianVariance({ ...sandbox.image(raw.dataUrl) }, inside);
    return { seam: seam.slice(1).map(median), truth: toTruth.slice(1).map(median), texture,
      block: { median: blocks[blocks.length >> 1], p90: blocks[Math.floor(blocks.length * 0.9)], max: blocks[blocks.length - 1] } };
  };
  return { raw, ideal, metrics, realign, report };
}

const ringLine = (name, metrics, report) => `${name}: 窄带 ΔE ${metrics.deltaE.toFixed(2)} 明度 ${metrics.lightness.toFixed(2)} `
  + `对比度 ${metrics.contrast.toFixed(2)}；接缝曲线 ${report.seam.map((v) => v.toFixed(1)).join(' ')}；对真值 ${report.truth.map((v) => v.toFixed(1)).join(' ')}；`
  + `低频块误差 中位 ${report.block.median.toFixed(2)} p90 ${report.block.p90.toFixed(2)} 最大 ${report.block.max.toFixed(2)}；纹理保留 ${(100 * report.texture).toFixed(0)}%`;

test('S18 D6 细环补画 + 沿轮廓变化的偏色：场在羽化前测量，内部不残留羽化吃掉的误差、接缝无亮环', async (t) => {
  const sandbox = pixelSandbox(t);
  const scene = ringScene(sandbox);
  t.diagnostic(ringLine('真值', await scene.metrics(scene.ideal.dataUrl), scene.report(scene.ideal.dataUrl)));
  t.diagnostic(ringLine('对齐前', await scene.metrics(scene.raw.dataUrl), scene.report(scene.raw.dataUrl)));
  for (const strength of ['normal', 'strong']) {
    const layer = await scene.realign(strength), report = scene.report(layer.dataUrl);
    t.diagnostic(ringLine(strength, layer.metrics, report));
    // Before D6 (field measured after the ±3 feather), normal: ΔE 2.33, error against the truth 1.4 1.2 1.8 2.8 2.8 2.8
    // 2.8 3.0 by distance (the interior kept the ~3 Lab the feather had taken off the anchors), tile median 2.23.
    assert.equal(layer.alignmentWarning, '', strength);
    assert.ok(layer.metrics.deltaE <= 1.5, `${strength} ΔE ${layer.metrics.deltaE}`);
    assert.ok(report.seam[0] <= 2.5, `${strength} 1px 接缝 ${report.seam[0]}`);
    assert.ok(Math.max(...report.truth) <= 1.6 && Math.max(...report.truth) - Math.min(...report.truth) <= 0.6,
      `${strength} 对真值随距离 ${report.truth}`);
    assert.ok(report.block.median <= 1, `${strength} 低频误差 ${report.block.median}`);
    assert.ok(report.texture >= 0.7, `${strength} 纹理保留 ${report.texture}`);
  }
});

test('S19 D6 可见侧被污染的接缝（主体描边/毛边、误标的细条、贴缝色线）：按真值不变差，不为了接缝分去追污染；真实跨缝线条照常对齐', async (t) => {
  const sandbox = pixelSandbox(t);
  // Before D6 (normal; tile median / p90 against the truth, narrow-band ΔE of the result vs the truth layer's own):
  //   fringe + slivers   10.77 / 14.05, ΔE 6.46 vs 14.10 (fill darkened by 8 L to chase the fringe, blobs at slivers)
  //   outline 0–1.5px     7.95 / 12.07, ΔE 42.05 vs 48.23
  //   outline 0–3px      11.49 / 15.06, ΔE 37.73 vs 48.23
  //   line 1.5–3.5px      3.03 / 13.47 (blobs up to 39)
  //   crossing line       1.16 /  4.18, ΔE 1.65 vs 1.23
  const cases = [
    ['毛边 + 误标细条', { fringe: true, slivers: true }],
    ['贴缝描边 0–1.5px', { line: [0, 1.5] }],
    ['贴缝描边 0–3px', { line: [0, 3] }],
    ['近缝色线 1.5–3.5px', { line: [1.5, 2] }],
    ['跨缝真实线条', { cross: true }],
  ];
  for (const [name, options] of cases) {
    const scene = ringScene(sandbox, options);
    const truth = await scene.metrics(scene.ideal.dataUrl);
    for (const strength of ['normal', 'strong']) {
      const layer = await scene.realign(strength), report = scene.report(layer.dataUrl);
      t.diagnostic(ringLine(`${name} ${strength}（真值层 ΔE ${truth.deltaE.toFixed(2)}）`, layer.metrics, report));
      assert.ok(report.block.median <= 1.2, `${name} ${strength} 低频误差 ${report.block.median}`);
      assert.ok(report.block.p90 <= 3.5, `${name} ${strength} 低频误差 p90 ${report.block.p90}`);
      assert.ok(report.texture >= 0.7, `${name} ${strength} 纹理保留 ${report.texture}`);
      // The trusted-seam figure is display-only: finite, and never worse than the scored ΔE it is reported next to.
      assert.ok(Number.isFinite(layer.metrics.deltaETrusted), `${name} ${strength} deltaETrusted ${layer.metrics.deltaETrusted}`);
      assert.ok(layer.metrics.deltaETrusted <= layer.metrics.deltaE + 1e-6, `${name} ${strength} 可信 ${layer.metrics.deltaETrusted} > 评分 ${layer.metrics.deltaE}`);
      // The narrow-band ΔE is measured against the contaminated seam: scoring clearly below the true backdrop means the
      // fill was bent toward the contamination.
      assert.ok(layer.metrics.deltaE >= truth.deltaE - 1, `${name} ${strength} ΔE ${layer.metrics.deltaE} < 真值 ${truth.deltaE}`);
      if (options.cross) {
        assert.equal(layer.alignmentWarning, '', name);
        assert.ok(layer.metrics.deltaE <= limits.deltaETarget, `${name} ΔE ${layer.metrics.deltaE}`);
      }
    }
  }
});

// PNG data URL → RGBA (8-bit, non-interlaced; enough for layers written by the canvas).
function decodePng(bytes) {
  let at = 8, width = 0, height = 0, type = 0;
  const chunks = [];
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at), name = bytes.toString('latin1', at + 4, at + 8), data = bytes.subarray(at + 8, at + 8 + length);
    if (name === 'IHDR') {
      [width, height, type] = [data.readUInt32BE(0), data.readUInt32BE(4), data[9]];
      assert.ok(data[8] === 8 && !data[12], 'PNG 须为 8 位、非隔行');
    }
    if (name === 'IDAT') chunks.push(data);
    at += 12 + length;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type], stride = width * channels;
  const packed = zlib.inflateSync(Buffer.concat(chunks)), rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = packed[y * (stride + 1)], line = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? rows[line + x - channels] : 0, b = y ? rows[line - stride + x] : 0;
      const c = x >= channels && y ? rows[line - stride + x - channels] : 0, p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      rows[line + x] = packed[y * (stride + 1) + 1 + x] + [0, a, b, (a + b) >> 1, paeth][filter];
    }
  }
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const s = rows.subarray(i * channels, i * channels + channels);
    pixels.set(channels === 1 ? [s[0], s[0], s[0], 255] : channels === 2 ? [s[0], s[0], s[0], s[1]] : channels === 3 ? [...s, 255] : s, 4 * i);
  }
  return { width, height, pixels };
}

// Optional: a real model fill exported from the canvas (JSON: original, labelMap, parts, partId, fillMask, rawDataUrl).
// Not in the repository. A WebP original is converted with macOS `sips`, or pass REAL_FIXTURE_ORIGINAL=<png>.
test('S20 D6 真实补画（REAL_FIXTURE=<fixture.json>）：可信背景口径的接缝与低频改善、无色块、纹理保留，评分口径只报告', {
  skip: !process.env.REAL_FIXTURE && '设置 REAL_FIXTURE=<fixture.json 路径> 才运行', timeout: 120_000 }, async (t) => {
  const sandbox = pixelSandbox(t);
  const fixture = JSON.parse(fs.readFileSync(process.env.REAL_FIXTURE, 'utf8'));
  const bytesOf = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  const decode = (dataUrl) => {
    if (dataUrl.startsWith('data:image/png')) return decodePng(bytesOf(dataUrl));
    if (process.env.REAL_FIXTURE_ORIGINAL) return decodePng(fs.readFileSync(process.env.REAL_FIXTURE_ORIGINAL));
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'real-fixture-'));
    try {
      fs.writeFileSync(path.join(folder, 'in'), bytesOf(dataUrl));
      childProcess.execFileSync('sips', ['-s', 'format', 'png', path.join(folder, 'in'), '--out', path.join(folder, 'out.png')], { stdio: 'ignore' });
      return decodePng(fs.readFileSync(path.join(folder, 'out.png')));
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  };
  const register = (dataUrl) => {
    const { width, height, pixels } = decode(dataUrl);
    return { width, height, pixels, dataUrl: sandbox.raster(width, height, (x, y) => pixels.subarray(4 * (y * width + x), 4 * (y * width + x) + 4)).dataUrl };
  };
  const original = register(fixture.original.dataUrl), labels = register(fixture.labelMap), mask = register(fixture.fillMask);
  const raw = register(fixture.rawDataUrl);
  const { width, height } = original, partIndex = fixture.parts.find(({ id }) => id === fixture.partId).index;
  const request = { original: { ...fixture.original, dataUrl: original.dataUrl }, labelMap: labels.dataUrl, parts: fixture.parts,
    partId: fixture.partId, fillMask: mask.dataUrl, rawDataUrl: raw.dataUrl };
  const isFill = (i) => labels.pixels[4 * i] !== partIndex && mask.pixels[4 * i] > 0 && original.pixels[4 * i + 3] === 255;
  const isVisible = (i) => labels.pixels[4 * i] === partIndex;
  // Independent yardstick: each fill pixel ≤ 6px from the visible part against the nearest visible pixel that is ≥ 3px
  // from the fill (clear of the occluder's fringe and of strands), ΔE2000 median; plus 16×16-tile mean offsets of the
  // fill ≤ 8px from the seam against those pixels (low frequency; the max catches blobs).
  const nearestTo = (select, i, radius) => {
    const x = i % width, y = (i - x) / width;
    let best = Infinity, at = -1;
    for (let dy = -radius; dy <= radius; dy += 1) for (let dx = -radius; dx <= radius; dx += 1) {
      const a = x + dx, b = y + dy, d = dx * dx + dy * dy;
      if (a >= 0 && b >= 0 && a < width && b < height && d < best && select(b * width + a)) [best, at] = [d, b * width + a];
    }
    return [at, Math.sqrt(best)];
  };
  const clear = new Uint8Array(width * height);
  for (let i = 0; i < clear.length; i += 1) clear[i] = isVisible(i) && nearestTo(isFill, i, 3)[0] < 0 ? 1 : 0;
  const pairs = [];
  for (let i = 0; i < clear.length; i += 1) {
    if (!isFill(i)) continue;
    const [, d] = nearestTo(isVisible, i, 8), [c] = nearestTo((j) => clear[j], i, 11);
    if (c >= 0 && d <= 8) pairs.push([i, d, c]);
  }
  const lab = (pixels, i) => srgbLab(pixels.subarray(4 * i, 4 * i + 3));
  const judge = (pixels) => {
    const seam = [], tiles = new Map();
    for (const [i, d, c] of pairs) {
      if (pixels[4 * i + 3] < 128) continue;
      const got = lab(pixels, i), want = lab(original.pixels, c);
      if (d <= 6) seam.push(deltaE2000(want, got));
      const key = `${Math.floor((i % width) / 16)},${Math.floor(i / width / 16)}`;
      if (!tiles.has(key)) tiles.set(key, [0, 0, 0, 0]);
      const tile = tiles.get(key);
      for (let k = 0; k < 3; k += 1) tile[k] += got[k] - want[k];
      tile[3] += 1;
    }
    const blocks = [...tiles.values()].filter((tile) => tile[3] >= 20).map((tile) => Math.hypot(tile[0], tile[1], tile[2]) / tile[3]).sort((a, b) => a - b);
    seam.sort((a, b) => a - b);
    const interior = [];
    for (let i = width; i < clear.length - width; i += 1) if ([i, i - 1, i + 1, i - width, i + width].every(isFill)) interior.push(i);
    const luma = (data, j) => 0.299 * data[4 * j] + 0.587 * data[4 * j + 1] + 0.114 * data[4 * j + 2];
    const variance = (data) => {
      const values = interior.map((j) => 4 * luma(data, j) - luma(data, j - 1) - luma(data, j + 1) - luma(data, j - width) - luma(data, j + width));
      const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
      return values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
    };
    return { seam: seam[seam.length >> 1], tile: blocks[blocks.length >> 1], tileMax: blocks[blocks.length - 1], texture: variance(pixels) / variance(raw.pixels) };
  };
  const before = judge(raw.pixels);
  const rawMetrics = await R.layerMetrics({ source: request.original, labelMap: request.labelMap, partIndex, fillMask: request.fillMask, layerDataUrl: raw.dataUrl });
  const f = (v) => v.toFixed(2);
  t.diagnostic(`对齐前：评分 ΔE ${f(rawMetrics.deltaE)}；可信背景接缝 ${f(before.seam)} 低频 ${f(before.tile)}（最大 ${f(before.tileMax)}）`);
  for (const strength of ['normal', 'strong']) {
    const started = performance.now();
    const layer = await R.realignLayer({ ...request, strength });
    const ms = performance.now() - started, after = judge(sandbox.image(layer.dataUrl).pixels);
    t.diagnostic(`${strength}：评分 ΔE ${f(layer.metrics.deltaE)} 带 ${f(layer.metrics.deltaEBand)} 明度 ${f(layer.metrics.lightness)} 对比度 ${f(layer.metrics.contrast)}`
      + `（${layer.alignmentWarning || '无告警'}）；可信背景接缝 ${f(after.seam)} 低频 ${f(after.tile)}（最大 ${f(after.tileMax)}）；纹理保留 ${(100 * after.texture).toFixed(0)}%；`
      + `${ms.toFixed(0)}ms；seam ${JSON.stringify(layer.stages.seam)} trusted ${JSON.stringify(layer.stages.trusted)}`);
    assert.ok(after.seam < before.seam, `${strength} 可信背景接缝 ${before.seam} → ${after.seam}`);
    assert.ok(after.tile < before.tile, `${strength} 低频 ${before.tile} → ${after.tile}`);
    assert.ok(after.tileMax <= before.tileMax + 1, `${strength} 色块 ${before.tileMax} → ${after.tileMax}`);
    assert.ok(after.texture >= 0.7, `${strength} 纹理保留 ${after.texture}`);
    assert.ok(layer.metrics.deltaE <= rawMetrics.deltaE, `${strength} 评分 ΔE ${rawMetrics.deltaE} → ${layer.metrics.deltaE}`);
  }
});

test('BENCH D5 纹理阶段前后对照表', { skip: !process.env.ALIGN_BENCH && '设置 ALIGN_BENCH=1 才输出对照表', timeout: 300_000 }, async (t) => {
  const sandbox = pixelSandbox(t);
  const f = (v, digits = 2) => v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(digits);
  const rows = [];
  const cases = [...overTextured, ...textureMatched, 'corner', 'mismatch'].map((name) => [name, samples[name]]);
  cases.push(['线稿≈1.8px+12×颗粒', strokeSample(4, 24)], ['线稿≈0.9px+8×颗粒', strokeSample(2, 16)]);
  for (const k of [1, 0.5, 2]) cases.push([`纹理×${k} gradient`, () => ({ ...contrastBackdrops.gradient,
    background: (x, y) => add(contrastBackdrops.gradient.trend(x, y), 12 * noise(x, y, 3)),
    painted: (x, y) => add(contrastBackdrops.gradient.trend(x, y), k * 12 * noise(x, y, 5)) })]);
  for (const [name, make] of cases) {
    const { on, off, onCalls, offCalls, retention, scene } = await splitBoth(sandbox, make);
    let lines = ['—', '—'];
    if (name.startsWith('线稿')) {
      const interior = (x, y) => (x - 80) ** 2 + (y - 64) ** 2 <= 32 ** 2, span = make().span;
      const raw = strokeContrast(sandbox.image(on.rawDataUrl), interior, span);
      lines = [off, on].map((layer) => `${(100 * strokeContrast(sandbox.image(layer.dataUrl), interior, span) / raw).toFixed(0)}%`);
    }
    const cells = (layer, calls) => [String(calls), layer.alignmentWarning || 'OK', f(layer.metrics.contrast), f(layer.metrics.deltaE),
      f(layer.metrics.lightness), `${f(100 * retention(layer), 0)}%`];
    const texture = on.stages.texture;
    rows.push([name, ...cells(off, offCalls), lines[0], ...cells(on, onCalls), lines[1],
      texture?.applied ? texture.k.map((k) => f(k)).join('/') : '未应用', f(texture?.ms, 1)]);
    assert.ok(scene);
  }
  const header = ['样例', '旧 调用', '旧 告警', '旧 对比度', '旧 ΔE', '旧 明度', '旧 纹理保留', '旧 线条保留',
    'D5 调用', 'D5 告警', 'D5 对比度', 'D5 ΔE', 'D5 明度', 'D5 纹理保留', 'D5 线条保留', 'k L/a/b', '纹理阶段 ms'];
  const table = [header, header.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');
  t.diagnostic(`\n${table}`);
  console.log(table);
});

test('BENCH 新旧口径与校色前后对照表', { skip: !process.env.ALIGN_BENCH && '设置 ALIGN_BENCH=1 才输出对照表' }, async (t) => {
  const sandbox = pixelSandbox(t);
  let old = null;
  if (process.env.ALIGN_BENCH_OLD) {
    const current = globalThis.CanvasRuntime;
    delete globalThis.CanvasRuntime;
    await import(pathToFileURL(process.env.ALIGN_BENCH_OLD).href);
    old = globalThis.CanvasRuntime;
    globalThis.CanvasRuntime = current;
  }
  const f = (v) => v === null || v === undefined ? '—' : v.toFixed(2);
  const rows = [];
  for (const [name, make] of Object.entries(samples)) {
    const scene = layerScene(sandbox, make());
    const { image } = sandbox;
    const truth = (url) => f(groundTruthError(image(url), scene.inside, scene.background));
    const within = (x, y) => x >= 0 && y >= 0 && x < scene.width && y < scene.height && scene.inside(x, y);
    const texture = ({ dataUrl, rawDataUrl }) => {
      const before = laplacianVariance(image(rawDataUrl), within);
      return before > 1e-9 ? `${(100 * laplacianVariance(image(dataUrl), within) / before).toFixed(0)}%` : '—';
    };
    const layer = await scene.split();
    const newCalls = scene.calls.length;
    const raw = await scene.metrics(layer.rawDataUrl);
    const forced = await scene.realign(layer.rawDataUrl, 'normal');
    const strong = await scene.realign(layer.rawDataUrl, 'strong');
    const { global } = forced.stages;
    let oldCells = ['—', '—', '—', '—', '—'];
    if (old) {
      scene.calls.length = 0;
      const previous = await scene.split(old);
      const measured = await scene.metrics(previous.dataUrl);
      oldCells = [f(previous.metrics.deltaE), `${f(measured.deltaE)} / ${f(measured.deltaEBand)}`, String(scene.calls.length),
        previous.alignmentWarning || 'OK', truth(previous.dataUrl)];
    }
    rows.push([name, `${f(raw.deltaE)} / ${f(raw.deltaEBand)}`, oldCells[0], oldCells[1], oldCells[2], oldCells[3],
      `${f(global.deltaE)} / ${f(global.deltaEBand)}`,
      `${f(layer.metrics.deltaE)} / ${f(layer.metrics.deltaEBand)}`, `${f(layer.metrics.lightness)} / ${f(layer.metrics.contrast)}`,
      String(newCalls), layer.alignmentWarning || 'OK',
      `${f(forced.metrics.deltaE)} / ${f(strong.metrics.deltaE)}`,
      forced.stages.spatial ? `${f(forced.stages.spatial.deltaE)} / ${f(forced.stages.spatial.deltaEBand)} / ${f(forced.stages.spatial.lightness)} / ${f(forced.stages.spatial.contrast)}` : '跳过',
      `${truth(layer.rawDataUrl)} / ${oldCells[4]} / ${truth(layer.dataUrl)}`, texture(layer)]);
  }
  const header = ['样例', '补画原图 窄/宽', '旧版 ΔE(旧口径)', '旧版结果 窄/宽', '旧版调用', '旧版告警', '新版全局后 窄/宽',
    '新版最终 窄/宽', '最终 明度/对比度', '新版调用', '新版告警', 'realign normal/strong 窄', '空间阶段 窄/宽/明度/对比度', '低频真值误差 原图/旧版/新版', '纹理保留'];
  const table = [header, header.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');
  t.diagnostic(`\n${table}`);
  console.log(table);
});


// Contrast yardstick: old (whole-band L spread) vs new (L spread after each band's own trend is removed), old vs new
// pipeline on the same mocks. ALIGN_BENCH_OLD must point at the pre-change runtime.js for the "旧版" columns.
test('BENCH 对比度口径对照表', { skip: !process.env.ALIGN_BENCH && '设置 ALIGN_BENCH=1 才输出对照表' }, async (t) => {
  const sandbox = pixelSandbox(t);
  let old = null;
  if (process.env.ALIGN_BENCH_OLD) {
    const current = globalThis.CanvasRuntime;
    delete globalThis.CanvasRuntime;
    await import(`${pathToFileURL(process.env.ALIGN_BENCH_OLD).href}?contrast`);
    old = globalThis.CanvasRuntime;
    globalThis.CanvasRuntime = current;
  }
  const f = (v) => v === null || v === undefined ? '—' : v.toFixed(2);
  const rows = [];
  const cases = Object.entries(samples).map(([name, make]) => [name, () => layerScene(sandbox, make())]);
  for (const name of ['flat', 'gradient', 'vignette']) for (const k of [1, 0.5, 2]) {
    cases.push([`纹理×${k} ${name}`, () => textureScene(sandbox, contrastBackdrops[name], k)]);
  }
  for (const [name, make] of cases) {
    const scene = make();
    const { image } = sandbox;
    const within = (x, y) => x >= 0 && y >= 0 && x < scene.width && y < scene.height && scene.inside(x, y);
    const texture = (url, rawUrl) => {
      const before = laplacianVariance(image(rawUrl), within);
      return before > 1e-9 ? `${(100 * laplacianVariance(image(url), within) / before).toFixed(0)}%` : '—';
    };
    const truth = (url) => f(groundTruthError(image(url), scene.inside, scene.background));
    const layer = await scene.split();
    const calls = scene.calls.length;
    const raw = await scene.metrics(layer.rawDataUrl);
    let cells = ['—', '—', '—', '—', '—', '—', '—'];
    if (old) {
      scene.calls.length = 0;
      const previous = await scene.split(old);
      const remeasured = await scene.metrics(previous.dataUrl);
      cells = [String(scene.calls.length), previous.alignmentWarning || 'OK', f(previous.metrics.deltaE), f(previous.metrics.contrast),
        f(remeasured.contrast), texture(previous.dataUrl, previous.rawDataUrl), truth(previous.dataUrl)];
    }
    const m = layer.metrics;
    rows.push([name, `${f(raw.contrastRaw)} / ${f(raw.contrast)}`, ...cells, String(calls), layer.alignmentWarning || 'OK', f(m.deltaE),
      f(m.contrastRaw), f(m.contrast), texture(layer.dataUrl, layer.rawDataUrl), truth(layer.dataUrl)]);
  }
  const header = ['样例', '补画原图 对比度 旧/新口径', '旧版调用', '旧版告警', '旧版 ΔE', '旧版对比度(旧口径)', '旧版结果按新口径',
    '旧版纹理保留', '旧版低频误差', '新版调用', '新版告警', '新版 ΔE', '新版结果按旧口径', '新版对比度(新口径)', '新版纹理保留', '新版低频误差'];
  const table = [header, header.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');
  t.diagnostic(`\n${table}`);
  console.log(table);
});
