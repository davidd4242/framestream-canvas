// Browser checks for the relight card UI (F4) and generation flow (F6) in work/design-relight.md.
// Builds the single-file canvas, serves it with a mock POST /relight on 127.0.0.1 and drives headless Chrome
// (SwiftShader WebGL, with getContext wrapped to count WebGL contexts). Nothing here talks to a real image model.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { after, before, test } from 'node:test';

const browser = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = fileURLToPath(new URL('.', import.meta.url));
const skip = existsSync(browser) ? false : 'Google Chrome is not installed';
const shots = process.env.RELIGHT_SHOTS ? resolve(work, 'shots-relight') : '';

// ---- 合成立绘（160×240，透明背景）：头、身体两块纯色；drift 模式把模型图右移 10% ----
const W = 160, H = 240;
function encodePng(width, height, rgba) {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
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
function character(shift = 0, background = [0, 0, 0, 0]) {
  const pixels = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = x - shift;
    const head = (sx - 80) ** 2 + (y - 70) ** 2 <= 38 ** 2;
    const eye = ((sx - 66) ** 2 + (y - 66) ** 2 <= 25) || ((sx - 94) ** 2 + (y - 66) ** 2 <= 25);
    const body = sx >= 44 && sx < 116 && y >= 112 && y < 236;
    const color = eye ? [40, 40, 60, 255] : head ? [242, 199, 165, 255] : body ? [59, 111, 181, 255] : background;
    pixels.set(color, (y * W + x) * 4);
  }
  return encodePng(W, H, pixels);
}
const sourcePng = character();
const seed = (title) => '#seed=' + Buffer.from(JSON.stringify({ title, fields: { subject: '立绘' },
  references: [{ name: '立绘', dataUrl: `data:image/png;base64,${sourcePng.toString('base64')}` }] })).toString('base64url');

// ---- mock /relight ----
const mock = { mode: 'ok', requests: [], open: new Set() };
function readPng(dataUrl) {
  const [head, data] = String(dataUrl).split(',');
  if (head !== 'data:image/png;base64') return null;
  return Buffer.from(data, 'base64');
}

let sandbox, html, server, origin, chrome, cdp;

class Page {
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.waiting = new Map();
    this.errors = [];
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id && this.waiting.has(message.id)) {
        const { resolve: done, reject } = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else done(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        this.errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done, reject) => this.waiting.set(id, { resolve: done, reject }));
  }

  async eval(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }

  async until(expression, label = expression, timeout = 6000) {
    const end = Date.now() + timeout;
    let value;
    while (Date.now() < end) {
      value = await this.eval(expression);
      if (value) return value;
      await sleep(40);
    }
    throw new Error(`Timed out waiting for ${label} (last value ${JSON.stringify(value)})`);
  }

  async open(url) {
    this.errors = [];
    await this.send('Page.navigate', { url: 'about:blank' });
    await this.send('Page.navigate', { url });
    await this.until("document.readyState==='complete' && document.getElementById('save-status')?.textContent!=='正在打开'", 'canvas start');
  }

  async reload() {
    this.errors = [];
    await this.send('Page.reload', {});
    await sleep(100);
    await this.until("document.readyState==='complete' && document.getElementById('save-status')?.textContent!=='正在打开'", 'canvas reload');
  }

  mouse(type, x, y, extra = {}) {
    return this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  }

  async key(key, code, keyCode, modifiers = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
  }

  undo() { return this.key('z', 'KeyZ', 90, 4); }
  redo() { return this.key('z', 'KeyZ', 90, 4 | 8); }

  nodes() {
    return this.eval(`[...document.querySelectorAll('.node[data-node]')].map((card) => {
      const header = card.querySelector('.node-header').getBoundingClientRect();
      return {id:card.dataset.node,type:card.className.split(' ')[1],x:Math.round(header.left+24),y:Math.round(header.top+header.height/2),
        selected:card.classList.contains('selected'),foot:card.querySelector('.node-foot span')?.textContent ?? '',text:card.textContent};
    })`);
  }

  viewport(width, height) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  }

  click(selector) {
    return this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.click(); return true; })()`);
  }

  shot(name) {
    if (!shots) return null;
    mkdirSync(shots, { recursive: true });
    return this.send('Page.captureScreenshot', { format: 'png' }).then(({ data }) => writeFileSync(resolve(shots, name), Buffer.from(data, 'base64')));
  }
}

before(async () => {
  if (skip) return;
  sandbox = mkdtempSync(resolve(work, 'relight-ui-'));
  const output = resolve(sandbox, 'canvas.html');
  execFileSync('python3', [resolve(work, 'build.py'), '--ui-dir', resolve(work, 'final-ui'), '--output', output]);
  html = readFileSync(output);
  server = createServer(async (request, response) => {
    if (request.method === 'POST' && request.url === '/relight') {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      let body = null;
      try { body = JSON.parse(raw); } catch { /* recorded as null */ }
      mock.requests.push(body);
      const json = (code, value) => response.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
      if (mock.mode === 'fail') return json(422, { error: '打光模型未接受这次请求（测试）。' });
      // missing：旧版预览服务没有 /relight，返回 404。
      if (mock.mode === 'missing') return json(404, { error: '接口不存在。' });
      // partial：本轮第 1 张 404，第 2 张挂起（打光任务仍在运行），之后成功。
      if (mock.mode === 'partial') {
        mock.partial = (mock.partial || 0) + 1;
        if (mock.partial === 1) return json(404, { error: '接口不存在。' });
        if (mock.partial === 2) {
          mock.open.add(response);
          response.on('close', () => mock.open.delete(response));
          return;
        }
      }
      if (mock.mode === 'hang') {
        mock.open.add(response);
        response.on('close', () => mock.open.delete(response));
        return;
      }
      const image = readPng(body?.source?.dataUrl);
      if (!image) return json(400, { error: '打光测试需要有效的源图 PNG。' });
      // drift：返回一张明显右移的同角色图（构图被改）；ok：原样返回（漂移 ≈ 0）。
      const out = mock.mode === 'drift' ? character(Math.round(W / 5), [128, 128, 128, 255]) : image;
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(out);
      return;
    }
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
  const profile = resolve(sandbox, 'profile');
  chrome = spawn(browser, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = resolve(profile, 'DevToolsActivePort');
  for (let attempt = 0; attempt < 100 && !existsSync(portFile); attempt++) await sleep(100);
  const [port] = readFileSync(portFile, 'utf8').split('\n');
  let target;
  for (let attempt = 0; attempt < 50 && !target; attempt++) {
    target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(({ type }) => type === 'page');
    if (!target) await sleep(100);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((opened, failed) => {
    socket.addEventListener('open', opened, { once: true });
    socket.addEventListener('error', failed, { once: true });
  });
  cdp = new Page(socket);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  // 统计页面创建的 WebGL 上下文（设计要求整页只有一个）。
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__webgl = new Set();
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      const context = original.call(this, type, ...rest);
      if (context && /webgl/.test(type)) window.__webgl.add(this);
      return context;
    };` });
  await cdp.viewport(1440, 900);
});

after(async () => {
  cdp?.socket.close();
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill();
    await once(chrome, 'exit');
  }
  for (const response of mock.open) response.destroy();
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done()));
  if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const toast = () => cdp.eval("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent");
const panelOpen = () => cdp.eval("!document.getElementById('relight-panel').hidden");
const countOf = (type) => cdp.nodes().then((nodes) => nodes.filter((node) => node.type === type).length);
const value = (field) => cdp.eval(`document.querySelector('#relight-panel input[type="number"][data-rl="${field}"], #relight-panel input[type="range"][data-rl="${field}"]').value`).then(Number);
const pressed = (selector) => cdp.eval(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed')`);

async function selectNode(type, index = 0) {
  const node = (await cdp.nodes()).filter((item) => item.type === type)[index];
  assert.ok(node, `a ${type} node`);
  await cdp.mouse('mousePressed', node.x, node.y);
  await cdp.mouse('mouseReleased', node.x, node.y);
  await sleep(80);
  return node;
}

// 选中立绘 → 工具条「重新打光」→ 新卡片（选中、检查器打开）。
async function openCard(path) {
  await cdp.open(`${origin}/${path}/${seed(path)}`);
  await cdp.until("document.querySelector('.node.ref img')?.complete", 'reference image');
  await selectNode('ref');
  await cdp.until("document.querySelector('.float-btn[data-action=\"relight-open\"]')", 'relight toolbar button');
  await cdp.click('.float-btn[data-action="relight-open"]');
  await cdp.until("document.querySelector('.node.relight.selected') && !document.getElementById('relight-panel').hidden", 'relight card and inspector');
  await cdp.until("document.querySelector('#relight-panel canvas.rl-view')", 'inspector viewport');
}

async function setRange(field, values) {
  for (const v of values) {
    await cdp.eval(`(() => { const el = document.querySelector('#relight-panel input[type="range"][data-rl="${field}"]'); el.focus(); el.value = ${JSON.stringify(String(v))}; el.dispatchEvent(new Event('input', {bubbles:true})); })()`);
    await sleep(20);
  }
  await cdp.eval(`document.querySelector('#relight-panel input[type="range"][data-rl="${field}"]').dispatchEvent(new Event('change', {bubbles:true}))`);
}

async function confirmDialog() {
  await cdp.until("document.getElementById('dialog').open", 'confirm dialog');
  const text = await cdp.eval("document.getElementById('dialog-content').textContent");
  await cdp.click('#dialog [data-action="confirm-generate"]');
  return text;
}

async function generate(confirm = true) {
  await cdp.click('#rl-foot [data-action="relight-generate"]');
  await cdp.until("document.getElementById('dialog').open", 'confirm dialog');
  const text = await cdp.eval("document.getElementById('dialog-content').textContent");
  await cdp.click(confirm ? '#dialog [data-action="confirm-generate"]' : '#dialog [data-action="close-dialog"]');
  return text;
}

const resultsReady = (n) => `[...document.querySelectorAll('.node.output')].filter((card) => card.querySelector('.node-card img')?.complete && !card.textContent.includes('生成中')).length>=${n} && !document.querySelector('.node.relight.is-running')`;

test('entry: the toolbar creates one card per image (one undo step), reselects it, and hints without a selection', { skip, timeout: 40_000 }, async () => {
  mock.mode = 'ok';
  await cdp.open(`${origin}/entry/${seed('入口')}`);
  await cdp.until("document.querySelector('.node.ref img')?.complete", 'reference image');
  // 没有选中图片：新增菜单里的「重新打光」只给提示。
  await cdp.click('[data-action="new-menu"]');
  await cdp.until("document.querySelector('#popover [data-action=\"relight-open\"]')", 'new menu row');
  await cdp.click('#popover [data-action="relight-open"]');
  assert.match(await toast(), /先选中一张已就绪的图片/);
  assert.equal(await countOf('relight'), 0);

  const edgesBefore = await cdp.eval("document.querySelectorAll('#edges .edge-line').length");
  await selectNode('ref');
  await cdp.click('.float-btn[data-action="relight-open"]');
  await cdp.until("document.querySelector('.node.relight.selected')", 'relight card');
  assert.equal(await countOf('relight'), 1);
  assert.equal(await panelOpen(), true);
  assert.ok(await cdp.eval("document.querySelectorAll('#edges .edge-line').length") > edgesBefore, 'the card is connected to the image');
  const card = (await cdp.nodes()).find((node) => node.type === 'relight');
  const ref = (await cdp.nodes()).find((node) => node.type === 'ref');
  assert.ok(card.x > ref.x, 'the card is placed to the right of the image');
  assert.match(card.text, /生成/);
  assert.match(card.text, /K/, 'the card shows the lighting caption');
  assert.equal(await cdp.eval("document.querySelectorAll('.node.relight canvas[data-relight-thumb]').length"), 1);

  // 一步撤销 / 重做。
  await cdp.eval("document.activeElement.blur()");
  await cdp.undo();
  await cdp.until("!document.querySelector('.node.relight')", 'undo removes the card');
  assert.equal(await panelOpen(), false);
  await cdp.redo();
  await cdp.until("document.querySelector('.node.relight')", 'redo restores the card');

  // 已有一张打光卡片：再点入口只选中它。
  await selectNode('ref');
  assert.equal(await panelOpen(), false, 'the inspector closes when the image is selected');
  await cdp.click('.float-btn[data-action="relight-open"]');
  await cdp.until("document.querySelector('.node.relight.selected')", 'existing card selected');
  assert.equal(await countOf('relight'), 1);
  assert.match(await toast(), /已选中/);
  // ⌥ 点击总是新建。
  await selectNode('ref');
  await cdp.eval("document.querySelector('.float-btn[data-action=\"relight-open\"]').dispatchEvent(new MouseEvent('click', {bubbles:true, altKey:true}))");
  await cdp.until("document.querySelectorAll('.node.relight').length===2", 'alt-click adds a second card');
  // Esc 关闭检查器。
  await cdp.key('Escape', 'Escape', 27);
  await cdp.until("document.getElementById('relight-panel').hidden", 'Esc closes the inspector');
  assert.deepEqual(cdp.errors, []);
});

test('a light-ball drag is one undo step, Esc cancels a drag, and keys move the light', { skip, timeout: 40_000 }, async () => {
  await openCard('drag');
  const ball = async () => cdp.eval(`(() => {
    const view = document.querySelector('#relight-panel canvas.rl-view'), r = view.getBoundingClientRect();
    const read = (f) => Number(document.querySelector('#relight-panel input[type="number"][data-rl="' + f + '"]').value);
    // 光球轨道以体型中心为心、按体型放大（默认半身）
    const [c, k] = CanvasRelightRender.orbit(CanvasRelightMath.withDefaults({}));
    const p = CanvasRelightMath.toXYZ(read('azimuth'), read('elevation'), CanvasRelightRender.gizmoRadius(read('distance')) * k);
    const [x, y] = CanvasRelightRender.camera({}, 'gizmo', r.width, r.height).project([c[0] + p.x, c[1] + p.y, c[2] + p.z]);
    return {x: r.left + x, y: r.top + y};
  })()`);
  const az0 = await value('azimuth'), el0 = await value('elevation');
  const preset0 = await cdp.eval("document.querySelector('#relight-panel .rl-preset[aria-pressed=\"true\"]')?.dataset.value ?? ''");
  const start = await ball();
  assert.equal(await cdp.eval(`document.elementFromPoint(${start.x}, ${start.y})?.className`), 'rl-view', 'the light ball is not covered ' + JSON.stringify(start) + await cdp.eval("JSON.stringify([document.getElementById('rl-stage').getBoundingClientRect(), document.querySelector('.rl-view').getBoundingClientRect(), getComputedStyle(document.querySelector('.rl-view')).position])"));
  await cdp.mouse('mousePressed', start.x, start.y);
  for (let i = 1; i <= 6; i++) {
    await cdp.mouse('mouseMoved', start.x + i * 9, start.y + i * 5);
    await sleep(30);
  }
  await cdp.mouse('mouseReleased', start.x + 54, start.y + 30);
  await sleep(120);
  const az1 = await value('azimuth'), el1 = await value('elevation');
  assert.ok(az1 !== az0 || el1 !== el0, `the drag moved the light (${az0},${el0} → ${az1},${el1})`);
  assert.equal(await cdp.eval("!!document.querySelector('#relight-panel .rl-preset[aria-pressed=\"true\"]')"), false, 'dragging leaves the preset (custom)');
  await cdp.undo();
  await cdp.until(`Number(document.querySelector('#relight-panel input[type="number"][data-rl="azimuth"]').value)===${az0}`, 'one undo restores the azimuth');
  assert.equal(await value('elevation'), el0);
  assert.equal(await cdp.eval("document.querySelector('#relight-panel .rl-preset[aria-pressed=\"true\"]')?.dataset.value ?? ''"), preset0, 'undo restores the preset');

  // Esc 取消正在进行的拖动：参数回到拖动前，不留撤销步。
  const again = await ball();
  await cdp.mouse('mousePressed', again.x, again.y);
  for (let i = 1; i <= 4; i++) { await cdp.mouse('mouseMoved', again.x - i * 10, again.y + i * 6); await sleep(30); }
  await cdp.key('Escape', 'Escape', 27);
  await cdp.mouse('mouseReleased', again.x - 40, again.y + 24);
  await sleep(100);
  assert.equal(await value('azimuth'), az0);
  assert.equal(await panelOpen(), true, 'Esc during a drag cancels the drag, not the inspector');

  // 方向键：连按合并为一步。
  await cdp.eval("document.querySelector('#relight-panel canvas.rl-view').focus()");
  for (let i = 0; i < 3; i++) await cdp.key('ArrowRight', 'ArrowRight', 39);
  await sleep(60);
  assert.equal(await value('azimuth'), az0 + 15);
  await cdp.undo();
  await cdp.until(`Number(document.querySelector('#relight-panel input[type="number"][data-rl="azimuth"]').value)===${az0}`, 'one undo for a key burst');
  assert.deepEqual(cdp.errors, []);
});

test('presets, merged slider steps, number inputs and light types write the light', { skip, timeout: 40_000 }, async () => {
  await openCard('controls');
  const presets = await cdp.eval("[...document.querySelectorAll('#relight-panel .rl-preset')].map((b) => b.dataset.value)");
  assert.ok(presets.length >= 8, 'the preset grid lists the presets');
  await cdp.click('#relight-panel .rl-preset[data-value="back"]');
  await sleep(60);
  assert.equal(await pressed('#relight-panel .rl-preset[data-value="back"]'), 'true');
  assert.equal(await value('azimuth'), 180);
  assert.match(await cdp.eval("document.querySelector('.node.relight .rl-caption').textContent"), /逆光/, 'the card caption follows the preset');
  // 预设缩略图已画（共享上下文或 CPU 降级）。
  await cdp.until("[...document.querySelectorAll('#relight-panel canvas[data-rl-preset]')].every((c) => c.dataset.key || c.__key || c.width>0)", 'preset thumbnails');

  // 一次滑条拖动（多次 input）= 一步撤销。
  const intensity0 = await value('intensity');
  await setRange('intensity', [130, 140, 150, 160]);
  assert.equal(await value('intensity'), 160);
  assert.equal(await pressed('#relight-panel .rl-preset[data-value="back"]'), 'false', 'editing the light leaves the preset');
  await cdp.undo();
  await cdp.until(`Number(document.querySelector('#relight-panel input[type="range"][data-rl="intensity"]').value)===${intensity0}`, 'one undo per slider pull');
  assert.equal(await pressed('#relight-panel .rl-preset[data-value="back"]'), 'true');

  // 数字框。
  await cdp.eval(`(() => { const el = document.querySelector('#relight-panel input[type="number"][data-rl="elevation"]'); el.focus(); el.value = '33'; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await sleep(40);
  assert.equal(await value('elevation'), 33);

  // 光源类型切换写入默认软硬：月光 0.3、灯光 0.4、太阳 0.1。
  for (const [type, softness] of [['moon', 30], ['lamp', 40], ['sun', 10]]) {
    await cdp.click(`#relight-panel [data-action="relight-set"][data-key="type"][data-value="${type}"]`);
    await sleep(40);
    assert.equal(await pressed(`#relight-panel [data-key="type"][data-value="${type}"]`), 'true');
    assert.equal(await value('softness'), softness, `${type} softness`);
  }
  assert.ok(await cdp.eval("!!document.querySelector('#relight-panel input[data-rl=\"time\"]')"), 'the sun shows a time slider');
  await cdp.click('#relight-panel [data-action="relight-set"][data-key="type"][data-value="moon"]');
  await cdp.until("document.querySelector('#relight-panel input[data-rl=\"moonPhase\"]')", 'the moon shows a phase slider');

  // 朝向 / 张数 / 合成 / 仅文字。
  await cdp.click('#relight-panel [data-action="relight-set"][data-key="facing"][data-value="45"]');
  await cdp.click('#relight-panel [data-action="relight-set"][data-key="variants"][data-value="2"]');
  await sleep(40);
  assert.equal(await pressed('#relight-panel [data-key="facing"][data-value="45"]'), 'true');
  assert.match(await cdp.eval("document.getElementById('rl-foot').textContent"), /2 次调用/);
  await cdp.eval("document.querySelector('#relight-panel input[data-rl=\"textOnly\"]').click()");
  await sleep(40);
  assert.equal(await cdp.eval("document.querySelector('#relight-panel input[data-rl=\"textOnly\"]').checked"), true);
  // 改动保存（去抖）。
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'debounced save', 4000);
  await cdp.reload();
  await selectNode('relight');
  await cdp.until("!document.getElementById('relight-panel').hidden", 'inspector after reload');
  assert.equal(await pressed('#relight-panel [data-key="type"][data-value="moon"]'), 'true', 'the light survives a reload');
  assert.equal(await pressed('#relight-panel [data-key="variants"][data-value="2"]'), 'true');
  assert.deepEqual(cdp.errors, []);
});

test('body build: 头像 / 半身 / 全身 segment writes proxy.build, is one undo step, survives a reload and fits at 375', { skip, timeout: 60_000 }, async () => {
  await openCard('build');
  const buildSeg = '#relight-panel [data-action="relight-set"][data-key="build"]';
  // 体型分段在「人物」分区里：点开分区。
  await cdp.eval(`(() => { const d = document.querySelector('#relight-panel details[data-rl-sec="proxy"]'); if (!d.open) d.querySelector('summary').click(); })()`);
  await cdp.until(`document.querySelector('${buildSeg}[data-value="full"]')?.checkVisibility()`, 'build segment visible');
  assert.deepEqual(await cdp.eval(`[...document.querySelectorAll('${buildSeg}')].map((b) => b.dataset.value + ':' + b.textContent)`), ['head:头像', 'bust:半身', 'full:全身']);
  assert.equal(await pressed(`${buildSeg}[data-value="bust"]`), 'true', 'default build is bust');
  const describe = () => cdp.eval("document.querySelector('#relight-panel .rl-describe pre').textContent");
  const thumbBuild = () => cdp.eval("(document.querySelector('.node.relight canvas[data-relight-thumb]').__relightKey || '').match(/\"build\":\"(\\w+)\"/)?.[1] || ''");
  const hint = () => cdp.eval("document.querySelector('#relight-panel details[data-rl-sec=\"proxy\"] summary small').textContent");
  assert.doesNotMatch(await describe(), /全身立绘/);
  await cdp.until("((document.querySelector('.node.relight canvas[data-relight-thumb]').__relightKey || '').includes('\"build\":\"bust\"'))", 'bust thumbnail');

  await cdp.click(`${buildSeg}[data-value="full"]`);
  await sleep(80);
  assert.equal(await pressed(`${buildSeg}[data-value="full"]`), 'true');
  assert.equal(await pressed(`${buildSeg}[data-value="bust"]`), 'false');
  assert.match(await hint(), /全身/, 'the section hint names the build');
  assert.match(await describe(), /- 全身立绘：/, 'the prompt gets the full-body line');
  await cdp.until("((document.querySelector('.node.relight canvas[data-relight-thumb]').__relightKey || '').includes('\"build\":\"full\"'))", 'the card thumbnail is redrawn for proxy.build=full');
  assert.equal(await thumbBuild(), 'full');

  // 一步撤销 / 重做。
  await cdp.eval('document.activeElement?.blur()');
  await cdp.undo();
  await cdp.until(`document.querySelector('${buildSeg}[data-value="bust"]')?.getAttribute('aria-pressed')==='true'`, 'undo restores bust');
  assert.doesNotMatch(await describe(), /全身立绘/);
  await cdp.redo();
  await cdp.until(`document.querySelector('${buildSeg}[data-value="full"]')?.getAttribute('aria-pressed')==='true'`, 'redo restores full');

  // 刷新后保留。
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'debounced save', 4000);
  await cdp.reload();
  await selectNode('relight');
  await cdp.until("!document.getElementById('relight-panel').hidden", 'inspector after reload');
  await cdp.eval(`(() => { const d = document.querySelector('#relight-panel details[data-rl-sec="proxy"]'); if (!d.open) d.querySelector('summary').click(); })()`);
  await cdp.until(`document.querySelector('${buildSeg}[data-value="full"]')?.getAttribute('aria-pressed')==='true'`, 'proxy.build=full survives a reload');
  assert.match(await describe(), /- 全身立绘：/);
  await cdp.until("((document.querySelector('.node.relight canvas[data-relight-thumb]').__relightKey || '').includes('\"build\":\"full\"'))", 'full thumbnail after reload');

  // 375 宽：三段分段在一行内、不溢出面板。
  for (const [width, height] of [[1440, 900], [375, 812]]) {
    await cdp.viewport(width, height);
    await sleep(350);
    if (!(await panelOpen())) { await selectNode('relight'); await sleep(200); }
    await cdp.eval(`(() => { const d = document.querySelector('#relight-panel details[data-rl-sec="proxy"]'); if (!d.open) d.querySelector('summary').click(); d.scrollIntoView({ block: 'center' }); })()`);
    await sleep(150);
    const fit = await cdp.eval(`(() => {
      const p = document.getElementById('relight-panel').getBoundingClientRect(), seg = document.querySelector('${buildSeg}').parentElement.getBoundingClientRect();
      const buttons = [...document.querySelectorAll('${buildSeg}')].map((b) => b.getBoundingClientRect());
      return { left: p.left, right: p.right, segLeft: seg.left, segRight: seg.right, tops: buttons.map((b) => Math.round(b.top)), rights: buttons.map((b) => b.right), scroll: document.documentElement.scrollWidth, inner: innerWidth,
        clipped: buttons.some((b) => b.width < 30) };
    })()`);
    assert.ok(fit.scroll <= fit.inner, `no page overflow at ${width}: ${JSON.stringify(fit)}`);
    assert.ok(fit.segLeft >= fit.left - 0.5 && fit.segRight <= fit.right + 0.5 && Math.max(...fit.rights) <= fit.right + 0.5, `the build segment stays inside the panel at ${width}: ${JSON.stringify(fit)}`);
    assert.equal(new Set(fit.tops).size, 1, `头像 / 半身 / 全身 on one row at ${width}: ${JSON.stringify(fit)}`);
    assert.equal(fit.clipped, false);
    await cdp.shot(`ui-build-full-${width}.png`);
  }
  await cdp.viewport(1440, 900);
  await sleep(300);
  // 检查器 3D 视窗：全身取景（光球与轨道在视窗内）
  await cdp.eval("document.getElementById('rl-body').scrollTop = 0");
  await sleep(400);
  await cdp.shot('ui-build-full-viewport-1440.png');
  await sleep(200);
  assert.deepEqual(cdp.errors, []);
});

test('the confirm dialog states the call count; cancelling it sends nothing', { skip, timeout: 40_000 }, async () => {
  mock.mode = 'ok';
  await openCard('confirm');
  await cdp.click('#relight-panel [data-action="relight-set"][data-key="variants"][data-value="3"]');
  await sleep(40);
  const before = mock.requests.length;
  const text = await generate(false);
  assert.match(text, /确认批量重新打光/);
  assert.match(text, /调用 3 次/);
  assert.match(text, /本机生图/);
  await sleep(200);
  assert.equal(mock.requests.length, before, 'cancelling the dialog sends nothing');
  assert.equal(await countOf('output'), 0, 'and creates no result');
  // 卡片上的「生成」同样先确认。
  await cdp.click('.node.relight [data-action="relight-generate"]');
  await cdp.until("document.getElementById('dialog').open", 'card generate asks first');
  await cdp.click('#dialog [data-action="close-dialog"]');
  assert.equal(mock.requests.length, before);
  assert.deepEqual(cdp.errors, []);
});

test('mock success writes results that survive a reload; compose toggles between transfer and model image (0 calls)', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'ok';
  await openCard('success');
  await cdp.click('#relight-panel [data-action="relight-set"][data-key="variants"][data-value="2"]');
  await sleep(40);
  const before = mock.requests.length;
  const text = await generate();
  assert.match(text, /调用 2 次/);
  await cdp.until(resultsReady(2), 'two relight results', 20_000);
  assert.equal(mock.requests.length, before + 2, 'one request per image');
  const body = mock.requests.at(-1);
  assert.match(body.source.dataUrl, /^data:image\/png;base64,/);
  assert.match(body.lighting?.dataUrl ?? '', /^data:image\/png;base64,/, 'the rendered lighting reference is sent');
  assert.ok(body.prompt.length > 20, 'the lighting description is sent');
  assert.equal(await cdp.eval("document.querySelectorAll('.node.relight.is-running, .node.output .rl-badge.warn').length"), 0);
  assert.equal(await panelOpen(), true, 'the card stays selected');
  assert.match(await toast(), /完成 2\/2/);
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'immediate save', 3000);
  await cdp.reload();
  const outputs = (await cdp.nodes()).filter((node) => node.type === 'output');
  assert.equal(outputs.length, 2, 'results survive a reload');
  assert.ok(await cdp.eval("[...document.querySelectorAll('.node.output img')].every((img) => img.src.startsWith('data:image/'))"));

  // 结果：在光影迁移 / 模型原图间切换（本地重算，可撤销）。
  await cdp.click('[data-action="fit"]');
  await sleep(300);
  await selectNode('output');
  assert.deepEqual(cdp.errors, []);
  await cdp.until("document.querySelector('.float-btn[data-action=\"relight-compose\"]')", 'compose toggle');
  const src0 = await cdp.eval("document.querySelector('.node.output.selected img').src");
  await cdp.click('.float-btn[data-action="relight-compose"]');
  await cdp.until("document.querySelector('.node.output.selected .rl-badge.info')", 'model image badge');
  assert.match(await toast(), /模型原图/);
  await cdp.undo();
  await cdp.until("!document.querySelector('.node.output.selected .rl-badge.info')", 'undo the compose switch');
  assert.equal(await cdp.eval("document.querySelector('.node.output.selected img').src"), src0);
  assert.equal(mock.requests.length, before + 2, 'switching never calls the model');
  // 新结果默认走光影迁移：同一张卡也能再次选中立绘入口。
  assert.deepEqual(cdp.errors, []);
});

test('cancel leaves nothing running; a failure shows the error and retry sends exactly one request', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'hang';
  await openCard('cancel');
  const before = mock.requests.length;
  await generate();
  await cdp.until("document.querySelector('.node.relight.is-running')", 'running card');
  await cdp.until(`document.querySelector('#rl-foot [data-action="relight-cancel"]')`, 'cancel button');
  await cdp.click('#rl-foot [data-action="relight-cancel"]');
  await cdp.until("!document.querySelector('.node.relight.is-running')", 'cancelled');
  await sleep(100);
  const outputs = (await cdp.nodes()).filter((node) => node.type === 'output');
  assert.ok(outputs.length <= 1);
  assert.equal(await cdp.eval("[...document.querySelectorAll('.node.output')].some((card) => card.textContent.includes('生成中'))"), false, 'no result is left running');
  if (outputs.length) assert.match(outputs[0].text, /已取消/);
  for (const response of mock.open) response.destroy();
  assert.ok(mock.requests.length <= before + 1);

  // 失败 → 错误 → 重试（恰好 1 次请求）。
  mock.mode = 'fail';
  await selectNode('relight');
  const failBefore = mock.requests.length;
  await generate();
  await cdp.until("[...document.querySelectorAll('.node.output')].some((card) => card.textContent.includes('打光模型未接受'))", 'failed result', 10_000);
  assert.equal(mock.requests.length, failBefore + 1);
  assert.match(await cdp.eval("document.getElementById('rl-foot').textContent"), /最近一次失败/);
  mock.mode = 'ok';
  const retry = await cdp.eval(`(() => { const b = [...document.querySelectorAll('.node.output [data-action="retry"]')].find((x) => x.closest('.node').textContent.includes('打光模型未接受')); return b ? b.textContent : ''; })()`);
  assert.match(retry, /重试打光/);
  const retryBefore = mock.requests.length;
  await cdp.eval(`[...document.querySelectorAll('.node.output [data-action="retry"]')].find((x) => x.closest('.node').textContent.includes('打光模型未接受')).click()`);
  const text = await confirmDialog();
  assert.match(text, /调用 1 次/);
  await cdp.until("![...document.querySelectorAll('.node.output')].some((card) => card.textContent.includes('打光模型未接受') || card.textContent.includes('生成中'))", 'retried result', 15_000);
  await sleep(200);
  assert.equal(mock.requests.length, retryBefore + 1, 'retry sends exactly one request');
  assert.deepEqual(cdp.errors, []);
});

test('a drifted result shows the warning badge and keeps the model image', { skip, timeout: 40_000 }, async () => {
  mock.mode = 'drift';
  await openCard('drift');
  await generate();
  await cdp.until("document.querySelector('.node.output .rl-badge.warn')", 'drift badge', 15_000);
  assert.match(await cdp.eval("document.querySelector('.node.output .rl-badge.warn').textContent"), /角色可能有改动/);
  await cdp.key('Escape', 'Escape', 27);
  await cdp.click('[data-action="fit"]');
  await sleep(300);
  await selectNode('output');
  await cdp.shot('ui-drift-1440.png');
  assert.equal(await cdp.eval("!!document.querySelector('.float-btn[data-action=\"relight-compose\"]')"), false, 'a drifted result has no compose switch');
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'save', 3000);
  await cdp.reload();
  await cdp.until("document.querySelector('.node.output .rl-badge.warn')", 'drift badge after reload');
  mock.mode = 'ok';
  assert.deepEqual(cdp.errors, []);
});

test('several cards share one WebGL context; the inspector fits at 1440, 768 and 375 without horizontal overflow', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'ok';
  await openCard('layout');
  for (let i = 0; i < 2; i++) {
    await cdp.key('Escape', 'Escape', 27);
    await cdp.click('[data-action="fit"]');
    await sleep(250);
    await selectNode('ref');
    await cdp.until("document.querySelector('.float-btn[data-action=\"relight-open\"]')", 'relight toolbar button');
    await cdp.eval("document.querySelector('.float-btn[data-action=\"relight-open\"]').dispatchEvent(new MouseEvent('click', {bubbles:true, altKey:true}))");
    await sleep(150);
  }
  assert.equal(await countOf('relight'), 3);
  for (let i = 0; i < 3; i++) {
    await cdp.key('Escape', 'Escape', 27);
    await cdp.click('[data-action="fit"]');
    await sleep(250);
    await selectNode('relight', i);
    await cdp.until("!document.getElementById('relight-panel').hidden", 'inspector for card ' + i);
  }
  await sleep(300);
  assert.ok(await cdp.eval('window.__webgl.size') <= 1, `at most one WebGL context (got ${await cdp.eval('window.__webgl.size')})`);
  assert.equal(await cdp.eval("document.querySelectorAll('#relight-panel canvas.rl-view').length"), 1);

  for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]]) {
    await cdp.viewport(width, height);
    await sleep(350);
    if (!(await panelOpen())) { await selectNode('relight'); await sleep(200); }
    assert.equal(await panelOpen(), true, `inspector at ${width}`);
    const box = await cdp.eval(`(() => {
      const p = document.getElementById('relight-panel').getBoundingClientRect();
      const card = document.querySelector('.node.relight.selected .node-card')?.getBoundingClientRect();
      const small = [...document.querySelectorAll('#relight-panel *')].filter((el) => el.childElementCount===0 && el.textContent.trim() && el.checkVisibility?.() && parseFloat(getComputedStyle(el).fontSize) < 11).map((el) => el.className || el.tagName);
      const stage = document.getElementById('rl-stage').getBoundingClientRect(), summary = document.getElementById('rl-summary').getBoundingClientRect();
      return {stacked: summary.top >= stage.bottom - 1, left:p.left, right:p.right, top:p.top, bottom:p.bottom, scroll:document.documentElement.scrollWidth, body:document.body.scrollWidth, inner:innerWidth,
        wide:[...document.querySelectorAll('#relight-panel *')].filter((el) => el.getBoundingClientRect().right > p.right + 1 && el.checkVisibility?.() && !el.closest('.rl-presets')).map((el) => el.className || el.tagName).slice(0, 5),
        card: card && {left:card.left, right:card.right, top:card.top, bottom:card.bottom}, small};
    })()`);
    assert.ok(box.scroll <= box.inner && box.body <= box.inner, `no page overflow at ${width}: ${JSON.stringify(box)}`);
    assert.ok(box.left >= 0 && box.right <= width + 0.5, `panel inside the viewport at ${width}`);
    assert.ok(box.stacked, `the summary sits below the 3D viewport at ${width}`);
    assert.deepEqual(box.wide, [], `no control overflows the panel at ${width}`);
    assert.deepEqual(box.small, [], `no text under 11px at ${width}`);
    if (box.card) {
      const covered = width <= 720 ? box.card.top < box.top && box.card.bottom > 0 : box.card.left < box.left && box.card.right > 0;
      assert.ok(covered, `the selected card stays visible beside the inspector at ${width}: ${JSON.stringify(box)}`);
    }
    await cdp.shot(`ui-${width}.png`);
  }
  await cdp.viewport(1440, 900);
  await sleep(200);
  assert.deepEqual(cdp.errors, []);
});

test('offline (file://): the card can be edited but generating sends nothing', { skip, timeout: 40_000 }, async () => {
  const file = resolve(sandbox, 'offline.html');
  writeFileSync(file, html);
  const before = mock.requests.length;
  await cdp.open(`file://${file}${seed('离线')}`);
  await cdp.until("document.querySelector('.node.ref img')?.complete", 'reference image');
  await selectNode('ref');
  await cdp.click('.float-btn[data-action="relight-open"]');
  await cdp.until("!document.getElementById('relight-panel').hidden", 'inspector offline');
  assert.match(await cdp.eval("document.getElementById('rl-foot').textContent"), /离线/);
  assert.equal(await cdp.eval("document.querySelector('#rl-foot [data-action=\"relight-generate\"]').disabled"), true);
  await cdp.click('.node.relight [data-action="relight-generate"]');
  assert.match(await toast(), /本机预览/);
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), false, 'no confirm dialog offline');
  assert.equal(mock.requests.length, before);
  assert.deepEqual(cdp.errors, []);
});

test('an old draft (no relight fields, partial relight card, junk check) loads without errors', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/old/${seed('旧草稿')}`);
  const draft = {
    title: '旧草稿',
    graph: {
      version: 1,
      view: { x: 0, y: 0, scale: 1 },
      nodes: [
        { id: 'n-ref', type: 'reference', name: '立绘', x: 80, y: 120, dataUrl: `data:image/png;base64,${sourcePng.toString('base64')}`, width: W, height: H },
        { id: 'n-light', type: 'relight', name: '打光', x: 420, y: 120, relight: { light: { type: 'lamp', azimuth: 999 }, variants: 9 } },
        { id: 'n-out', type: 'result', name: '结果', x: 760, y: 120, status: 'ready', dataUrl: `data:image/png;base64,${sourcePng.toString('base64')}`, width: W, height: H,
          relightCheck: { drift: 'x', mode: 'z'.repeat(80), extra: 1 }, job: { type: 'relight' } },
      ],
      edges: [{ id: 'e1', source: 'n-ref', target: 'n-light', role: '打光源图' }, { id: 'e2', source: 'n-light', target: 'n-out' }],
    },
  };
  await cdp.eval(`(() => { const input = document.getElementById('draft-input'); const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(JSON.stringify(draft))}], 'old.json', {type:'application/json'}));
    input.files = dt.files; input.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await cdp.until("document.querySelector('.node.relight')", 'imported relight card');
  await selectNode('relight');
  await cdp.until("!document.getElementById('relight-panel').hidden", 'inspector for an old card');
  assert.deepEqual(cdp.errors, []);
  assert.equal(await pressed('#relight-panel [data-key="type"][data-value="lamp"]'), 'true');
  const az = await value('azimuth');
  assert.ok(az >= -180 && az <= 180, 'the azimuth is normalised');
  assert.ok(await cdp.eval("document.querySelectorAll('#relight-panel [data-key=\"variants\"][aria-pressed=\"true\"]').length") === 1);
  assert.deepEqual(cdp.errors, []);
});

// ---- 失败态结果节点：卡面是「载入」按钮（.node-media.is-empty），也要能拖动、删除 ----
const failedText = (text) => `[...document.querySelectorAll('.node.output')].filter((card) => card.textContent.includes(${JSON.stringify(text)})).map((card) => card.dataset.node)`;
const nodePos = (id) => cdp.eval(`(() => { const n = document.querySelector('.node[data-node="${id}"]'); return n ? n.style.left + ',' + n.style.top : null; })()`);
const exists = (id) => cdp.eval(`!!document.querySelector('.node[data-node="${id}"]')`);
const face = (id) => cdp.eval(`(() => { const r = document.querySelector('.node[data-node="${id}"] .node-card').getBoundingClientRect();
  return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
// 统计文件选择器被打开的次数（卡面原地点击 = 载入；拖动不应打开）。
const armPicks = () => cdp.eval(`(() => { window.__picks = 0; if (window.__picksArmed) return; window.__picksArmed = true;
  const original = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__picks++; return; } return original.call(this); }; })()`);
const picks = () => cdp.eval('window.__picks');

async function showAll() {
  await cdp.key('Escape', 'Escape', 27);
  await cdp.click('[data-action="fit"]');
  await sleep(300);
  await cdp.mouse('mousePressed', 6, 620);
  await cdp.mouse('mouseReleased', 6, 620);
  await sleep(60);
}

async function dragFace(id) {
  const before = await nodePos(id), p = await face(id);
  assert.match(await cdp.eval(`document.elementFromPoint(${p.x}, ${p.y})?.closest('.node')?.dataset.node ?? ''`), new RegExp(id), 'the card face is on top');
  await cdp.mouse('mousePressed', p.x, p.y);
  for (let i = 1; i <= 6; i++) { await cdp.mouse('mouseMoved', p.x + i * 9, p.y + i * 6); await sleep(30); }
  await cdp.mouse('mouseReleased', p.x + 54, p.y + 36);
  await sleep(120);
  const after = await nodePos(id);
  assert.notEqual(after, before, `dragging the card face moves ${id}`);
  assert.equal(await cdp.eval(`document.querySelector('.node[data-node="${id}"]').classList.contains('selected')`), true, 'and selects it');
}

async function clickFace(id) {
  const p = await face(id);
  await cdp.mouse('mousePressed', p.x, p.y);
  await cdp.mouse('mouseReleased', p.x, p.y);
  await sleep(80);
  assert.equal(await cdp.eval(`document.querySelector('.node[data-node="${id}"]').classList.contains('selected')`), true, 'a click on the card face selects it');
}

async function deleteByKey(id, key = 'Delete') {
  await clickFace(id);
  await cdp.key(key, key, key === 'Delete' ? 46 : 8);
  await sleep(100);
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), false, 'a finished result is deleted without asking');
  assert.equal(await exists(id), false, `${key} deletes ${id}`);
}

async function deleteByMenu(id) {
  const p = await face(id);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'right', buttons: 2, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'right', buttons: 0, clickCount: 1 });
  await cdp.until("document.querySelector('#popover [data-action=\"delete\"]')", 'node menu on the card face');
  await cdp.click('#popover [data-action="delete"]');
  await sleep(100);
  assert.equal(await exists(id), false, `the context menu deletes ${id}`);
}

async function undoBack(id) {
  await cdp.eval("document.getElementById('canvas').focus()");
  await cdp.undo();
  await cdp.until(`!!document.querySelector('.node[data-node="${id}"]')`, 'undo restores ' + id);
}

test('a failed relight result (404) can be dragged by its card face and deleted (Delete, Backspace, context menu), each undoable', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'missing';
  await openCard('failed-node');
  await generate();
  const [id] = await cdp.until(`${failedText('接口不存在')}.length && ${failedText('接口不存在')}`, 'failed result', 10_000);
  assert.equal(await cdp.eval("document.querySelectorAll('.node.relight.is-running').length"), 0, 'the card is not left running');
  assert.match(await cdp.eval(`document.querySelector('.node[data-node="${id}"] .node-foot').textContent`), /失败：接口不存在/);
  await showAll();
  await armPicks();
  await dragFace(id);
  assert.equal(await picks(), 0, 'dragging the face does not open the file picker');
  await clickFace(id);
  assert.equal(await picks(), 1, 'a click on the face still loads a picture');
  await deleteByKey(id, 'Delete');
  await undoBack(id);
  await deleteByKey(id, 'Backspace');
  await undoBack(id);
  await deleteByMenu(id);
  await undoBack(id);
  // 失败后刷新：仍可拖动、删除。
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'save', 4000);
  await cdp.reload();
  await showAll();
  assert.ok(await exists(id), 'the failed result survives a reload');
  await dragFace(id);
  await deleteByKey(id);
  mock.mode = 'ok';
  assert.deepEqual(cdp.errors, []);
});

test('partial failure: a failed result can be dragged and deleted while the run continues; cancel leaves nothing running', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'partial';
  mock.partial = 0;
  await openCard('partial');
  await cdp.click('#relight-panel [data-action="relight-set"][data-key="variants"][data-value="2"]');
  await sleep(40);
  await generate();
  const [failed] = await cdp.until(`${failedText('接口不存在')}.length && ${failedText('接口不存在')}`, 'first result fails', 10_000);
  await cdp.until('document.querySelector(".node.relight.is-running")', 'the run continues with the second image');
  await showAll();
  await dragFace(failed);
  await deleteByKey(failed);
  await cdp.until('document.querySelector(".node.relight.is-running")', 'deleting a failed result does not stop the run');
  // 取消运行中的第 2 张：它变为「已取消」，同样可拖动、删除，撤销后也不残留「生成中」。
  await selectNode('relight');
  await cdp.until(`document.querySelector('#rl-foot [data-action="relight-cancel"]')`, 'cancel button');
  await cdp.click('#rl-foot [data-action="relight-cancel"]');
  await cdp.until("!document.querySelector('.node.relight.is-running')", 'cancelled');
  for (const response of mock.open) response.destroy();
  const [cancelled] = await cdp.until(`${failedText('已取消')}.length && ${failedText('已取消')}`, 'cancelled result');
  await showAll();
  await dragFace(cancelled);
  await deleteByMenu(cancelled);
  await undoBack(cancelled);
  // 再撤销两步（取消那张的拖动、删除失败那张）：失败的结果回来，且没有「生成中」残留。
  await cdp.undo();
  await undoBack(failed);
  assert.equal(await cdp.eval("[...document.querySelectorAll('.node.output')].some((card) => card.textContent.includes('生成中'))"), false, 'nothing is left running');
  await deleteByKey(failed, 'Backspace');
  mock.mode = 'ok';
  assert.deepEqual(cdp.errors, []);
});

test('retry after a 404 failure: the retried result (failed again, then ready) stays draggable and deletable', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'missing';
  await openCard('retry-node');
  await generate();
  const [id] = await cdp.until(`${failedText('接口不存在')}.length && ${failedText('接口不存在')}`, 'failed result', 10_000);
  const retry = () => cdp.eval(`document.querySelector('.node[data-node="${id}"] [data-action="retry"]').click()`);
  await retry();
  await confirmDialog();
  await cdp.until(`!document.querySelector('.node.relight.is-running') && document.querySelector('.node[data-node="${id}"]').textContent.includes('接口不存在')`, 'retry fails again', 10_000);
  await showAll();
  await dragFace(id);
  mock.mode = 'ok';
  await retry();
  await confirmDialog();
  await cdp.until(`document.querySelector('.node[data-node="${id}"] .node-card img')?.complete && !document.querySelector('.node.relight.is-running')`, 'retry succeeds', 15_000);
  await showAll();
  await dragFace(id);
  await deleteByKey(id);
  await undoBack(id);
  assert.deepEqual(cdp.errors, []);
});

test('an old draft with relight results left as error / running loads draggable and deletable (no confirm)', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/stale/${seed('残留')}`);
  const job = { type: 'relight', prompt: '测试', source: { dataUrl: `data:image/png;base64,${sourcePng.toString('base64')}` }, output: { width: W, height: H } };
  const draft = {
    title: '残留',
    graph: {
      version: 1,
      view: { x: 0, y: 0, scale: 1 },
      nodes: [
        { id: 'n-ref', type: 'reference', name: '立绘', x: 80, y: 120, dataUrl: `data:image/png;base64,${sourcePng.toString('base64')}`, width: W, height: H },
        { id: 'n-light', type: 'relight', name: '打光', x: 420, y: 120 },
        { id: 'n-err', type: 'result', name: '打光结果', x: 760, y: 40, status: 'error', error: '接口不存在。', job },
        { id: 'n-run', type: 'result', name: '打光结果 2', x: 760, y: 380, status: 'running', job },
      ],
      edges: [{ id: 'e1', source: 'n-ref', target: 'n-light', role: '打光源图' },
        { id: 'e2', source: 'n-light', target: 'n-err', role: '生成结果' }, { id: 'e3', source: 'n-light', target: 'n-run', role: '生成结果' }],
    },
  };
  await cdp.eval(`(() => { const input = document.getElementById('draft-input'); const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(JSON.stringify(draft))}], 'stale.json', {type:'application/json'}));
    input.files = dt.files; input.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await cdp.until("document.querySelector('.node[data-node=\"n-run\"]')", 'imported results');
  assert.equal(await cdp.eval("document.querySelector('.node[data-node=\"n-run\"]').textContent.includes('生成中')"), false, 'a stale running result is settled');
  await showAll();
  for (const id of ['n-err', 'n-run']) {
    await dragFace(id);
    await deleteByKey(id);
    await undoBack(id);
  }
  await deleteByMenu('n-run');
  assert.deepEqual(cdp.errors, []);
});
