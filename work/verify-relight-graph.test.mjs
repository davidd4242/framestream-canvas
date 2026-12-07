// F1 验收：打光（relight）节点的图模型接入。设计文档：work/design-relight.md §4、§5.1。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import './graph.js';

const G = globalThis.CanvasGraph;
const png = 'data:image/png;base64,iVBORw0KGgo=';
const jpeg = 'data:image/jpeg;base64,/9j/4AAQ';

// 在旧版 graph.js（尚无 relight）上由同一份草稿生成的快照，用来证明旧草稿完全不受影响。
const legacyDraft = {
  "title": "旧草稿",
  "view": {
    "x": 1,
    "y": 2,
    "scale": 0.75
  },
  "nodes": [
    {
      "id": "ref",
      "type": "reference",
      "name": "立绘",
      "x": 0,
      "y": 0,
      "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
      "width": 64,
      "height": 96
    },
    {
      "id": "gen",
      "type": "generate",
      "name": "生图",
      "x": 420,
      "y": 0,
      "fields": {
        "subject": "@立绘 站立"
      },
      "variants": 2
    },
    {
      "id": "out",
      "type": "result",
      "name": "结果",
      "x": 840,
      "y": 0,
      "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
      "width": 64,
      "height": 96,
      "transparency": "native"
    },
    {
      "id": "txt",
      "type": "text",
      "name": "文本",
      "x": 0,
      "y": 300,
      "text": "设定",
      "color": "#112233"
    },
    {
      "id": "vis",
      "type": "vision",
      "name": "图像识别",
      "x": 420,
      "y": 300,
      "text": "识别"
    },
    {
      "id": "agt",
      "type": "agent",
      "name": "Agent",
      "x": 840,
      "y": 300,
      "text": "",
      "instruction": "帮我"
    },
    {
      "id": "lay",
      "type": "layers",
      "name": "图层组",
      "x": 420,
      "y": 600,
      "sourceId": "out",
      "width": 64,
      "height": 96,
      "layers": [
        {
          "id": "a",
          "name": "后发"
        },
        {
          "id": "b",
          "name": "身体",
          "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
          "status": "ready"
        }
      ]
    }
  ],
  "edges": [
    {
      "id": "e1",
      "source": "ref",
      "target": "gen",
      "role": "角色参考"
    },
    {
      "id": "e2",
      "source": "gen",
      "target": "out",
      "role": "生成结果"
    },
    {
      "id": "e3",
      "source": "ref",
      "target": "vis"
    },
    {
      "id": "e4",
      "source": "vis",
      "target": "txt"
    },
    {
      "id": "e5",
      "source": "out",
      "target": "lay"
    }
  ]
};
const legacySnapshot = {
  "title": "旧草稿",
  "nodes": [
    {
      "id": "ref",
      "type": "reference",
      "name": "立绘",
      "x": 0,
      "y": 0,
      "pin": "#67dfd0",
      "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
      "width": 64,
      "height": 96,
      "media": null,
      "fields": {
        "subject": "",
        "style": "",
        "expression": "",
        "composition": "",
        "action": ""
      },
      "ratio": "16:9",
      "resolution": "1K",
      "customWidth": 1024,
      "customHeight": 1024,
      "status": "ready",
      "error": "",
      "job": null,
      "example": false,
      "mark": null,
      "color": null
    },
    {
      "id": "gen",
      "type": "generate",
      "name": "生图",
      "x": 420,
      "y": 0,
      "pin": "#5faef2",
      "dataUrl": "",
      "width": 0,
      "height": 0,
      "media": null,
      "fields": {
        "subject": "@立绘 站立",
        "style": "",
        "expression": "",
        "composition": "",
        "action": ""
      },
      "ratio": "16:9",
      "resolution": "1K",
      "customWidth": 1024,
      "customHeight": 1024,
      "status": "waiting",
      "error": "",
      "job": null,
      "example": false,
      "mark": null,
      "color": null,
      "variants": 2,
      "outputFormat": "",
      "processing": {
        "colorCorrection": true,
        "saturation": 0,
        "brightness": 0,
        "contrast": 0,
        "denoise": true
      }
    },
    {
      "id": "out",
      "type": "result",
      "name": "结果",
      "x": 840,
      "y": 0,
      "pin": "#efa270",
      "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
      "width": 64,
      "height": 96,
      "media": null,
      "fields": {
        "subject": "",
        "style": "",
        "expression": "",
        "composition": "",
        "action": ""
      },
      "ratio": "16:9",
      "resolution": "1K",
      "customWidth": 1024,
      "customHeight": 1024,
      "status": "ready",
      "error": "",
      "job": null,
      "example": false,
      "mark": null,
      "color": null,
      "svgSource": "",
      "repaint": null,
      "transparency": "native"
    },
    {
      "id": "txt",
      "type": "text",
      "name": "文本",
      "x": 0,
      "y": 300,
      "pin": "#c7a5e8",
      "dataUrl": "",
      "width": 0,
      "height": 0,
      "media": null,
      "fields": {
        "subject": "",
        "style": "",
        "expression": "",
        "composition": "",
        "action": ""
      },
      "ratio": "16:9",
      "resolution": "1K",
      "customWidth": 1024,
      "customHeight": 1024,
      "status": "waiting",
      "error": "",
      "job": null,
      "example": false,
      "mark": null,
      "color": "#112233",
      "text": "设定",
      "document": null
    },
    {
      "id": "vis",
      "type": "vision",
      "name": "图像识别",
      "x": 420,
      "y": 300,
      "pin": "#c7a5e8",
      "dataUrl": "",
      "width": 0,
      "height": 0,
      "media": null,
      "fields": {
        "subject": "",
        "style": "",
        "expression": "",
        "composition": "",
        "action": ""
      },
      "ratio": "16:9",
      "resolution": "1K",
      "customWidth": 1024,
      "customHeight": 1024,
      "status": "waiting",
      "error": "",
      "job": null,
      "example": false,
      "mark": null,
      "color": null,
      "text": "识别"
    },
    {
      "id": "agt",
      "type": "agent",
      "name": "Agent",
      "x": 840,
      "y": 300,
      "pin": "#9fa9f0",
      "dataUrl": "",
      "width": 0,
      "height": 0,
      "media": null,
      "fields": {
        "subject": "",
        "style": "",
        "expression": "",
        "composition": "",
        "action": ""
      },
      "ratio": "16:9",
      "resolution": "1K",
      "customWidth": 1024,
      "customHeight": 1024,
      "status": "waiting",
      "error": "",
      "job": null,
      "example": false,
      "mark": null,
      "color": null,
      "text": "",
      "instruction": "帮我",
      "agentModel": "",
      "agentEffort": ""
    },
    {
      "id": "lay",
      "type": "layers",
      "name": "图层组",
      "x": 420,
      "y": 600,
      "pin": "#e6bd72",
      "dataUrl": "",
      "width": 64,
      "height": 96,
      "media": null,
      "fields": {
        "subject": "",
        "style": "",
        "expression": "",
        "composition": "",
        "action": ""
      },
      "ratio": "16:9",
      "resolution": "1K",
      "customWidth": 1024,
      "customHeight": 1024,
      "status": "waiting",
      "error": "",
      "job": null,
      "example": false,
      "mark": null,
      "color": null,
      "sourceId": "out",
      "preset": "custom",
      "instruction": "",
      "ocr": false,
      "layers": [
        {
          "id": "a",
          "name": "后发",
          "dataUrl": null,
          "visible": true,
          "status": "waiting",
          "error": ""
        },
        {
          "id": "b",
          "name": "身体",
          "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
          "visible": true,
          "status": "ready",
          "error": ""
        }
      ]
    }
  ],
  "edges": [
    {
      "id": "e1",
      "source": "ref",
      "target": "gen",
      "role": "角色参考"
    },
    {
      "id": "e2",
      "source": "gen",
      "target": "out",
      "role": "生成结果"
    },
    {
      "id": "e3",
      "source": "ref",
      "target": "vis",
      "role": "识别参考图"
    },
    {
      "id": "e4",
      "source": "vis",
      "target": "txt",
      "role": "识别文本"
    },
    {
      "id": "e5",
      "source": "out",
      "target": "lay",
      "role": "图层拆分"
    }
  ]
};

const defaults = Object.freeze({
  v: 1, preset: '',
  light: { type: 'sun', azimuth: 35, elevation: 35, distance: 2, intensity: 1, temperature: null, softness: 0.1, time: 12.5, moonPhase: 1 },
  ambient: 0.25, fill: 0.2, rim: 0, shading: 'study',
  proxy: { facing: 0, pitch: 0, build: 'bust' },
  output: { keepAlpha: true, compose: 'transfer', withReference: true, note: '' },
  variants: 1,
});

const rembrandt = {
  v: 1, preset: 'rembrandt',
  light: { type: 'lamp', azimuth: 45, elevation: 40, distance: 2, intensity: 1, temperature: 3800, softness: 0.35, time: 12.5, moonPhase: 1 },
  ambient: 0.2, fill: 0.25, rim: 0, shading: 'study',
  proxy: { facing: 0, pitch: 0, build: 'bust' },
  output: { keepAlpha: true, compose: 'transfer', withReference: true, note: '' },
  variants: 1,
};

function board() {
  const state = G.create({ title: '打光' });
  const ref = G.addNode(state, 'reference', { id: 'ref', name: '立绘', dataUrl: png, width: 256, height: 384 });
  return { state, ref };
}

function job(overrides = {}) {
  return {
    version: 1, type: 'relight', id: 'job-1', nodeId: 'card', nodeName: '打光', sourceId: 'ref',
    output: { width: 256, height: 384, format: 'png', background: 'transparent' },
    source: { dataUrl: png }, lighting: { dataUrl: png },
    prep: { crop: { x: 0, y: 0, width: 256, height: 384 }, scale: 1, alphaFrom: 'source' },
    prompt: '目标光照：\n- 主光：人造灯光，从画面右前方斜上方照射。', relight: rembrandt, references: [], variants: 1,
    ...overrides,
  };
}

const roundTrip = (value) => JSON.parse(JSON.stringify(value));

function random(seed) {
  let value = seed;
  return () => { value = (value * 1664525 + 1013904223) % 4294967296; return value / 4294967296; };
}

// ---------------------------------------------------------------- 参数规范化

test('normalizeRelight：缺字段、空值与非对象输入全部得到文档默认值', () => {
  for (const value of [undefined, null, {}, [], 'sun', 42, true, () => {}, { light: 'x', proxy: [], output: 7 }]) {
    assert.deepEqual(G.normalizeRelight(value), defaults);
  }
  assert.notEqual(G.normalizeRelight(), G.normalizeRelight(), '每次返回新对象，不共享引用');
  G.normalizeRelight().light.azimuth = 1;
  assert.equal(G.normalizeRelight().light.azimuth, 35);
});

test('normalizeRelight：软硬默认值按光源类型取', () => {
  assert.equal(G.normalizeRelight({ light: { type: 'sun' } }).light.softness, 0.1);
  assert.equal(G.normalizeRelight({ light: { type: 'moon' } }).light.softness, 0.3);
  assert.equal(G.normalizeRelight({ light: { type: 'lamp' } }).light.softness, 0.4);
  assert.equal(G.normalizeRelight({ light: { type: 'lamp', softness: 0 } }).light.softness, 0);
  assert.equal(G.normalizeRelight({ light: { type: 'nonsense' } }).light.type, 'sun');
  for (const type of ['sun', 'moon', 'lamp']) assert.equal(G.normalizeRelight({ light: { type } }).light.type, type);
});

test('normalizeRelight：文档 §4.3 的持久化示例原样通过', () => {
  assert.deepEqual(G.normalizeRelight(rembrandt), rembrandt);
});

test('normalizeRelight：越界值夹紧到文档范围', () => {
  const low = G.normalizeRelight({
    light: { elevation: -1e9, distance: -5, intensity: -3, temperature: 10, softness: -1, time: -4, moonPhase: -2 },
    ambient: -1, fill: -1, rim: -1, proxy: { pitch: -90 }, variants: -3,
  });
  assert.deepEqual([low.light.elevation, low.light.distance, low.light.intensity, low.light.temperature, low.light.softness, low.light.time, low.light.moonPhase],
    [-85, 0.8, 0, 1800, 0, 5, 0]);
  assert.deepEqual([low.ambient, low.fill, low.rim, low.proxy.pitch, low.variants], [0, 0, 0, -20, 1]);
  const high = G.normalizeRelight({
    light: { elevation: 1e9, distance: 99, intensity: 99, temperature: 99999, softness: 9, time: 99, moonPhase: 9 },
    ambient: 9, fill: 9, rim: 9, proxy: { pitch: 90 }, variants: 99,
  });
  assert.deepEqual([high.light.elevation, high.light.distance, high.light.intensity, high.light.temperature, high.light.softness, high.light.time, high.light.moonPhase],
    [85, 4, 2, 12000, 1, 19, 1]);
  assert.deepEqual([high.ambient, high.fill, high.rim, high.proxy.pitch, high.variants], [1, 1, 1, 20, 4]);
  // 边界值本身保持不变
  assert.deepEqual(G.normalizeRelight(G.normalizeRelight(high)), high);
  assert.equal(G.normalizeRelight({ variants: 2.6 }).variants, 3);
});

test('normalizeRelight：方位角是角度，回绕到 -180～180 而不是被夹死', () => {
  const azimuth = (value) => G.normalizeRelight({ light: { azimuth: value } }).light.azimuth;
  assert.equal(azimuth(180), 180);
  assert.equal(azimuth(-180), -180);
  assert.equal(azimuth(190), -170);
  assert.equal(azimuth(-190), 170);
  assert.equal(azimuth(360), 0);
  assert.equal(azimuth(540), 180);
  assert.equal(azimuth(-540), -180);
  assert.equal(azimuth(725), 5);
  assert.equal(azimuth(-0), 0);
  assert.equal(azimuth(90.5), 90.5);
});

test('normalizeRelight：NaN、Infinity、字符串、布尔等乱值回到默认值，数字字符串按数字处理', () => {
  const junk = [NaN, Infinity, -Infinity, 'abc', '', '  ', null, undefined, true, false, {}, [], [1], () => 1, Symbol('x'), 10n];
  for (const value of junk) {
    const result = G.normalizeRelight({
      light: { azimuth: value, elevation: value, distance: value, intensity: value, temperature: value, softness: value, time: value, moonPhase: value },
      ambient: value, fill: value, rim: value, proxy: { facing: value, pitch: value }, variants: value,
    });
    assert.deepEqual({ ...result, light: { ...result.light, softness: 0.1 } }, defaults, `值 ${String(typeof value === 'symbol' ? 'symbol' : value)}`);
  }
  assert.equal(G.normalizeRelight({ light: { azimuth: ' 45 ', intensity: '1.5', temperature: '3800' } }).light.azimuth, 45);
  assert.equal(G.normalizeRelight({ light: { intensity: '1.5' } }).light.intensity, 1.5);
  assert.equal(G.normalizeRelight({ light: { temperature: '3800' } }).light.temperature, 3800);
});

test('normalizeRelight：色温 null 表示自动，非法值回到自动，合法值夹紧', () => {
  const temperature = (value) => G.normalizeRelight({ light: { temperature: value } }).light.temperature;
  assert.equal(temperature(null), null);
  assert.equal(temperature(undefined), null);
  assert.equal(temperature(NaN), null);
  assert.equal(temperature('warm'), null);
  assert.equal(temperature(true), null);
  assert.equal(temperature(1800), 1800);
  assert.equal(temperature(12000), 12000);
  assert.equal(temperature(0), 1800);
  assert.equal(temperature(5e5), 12000);
});

test('normalizeRelight：枚举字段只接受文档中的取值', () => {
  for (const key of G.relightPresetKeys) assert.equal(G.normalizeRelight({ preset: key }).preset, key);
  assert.equal(G.relightPresetKeys.length, 10);
  for (const bad of ['', 'Top', 'neon', 7, null, {}, ['top']]) assert.equal(G.normalizeRelight({ preset: bad }).preset, '');
  for (const facing of [-90, -45, 0, 45, 90]) assert.equal(G.normalizeRelight({ proxy: { facing } }).proxy.facing, facing);
  for (const facing of [30, 100, -91, 1000, '45x']) assert.equal(G.normalizeRelight({ proxy: { facing } }).proxy.facing, 0);
  assert.equal(G.normalizeRelight({ proxy: { facing: '-45' } }).proxy.facing, -45);
  assert.equal(G.normalizeRelight({ proxy: { facing: 45.2 } }).proxy.facing, 45);
  assert.equal(G.normalizeRelight({ shading: 'soft' }).shading, 'soft');
  assert.equal(G.normalizeRelight({ shading: 'flat' }).shading, 'study');
  assert.equal(G.normalizeRelight({ proxy: { build: 'head' } }).proxy.build, 'head');
  // 体型：头像 / 半身 / 全身；未知值回到默认半身。
  assert.equal(G.normalizeRelight({ proxy: { build: 'full' } }).proxy.build, 'full');
  assert.equal(G.normalizeRelight(G.normalizeRelight({ proxy: { build: 'full' } })).proxy.build, 'full', '全身规范化幂等');
  for (const bad of ['Full', 'body', 'whole', '', 3, null, {}, ['full']]) assert.equal(G.normalizeRelight({ proxy: { build: bad } }).proxy.build, 'bust', String(bad));
  assert.equal(G.normalizeRelight({}).proxy.build, 'bust');
  assert.equal(G.normalizeRelight({ output: { compose: 'raw' } }).output.compose, 'raw');
  assert.equal(G.normalizeRelight({ output: { compose: 'mix' } }).output.compose, 'transfer');
});

test('normalizeRelight：布尔开关默认为 true，只有明确的 false 才关闭', () => {
  for (const value of [undefined, null, 0, '', 'false', NaN, 1]) {
    const { output } = G.normalizeRelight({ output: { keepAlpha: value, withReference: value } });
    assert.deepEqual([output.keepAlpha, output.withReference], [true, true]);
  }
  const { output } = G.normalizeRelight({ output: { keepAlpha: false, withReference: false } });
  assert.deepEqual([output.keepAlpha, output.withReference], [false, false]);
});

test('normalizeRelight：补充说明截到 500 字、去掉 NUL、不拆开代理对，非字符串得到空串', () => {
  assert.equal(G.normalizeRelight({ output: { note: 'a'.repeat(900) } }).output.note.length, 500);
  assert.equal(G.normalizeRelight({ output: { note: 'a\0b' } }).output.note, 'ab');
  assert.equal(G.normalizeRelight({ output: { note: '  前后空格保留  ' } }).output.note, '  前后空格保留  ');
  const emoji = G.normalizeRelight({ output: { note: '😀'.repeat(600) } }).output.note;
  assert.equal(Array.from(emoji).length, 500);
  assert.ok(!/[\ud800-\udbff]$/u.test(emoji) || /[\ud800-\udbff][\udc00-\udfff]$/u.test(emoji));
  for (const bad of [7, null, {}, [], true]) assert.equal(G.normalizeRelight({ output: { note: bad } }).output.note, '');
});

test('normalizeRelight：旧版本与未来版本一律按 v1 兜底，不认识的字段被丢弃', () => {
  for (const v of [undefined, 0, 1, 2, 99, '1', 'x', null, -1, NaN]) {
    const result = G.normalizeRelight({ ...rembrandt, v, hologram: true, light: { ...rembrandt.light, bloom: 3 }, extra: { a: 1 } });
    assert.deepEqual(result, rembrandt, `v=${String(v)}`);
  }
  assert.deepEqual(Object.keys(G.normalizeRelight({})), ['v', 'preset', 'light', 'ambient', 'fill', 'rim', 'shading', 'proxy', 'output', 'variants']);
  assert.deepEqual(Object.keys(G.normalizeRelight({}).light),
    ['type', 'azimuth', 'elevation', 'distance', 'intensity', 'temperature', 'softness', 'time', 'moonPhase']);
});

test('normalizeRelight：幂等，200 组随机乱值规范化后字段全部合法', () => {
  const next = random(20261207);
  const pick = (...values) => values[Math.floor(next() * values.length)];
  const junk = () => pick(NaN, Infinity, -Infinity, 'x', '12', null, undefined, true, {}, [], next() * 2000 - 1000, next() * 4 - 2, Math.round(next() * 100) - 50);
  const limits = G.relightLimits;
  for (let index = 0; index < 200; index += 1) {
    const result = G.normalizeRelight({
      v: junk(), preset: pick(...G.relightPresetKeys, junk()),
      light: { type: pick('sun', 'moon', 'lamp', junk()), azimuth: junk(), elevation: junk(), distance: junk(), intensity: junk(), temperature: junk(), softness: junk(), time: junk(), moonPhase: junk() },
      ambient: junk(), fill: junk(), rim: junk(), shading: pick('study', 'soft', junk()),
      proxy: { facing: pick(-90, -45, 0, 45, 90, junk()), pitch: junk(), build: pick('head', 'bust', 'full', junk()) },
      output: { keepAlpha: junk(), compose: pick('transfer', 'raw', junk()), withReference: junk(), note: pick('x', junk()) },
      variants: junk(),
    });
    const within = (value, [min, max]) => Number.isFinite(value) && value >= min && value <= max;
    assert.ok(within(result.light.azimuth, limits.azimuth) && within(result.light.elevation, limits.elevation)
      && within(result.light.distance, limits.distance) && within(result.light.intensity, limits.intensity)
      && within(result.light.softness, limits.softness) && within(result.light.time, limits.time)
      && within(result.light.moonPhase, limits.moonPhase) && within(result.ambient, limits.ambient)
      && within(result.fill, limits.fill) && within(result.rim, limits.rim) && within(result.proxy.pitch, limits.pitch), JSON.stringify(result));
    assert.ok(result.light.temperature === null || within(result.light.temperature, limits.temperature));
    assert.ok(Number.isInteger(result.variants) && result.variants >= 1 && result.variants <= 4);
    assert.ok([-90, -45, 0, 45, 90].includes(result.proxy.facing));
    assert.equal(typeof result.output.note, 'string');
    assert.deepEqual(G.normalizeRelight(result), result);
    assert.deepEqual(roundTrip(result), result, '可以安全地存成 JSON');
  }
});

test('mediaCardSize：打光卡片固定 280 × 260，与宽高字段无关', () => {
  assert.deepEqual(G.mediaCardSize({ type: 'relight' }), { width: 280, height: 260 });
  assert.deepEqual(G.mediaCardSize({ type: 'relight', width: 4000, height: 10, dataUrl: png }), { width: 280, height: 260 });
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id);
  assert.deepEqual(G.mediaCardSize(card), { width: 280, height: 260 });
  // 既有节点的尺寸不变
  assert.deepEqual(G.mediaCardSize({ type: 'generate' }), { width: 296, height: 192 });
  assert.deepEqual(G.mediaCardSize({ type: 'result' }), { width: 258, height: 170, imageHeight: 168 });
});

// ---------------------------------------------------------------- 节点与来源

test('addNode(relight)：规范化参数、固定无图、默认名与色钉', () => {
  const state = G.create();
  const card = G.addNode(state, 'relight', { relight: { light: { type: 'moon', azimuth: 999 }, variants: 9 }, dataUrl: png, width: 50, height: 60, job: job() });
  assert.equal(card.type, 'relight');
  assert.equal(card.name, '打光');
  assert.equal(card.pin, '#f3d67a');
  assert.equal(card.status, 'ready');
  assert.deepEqual([card.dataUrl, card.width, card.height, card.job, card.sourceId], ['', 0, 0, null, '']);
  assert.deepEqual([card.relight.light.type, card.relight.light.azimuth, card.relight.variants], ['moon', -81, 4]);
  assert.equal(G.addNode(state, 'relight').name, '打光 2');
  assert.deepEqual(G.addNode(state, 'relight').relight, defaults);
});

test('addRelight：摆在图片右侧、连线用途为「打光源图」、重复添加得到多张卡片', () => {
  const { state, ref } = board();
  ref.x = 100; ref.y = 40;
  const card = G.addRelight(state, ref.id);
  assert.deepEqual([card.x, card.y], [520, 40]);
  assert.equal(card.sourceId, ref.id);
  assert.deepEqual(state.edges.map(({ source, target, role }) => [source, target, role]), [[ref.id, card.id, '打光源图']]);
  assert.equal(G.relightSourceRole, '打光源图');
  assert.equal(G.relightSource(state, card.id), ref);
  assert.deepEqual(G.relightOf(state, ref.id), [card]);
  const second = G.addRelight(state, ref.id, { name: '午后', relight: rembrandt });
  assert.equal(second.name, '午后');
  assert.deepEqual(second.relight, rembrandt);
  assert.notEqual(second.y, card.y, '第二张卡片不压在第一张上');
  assert.deepEqual(G.relightOf(state, ref.id), [card, second]);
  assert.equal(G.addRelight(state, ref.id, { x: 1, y: 2 }).x, 1);
  assert.deepEqual(G.relightOf(state, card.id), []);
  assert.equal(G.relightSource(state, ref.id), null);
  assert.equal(G.relightSource(state, 'missing'), null);
});

test('addRelight：来源必须是已就绪、有图片的参考图或结果', () => {
  const { state, ref } = board();
  const empty = G.addNode(state, 'reference', { name: '空' });
  const waiting = G.addNode(state, 'result', { dataUrl: png, status: 'waiting' });
  const gen = G.addNode(state, 'generate');
  const text = G.addNode(state, 'text');
  const before = roundTrip(G.snapshotGraph(state));
  for (const id of [empty.id, waiting.id, gen.id, text.id, 'missing']) assert.throws(() => G.addRelight(state, id), /重新打光的图片/);
  assert.deepEqual(roundTrip(G.snapshotGraph(state)), before, '失败不留下半成品');
  const ready = G.addNode(state, 'result', { dataUrl: png });
  assert.equal(G.addRelight(state, ready.id).sourceId, ready.id);
  assert.ok(G.addRelight(state, ref.id));
});

// ---------------------------------------------------------------- 连线规则

test('连线：打光卡片只接受一个图片来源', () => {
  const { state, ref } = board();
  const other = G.addNode(state, 'reference', { name: '另一张', dataUrl: png });
  const card = G.addNode(state, 'relight');
  assert.equal(G.canConnect(state, ref.id, card.id), true);
  const edge = G.connect(state, ref.id, card.id);
  assert.equal(edge.role, '打光源图');
  assert.equal(G.connect(state, ref.id, card.id), edge, '重复连同一条返回原连线');
  assert.equal(G.canConnect(state, other.id, card.id), false);
  assert.throws(() => G.connect(state, other.id, card.id), /只能连接一个图片来源/);
  // 用户给的角色用途被忽略，只会是「打光源图」
  assert.equal(G.connect(state, G.addNode(state, 'reference', { dataUrl: png }).id, G.addNode(state, 'relight').id, '角色参考').role, '打光源图');
  assert.equal(state.edges.length, 2);
});

test('连线：打光卡片的来源只能是参考图或已完成的结果', () => {
  const { state, ref } = board();
  const card = G.addNode(state, 'relight');
  const readyResult = G.addNode(state, 'result', { dataUrl: png });
  const runningResult = G.addNode(state, 'result', { status: 'running' });
  const failedResult = G.addNode(state, 'result', { status: 'error', error: '失败' });
  const emptyResult = G.addNode(state, 'result');
  const others = ['generate', 'text', 'vision', 'agent', 'layers', 'relight'].map((type) => G.addNode(state, type));
  for (const node of [runningResult, failedResult, emptyResult, ...others]) {
    assert.equal(G.canConnect(state, node.id, card.id), false, node.type);
    assert.throws(() => G.connect(state, node.id, card.id), /打光只接受一张参考图或已完成的结果/);
  }
  assert.equal(state.edges.length, 0);
  assert.equal(G.canConnect(state, readyResult.id, card.id), true);
  assert.equal(G.connect(state, ref.id, card.id).role, '打光源图');
  assert.throws(() => G.connect(state, 'missing', card.id), /不存在/);
  assert.throws(() => G.connect(state, card.id, card.id), /自身/);
});

test('连线：打光卡片只能输出到结果节点，并且结果只能有一个来源', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id);
  const forbidden = ['reference', 'generate', 'text', 'vision', 'agent', 'layers', 'relight'].map((type) => G.addNode(state, type, type === 'reference' ? { dataUrl: png } : {}));
  for (const node of forbidden) {
    assert.equal(G.canConnect(state, card.id, node.id), false, node.type);
    assert.throws(() => G.connect(state, card.id, node.id), /打光只能输出到结果节点|只接受|只能连接/);
  }
  const result = G.addNode(state, 'result');
  const edge = G.connect(state, card.id, result.id);
  assert.equal(edge.role, '生成结果');
  const generator = G.addNode(state, 'generate');
  assert.throws(() => G.connect(state, generator.id, result.id), /结果只能连接一个来源/);
  const second = G.addRelight(state, ref.id);
  assert.throws(() => G.connect(state, second.id, result.id), /结果只能连接一个来源/);
  // 结果还能继续作为参考图或再次打光的来源，但不能回连形成环
  assert.throws(() => G.connect(state, result.id, card.id), /循环|已完成/);
  result.dataUrl = png; result.status = 'ready';
  assert.throws(() => G.connect(state, result.id, card.id), /循环|只能连接一个图片来源/);
  const next = G.addRelight(state, result.id);
  assert.equal(next.sourceId, result.id);
});

test('连线：既有节点类型的拖线候选不受影响，打光自己的拖线只出结果、只进图片', () => {
  const state = G.create();
  const reference = G.addNode(state, 'reference', { dataUrl: png });
  const result = G.addNode(state, 'result');
  const card = G.addNode(state, 'relight');
  assert.deepEqual(G.wireChoices(state, reference.id, 'out'), ['generate', 'text', 'vision', 'agent']);
  assert.deepEqual(G.wireChoices(state, result.id, 'in'), ['generate']);
  assert.deepEqual(G.wireChoices(state, card.id, 'out'), ['result']);
  assert.deepEqual(G.wireChoices(state, card.id, 'in'), ['reference']);
  const point = { x: 900, y: 500 };
  const { node, edge } = G.createAtWireEnd(state, card.id, 'out', point);
  assert.deepEqual([node.type, node.x, edge.source, edge.target, edge.role], ['result', 900, card.id, node.id, '生成结果']);
  assert.equal(node.name, '打光结果');
  const { node: input, edge: feed } = G.createAtWireEnd(state, card.id, 'in', point);
  assert.deepEqual([input.type, input.x + 280 === 900 || input.x + G.mediaCardSize(input).width === 900, feed.role], ['reference', true, '打光源图']);
  assert.equal(card.sourceId, input.id);
  assert.throws(() => G.createAtWireEnd(state, card.id, 'out', point, 'generate'), /指定类型/);
  assert.throws(() => G.createAtWireEnd(state, G.addNode(state, 'generate').id, 'out', point, 'relight'), /指定类型/);
});

test('derive：从打光卡片派生出连着的结果节点', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id);
  const result = G.derive(state, card.id);
  assert.equal(result.type, 'result');
  assert.deepEqual(state.edges.at(-1), { id: state.edges.at(-1).id, source: card.id, target: result.id, role: '生成结果' });
  assert.deepEqual([result.x, result.y], [card.x + 420, card.y]);
});

test('删除：断开或删掉来源后卡片的 sourceId 清空，卡片和参数保留', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const feed = state.edges[0];
  G.removeEdge(state, feed.id);
  assert.equal(card.sourceId, '');
  assert.equal(G.relightSource(state, card.id), null);
  assert.deepEqual(G.relightOf(state, ref.id), []);
  G.connect(state, ref.id, card.id);
  assert.equal(card.sourceId, ref.id);
  G.removeNode(state, ref.id);
  assert.equal(card.sourceId, '');
  assert.deepEqual(card.relight, rembrandt);
  assert.equal(state.edges.length, 0);
  // 删除卡片会带走它的连线，结果节点保留
  const second = G.addNode(state, 'reference', { dataUrl: png });
  const kept = G.addRelight(state, second.id);
  const result = G.makeRelightResult(state, kept.id);
  G.removeNode(state, kept.id);
  assert.ok(state.nodes.includes(result));
  assert.equal(state.edges.length, 0);
});

// ---------------------------------------------------------------- 打光任务与结果

test('normalizeJob：type 为 relight 的任务被规范化，references 强制为空数组', () => {
  const normalized = G.normalizeJob(job({ variants: 3, references: [{ dataUrl: png }], textReferences: [{ text: 'x' }], relight: { light: { azimuth: 500 } } }));
  assert.equal(normalized.type, 'relight');
  assert.equal(normalized.variants, 1);
  assert.deepEqual(normalized.references, []);
  assert.ok(!Object.hasOwn(normalized, 'textReferences'));
  assert.deepEqual(normalized.relight, G.normalizeRelight({ light: { azimuth: 500 } }));
  assert.deepEqual(normalized.output, { width: 256, height: 384, format: 'png', background: 'transparent' });
  assert.equal(normalized.source.dataUrl, png);
  assert.equal(normalized.lighting.dataUrl, png);
  assert.deepEqual(normalized.prep, { crop: { x: 0, y: 0, width: 256, height: 384 }, scale: 1, alphaFrom: 'source' });
  assert.deepEqual([normalized.nodeId, normalized.sourceId, normalized.nodeName, normalized.id, normalized.version], ['card', 'ref', '打光', 'job-1', 1]);
  assert.deepEqual(G.normalizeJob(roundTrip(normalized)), normalized, '幂等且可存成 JSON');
  // 没有 references 字段（旧应用写的结果不会有，但新任务允许省略）
  const { references, ...withoutReferences } = job();
  assert.deepEqual(G.normalizeJob(withoutReferences).references, []);
});

test('normalizeJob：光照参考图可为空（仅文字模式），source 必须是图片', () => {
  for (const lighting of [null, undefined]) assert.equal(G.normalizeJob(job({ lighting })).lighting, null);
  assert.equal(G.normalizeJob(job({ lighting: undefined })).lighting, null);
  assert.equal(G.normalizeJob(job({ source: { dataUrl: jpeg } })).source.dataUrl, jpeg);
  for (const source of [undefined, null, {}, { dataUrl: '' }, { dataUrl: 'https://x/y.png' }, { dataUrl: 'data:text/plain,hi' }, 'data:image/png;base64,AAAA', [png]]) {
    assert.equal(G.normalizeJob(job({ source })), null, JSON.stringify(source));
  }
  for (const lighting of [{}, { dataUrl: 'nope' }, 'x', 7, [png], { dataUrl: null }]) {
    assert.equal(G.normalizeJob(job({ lighting })), null, JSON.stringify(lighting));
  }
});

test('normalizeJob：提示词、尺寸、输出格式与参数快照不合法的打光任务整体丢弃', () => {
  const bad = [
    { prompt: '' }, { prompt: '   ' }, { prompt: 7 }, { prompt: 'x'.repeat(12001) }, { prompt: 'a\0b' },
    { output: { width: 0, height: 10, format: 'png', background: 'opaque' } },
    { output: { width: 9000, height: 10, format: 'png', background: 'opaque' } },
    { output: { width: 8000, height: 8000, format: 'png', background: 'opaque' } },
    { output: { width: 10, height: 10, format: 'svg', background: 'opaque' } },
    { output: { width: 10, height: 10, format: 'png', background: 'checker' } },
    { output: { width: 10, height: 10, format: 'png' } },
    { output: null }, { output: undefined },
    { relight: undefined }, { relight: null }, { relight: 'sun' }, { relight: [] },
  ];
  for (const patch of bad) assert.equal(G.normalizeJob(job(patch)), null, JSON.stringify(patch).slice(0, 60));
  assert.equal(G.normalizeJob(job({ prompt: 'x'.repeat(12000) })).prompt.length, 12000);
  assert.equal(G.normalizeJob(job({ output: { width: '256', height: '384.0', format: 'png', background: 'opaque' } })), null);
  assert.equal(G.normalizeJob(job({ output: { width: '256', height: '384', format: 'png', background: 'opaque' } })).output.width, 256);
  assert.equal(G.normalizeJob(job({ output: { width: 256, height: 384, format: 'png', background: 'opaque' } })).output.background, 'opaque');
});

test('normalizeJob：prep 缺失或损坏时回到安全默认，裁剪框只保留有限数字', () => {
  const prepOf = (prep) => G.normalizeJob(job({ prep })).prep;
  const empty = { crop: null, scale: 1, alphaFrom: null };
  for (const prep of [undefined, null, 'x', [], {}]) assert.deepEqual(prepOf(prep), empty);
  assert.deepEqual(prepOf({ crop: { x: 1, y: NaN, width: '9', height: 4 }, scale: -2, alphaFrom: 'other' }), { crop: { x: 1, height: 4 }, scale: 1, alphaFrom: null });
  assert.deepEqual(prepOf({ crop: [1, 2], scale: 0.5, alphaFrom: 'source', padded: true }), { padded: true, crop: null, scale: 0.5, alphaFrom: 'source' });
  assert.deepEqual(prepOf({ scale: NaN }).scale, 1);
});

test('normalizeJob：既有任务类型的规范化行为不变', () => {
  const generate = { version: 1, id: 'j', nodeId: 'g', output: { width: 100, height: 50 }, references: [{ dataUrl: png, name: 'a' }, 7], prompt: 'p', variants: 9 };
  const normalized = G.normalizeJob(generate);
  assert.deepEqual([normalized.variants, normalized.references.length, normalized.type], [1, 1, undefined]);
  assert.equal(G.normalizeJob({ ...generate, references: 'x' }), null);
  assert.equal(G.normalizeJob({ ...generate, prompt: undefined }), null);
  assert.equal(G.normalizeJob({ ...generate, type: 'layers' }), null);
  assert.ok(G.normalizeJob({ ...generate, type: 'layers', layerId: 'a', output: { width: 4, height: 4, format: 'png', background: 'transparent' }, references: [{ dataUrl: png }] }));
});

test('makeRelightResult：结果挂在打光卡片下游，尺寸取任务输出，连线用途为「生成结果」', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id);
  const result = G.makeRelightResult(state, card.id, job({ nodeId: card.id }));
  assert.equal(result.type, 'result');
  assert.equal(result.name, '打光结果');
  assert.deepEqual([result.width, result.height, result.status, result.dataUrl], [256, 384, 'waiting', '']);
  assert.deepEqual([result.x, result.y], [card.x + 420, card.y]);
  assert.equal(result.job.type, 'relight');
  assert.equal(result.job.nodeId, card.id);
  assert.deepEqual(state.edges.at(-1), { id: state.edges.at(-1).id, source: card.id, target: result.id, role: '生成结果' });
  // 多张结果不重叠、名称唯一
  const second = G.makeRelightResult(state, card.id, job({ nodeId: card.id }));
  assert.notEqual(second.name, result.name);
  assert.ok(second.y >= result.y + G.mediaCardSize(result).height);
  assert.equal(state.edges.filter((edge) => edge.source === card.id).length, 2);
});

test('makeRelightResult：没有任务时用源图尺寸，非法任务被丢弃，非打光节点报错', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id);
  const plain = G.makeRelightResult(state, card.id);
  assert.deepEqual([plain.width, plain.height, plain.job], [256, 384, null]);
  const broken = G.makeRelightResult(state, card.id, job({ prompt: '' }));
  assert.equal(broken.job, null);
  assert.deepEqual([broken.width, broken.height], [256, 384], '任务非法时不采信它的尺寸');
  const orphan = G.addNode(state, 'relight');
  assert.deepEqual([G.makeRelightResult(state, orphan.id).width, G.makeRelightResult(state, orphan.id).height], [0, 0]);
  assert.throws(() => G.makeRelightResult(state, ref.id), /打光卡片/);
  assert.throws(() => G.makeRelightResult(state, 'missing'), /打光卡片/);
});

test('打光结果作为普通结果节点：可再作为参考图或再次打光的来源', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id);
  const result = G.makeRelightResult(state, card.id, job());
  assert.equal(G.canConnect(state, result.id, G.addNode(state, 'generate').id), false, '未完成的结果不能当参考');
  Object.assign(result, { dataUrl: png, status: 'ready' });
  const gen = G.addNode(state, 'generate');
  assert.equal(G.connect(state, result.id, gen.id, '角色参考').role, '角色参考');
  const again = G.addRelight(state, result.id);
  assert.equal(G.relightSource(state, again.id), result);
});

// ---------------------------------------------------------------- 复制 / 粘贴

test('duplicateNode：副本深拷贝参数、不继承来源与任务', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const copy = G.duplicateNode(state, card.id);
  assert.equal(copy.type, 'relight');
  assert.equal(copy.name, '打光 副本');
  assert.deepEqual(copy.relight, rembrandt);
  assert.notEqual(copy.relight, card.relight);
  assert.notEqual(copy.relight.light, card.relight.light);
  assert.equal(copy.sourceId, '');
  assert.equal(G.relightSource(state, copy.id), null);
  assert.deepEqual([copy.x, copy.y], [card.x + 36, card.y + 36]);
  copy.relight.light.azimuth = -90;
  assert.equal(card.relight.light.azimuth, 45);
  assert.equal(state.edges.length, 1);
});

test('复制粘贴：整条 立绘 → 打光 → 结果 链保持连线、参数与用途，且 ID 全部重新生成', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const result = G.makeRelightResult(state, card.id, job({ nodeId: card.id }));
  const clip = roundTrip(G.copyNodes(state, new Set([ref.id, card.id, result.id])));
  assert.equal(clip.edges.length, 2);
  const before = state.nodes.length;
  const ids = G.pasteNodes(state, clip, { x: 2000, y: 1000 });
  assert.equal(ids.length, 3);
  assert.equal(state.nodes.length, before + 3);
  const [newRef, newCard, newResult] = ids.map((id) => state.nodes.find((node) => node.id === id));
  assert.deepEqual([newRef.type, newCard.type, newResult.type], ['reference', 'relight', 'result']);
  assert.ok(![ref.id, card.id, result.id].includes(newCard.id));
  assert.deepEqual(newCard.relight, rembrandt);
  assert.notEqual(newCard.relight, card.relight);
  assert.equal(newCard.sourceId, newRef.id);
  assert.equal(G.relightSource(state, newCard.id), newRef);
  assert.deepEqual(G.relightOf(state, newRef.id), [newCard]);
  assert.deepEqual(G.relightOf(state, ref.id), [card], '原链不受影响');
  assert.equal(newResult.job.type, 'relight');
  const pasted = state.edges.filter((edge) => ids.includes(edge.source));
  assert.deepEqual(pasted.map((edge) => edge.role).sort(), ['打光源图', '生成结果']);
  assert.deepEqual([newCard.x - newRef.x, newResult.x - newCard.x], [card.x - ref.x, result.x - card.x]);
});

test('复制粘贴：只粘贴打光卡片时不带来源，旧来源 ID 不残留；剪贴板里的乱参数被规范化', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const clip = roundTrip(G.copyNodes(state, [card.id]));
  assert.deepEqual(clip.edges, []);
  assert.equal(clip.nodes[0].sourceId, ref.id);
  clip.nodes[0].relight = { light: { azimuth: NaN, elevation: 1e6, type: 'laser' }, variants: 'many', output: { note: 7 } };
  const [id] = G.pasteNodes(state, clip, { x: 10, y: 20 });
  const pasted = state.nodes.find((node) => node.id === id);
  assert.equal(pasted.sourceId, '');
  assert.deepEqual([pasted.relight.light.azimuth, pasted.relight.light.elevation, pasted.relight.light.type, pasted.relight.variants, pasted.relight.output.note], [35, 85, 'sun', 1, '']);
  assert.equal(state.edges.length, 1);
  assert.deepEqual([pasted.x, pasted.y], [10, 20]);
  // 粘贴的结果节点没有来源也不会崩
  const result = G.makeRelightResult(state, card.id, job());
  const lone = G.pasteNodes(state, G.copyNodes(state, [result.id]), { x: 0, y: 0 });
  assert.equal(lone.length, 1);
  assert.equal(G.relightSource(state, 'nothing'), null);
});

test('复制粘贴：剪贴板里违反规则的连线整体拒绝，状态不变', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id);
  const text = G.addNode(state, 'text');
  const clip = roundTrip(G.copyNodes(state, [ref.id, card.id, text.id]));
  clip.edges.push({ id: 'bad', source: text.id, target: card.id, role: '打光源图' });
  const before = roundTrip(G.snapshotGraph(state));
  assert.throws(() => G.pasteNodes(state, clip, { x: 0, y: 0 }), /打光只接受/);
  assert.deepEqual(roundTrip(G.snapshotGraph(state)), before);
  const toWrongRole = roundTrip(G.copyNodes(state, [ref.id, card.id]));
  toWrongRole.edges[0].role = '角色参考';
  assert.throws(() => G.pasteNodes(state, toWrongRole, { x: 0, y: 0 }), /无效/);
  assert.deepEqual(roundTrip(G.snapshotGraph(state)), before);
});

// ---------------------------------------------------------------- updateRelight 与撤销 / 重做

test('updateRelight：嵌套字段合并、再规范化；改动光照清掉预设，其余改动保留预设', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  assert.equal(G.updateRelight(state, card.id, { light: { azimuth: 60 } }), true);
  assert.equal(card.relight.light.azimuth, 60);
  assert.equal(card.relight.light.elevation, 40, '同级字段不被覆盖');
  assert.equal(card.relight.preset, '', '手动改光后预设清空');
  G.updateRelight(state, card.id, { preset: 'rembrandt', light: rembrandt.light });
  assert.equal(card.relight.preset, 'rembrandt');
  assert.equal(G.updateRelight(state, card.id, { shading: 'soft', proxy: { facing: 45 }, output: { note: '少一点' }, variants: 3 }), true);
  assert.equal(card.relight.preset, 'rembrandt', '朝向、着色、输出、张数不影响预设');
  assert.deepEqual([card.relight.shading, card.relight.proxy.facing, card.relight.proxy.build, card.relight.output.note, card.relight.output.keepAlpha, card.relight.variants], ['soft', 45, 'bust', '少一点', true, 3]);
  G.updateRelight(state, card.id, { ambient: 0.9 });
  assert.equal(card.relight.preset, '');
  G.updateRelight(state, card.id, { light: { intensity: NaN, azimuth: 999 }, rim: 'x' });
  assert.deepEqual([card.relight.light.intensity, card.relight.light.azimuth, card.relight.rim], [1, -81, 0]);
  assert.deepEqual(G.normalizeRelight(card.relight), card.relight);
});

test('updateRelight：没有变化返回 false，补丁不是对象或目标不是打光卡片', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const reference = card.relight;
  assert.equal(G.updateRelight(state, card.id, { light: { azimuth: 45 } }), false);
  assert.equal(G.updateRelight(state, card.id, { light: { azimuth: NaN } }), true, '乱值被规范化成默认 35，属于改动');
  assert.equal(G.updateRelight(state, card.id, {}), false);
  for (const patch of [null, undefined, 'x', 5, []]) assert.equal(G.updateRelight(state, card.id, patch), false);
  assert.notEqual(card.relight, reference);
  card.relight = rembrandt;
  assert.equal(G.updateRelight(state, card.id, { preset: 'rembrandt' }), false);
  assert.equal(G.updateRelight(state, card.id, { preset: 'bogus' }), true);
  assert.equal(card.relight.preset, '');
  assert.throws(() => G.updateRelight(state, ref.id, { ambient: 1 }), /打光卡片/);
  assert.throws(() => G.updateRelight(state, 'missing', { ambient: 1 }), /打光卡片/);
});

test('撤销：新建打光卡片 + 连线是一步，撤销后卡片与连线一起消失，重做恢复', () => {
  const { state, ref } = board();
  const history = G.createHistory();
  history.record(state);
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  history.seal();
  assert.equal(state.nodes.length, 2);
  assert.ok(history.undo(state));
  assert.deepEqual(state.nodes.map((node) => node.id), [ref.id]);
  assert.deepEqual(state.edges, []);
  assert.ok(history.redo(state));
  const restored = state.nodes.find((node) => node.id === card.id);
  assert.equal(restored.type, 'relight');
  assert.deepEqual(restored.relight, rembrandt);
  assert.equal(restored.sourceId, ref.id);
  assert.equal(state.edges.length, 1);
  assert.equal(G.relightSource(state, restored.id)?.id, ref.id);
});

test('撤销：一次拖动里的 30 次写入合并为一步，滑条同键连续合并，不同字段各一步', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const history = G.createHistory();
  assert.equal(G.relightCheckpointKey('card-1', 'drag'), 'relight:card-1:drag');
  const key = G.relightCheckpointKey(card.id, 'drag');
  for (let index = 1; index <= 30; index += 1) {
    history.record(state, key);
    G.updateRelight(state, card.id, { light: { azimuth: 45 + index * 3, elevation: 40 - index } });
  }
  history.seal();
  assert.equal(history.size, 1);
  assert.deepEqual([card.relight.light.azimuth, card.relight.light.elevation], [135, 10]);
  // 滑条：input 事件同键合并，change 时 seal，之后同一字段再拖是新的一步
  const slider = G.relightCheckpointKey(card.id, 'ambient');
  for (const value of [0.3, 0.4, 0.5]) { history.record(state, slider); G.updateRelight(state, card.id, { ambient: value }); }
  assert.equal(history.size, 2);
  history.seal();
  history.record(state, slider);
  G.updateRelight(state, card.id, { ambient: 0.8 });
  history.seal();
  history.record(state, G.relightCheckpointKey(card.id, 'rim'));
  G.updateRelight(state, card.id, { rim: 0.5 });
  assert.equal(history.size, 4);
  assert.ok(history.undo(state));
  assert.equal(card.relight.rim, 0);
  assert.ok(history.undo(state));
  assert.equal(card.relight.ambient, 0.5);
  assert.ok(history.undo(state));
  assert.equal(card.relight.ambient, 0.2);
  assert.ok(history.undo(state));
  assert.deepEqual(card.relight, rembrandt, '整次拖动一步退回到拖前');
  assert.equal(history.undo(state), false);
  assert.ok(history.redo(state));
  assert.deepEqual([card.relight.light.azimuth, card.relight.light.elevation], [135, 10]);
  assert.ok(history.redo(state) && history.redo(state) && history.redo(state));
  assert.equal(card.relight.rim, 0.5);
  assert.equal(card.relight.ambient, 0.8);
});

test('撤销：取消拖动（Esc）用 discard 丢掉检查点，没有变化的写入不留步', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const history = G.createHistory();
  history.record(state, G.relightCheckpointKey(card.id, 'drag'));
  G.updateRelight(state, card.id, { light: { azimuth: -120 } });
  history.discard();
  Object.assign(card, { relight: rembrandt });
  assert.equal(history.size, 0);
  history.record(state, 'relight:no-op');
  if (!G.updateRelight(state, card.id, { light: { azimuth: 45 } })) history.discard();
  assert.equal(history.size, 0);
  assert.equal(history.canUndo, false);
});

test('撤销：保持节点对象身份，并且不会把进行中的结果节点回滚', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const history = G.createHistory();
  history.record(state, 'tune');
  G.updateRelight(state, card.id, { light: { azimuth: 90 } });
  history.seal();
  history.record(state);
  const result = G.makeRelightResult(state, card.id, job({ nodeId: card.id }));
  result.status = 'running';
  history.seal();
  // 后台出图
  Object.assign(result, { status: 'ready', dataUrl: png });
  history.record(state);
  G.updateRelight(state, card.id, { shading: 'soft' });
  history.seal();
  assert.ok(history.undo(state));
  assert.equal(state.nodes.find((node) => node.id === card.id), card, '节点对象身份不变');
  assert.equal(card.relight.shading, 'study');
  assert.equal(result.status, 'ready');
  assert.equal(result.dataUrl, png);
  assert.ok(history.undo(state));
  assert.equal(state.nodes.includes(result), false, '撤销创建结果的那一步会一并移除该结果节点');
  assert.equal(state.edges.some((edge) => edge.target === result.id), false);
  assert.ok(history.undo(state));
  assert.equal(card.relight.light.azimuth, 45);
  assert.ok(history.redo(state) && history.redo(state));
  const back = state.nodes.find((node) => node.id === result.id);
  assert.equal(back.dataUrl, png);
  assert.equal(back.job.type, 'relight');
  assert.equal(card.relight.light.azimuth, 90);
});

test('撤销：快照对 relight 做深拷贝，之后修改不污染历史', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: rembrandt });
  const snapshot = G.snapshotGraph(state);
  card.relight.light.azimuth = -45;
  card.relight.output.note = '改了';
  const saved = snapshot.nodes.find((node) => node.id === card.id);
  assert.equal(saved.relight.light.azimuth, 45);
  assert.equal(saved.relight.output.note, '');
  assert.notEqual(saved.relight, card.relight);
  G.restoreGraph(state, snapshot);
  assert.equal(card.relight.light.azimuth, 45);
});

// ---------------------------------------------------------------- 旧草稿与 round-trip

test('旧草稿（没有打光节点）：载入后快照与改动前的 graph.js 逐字段一致，没有任何新字段', () => {
  const state = G.create(roundTrip(legacyDraft));
  assert.deepEqual(roundTrip(G.snapshotGraph(state)), legacySnapshot);
  assert.equal(state.nodes.filter((node) => node.type === 'relight').length, 0);
  for (const node of state.nodes) {
    assert.ok(!Object.hasOwn(node, 'relight'), node.type);
    if (node.type !== 'layers') assert.ok(!Object.hasOwn(node, 'sourceId'), node.type);
  }
  assert.equal(state.edges.length, 5);
  assert.deepEqual(state.edges.map((edge) => edge.role), ['角色参考', '生成结果', '识别参考图', '识别文本', '图层拆分']);
  // 复制粘贴 / 撤销重做 / 重新载入旧节点也保持原样
  const again = G.create(roundTrip(G.snapshotGraph(state)));
  assert.deepEqual(roundTrip(G.snapshotGraph(again)), legacySnapshot);
  const history = G.createHistory();
  history.record(state);
  G.removeNode(state, 'gen');
  assert.ok(history.undo(state));
  assert.deepEqual(roundTrip(G.snapshotGraph(state)), legacySnapshot);
});

test('旧草稿里的既有节点类型行为不受影响（连线规则、拖线候选、尺寸）', () => {
  const state = G.create(roundTrip(legacyDraft));
  assert.deepEqual(G.wireChoices(state, 'ref', 'out'), ['generate', 'text', 'vision', 'agent']);
  assert.deepEqual(G.wireChoices(state, 'out', 'out'), ['generate', 'text', 'vision', 'agent']);
  assert.throws(() => G.connect(state, 'txt', 'out'), /参考图或已完成结果/);
  assert.equal(G.canConnect(state, 'ref', 'lay'), false, '图层组仍只允许一个来源');
});

test('新草稿 round-trip：立绘 → 打光 → 结果 存成 JSON 再载入，快照逐字段一致', () => {
  const { state, ref } = board();
  const card = G.addRelight(state, ref.id, { relight: { ...rembrandt, output: { ...rembrandt.output, note: '雨夜，保持表情' } } });
  const result = G.makeRelightResult(state, card.id, job({ nodeId: card.id }));
  Object.assign(result, { status: 'ready', dataUrl: png, rawDataUrl: png, relightCheck: { drift: 0.12, mode: 'transfer' } });
  G.addRelight(state, ref.id, { name: '备选', relight: { light: { type: 'moon', moonPhase: 0.5 }, shading: 'soft', variants: 4 } });
  const saved = roundTrip({ title: state.title, nodes: G.snapshotGraph(state).nodes, edges: state.edges });
  const loaded = G.create(saved);
  assert.deepEqual(roundTrip(G.snapshotGraph(loaded)), roundTrip(G.snapshotGraph(state)));
  const [first, second] = G.relightOf(loaded, 'ref');
  assert.deepEqual([first.name, first.sourceId, first.relight.output.note], ['打光', 'ref', '雨夜，保持表情']);
  assert.deepEqual([second.name, second.relight.light.type, second.relight.light.moonPhase, second.relight.variants], ['备选', 'moon', 0.5, 4]);
  const loadedResult = loaded.nodes.find((node) => node.id === result.id);
  assert.equal(loadedResult.job.type, 'relight');
  assert.deepEqual(loadedResult.job.relight, rembrandt);
  assert.deepEqual([loadedResult.rawDataUrl, loadedResult.relightCheck], [png, { drift: 0.12, mode: 'transfer' }]);
  assert.equal(loaded.edges.length, state.edges.length);
  assert.deepEqual(roundTrip(G.snapshotGraph(G.create(roundTrip(G.snapshotGraph(loaded))))), roundTrip(G.snapshotGraph(loaded)), '再来一轮仍稳定');
});

test('载入草稿：打光参数与来源 ID 被校正，非法连线被跳过而不影响整张画布', () => {
  const draft = { title: '损坏', nodes: [
    { id: 'ref', type: 'reference', name: '立绘', dataUrl: png, width: 4, height: 4 },
    { id: 'txt', type: 'text', name: '文本' },
    { id: 'a', type: 'relight', name: '打光', relight: { v: 7, light: { azimuth: 'x', elevation: 500 }, variants: 0 }, sourceId: 'stale', dataUrl: png, job: job() },
    { id: 'b', type: 'relight', name: '打光 2', sourceId: 'ref' },
    { id: 'c', type: 'relight', name: '打光 3', relight: 'garbage' },
    { id: 'out', type: 'result', name: '结果', status: 'waiting', job: job({ prompt: '' }) },
  ], edges: [
    { id: 'e1', source: 'ref', target: 'a' },
    { id: 'e2', source: 'txt', target: 'b' },
    { id: 'e3', source: 'ref', target: 'c', role: '角色参考' },
    { id: 'e4', source: 'ref', target: 'c' },
    { id: 'e5', source: 'a', target: 'out', role: '生成结果' },
    { id: 'e6', source: 'a', target: 'txt' },
    { id: 'e7', source: 'ghost', target: 'a' },
  ] };
  const state = G.create(draft);
  const [a, b, c] = ['a', 'b', 'c'].map((id) => state.nodes.find((node) => node.id === id));
  assert.deepEqual([a.relight.light.azimuth, a.relight.light.elevation, a.relight.variants, a.relight.v], [35, 85, 1, 1]);
  assert.deepEqual([a.dataUrl, a.job, a.sourceId], ['', null, 'ref'], '无图、无任务，来源以连线为准');
  assert.equal(b.sourceId, '', '来源是文本的非法连线被跳过，过期的 sourceId 被清空');
  assert.equal(b.relight.shading, 'study');
  assert.deepEqual(c.relight, defaults);
  assert.equal(c.sourceId, 'ref');
  assert.deepEqual(state.edges.map((edge) => edge.id).sort(), ['e1', 'e3', 'e5']);
  assert.equal(state.nodes.find((node) => node.id === 'out').job, null);
});

test('载入草稿：已完成的结果作为来源的连线（restoring）可以恢复，未就绪的结果也不丢连线', () => {
  const draft = { nodes: [
    { id: 'r', type: 'result', name: '结果', dataUrl: png, width: 4, height: 4 },
    { id: 'p', type: 'result', name: '处理中', status: 'running' },
    { id: 'x', type: 'relight' }, { id: 'y', type: 'relight' },
  ], edges: [{ id: 'e1', source: 'r', target: 'x' }, { id: 'e2', source: 'p', target: 'y' }] };
  const state = G.create(draft);
  assert.deepEqual(state.edges.map((edge) => [edge.id, edge.role]), [['e1', '打光源图'], ['e2', '打光源图']]);
  assert.deepEqual(state.nodes.map((node) => node.sourceId ?? null), [null, null, 'r', 'p']);
});

test('结果节点：保留打光结果的模型原图与对齐检查，乱值丢弃，其他结果不带这些字段', () => {
  const state = G.create();
  const keep = G.addNode(state, 'result', { dataUrl: png, rawDataUrl: jpeg, relightCheck: { drift: 0.31, mode: ' raw ' } });
  assert.deepEqual([keep.rawDataUrl, keep.relightCheck], [jpeg, { drift: 0.31, mode: 'raw' }]);
  const bad = G.addNode(state, 'result', { dataUrl: png, rawDataUrl: 'nope', relightCheck: { drift: NaN, mode: 'raw' } });
  const negative = G.addNode(state, 'result', { relightCheck: { drift: -1, mode: 7 } });
  assert.ok(!Object.hasOwn(bad, 'rawDataUrl') && !Object.hasOwn(bad, 'relightCheck'));
  assert.deepEqual(negative.relightCheck, { drift: 0, mode: '' });
  assert.ok(!Object.hasOwn(G.addNode(state, 'reference', { dataUrl: png, rawDataUrl: png, relightCheck: { drift: 1 } }), 'rawDataUrl'));
  // 撤销一个无关步骤时，出图中的 rawDataUrl / relightCheck 不被回滚
  const { state: live, ref } = board();
  const result = G.makeRelightResult(live, G.addRelight(live, ref.id).id, job());
  result.status = 'running';
  const history = G.createHistory();
  history.record(live);
  G.renameNode(live, ref.id, '改名');
  Object.assign(result, { status: 'ready', dataUrl: png, rawDataUrl: png, relightCheck: { drift: 0.2, mode: 'transfer' } });
  assert.ok(history.undo(live));
  assert.equal(live.nodes.find((node) => node.id === ref.id).name, '立绘');
  assert.deepEqual([result.status, result.rawDataUrl, result.relightCheck.drift], ['ready', png, 0.2]);
});

test('图模型导出：新增 API 都可用，限制表冻结', () => {
  for (const name of ['normalizeRelight', 'addRelight', 'relightOf', 'relightSource', 'updateRelight', 'relightCheckpointKey', 'makeRelightResult', 'normalizeJob', 'mediaCardSize']) {
    assert.equal(typeof G[name], 'function', name);
  }
  assert.ok(Object.isFrozen(G) && Object.isFrozen(G.relightLimits) && Object.isFrozen(G.relightPresetKeys));
  assert.deepEqual(G.relightDefaultSoftness, { sun: 0.1, moon: 0.3, lamp: 0.4 });
  assert.deepEqual(G.relightLimits.temperature, [1800, 12000]);
});
