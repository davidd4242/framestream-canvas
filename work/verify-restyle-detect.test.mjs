import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const D = new Function(readFileSync(new URL('./restyle-detect.js', import.meta.url), 'utf8') + '\nreturn RestyleDetect;')();
const W = new Function(readFileSync(new URL('./restyle-warp.js', import.meta.url), 'utf8') + '\nreturn RestyleWarp;')();
const phase2 = JSON.parse(readFileSync(new URL('./fixtures/restyle-keypoints-phase2.json', import.meta.url), 'utf8'));

// 合成一张简化的动漫立绘：白底、肤色脸、两只深色眼睛、嘴、身体与两只脚。
function figure({ eyeY = 175, w = 400, h = 900, pinkLegs = false } = {}) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const fill = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([...c, 255], (y * w + x) * 4); };
  const ellipse = (cx, cy, rx, ry, c) => { for (let y = cy - ry; y <= cy + ry; y++) for (let x = cx - rx; x <= cx + rx; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) data.set([...c, 255], (y * w + x) * 4); };
  const skin = [250, 225, 205], hair = [120, 90, 160];
  ellipse(200, 150, 62, 70, skin);         // 脸
  fill(138, 60, 262, 150, hair);           // 刘海
  ellipse(175, eyeY, 13, 11, [60, 40, 90]);
  ellipse(225, eyeY, 13, 11, [60, 40, 90]);
  ellipse(200, 200, 8, 3, [150, 60, 70]);  // 嘴
  fill(185, 219, 215, 260, [235, 200, 180]); // 颈（比脸暗一点）
  fill(130, 260, 270, 520, [90, 120, 200]); // 衣服
  fill(150, 520, 190, 840, pinkLegs ? [245, 170, 195] : skin);
  fill(210, 520, 250, 840, pinkLegs ? [245, 170, 195] : skin);
  fill(140, 840, 195, 870, [60, 60, 60]);
  fill(205, 840, 260, 870, [60, 60, 60]);
  return { width: w, height: h, data };
}

test('合成立绘：找到双眼、嘴、下巴和双脚', () => {
  const r = D.detect(figure());
  assert.ok(r.found && r.sure);
  const px = (name) => [r.points[name][0] * 400, r.points[name][1] * 900];
  const near = (name, x, y, tol) => { const [a, b] = px(name); assert.ok(Math.hypot(a - x, b - y) <= tol, `${name} ${a.toFixed(0)},${b.toFixed(0)} vs ${x},${y}`); };
  near('eyeLOut', 162, 175, 8); near('eyeRIn', 212, 175, 8); near('eyeROut', 238, 175, 8);
  assert.ok(px('eyeLTop')[1] < 175 && px('eyeLBottom')[1] > 175);
  near('mouth', 200, 200, 8);
  near('chin', 200, 220, 10);
  assert.ok(px('headTop')[1] < 140 && px('headTop')[1] > 90);
  assert.ok(px('footL')[0] < 200 && px('footR')[0] > 200 && px('footL')[1] > 700);
  assert.equal(r.source.eyeLOut, 'eye');
  assert.ok(r.confidence.eyeLOut >= 0.6 && r.confidence.shoulderL < 0.5);
});

test('Vision 关节优先于推算，按画面左右分配，交叉腿判为非站立', () => {
  const vision = { bodies: [{ points: {
    left_shoulder_1_joint: [0.65, 0.3, 0.8], right_shoulder_1_joint: [0.35, 0.3, 0.8],
    left_leg_joint: [0.4, 0.75, 0.7], right_leg_joint: [0.6, 0.75, 0.7],
    left_foot_joint: [0.6, 0.93, 0.7], right_foot_joint: [0.4, 0.93, 0.7],
  } }] };
  const r = D.detect(figure(), { vision });
  assert.deepEqual(r.points.shoulderL, [0.35, 0.3]);
  assert.equal(r.source.shoulderR, 'vision');
  assert.equal(r.pose, 'other');
});

test('AI 结果：同一张脸时眼睛用本地色块，轮廓点用 AI；脸找错时整组改用 AI', () => {
  const base = D.detect(figure());
  const ai = { points: { ...base.points, chin: [0.5, 0.27], headTop: [0.5, 0.05], neck: [0.5, 0.29] }, pose: 'standing', turned: false };
  const r = D.detect(figure(), { ai });
  assert.deepEqual(r.points.eyeLOut, base.points.eyeLOut);
  assert.deepEqual(r.points.chin, [0.5, 0.27]);
  assert.equal(r.source.chin, 'ai');
  assert.equal(r.pose, 'standing');
  const far = { points: { eyeLOut: [0.1, 0.8], eyeROut: [0.2, 0.8], chin: [0.15, 0.85], headTop: [0.15, 0.7] }, pose: 'other', turned: true };
  const moved = D.detect(figure(), { ai: far });
  assert.deepEqual(moved.points.eyeLOut, [0.1, 0.8]);
  assert.equal(moved.pose, 'other');
  assert.equal(moved.turned, true);
});

test('粉色腿部不会被当成脸；空白图返回未找到', () => {
  const r = D.detect(figure({ pinkLegs: true }));
  assert.ok(r.points.eyeLOut[1] < 0.25);
  const blank = { width: 100, height: 200, data: new Uint8ClampedArray(100 * 200 * 4).fill(255) };
  const none = D.detect(blank);
  assert.equal(none.found, false);
  assert.deepEqual(none.points, {});
});

test('重新识别保留手动点', () => {
  const merged = D.mergeKeep({ chin: [0.1, 0.2], mouth: [0.3, 0.3] }, { points: { chin: [0.5, 0.5], mouth: [0.6, 0.6] } }, ['chin']);
  assert.deepEqual(merged, { chin: [0.1, 0.2], mouth: [0.6, 0.6] });
});

test('七张立绘的实测响应提供完整的规范点，并达到头身比误差门槛', () => {
  const image = figure();
  for (const sample of phase2) {
    const { enhanced, name, truthHeads } = sample;
    const result = D.detect(image, { vision: enhanced });
    assert.deepEqual(Object.keys(result.points).sort(), [...W.pointNames].sort(), name);
    for (const key of ['headTop', 'chin', 'footL', 'footR']) {
      assert.equal(result.source[key], 'keypoints', name + ' ' + key);
      assert.equal(result.confidence[key], enhanced.bodies[0].points[key][2], name + ' ' + key);
    }
    assert.equal(result.pose, 'standing', name);
    const heads = W.measure(result.points, enhanced.width / enhanced.height).heads;
    assert.ok(heads !== null && Math.abs(heads - truthHeads) <= 0.15, `${name}: ${heads} vs ${truthHeads}`);
  }
});

test('按置信度合并规范点，保留 Vision、原图和显式 AI 的较可靠结果', () => {
  const image = figure();
  const native = { bodies: [{ points: {
    left_shoulder_1_joint: [0.65, 0.3, 0.8], right_shoulder_1_joint: [0.35, 0.3, 0.8],
  } }] };
  const base = D.detect(image, { vision: native });
  const invalid = { headTop: [0.48, 0.1, NaN], chin: [0.5, 0.27], footL: [0.2, 1.2, 0.99], footR: [0.8, 0.92, 0.2] };
  const vision = (points) => ({ bodies: [{ points: { ...native.bodies[0].points, ...points } }] });
  assert.deepEqual(D.detect(image, { vision: vision(invalid) }), base);
  const corrected = vision({ chin: [0.5, 0.27, 0.7], shoulderL: [0.31, 0.30, 0.51], eyeLOut: [0.46, 0.2, 0.3] });
  const updated = D.detect(image, { vision: corrected });
  assert.deepEqual(updated.points.chin, [0.5, 0.27]);
  assert.equal(updated.source.chin, 'keypoints');
  assert.deepEqual(updated.points.shoulderL, base.points.shoulderL);
  assert.deepEqual(updated.points.eyeLOut, base.points.eyeLOut);
  const ai = { points: { ...base.points, chin: [0.5, 0.29] }, pose: 'standing' };
  assert.equal(D.detect(image, { vision: corrected, ai }).source.chin, 'ai');
});

test('只有单侧脚底的增强响应不会触发双腿测量', () => {
  const image = { width: 10, height: 20, data: new Uint8ClampedArray(800).fill(255) };
  const vision = { bodies: [{ points: {
    headTop: [0.50, 0.10, 0.8], chin: [0.50, 0.25, 0.8],
    hipL: [0.40, 0.50, 0.8], hipR: [0.60, 0.50, 0.8], footL: [0.40, 0.90, 0.8],
  } }] };
  const result = D.detect(image, { vision });
  assert.deepEqual(result.points.footL, [0.40, 0.90]);
  assert.equal(result.points.footR, undefined);
  assert.equal(result.pose, 'other');
});

test('2000 像素高的图识别在 300ms 内', () => {
  const big = figure({ w: 1000, h: 2000 });
  const t = performance.now();
  D.detect(big);
  assert.ok(performance.now() - t < 300);
});

test('AI 缺头顶、脸缘时按 AI 的眼睛和下巴推算，不沿用选错的本地脸', () => {
  const ai = { points: { eyeLOut: [0.1, 0.8], eyeLIn: [0.14, 0.8], eyeROut: [0.26, 0.8], eyeRIn: [0.22, 0.8], chin: [0.18, 0.86], faceL: [0.09, 0.82], headTop: null, faceR: null }, pose: 'other', turned: false };
  const r = D.detect(figure(), { ai });
  assert.equal(r.source.headTop, 'estimate');
  assert.ok(r.points.headTop[1] < 0.8 && r.points.headTop[1] > 0.7, String(r.points.headTop));
  assert.ok(Math.abs(r.points.faceR[0] - 0.27) < 0.02, String(r.points.faceR));
  assert.ok(r.confidence.headTop < 0.5);
});
