// 精细透明的合成算法：用已知透明度的画面检查还原误差、补孔和对不准时的拒绝。
import assert from 'node:assert/strict';
import { test } from 'node:test';
await import('./fine-matte.js');
const { solve } = globalThis.CanvasFineMatte;
const size = 512, count = size * size;

function scene(x, y) {
  const grain = ((x * 7 + y * 13) % 29) * 3 + ((x >> 4) + (y >> 4)) % 2 * 60;
  if ((x - 170) ** 2 + (y - 256) ** 2 < 120 ** 2) return [[60 + grain, 90, 40 + grain / 2], 1];
  if (x > 310 && x < 470 && y > 100 && y < 400) return [[200 - grain / 2, 60 + grain / 2, 180], 0.4];
  if (x > 300 && y > 420 && y < 490 && y % 6 < 2) return [[40, 30, 30], 0.7];
  return [[0, 0, 0], 0];
}
function render(ground, dx = 0, hole = false) {
  const out = new Uint8ClampedArray(count * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let [color, a] = scene(x + dx, y);
    if (hole && Math.abs(x - 170) < 3 && Math.abs(y - 256) < 3) a = 0.4;
    out.set([...color.map((v) => v * a + ground * (1 - a)), 255], (y * size + x) * 4);
  }
  return out;
}

test('还原半透明、细丝和颜色', () => {
  const { pixels } = solve(render(253), render(6), size, size);
  let alphaError = 0, colorError = 0, seen = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [color, a] = scene(x, y), o = (y * size + x) * 4;
    alphaError += Math.abs(pixels[o + 3] / 255 - a);
    if (a) { seen++; colorError += Math.abs(pixels[o] - color[0]); }
  }
  assert.ok(alphaError / count < 0.02, String(alphaError / count));
  assert.ok(colorError / seen < 16, String(colorError / seen));
});

test('实心区域里的小孔补实，半透明区域不动', () => {
  const { pixels, filled } = solve(render(253, 0, true), render(6, 0, true), size, size);
  assert.ok(filled > 0);
  assert.equal(pixels[(256 * size + 170) * 4 + 3], 255);
  assert.ok(pixels[(250 * size + 390) * 4 + 3] < 130);
});

test('位置对不准、内容不同、没有纯色背景或尺寸不同都拒绝', () => {
  const white = render(253), refuse = (black, pattern) => assert.throws(() => solve(white, black, size, size), (error) => error.mismatch && pattern.test(error.message));
  refuse(render(6, 6), /对不准|不一致/);
  refuse(render(253), /背景/);
  refuse(new Uint8ClampedArray(4), /尺寸/);
});
