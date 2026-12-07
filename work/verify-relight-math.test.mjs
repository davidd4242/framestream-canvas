// F2 打光数学单测（design-relight.md §2.3、§2.6、§3.3、§4.4、§6.1）。纯 Node，不需要浏览器。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import './relight-math.js';

const M = globalThis.CanvasRelightMath;
const angleGap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('球坐标 ↔ XYZ 往返误差 < 1e-9，轴向约定与 §2.3 一致', () => {
  const near = (p, q) => Object.keys(q).forEach((k) => assert.ok(Math.abs(p[k] - q[k]) < 1e-12, `${k}: ${p[k]} vs ${q[k]}`));
  near(M.toXYZ(0, 0, 1), { x: 0, y: 0, z: 1 }); // 正前方 = 指向观者
  near(M.toXYZ(90, 0, 1), { x: 1, y: 0, z: 0 }); // +90° = 画面右
  near(M.toXYZ(-90, 0, 2), { x: -2, y: 0, z: 0 });
  near(M.toXYZ(0, 90, 1), { x: 0, y: 1, z: 0 });
  near(M.toXYZ(180, 0, 1), { x: 0, y: 0, z: -1 });
  let worst = 0;
  for (let az = -179.5; az <= 180; az += 7.25) {
    for (let el = -89; el <= 89; el += 4.5) {
      for (const r of [0.8, 1, 2.37, 4]) {
        const p = M.toXYZ(az, el, r), back = M.fromXYZ(p.x, p.y, p.z);
        worst = Math.max(worst, angleGap(back.azimuth, az), Math.abs(back.elevation - el), Math.abs(back.distance - r));
        const again = M.toXYZ(back.azimuth, back.elevation, back.distance);
        worst = Math.max(worst, Math.abs(again.x - p.x), Math.abs(again.y - p.y), Math.abs(again.z - p.z));
      }
    }
  }
  assert.ok(worst < 1e-9, `worst round-trip error ${worst}`);
  assert.deepEqual(M.fromXYZ(0, 0, 0), { azimuth: 0, elevation: 0, distance: 0 });
  assert.equal(M.wrap(-180), 180);
  assert.equal(M.wrap(540), 180);
  assert.equal(M.wrap(-190), 170);
  assert.equal(M.wrap(359), -1);
});

test('方位分区：每个边界左闭右开（§2.3）', () => {
  const cases = [
    [0, 'front'], [-22.5, 'front'], [22.4999, 'front'], [22.5, 'frontRight'], [67.4999, 'frontRight'], [67.5, 'right'],
    [112.4999, 'right'], [112.5, 'backRight'], [157.4999, 'backRight'], [157.5, 'back'], [180, 'back'], [-180, 'back'],
    [-157.5001, 'back'], [-157.5, 'backLeft'], [-112.5001, 'backLeft'], [-112.5, 'left'], [-67.5001, 'left'], [-67.5, 'frontLeft'],
    [-22.5001, 'frontLeft'], [360 + 45, 'frontRight'], [-360 - 90, 'left'],
  ];
  for (const [az, key] of cases) assert.equal(M.azimuthZone(az).key, key, `θ=${az}`);
  const labels = { front: '正前方', frontRight: '画面右前方', right: '画面右侧', backRight: '画面右后方', back: '正后方', backLeft: '画面左后方', left: '画面左侧', frontLeft: '画面左前方' };
  for (const [key, label] of Object.entries(labels)) assert.equal(cases.map(([az]) => M.azimuthZone(az)).find((z) => z.key === key).label, label);
});

test('高度分区：每个边界左闭右开（§2.3）', () => {
  const cases = [
    [90, 'top'], [75, 'top'], [74.9999, 'high'], [45, 'high'], [44.9999, 'above'], [15, 'above'], [14.9999, 'level'],
    [-10, 'level'], [-10.0001, 'low'], [-45, 'low'], [-45.0001, 'below'], [-85, 'below'],
  ];
  for (const [el, key] of cases) assert.equal(M.elevationZone(el).key, key, `φ=${el}`);
  assert.equal(M.elevationZone(80).label, '正上方（顶光）');
  assert.equal(M.elevationZone(-60).label, '下方（底光）');
});

test('角色方位 = 画面方位减去代理人物朝向；角色正面时画面右 = 角色左', () => {
  assert.equal(M.characterZone(45, 0).character, '角色左侧前方');
  assert.equal(M.characterZone(-90, 0).character, '角色右侧');
  assert.equal(M.characterZone(90, 90).character, '角色正前方');
  assert.equal(M.characterZone(0, 90).character, '角色右侧');
  assert.equal(M.characterZone(180, -45).character, '角色右侧后方');
});

test('预设：10 个键，取值与 §4.4 一致；相对朝向的预设随代理人物朝向偏移', () => {
  assert.deepEqual(M.PRESET_KEYS, ['top', 'left', 'right', 'back', 'under', 'rembrandt', 'butterfly', 'noon', 'dusk', 'moonlit']);
  const table = {
    top: ['lamp', 0, 80, 1, 5000, 0.4, 0.15, 0.2, 0], left: ['lamp', -90, 10, 1, 5000, 0.3, 0.1, 0.15, 0],
    right: ['lamp', 90, 10, 1, 5000, 0.3, 0.1, 0.15, 0], back: ['lamp', 180, 20, 1.2, 5500, 0.5, 0.2, 0.25, 0.8],
    under: ['lamp', 0, -60, 0.9, 4500, 0.4, 0.05, 0.1, 0], rembrandt: ['lamp', 45, 40, 1, 3800, 0.35, 0.25, 0.2, 0],
    butterfly: ['lamp', 0, 50, 1, 5200, 0.5, 0.3, 0.25, 0], noon: ['sun', 20, 65, 1.3, null, 0.1, 0.2, 0.35, 0],
    dusk: ['sun', -60, 8, 1, null, 0.2, 0.15, 0.3, 0.3], moonlit: ['moon', 60, 35, 1, null, 0.3, 0.1, 0.15, 0.4],
  };
  for (const [key, [type, az, el, intensity, temperature, softness, fill, ambient, rim]] of Object.entries(table)) {
    const r = M.applyPreset({}, key);
    assert.equal(r.preset, key);
    assert.deepEqual([r.light.type, r.light.azimuth, r.light.elevation, r.light.intensity, r.light.temperature, r.light.softness, r.fill, r.ambient, r.rim],
      [type, az, el, intensity, temperature, softness, fill, ambient, rim], key);
  }
  assert.equal(M.applyPreset({}, 'noon').light.time, 12);
  assert.equal(M.applyPreset({}, 'moonlit').light.moonPhase, 1);
  // 相对朝向：伦勃朗相对 45°、蝴蝶相对 0°
  assert.equal(M.applyPreset({ proxy: { facing: 45 } }, 'rembrandt').light.azimuth, 90);
  assert.equal(M.applyPreset({ proxy: { facing: -45 } }, 'rembrandt').light.azimuth, 0);
  assert.equal(M.applyPreset({ proxy: { facing: 90 } }, 'rembrandt').light.azimuth, 135);
  assert.equal(M.applyPreset({ proxy: { facing: -90 } }, 'butterfly').light.azimuth, -90);
  assert.equal(M.applyPreset({ proxy: { facing: 45 } }, 'left').light.azimuth, -90, '非相对预设不随朝向变');
  // 改朝向：相对预设的光跟着转，其他预设与手动布光不动
  assert.equal(M.setFacing(M.applyPreset({}, 'rembrandt'), -45).light.azimuth, 0);
  assert.equal(M.setFacing(M.applyPreset({}, 'left'), 45).light.azimuth, -90);
  assert.equal(M.setFacing({ light: { azimuth: 30 } }, 90).light.azimuth, 30);
  assert.equal(M.setFacing({}, 50).proxy.facing, 45, '朝向吸附到 5 档');
  assert.equal(M.applyPreset({ light: { distance: 3.1 } }, 'top').light.distance, 3.1, '预设不改距离');
  assert.equal(M.applyPreset({}, 'nope').preset, '');
});

test('默认值与宽松补全（§4.3）', () => {
  const d = M.withDefaults(undefined);
  assert.deepEqual(d, {
    v: 1, preset: '',
    light: { type: 'sun', azimuth: 35, elevation: 35, distance: 2, intensity: 1, temperature: null, softness: 0.1, time: 12.5, moonPhase: 1 },
    ambient: 0.25, fill: 0.2, rim: 0, shading: 'study', proxy: { facing: 0, pitch: 0, build: 'bust' },
    output: { keepAlpha: true, compose: 'transfer', withReference: true, note: '' }, variants: 1,
  });
  const odd = M.withDefaults({ light: { type: 'moon', azimuth: 370, elevation: 120, distance: 'x', intensity: -3, temperature: 99999, time: NaN }, ambient: 7, proxy: { build: 'head', pitch: -50 } });
  assert.deepEqual([odd.light.azimuth, odd.light.elevation, odd.light.distance, odd.light.intensity, odd.light.temperature, odd.light.softness, odd.light.time, odd.ambient, odd.proxy.pitch, odd.proxy.build],
    [10, 85, 2, 0, 12000, 0.3, 12.5, 1, -20, 'head']);
  assert.equal(M.withDefaults({ light: { type: 'lamp' } }).light.softness, 0.4);
  const proto = M.withDefaults({ preset: 'constructor', light: { type: 'toString' } });
  assert.deepEqual([proto.preset, proto.light.type], ['', 'sun'], '原型链上的键不算预设 / 光源类型');
  assert.equal(M.applyPreset({}, 'toString').preset, '');
});

test('色温 → RGB：单调（越高越蓝），关键点 2000K 偏橙、6500K 近白、10000K 偏蓝', () => {
  let prev = null;
  for (let k = 1800; k <= 12000; k += 25) {
    const [r, g, b] = M.kelvinRGB(k), sum = r + g + b;
    assert.ok(Math.max(r, g, b) === 1 && Math.min(r, g, b) >= 0, `${k}K 归一`);
    const cur = { red: r / sum, blue: b / sum, bOverR: b / r };
    if (prev) {
      assert.ok(cur.red <= prev.red + 1e-12, `${k}K 红占比不应上升`);
      assert.ok(cur.blue >= prev.blue - 1e-12, `${k}K 蓝占比不应下降`);
      assert.ok(cur.bOverR >= prev.bOverR - 1e-12, `${k}K 蓝/红不应下降`);
    }
    prev = cur;
  }
  const [r2, g2, b2] = M.kelvinRGB(2000);
  assert.ok(r2 === 1 && g2 < 0.4 && b2 < 0.05, '2000K 偏橙');
  const w = M.kelvinRGB(6500);
  assert.ok(Math.min(...w) > 0.9, `6500K 近白 ${w}`);
  const [r10, , b10] = M.kelvinRGB(10000);
  assert.ok(b10 === 1 && r10 < 0.7, '10000K 偏蓝');
  assert.match(M.kelvinHex(3800), /^#[0-9a-f]{6}$/);
});

test('太阳时间 → 仰角 / 色温，仰角反算时间一致；月相亮度', () => {
  assert.equal(M.sunElevation(12), 65);
  assert.ok(Math.abs(M.sunElevation(6)) < 1e-12 && Math.abs(M.sunElevation(18)) < 1e-12);
  assert.equal(M.sunElevation(5), -10);
  assert.equal(M.sunElevation(19), -10);
  for (let h = 5.5; h <= 18.5; h += 0.05) {
    const back = M.sunTimeFromElevation(M.sunElevation(h), M.sunHalf(h));
    assert.ok(Math.abs(back - h) < 1e-9, `${h} → ${back}`);
  }
  for (let e = -10; e <= 65; e += 0.5) {
    for (const half of ['am', 'pm']) assert.ok(Math.abs(M.sunElevation(M.sunTimeFromElevation(e, half)) - e) < 1e-9, `${e} ${half}`);
  }
  assert.equal(M.sunTimeFromElevation(65, 'am'), 12);
  assert.equal(M.sunTimeFromElevation(-40, 'am'), M.sunTimeFromElevation(-10, 'am'));
  // 自动色温分段与单调
  assert.deepEqual([-5, 0, 5, 10, 20, 30, 65, 80].map(M.sunTemperature), [2000, 2000, 2750, 3500, 4250, 5000, 5800, 5800]);
  for (let e = -10; e < 65; e += 0.5) assert.ok(M.sunTemperature(e + 0.5) >= M.sunTemperature(e));
  assert.equal(M.sunIntensity(-5), 0);
  assert.equal(M.sunIntensity(15), 1);
  assert.ok(M.sunIntensity(5) > 0.4 && M.sunIntensity(5) < 0.6);
  // 黄昏预设的时间由仰角 8° 反算（公式下 18:30 已在地平线下，见汇报）
  assert.ok(Math.abs(M.sunElevation(M.PRESETS.dusk.time) - 8) < 0.05);
  assert.equal(M.moonBrightness(0), 0.05);
  assert.equal(M.moonBrightness(1), 1);
  assert.ok(Math.abs(M.moonBrightness(0.5) - (0.05 + 0.95 * 0.5 ** 1.5)) < 1e-12);
  for (let p = 0; p < 1; p += 0.05) assert.ok(M.moonBrightness(p + 0.05) > M.moonBrightness(p));
});

test('词表边界（§3.3）', () => {
  assert.deepEqual([0.39, 0.4, 0.79, 0.8, 1.19, 1.2, 1.59, 1.6, 2].map(M.intensityWord),
    ['微弱', '柔和', '柔和', '正常', '正常', '强烈', '强烈', '非常强烈、高对比', '非常强烈、高对比']);
  assert.deepEqual([1800, 2599, 2600, 3499, 3500, 4499, 4500, 5499, 5500, 6499, 6500, 7999, 8000, 12000].map(M.colorWord),
    ['橙红烛光', '橙红烛光', '暖橙黄', '暖橙黄', '暖黄', '暖黄', '中性偏暖', '中性偏暖', '中性白', '中性白', '冷白', '冷白', '冷蓝', '冷蓝']);
  assert.deepEqual([0, 0.19, 0.2, 0.59, 0.6, 1].map(M.softnessWord),
    ['硬光，明暗交界与投影边缘清晰锐利', '硬光，明暗交界与投影边缘清晰锐利', '中等，投影边缘略柔', '中等，投影边缘略柔', '柔光，几乎没有清晰投影', '柔光，几乎没有清晰投影']);
  assert.deepEqual([0, 0.01, 0.25, 0.26, 0.6, 0.61, 1].map(M.levelWord), ['无', '较弱', '较弱', '中等', '中等', '较强', '较强']);
});

// ---- 金标准：10 个预设（角色正面）的完整描述 ----
const GOLD = {
  top: `目标光照：
- 主光：人造灯光，从头顶正上方照射（相对角色：角色正前方），方位约 0°、仰角约 80°。
- 光质：中等，投影边缘略柔；强度正常；色温约 5000K（中性偏暖）。
- 补光：较弱；环境光：较弱（中性灰）；轮廓光：无。
- 预期效果：眼窝和鼻下有明显阴影，头顶与肩部最亮。
- 整体氛围：室内人工光。`,
  left: `目标光照：
- 主光：人造灯光，从画面左侧与头部齐平的高度照射（相对角色：角色右侧），方位约 -90°、仰角约 10°。
- 光质：中等，投影边缘略柔；强度正常；色温约 5000K（中性偏暖）。
- 补光：较弱；环境光：较弱（中性灰）；轮廓光：无。
- 预期效果：脸部约一半受光一半在阴影里，明暗交界沿鼻梁。
- 整体氛围：室内人工光。`,
  right: `目标光照：
- 主光：人造灯光，从画面右侧与头部齐平的高度照射（相对角色：角色左侧），方位约 90°、仰角约 10°。
- 光质：中等，投影边缘略柔；强度正常；色温约 5000K（中性偏暖）。
- 补光：较弱；环境光：较弱（中性灰）；轮廓光：无。
- 预期效果：脸部约一半受光一半在阴影里，明暗交界沿鼻梁。
- 整体氛围：室内人工光。`,
  back: `目标光照：
- 主光：人造灯光，从正后方斜上方照射（相对角色：角色正后方），方位约 180°、仰角约 20°。
- 光质：中等，投影边缘略柔；强度强烈；色温约 5500K（中性白）。
- 补光：较弱；环境光：较弱（中性灰）；轮廓光：较强。
- 预期效果：角色大部分处于阴影中，只有头发和肩部边缘被照亮形成亮边。
- 整体氛围：室内人工光。`,
  under: `目标光照：
- 主光：人造灯光，从正前方的下方照射（相对角色：角色正前方），方位约 0°、仰角约 -60°。
- 光质：中等，投影边缘略柔；强度正常；色温约 4500K（中性偏暖）。
- 补光：较弱；环境光：较弱（中性灰）；轮廓光：无。
- 预期效果：下巴、鼻底、眉弓下侧被照亮，额头和头顶偏暗，有戏剧化的不安感。
- 整体氛围：室内人工光。`,
  // 与设计文档 §3.3 的示例逐字相同
  rembrandt: `目标光照：
- 主光：人造灯光，从画面右前方斜上方照射（相对角色：角色左侧前方），方位约 45°、仰角约 40°。
- 光质：中等，投影边缘略柔；强度正常；色温约 3800K（暖黄）。
- 补光：较弱；环境光：较弱（中性灰）；轮廓光：无。
- 预期效果：背光一侧脸颊出现三角形亮区。
- 整体氛围：室内人工光。`,
  butterfly: `目标光照：
- 主光：人造灯光，从正前方高位斜上方照射（相对角色：角色正前方），方位约 0°、仰角约 50°。
- 光质：中等，投影边缘略柔；强度正常；色温约 5200K（中性偏暖）。
- 补光：中等；环境光：较弱（中性灰）；轮廓光：无。
- 预期效果：鼻子正下方出现蝴蝶形小投影。
- 整体氛围：室内人工光。`,
  noon: `目标光照：
- 主光：直射阳光，从正前方高位斜上方照射（相对角色：角色正前方），方位约 20°、仰角约 65°。
- 光质：硬光，明暗交界与投影边缘清晰锐利；强度强烈；色温约 5800K（中性白）。
- 硬光画法：明暗交界线清晰锐利，亮部、半调、暗部分层成边界分明的色块，投影边缘硬而干净；不要画成平滑的明暗渐变或柔和过渡。明暗交界线大致水平、偏向下方，亮部在上方，暗部在下方。
- 补光：较弱；环境光：中等（天空蓝）；轮廓光：无。
- 预期效果：正面受光均匀，阴影较少，主要落在下巴下方与颈部。
- 整体氛围：正午的户外日光。`,
  dusk: `目标光照：
- 主光：低角度阳光，从画面左前方与头部齐平的高度照射（相对角色：角色右侧前方），方位约 -60°、仰角约 8°。
- 光质：中等，投影边缘略柔；强度正常；色温约 3200K（暖橙黄）。
- 补光：较弱；环境光：中等（暮色橙紫）；轮廓光：中等。
- 预期效果：画面左侧受光较亮，画面右侧逐渐转入阴影。
- 整体氛围：黄昏的户外日光。`,
  moonlit: `目标光照：
- 主光：月光，从画面右前方斜上方照射（相对角色：角色左侧前方），方位约 60°、仰角约 35°。
- 光质：中等，投影边缘略柔；强度正常；色温约 8000K（冷蓝）。
- 补光：较弱；环境光：较弱（深蓝）；轮廓光：中等。
- 预期效果：画面右侧受光较亮，画面左侧逐渐转入阴影。
- 整体氛围：夜晚，冷色调，角色仍清晰可辨，整体曝光不低于原图的约 60%。`,
};

test('描述文本：10 个预设（角色正面）与金标准逐字一致', () => {
  for (const key of M.PRESET_KEYS) assert.equal(M.describe(M.applyPreset({}, key)), GOLD[key], key);
});

// 朝向 ±45° 时的主光行与预期效果行（左右语义与「相对角色」逐条锁定）
const FACING_GOLD = {
  45: {
    top: ['人造灯光，从头顶正上方照射（相对角色：角色右侧前方），方位约 0°、仰角约 80°。', '眼窝和鼻下有明显阴影，头顶与肩部最亮。'],
    left: ['人造灯光，从画面左侧与头部齐平的高度照射（相对角色：角色右侧后方），方位约 -90°、仰角约 10°。', '画面左侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
    right: ['人造灯光，从画面右侧与头部齐平的高度照射（相对角色：角色左侧前方），方位约 90°、仰角约 10°。', '画面右侧受光较亮，画面左侧逐渐转入阴影。'],
    back: ['人造灯光，从正后方斜上方照射（相对角色：角色左侧后方），方位约 180°、仰角约 20°。', '角色大部分处于阴影中，只有头发和肩部边缘被照亮形成亮边。'],
    under: ['人造灯光，从正前方的下方照射（相对角色：角色右侧前方），方位约 0°、仰角约 -60°。', '下巴、鼻底、眉弓下侧被照亮，额头和头顶偏暗，有戏剧化的不安感。'],
    rembrandt: ['人造灯光，从画面右侧斜上方照射（相对角色：角色左侧前方），方位约 90°、仰角约 40°。', '背光一侧脸颊出现三角形亮区。'],
    butterfly: ['人造灯光，从画面右前方高位斜上方照射（相对角色：角色正前方），方位约 45°、仰角约 50°。', '鼻子正下方出现蝴蝶形小投影。'],
    noon: ['直射阳光，从正前方高位斜上方照射（相对角色：角色右侧前方），方位约 20°、仰角约 65°。', '正面受光均匀，阴影较少，主要落在下巴下方与颈部。'],
    dusk: ['低角度阳光，从画面左前方与头部齐平的高度照射（相对角色：角色右侧），方位约 -60°、仰角约 8°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。'],
    moonlit: ['月光，从画面右前方斜上方照射（相对角色：角色正前方），方位约 60°、仰角约 35°。', '画面右侧受光较亮，画面左侧逐渐转入阴影。'],
  },
  '-45': {
    top: ['人造灯光，从头顶正上方照射（相对角色：角色左侧前方），方位约 0°、仰角约 80°。', '眼窝和鼻下有明显阴影，头顶与肩部最亮。'],
    left: ['人造灯光，从画面左侧与头部齐平的高度照射（相对角色：角色右侧前方），方位约 -90°、仰角约 10°。', '画面左侧受光较亮，画面右侧逐渐转入阴影。'],
    right: ['人造灯光，从画面右侧与头部齐平的高度照射（相对角色：角色左侧后方），方位约 90°、仰角约 10°。', '画面右侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
    back: ['人造灯光，从正后方斜上方照射（相对角色：角色右侧后方），方位约 180°、仰角约 20°。', '角色大部分处于阴影中，只有头发和肩部边缘被照亮形成亮边。'],
    under: ['人造灯光，从正前方的下方照射（相对角色：角色左侧前方），方位约 0°、仰角约 -60°。', '下巴、鼻底、眉弓下侧被照亮，额头和头顶偏暗，有戏剧化的不安感。'],
    rembrandt: ['人造灯光，从正前方斜上方照射（相对角色：角色左侧前方），方位约 0°、仰角约 40°。', '背光一侧脸颊出现三角形亮区。'],
    butterfly: ['人造灯光，从画面左前方高位斜上方照射（相对角色：角色正前方），方位约 -45°、仰角约 50°。', '鼻子正下方出现蝴蝶形小投影。'],
    noon: ['直射阳光，从正前方高位斜上方照射（相对角色：角色左侧前方），方位约 20°、仰角约 65°。', '正面受光均匀，阴影较少，主要落在下巴下方与颈部。'],
    dusk: ['低角度阳光，从画面左前方与头部齐平的高度照射（相对角色：角色正前方），方位约 -60°、仰角约 8°。', '画面左侧受光较亮，画面右侧逐渐转入阴影。'],
    moonlit: ['月光，从画面右前方斜上方照射（相对角色：角色左侧），方位约 60°、仰角约 35°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。'],
  },
};
const lineOf = (text, head) => text.split('\n').find((line) => line.startsWith(head)).slice(head.length);

test('描述文本：10 个预设 × 朝向 ±45° 的主光行与预期效果行与金标准逐字一致', () => {
  for (const [facing, rows] of Object.entries(FACING_GOLD)) {
    for (const [key, [main, effect]] of Object.entries(rows)) {
      const text = M.describe(M.applyPreset({ proxy: { facing: +facing } }, key));
      assert.equal(lineOf(text, '- 主光：'), main, `${key} @ ${facing}`);
      assert.equal(lineOf(text, '- 预期效果：'), effect, `${key} @ ${facing}`);
    }
  }
});

// 8 个方位 × 3 个高度（灯光、角色正面）
const DIRECTION_GOLD = [
  [0, 60, '从正前方高位斜上方照射（相对角色：角色正前方），方位约 0°、仰角约 60°。', '正面受光均匀，阴影较少，主要落在下巴下方与颈部。'],
  [0, 30, '从正前方斜上方照射（相对角色：角色正前方），方位约 0°、仰角约 30°。', '正面受光均匀，阴影较少，主要落在下巴下方与颈部。'],
  [0, -30, '从正前方略低于头部的位置照射（相对角色：角色正前方），方位约 0°、仰角约 -30°。', '正面受光均匀，阴影较少，主要落在下巴下方与颈部。光从低处来，下巴和鼻底偏亮。'],
  [45, 60, '从画面右前方高位斜上方照射（相对角色：角色左侧前方），方位约 45°、仰角约 60°。', '画面右侧受光较亮，画面左侧逐渐转入阴影。'],
  [45, 30, '从画面右前方斜上方照射（相对角色：角色左侧前方），方位约 45°、仰角约 30°。', '画面右侧受光较亮，画面左侧逐渐转入阴影。'],
  [45, -30, '从画面右前方略低于头部的位置照射（相对角色：角色左侧前方），方位约 45°、仰角约 -30°。', '画面右侧受光较亮，画面左侧逐渐转入阴影。光从低处来，下巴和鼻底偏亮。'],
  [90, 60, '从画面右侧高位斜上方照射（相对角色：角色左侧），方位约 90°、仰角约 60°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。'],
  [90, 30, '从画面右侧斜上方照射（相对角色：角色左侧），方位约 90°、仰角约 30°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。'],
  [90, -30, '从画面右侧略低于头部的位置照射（相对角色：角色左侧），方位约 90°、仰角约 -30°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。光从低处来，下巴和鼻底偏亮。'],
  [135, 60, '从画面右后方高位斜上方照射（相对角色：角色左侧后方），方位约 135°、仰角约 60°。', '画面右侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
  [135, 30, '从画面右后方斜上方照射（相对角色：角色左侧后方），方位约 135°、仰角约 30°。', '画面右侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
  [135, -30, '从画面右后方略低于头部的位置照射（相对角色：角色左侧后方），方位约 135°、仰角约 -30°。', '画面右侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
  [180, 60, '从正后方高位斜上方照射（相对角色：角色正后方），方位约 180°、仰角约 60°。', '角色大部分处于阴影中，只有头发和肩部边缘被照亮形成亮边。'],
  [180, 30, '从正后方斜上方照射（相对角色：角色正后方），方位约 180°、仰角约 30°。', '角色大部分处于阴影中，只有头发和肩部边缘被照亮形成亮边。'],
  [180, -30, '从正后方略低于头部的位置照射（相对角色：角色正后方），方位约 180°、仰角约 -30°。', '角色大部分处于阴影中，只有头发和肩部边缘被照亮形成亮边。'],
  [-135, 60, '从画面左后方高位斜上方照射（相对角色：角色右侧后方），方位约 -135°、仰角约 60°。', '画面左侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
  [-135, 30, '从画面左后方斜上方照射（相对角色：角色右侧后方），方位约 -135°、仰角约 30°。', '画面左侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
  [-135, -30, '从画面左后方略低于头部的位置照射（相对角色：角色右侧后方），方位约 -135°、仰角约 -30°。', '画面左侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。'],
  [-90, 60, '从画面左侧高位斜上方照射（相对角色：角色右侧），方位约 -90°、仰角约 60°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。'],
  [-90, 30, '从画面左侧斜上方照射（相对角色：角色右侧），方位约 -90°、仰角约 30°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。'],
  [-90, -30, '从画面左侧略低于头部的位置照射（相对角色：角色右侧），方位约 -90°、仰角约 -30°。', '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。光从低处来，下巴和鼻底偏亮。'],
  [-45, 60, '从画面左前方高位斜上方照射（相对角色：角色右侧前方），方位约 -45°、仰角约 60°。', '画面左侧受光较亮，画面右侧逐渐转入阴影。'],
  [-45, 30, '从画面左前方斜上方照射（相对角色：角色右侧前方），方位约 -45°、仰角约 30°。', '画面左侧受光较亮，画面右侧逐渐转入阴影。'],
  [-45, -30, '从画面左前方略低于头部的位置照射（相对角色：角色右侧前方），方位约 -45°、仰角约 -30°。', '画面左侧受光较亮，画面右侧逐渐转入阴影。光从低处来，下巴和鼻底偏亮。'],
];

test('描述文本：8 个方位 × 3 个高度的主光行与预期效果行与金标准逐字一致', () => {
  assert.equal(DIRECTION_GOLD.length, 24);
  for (const [azimuth, elevation, main, effect] of DIRECTION_GOLD) {
    const text = M.describe({ light: { type: 'lamp', azimuth, elevation } });
    assert.equal(lineOf(text, '- 主光：人造灯光，'), main, `${azimuth}/${elevation}`);
    assert.equal(lineOf(text, '- 预期效果：'), effect, `${azimuth}/${elevation}`);
  }
});

// 硬光（softness < 0.2）才有「硬光画法」一行，紧跟光质行；交界方位按主光投到画面上的方向分 8 区。
const HARD_GOLD = [
  [90, 10, '明暗交界线大致竖直、大致穿过脸部与身体中部，亮部在画面右侧，暗部在画面左侧。'],
  [-90, 10, '明暗交界线大致竖直、大致穿过脸部与身体中部，亮部在画面左侧，暗部在画面右侧。'],
  [45, 40, '明暗交界线从画面左上斜向右下、偏向画面左下方，亮部在画面右上方，暗部在画面左下方。'],
  [-45, 40, '明暗交界线从画面右上斜向左下、偏向画面右下方，亮部在画面左上方，暗部在画面右下方。'],
  [0, 80, '明暗交界线大致水平、大致穿过脸部与身体中部，亮部在上方，暗部在下方。'],
  [0, -60, '明暗交界线大致水平、偏向上方，亮部在下方，暗部在上方。'],
  [30, 5, '明暗交界线大致竖直、贴近画面左侧的轮廓，亮部在画面右侧，暗部在画面左侧。'],
  [0, 0, '光几乎正对角色，暗部只剩轮廓边缘一圈窄而硬的暗边，与亮部界线分明。'],
  [180, 20, '角色主体在暗部，只有上方一侧的轮廓边缘留一条窄而硬的亮边，亮边与暗部界线分明。'],
  [135, 30, '角色主体在暗部，只有画面右上方一侧的轮廓边缘留一条窄而硬的亮边，亮边与暗部界线分明。'],
];
const HARD_HEAD = '明暗交界线清晰锐利，亮部、半调、暗部分层成边界分明的色块，投影边缘硬而干净；不要画成平滑的明暗渐变或柔和过渡。';

test('描述文本：硬光多一行「硬光画法」，写出交界方位；中等 / 柔光不变', () => {
  for (const [azimuth, elevation, where] of HARD_GOLD) {
    for (const softness of [0, 0.19]) {
      const lines = M.describe({ light: { type: 'lamp', azimuth, elevation, softness } }).split('\n');
      const at = lines.findIndex((line) => line.startsWith('- 硬光画法：'));
      assert.ok(lines[at - 1].startsWith('- 光质：硬光，明暗交界与投影边缘清晰锐利；'), `${azimuth}/${elevation}`);
      assert.equal(lines[at], '- 硬光画法：' + HARD_HEAD + where, `${azimuth}/${elevation}`);
      assert.equal(lines.filter((line) => line.startsWith('- 硬光画法：')).length, 1);
    }
    for (const softness of [0.2, 0.5, 0.9]) {
      const text = M.describe({ light: { type: 'lamp', azimuth, elevation, softness } });
      assert.doesNotMatch(text, /硬光/u, `softness ${softness} 不出现硬光措辞`);
    }
  }
  // 删去「硬光画法」行、把光质词换回中等后，与 softness 0.3 的描述逐字一致（只改硬光相关措辞）
  for (const key of M.PRESET_KEYS) {
    const hard = M.describe(M.applyPreset({}, key)).replace(/\n- 硬光画法：[^\n]*/u, '').replace('硬光，明暗交界与投影边缘清晰锐利', '中等，投影边缘略柔');
    const r = M.applyPreset({}, key);
    r.light.softness = 0.3;
    assert.equal(hard, M.describe(r), key);
  }
});

test('描述文本：光源词、氛围、补充说明与摘要', () => {
  const sun = (elevation, time) => M.describe({ light: { type: 'sun', azimuth: 30, elevation, time } });
  assert.match(sun(31, 10), /主光：直射阳光，/);
  assert.match(sun(30, 10), /主光：低角度阳光，/);
  // 氛围按「由仰角反算的时间」取时段，上 / 下午沿用 time 所在半天
  assert.match(sun(40, 9), /整体氛围：上午的户外日光。$/);
  assert.match(sun(40, 15), /整体氛围：午后的户外日光。$/);
  assert.match(sun(3, 7), /整体氛围：清晨的户外日光。$/);
  assert.match(sun(64, 13), /整体氛围：正午的户外日光。$/);
  assert.match(sun(3, 17), /环境光：较弱（暮色橙紫）/);
  assert.match(sun(20, 16), /整体氛围：黄昏的户外日光。$/);
  assert.match(M.describe({ ambient: 0 }), /；环境光：无；/);
  assert.equal(M.describe({ output: { note: '  保留雨衣的反光条  ' } }).split('\n').at(-1), '补充说明：保留雨衣的反光条');
  assert.ok(!M.describe({ output: { note: '   ' } }).includes('补充说明'));
  assert.match(M.describe({ light: { type: 'lamp', temperature: 2400 } }), /色温约 2400K（橙红烛光）/);
  assert.match(M.describe({ light: { type: 'lamp', azimuth: -0.3 } }), /方位约 0°/);
  assert.equal(M.summary(M.applyPreset({}, 'rembrandt')), '画面右前方斜上方 · 方位 45° · 仰角 40°');
  assert.equal(M.caption(M.applyPreset({}, 'rembrandt')), '伦勃朗光 · 灯光 3800K');
  assert.equal(M.caption({}), '自定义 · 太阳 5100K');
});

test('渲染用光照模型：方向、点光 / 平行光、月光更暗更冷、背景色', () => {
  const lamp = M.lightingModel(M.applyPreset({}, 'left'));
  assert.ok(lamp.point && lamp.dir[0] < -0.98 && Math.abs(lamp.pos[0] + 2 * Math.cos(10 * Math.PI / 180)) < 1e-9);
  const sun = M.lightingModel(M.applyPreset({}, 'noon')), moon = M.lightingModel(M.applyPreset({}, 'moonlit'));
  assert.ok(!sun.point && !moon.point);
  assert.ok(M.luminance(moon.color) < M.luminance(sun.color));
  assert.ok(moon.color[2] > moon.color[0], '月光偏蓝');
  assert.deepEqual(moon.background, ['#0d1220', '#05070c']);
  assert.equal(lamp.background[0], '#1b1b1b');
  assert.ok(M.luminance(M.lightingModel({ light: { type: 'sun', elevation: -8 } }).color) < 1e-6, '太阳落山后主光为 0');
  assert.ok(M.lightingModel({ light: { softness: 0 } }).shadowK > M.lightingModel({ light: { softness: 1 } }).shadowK, '硬光阴影更锐');
});

test('体型：头像 / 半身 / 全身；全身描述只多一行「全身立绘」，其余逐字不变', () => {
  for (const build of ['head', 'bust', 'full']) assert.equal(M.withDefaults({ proxy: { build } }).proxy.build, build);
  for (const bad of ['Full', 'body', '', 3, null, undefined, {}]) assert.equal(M.withDefaults({ proxy: { build: bad } }).proxy.build, 'bust', String(bad));
  const expected = {
    top: '头顶、肩和手臂上侧最亮，越往下越暗。', under: '脚面、小腿前侧和下巴底部被照亮，越往上越暗。', back: '从头到脚沿外轮廓形成亮边，身体正面在阴影里。',
    left: '画面左侧的手臂、躯干与腿外侧受光，另一侧转入阴影。', right: '画面右侧的手臂、躯干与腿外侧受光，另一侧转入阴影。',
    butterfly: '从头到脚正面受光，阴影落在手臂内侧与两腿之间。', rembrandt: '画面右侧的身体与四肢较亮，明暗交界沿身体一直延伸到脚。',
  };
  for (const key of M.PRESET_KEYS) {
    for (const facing of [0, 45, -90]) {
      const bust = M.describe(M.applyPreset({ proxy: { facing } }, key)), head = M.describe(M.applyPreset({ proxy: { facing, build: 'head' } }, key));
      const full = M.describe(M.applyPreset({ proxy: { facing, build: 'full' } }, key));
      assert.equal(head, bust, '头像与半身描述相同');
      assert.doesNotMatch(bust, /全身/);
      const lines = full.split('\n'), extra = lines.findIndex((line) => line.startsWith('- 全身立绘：'));
      assert.equal(lines.filter((line) => line.startsWith('- 全身立绘：')).length, 1, `${key} ${facing}`);
      assert.ok(lines[extra - 1].startsWith('- 预期效果：') && lines[extra + 1].startsWith('- 整体氛围：'), '紧跟在「预期效果」之后');
      assert.deepEqual(lines.toSpliced(extra, 1), bust.split('\n'), '删去全身行后与半身逐字一致');
      if (facing === 0 && expected[key]) assert.equal(lines[extra], '- 全身立绘：' + expected[key], key);
    }
  }
  // 侧光随朝向变成背光：角色朝右 90° 时画面左侧光落在角色背后
  assert.equal(M.bodyText(M.applyPreset({ proxy: { build: 'full', facing: 90 } }, 'left')), '从头到脚沿外轮廓形成亮边，身体正面在阴影里。');
  assert.equal(M.summary(M.applyPreset({ proxy: { build: 'full' } }, 'top')), M.summary(M.applyPreset({}, 'top')), '摘要与体型无关');
});
