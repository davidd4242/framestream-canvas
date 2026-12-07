// F3 3D 渲染器测试（design-relight.md §2、§6.2、§6.4）。无头 Chrome（SwiftShader 提供 WebGL）；不联网、不调用任何模型。
// CPU 路径与 work/relight-fixtures/ 里的基准图逐像素比较；GPU 路径只断言明暗方向关系。
// 重新生成基准图：RELIGHT_UPDATE_BASELINE=1；输出截图与 30 格总览：RELIGHT_SHOTS=1（写到 work/shots-relight/）。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { after, before, test } from 'node:test';

const browser = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = fileURLToPath(new URL('.', import.meta.url));
const fixtures = join(work, 'relight-fixtures');
const skip = existsSync(browser) ? false : 'Google Chrome is not installed';
const BASELINES = ['left', 'right', 'top', 'under', 'back', 'rembrandt'];

// ---- PNG 编解码（8 位 RGBA）----
function encodePng(width, height, rgba) {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(rows, y * (width * 4 + 1) + 1);
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
function decodePng(buffer) {
  let offset = 8, width = 0, height = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString('latin1', offset + 4, offset + 8), data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      assert.ok(data[8] === 8 && data[9] === 6, '基准图必须是 8 位 RGBA');
    } else if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * 4, out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[y * stride + x - 4] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= 4 && y ? out[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predictor = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      out[y * stride + x] = (line[x] + predictor) & 255;
    }
  }
  return { width, height, data: out };
}
// sRGB → Lab（D65），ΔE76
function lab(r, g, b) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

// ---- 无头 Chrome ----
class Page {
  constructor(socket) {
    this.socket = socket; this.id = 0; this.waiting = new Map(); this.errors = [];
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id && this.waiting.has(message.id)) {
        const { resolve, reject } = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') this.errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }
  async eval(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  async until(expression, label = expression, timeout = 5000) {
    const end = Date.now() + timeout;
    let value;
    while (Date.now() < end) {
      value = await this.eval(expression);
      if (value) return value;
      await sleep(30);
    }
    throw new Error(`Timed out waiting for ${label} (last value ${JSON.stringify(value)})`);
  }
  mouse(type, x, y, extra = {}) {
    return this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  }
}

let sandbox, chrome, page, hasWebGL = false;
// 测试页：先包一层 getContext 统计 WebGL 上下文数，再载入两个模块
const pageHtml = () => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111">
<canvas id="view" tabindex="0" style="display:block;width:360px;height:248px;touch-action:none"></canvas><div id="thumbs"></div>
<script>
window.__webgl = new Set();
const original = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
  const context = original.call(this, type, ...rest);
  if (context && /webgl/.test(type)) window.__webgl.add(this);
  return context;
};
</script>
<script>${readFileSync(join(work, 'relight-math.js'), 'utf8')}</script>
<script>${readFileSync(join(work, 'relight-render.js'), 'utf8')}</script>`;

before(async () => {
  if (skip) return;
  sandbox = mkdtempSync(join(tmpdir(), 'relight-render-'));
  writeFileSync(join(sandbox, 'page.html'), pageHtml());
  const profile = join(sandbox, 'profile');
  chrome = spawn(browser, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1200,900', 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let attempt = 0; attempt < 100 && !existsSync(portFile); attempt++) await sleep(100);
  const [port] = readFileSync(portFile, 'utf8').split('\n');
  let target;
  for (let attempt = 0; attempt < 50 && !target; attempt++) {
    target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(({ type }) => type === 'page');
    if (!target) await sleep(100);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((opened, failed) => { socket.addEventListener('open', opened, { once: true }); socket.addEventListener('error', failed, { once: true }); });
  page = new Page(socket);
  await page.send('Runtime.enable');
  await page.send('Page.enable');
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Page.navigate', { url: 'file://' + join(sandbox, 'page.html') });
  await page.until("document.readyState==='complete' && !!window.CanvasRelightRender", 'renderer loaded');
  hasWebGL = await page.eval("!!document.createElement('canvas').getContext('webgl')");
  await page.eval('window.__webgl.clear()');
});

after(async () => {
  page?.socket.close();
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) { chrome.kill(); await once(chrome, 'exit'); }
  if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

// 页面内的分析函数：亮度、遮罩腐蚀、投影
const ANALYZE = `(() => {
  const R = CanvasRelightRender, M = CanvasRelightMath;
  const luma = (d, i) => 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
  const erode = (mask, w, h, n) => { let m = mask; for (let k = 0; k < n; k++) { const o = new Uint8Array(w * h); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; o[i] = m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0; } m = o; } return m; };
  const mean = (d, sel) => { let s = 0, n = 0; sel.forEach((i) => { s += luma(d, i); n++; }); return n ? s / n : NaN; };
  const p98 = (d, sel) => { const v = sel.map((i) => luma(d, i)).sort((a, b) => a - b); return v[Math.floor(v.length * 0.98)]; };
  window.__analyze = (key, data, w, h, framing = 'portrait') => {
    const p = M.applyPreset({}, key), cam = R.camera({}, framing, w, h), mask = erode(R.cpuPixels(p, { width: w, height: h, framing }).data.filter((_, i) => i % 4 === 3).map((a) => +(a > 0)), w, h, 2);
    const at = (q) => cam.project(q), top = at([0, 0.5, 0])[1], chin = at([0, -0.45, 0.2])[1], mid = at([0, 0, 0]), cx = mid[0], cy = mid[1];
    const head = [], all = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!mask[i]) continue; all.push(i); if (y >= top && y <= chin) head.push(i); }
    const pick = (fn) => head.filter((i) => fn(i % w, (i / w) | 0));
    const inner = erode(mask, w, h, 6), ring = all.filter((i) => !erode(mask, w, h, 3)[i]);
    return {
      left: mean(data, pick((x) => x < cx - 1)), right: mean(data, pick((x) => x > cx + 1)),
      upper: mean(data, pick((x, y) => y < cy)), lower: mean(data, pick((x, y) => y > cy)),
      inner: mean(data, all.filter((i) => inner[i])), ring: mean(data, ring), innerHi: p98(data, all.filter((i) => inner[i])),
      pixels: head.length,
    };
  };
  return true;
})()`;

function checkSemantics(key, s, label) {
  const msg = `${label} ${key} ${JSON.stringify(s)}`;
  if (key === 'left') assert.ok(s.left >= 1.25 * s.right, msg);
  if (key === 'right') assert.ok(s.right >= 1.25 * s.left, msg);
  if (key === 'top') assert.ok(s.upper > s.lower * 1.1, msg);
  if (key === 'under') assert.ok(s.lower > s.upper * 1.1, msg);
  // 逆光：朝向观者的一面没有主光亮区（内部最亮处与平均相差不大），只剩环境 / 补光
  if (key === 'back') assert.ok(s.innerHi < s.inner * 1.15, msg);
  // 伦勃朗（相对角色 45°、高位）：无五官的人偶上表现为受光侧（画面右）更亮、上亮下暗
  if (key === 'rembrandt') assert.ok(s.right > s.left * 1.25 && s.upper > s.lower, msg);
  // 其余主光都在朝向观者的一面留下亮区
  if (key !== 'back') assert.ok(s.innerHi > s.inner * 1.15, msg);
}

test('CPU 路径：6 张基准图逐像素比较（平均 ΔE ≤ 1.5），并满足明暗方向', { skip, timeout: 60_000 }, async () => {
  await page.eval(ANALYZE);
  await page.eval("CanvasRelightRender.configure({ mode: 'cpu', adaptive: false })");
  mkdirSync(fixtures, { recursive: true });
  const update = process.env.RELIGHT_UPDATE_BASELINE === '1';
  for (const key of BASELINES) {
    const result = await page.eval(`(() => {
      const r = CanvasRelightRender.cpuPixels(CanvasRelightMath.applyPreset({}, '${key}'), { width: 192, height: 132, framing: 'portrait' });
      let s = ''; for (let i = 0; i < r.data.length; i += 8192) s += String.fromCharCode(...r.data.subarray(i, i + 8192));
      return { b64: btoa(s), semantics: __analyze('${key}', r.data, 192, 132) };
    })()`);
    const pixels = new Uint8Array(Buffer.from(result.b64, 'base64'));
    checkSemantics(key, result.semantics, 'cpu');
    const file = join(fixtures, `cpu-${key}.png`);
    if (update || !existsSync(file)) {
      assert.ok(update, `缺少基准图 ${file}，用 RELIGHT_UPDATE_BASELINE=1 生成`);
      writeFileSync(file, encodePng(192, 132, pixels));
      continue;
    }
    const base = decodePng(readFileSync(file));
    assert.deepEqual([base.width, base.height], [192, 132]);
    let alphaDiff = 0, sum = 0, count = 0, worst = 0;
    for (let i = 0; i < 192 * 132; i++) {
      const a = pixels[i * 4 + 3] > 0, b = base.data[i * 4 + 3] > 0;
      if (a !== b) { alphaDiff++; continue; }
      if (!a) continue;
      const p = lab(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]), q = lab(base.data[i * 4], base.data[i * 4 + 1], base.data[i * 4 + 2]);
      const e = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      sum += e; count++; worst = Math.max(worst, e);
    }
    assert.ok(count > 3000, `${key} 人物像素太少：${count}`);
    assert.ok(alphaDiff <= 192 * 132 * 0.005, `${key} 轮廓差 ${alphaDiff} 像素`);
    assert.ok(sum / count <= 1.5, `${key} 平均 ΔE ${(sum / count).toFixed(3)}（最大 ${worst.toFixed(2)}）`);
  }
  assert.deepEqual(page.errors, []);
});

test('CPU 路径性能：192×132 改光只做着色 ≤ 50 ms', { skip, timeout: 60_000 }, async () => {
  const timing = await page.eval(`(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, out = {};
    for (const framing of ['gizmo', 'portrait']) {
      R.cpuPixels(M.withDefaults({}), { framing, view: { yaw: 3 } }); // 先建 G-buffer（相机 / 姿态变化时才重建）
      const shade = [];
      for (const key of M.PRESET_KEYS) shade.push(R.cpuPixels(M.applyPreset({}, key), { framing, view: { yaw: 3 } }).shadeMs);
      shade.sort((a, b) => a - b);
      const t0 = performance.now(); R.cpuPixels(M.withDefaults({}), { framing, view: { yaw: 7 } }); const cold = performance.now() - t0;
      out[framing] = { median: shade[shade.length >> 1], max: shade.at(-1), gbuffer: R.stats().gbufferMs, cold };
    }
    return out;
  })()`);
  console.log('CPU 192×132 着色耗时 (ms)', JSON.stringify(timing));
  for (const framing of ['gizmo', 'portrait']) {
    assert.ok(timing[framing].max <= 50, `${framing} 着色最大 ${timing[framing].max} ms`);
    assert.ok(timing[framing].gbuffer <= 250, `${framing} G-buffer ${timing[framing].gbuffer} ms`);
  }
});

test('GPU 路径：左右上下 / 逆光 / 伦勃朗的明暗关系', { skip, timeout: 180_000 }, async (t) => {
  if (!hasWebGL) return t.skip('此环境没有 WebGL');
  await page.eval(ANALYZE);
  await page.eval("CanvasRelightRender.configure({ mode: 'gpu', adaptive: false, reset: true })");
  for (const key of BASELINES) {
    const s = await page.eval(`(() => {
      const c = CanvasRelightRender.renderImage(CanvasRelightMath.applyPreset({}, '${key}'), { width: 264, height: 182, framing: 'portrait' });
      if (c.__relightPath !== 'gpu') throw new Error('没有走 GPU：' + c.__relightPath);
      return __analyze('${key}', c.getContext('2d').getImageData(0, 0, 264, 182).data, 264, 182);
    })()`);
    checkSemantics(key, s, 'gpu');
  }
  assert.deepEqual(page.errors, []);
});

test('视窗：只在参数变化时渲染（空闲 0 帧），整页只有 1 个 WebGL 上下文', { skip, timeout: 60_000 }, async () => {
  await page.eval(`CanvasRelightRender.configure({ mode: '${hasWebGL ? 'gpu' : 'cpu'}', adaptive: false })`);
  await page.eval('window.__f0 = CanvasRelightRender.stats().frames');
  await page.eval(`window.__changes = []; window.__view = CanvasRelightRender.mountView(document.getElementById('view'), {
    params: CanvasRelightMath.applyPreset({}, 'rembrandt'), onChange: (p, info) => __changes.push({ p, info }) })`);
  await page.until('CanvasRelightRender.stats().frames > __f0', 'first frame');
  await sleep(300);
  const frames = await page.eval('CanvasRelightRender.stats().frames');
  await sleep(5000);
  assert.equal(await page.eval('CanvasRelightRender.stats().frames'), frames, '空闲 5 秒不应渲染');
  await page.eval("__view.setParams(CanvasRelightMath.applyPreset({}, 'rembrandt'))");
  await sleep(200);
  assert.equal(await page.eval('CanvasRelightRender.stats().frames'), frames, '参数相同不重画');
  await page.eval("__view.setParams(CanvasRelightMath.applyPreset({}, 'top'))");
  await page.until(`CanvasRelightRender.stats().frames === ${frames + 1}`, 'one frame after change');
  await sleep(200);
  assert.equal(await page.eval('CanvasRelightRender.stats().frames'), frames + 1);
  // 20 张缩略图 + 参数不变不重画
  const thumbs = await page.eval(`(() => {
    const host = document.getElementById('thumbs'), list = [];
    for (let i = 0; i < 20; i++) { const c = document.createElement('canvas'); c.width = 160; c.height = 120; host.append(c); list.push(c); }
    window.__thumbs = list;
    const keys = CanvasRelightMath.PRESET_KEYS;
    const first = list.map((c, i) => CanvasRelightRender.renderThumbnail(c, CanvasRelightMath.applyPreset({}, keys[i % 10])));
    const again = list.map((c, i) => CanvasRelightRender.renderThumbnail(c, CanvasRelightMath.applyPreset({}, keys[i % 10])));
    return { first: first.filter(Boolean).length, again: again.filter(Boolean).length };
  })()`);
  assert.deepEqual(thumbs, { first: 20, again: 0 });
  if (hasWebGL) {
    assert.equal(await page.eval('window.__webgl.size'), 1, '整页只创建 1 个 WebGL 上下文');
    assert.equal(await page.eval('CanvasRelightRender.stats().live'), 1);
  }
  assert.deepEqual(page.errors, []);
});

test('视窗交互：拖光球（一次拖动 start/move/end）、Esc 取消、轨迹球翻面、空白处旋转视角、键盘', { skip, timeout: 60_000 }, async () => {
  await page.eval("__view.setParams(CanvasRelightMath.withDefaults({ light: { type: 'lamp', azimuth: 35, elevation: 35 } })); __view.resetView(); __changes.length = 0");
  const [bx, by] = await page.eval('__view.lightScreenPosition()');
  assert.equal(await page.eval(`__view.hitTest(${bx + 20}, ${by})`), true, '命中半径 ≥ 22px');
  assert.equal(await page.eval(`__view.hitTest(${bx + 30}, ${by})`), false);
  // 普通拖动：向左拖 → 方位减小
  await page.mouse('mousePressed', bx, by);
  for (let i = 1; i <= 5; i++) await page.mouse('mouseMoved', bx - i * 12, by + i * 2);
  await page.mouse('mouseReleased', bx - 60, by + 10);
  let changes = await page.eval('__changes.map((c) => c.info.phase)');
  assert.equal(changes[0], 'start');
  assert.equal(changes.at(-1), 'end');
  assert.equal(changes.filter((p) => p === 'start').length, 1);
  const moved = await page.eval('__view.getParams().light');
  assert.ok(moved.azimuth < 30, `向左拖后方位应减小：${moved.azimuth}`);
  assert.equal(await page.eval('__view.getParams().preset'), '');
  // Esc 取消：恢复拖前值
  const [cx, cy] = await page.eval('__view.lightScreenPosition()');
  await page.eval('__changes.length = 0');
  await page.mouse('mousePressed', cx, cy);
  await page.mouse('mouseMoved', cx + 50, cy + 30);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.mouse('mouseReleased', cx + 50, cy + 30);
  assert.deepEqual(await page.eval('__view.getParams().light.azimuth'), moved.azimuth);
  assert.deepEqual(await page.eval('__changes.map((c) => c.info.phase)'), ['start', 'move', 'cancel']);
  // 翻面：拖到光照球剪影外再拖回 → 光从前半球翻到后半球（z 变负）
  await page.eval("__view.setParams(CanvasRelightMath.withDefaults({ light: { type: 'lamp', azimuth: 30, elevation: 20 } }))");
  const [fx, fy] = await page.eval('__view.lightScreenPosition()');
  await page.mouse('mousePressed', fx, fy);
  await page.mouse('mouseMoved', fx + 25, fy);
  await page.mouse('mouseMoved', 355, fy);
  const rim = await page.eval('CanvasRelightMath.toXYZ(__view.getParams().light.azimuth, __view.getParams().light.elevation)');
  assert.ok(Math.abs(rim.z) < 0.45, `贴着剪影大圆：z=${rim.z}`);
  await page.mouse('mouseMoved', fx + 10, fy);
  await page.mouse('mouseReleased', fx + 10, fy);
  const flipped = await page.eval('__view.getParams().light');
  assert.ok(Math.abs(flipped.azimuth) > 90, `翻到背面：方位 ${flipped.azimuth}`);
  // 空白处拖动 = 旋转视角，光不动
  const before = await page.eval('JSON.stringify(__view.getParams().light)');
  await page.mouse('mousePressed', 30, 230);
  await page.mouse('mouseMoved', 80, 220);
  await page.mouse('mouseReleased', 80, 220);
  assert.equal(await page.eval('JSON.stringify(__view.getParams().light)'), before);
  assert.ok(Math.abs(await page.eval('__view.getView().yaw')) > 5);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 180, y: 124, deltaX: 0, deltaY: -200 });
  await page.until('__view.getView().zoom > 1', 'wheel zoom');
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 20, y: 20, button: 'left', clickCount: 2 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 20, y: 20, button: 'left', clickCount: 2 });
  await page.until('__view.getView().zoom === 1 && __view.getView().yaw === 0', 'double click resets view');
  // 键盘：视窗聚焦时方向键移动光源
  await page.eval("__view.setParams(CanvasRelightMath.withDefaults({ light: { type: 'sun', azimuth: 0, elevation: 30, time: 15 } })); document.getElementById('view').focus(); __changes.length = 0");
  for (const key of ['ArrowRight', 'ArrowUp']) await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key });
  const keyed = await page.eval('__view.getParams().light');
  assert.deepEqual([keyed.azimuth, keyed.elevation], [5, 35]);
  assert.ok(keyed.time > 12, '太阳：改仰角后时间按原来的下午反算');
  assert.ok(Math.abs(await page.eval('CanvasRelightMath.sunElevation(__view.getParams().light.time)') - 35) < 1e-9);
  assert.deepEqual(await page.eval('__changes.map((c) => c.info.source + ":" + c.info.phase)'), ['key:key', 'key:key']);
  assert.deepEqual(page.errors, []);
});

test('上下文丢失后用 CPU 顶上，恢复后回到 GPU；释放后可重建，始终只有 1 个活动上下文', { skip, timeout: 60_000 }, async (t) => {
  if (!hasWebGL) return t.skip('此环境没有 WebGL');
  await page.eval("CanvasRelightRender.configure({ mode: 'auto', adaptive: false, reset: true }); window.__lose = CanvasRelightRender.gl().getExtension('WEBGL_lose_context'); __lose.loseContext()");
  await page.until('CanvasRelightRender.stats().lost', 'context lost');
  await page.eval("__view.setParams(CanvasRelightMath.applyPreset({}, 'left'))");
  await page.until("CanvasRelightRender.stats().path === 'cpu'", 'cpu fallback while lost');
  await page.eval('__lose.restoreContext()');
  await page.until('!CanvasRelightRender.stats().lost', 'context restored');
  await page.eval("__view.setParams(CanvasRelightMath.applyPreset({}, 'right'))");
  await page.until("CanvasRelightRender.stats().path === 'gpu'", 'gpu again');
  assert.equal(await page.eval('window.__webgl.size'), 1);
  assert.equal(await page.eval('CanvasRelightRender.release(), CanvasRelightRender.stats().live'), 0);
  await page.eval("__view.setParams(CanvasRelightMath.applyPreset({}, 'top'))");
  await page.until("CanvasRelightRender.stats().path === 'gpu' && CanvasRelightRender.stats().live === 1", 'recreated');
  assert.deepEqual(page.errors, []);
});

test('自适应降级：慢帧逐级降分辨率直到 CPU 兜底', { skip, timeout: 60_000 }, async (t) => {
  if (!hasWebGL) return t.skip('此环境没有 WebGL');
  // 用忙等把每帧拖慢到 > 24 ms，模拟极弱 GPU
  const result = await page.eval(`(async () => {
    const R = CanvasRelightRender, M = CanvasRelightMath, gl = R.gl(), draw = gl.drawArrays.bind(gl);
    gl.drawArrays = (...a) => { const t = performance.now(); while (performance.now() - t < 30); return draw(...a); };
    R.configure({ mode: 'auto', adaptive: true, reset: true });
    const levels = [];
    for (let i = 0; i < 60 && !R.stats().cpuFallback; i++) { __view.setParams(M.withDefaults({ light: { azimuth: i } })); await new Promise((r) => setTimeout(r, 30)); levels.push(R.stats().level); }
    gl.drawArrays = draw;
    const out = { levels: [...new Set(levels)], fallback: R.stats().cpuFallback };
    R.configure({ mode: 'auto', adaptive: false, reset: true });
    return out;
  })()`);
  assert.deepEqual(result.levels, [0, 1, 2, 3]);
  assert.equal(result.fallback, true);
});

test('光照参考图：1024×768 PNG、研究图着色、无光球 / 辅助线', { skip, timeout: 60_000 }, async () => {
  for (const mode of hasWebGL ? ['gpu', 'cpu'] : ['cpu']) {
    const r = await page.eval(`(async () => {
      CanvasRelightRender.configure({ mode: '${mode}', adaptive: false });
      const t0 = performance.now();
      const out = await CanvasRelightRender.exportReference(CanvasRelightMath.applyPreset({}, 'rembrandt'));
      const ms = performance.now() - t0;
      const img = new Image(); img.src = out.dataUrl; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let white = 0, bright = { fig: 0, ball: 0 };
      for (let y = 0; y < c.height; y++) for (let xx = 0; xx < c.width; xx++) {
        const i = (y * c.width + xx) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
        if (r >= 250 && g >= 250 && b >= 250) white++;
        if (r + g + b > 300) { if (xx < c.width * 0.66) bright.fig++; else if (y < c.height * 0.45) bright.ball++; }
      }
      return { prefix: out.dataUrl.slice(0, 22), w: out.width, h: out.height, iw: img.width, ih: img.height, white, bright, path: out.path, ms };
    })()`);
    assert.equal(r.prefix, 'data:image/png;base64,');
    assert.deepEqual([r.w, r.h, r.iw, r.ih], [1024, 768, 1024, 768]);
    assert.equal(r.path, mode);
    assert.equal(r.white, 0, '不应出现光球的白色内核或辅助线');
    assert.ok(r.bright.fig > 20000 && r.bright.ball > 2000, `左侧人物与右上灰球都应受光 ${JSON.stringify(r.bright)}`);
    console.log(`参考图导出 ${mode}: ${r.ms.toFixed(0)} ms`);
  }
  assert.deepEqual(page.errors, []);
});

// ---- 全身（proxy.build === 'full'）----
const FULL_W = 132, FULL_H = 192, FULL_BASELINES = ['left', 'top'];
// 页面内：全身渲染的像素统计（人物包围盒、左右 / 上下三分之一的平均亮度）
const FULL_ANALYZE = `(() => {
  const luma = (d, i) => 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
  window.__fullStats = (d, w, h) => {
    let x0 = w, x1 = -1, y0 = h, y1 = -1, n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const cx = (x0 + x1) / 2, mean = (fn) => { let s = 0, c = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (d[i * 4 + 3] > 0 && fn(x, y)) { s += luma(d, i); c++; } } return c ? s / c : NaN; };
    const third = (y1 - y0) / 3;
    return { n, box: [x0, y0, x1, y1], left: mean((x) => x < cx - 1), right: mean((x) => x > cx + 1), upper: mean((x, y) => y < y0 + third), lower: mean((x, y) => y > y1 - third) };
  };
  return true;
})()`;
const pixelsOf = (expression) => `(() => { const d = ${expression}; let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return btoa(s); })()`;
function compareImages(a, b, w, h) {
  let alphaDiff = 0, sum = 0, count = 0, worst = 0;
  for (let i = 0; i < w * h; i++) {
    const p = a[i * 4 + 3] > 0, q = b[i * 4 + 3] > 0;
    if (p !== q) { alphaDiff++; continue; }
    if (!p) continue;
    const x = lab(a[i * 4], a[i * 4 + 1], a[i * 4 + 2]), y = lab(b[i * 4], b[i * 4 + 1], b[i * 4 + 2]), e = Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
    sum += e; count++; worst = Math.max(worst, e);
  }
  return { alphaDiff, count, mean: count ? sum / count : 0, worst };
}
function checkFull(key, s, label) {
  const msg = `${label} 全身 ${key} ${JSON.stringify(s)}`;
  if (key === 'left') assert.ok(s.left >= 1.2 * s.right, msg);
  if (key === 'right') assert.ok(s.right >= 1.2 * s.left, msg);
  if (key === 'top') assert.ok(s.upper > 1.1 * s.lower, msg);
  if (key === 'under') assert.ok(s.lower > 1.1 * s.upper, msg);
}

test('全身 CPU：基准图逐像素比较（平均 ΔE ≤ 1.5）、人物居中且从头到脚、明暗方向', { skip, timeout: 60_000 }, async () => {
  await page.eval(FULL_ANALYZE);
  await page.eval("CanvasRelightRender.configure({ mode: 'cpu', adaptive: false })");
  const update = process.env.RELIGHT_UPDATE_BASELINE === '1';
  for (const key of ['left', 'right', 'top', 'under']) {
    const expr = `CanvasRelightRender.cpuPixels(CanvasRelightMath.applyPreset({ proxy: { build: 'full' } }, '${key}'), { width: ${FULL_W}, height: ${FULL_H}, framing: 'portrait' }).data`;
    const pixels = new Uint8Array(Buffer.from(await page.eval(pixelsOf(expr)), 'base64'));
    const stats = await page.eval(`__fullStats(${expr}, ${FULL_W}, ${FULL_H})`);
    checkFull(key, stats, 'cpu');
    const [x0, y0, x1, y1] = stats.box;
    assert.ok(stats.n > 2500, `${key} 人物像素 ${stats.n}`);
    assert.ok(y1 - y0 >= FULL_H * 0.8 && y0 >= 2 && y1 <= FULL_H - 3, `从头到脚完整入画、占画高 80% 以上：${stats.box}`);
    assert.ok(Math.abs((x0 + x1) / 2 - FULL_W / 2) <= 3 && Math.abs((y0 + y1) / 2 - FULL_H / 2) <= 6, `人物居中：${stats.box}`);
    if (!FULL_BASELINES.includes(key)) continue;
    const file = join(fixtures, `cpu-full-${key}.png`);
    if (update || !existsSync(file)) {
      assert.ok(update, `缺少基准图 ${file}，用 RELIGHT_UPDATE_BASELINE=1 生成`);
      writeFileSync(file, encodePng(FULL_W, FULL_H, pixels));
      continue;
    }
    const base = decodePng(readFileSync(file));
    assert.deepEqual([base.width, base.height], [FULL_W, FULL_H]);
    const r = compareImages(pixels, base.data, FULL_W, FULL_H);
    assert.ok(r.alphaDiff <= FULL_W * FULL_H * 0.005, `${key} 轮廓差 ${r.alphaDiff} 像素`);
    assert.ok(r.mean <= 1.5, `${key} 平均 ΔE ${r.mean.toFixed(3)}（最大 ${r.worst.toFixed(2)}）`);
  }
  // 半身：取景到腰，截断面在画面底边
  const bust = await page.eval(`__fullStats(CanvasRelightRender.cpuPixels(CanvasRelightMath.applyPreset({}, 'left'), { width: ${FULL_W}, height: ${FULL_H}, framing: 'portrait' }).data, ${FULL_W}, ${FULL_H})`);
  assert.ok(bust.box[3] === FULL_H - 1 && bust.box[1] > 2, '半身取景到腰：头顶入画、腰部 / 手臂到画面底边');
  assert.deepEqual(page.errors, []);
});

test('全身 CPU 性能：192×132 改光只做着色 ≤ 50 ms，G-buffer ≤ 250 ms', { skip, timeout: 60_000 }, async () => {
  const timing = await page.eval(`(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, out = {}, full = (p) => ({ ...p, proxy: { ...p.proxy, build: 'full' } });
    for (const framing of ['gizmo', 'portrait']) {
      const t0 = performance.now(); R.cpuPixels(M.withDefaults({ proxy: { build: 'full' } }), { framing, view: { yaw: 5 } }); const cold = performance.now() - t0;
      const gbuffer = R.stats().gbufferMs, shade = [];
      for (const key of M.PRESET_KEYS) shade.push(R.cpuPixels(full(M.applyPreset({}, key)), { framing, view: { yaw: 5 } }).shadeMs);
      shade.sort((a, b) => a - b);
      out[framing] = { median: shade[shade.length >> 1], max: shade.at(-1), gbuffer, cold };
    }
    return out;
  })()`);
  console.log('全身 CPU 192×132 着色耗时 (ms)', JSON.stringify(timing));
  for (const framing of ['gizmo', 'portrait']) {
    assert.ok(timing[framing].max <= 50, `${framing} 着色最大 ${timing[framing].max} ms`);
    assert.ok(timing[framing].gbuffer <= 250, `${framing} G-buffer ${timing[framing].gbuffer} ms`);
  }
});

test('全身 GPU：轮廓与着色和 CPU 一致、明暗方向一致，不新建 WebGL 上下文', { skip, timeout: 120_000 }, async (t) => {
  if (!hasWebGL) return t.skip('此环境没有 WebGL');
  await page.eval(FULL_ANALYZE);
  await page.eval("CanvasRelightRender.configure({ mode: 'gpu', adaptive: false, reset: true })");
  await page.eval("CanvasRelightRender.renderImage(CanvasRelightMath.withDefaults({}), { width: 64, height: 44 })");
  const before = await page.eval('({ size: window.__webgl.size, created: CanvasRelightRender.stats().created })');
  for (const [key, facing] of [['left', 0], ['right', 0], ['top', 0], ['under', 0], ['rembrandt', 45]]) {
    // 渲染后立刻读 WebGL 帧缓冲（行序自下而上，翻转），与同参数的 CPU 结果逐像素比较
    const r = await page.eval(`(() => {
      const R = CanvasRelightRender, p = CanvasRelightMath.applyPreset({ proxy: { build: 'full', facing: ${facing} } }, '${key}'), w = ${FULL_W}, h = ${FULL_H};
      const c = R.renderImage(p, { width: w, height: h, framing: 'portrait' });
      if (c.__relightPath !== 'gpu') throw new Error('没有走 GPU：' + c.__relightPath);
      const g = R.gl(), raw = new Uint8Array(w * h * 4), gpu = new Uint8Array(w * h * 4);
      g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, raw);
      for (let y = 0; y < h; y++) gpu.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      const cpu = R.cpuPixels(p, { width: w, height: h, framing: 'portrait' }).data;
      let s = '', o = ''; for (let i = 0; i < gpu.length; i += 8192) { s += String.fromCharCode(...gpu.subarray(i, i + 8192)); o += String.fromCharCode(...cpu.subarray(i, i + 8192)); }
      return { gpu: btoa(s), cpu: btoa(o), stats: __fullStats(gpu, w, h) };
    })()`);
    checkFull(key, r.stats, 'gpu');
    const cmp = compareImages(new Uint8Array(Buffer.from(r.gpu, 'base64')), new Uint8Array(Buffer.from(r.cpu, 'base64')), FULL_W, FULL_H);
    assert.ok(cmp.count > 2500 && cmp.alphaDiff <= cmp.count * 0.04, `${key} GPU / CPU 轮廓差 ${cmp.alphaDiff} / ${cmp.count}`);
    assert.ok(cmp.mean <= 4, `${key} GPU / CPU 着色平均 ΔE ${cmp.mean.toFixed(2)}（最大 ${cmp.worst.toFixed(1)}）`);
    console.log(`全身 GPU / CPU ${key}: 轮廓差 ${cmp.alphaDiff}/${cmp.count}，平均 ΔE ${cmp.mean.toFixed(2)}`);
  }
  const after = await page.eval('({ size: window.__webgl.size, created: CanvasRelightRender.stats().created, live: CanvasRelightRender.stats().live })');
  assert.deepEqual([after.size, after.created], [before.size, before.created], '全身渲染复用同一个 WebGL 上下文');
  assert.equal(after.live, 1, '整页只有 1 个活动 WebGL 上下文');
  assert.deepEqual(page.errors, []);
});

test('人偶三档：头像截到颈、半身截到腰、全身到脚（同一套部件）；俯仰只动头、朝向转全身', { skip, timeout: 60_000 }, async () => {
  await page.eval(FULL_ANALYZE);
  const r = await page.eval(`(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, w = 160, h = 240, out = {};
    const px = (proxy, framing = 'gizmo', view = { zoom: 0.6 }) => R.cpuPixels(M.withDefaults({ proxy, light: { type: 'lamp', azimuth: 20, elevation: 30 } }), { width: w, height: h, framing, view }).data;
    for (const build of ['head', 'bust', 'full']) {
      const cam = R.camera({ zoom: 0.6 }, 'gizmo', w, h, build), s = __fullStats(px({ build }), w, h);
      // 截断面：最低像素行 vs 截断高度的投影；头顶 y=0.5 的投影
      out[build] = { box: s.box, n: s.n, cut: { head: cam.project([0, -0.8, 0])[1], bust: cam.project([0, -2.2, 0])[1], full: cam.project([0, -6.97, 0])[1] }[build], top: cam.project([0, 0.5, 0])[1] };
    }
    const diff = (a, b) => { let n = 0; for (let i = 3; i < a.length; i += 4) n += (a[i] > 0) !== (b[i] > 0); return n; };
    const rows = (a, y0, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) n += a[(y * w + x) * 4 + 3] > 0; return n; };
    const flat = px({ build: 'full' }, 'portrait', {}), nod = px({ build: 'full', pitch: 20 }, 'portrait', {}), turn = px({ build: 'full', facing: 90 }, 'portrait', {});
    const neck = Math.round(R.camera({}, 'portrait', w, h, 'full').project([0, -0.9, 0])[1]);
    out.pitch = { total: diff(flat, nod), belowNeck: (() => { let n = 0; for (let i = neck * w; i < w * h; i++) n += (flat[i * 4 + 3] > 0) !== (nod[i * 4 + 3] > 0); return n; })() };
    out.facing = { front: __fullStats(flat, w, h).box, side: __fullStats(turn, w, h).box };
    return out;
  })()`);
  for (const build of ['head', 'bust', 'full']) {
    const b = r[build];
    assert.ok(Math.abs(b.box[1] - b.top) <= 3, `${build} 头顶对齐 ${JSON.stringify(b)}`);
    assert.ok(Math.abs(b.box[3] - b.cut) <= 3, `${build} 最低处 = 截断 / 脚底 ${JSON.stringify(b)}`);
  }
  assert.ok(r.pitch.total > 20 && r.pitch.belowNeck === 0, `俯仰只改变头部 ${JSON.stringify(r.pitch)}`);
  const width = (box) => box[2] - box[0];
  assert.ok(width(r.facing.side) < width(r.facing.front) * 0.6, `朝向 90° 时张开的手臂转到前后，剪影变窄 ${JSON.stringify(r.facing)}`);
  assert.deepEqual(page.errors, []);
});

test('全身取景：光球轨道按身高放大且始终在视野内，可拖动；缩略图缓存随体型失效；参考图按全身取景', { skip, timeout: 120_000 }, async () => {
  await page.eval(`CanvasRelightRender.configure({ mode: '${hasWebGL ? 'gpu' : 'cpu'}', adaptive: false })`);
  const geo = await page.eval(`(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, out = { outside: [], orbit: {}, center: {} };
    for (const build of ['head', 'bust', 'full']) {
      const [c, k] = R.orbit(M.withDefaults({ proxy: { build } }));
      out.orbit[build] = [c, k];
      // 取景中心 = 体型中心，落在 gizmo / portrait 画面正中
      out.center[build] = ['gizmo', 'portrait'].map((framing) => { const p = R.camera({}, framing, 360, 248, build).project(c); return Math.hypot(p[0] - 180, p[1] - 124); });
      // 光球：方位 × 仰角 × 距离 × 视角（含 ±60° 俯仰），投影都在 360×248 视窗内（离边 ≥ 10px）
      for (const yaw of [0, 40, -120]) for (const pitch of [0, 25, -20, 60, -60]) for (let az = -180; az < 180; az += 15) for (let el = -85; el <= 85; el += 5) for (const d of [0.8, 2, 4]) {
        const s = M.toXYZ(az, el, R.gizmoRadius(d) * k), q = R.camera({ yaw, pitch }, 'gizmo', 360, 248, build).project([c[0] + s.x, c[1] + s.y, c[2] + s.z]);
        if (!(q[0] >= 10 && q[0] <= 350 && q[1] >= 10 && q[1] <= 238 && q[2] > 0)) out.outside.push([build, yaw, pitch, az, el, d, q.map(Math.round)]);
      }
    }
    return out;
  })()`);
  const { head, bust, full } = geo.orbit;
  assert.ok(head[0][1] > bust[0][1] && bust[0][1] > full[0][1] && head[1] < bust[1] && bust[1] < full[1], `轨道中心随体型下移、半径随身高放大：${JSON.stringify(geo.orbit)}`);
  assert.ok(full[1] >= 3.5 && full[0][1] < -2.5, '全身轨道以身体中心为心');
  for (const build of ['head', 'bust', 'full']) assert.ok(Math.max(...geo.center[build]) < 1, `${build} 人物居中 ${geo.center[build]}`);
  assert.deepEqual(geo.outside.slice(0, 5), [], '光球始终在视野内');

  // 全身视窗：光球可命中、向左拖方位减小、整页仍只有一个 WebGL 上下文
  await page.eval(`window.__fullCanvas = Object.assign(document.createElement('canvas'), { tabIndex: 0 }); __fullCanvas.style.cssText = 'position:fixed;left:0;top:300px;width:360px;height:248px;touch-action:none';
    document.body.append(__fullCanvas); window.__fullChanges = [];
    window.__fullView = CanvasRelightRender.mountView(__fullCanvas, { params: CanvasRelightMath.withDefaults({ proxy: { build: 'full' }, light: { type: 'lamp', azimuth: 35, elevation: 35 } }), onChange: (p, info) => __fullChanges.push(info.phase) })`);
  await page.until('__fullCanvas.width > 0 && CanvasRelightRender.stats().frames > 0', 'full view frame');
  const [bx, by] = await page.eval('__fullView.lightScreenPosition()');
  assert.ok(bx > 10 && bx < 350 && by > 10 && by < 238, `光球在全身视窗内 ${bx},${by}`);
  assert.equal(await page.eval(`__fullView.hitTest(${bx + 15}, ${by})`), true);
  await page.mouse('mousePressed', bx, by + 300);
  for (let i = 1; i <= 5; i++) await page.mouse('mouseMoved', bx - i * 12, by + 300);
  await page.mouse('mouseReleased', bx - 60, by + 300);
  const moved = await page.eval('__fullView.getParams()');
  assert.ok(moved.light.azimuth < 30, `全身视窗拖光球：方位 ${moved.light.azimuth}`);
  assert.equal(moved.proxy.build, 'full');
  assert.deepEqual([await page.eval('__fullChanges[0]'), await page.eval('__fullChanges.at(-1)')], ['start', 'end']);
  const [nx, ny] = await page.eval('__fullView.lightScreenPosition()');
  assert.ok(Math.abs(nx - (bx - 60)) < 30 && Math.abs(ny - by) < 40, `光球跟手 ${nx},${ny}`);
  await page.eval('__fullView.destroy(); __fullCanvas.remove()');
  if (hasWebGL) assert.equal(await page.eval('CanvasRelightRender.stats().live'), 1);

  // 缩略图：只改体型也要重画；同参数不重画
  const thumbs = await page.eval(`(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 160, height: 120 }), R = CanvasRelightRender, M = CanvasRelightMath;
    const bust = M.applyPreset({}, 'left'), full = M.applyPreset({ proxy: { build: 'full' } }, 'left'), head = M.applyPreset({ proxy: { build: 'head' } }, 'left');
    return [R.renderThumbnail(c, bust), R.renderThumbnail(c, bust), R.renderThumbnail(c, full), R.renderThumbnail(c, full), R.renderThumbnail(c, head), R.renderThumbnail(c, full)];
  })()`);
  assert.deepEqual(thumbs, [true, false, true, false, true, true]);

  // 参考图：人物（全身、从头到脚）在左侧 66%，右上灰球仍在；无白色辅助线
  for (const mode of hasWebGL ? ['gpu', 'cpu'] : ['cpu']) {
    const r = await page.eval(`(async () => {
      CanvasRelightRender.configure({ mode: '${mode}', adaptive: false });
      const out = await CanvasRelightRender.exportReference(CanvasRelightMath.applyPreset({ proxy: { build: 'full' } }, 'rembrandt'));
      const img = new Image(); img.src = out.dataUrl; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let white = 0, fig = 0, ball = 0, top = c.height, bottom = -1, right = -1;
      for (let y = 0; y < c.height; y++) for (let xx = 0; xx < c.width; xx++) {
        const i = (y * c.width + xx) * 4, s = d[i] + d[i + 1] + d[i + 2];
        if (d[i] >= 250 && d[i + 1] >= 250 && d[i + 2] >= 250) white++;
        if (s > 300) { if (xx < c.width * 0.66) { fig++; top = Math.min(top, y); bottom = Math.max(bottom, y); right = Math.max(right, xx); } else if (y < c.height * 0.45) ball++; }
      }
      return { w: out.width, h: out.height, path: out.path, white, fig, ball, top, bottom, right };
    })()`);
    assert.deepEqual([r.w, r.h, r.path], [1024, 768, mode]);
    assert.equal(r.white, 0, '参考图不画光球 / 辅助线');
    assert.ok(r.fig > 15000 && r.ball > 2000, `全身人物与右上灰球都应受光 ${JSON.stringify(r)}`);
    assert.ok(r.bottom - r.top > 768 * 0.75 && r.top > 10 && r.bottom < 758 && r.right < 1024 * 0.66, `全身从头到脚完整入画、在左侧：${JSON.stringify(r)}`);
  }
  assert.deepEqual(page.errors, []);
});

test('截图与 30 格总览（RELIGHT_SHOTS=1 时写入 work/shots-relight/）', { skip: skip || (process.env.RELIGHT_SHOTS !== '1' && '未设置 RELIGHT_SHOTS=1'), timeout: 120_000 }, async () => {
  const out = join(work, 'shots-relight');
  mkdirSync(out, { recursive: true });
  const save = async (name, expression) => writeFileSync(join(out, name), Buffer.from((await page.eval(expression)).split(',')[1], 'base64'));
  await page.eval(`CanvasRelightRender.configure({ mode: '${hasWebGL ? 'gpu' : 'cpu'}', adaptive: false })`);
  const shots = { 'preset-left.png': 'left', 'preset-top.png': 'top', 'preset-under.png': 'under', 'preset-back.png': 'back', 'preset-moonlit.png': 'moonlit', 'preset-rembrandt.png': 'rembrandt' };
  for (const [name, key] of Object.entries(shots)) {
    await save(name, `CanvasRelightRender.renderImage(CanvasRelightMath.applyPreset({}, '${key}'), { width: 720, height: 496, guides: true, scale: 2, cpuW: 720 }).toDataURL()`);
  }
  await save('panel-soft-shading.png', `CanvasRelightRender.renderImage(CanvasRelightMath.withDefaults({ shading: 'soft' }), { width: 720, height: 496, guides: true, scale: 2, view: { yaw: 25, pitch: 12 }, cpuW: 720 }).toDataURL()`);
  // 全身：正面光、左侧光、顶光（带光球与轨道，略俯视）
  const fullShots = { 'full-body-front.png': "CanvasRelightMath.withDefaults({ proxy: { build: 'full' }, light: { type: 'lamp', azimuth: 0, elevation: 15, temperature: 5000, softness: 0.3 }, fill: 0.1, ambient: 0.15 })",
    'full-body-left.png': "CanvasRelightMath.applyPreset({ proxy: { build: 'full' } }, 'left')", 'full-body-top.png': "CanvasRelightMath.applyPreset({ proxy: { build: 'full' } }, 'top')" };
  for (const [name, params] of Object.entries(fullShots)) {
    await save(name, `CanvasRelightRender.renderImage(${params}, { width: 720, height: 496, guides: true, scale: 2, cpuW: 720, view: { yaw: 20, pitch: 12 } }).toDataURL()`);
  }
  // 人偶与参考线稿并排（参考图：work/relight-fixtures/mannequin-reference.webp）
  const refUrl = 'data:image/webp;base64,' + readFileSync(join(fixtures, 'mannequin-reference.webp')).toString('base64');
  await save('mannequin-vs-reference.png', `(async () => {
    const img = new Image(); img.src = '${refUrl}'; await img.decode();
    const H = 1000, W = Math.round(img.width * H / img.height), c = document.createElement('canvas'); c.width = W * 3; c.height = H;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(img, 0, 0, W, H);
    const light = { type: 'lamp', azimuth: 25, elevation: 25, temperature: 5000, softness: 0.5 };
    x.drawImage(CanvasRelightRender.renderImage(CanvasRelightMath.withDefaults({ proxy: { build: 'full' }, light, shading: 'soft', fill: 0.3, ambient: 0.35 }), { width: W, height: H, framing: 'portrait', cpuW: W }), W, 0);
    x.drawImage(CanvasRelightRender.renderImage(CanvasRelightMath.withDefaults({ proxy: { build: 'full', facing: 45 }, light, fill: 0.3, ambient: 0.35 }), { width: W, height: H, framing: 'portrait', cpuW: W }), 2 * W, 0);
    x.font = '22px sans-serif'; x.fillStyle = '#888'; x.fillText('参考线稿', 16, 34); x.fillStyle = '#ddd'; x.fillText('人偶 · 柔和', W + 16, 34); x.fillText('人偶 · 研究图 · 右¾', 2 * W + 16, 34);
    return c.toDataURL();
  })()`);
  await save('reference-full-rembrandt.png', `CanvasRelightRender.exportReference(CanvasRelightMath.applyPreset({ proxy: { build: 'full' } }, 'rembrandt')).then((r) => r.dataUrl)`);
  await save('reference-rembrandt.png', `CanvasRelightRender.exportReference(CanvasRelightMath.applyPreset({}, 'rembrandt')).then((r) => r.dataUrl)`);
  // 6 × 5 总览：列 = 方位，行 = 仰角；同一石膏头、同一暖色灯光
  await save('overview.png', `(() => {
    const cols = [-90, -45, 0, 45, 90, 180], rows = [75, 40, 10, -20, -55], W = 256, H = 192, c = document.createElement('canvas');
    c.width = W * cols.length; c.height = H * rows.length;
    const x = c.getContext('2d');
    rows.forEach((el, j) => cols.forEach((az, i) => {
      const p = CanvasRelightMath.withDefaults({ light: { type: 'lamp', azimuth: az, elevation: el, temperature: 4300, softness: 0.3 }, ambient: 0.2, fill: 0.1 });
      x.drawImage(CanvasRelightRender.renderImage(p, { width: W, height: H, framing: 'portrait', cpuW: W }), i * W, j * H);
      x.fillStyle = 'rgba(255,255,255,0.7)'; x.font = '12px sans-serif'; x.fillText('θ ' + az + '°  φ ' + el + '°', i * W + 8, j * H + 18);
    }));
    x.strokeStyle = '#000'; x.lineWidth = 2;
    for (let i = 1; i < cols.length; i++) { x.beginPath(); x.moveTo(i * W, 0); x.lineTo(i * W, c.height); x.stroke(); }
    for (let j = 1; j < rows.length; j++) { x.beginPath(); x.moveTo(0, j * H); x.lineTo(c.width, j * H); x.stroke(); }
    return c.toDataURL();
  })()`);
  assert.ok(existsSync(join(out, 'overview.png')));
});
