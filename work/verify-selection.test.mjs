import assert from 'node:assert/strict';
import { test } from 'node:test';

import './selection.js';

const S = globalThis.CanvasSelection;

function makeImage(width, height, fill = [255, 255, 255, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set(fill, i * 4);
  return { data, width, height };
}

function paint(image, x, y, w, h, rgba) {
  for (let j = y; j < y + h; j += 1) {
    for (let i = x; i < x + w; i += 1) image.data.set(rgba, (j * image.width + i) * 4);
  }
}

function maskRect(width, height, x, y, w, h) {
  const m = new Uint8Array(width * height);
  for (let j = y; j < y + h; j += 1) for (let i = x; i < x + w; i += 1) m[j * width + i] = 255;
  return m;
}

function eq(a, b) {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) assert.fail(`masks differ at ${i}: ${a[i]} vs ${b[i]}`);
}

test('exports the documented API', () => {
  for (const name of ['wandSelect', 'combine', 'invert', 'grow', 'shrink', 'isEmpty', 'count', 'bounds', 'outlineSegments']) {
    assert.equal(typeof S[name], 'function', name);
  }
});

test('wand tolerance 0 selects only identical colour; large tolerance selects similar colours', () => {
  const img = makeImage(6, 1, [200, 0, 0, 255]);
  paint(img, 3, 0, 1, 1, [201, 0, 0, 255]); // nearly identical
  paint(img, 4, 0, 2, 1, [120, 60, 60, 255]); // different (CIE76 delta E about 60)
  const exact = S.wandSelect(img, 0, 0, { tolerance: 0 });
  assert.deepEqual([...exact], [255, 255, 255, 0, 0, 0]);
  const loose = S.wandSelect(img, 0, 0, { tolerance: 5 });
  assert.deepEqual([...loose], [255, 255, 255, 255, 0, 0]);
  const all = S.wandSelect(img, 0, 0, { tolerance: 100 });
  assert.equal(S.count(all), 6, 'tolerance 100 reaches a delta E 60 colour');
  const blue = makeImage(2, 1, [200, 0, 0, 255]);
  paint(blue, 1, 0, 1, 1, [0, 0, 255, 255]);
  assert.equal(S.count(S.wandSelect(blue, 0, 0, { tolerance: 100 })), 1, 'red vs blue is beyond delta E 100');
  const def = S.wandSelect(img, 0, 0);
  assert.equal(S.count(def), 4, 'default tolerance 32 includes the near colour only');
});

test('wand contiguous vs non-contiguous', () => {
  const img = makeImage(7, 3, [255, 255, 255, 255]);
  paint(img, 3, 0, 1, 3, [0, 0, 0, 255]); // black wall splits the white into two halves
  const contiguous = S.wandSelect(img, 0, 1, { tolerance: 10, contiguous: true });
  assert.equal(S.count(contiguous), 9);
  assert.equal(contiguous[1 * 7 + 5], 0);
  const global = S.wandSelect(img, 0, 1, { tolerance: 10, contiguous: false });
  assert.equal(S.count(global), 18);
  assert.equal(global[1 * 7 + 5], 255);
  assert.equal(global[1 * 7 + 3], 0);
});

test('wand uses 4-connectivity (diagonal pixels are not joined)', () => {
  const img = makeImage(3, 3, [0, 0, 0, 255]);
  paint(img, 0, 0, 1, 1, [255, 255, 255, 255]);
  paint(img, 1, 1, 1, 1, [255, 255, 255, 255]);
  paint(img, 2, 2, 1, 1, [255, 255, 255, 255]);
  const m = S.wandSelect(img, 0, 0, { tolerance: 5 });
  assert.equal(S.count(m), 1);
  assert.equal(S.count(S.wandSelect(img, 0, 0, { tolerance: 5, contiguous: false })), 3);
});

test('wand fills a serpentine region and a spiral without recursion', () => {
  const w = 41;
  const h = 41;
  const img = makeImage(w, h, [0, 0, 0, 255]);
  // white corridor snaking back and forth, 1px wide
  let open = 0;
  for (let y = 0; y < h; y += 2) {
    paint(img, 0, y, w, 1, [255, 255, 255, 255]);
    open += w;
    if (y + 2 < h) {
      const x = (y / 2) % 2 === 0 ? w - 1 : 0;
      paint(img, x, y + 1, 1, 1, [255, 255, 255, 255]);
      open += 1;
    }
  }
  const m = S.wandSelect(img, 0, 0, { tolerance: 1 });
  assert.equal(S.count(m), open);
});

test('wand does not mutate its input and returns a fresh mask', () => {
  const img = makeImage(4, 4, [10, 20, 30, 255]);
  const copy = new Uint8ClampedArray(img.data);
  const a = S.wandSelect(img, 1, 1);
  const b = S.wandSelect(img, 1, 1);
  assert.deepEqual([...img.data], [...copy]);
  assert.notEqual(a, b);
  assert.equal(a.length, 16);
  assert.ok(a instanceof Uint8Array);
  assert.equal(S.count(a), 16);
});

test('wand out-of-bounds seeds return an all-zero mask of the image size', () => {
  const img = makeImage(5, 4);
  for (const [x, y] of [[-1, 0], [0, -1], [5, 0], [0, 4], [99, 99], [NaN, 1], [1, Infinity]]) {
    const m = S.wandSelect(img, x, y);
    assert.equal(m.length, 20);
    assert.ok(S.isEmpty(m), `${x},${y}`);
  }
});

test('wand treats transparent pixels as white', () => {
  const img = makeImage(4, 1, [255, 255, 255, 255]);
  paint(img, 1, 0, 1, 1, [255, 0, 0, 0]); // fully transparent red -> white
  paint(img, 2, 0, 1, 1, [0, 0, 0, 0]); // fully transparent black -> white
  paint(img, 3, 0, 1, 1, [0, 0, 0, 255]); // opaque black
  const m = S.wandSelect(img, 0, 0, { tolerance: 0 });
  assert.deepEqual([...m], [255, 255, 255, 0]);
  // seeding on a transparent pixel also compares as white
  const m2 = S.wandSelect(img, 1, 0, { tolerance: 0 });
  assert.deepEqual([...m2], [255, 255, 255, 0]);
  // half-transparent black is mid grey on white: not equal to white at tolerance 0, close at 100
  paint(img, 3, 0, 1, 1, [0, 0, 0, 128]);
  assert.equal(S.wandSelect(img, 0, 0, { tolerance: 0 })[3], 0);
  assert.equal(S.wandSelect(img, 0, 0, { tolerance: 100 })[3], 255);
});

test('wand on 1x1 and 1xN / Nx1 images', () => {
  const one = makeImage(1, 1, [5, 6, 7, 255]);
  assert.deepEqual([...S.wandSelect(one, 0, 0)], [255]);
  assert.ok(S.isEmpty(S.wandSelect(one, 1, 0)));

  const col = makeImage(1, 5, [255, 255, 255, 255]);
  paint(col, 0, 2, 1, 1, [0, 0, 0, 255]);
  assert.deepEqual([...S.wandSelect(col, 0, 0, { tolerance: 5 })], [255, 255, 0, 0, 0]);
  assert.deepEqual([...S.wandSelect(col, 0, 4, { tolerance: 5 })], [0, 0, 0, 255, 255]);
  assert.deepEqual([...S.wandSelect(col, 0, 0, { tolerance: 5, contiguous: false })], [255, 255, 0, 255, 255]);

  const row = makeImage(5, 1, [0, 0, 0, 255]);
  assert.equal(S.count(S.wandSelect(row, 4, 0)), 5);
});

test('combine: replace / add / subtract / intersect, and null base', () => {
  const base = Uint8Array.from([255, 255, 0, 0]);
  const add = Uint8Array.from([0, 255, 255, 0]);
  assert.deepEqual([...S.combine(base, add, 'replace')], [0, 255, 255, 0]);
  assert.deepEqual([...S.combine(base, add, 'add')], [255, 255, 255, 0]);
  assert.deepEqual([...S.combine(base, add, 'subtract')], [255, 0, 0, 0]);
  assert.deepEqual([...S.combine(base, add, 'intersect')], [0, 255, 0, 0]);
  assert.deepEqual([...S.combine(null, add, 'replace')], [0, 255, 255, 0]);
  assert.deepEqual([...S.combine(null, add, 'add')], [0, 255, 255, 0]);
  assert.deepEqual([...S.combine(null, add, 'subtract')], [0, 0, 0, 0]);
  assert.deepEqual([...S.combine(null, add, 'intersect')], [0, 0, 0, 0]);
  // inputs untouched, output is a new array
  assert.deepEqual([...base], [255, 255, 0, 0]);
  assert.notEqual(S.combine(null, add, 'replace'), add);
  assert.throws(() => S.combine(base, add, 'xor'));
  assert.throws(() => S.combine(base, new Uint8Array(3), 'add'));
});

test('invert flips and is an involution', () => {
  const m = Uint8Array.from([0, 255, 0, 255, 255]);
  const inv = S.invert(m);
  assert.deepEqual([...inv], [255, 0, 255, 0, 0]);
  assert.deepEqual([...S.invert(inv)], [...m]);
  assert.deepEqual([...m], [0, 255, 0, 255, 255]);
  assert.equal(S.count(inv) + S.count(m), m.length);
});

test('grow expands a square by px on every side and clips at the image edge', () => {
  const w = 12;
  const h = 10;
  const m = maskRect(w, h, 5, 4, 2, 2);
  eq(S.grow(m, w, h, 1), maskRect(w, h, 4, 3, 4, 4));
  eq(S.grow(m, w, h, 3), maskRect(w, h, 2, 1, 8, 8));
  eq(S.grow(m, w, h, 0), m);
  // clipped at borders
  const corner = maskRect(w, h, 0, 0, 1, 1);
  eq(S.grow(corner, w, h, 2), maskRect(w, h, 0, 0, 3, 3));
  // huge px doesn't blow up
  assert.equal(S.count(S.grow(m, w, h, 1000)), w * h);
  // input untouched
  eq(m, maskRect(w, h, 5, 4, 2, 2));
});

test('shrink contracts a rectangle and removes thin features', () => {
  const w = 12;
  const h = 10;
  const m = maskRect(w, h, 2, 2, 8, 6);
  eq(S.shrink(m, w, h, 1), maskRect(w, h, 3, 3, 6, 4));
  eq(S.shrink(m, w, h, 2), maskRect(w, h, 4, 4, 4, 2));
  assert.ok(S.isEmpty(S.shrink(m, w, h, 3)));
  assert.ok(S.isEmpty(S.shrink(maskRect(w, h, 2, 2, 1, 6), w, h, 1)));
  eq(S.shrink(m, w, h, 0), m);
  // the image border does not erode the selection
  const full = maskRect(w, h, 0, 0, w, h);
  eq(S.shrink(full, w, h, 3), full);
});

test('grow then shrink round-trips a convex shape; shrink then grow never exceeds the original', () => {
  const w = 40;
  const h = 30;
  const m = maskRect(w, h, 10, 8, 15, 11);
  eq(S.shrink(S.grow(m, w, h, 4), w, h, 4), m);
  eq(S.grow(S.shrink(m, w, h, 3), w, h, 3), m);
  // non-convex shape: L shape
  const l = S.combine(maskRect(w, h, 5, 5, 5, 20), maskRect(w, h, 5, 20, 25, 5), 'add');
  const closed = S.shrink(S.grow(l, w, h, 2), w, h, 2);
  eq(S.combine(l, closed, 'subtract'), new Uint8Array(w * h)); // closing is a superset
  const opened = S.grow(S.shrink(l, w, h, 2), w, h, 2);
  eq(S.combine(opened, l, 'subtract'), new Uint8Array(w * h)); // opening is a subset
});

test('grow fills a hole gap of 2px with px=1 and shrink restores', () => {
  const w = 10;
  const h = 5;
  const m = S.combine(maskRect(w, h, 1, 1, 3, 3), maskRect(w, h, 6, 1, 3, 3), 'add'); // gap of 2 columns (4,5)
  const closed = S.shrink(S.grow(m, w, h, 1), w, h, 1);
  assert.equal(closed[2 * w + 4], 255);
  assert.equal(closed[2 * w + 5], 255);
});

test('isEmpty, count, bounds', () => {
  const w = 8;
  const h = 6;
  const empty = new Uint8Array(w * h);
  assert.equal(S.isEmpty(empty), true);
  assert.equal(S.count(empty), 0);
  assert.equal(S.bounds(empty, w, h), null);
  assert.equal(S.outlineSegments(empty, w, h).length, 0);
  assert.ok(S.isEmpty(S.shrink(empty, w, h, 2)));
  assert.ok(S.isEmpty(S.grow(empty, w, h, 2)));

  const m = maskRect(w, h, 2, 1, 3, 4);
  assert.equal(S.isEmpty(m), false);
  assert.equal(S.count(m), 12);
  assert.deepEqual(S.bounds(m, w, h), { x: 2, y: 1, width: 3, height: 4 });
  m[5 * w + 7] = 255; // stray pixel extends bounds
  assert.deepEqual(S.bounds(m, w, h), { x: 2, y: 1, width: 6, height: 5 });
  assert.throws(() => S.bounds(m, w + 1, h));
});

test('outlineSegments: rectangle has perimeter-many unit segments, all on the boundary', () => {
  const w = 10;
  const h = 8;
  const m = maskRect(w, h, 2, 3, 4, 2); // 4x2 -> perimeter 12
  const seg = S.outlineSegments(m, w, h);
  assert.ok(seg instanceof Int32Array);
  assert.equal(seg.length, 12 * 4);
  const keys = new Set();
  for (let i = 0; i < seg.length; i += 4) {
    const [x1, y1, x2, y2] = [seg[i], seg[i + 1], seg[i + 2], seg[i + 3]];
    assert.equal(Math.abs(x2 - x1) + Math.abs(y2 - y1), 1, 'unit length');
    assert.ok(x1 >= 2 && x2 <= 6 && y1 >= 3 && y2 <= 5, 'on the rectangle border');
    keys.add(`${x1},${y1},${x2},${y2}`);
  }
  assert.equal(keys.size, 12, 'no duplicates');
  // a hole adds its own boundary; an L shape's perimeter equals its bounding box perimeter
  const ring = S.combine(maskRect(w, h, 1, 1, 6, 6), maskRect(w, h, 3, 3, 2, 2), 'subtract');
  assert.equal(S.outlineSegments(ring, w, h).length / 4, 24 + 8);
  const l = S.combine(maskRect(w, h, 0, 0, 2, 5), maskRect(w, h, 0, 3, 5, 2), 'add');
  assert.equal(S.outlineSegments(l, w, h).length / 4, 2 * (5 + 5));
});

test('outlineSegments counts edges on the image border', () => {
  const w = 5;
  const h = 4;
  assert.equal(S.outlineSegments(maskRect(w, h, 0, 0, w, h), w, h).length / 4, 2 * (w + h));
  assert.equal(S.outlineSegments(maskRect(w, h, 0, 0, 1, 1), w, h).length / 4, 4);
  assert.equal(S.outlineSegments(Uint8Array.from([255]), 1, 1).length / 4, 4);
  // two diagonal pixels do not share edges
  assert.equal(S.outlineSegments(Uint8Array.from([255, 0, 0, 255]), 2, 2).length / 4, 8);
  // 1xN
  assert.equal(S.outlineSegments(new Uint8Array(7).fill(255), 7, 1).length / 4, 16);
});

test('grow/shrink/outline on 1xN images', () => {
  const m = Uint8Array.from([0, 0, 255, 0, 0]);
  assert.deepEqual([...S.grow(m, 1, 5, 1)], [0, 255, 255, 255, 0]);
  assert.deepEqual([...S.shrink(Uint8Array.from([255, 255, 255, 0, 0]), 1, 5, 1)], [255, 255, 0, 0, 0]);
  assert.deepEqual([...S.grow(Uint8Array.from([255]), 1, 1, 5)], [255]);
});

test('performance: 4000x4000 flat image, one wand selection', () => {
  const size = 4000;
  const img = makeImage(size, size, [240, 240, 240, 255]);
  paint(img, 1000, 1000, 500, 500, [10, 40, 200, 255]);
  const t0 = performance.now();
  const m = S.wandSelect(img, 5, 5, { tolerance: 20 });
  const contiguousMs = performance.now() - t0;
  assert.equal(S.count(m), size * size - 500 * 500);
  const t1 = performance.now();
  const g = S.wandSelect(img, 5, 5, { tolerance: 20, contiguous: false });
  const globalMs = performance.now() - t1;
  assert.equal(S.count(g), size * size - 500 * 500);
  console.log(`# wandSelect 4000x4000 contiguous: ${contiguousMs.toFixed(0)} ms, non-contiguous: ${globalMs.toFixed(0)} ms`);
  assert.ok(contiguousMs <= 1500, `contiguous took ${contiguousMs}ms`);
  assert.ok(globalMs <= 1500, `non-contiguous took ${globalMs}ms`);

  const t2 = performance.now();
  const gr = S.grow(m, size, size, 40);
  const shr = S.shrink(m, size, size, 40);
  const morphMs = performance.now() - t2;
  console.log(`# grow+shrink(40px) 4000x4000: ${morphMs.toFixed(0)} ms`);
  assert.ok(S.count(gr) >= S.count(m));
  assert.ok(S.count(shr) <= S.count(m));
  assert.ok(morphMs <= 3000, `grow/shrink took ${morphMs}ms`);
});

test('performance: noisy gradient image still completes quickly', () => {
  const size = 2000;
  const img = makeImage(size, size);
  for (let i = 0; i < size * size; i += 1) {
    img.data[i * 4] = (i * 7) & 0xff;
    img.data[i * 4 + 1] = (i * 13) & 0xff;
    img.data[i * 4 + 2] = (i * 29) & 0xff;
  }
  const t0 = performance.now();
  const m = S.wandSelect(img, 0, 0, { tolerance: 100, contiguous: true });
  const ms = performance.now() - t0;
  console.log(`# wandSelect 2000x2000 noisy tolerance 100: ${ms.toFixed(0)} ms (selected ${S.count(m)})`);
  assert.ok(ms <= 3000);
});
