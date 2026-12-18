// Browser checks for 「精修去 AI 味」 v26 spill repair and the UPdream panel, against the freshly built single-file canvas.
// Every /art-coach/spill-repair* and /api/updream/* call is answered by an in-page fetch mock (installed before the
// page scripts run); nothing here reaches a real model, the UPdream CLI or the network. The mock keeps one-time
// tickets like the real bridge: a ticket can be submitted once, a second submit gets 409.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { after, before, test } from 'node:test';

const browser = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = fileURLToPath(new URL('.', import.meta.url));
const skip = existsSync(browser) ? false : 'Google Chrome is not installed';
const W = 64, H = 48;

function encodePng(width, height, pixels, channels = 4) {
  const stride = width * channels;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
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
  header[9] = channels === 1 ? 0 : 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const paint = (width, height, color, channels = 4) => {
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set(color(x, y), (y * width + x) * channels);
  return encodePng(width, height, pixels, channels);
};
const dataUrl = (bytes) => 'data:image/png;base64,' + bytes.toString('base64');
const sourcePng = paint(W, H, (x) => (x < 32 ? [180, 39, 42, 255] : [246, 228, 218, 255]));
const resultPng = paint(W, H, (x) => (x < 30 ? [180, 39, 42, 255] : [246, 228, 218, 255]));
const changedPng = paint(W, H, (x) => [x === 30 || x === 31 ? 255 : 0], 1);
const seedFor = (title) => '#seed=' + Buffer.from(JSON.stringify({ title, fields: { subject: title }, references: [{ name: '立绘', dataUrl: dataUrl(sourcePng) }] })).toString('base64url');

// ---- in-page fetch mock (runs before the canvas scripts on every navigation) ----
const mockScript = String.raw`(() => {
  const realFetch = window.fetch.bind(window);
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  window.__gates = {};
  window.__release = (route) => { const list = window.__gates[route] || []; window.__gates[route] = []; for (const done of list) done(); return list.length; };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const pngBytes = (url) => Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
  const pngInfo = (url) => { const b = pngBytes(url); const v = new DataView(b.buffer); return { type: b[25], depth: b[24], width: v.getUint32(16), height: v.getUint32(20) }; };
  let webm = null;
  async function makeWebm() {
    if (webm) return webm;
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 48;
    const g = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: 'video/webm' });
    const chunks = []; recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.start(50);
    for (let i = 0; i < 6; i++) { g.fillStyle = 'hsl(' + i * 50 + ',80%,50%)'; g.fillRect(0, 0, 64, 48); await new Promise((done) => setTimeout(done, 80)); }
    recorder.stop(); await new Promise((done) => { recorder.onstop = done; });
    return (webm = new Blob(chunks, { type: 'video/webm' }));
  }
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.href);
    if (url.origin === location.origin && url.pathname === '/art-coach/status') return json(200, { ready: true, version: 'classic' });
    const mocked = url.origin === location.origin && (url.pathname.startsWith('/api/updream/') || url.pathname.startsWith('/art-coach/spill-repair'));
    if (!mocked) return realFetch(input, init);
    const cfg = read('__mock', {});
    const route = url.pathname.startsWith('/api/updream/') ? 'updream:' + url.pathname.slice(13) : url.pathname === '/art-coach/spill-repair' ? 'spill' : 'spill/status';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    const entry = { route, method: init.method || 'GET', query: Object.fromEntries(url.searchParams), body };
    if (route === 'spill') entry.body = { version: body.version, hasLock: Boolean(body.editLock), lock: body.editLock ? pngInfo(body.editLock.dataUrl) : null, source: body.source.dataUrl.slice(0, 40) };
    const calls = read('__calls', []); calls.push(entry); write('__calls', calls);
    if ((cfg.hold || []).includes(route)) {
      await new Promise((done, fail) => {
        (window.__gates[route] ||= []).push(done);
        init.signal?.addEventListener('abort', () => fail(init.signal.reason), { once: true });
      });
    }
    if (init.signal?.aborted) throw init.signal.reason;
    if (route === 'spill/status') return json(200, { ready: cfg.spillReady !== false, version: 'codex-v26', reason: cfg.spillReady === false ? '整图串色修复环境未就绪（测试）。' : '' });
    if (route === 'spill') {
      if (cfg.spillMode === 'fail') return json(502, { error: '第 26 轮串色修复失败，请检查源图色彩配置。' });
      const none = cfg.spillMode === 'nochange';
      return json(200, { version: 'codex-v26', seconds: 1.234, resultDataUrl: none ? body.source.dataUrl : cfg.spillResult, changedDataUrl: cfg.spillChanged,
        summary: none ? { applied: 0, changed: 0, conflicts: 0, deferred: 0 } : { applied: 2, changed: 96, conflicts: 1, deferred: 0 }, report: { changed: 96, alpha_changes: 0 } });
    }
    if (route === 'updream:status') return json(200, { installed: cfg.installed !== false, authenticated: cfg.authenticated !== false });
    if (route === 'updream:projects' && cfg.paginated) {
      const page = Number(url.searchParams.get('page'));
      const projects = Array.from({ length: page === 1 ? 50 : 2 }, (_, index) => {
        const id = 1000 + (page - 1) * 50 + index;
        return { project_id: String(id), name: 'Project ' + id };
      });
      return json(200, { projects, page, size: 50, total: 52 });
    }
    if (route === 'updream:projects') return json(200, { projects: [{ project_id: '123', name: 'Mock' }, { project_id: '456', name: 'Team', team_id: '789' }], page: 1, size: 50, total: 2 });
    if (route === 'updream:models') {
      const image = [{ value: 'image-exact', label: 'Exact image', ratios: ['16:9', '1:1'], default_ratio: '16:9', resolutions: ['1K', '2K'], default_resolution: '1K', max_ref_images: 2 }];
      const video = [{ value: 'video-exact', label: 'Exact video', durations: [5, 10], default_duration: 5, resolutions: ['720p'], generate_types: ['t2v', 'i2v'], supports_audio: true, default_audio: true }];
      return json(200, { type: url.searchParams.get('type'), models: url.searchParams.get('type') === 'video' ? video : image });
    }
    if (route === 'updream:prepare') {
      const tickets = read('__tickets', {});
      const ticket = 'canvas-t' + (Object.keys(tickets).length + 1);
      tickets[ticket] = { open: true, draft: body };
      write('__tickets', tickets);
      const params = body.type === 'video' ? { duration: body.duration, resolution: body.resolution, generate_type: body.referenceUrls?.length ? 'i2v' : 't2v', audio: body.audio }
        : { num_images: 1, ratio: body.ratio, image_resolution: body.resolution, ...(body.referenceUrls?.length ? { reference_images: body.referenceUrls } : {}) };
      return json(200, { ticket, expiresIn: cfg.expiresIn ?? 300, estimatedCredits: body.type === 'video' ? (cfg.estimate ?? 12) : null,
        request: { type: body.type, projectId: body.projectId, teamId: body.teamId || '', model: body.model, prompt: body.prompt, params } });
    }
    if (route === 'updream:submit') {
      if (body.confirmed !== true) return json(400, { error: '请先确认本次 UPdream 生成和积分消耗。' });
      const tickets = read('__tickets', {});
      const ticket = tickets[body.ticket];
      if (!ticket?.open) return json(409, { error: '此 UPdream 确认凭证已使用或已过期。' });
      ticket.open = false;
      write('__tickets', tickets);
      if (cfg.submitMode === 'unconfirmed') return json(504, { error: 'UPdream 提交状态未确认，请先到项目核对。请求标识 ' + body.ticket + '。' });
      const count = read('__tasks', 0) + 1;
      write('__tasks', count);
      return json(200, { taskId: 'task-' + count, projectId: ticket.draft.projectId, teamId: '', type: ticket.draft.type, idempotencyKey: body.ticket });
    }
    if (route === 'updream:task') {
      const polls = read('__polls', {});
      const index = polls[url.searchParams.get('id')] = (polls[url.searchParams.get('id')] || 0) + 1;
      write('__polls', polls);
      const sequence = cfg.taskSequence || ['completed'];
      return json(200, { taskId: url.searchParams.get('id'), status: sequence[Math.min(index, sequence.length) - 1], resultUrls: ['https://cdn.example.com/out.png'] });
    }
    if (route === 'updream:result') {
      if (cfg.resultMode === '404') return json(404, { error: '未知的 UPdream 接口。' });
      if (cfg.resultMode === 'video') return new Response(await makeWebm(), { status: 200, headers: { 'Content-Type': 'video/webm' } });
      return new Response(pngBytes(cfg.resultPng), { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    return json(404, { error: '未知的 UPdream 接口。' });
  };
})();`;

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
      await sleep(50);
    }
    throw new Error(`Timed out waiting for ${label} (last value ${JSON.stringify(value)})`);
  }

  async open(url) {
    this.errors = [];
    await this.send('Page.navigate', { url: 'about:blank' });
    await this.send('Page.navigate', { url });
    await this.until(`location.href===${JSON.stringify(url)} && document.readyState==='complete' &&
      !!document.querySelector('#save-status:not(:empty)') && document.getElementById('save-status').textContent!=='正在打开'`, 'canvas start');
    await this.eval("document.getElementById('dialog').open && document.getElementById('dialog').close()");
  }

  async reload() {
    this.errors = [];
    const timeOrigin = await this.eval('performance.timeOrigin');
    await this.send('Page.reload', {});
    await this.until(`performance.timeOrigin!==${timeOrigin} && document.readyState==='complete' &&
      !!document.querySelector('#save-status:not(:empty)') && document.getElementById('save-status').textContent!=='正在打开'`, 'canvas reload');
  }

  mouse(type, x, y, extra = {}) {
    return this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  }

  async key(key, code, keyCode, modifiers = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
  }

  nodes() {
    return this.eval(`[...document.querySelectorAll('.node[data-node]')].map((card) => {
      const header = card.querySelector('.node-header').getBoundingClientRect();
      return {id:card.dataset.node,type:card.className.split(' ')[1],name:card.querySelector('.node-title')?.textContent || '',x:Math.round(header.left+24),y:Math.round(header.top+header.height/2),
        foot:card.querySelector('.node-foot')?.textContent ?? '',image:Boolean(card.querySelector('.node-media.has-image')),media:card.querySelector('.node-media')?.textContent || '',
        badge:card.querySelector('.rl-badge')?.textContent || ''};
    })`);
  }
}

// Mock configuration lives in localStorage so it survives reloads; the call log too.
const setMock = (config) => cdp.eval(`localStorage.setItem('__mock', ${JSON.stringify(JSON.stringify(config))}); true`);
const calls = (route) => cdp.eval(`(JSON.parse(localStorage.getItem('__calls') || '[]')).filter((call) => call.route===${JSON.stringify(route)})`);
const resetMock = (config = {}) => cdp.eval(`for (const key of ['__calls','__tickets','__tasks','__polls']) localStorage.removeItem(key); localStorage.setItem('__mock', ${JSON.stringify(JSON.stringify(config))}); true`);
const click = (selector) => cdp.eval(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('missing ' + ${JSON.stringify(selector)}); element.click(); return true; })()`);
const text = (selector) => cdp.eval(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
const toast = () => cdp.eval("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent");
const setField = (selector, value, event = 'input') => cdp.eval(`(() => { const field = document.querySelector(${JSON.stringify(selector)}); field.value = ${JSON.stringify(value)};
  field.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true })); return true; })()`);

async function openArtCoachCard() {
  const source = (await cdp.nodes()).find((node) => node.type === 'ref' && node.name === '@立绘');
  assert.ok(source, 'seed reference');
  await cdp.eval(`document.querySelector('.node[data-node="${source.id}"] .node-card')
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 480, clientY: 350 }))`);
  await click('#popover [data-action="artcoach-open"]');
  await cdp.until(`!document.getElementById('popover').hidden && !!document.querySelector('#popover [data-action="artcoach-run"]')`, 'art coach card');
}

async function uploadMask(path) {
  await click('#popover [data-action="artcoach-lock-upload"]');
  const { root } = await cdp.send('DOM.getDocument', { depth: 1 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#mask-input' });
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [path] });
}

async function openUpdreamPanel() {
  await click('[data-action="more-menu"]');
  await click('#popover [data-action="updream-open"]');
  await cdp.until(`document.getElementById('dialog').open && document.getElementById('dialog').classList.contains('updream')`, 'UPdream panel');
}

async function panelReady(model) {
  await cdp.until(`[...document.querySelectorAll('#ud-project option')].some((option) => option.value==='123') &&
    [...document.querySelectorAll('#ud-model option')].some((option) => option.value===${JSON.stringify(model)})`, 'projects and ' + model);
  if (!await cdp.eval("document.getElementById('ud-project').value")) {
    assert.equal(await cdp.eval("document.querySelector('[data-action=ud-prepare]').disabled"), true);
    await setField('#ud-project', '123', 'change');
  }
  if (!await cdp.eval("document.getElementById('ud-model').value")) {
    assert.equal(await cdp.eval("document.querySelector('[data-action=ud-prepare]').disabled"), true);
    await setField('#ud-model', model, 'change');
  }
}

before(async () => {
  if (skip) return;
  sandbox = mkdtempSync(resolve(work, 'spills-updream-'));
  const output = resolve(sandbox, 'canvas.html');
  // CANVAS_TEST_HTML lets a prebuilt single file be checked instead of building one.
  if (process.env.CANVAS_TEST_HTML) html = readFileSync(process.env.CANVAS_TEST_HTML);
  else {
    execFileSync('python3', [resolve(work, 'build.py'), '--ui-dir', resolve(work, 'final-ui'), '--output', output]);
    html = readFileSync(output);
  }
  writeFileSync(resolve(sandbox, 'mask-wrong.png'), paint(32, 24, () => [255], 1));
  writeFileSync(resolve(sandbox, 'mask-rgba.png'), paint(W, H, (x) => (x < 32 ? [255, 255, 255, 255] : [0, 0, 0, 255])));
  server = createServer((request, response) => {
    if (request.method === 'GET' && !request.url.startsWith('/api/') && !request.url.startsWith('/art-coach')) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    // Only the in-page fetch mock answers these; reaching the server means the mock was bypassed.
    response.writeHead(599, { 'Content-Type': 'application/json' }).end('{"error":"未经 mock 的请求"}');
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const profile = resolve(sandbox, 'profile');
  chrome = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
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
  await cdp.send('DOM.enable');
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: mockScript });
});

after(async () => {
  cdp?.socket.close();
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill();
    await once(chrome, 'exit');
  }
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done()));
  if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const spillMock = { spillResult: dataUrl(resultPng), spillChanged: dataUrl(changedPng) };

test('提示词栏直接选择 UPdream 模型和规格，重载后按当前提示词确认并连回生成节点', { skip, timeout: 40_000 }, async () => {
  const seed = {title:'生成方式',fields:{subject:'雨天的站台',composition:'仰视'}};
  await cdp.open(origin + '/provider/#seed=' + Buffer.from(JSON.stringify(seed)).toString('base64url'));
  await resetMock({resultPng:dataUrl(resultPng)});
  const provider = '#prompt-bar .provider-pill';
  assert.match(await text(provider), /本机生图/);
  await click(provider);
  await cdp.until("!!document.querySelector('#popover .provider-model[data-value=image-exact]')", 'inline model choice');
  assert.equal(await cdp.eval("document.querySelector('#dialog').open"), false);
  await click('#popover .provider-model[data-value=image-exact]');
  await cdp.until("!!document.querySelector('#popover #ud-project option[value=\"123\"]')");
  await setField('#popover #ud-project','123','change');
  await setField('#popover #ud-p-resolution','2K','change');
  await setField('#popover #ud-p-ratio','1:1','change');
  await click('#popover [data-action=provider-done]');
  assert.match(await text(provider), /Exact image/);
  assert.match(await text('#prompt-bar .specs-pill'), /1:1 · 2K/);
  assert.equal((await calls('updream:prepare')).length,0);
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'provider saved', 8000);
  await cdp.reload();
  assert.match(await text(provider), /Exact image/);
  await setField('#prompt-bar textarea[data-field=subject]','新的站台');
  await click('#prompt-bar [data-action=generate]');
  await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')", 'inline confirmation');
  const [prepare] = await calls('updream:prepare');
  assert.equal(prepare.body.model, 'image-exact');
  assert.equal(prepare.body.projectId, '123');
  assert.equal(prepare.body.resolution, '2K');
  assert.equal(prepare.body.ratio, '1:1');
  assert.match(prepare.body.prompt, /新的站台/);
  assert.match(prepare.body.prompt, /仰视/);
  assert.doesNotMatch(prepare.body.prompt, /输出：/);
  assert.equal((await calls('updream:submit')).length,0);
  await click('#popover [data-action=ud-submit]');
  await cdp.until("!!document.querySelector('.node.output .node-media.has-image')", 'linked UPdream result', 12_000);
  assert.equal((await calls('updream:submit')).length,1);
  assert.equal(await cdp.eval("document.querySelectorAll('.edge-line').length"),1);
  assert.deepEqual(cdp.errors, []);
});

test('提示词栏视频规格跟随模型，切回本机后恢复原画布参数', { skip, timeout: 20_000 }, async () => {
  const seed = {title:'切回本机',fields:{subject:'海边'},ratio:'9:16',resolution:'4K'};
  await cdp.open(origin + '/provider-video/#seed=' + Buffer.from(JSON.stringify(seed)).toString('base64url'));
  await resetMock({estimate:12});
  await click('#prompt-bar .provider-pill');
  await cdp.until("!!document.querySelector('.provider-model')");
  await click('#popover [data-action=ud-type][data-value=video]');
  await cdp.until("!!document.querySelector('.provider-model[data-value=video-exact]')");
  await click('#popover .provider-model[data-value=video-exact]');
  await setField('#ud-project','123','change');
  await setField('#ud-p-duration','10','change');
  await click('[data-action=provider-done]');
  assert.match(await text('#prompt-bar .specs-pill'), /10 秒/);
  await click('#prompt-bar [data-action=generate]');
  await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')");
  assert.match(await text('#popover [data-action=ud-submit]'), /12 积分/);
  await click('#popover [data-action=provider-local]');
  assert.match(await text('#prompt-bar .provider-pill'), /本机生图/);
  assert.match(await text('#prompt-bar .specs-pill'), /9:16 · 4K/);
  assert.equal((await calls('updream:submit')).length,0);
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 选择项目和模型前禁止预估，追加下一页后保留用户已选项目', { skip, timeout: 20_000 }, async () => {
  await cdp.open(`${origin}/pages/${seedFor('UPdream 翻页')}`);
  await resetMock({ paginated: true });
  await openUpdreamPanel();
  await cdp.until(`document.querySelector('#ud-project option[value="1049"]') && document.querySelector('#ud-model option[value="image-exact"]')`);
  assert.equal(await cdp.eval("document.getElementById('ud-project').value"), '');
  assert.equal(await cdp.eval("document.getElementById('ud-model').value"), '');
  await setField('#ud-prompt', '分页测试');
  assert.equal(await cdp.eval("document.querySelector('[data-action=ud-prepare]').disabled"), true);
  await setField('#ud-project', '1015', 'change');
  await click('[data-action="ud-more-projects"]');
  await cdp.until(`!!document.querySelector('#ud-project option[value="1051"]')`);
  assert.equal(await cdp.eval("document.getElementById('ud-project').value"), '1015');
  assert.equal(await cdp.eval("document.querySelector('[data-action=ud-prepare]').disabled"), true);
  await setField('#ud-model', 'image-exact', 'change');
  assert.equal(await cdp.eval("document.querySelector('[data-action=ud-prepare]').disabled"), false);
  assert.deepEqual((await calls('updream:projects')).map(({query}) => query.page), ['1','2']);
  assert.equal((await calls('updream:submit')).length, 0);
  assert.deepEqual(cdp.errors, []);
});

test('精修卡片：默认是整图串色修复 v26，可切到经典精修再切回；环境检查晚到时不会重新弹出', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/a/${seedFor('精修卡片')}`);
  await resetMock(spillMock);
  await openArtCoachCard();
  assert.match(await text('#popover'), /整图串色修复 v26/);
  assert.equal(await cdp.eval(`document.querySelector('#popover [data-action="artcoach-tab"][data-value="spills"]').getAttribute('aria-selected')`), 'true');
  assert.match(await text('#popover [data-action="artcoach-run"]'), /修复串色/);
  assert.match(await text('#ac-lock-state'), /未设置/);
  await click('#popover [data-action="artcoach-tab"][data-value="classic"]');
  await cdp.until(`!!document.getElementById('ac-strength')`, 'classic tab');
  assert.equal(await cdp.eval(`document.querySelector('#popover [data-action="artcoach-tab"][data-value="classic"]').getAttribute('aria-selected')`), 'true');
  await click('#popover [data-action="artcoach-tab"][data-value="spills"]');
  await cdp.until(`!document.getElementById('ac-strength') && /修复串色/.test(document.querySelector('#popover [data-action="artcoach-run"]')?.textContent || '')`, 'back to spills');

  await setMock({ ...spillMock, hold: ['spill/status'] });
  await click('.node.selected .toolbar [data-action="artcoach-open"]');
  await cdp.until(`/正在检查本机环境/.test(document.getElementById('popover').textContent)`, 'loading state');
  await cdp.key('Escape', 'Escape', 27);
  await cdp.until(`document.getElementById('popover').hidden`, 'popover closed');
  assert.equal(await cdp.eval(`window.__release('spill/status')`), 1);
  await sleep(150);
  assert.equal(await cdp.eval(`document.getElementById('popover').hidden`), true, 'a late status does not reopen the card');

  await setMock({ ...spillMock, spillReady: false });
  await click('.node.selected .toolbar [data-action="artcoach-open"]');
  await cdp.until(`/环境未就绪/.test(document.getElementById('popover').textContent)`, 'not ready reason');
  assert.equal(await cdp.eval(`!!document.querySelector('#popover [data-action="artcoach-run"]')`), false);
  assert.deepEqual(cdp.errors, []);
});

test('串色修复：新结果节点连到源图，卡片显示统计，大图可看改动蒙版并存为节点；撤销重做与刷新都保留', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/b/${seedFor('串色修复结果')}`);
  await resetMock(spillMock);
  const before = await cdp.nodes();
  await openArtCoachCard();
  await click('#popover [data-action="artcoach-run"]');
  await cdp.until(`[...document.querySelectorAll('.node.output .node-foot')].some((foot) => /修复 2 处/.test(foot.textContent))`, 'spill result');
  const [call] = await calls('spill');
  assert.deepEqual([call.body.version, call.body.hasLock], [1, false]);
  assert.match(await toast(), /串色修复完成（1\.2 秒）：修复 2 处 · 改动 96 像素 · 冲突 1/);
  const result = (await cdp.nodes()).find((node) => node.name === '立绘串色修复');
  assert.ok(result, 'result named after the source');
  assert.equal(result.badge, '需复核');
  assert.equal((await cdp.nodes()).length, before.length + 1);
  assert.equal(await cdp.eval("document.querySelectorAll('#edge-labels .edge-label').length"), 2);

  await click(`.node[data-node="${result.id}"] .node-foot [data-action="preview"]`);
  await cdp.until(`document.getElementById('dialog').open && !!document.querySelector('[data-action="spill-mask-toggle"]')`, 'preview with mask toggle');
  assert.match(await text('#dialog'), /修复 2 处 · 改动 96 像素 · 冲突 1 · 待复核 0 · 用时 1\.2 秒/);
  await click('[data-action="spill-mask-toggle"]');
  assert.equal(await cdp.eval(`document.querySelector('.dialog-image').src===${JSON.stringify(dataUrl(changedPng))}`), true);
  await click('[data-action="spill-mask-toggle"]');
  assert.equal(await cdp.eval(`document.querySelector('.dialog-image').src.startsWith('data:image/png')`), true);
  await click('[data-action="spill-mask-node"]');
  await cdp.until(`[...document.querySelectorAll('.node-title')].some((title) => title.textContent==='@立绘串色修复改动蒙版')`, 'mask node');

  await cdp.eval(`document.activeElement?.blur(); document.getElementById('canvas').focus(); true`);
  await cdp.key('z', 'KeyZ', 90, 4);
  await cdp.key('z', 'KeyZ', 90, 4);
  await cdp.until(`![...document.querySelectorAll('.node-title')].some((title) => title.textContent.startsWith('立绘串色修复'))`, 'undo removes both');
  await cdp.key('Z', 'KeyZ', 90, 4 | 8);
  await cdp.until(`[...document.querySelectorAll('.node.output .node-foot')].some((foot) => /修复 2 处/.test(foot.textContent))`, 'redo restores the finished result');
  assert.equal((await calls('spill')).length, 1, 'redo does not rerun');
  await cdp.until(`document.getElementById('save-button').dataset.state==='saved'`, 'saved');
  await cdp.reload();
  const reloaded = (await cdp.nodes()).find((node) => node.name === '立绘串色修复');
  assert.match(reloaded.foot, /修复 2 处 · 改动 96 像素 · 冲突 1/);
  assert.equal(reloaded.image, true);
  assert.deepEqual(cdp.errors, []);
});

test('保护区：尺寸不符被拒，RGBA PNG 转成灰度上传，画笔圈出也能用；没有改动时明确提示', { skip, timeout: 50_000 }, async () => {
  await cdp.open(`${origin}/c/${seedFor('保护区')}`);
  await resetMock({ ...spillMock, spillMode: 'nochange' });
  await openArtCoachCard();
  await uploadMask(resolve(sandbox, 'mask-wrong.png'));
  await cdp.until(`/32×24，需要与源图同为 64×48/.test(document.getElementById('toast').textContent)`, 'size rejected');
  await uploadMask(resolve(sandbox, 'mask-rgba.png'));
  await cdp.until(`/已设置（上传） · 保护 50%/.test(document.getElementById('ac-lock-state')?.textContent || '')`, 'uploaded lock');
  await click('#popover [data-action="artcoach-run"]');
  await cdp.until(`[...document.querySelectorAll('.node.output .node-foot')].some((foot) => /未检测到改动/.test(foot.textContent))`, 'no change result');
  assert.match(await toast(), /没有检测到需要修复的串色（1\.2 秒），结果与原图相同/);
  assert.equal((await cdp.nodes()).find((node) => node.name === '立绘串色修复').badge, '未检测到改动');
  let [call] = await calls('spill');
  assert.equal(call.body.hasLock, true);
  assert.deepEqual(call.body.lock, { type: 0, depth: 8, width: W, height: H }, 'the lock is an 8-bit grayscale PNG at the source size');

  await setMock(spillMock);
  await openArtCoachCard();
  assert.match(await text('#ac-lock-state'), /已设置（上传）/, 'the lock stays with its source image');
  await click('#popover [data-action="artcoach-lock-clear"]');
  await cdp.until(`/未设置/.test(document.getElementById('ac-lock-state')?.textContent || '')`, 'cleared');
  await click('#popover [data-action="artcoach-lock-draw"]');
  await cdp.until(`document.getElementById('dialog').open && !!document.querySelector('#dialog .repaint-overlay') && document.querySelector('[data-action="artcoach-lock-apply"]').disabled`, 'brush editor');
  const box = await cdp.eval(`(() => { const r = document.querySelector('#dialog .repaint-overlay').getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height}; })()`);
  await cdp.mouse('mousePressed', box.x + box.w * 0.2, box.y + box.h * 0.5);
  await cdp.mouse('mouseMoved', box.x + box.w * 0.5, box.y + box.h * 0.5);
  await cdp.mouse('mouseReleased', box.x + box.w * 0.5, box.y + box.h * 0.5);
  await cdp.until(`!document.querySelector('[data-action="artcoach-lock-apply"]').disabled`, 'brush selection');
  await click('[data-action="artcoach-lock-apply"]');
  await cdp.until(`/已设置（画笔）/.test(document.getElementById('ac-lock-state')?.textContent || '')`, 'brush lock in card');
  await click('#popover [data-action="artcoach-run"]');
  await cdp.until(`[...document.querySelectorAll('.node.output .node-foot')].some((foot) => /修复 2 处/.test(foot.textContent))`, 'brush result');
  call = (await calls('spill')).at(-1);
  assert.deepEqual(call.body.lock, { type: 0, depth: 8, width: W, height: H });
  assert.deepEqual(cdp.errors, []);
});

test('串色修复失败显示原因并能重试同一个结果节点', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/d/${seedFor('修复失败')}`);
  await resetMock({ ...spillMock, spillMode: 'fail' });
  await openArtCoachCard();
  await click('#popover [data-action="artcoach-run"]');
  await cdp.until(`[...document.querySelectorAll('.node.output .node-foot')].some((foot) => /失败：第 26 轮串色修复失败/.test(foot.textContent) && /重试修复/.test(foot.textContent))`, 'failure with retry');
  await setMock(spillMock);
  const result = (await cdp.nodes()).find((node) => node.name === '立绘串色修复');
  await click(`.node[data-node="${result.id}"] [data-action="retry"]`);
  await cdp.until(`/修复 2 处/.test(document.querySelector('.node[data-node="${result.id}"] .node-foot').textContent)`, 'retried');
  assert.equal((await cdp.nodes()).filter((node) => node.name.startsWith('立绘串色修复')).length, 1);
  assert.equal((await calls('spill')).length, 2);
});

test('UPdream 面板：读取项目与模型，参考地址只收公网 HTTPS，预估与确认分开，连点只提交一次，查询后回填图片', { skip, timeout: 60_000 }, async () => {
  await cdp.open(`${origin}/e/${seedFor('UPdream 图片')}`);
  await resetMock({ taskSequence: ['running', 'completed'], resultPng: dataUrl(resultPng) });
  await openUpdreamPanel();
  await panelReady('image-exact');
  assert.match(await text('#ud-status'), /已连接本机 UPdream CLI/);
  assert.equal(await cdp.eval(`document.querySelector('[data-action="ud-prepare"]').disabled`), true);
  assert.match(await text('#ud-actions'), /请输入提示词/);
  await setField('#ud-prompt', '雨夜站台，霓虹倒影');
  await setField('#ud-refs', 'http://cdn.example.com/a.png');
  await cdp.until(`/参考地址必须是公网 HTTPS/.test(document.getElementById('ud-actions').textContent)`, 'http rejected');
  await setField('#ud-refs', 'https://10.0.0.1/a.png');
  await cdp.until(`/参考地址必须是公网 HTTPS/.test(document.getElementById('ud-actions').textContent)`, 'private address rejected');
  await setField('#ud-refs', 'https://cdn.example.com/ref.png');
  await cdp.until(`!document.querySelector('[data-action="ud-prepare"]').disabled`, 'prepare enabled');
  assert.equal(await cdp.eval(`document.querySelector('[data-action="ud-submit"]').disabled`), true, 'nothing to confirm before an estimate');
  await click('[data-action="ud-prepare"]');
  await cdp.until(`!document.querySelector('[data-action="ud-submit"]').disabled`, 'ticket ready');
  assert.match(await text('.ud-preview'), /图片不提供预估，按 UPdream 实际扣费/);
  assert.match(await text('.ud-preview'), /Mock · image-exact/);
  const [prepare] = await calls('updream:prepare');
  assert.deepEqual(prepare.body, { type: 'image', projectId: '123', model: 'image-exact', prompt: '雨夜站台，霓虹倒影',
    referenceUrls: ['https://cdn.example.com/ref.png'], ratio: '16:9', resolution: '1K' });
  assert.equal((await calls('updream:submit')).length, 0, 'prepare never submits');

  await cdp.eval(`(() => { const button = document.querySelector('[data-action="ud-submit"]'); button.click(); button.click();
    document.querySelector('[data-action="ud-submit"]').click(); return true; })()`);
  await cdp.until(`/已提交任务 task-1/.test(document.getElementById('ud-actions').textContent)`, 'submitted');
  assert.equal((await calls('updream:submit')).length, 1, 'one click, one submission');
  assert.equal(await cdp.eval(`document.querySelector('[data-action="ud-submit"]').disabled`), true, 'the used ticket cannot be confirmed again');
  assert.match(await text('#ud-task-list'), /UPdream 图片 · image-exact/);
  await click('[data-action="close-dialog"]');
  const node = await cdp.until(`(() => { const card = [...document.querySelectorAll('.node')].find((item) => item.querySelector('.node-title')?.textContent==='UPdream 图片 · image-exact');
    return card && /UPdream (已提交|生成中)/.test(card.textContent) ? card.dataset.node : ''; })()`, 'running task node');
  await cdp.until(`!!document.querySelector('.node[data-node="${node}"] .node-media.has-image')`, 'result filled in', 15_000);
  assert.match(await text(`.node[data-node="${node}"] .node-foot`), /UPdream 图片/);
  const [result] = await calls('updream:result');
  assert.deepEqual(result.query, { id: 'task-1', project: '123', index: '0' });
  assert.ok((await calls('updream:task')).length >= 2);
  assert.equal((await calls('updream:submit')).length, 1);
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 视频：报价显示在确认按钮，改参数作废凭证；提交状态未确认时不建节点、也不能再提交', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/f/${seedFor('UPdream 视频')}`);
  await resetMock({ estimate: 12, submitMode: 'unconfirmed' });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await click('[data-action="ud-type"][data-value="video"]');
  await panelReady('video-exact');
  assert.equal(await cdp.eval(`[...document.querySelectorAll('#ud-p-duration option')].map((option) => option.textContent).join(',')`), '5 秒,10 秒');
  assert.equal(await cdp.eval(`document.getElementById('ud-p-audio').checked`), true);
  await setField('#ud-prompt', '镜头缓慢推进');
  await setField('#ud-refs', 'https://cdn.example.com/a.png\nhttps://cdn.example.com/b.png');
  await cdp.until(`/视频只接受一张首帧图地址/.test(document.getElementById('ud-actions').textContent)`, 'one first frame');
  await setField('#ud-refs', '');
  await click('[data-action="ud-prepare"]');
  await cdp.until(`!document.querySelector('[data-action="ud-submit"]').disabled`, 'video ticket');
  assert.match(await text('.ud-preview'), /预估 12 积分/);
  assert.match(await text('[data-action="ud-submit"]'), /确认提交 · 12 积分/);
  assert.deepEqual((await calls('updream:prepare'))[0].body, { type: 'video', projectId: '123', model: 'video-exact', prompt: '镜头缓慢推进',
    referenceUrls: [], duration: 5, resolution: '720p', audio: true });

  await setField('#ud-p-duration', '10', 'change');
  await cdp.until(`/参数已改动，请重新预估/.test(document.getElementById('ud-actions').textContent) && document.querySelector('[data-action="ud-submit"]').disabled`, 'stale ticket');
  await click('[data-action="ud-prepare"]');
  await cdp.until(`!document.querySelector('[data-action="ud-submit"]').disabled`, 'second ticket');
  assert.equal((await calls('updream:prepare'))[1].body.duration, 10);
  const nodes = (await cdp.nodes()).length;
  await click('[data-action="ud-submit"]');
  await cdp.until(`/提交状态未确认/.test(document.getElementById('ud-actions').textContent)`, 'unconfirmed');
  assert.match(await text('#ud-actions'), /核对/);
  assert.equal(await cdp.eval(`document.querySelector('[data-action="ud-submit"]').disabled`), true);
  assert.equal((await cdp.nodes()).length, nodes, 'no node for an unconfirmed submission');
  const submits = await calls('updream:submit');
  assert.equal(submits.length, 1);
  assert.equal(submits[0].body.ticket, 'canvas-t2', 'the stale first ticket was never used');
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 晚到响应：切换类型只采用最后一次模型目录；关闭面板后晚到的状态被丢弃；旧草稿保留表单', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/g/${seedFor('UPdream 晚到')}`);
  await resetMock({ hold: ['updream:models'] });
  await openUpdreamPanel();
  await cdp.until(`document.querySelector('#ud-project option[value="123"]') && /正在读取模型/.test(document.getElementById('ud-model').textContent)`, 'models loading');
  await click('[data-action="ud-type"][data-value="video"]');
  await cdp.until(`(window.__gates['updream:models'] || []).length===2`, 'two catalogue requests');
  assert.equal(await cdp.eval(`window.__release('updream:models')`), 2);
  await panelReady('video-exact');
  assert.equal(await cdp.eval(`[...document.querySelectorAll('#ud-model option')].some((option) => option.value==='image-exact')`), false);
  await setField('#ud-prompt', '保留在草稿里的提示词');
  await click('[data-action="close-dialog"]');

  await setMock({ hold: ['updream:status'] });
  await openUpdreamPanel();
  await cdp.until(`/正在检查本机 UPdream CLI/.test(document.getElementById('ud-status').textContent)`, 'status loading');
  await click('[data-action="close-dialog"]');
  assert.equal(await cdp.eval(`window.__release('updream:status')`), 1);
  await sleep(200);
  assert.equal(await cdp.eval(`document.getElementById('dialog').open`), false);
  assert.equal((await calls('updream:projects')).length, 1, 'a late status after closing loads nothing');

  await setMock({});
  await cdp.until(`document.getElementById('save-button').dataset.state==='saved'`, 'saved', 8000);
  await cdp.reload();
  await openUpdreamPanel();
  await panelReady('video-exact');
  assert.equal(await cdp.eval(`document.getElementById('ud-prompt').value`), '保留在草稿里的提示词');
  assert.equal(await cdp.eval(`document.querySelector('[data-action="ud-type"][data-value="video"]').getAttribute('aria-pressed')`), 'true');
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 刷新后继续查询；结果载入失败给外链后备，重新载入只查询不提交；视频回填；任务失败显示原因', { skip, timeout: 90_000 }, async () => {
  await cdp.open(`${origin}/h/${seedFor('UPdream 恢复')}`);
  await resetMock({ taskSequence: ['running', 'running', 'running', 'running', 'running', 'running'], resultMode: '404', resultPng: dataUrl(resultPng) });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await setField('#ud-prompt', '刷新后继续');
  await click('[data-action="ud-prepare"]');
  await cdp.until(`!document.querySelector('[data-action="ud-submit"]').disabled`, 'ticket');
  await click('[data-action="ud-submit"]');
  await cdp.until(`/已提交任务 task-1/.test(document.getElementById('ud-actions').textContent)`, 'submitted');
  await click('[data-action="close-dialog"]');
  await cdp.until(`document.getElementById('save-button').dataset.state==='saved'`, 'saved', 8000);
  await cdp.reload();
  const card = `[...document.querySelectorAll('.node')].find((item) => item.querySelector('.node-title')?.textContent==='UPdream 图片 · image-exact')`;
  assert.match(await cdp.eval(`${card}.textContent`), /UPdream (已提交|生成中)/, 'still running after reload, not interrupted');
  await cdp.until(`(JSON.parse(localStorage.getItem('__polls') || '{}'))['task-1']>=1`, 'polling resumed');
  await setMock({ taskSequence: ['completed'], resultMode: '404', resultPng: dataUrl(resultPng) });
  await cdp.until(`/任务已完成，但结果没能载入画布/.test(${card}.querySelector('.node-foot').textContent)`, 'load failure', 15_000);
  assert.match(await cdp.eval(`${card}.querySelector('.node-foot').textContent`), /重新载入/);
  await cdp.eval(`window.open = (url) => { window.__opened = url; return null; }; ${card}.querySelector('[data-action="updream-link"]').click(); true`);
  assert.equal(await cdp.eval('window.__opened'), 'https://cdn.example.com/out.png');
  await setMock({ taskSequence: ['completed'], resultPng: dataUrl(resultPng) });
  await cdp.eval(`${card}.querySelector('.node-foot [data-action="retry"]').click(); true`);
  await cdp.until(`!!${card}.querySelector('.node-media.has-image')`, 'reloaded result');
  assert.equal((await calls('updream:submit')).length, 1, 'reload and retry never resubmit');

  await setMock({ taskSequence: ['completed'], resultMode: 'video' });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await click('[data-action="ud-type"][data-value="video"]');
  await panelReady('video-exact');
  await setField('#ud-prompt', '视频回填');
  await click('[data-action="ud-prepare"]');
  await cdp.until(`!document.querySelector('[data-action="ud-submit"]').disabled`, 'video ticket');
  await click('[data-action="ud-submit"]');
  await cdp.until(`/已提交任务 task-2/.test(document.getElementById('ud-actions').textContent)`, 'video submitted');
  await click('[data-action="close-dialog"]');
  const video = `[...document.querySelectorAll('.node')].find((item) => item.querySelector('.node-title')?.textContent==='UPdream 视频 · video-exact')`;
  await cdp.until(`!!${video}?.querySelector('.node-media.has-image') && /选帧/.test(${video}.querySelector('.node-foot').textContent)`, 'video filled in', 20_000);

  await setMock({ taskSequence: ['failed'] });
  await openUpdreamPanel();
  await panelReady('video-exact');
  await click('[data-action="ud-prepare"]');
  await cdp.until(`!document.querySelector('[data-action="ud-submit"]').disabled`, 'third ticket');
  await click('[data-action="ud-submit"]');
  await cdp.until(`/已提交任务 task-3/.test(document.getElementById('ud-actions').textContent)`, 'third submitted');
  await click('[data-action="close-dialog"]');
  const failed = `[...document.querySelectorAll('.node')].filter((item) => item.querySelector('.node-title')?.textContent.startsWith('UPdream 视频')).at(-1)`;
  await cdp.until(`/失败：UPdream 任务失败/.test(${failed}.querySelector('.node-foot').textContent) && /重新查询/.test(${failed}.querySelector('.node-foot').textContent)`, 'task failure', 15_000);
  assert.equal((await calls('updream:submit')).length, 3);
  assert.deepEqual(cdp.errors, []);
});
