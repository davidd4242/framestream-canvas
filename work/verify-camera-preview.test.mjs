import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('./camera-preview.js', import.meta.url), 'utf8'), context);
const P = context.CanvasCameraPreview;
const ui = readFileSync(new URL('./final-ui/ui.js', import.meta.url), 'utf8');
const listed = (key) => [...new RegExp(`${key}:\\[(.*?)\\]`).exec(ui.slice(ui.indexOf('const cameraOptions')))[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('滚轮里的每个机身和镜头都有对应的预览设定', () => {
  assert.deepEqual(Object.keys(P.bodies), listed('body'));
  assert.deepEqual(Object.keys(P.lenses), listed('lens'));
});

test('未指定时没有任何效果', () => {
  const s = P.settings(null);
  for (const key of ['blur', 'warm', 'tint', 'lift', 'rolloff', 'split', 'grain', 'sharp', 'streak', 'vignette', 'distort', 'fringe', 'soft']) assert.equal(s[key], 0, key);
  assert.deepEqual([s.exposure, s.contrast, s.saturation, s.squeeze], [1, 1, 1, 1]);
  assert.equal(P.describe({}).title, '基本预览');
});

test('焦段越长视角越窄、机位越远；光圈越大虚化越强；画幅越小视角越窄', () => {
  const focal = listed('focal').map((v) => P.settings({ focal: v, aperture: 'f/2.8' }));
  for (let i = 1; i < focal.length; i++) { assert.ok(focal[i].view < focal[i - 1].view); assert.ok(focal[i].distance > focal[i - 1].distance); assert.ok(focal[i].blur > focal[i - 1].blur); }
  const stops = listed('aperture').map((v) => P.settings({ aperture: v }).blur);
  for (let i = 1; i < stops.length; i++) assert.ok(stops[i] < stops[i - 1]);
  assert.ok(P.settings({ body: 'ARRI Alexa 35' }).view < P.settings({ body: 'RED V-Raptor' }).view);
});

test('角色文件：不在本机预览里、没有文件或格式不对时都沿用内置人物，且每页只请求一次', async () => {
  const load = async (protocol, body) => {
    let hits = 0;
    const page = vm.createContext({ location: { protocol }, TextDecoder, Blob, DataView, Uint8Array, fetch: async () => { hits++; return { ok: body !== null, arrayBuffer: async () => body }; } });
    vm.runInContext(readFileSync(new URL('./camera-preview.js', import.meta.url), 'utf8'), page);
    return [await page.CanvasCameraPreview.loadCharacter(), await page.CanvasCameraPreview.loadCharacter(), hits];
  };
  assert.deepEqual(await load('file:', null), [false, false, 0]);
  assert.deepEqual(await load('http:', null), [false, false, 1]);
  assert.deepEqual(await load('http:', new ArrayBuffer(4)), [false, false, 1]);
  const head = Buffer.from(JSON.stringify({ version: 1, stride: 24, vertices: 9, indices: 9, textures: [1, 1, 1, 1] })), cut = Buffer.alloc(8 + head.length);
  cut.write('CCH1'); cut.writeUInt32LE(head.length, 4); head.copy(cut, 8);
  assert.deepEqual(await load('http:', cut.buffer.slice(cut.byteOffset, cut.byteOffset + cut.length)), [false, false, 1], '截断的文件');
});

test('连续焦段与光圈：任意中间值都平滑变化，不会跳档', () => {
  let last = P.settings({ focal: '12mm', aperture: 'f/2.8' });
  for (let f = 13; f <= 200; f++) { const s = P.settings({ focal: `${f}mm`, aperture: 'f/2.8' }); assert.equal(s.focal, f); assert.ok(s.view < last.view && s.distance > last.distance && s.blur > last.blur, `${f}mm`); last = s; }
  let blur = Infinity;
  for (let n = 10; n <= 220; n++) { const s = P.settings({ aperture: `f/${n / 10}` }); assert.ok(s.blur < blur, `f/${n / 10}`); blur = s.blur; }
});
