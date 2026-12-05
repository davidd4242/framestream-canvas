// Spatial color alignment (D1–D4 of design-color-align.md). All repaints are mocks; no network, no model.
// ALIGN_BENCH=1 prints the comparison table used in report-color-align.md;
// ALIGN_BENCH_OLD=<path to the pre-change runtime.js> adds the old pipeline as a column.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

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
  const split = async (runtime = R) => (await runtime.splitByMasks(request, { repaintImage }))[1];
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
  // `vignette` paints 4× the backdrop's texture amplitude (8 vs 2). The global transform now matches the detrended
  // spread, so it deliberately compresses that texture by its 0.8 gain cap (variance × 0.64); before, a gain fitted on
  // the trend-inflated spread amplified it to ~153%. The field itself must still not remove texture on top of that.
  const floors = { gradient: 0.7, 'gradient-ideal': 0.7, 'gradient-small-matched': 0.7, 'vignette-matched': 0.7, vignette: 0.8 ** 2 * 0.95 };
  for (const [name, floor] of Object.entries(floors)) {
    const scene = layerScene(sandbox, samples[name]());
    const layer = await scene.split();
    const inside = (x, y) => x >= 0 && y >= 0 && x < scene.width && y < scene.height && scene.inside(x, y);
    const ratio = laplacianVariance(sandbox.image(layer.dataUrl), inside) / laplacianVariance(sandbox.image(layer.rawDataUrl), inside);
    t.diagnostic(`${name} 纹理保留率 ${ratio.toFixed(3)}`);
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
  // The mock paints 4× the backdrop's texture amplitude (8 vs 2). The old whole-band ratio (0.84) passed only because the
  // backdrop's diagonal gradient and vignette inflated both spreads; detrended, the fill is clearly too grainy, the 0.8
  // gain cap cannot bring it into range, so the second call is spent and the layer is flagged.
  assert.equal(layer.attempts, 2, JSON.stringify(layer.metrics));
  assert.equal(layer.alignmentWarning, '颜色未对齐');
  assert.ok(layer.metrics.deltaE <= limits.deltaETarget, JSON.stringify(layer.metrics));
  assert.ok(layer.metrics.contrast > limits.contrastMax, JSON.stringify(layer.metrics));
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

test('S10 对比度门槛经完整拆分流程仍抓得住：压平/放大纹理两次调用后告警，完美纹理一次通过', async (t) => {
  const sandbox = pixelSandbox(t);
  for (const name of ['flat', 'gradient']) {
    const backdrop = contrastBackdrops[name];
    for (const k of [1, 0.5, 2]) {
      const scene = textureScene(sandbox, backdrop, k);
      const layer = await scene.split();
      const { metrics } = layer;
      t.diagnostic(`${name} ×${k}: 调用 ${scene.calls.length} ${layer.alignmentWarning || 'OK'} 对比度 ${metrics.contrast.toFixed(2)} `
        + `(旧口径 ${metrics.contrastRaw.toFixed(2)}) ΔE ${metrics.deltaE.toFixed(2)}`);
      if (k === 1) {
        assert.equal(scene.calls.length, 1, `${name} ${JSON.stringify(metrics)}`);
        assert.equal(layer.alignmentWarning, '');
        assert.ok(metrics.contrast >= limits.contrastMin && metrics.contrast <= limits.contrastMax, JSON.stringify(metrics));
      } else {
        // The global gain is capped at 0.8–1.25, so it cannot hide a 2× texture error.
        assert.equal(scene.calls.length, 2, `${name} ×${k} ${JSON.stringify(metrics)}`);
        assert.equal(layer.alignmentWarning, '颜色未对齐');
        assert.ok(k < 1 ? metrics.contrast < limits.contrastMin : metrics.contrast > limits.contrastMax, `${name} ×${k} ${JSON.stringify(metrics)}`);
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
    // 4–4.5× the backdrop's texture amplitude: a real contrast error now, no longer an artefact of the gradient.
    'gradient-small': [2, '颜色未对齐', (c) => c > limits.contrastMax],
    'gradient-small-ideal': [2, '颜色未对齐', (c) => c > limits.contrastMax],
    vignette: [2, '颜色未对齐', (c) => c > limits.contrastMax],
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
    if (name === 'mismatch') assert.ok(metrics.deltaE > limits.deltaEWarning, JSON.stringify(metrics));
    else assert.ok(metrics.deltaE <= limits.deltaETarget, `${name} ${JSON.stringify(metrics)}`);
    assert.deepEqual(await scene.metrics(layer.dataUrl), metrics, `${name} 指标可由结果图独立重算`);
  }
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
