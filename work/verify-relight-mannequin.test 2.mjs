// 体积人偶（design-mannequin-sdf.md）：MSDF 解析、加载回退、GPU / CPU 一致、明暗方向、三档取景、上下文与性能。
// 只用测试里生成的合成体积（球 + 胶囊人形，7.5 头身），不依赖 outputs/mannequin/ 是否存在；无头 Chrome（SwiftShader WebGL），不联网。
// RELIGHT_SHOTS=1 且存在真实体积时另写截图（work/shots-relight/stl-*.png）；RELIGHT_MANNEQUIN=<bin> RELIGHT_LABEL=<名> 指定体积与正面图名。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

const browser = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = fileURLToPath(new URL('.', import.meta.url));
const skip = existsSync(browser) ? false : 'Google Chrome is not installed';

// ---- 合成体积：Y 向上、脚底 0、头顶 7.5、正面 +Z（鼻尖小球标正面）；只用球与胶囊 ----
function header(n, voxel, dmax, min, { magic = 'MSDF', version = 1 } = {}) {
  const h = Buffer.alloc(34);
  h.write(magic, 0, 'latin1'); h.writeUInt16LE(version, 4);
  n.forEach((v, i) => h.writeUInt16LE(v, 6 + 2 * i));
  h.writeFloatLE(voxel, 14); h.writeFloatLE(dmax, 18);
  min.forEach((v, i) => h.writeFloatLE(v, 22 + 4 * i));
  return h;
}
function synthVolume(voxel = 0.05, dmax = 0.3) {
  const cap = (x, y, z, a, b, r) => {
    const px = x - a[0], py = y - a[1], pz = z - a[2], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const t = Math.min(1, Math.max(0, (px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz || 1)));
    return Math.hypot(px - ux * t, py - uy * t, pz - uz * t) - r;
  };
  // 头身比例仿照真实动漫体积：头大（头顶 7.5、下巴约 6.2）、颈到 5.7、腰约 4.65
  const parts = [[[0, 6.85, 0], [0, 6.85, 0], 0.65], [[0, 6.75, 0.62], [0, 6.75, 0.62], 0.08], [[0, 6.3, 0], [0, 5.6, 0], 0.17], [[0, 5.2, 0], [0, 4.35, 0], 0.5], [[-0.25, 3.9, 0], [0.25, 3.9, 0], 0.42]];
  for (const s of [-1, 1]) parts.push([[0.6 * s, 5.45, 0], [1.35 * s, 3.5, 0.05], 0.14], [[0.28 * s, 3.7, 0], [0.25 * s, 0.19, 0], 0.19], [[0.25 * s, 0.1, 0], [0.25 * s, 0.1, 0.35], 0.1]);
  const min = [-1.85, -0.35, -0.85], n = [Math.round(3.7 / voxel) + 1, Math.round(8.2 / voxel) + 1, Math.round(1.75 / voxel) + 1], data = Buffer.alloc(n[0] * n[1] * n[2]);
  for (let k = 0, i = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let x = 0; x < n[0]; x++, i++) {
    const p = [min[0] + x * voxel, min[1] + j * voxel, min[2] + k * voxel];
    const d = Math.min(...parts.map(([a, b, r]) => cap(...p, a, b, r)));
    data[i] = Math.max(0, Math.min(255, Math.round(128 + d / dmax * 127)));
  }
  return Buffer.concat([header(n, voxel, dmax, min), data]);
}

// ---- 无头 Chrome ----
class Page {
  constructor(socket) {
    this.socket = socket; this.id = 0; this.waiting = new Map(); this.errors = [];
    socket.addEventListener('message', ({ data }) => {
      const m = JSON.parse(data);
      if (m.id && this.waiting.has(m.id)) {
        const { ok, fail } = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error) fail(new Error(m.error.message)); else ok(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) this.errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    });
  }
  send(method, params = {}) { const id = ++this.id; this.socket.send(JSON.stringify({ id, method, params })); return new Promise((ok, fail) => this.waiting.set(id, { ok, fail })); }
  async eval(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  async until(expression, label = expression, timeout = 8000) {
    const end = Date.now() + timeout;
    let v;
    while (Date.now() < end) { if ((v = await this.eval(expression))) return v; await sleep(30); }
    throw new Error(`Timed out waiting for ${label} (last ${JSON.stringify(v)})`);
  }
  async open(url) { await this.send('Page.navigate', { url }); await this.until("document.readyState==='complete' && !!window.CanvasRelightRender", 'renderer loaded'); }
}

const pageHtml = () => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111">
<canvas id="view" style="display:block;width:360px;height:248px"></canvas>
<script>
window.__webgl = new Set();
const original = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (type, ...rest) { const c = original.call(this, type, ...rest); if (c && /webgl/.test(type)) window.__webgl.add(this); return c; };
window.__bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
window.__b64 = (d) => { let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return btoa(s); };
window.__stats = (d, w, h) => {
  const luma = (i) => 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
  let x0 = w, x1 = -1, y0 = h, y1 = -1, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2, third = (y1 - y0) / 3, mean = (fn) => { let s = 0, c = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (d[i * 4 + 3] > 0 && fn(x, y)) { s += luma(i); c++; } } return c ? s / c : NaN; };
  return { n, box: [x0, y0, x1, y1], left: mean((x) => x < cx - 1), right: mean((x) => x > cx + 1), upper: mean((x, y) => y < y0 + third), lower: mean((x, y) => y > y1 - third) };
};
</script>
<script>${readFileSync(join(work, 'relight-math.js'), 'utf8')}</script>
<script>${readFileSync(join(work, 'relight-render.js'), 'utf8')}</script>`;

function lab(r, g, b) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [R, G, B] = [lin(r), lin(g), lin(b)], f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function compare(a, b, n) {
  let alphaDiff = 0, sum = 0, count = 0;
  for (let i = 0; i < n; i++) {
    const p = a[i * 4 + 3] > 0, q = b[i * 4 + 3] > 0;
    if (p !== q) { alphaDiff++; continue; }
    if (!p) continue;
    const x = lab(a[i * 4], a[i * 4 + 1], a[i * 4 + 2]), y = lab(b[i * 4], b[i * 4 + 1], b[i * 4 + 2]);
    sum += Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); count++;
  }
  return { alphaDiff, count, mean: count ? sum / count : 0 };
}
const bytes = (b64) => new Uint8Array(Buffer.from(b64, 'base64'));

let sandbox, chrome, page, server, origin, hasWebGL = false;
const hits = {}, synth = synthVolume();
const bad = Buffer.concat([header([4, 4, 4], 0.1, 0.3, [0, 0, 0], { magic: 'NOPE' }), Buffer.alloc(64)]);

before(async () => {
  if (skip) return;
  sandbox = mkdtempSync(join(tmpdir(), 'relight-mannequin-'));
  writeFileSync(join(sandbox, 'page.html'), pageHtml());
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    hits[path] = (hits[path] || 0) + 1;
    const body = { '/page.html': pageHtml(), '/relight-mannequin.bin': synth, '/bad.bin': bad }[path];
    if (!body) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': path.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  const profile = join(sandbox, 'profile');
  chrome = spawn(browser, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1200,900', 'about:blank'], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const [port] = readFileSync(portFile, 'utf8').split('\n');
  let target;
  for (let i = 0; i < 50 && !target; i++) { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(({ type }) => type === 'page'); if (!target) await sleep(100); }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.addEventListener('open', ok, { once: true }); socket.addEventListener('error', fail, { once: true }); });
  page = new Page(socket);
  await page.send('Runtime.enable');
  await page.send('Page.enable');
  await page.open('file://' + join(sandbox, 'page.html'));
  hasWebGL = await page.eval("!!document.createElement('canvas').getContext('webgl')");
});

after(async () => {
  page?.socket.close();
  server?.close();
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) { chrome.kill(); await once(chrome, 'exit'); }
  if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const PROC = "__b64(CanvasRelightRender.cpuPixels(CanvasRelightMath.applyPreset({ proxy: { build: 'full' } }, 'rembrandt'), { width: 96, height: 140, framing: 'portrait' }).data)";

test('非 http 页面：loadMannequin 直接返回 false，不发请求、不报错', { skip, timeout: 30_000 }, async () => {
  const r = await page.eval(`(async () => {
    const a = await CanvasRelightRender.loadMannequin(), b = await CanvasRelightRender.loadMannequin();
    return { a, b, resources: performance.getEntriesByType('resource').length, mannequin: CanvasRelightRender.stats().mannequin };
  })()`);
  assert.deepEqual(r, { a: false, b: false, resources: 0, mannequin: null });
  assert.deepEqual(page.errors, []);
});

test('格式解析：非法输入一律返回 false 且不改动人偶；加载 404 / 格式错误回退程序化人偶、每个地址只请求一次', { skip, timeout: 60_000 }, async () => {
  await page.open(origin + '/page.html');
  await page.eval("CanvasRelightRender.configure({ mode: 'cpu', adaptive: false })");
  const before = await page.eval(PROC);
  const good = synthVolume(0.25);
  const cases = {
    empty: Buffer.alloc(0), short: good.subarray(0, 30), magic: bad, version: Buffer.concat([header([4, 4, 4], 0.1, 0.3, [0, 0, 0], { version: 2 }), Buffer.alloc(64)]),
    dims: Buffer.concat([header([1, 4, 4], 0.1, 0.3, [0, 0, 0]), Buffer.alloc(64)]), voxel: Buffer.concat([header([4, 4, 4], NaN, 0.3, [0, 0, 0]), Buffer.alloc(64)]),
    negative: Buffer.concat([header([4, 4, 4], 0.1, -1, [0, 0, 0]), Buffer.alloc(64)]), origin: Buffer.concat([header([4, 4, 4], 0.1, 0.3, [0, Infinity, 0]), Buffer.alloc(64)]),
    truncated: good.subarray(0, good.length - 1),
  };
  for (const [name, buf] of Object.entries(cases)) {
    assert.equal(await page.eval(`CanvasRelightRender.setMannequin(__bytes('${buf.toString('base64')}'))`), false, name);
  }
  assert.equal(await page.eval('CanvasRelightRender.stats().mannequin'), null);
  const loads = await page.eval(`(async () => {
    const R = CanvasRelightRender, out = [];
    for (const url of ['/missing.bin', '/bad.bin', '/missing.bin', '/bad.bin']) out.push(await R.loadMannequin(url));
    return out;
  })()`);
  assert.deepEqual(loads, [false, false, false, false]);
  assert.deepEqual([hits['/missing.bin'], hits['/bad.bin']], [1, 1], '失败后不重复请求');
  assert.equal(await page.eval('CanvasRelightRender.stats().mannequin'), null);
  assert.equal(await page.eval(PROC), before, '失败后仍是程序化人偶（逐像素不变）');
  // 合法的小体积可以装上，setMannequin(null) 回到程序化人偶且逐像素一致
  assert.equal(await page.eval(`CanvasRelightRender.setMannequin(__bytes('${good.toString('base64')}'))`), true);
  assert.notEqual(await page.eval(PROC), before);
  assert.equal(await page.eval('CanvasRelightRender.setMannequin(null)'), true);
  assert.equal(await page.eval(PROC), before, '卸下体积后逐像素回到程序化人偶');
  assert.deepEqual(page.errors, []);
});

test('加载成功：视窗自动重画、缩略图缓存失效、地址只请求一次；整页仍 1 个 WebGL 上下文', { skip, timeout: 60_000 }, async () => {
  await page.eval(`CanvasRelightRender.configure({ mode: '${hasWebGL ? 'gpu' : 'cpu'}', adaptive: false, reset: true })`);
  await page.eval("window.__view = CanvasRelightRender.mountView(document.getElementById('view'), { params: CanvasRelightMath.applyPreset({}, 'left') })");
  await page.until('CanvasRelightRender.stats().frames > 0', 'first frame');
  await sleep(300);
  const r = await page.eval(`(async () => {
    const R = CanvasRelightRender, M = CanvasRelightMath, c = Object.assign(document.createElement('canvas'), { width: 120, height: 90 }), p = M.applyPreset({}, 'top');
    const t = [R.renderThumbnail(c, p), R.renderThumbnail(c, p)], frames = R.stats().frames;
    const ok = await R.loadMannequin(), again = await R.loadMannequin();
    await new Promise((done) => setTimeout(done, 400));
    t.push(R.renderThumbnail(c, p), R.renderThumbnail(c, p));
    return { ok, again, thumbs: t, redrawn: R.stats().frames > frames, mannequin: R.stats().mannequin, path: R.stats().path };
  })()`);
  assert.equal(r.ok, true);
  assert.equal(r.again, true);
  assert.equal(hits['/relight-mannequin.bin'], 1, '成功后不重复请求');
  assert.deepEqual(r.thumbs, [true, false, true, false], '换人偶后缩略图重画一次');
  assert.ok(r.redrawn, '已挂载的视窗自动重画');
  assert.deepEqual(r.mannequin.n, [75, 165, 36]);
  if (hasWebGL) {
    assert.equal(r.path, 'gpu');
    assert.ok(r.mannequin.tex && r.mannequin.tex.w <= 16384, `体积图集 ${JSON.stringify(r.mannequin.tex)}`);
    assert.equal(await page.eval('window.__webgl.size'), 1);
    assert.equal(await page.eval('CanvasRelightRender.stats().live'), 1);
  }
  assert.deepEqual(page.errors, []);
});

const W = 132, H = 192;
function checkLight(key, s, msg) {
  if (key === 'left') assert.ok(s.left >= 1.2 * s.right, msg);
  if (key === 'right') assert.ok(s.right >= 1.2 * s.left, msg);
  if (key === 'top') assert.ok(s.upper > 1.1 * s.lower, msg);
  if (key === 'under') assert.ok(s.lower > 1.1 * s.upper, msg);
}

test('体积人偶 CPU：左右上下光向的明暗关系（三档体型）', { skip, timeout: 60_000 }, async () => {
  await page.eval("CanvasRelightRender.configure({ mode: 'cpu', adaptive: false })");
  for (const build of ['head', 'bust', 'full']) for (const key of ['left', 'right', 'top', 'under']) {
    const s = await page.eval(`__stats(CanvasRelightRender.cpuPixels(CanvasRelightMath.applyPreset({ proxy: { build: '${build}' } }, '${key}'), { width: ${W}, height: ${H}, framing: 'portrait' }).data, ${W}, ${H})`);
    assert.ok(s.n > 2000, `${build} ${key} 人物像素 ${s.n}`);
    checkLight(key, s, `cpu ${build} ${key} ${JSON.stringify(s)}`);
  }
  assert.deepEqual(page.errors, []);
});

test('体积人偶 GPU / CPU：轮廓与着色一致、明暗方向一致；图集降采样仍一致；不新建上下文', { skip, timeout: 180_000 }, async (t) => {
  if (!hasWebGL) return t.skip('此环境没有 WebGL');
  await page.eval("CanvasRelightRender.configure({ mode: 'gpu', adaptive: false, reset: true })");
  await page.eval('CanvasRelightRender.renderImage(CanvasRelightMath.withDefaults({}), { width: 64, height: 44 })');
  const before = await page.eval('({ size: window.__webgl.size, created: CanvasRelightRender.stats().created })');
  const run = async (build, key, facing) => {
    const r = await page.eval(`(() => {
      const R = CanvasRelightRender, p = CanvasRelightMath.applyPreset({ proxy: { build: '${build}', facing: ${facing} } }, '${key}'), w = ${W}, h = ${H};
      const c = R.renderImage(p, { width: w, height: h, framing: 'portrait' });
      if (c.__relightPath !== 'gpu') throw new Error('没有走 GPU：' + c.__relightPath);
      const g = R.gl(), raw = new Uint8Array(w * h * 4), gpu = new Uint8Array(w * h * 4);
      g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, raw);
      for (let y = 0; y < h; y++) gpu.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      return { gpu: __b64(gpu), cpu: __b64(R.cpuPixels(p, { width: w, height: h, framing: 'portrait' }).data), stats: __stats(gpu, w, h) };
    })()`);
    return { ...compare(bytes(r.gpu), bytes(r.cpu), W * H), stats: r.stats };
  };
  for (const build of ['head', 'bust', 'full']) for (const [key, facing] of [['left', 0], ['right', 0], ['top', 0], ['under', 0], ['rembrandt', 45]]) {
    const c = await run(build, key, facing);
    checkLight(key, c.stats, `gpu ${build} ${key} ${JSON.stringify(c.stats)}`);
    assert.ok(c.count > 2000 && c.alphaDiff <= c.count * 0.04, `${build} ${key} GPU / CPU 轮廓差 ${c.alphaDiff} / ${c.count}`);
    assert.ok(c.mean <= 4, `${build} ${key} GPU / CPU 平均 ΔE ${c.mean.toFixed(2)}`);
    console.log(`体积 GPU / CPU ${build} ${key}: 轮廓差 ${c.alphaDiff}/${c.count}，平均 ΔE ${c.mean.toFixed(2)}`);
  }
  // 纹理上限 256：图集放不下 → 隔点降采样，仍与 CPU 大体一致
  await page.eval('CanvasRelightRender.configure({ texMax: 256 })');
  const c = await run('full', 'left', 0), tex = await page.eval('CanvasRelightRender.stats().mannequin.tex');
  await page.eval('CanvasRelightRender.configure({ texMax: 0 })');
  assert.ok(tex.w <= 256 && tex.h <= 256 && tex.n[1] < 165, `降采样图集 ${JSON.stringify(tex)}`);
  assert.ok(c.alphaDiff <= c.count * 0.08 && c.mean <= 6, `降采样 GPU / CPU ${JSON.stringify(c)}`);
  const after = await page.eval('({ size: window.__webgl.size, created: CanvasRelightRender.stats().created, live: CanvasRelightRender.stats().live })');
  assert.deepEqual([after.size, after.created, after.live], [before.size, before.created, 1], '换人偶 / 降采样都复用同一个 WebGL 上下文');
  assert.deepEqual(page.errors, []);
});

test('体积人偶三档取景：头顶对齐、头像截到颈、半身截到腰、全身到脚且居中；朝向转全身、俯仰整体前后倾', { skip, timeout: 60_000 }, async () => {
  await page.eval("CanvasRelightRender.configure({ mode: 'cpu', adaptive: false })");
  const r = await page.eval(`(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, w = 160, h = 240, out = {};
    const px = (proxy, framing = 'gizmo', view = { zoom: 0.6 }) => R.cpuPixels(M.withDefaults({ proxy, light: { type: 'lamp', azimuth: 20, elevation: 30 } }), { width: w, height: h, framing, view }).data;
    for (const build of ['head', 'bust', 'full']) {
      const cam = R.camera({ zoom: 0.6 }, 'gizmo', w, h, build), s = __stats(px({ build }), w, h), port = __stats(px({ build }, 'portrait', {}), w, h);
      out[build] = { box: s.box, port: port.box, top: cam.project([0, 0.5, 0])[1], cut: cam.project([0, { head: -1.4, bust: -2.35, full: -7 }[build], 0])[1] };
    }
    const diff = (a, b) => { let n = 0; for (let i = 3; i < a.length; i += 4) n += (a[i] > 0) !== (b[i] > 0); return n; };
    const flat = px({ build: 'full' }, 'portrait', {}), nod = px({ build: 'full', pitch: 20 }, 'portrait', {}), turn = px({ build: 'full', facing: 90 }, 'portrait', {});
    out.pitch = diff(flat, nod); out.facing = { front: __stats(flat, w, h).box, side: __stats(turn, w, h).box };
    return out;
  })()`);
  for (const build of ['head', 'bust', 'full']) {
    const b = r[build];
    assert.ok(Math.abs(b.box[1] - b.top) <= 3, `${build} 头顶对齐 ${JSON.stringify(b)}`);
    assert.ok(Math.abs(b.box[3] - b.cut) <= 3, `${build} 最低处 = 截断 / 脚底 ${JSON.stringify(b)}`);
    assert.ok(b.port[1] >= 2, `${build} portrait 头顶入画 ${JSON.stringify(b)}`);
  }
  const [x0, y0, x1, y1] = r.full.port;
  assert.ok(y1 - y0 >= 240 * 0.8 && y1 <= 237 && Math.abs((x0 + x1) / 2 - 80) <= 3, `全身 portrait 从头到脚居中 ${r.full.port}`);
  assert.ok(r.bust.port[3] >= 228 && r.head.port[3] >= 200, `半身 / 头像截断面贴近画面底边 ${r.bust.port} ${r.head.port}`);
  assert.ok(r.pitch > 50, `俯仰让全身前后倾 ${r.pitch}`);
  const width = (box) => box[2] - box[0];
  assert.ok(width(r.facing.side) < width(r.facing.front) * 0.6, `朝向 90° 剪影变窄 ${JSON.stringify(r.facing)}`);
  assert.deepEqual(page.errors, []);
});

test('体积人偶 CPU 性能：192×132 取景（G-buffer + 着色）≤ 80 ms', { skip, timeout: 60_000 }, async () => {
  const timing = await page.eval(`(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, out = {};
    R.cpuPixels(M.withDefaults({}), { view: { yaw: 1 } });
    for (const build of ['head', 'bust', 'full']) for (const framing of ['gizmo', 'portrait']) {
      const times = [];
      for (let i = 0; i < 3; i++) { const t0 = performance.now(); R.cpuPixels(M.applyPreset({ proxy: { build } }, 'rembrandt'), { framing, view: { yaw: 11 + i } }); times.push(performance.now() - t0); }
      out[build + '/' + framing] = Math.min(...times);
    }
    return out;
  })()`);
  console.log('体积人偶 CPU 192×132 整帧耗时 (ms)', JSON.stringify(timing));
  for (const [k, ms] of Object.entries(timing)) assert.ok(ms <= 80, `${k} ${ms.toFixed(1)} ms`);
});

test('体积人偶参考图：GPU / CPU 都能导出，人物与灰球受光', { skip, timeout: 60_000 }, async () => {
  for (const mode of hasWebGL ? ['gpu', 'cpu'] : ['cpu']) {
    const r = await page.eval(`(async () => {
      CanvasRelightRender.configure({ mode: '${mode}', adaptive: false });
      const out = await CanvasRelightRender.exportReference(CanvasRelightMath.applyPreset({ proxy: { build: 'full' } }, 'rembrandt'), { width: 512, height: 384 });
      const img = new Image(); img.src = out.dataUrl; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let fig = 0, ball = 0;
      for (let y = 0; y < c.height; y++) for (let xx = 0; xx < c.width; xx++) { const i = (y * c.width + xx) * 4; if (d[i] + d[i + 1] + d[i + 2] > 300) { if (xx < c.width * 0.66) fig++; else ball++; } }
      return { path: out.path, fig, ball };
    })()`);
    assert.equal(r.path, mode);
    assert.ok(r.fig > 1500 && r.ball > 500, `${mode} ${JSON.stringify(r)}`);
  }
  assert.deepEqual(page.errors, []);
});

// ---- 截图（真实体积，仅本机目视）----
const real = resolve(process.env.RELIGHT_MANNEQUIN || join(work, '..', 'outputs', 'mannequin', 'relight-mannequin.bin'));
test('真实体积截图（RELIGHT_SHOTS=1 且体积存在时写入 work/shots-relight/stl-*.png）', { skip: skip || (process.env.RELIGHT_SHOTS !== '1' && '未设置 RELIGHT_SHOTS=1') || (!existsSync(real) && '没有真实体积'), timeout: 300_000 }, async () => {
  const out = join(work, 'shots-relight'), label = process.env.RELIGHT_LABEL || '';
  mkdirSync(out, { recursive: true });
  const save = async (name, expression) => writeFileSync(join(out, name), Buffer.from((await page.eval(expression)).split(',')[1], 'base64'));
  await page.eval(`CanvasRelightRender.configure({ mode: '${hasWebGL ? 'gpu' : 'cpu'}', adaptive: false })`);
  assert.equal(await page.eval(`CanvasRelightRender.setMannequin(__bytes('${readFileSync(real).toString('base64')}'))`), true, '真实体积格式正确');
  console.log('真实体积', JSON.stringify(await page.eval('CanvasRelightRender.stats().mannequin')));
  const front = "CanvasRelightMath.withDefaults({ proxy: { build: 'full' }, light: { type: 'lamp', azimuth: 25, elevation: 25, temperature: 5000, softness: 0.4 }, fill: 0.3, ambient: 0.35 })";
  // 正面 / 头部特写 / 背面 / 侧面：判断朝向
  await save(`stl-front${label ? '-' + label : ''}.png`, `(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, W = 480, H = 720, c = document.createElement('canvas'); c.width = W * 3; c.height = H;
    const x = c.getContext('2d'), p = ${front};
    x.drawImage(R.renderImage(p, { width: W, height: H, framing: 'portrait', cpuW: W }), 0, 0);
    x.drawImage(R.renderImage({ ...p, proxy: { build: 'head' } }, { width: W, height: H, framing: 'portrait', cpuW: W }), W, 0);
    x.drawImage(R.renderImage({ ...p, proxy: { build: 'full', facing: 90 } }, { width: W, height: H, framing: 'portrait', cpuW: W }), 2 * W, 0);
    x.font = '22px sans-serif'; x.fillStyle = '#ddd'; x.fillText('正面（+Z 朝观者）', 16, 34); x.fillText('头像', W + 16, 34); x.fillText('朝向 90°（脸朝画面右）', 2 * W + 16, 34);
    return c.toDataURL();
  })()`);
  if (label) return;
  for (const build of ['head', 'bust', 'full']) {
    await save(`stl-${build}.png`, `CanvasRelightRender.renderImage(CanvasRelightMath.applyPreset({ proxy: { build: '${build}' } }, 'rembrandt'), { width: 720, height: 496, guides: true, scale: 2, cpuW: 720, view: { yaw: 15, pitch: 8 } }).toDataURL()`);
  }
  await save('stl-overview.png', `(() => {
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
  const timing = await page.eval(`(() => {
    const R = CanvasRelightRender, M = CanvasRelightMath, out = {};
    R.configure({ mode: 'cpu' });
    for (const build of ['head', 'bust', 'full']) for (const framing of ['gizmo', 'portrait']) {
      const t0 = performance.now(); R.cpuPixels(M.applyPreset({ proxy: { build } }, 'rembrandt'), { framing, view: { yaw: 3 } }); out[build + '/' + framing] = +(performance.now() - t0).toFixed(1);
    }
    return out;
  })()`);
  console.log('真实体积 CPU 192×132 整帧耗时 (ms)', JSON.stringify(timing));
  await page.eval('CanvasRelightRender.setMannequin(null)');
});
