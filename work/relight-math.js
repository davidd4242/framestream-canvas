// 重新打光 · 打光数学（纯函数，无 DOM），design-relight.md §2.3/§2.6/§3.3/§4.3–4.4。
// X 画面右、Y 上、Z 朝观者；θ 0°=正前、+90°=画面右；φ +90°=头顶；区间左闭右开。
(() => {
'use strict';
const RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d, a, b) => (v !== null && v !== '' && Number.isFinite(+v) ? clamp(+v, a, b) : d);
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (deg) => { const a = (((deg + 180) % 360) + 360) % 360 - 180; return a === -180 ? 180 : a; };
const obj = (v) => (v && typeof v === 'object' ? v : {});

const toXYZ = (az, el, r = 1) => ({ x: r * Math.cos(el * RAD) * Math.sin(az * RAD), y: r * Math.sin(el * RAD), z: r * Math.cos(el * RAD) * Math.cos(az * RAD) });
function fromXYZ(x, y, z) {
  const distance = Math.hypot(x, y, z);
  return distance ? { azimuth: Math.atan2(x, z) / RAD, elevation: Math.atan2(y, Math.hypot(x, z)) / RAD, distance } : { azimuth: 0, elevation: 0, distance: 0 };
}

// 每 45° 一区（正前方 = -22.5～22.5）；角色正面时画面右 = 角色左
const AZ = [['back', '正后方', '角色正后方'], ['backLeft', '画面左后方', '角色右侧后方'], ['left', '画面左侧', '角色右侧'], ['frontLeft', '画面左前方', '角色右侧前方'],
  ['front', '正前方', '角色正前方'], ['frontRight', '画面右前方', '角色左侧前方'], ['right', '画面右侧', '角色左侧'], ['backRight', '画面右后方', '角色左侧后方']];
const EL = [[-Infinity, 'below', '下方（底光）'], [-45, 'low', '略低于头部'], [-10, 'level', '与头部齐平'], [15, 'above', '斜上方'], [45, 'high', '高位斜上方'], [75, 'top', '正上方（顶光）']];
const row = (v, rows) => rows.reduce((hit, r) => (v >= r[0] ? r : hit), rows[0]);
const azimuthZone = (az) => { const [key, label, character] = AZ[Math.floor((wrap(az) + 202.5) / 45) % 8]; return { key, label, character }; };
const elevationZone = (el) => { const r = row(el, EL); return { key: r[1], label: r[2] }; };
const characterZone = (az, facing = 0) => azimuthZone(az - facing);
function place(az, el) {
  const a = azimuthZone(az).label, e = elevationZone(el).key;
  return e === 'top' ? '头顶正上方' : e === 'below' ? a + '的下方' : a + { high: '高位斜上方', above: '斜上方', level: '与头部齐平的高度', low: '略低于头部的位置' }[e];
}

// 色温 → 线性 RGB：Kim 2002 普朗克轨迹样条 → XYZ → sRGB，最大通道归一
function kelvinRGB(kelvin) {
  const T = clamp(+kelvin || 6500, 1667, 25000), t = 1e3 / T, p = (c, v) => c.reduce((s, k) => s * v + k, 0);
  const x = T <= 4000 ? p([-0.2661239, -0.2343589, 0.8776956, 0.17991], t) : p([-3.0258469, 2.1070379, 0.2226347, 0.24039], t);
  const y = p(T <= 2222 ? [-1.1063814, -1.3481102, 2.18555832, -0.20219683] : T <= 4000 ? [-0.9549476, -1.37418593, 2.09137015, -0.16748867] : [3.081758, -5.8733867, 3.75112997, -0.37001483], x);
  const X = x / y, Z = (1 - x - y) / y;
  const rgb = [3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.204 + 1.057 * Z].map((v) => Math.max(0, v));
  const m = Math.max(...rgb);
  return rgb.map((v) => v / m);
}
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(255 * clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055, 0, 1)).toString(16).padStart(2, '0')).join('');
const kelvinHex = (k) => toHex(kelvinRGB(k));
const hexLinear = (hex) => [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// half = 'am' / 'pm'
const sunElevation = (h) => clamp(65 * Math.sin(Math.PI * (h - 6) / 12), -10, 65);
const sunTimeFromElevation = (el, half = 'pm') => { const s = Math.asin(clamp(el, -10, 65) / 65) * 12 / Math.PI; return clamp(half === 'am' ? 6 + s : 18 - s, 5, 19); };
const sunHalf = (h) => (h < 12 ? 'am' : 'pm');
const sunTemperature = (el) => (el <= 0 ? 2000 : el <= 10 ? 2000 + 150 * el : el <= 30 ? 3500 + 75 * (el - 10) : 5000 + 800 * (Math.min(el, 65) - 30) / 35);
const sunIntensity = (el) => smoothstep(-5, 15, el);
const moonBrightness = (phase) => 0.05 + 0.95 * clamp(+phase || 0, 0, 1) ** 1.5;

// 默认值（§4.3）与宽松补全；严格规范化在 graph.js
const SOFT = { sun: 0.1, moon: 0.3, lamp: 0.4 }, FACINGS = [-90, -45, 0, 45, 90];
function withDefaults(value) {
  const v = obj(value), l = obj(v.light), p = obj(v.proxy), o = obj(v.output), type = Object.hasOwn(SOFT, l.type) ? l.type : 'sun';
  return {
    v: 1, preset: Object.hasOwn(PRESETS, v.preset) ? v.preset : '',
    light: {
      type, azimuth: wrap(num(l.azimuth, 35, -1e6, 1e6)), elevation: num(l.elevation, 35, -85, 85), distance: num(l.distance, 2, 0.8, 4),
      intensity: num(l.intensity, 1, 0, 2), temperature: num(l.temperature, null, 1800, 12000), softness: num(l.softness, SOFT[type], 0, 1),
      time: num(l.time, 12.5, 5, 19), moonPhase: num(l.moonPhase, 1, 0, 1),
    },
    ambient: num(v.ambient, 0.25, 0, 1), fill: num(v.fill, 0.2, 0, 1), rim: num(v.rim, 0, 0, 1), shading: v.shading === 'soft' ? 'soft' : 'study',
    proxy: { facing: FACINGS.reduce((a, b) => (Math.abs(b - num(p.facing, 0, -90, 90)) < Math.abs(a - num(p.facing, 0, -90, 90)) ? b : a)), pitch: num(p.pitch, 0, -20, 20), build: ['head', 'full'].includes(p.build) ? p.build : 'bust' },
    output: { keepAlpha: o.keepAlpha !== false, compose: o.compose === 'raw' ? 'raw' : 'transfer', withReference: o.withReference !== false, note: typeof o.note === 'string' ? o.note.slice(0, 500) : '' },
    variants: Math.round(num(v.variants, 1, 1, 4)),
  };
}

// 预设（§4.4）；relative = 相对角色朝向；黄昏时间由仰角 8° 反算
const P = (name, type, azimuth, elevation, intensity, temperature, softness, fill, ambient, rim, extra) =>
  ({ name, type, azimuth, elevation, intensity, temperature, softness, fill, ambient, rim, ...extra });
const PRESETS = {
  top: P('顶光', 'lamp', 0, 80, 1, 5000, 0.4, 0.15, 0.2, 0), left: P('左侧光', 'lamp', -90, 10, 1, 5000, 0.3, 0.1, 0.15, 0),
  right: P('右侧光', 'lamp', 90, 10, 1, 5000, 0.3, 0.1, 0.15, 0), back: P('逆光', 'lamp', 180, 20, 1.2, 5500, 0.5, 0.2, 0.25, 0.8),
  under: P('底光', 'lamp', 0, -60, 0.9, 4500, 0.4, 0.05, 0.1, 0),
  rembrandt: P('伦勃朗光', 'lamp', 45, 40, 1, 3800, 0.35, 0.25, 0.2, 0, { relative: true }),
  butterfly: P('蝴蝶光', 'lamp', 0, 50, 1, 5200, 0.5, 0.3, 0.25, 0, { relative: true }),
  noon: P('正午阳光', 'sun', 20, 65, 1.3, null, 0.1, 0.2, 0.35, 0, { time: 12 }),
  dusk: P('黄昏', 'sun', -60, 8, 1, null, 0.2, 0.15, 0.3, 0.3, { time: Math.round(sunTimeFromElevation(8) * 100) / 100 }),
  moonlit: P('月夜', 'moon', 60, 35, 1, null, 0.3, 0.1, 0.15, 0.4, { moonPhase: 1 }),
};
const PRESET_KEYS = Object.keys(PRESETS);
function applyPreset(relight, key) {
  const r = withDefaults(relight), p = Object.hasOwn(PRESETS, key) && PRESETS[key];
  if (!p) return r;
  r.preset = key;
  Object.assign(r.light, { type: p.type, azimuth: wrap(p.azimuth + (p.relative ? r.proxy.facing : 0)), elevation: p.elevation, intensity: p.intensity, temperature: p.temperature, softness: p.softness });
  if (p.time) r.light.time = p.time;
  if (p.moonPhase) r.light.moonPhase = p.moonPhase;
  return Object.assign(r, { fill: p.fill, ambient: p.ambient, rim: p.rim });
}
function setFacing(relight, facing) {
  const r = withDefaults(relight), next = withDefaults({ proxy: { facing } }).proxy.facing;
  if (PRESETS[r.preset]?.relative) r.light.azimuth = wrap(r.light.azimuth + next - r.proxy.facing);
  r.proxy.facing = next;
  return r;
}
const effectiveTemperature = (l) => l.temperature ?? (l.type === 'sun' ? sunTemperature(l.elevation) : l.type === 'moon' ? 8000 : 4500);

const pick = (v, rows) => row(v, rows)[1];
const intensityWord = (i) => pick(Math.round(i * 100), [[-Infinity, '微弱'], [40, '柔和'], [80, '正常'], [120, '强烈'], [160, '非常强烈、高对比']]);
const colorWord = (k) => pick(k, [[-Infinity, '橙红烛光'], [2600, '暖橙黄'], [3500, '暖黄'], [4500, '中性偏暖'], [5500, '中性白'], [6500, '冷白'], [8000, '冷蓝']]);
const HARD = 0.2;
const softnessWord = (s) => pick(s, [[-Infinity, '硬光，明暗交界与投影边缘清晰锐利'], [HARD, '中等，投影边缘略柔'], [0.6, '柔光，几乎没有清晰投影']]);
const levelWord = (v) => (v <= 0 ? '无' : v <= 0.25 ? '较弱' : v <= 0.6 ? '中等' : '较强');
const sourceWord = (l) => ({ moon: '月光', lamp: '人造灯光' })[l.type] || (l.elevation > 30 ? '直射阳光' : '低角度阳光');
const ambientWord = (l) => ({ moon: '深蓝', lamp: '中性灰' })[l.type] || (l.elevation >= 15 ? '天空蓝' : '暮色橙紫');
const period = (h) => pick(h, [[-Infinity, '清晨'], [8, '上午'], [11, '正午'], [13, '午后'], [16.5, '黄昏']]);

function effectText(r) {
  const { azimuth, elevation } = r.light, el = elevationZone(elevation).key, az = azimuthZone(azimuth).key, rel = characterZone(azimuth, r.proxy.facing).key;
  if (r.preset === 'rembrandt') return '背光一侧脸颊出现三角形亮区。';
  if (r.preset === 'butterfly') return '鼻子正下方出现蝴蝶形小投影。';
  if (el === 'top') return '眼窝和鼻下有明显阴影，头顶与肩部最亮。';
  if (el === 'below') return '下巴、鼻底、眉弓下侧被照亮，额头和头顶偏暗，有戏剧化的不安感。';
  if (az === 'back') return '角色大部分处于阴影中，只有头发和肩部边缘被照亮形成亮边。';
  const [side, other] = azimuth > 0 ? ['右', '左'] : ['左', '右'];
  if (/back/.test(rel + az)) return `画面${side}侧的头发、脸颊与肩部边缘被照亮形成亮边，面向观者的一面大部分在阴影里。`;
  const text = rel === 'left' || rel === 'right' ? '脸部约一半受光一半在阴影里，明暗交界沿鼻梁。'
    : az === 'front' ? '正面受光均匀，阴影较少，主要落在下巴下方与颈部。' : `画面${side}侧受光较亮，画面${other}侧逐渐转入阴影。`;
  return el === 'low' ? text + '光从低处来，下巴和鼻底偏亮。' : text;
}
// 全身立绘才有这一行
function bodyText(r) {
  const { azimuth: a, elevation } = r.light, el = elevationZone(elevation).key, az = azimuthZone(a).key, rel = characterZone(a, r.proxy.facing).key, side = `画面${a > 0 ? '右' : '左'}侧`;
  return el === 'top' ? '头顶、肩和手臂上侧最亮，越往下越暗。' : el === 'below' ? '脚面、小腿前侧和下巴底部被照亮，越往上越暗。'
    : /back/.test(rel + az) ? '从头到脚沿外轮廓形成亮边，身体正面在阴影里。' : az === 'front' ? '从头到脚正面受光，阴影落在手臂内侧与两腿之间。'
    : /^(left|right)$/.test(rel) ? side + '的手臂、躯干与腿外侧受光，另一侧转入阴影。' : side + '的身体与四肢较亮，明暗交界沿身体一直延伸到脚。';
}
// 硬光（softness < 0.2）多一行画法要求，并写出明暗交界的大致方位：主光方向投到画面上（X 右、Y 上），
// 交界线与之垂直；按 45° 分 8 区，用与主光行相同的「画面左 / 右 / 上 / 下」措辞。光越正对观者，交界越靠背光一侧轮廓。
const SIDE8 = ['画面右侧', '画面右上方', '上方', '画面左上方', '画面左侧', '画面左下方', '下方', '画面右下方'];
const LINE4 = ['大致竖直', '从画面左上斜向右下', '大致水平', '从画面右上斜向左下'];
function terminatorText(l) {
  const d = toXYZ(l.azimuth, l.elevation), flat = Math.hypot(d.x, d.y);
  const sector = ((Math.round(Math.atan2(d.y, d.x) / (45 * RAD)) % 8) + 8) % 8, lit = SIDE8[sector], dark = SIDE8[(sector + 4) % 8];
  if (flat < 0.3) return d.z > 0 ? '光几乎正对角色，暗部只剩轮廓边缘一圈窄而硬的暗边，与亮部界线分明。' : '光几乎在角色正后方，角色主体都在暗部，只有轮廓边缘一圈窄而硬的亮边。';
  if (d.z < -0.35) return `角色主体在暗部，只有${lit}一侧的轮廓边缘留一条窄而硬的亮边，亮边与暗部界线分明。`;
  const where = d.z > 0.6 ? `贴近${dark}的轮廓` : d.z > 0.2 ? `偏向${dark}` : '大致穿过脸部与身体中部';
  return `明暗交界线${LINE4[sector % 4]}、${where}，亮部在${lit}，暗部在${dark}。`;
}
const hardText = (l) => `明暗交界线清晰锐利，亮部、半调、暗部分层成边界分明的色块，投影边缘硬而干净；不要画成平滑的明暗渐变或柔和过渡。${terminatorText(l)}`;
const moodText = (l) => ({ moon: '夜晚，冷色调，角色仍清晰可辨，整体曝光不低于原图的约 60%。', lamp: '室内人工光。' })[l.type]
  || `${period(sunTimeFromElevation(l.elevation, sunHalf(l.time)))}的户外日光。`;
const deg = (v) => String(Math.round(v) || 0);
const kText = (l) => Math.round(effectiveTemperature(l) / 100) * 100;

function describe(relight) {
  const r = withDefaults(relight), l = r.light, k = effectiveTemperature(l), note = r.output.note.trim();
  return ['目标光照：',
    `- 主光：${sourceWord(l)}，从${place(l.azimuth, l.elevation)}照射（相对角色：${characterZone(l.azimuth, r.proxy.facing).character}），方位约 ${deg(l.azimuth)}°、仰角约 ${deg(l.elevation)}°。`,
    `- 光质：${softnessWord(l.softness)}；强度${intensityWord(l.intensity)}；色温约 ${kText(l)}K（${colorWord(k)}）。`,
    ...(l.softness < HARD ? [`- 硬光画法：${hardText(l)}`] : []),
    `- 补光：${levelWord(r.fill)}；环境光：${levelWord(r.ambient)}${r.ambient > 0 ? `（${ambientWord(l)}）` : ''}；轮廓光：${levelWord(r.rim)}。`,
    `- 预期效果：${effectText(r)}`, ...(r.proxy.build === 'full' ? [`- 全身立绘：${bodyText(r)}`] : []), `- 整体氛围：${moodText(l)}`, ...(note ? [`补充说明：${note}`] : [])].join('\n');
}
// 摘要行 / 卡片脚注
const summary = (relight) => { const l = withDefaults(relight).light; return `${place(l.azimuth, l.elevation)} · 方位 ${deg(l.azimuth)}° · 仰角 ${deg(l.elevation)}°`; };
const caption = (relight) => { const r = withDefaults(relight); return `${PRESETS[r.preset]?.name || '自定义'} · ${{ sun: '太阳', moon: '月光', lamp: '灯光' }[r.light.type]} ${kText(r.light)}K`; };

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const scale = (a, s) => a.map((v) => v * s);
function lightingModel(relight) {
  const r = withDefaults(relight), l = r.light, hue = kelvinRGB(effectiveTemperature(l)), moon = l.type === 'moon', ex = moon ? 2.4 : 1;
  const base = l.type === 'sun' ? sunIntensity(l.elevation) : moon ? 0.3 * moonBrightness(l.moonPhase) : 1;
  const d = toXYZ(l.azimuth, l.elevation), f = toXYZ(l.azimuth + 180, 10), night = hexLinear('#1a2a4a');
  let sky = l.type === 'sun' ? mix(kelvinRGB(10000), [1, 0.55, 0.62], 1 - smoothstep(0, 15, l.elevation)) : moon ? mix(scale(night, 1 / luminance(night)), [1, 1, 1], 0.5) : [1, 1, 1];
  sky = scale(sky, 1 / luminance(sky));
  return {
    type: l.type, point: l.type === 'lamp', dir: [d.x, d.y, d.z], pos: [d.x, d.y, d.z].map((v) => v * l.distance),
    color: scale(hue, base * l.intensity * ex / Math.sqrt(luminance(hue))), ballHex: toHex(hue), shadowK: 32 - 26 * l.softness, tier: 0.02 + 0.23 * l.softness,
    sky: scale(sky, r.ambient * ex), ground: scale(l.type === 'sun' ? [0.55, 0.5, 0.45] : moon ? [0.25, 0.27, 0.32] : [0.5, 0.5, 0.5], r.ambient * ex),
    fill: scale(sky, r.fill * ex * 0.8), fillDir: [f.x, f.y, f.z], rim: scale(hue, 3 * r.rim * l.intensity * Math.max(base, 0.35) * ex),
    background: l.type === 'sun' ? ['#2a2520', '#14110e'] : moon ? ['#0d1220', '#05070c'] : ['#1b1b1b', '#0c0c0c'],
  };
}

const api = Object.freeze({
  wrap, clamp, smoothstep, toXYZ, fromXYZ, azimuthZone, elevationZone, characterZone, place, kelvinRGB, kelvinHex, hexLinear, toHex, luminance,
  sunElevation, sunTimeFromElevation, sunHalf, sunTemperature, sunIntensity, moonBrightness, SOFTNESS_DEFAULTS: SOFT, FACINGS, PRESETS, PRESET_KEYS,
  withDefaults, applyPreset, setFacing, effectiveTemperature, intensityWord, colorWord, softnessWord, levelWord, bodyText, terminatorText, describe, summary, caption, lightingModel,
});
if (typeof module === 'object' && module?.exports) module.exports = api;
globalThis.CanvasRelightMath = api;
})();
