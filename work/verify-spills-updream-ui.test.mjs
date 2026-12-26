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
  // 清单缓存只在专门的测试里跨页面保留
  if (location.origin !== 'null' && location.pathname !== '/provider-cache/') { try { localStorage.removeItem('canvas-updream-cache'); } catch {} }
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
      if (cfg.formats) image.push({ value: 'image-alpha', label: 'Alpha image', ratios: ['1:1'], resolutions: ['1K'], qualities: ['high'], supports_transparency: true, output_formats: ['png', 'gif'] },
        { value: 'image-vector', label: 'Vector image', ratios: ['1:1'], resolutions: ['1K'], supports_transparency: true, output_formats: ['png', 'svg'] });
      const video = [{ value: 'video-exact', label: 'Exact video', durations: [5, 10], default_duration: 5, resolutions: ['720p'], generate_types: ['t2v', 'i2v'], supports_audio: true, default_audio: true }];
      if (cfg.core) {
        const span = (min, max) => ({ min, max });
        video.push({ value: 'video-modes', label: 'Modes', durations: [-1, 5], default_duration: 5, resolutions: ['720p'], generate_types: ['t2v', 'i2v', 'firstlast', 'ref2v', 'video_edit'],
          operation_constraints: { first_last_frame: { images: span(1, 2) }, reference_to_video: { images: span(0, 9), audios: span(0, 3), videos: span(0, 5) } } });
      }
      const catalogue = { image, video,
        audio: [{ value: 'tts', label: 'TTS', supports_voice: true, audio_formats: ['mp3', 'pcm'], default_format: 'mp3', emotions: ['happy'], speed_range: [0.5, 2], vol_range: [0.01, 10], pitch_range: [-12, 12], supports_reference_audio: false, max_reference_audios: 0 },
          { value: 'seed', label: 'Seed', supports_voice: false, audio_formats: ['wav'], default_format: 'wav', supports_reference_audio: true, max_reference_audios: 3, supports_reference_image: true, max_ref_images: 1 }],
        music: [{ value: 'music-2.6', label: 'Music 2.6', supports_instrumental: true, supports_lyrics: true, audio_formats: ['mp3'], default_format: 'mp3' }, { value: 'music-cover', label: 'Cover', audio_formats: ['mp3'] },
          { value: 'mureka-9.6', label: 'Mureka', supports_instrumental: true, supports_reference_audio: true, max_reference_audios: 2, styles: ['pop', 'jazz'], min_duration: 120, max_duration: 300, audio_formats: ['mp3'] }],
        text: [{ value: 'writer', label: 'Writer', supports_image: true, max_ref_images: 5 }] };
      const type = url.searchParams.get('type');
      return json(200, { type, models: catalogue[type], ...(type === 'audio' ? { voices: [{ label: '中文女声', lang: 'zh', voice_id: 'Sweet Lady', previewUrl: 'https://cdn.example.com/v.mp3' }] } : {}) });
    }
    if (route === 'updream:upload') {
      const count = read('__uploads', 0) + 1;
      write('__uploads', count);
      if (cfg.uploadMode === 'fail') return json(502, { error: '上传状态未确认，请重新上传。' });
      const audio = init.body.type.startsWith('audio/');
      return json(200, { url: 'https://cdn.example.com/up-' + count + (audio ? '.mp3' : '.png'), assetId: String(count), type: audio ? 'audio' : 'image', name: url.searchParams.get('name') });
    }
    if (route === 'updream:prepare') {
      const tickets = read('__tickets', {});
      const ticket = 'canvas-t' + (Object.keys(tickets).length + 1);
      tickets[ticket] = { open: true, draft: body };
      write('__tickets', tickets);
      const params = body.type === 'video' ? { duration: body.duration, resolution: body.resolution, generate_type: body.referenceUrls?.length ? 'i2v' : 't2v', audio: body.audio }
        : { num_images: 1, ratio: body.ratio, image_resolution: body.resolution, ...(body.referenceUrls?.length ? { reference_images: body.referenceUrls } : {}) };
      const planned = cfg.estimates?.[Object.keys(tickets).length - 1];
      return json(200, { ticket, expiresIn: cfg.expiresIn ?? 300, estimatedCredits: planned !== undefined ? planned : body.type === 'video' ? (cfg.estimate ?? 12) : body.type === 'image' ? (cfg.imageEstimate ?? null) : null,
        request: { type: body.type, projectId: body.projectId, teamId: body.teamId || '', model: body.model, prompt: body.prompt, params } });
    }
    if (route === 'updream:submit') {
      if (body.confirmed !== true) return json(400, { error: '请先确认本次 UPdream 生成和积分消耗。' });
      const tickets = read('__tickets', {});
      const ticket = tickets[body.ticket];
      if (!ticket?.open) return json(409, { error: '此 UPdream 确认凭证已使用或已过期。' });
      ticket.open = false;
      write('__tickets', tickets);
      if (cfg.secondSubmit && read('__tasks', 0) === 1) return json(cfg.secondSubmit, { error: '第二次提交出错（测试）。' });
      if (cfg.submitMode === 'rejected') return json(400, { error: 'UPdream 拒绝了参数，请核对项目和模型设置。原因：参考图无法读取（REF_IMAGE_INVALID）' });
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
      return json(200, { taskId: url.searchParams.get('id'), status: cfg.statuses?.[url.searchParams.get('id')] || sequence[Math.min(index, sequence.length) - 1], resultUrls: ['https://cdn.example.com/out.png'], ...(cfg.resultText ? { resultText: cfg.resultText } : {}) });
    }
    if (route === 'updream:result') {
      const file = cfg.results?.[url.searchParams.get('id')];
      if (file) return realFetch(file);
      if (cfg.resultMode === '404') return json(404, { error: '未知的 UPdream 接口。' });
      if (cfg.resultMode === 'svg') return new Response(cfg.resultSvg, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
      if (cfg.resultMode === 'audio') {
        const rate = 8000, samples = rate * 2, bytes = new DataView(new ArrayBuffer(44 + samples));
        const tag = (at, word) => [...word].forEach((letter, index) => bytes.setUint8(at + index, letter.charCodeAt(0)));
        tag(0, 'RIFF'); bytes.setUint32(4, 36 + samples, true); tag(8, 'WAVEfmt '); bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true);
        bytes.setUint32(24, rate, true); bytes.setUint32(28, rate, true); bytes.setUint16(32, 1, true); bytes.setUint16(34, 8, true); tag(36, 'data'); bytes.setUint32(40, samples, true);
        for (let i = 0; i < samples; i++) bytes.setUint8(44 + i, 128);
        return new Response(bytes.buffer, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
      }
      if (cfg.resultMode === 'video') return new Response(await makeWebm(), { status: 200, headers: { 'Content-Type': 'video/webm' } });
      return new Response(pngBytes(cfg.resultPng), { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    return json(404, { error: '未知的 UPdream 接口。' });
  };
})();`;

const files = {};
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
const resetMock = (config = {}) => cdp.eval(`for (const key of ['canvas-updream-cache','canvas-updream-project','__calls','__tickets','__tasks','__polls','__uploads']) localStorage.removeItem(key); localStorage.setItem('__mock', ${JSON.stringify(JSON.stringify(config))}); true`);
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
    if (request.url.startsWith('/files/')) {
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(files[request.url.slice(7)]);
      return;
    }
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
    '--headless=new', '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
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
  await cdp.until("!!document.querySelector('#popover .pv-card')");
  assert.equal(await cdp.eval("document.querySelectorAll('#popover #ud-project, #popover #ud-team, #popover #ud-refs, #popover select').length"), 0, '没有项目、团队、参考图和下拉菜单');
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#popover [data-param=resolution] .pv-card')].map((e) => e.textContent)"), ['1K','2K'], '只列该模型支持的分辨率');
  await click('#popover .pv-card[data-key=resolution][data-value="2K"]');
  await click('#popover .pv-card[data-key=ratio][data-value="1:1"]');
  await click('#popover [data-action=provider-done]');
  assert.match(await text(provider), /Exact image/);
  assert.match(await text('#prompt-bar .pill-specs'), /1:1 · 2K/);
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
  await click('#popover .pv-card[data-key=duration][data-value="10"]');
  await click('[data-action=provider-done]');
  assert.match(await text('#prompt-bar .pill-specs'), /10 秒/);
  await click('#prompt-bar [data-action=generate]');
  await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')");
  assert.match(await text('#popover [data-action=ud-submit]'), /12 积分/);
  await click('#popover [data-action=provider-local]');
  assert.match(await text('#prompt-bar .provider-pill'), /本机生图/);
  assert.match(await text('#prompt-bar .pill-specs'), /9:16 · 4K/);
  assert.equal((await calls('updream:submit')).length,0);
  assert.deepEqual(cdp.errors, []);
});

test('提示词栏窗口：本机规格与模型同窗；清单只在打开画布时检查一次；连好的参考图在预估时自动上传，同图不重传', { skip, timeout: 60_000 }, async () => {
  const seed = {title:'合并窗口',fields:{subject:'海边'},ratio:'9:16',resolution:'4K',references:[{name:'立绘',dataUrl:dataUrl(sourcePng)}]};
  const link = origin + '/provider-cache/#seed=' + Buffer.from(JSON.stringify(seed)).toString('base64url');
  const pill = '#prompt-bar .provider-pill';
  const count = async (route) => (await calls('updream:' + route)).length;
  await cdp.open(link);
  await resetMock({imageEstimate:45});
  await cdp.reload();
  assert.equal(await count('status'), 0, '没用过 UPdream 时打开画布不启动 CLI');
  await click(pill);
  await cdp.until("!!document.querySelector('.provider-model')");
  await click('#popover [data-action=set-ratio][data-value="1:1"]');
  assert.match(await text('#prompt-bar .pill-specs'), /1:1 · 4K/);
  assert.equal(await cdp.eval("document.querySelector('#popover [data-action=set-ratio][data-value=\"1:1\"]').getAttribute('aria-current')"), 'true', '本机规格留在同一窗口');
  for (let i = 0; i < 3; i++) { await cdp.key('Escape','Escape',27).catch(() => {}); await cdp.eval("document.getElementById('popover').hidden || document.body.click()"); await click(pill); }
  if (await cdp.eval("document.getElementById('popover').hidden")) await click(pill);
  assert.equal(await cdp.eval("!!document.querySelector('.provider-model')"), true, '再次打开立即有清单');
  assert.deepEqual([await count('status'), await count('models'), await count('projects')], [1,1,1], '重复打开不再检查');
  await click('#popover .provider-model[data-value=image-exact]');
  assert.match(await text('#popover'), /已连接 1 张参考图/);
  assert.equal(await count('upload'), 0);
  await click('#popover [data-action=ud-prepare]');
  await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')");
  assert.match(await text('#popover .ud-preview'), /Mock/, '确认前看得到项目名');
  await click('#popover .pv-card[data-key=resolution][data-value="2K"]');
  assert.equal(await cdp.eval("!!document.querySelector('#popover [data-action=ud-submit]:enabled')"), false, '改规格后旧凭证作废');
  await click('#popover [data-action=ud-prepare]');
  await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')");
  assert.equal(await count('upload'), 1, '同一张只传一次');
  const [,last] = await calls('updream:prepare');
  assert.deepEqual(last.body.referenceUrls, ['https://cdn.example.com/up-1.png']);
  assert.match(last.body.prompt, /^附图按以下顺序对应.*\n参考图 1：@[^\n]+（(角色|画风|构图|动作)参考[^\n]*）\n\n/, '送出的提示词写明参考图用途');
  assert.doesNotMatch(last.body.prompt, /参考图 2/, '同图只算一张，编号与上传的地址一致');
  assert.equal(await count('submit'), 0);
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'saved', 8000);
  await cdp.reload();
  await cdp.until("JSON.parse(localStorage.getItem('__calls')).filter((c) => c.route==='updream:status').length===2", '重新打开画布时检查一次');
  await click(pill);
  assert.equal(await cdp.eval("!!document.querySelector('.provider-model')"), true, '检查期间也能直接用');
  assert.equal(await count('status'), 2);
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
  assert.match(await text('.ud-preview'), /这次没有查到图片报价，按 UPdream 实际扣费/);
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

  // 已有缓存时重新打开不再检查；点「重新检查」才会重读。
  await setMock({ hold: ['updream:status'] });
  await openUpdreamPanel();
  await panelReady('video-exact');
  await click('[data-action="ud-recheck"]');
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

// ---- 生成核心：视频方式、素材上传、语音、音乐、文本 ----
const chooseType = async (type, model) => {
  await click(`[data-action="ud-type"][data-value="${type}"]`);
  await panelReady(model);
  if (await cdp.eval("document.getElementById('ud-model').value") !== model) await setField('#ud-model', model, 'change');
};
const estimateDraft = async () => {
  await cdp.until(`!document.querySelector('[data-action="ud-prepare"]').disabled`, 'prepare enabled: ' + await text('#ud-actions'));
  await click('[data-action="ud-prepare"]');
  await cdp.until(`!document.querySelector('[data-action="ud-submit"]').disabled`, 'ticket');
  return (await calls('updream:prepare')).at(-1).body;
};
const nodeCard = (title) => `[...document.querySelectorAll('.node')].find((item) => item.querySelector('.node-title')?.textContent===${JSON.stringify(title)})`;

test('UPdream 素材：从画布选图会上传并填好地址，同一张只传一次；首尾帧、多图参考按规则校验，换顺序和移除有效', { skip, timeout: 60_000 }, async () => {
  await cdp.open(`${origin}/u1/${seedFor('UPdream 素材')}`);
  await resetMock({ core: true });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await chooseType('video', 'video-modes');
  assert.equal(await cdp.eval(`[...document.querySelectorAll('#ud-p-generateType option')].map((option) => option.value).join()`), 'auto,firstlast,ref2v', 'video editing is not offered');
  assert.equal(await cdp.eval(`document.querySelector('#ud-p-duration option').textContent`), '自动');
  await setField('#ud-prompt', '两帧之间平滑过渡');
  await setField('#ud-p-generateType', 'firstlast', 'change');
  await cdp.until(`/首尾帧需要 2 张图/.test(document.getElementById('ud-actions').textContent)`, 'two frames needed');
  await click('[data-action="ud-pick"][data-value="images"]');
  assert.equal((await calls('updream:upload')).length, 0, 'opening the picker uploads nothing');
  await click('.ud-picker [data-action="ud-pick-node"]');
  await cdp.until(`document.getElementById('ud-refs').value==='https://cdn.example.com/up-1.png'`, 'uploaded address');
  const [upload] = await calls('updream:upload');
  assert.deepEqual(upload.query, { project: '123', name: '立绘' });
  await setField('#ud-refs', 'https://cdn.example.com/up-1.png\nhttps://cdn.example.com/last.png');
  await cdp.until(`document.querySelectorAll('#ud-mats-images .ud-mat').length===2`, 'two rows');
  assert.match(await text('#ud-mats-images'), /首帧立绘尾帧last\.png/);
  await click('#ud-mats-images .ud-mat:nth-child(2) [data-action="ud-mat-up"]');
  let body = await estimateDraft();
  assert.equal(body.generateType, 'firstlast');
  assert.deepEqual(body.referenceUrls, ['https://cdn.example.com/last.png', 'https://cdn.example.com/up-1.png']);
  await click('#ud-mats-images [data-action="ud-mat-remove"]');
  await cdp.until(`/参数已改动/.test(document.getElementById('ud-actions').textContent)`, 'old ticket dropped');
  await setField('#ud-p-generateType', 'ref2v', 'change');
  await setField('#ud-audio-refs', 'https://cdn.example.com/a.mp3');
  body = await estimateDraft();
  assert.deepEqual([body.generateType, body.referenceUrls, body.audioUrls], ['ref2v', ['https://cdn.example.com/up-1.png'], ['https://cdn.example.com/a.mp3']]);
  await chooseType('image', 'image-exact');
  await setField('#ud-refs', '', 'change');
  await click('[data-action="ud-pick"][data-value="images"]');
  await click('.ud-picker [data-action="ud-pick-node"]');
  await cdp.until(`document.getElementById('ud-refs').value==='https://cdn.example.com/up-1.png'`, 'cached address');
  assert.equal((await calls('updream:upload')).length, 1, 'the same picture is uploaded once per project');
  assert.equal((await calls('updream:submit')).length, 0);
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 上传失败：显示原因、不改已有地址、不自动重传', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/u2/${seedFor('UPdream 上传失败')}`);
  await resetMock({ uploadMode: 'fail' });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await setField('#ud-refs', 'https://cdn.example.com/keep.png');
  await click('[data-action="ud-pick"][data-value="images"]');
  await click('.ud-picker [data-action="ud-pick-node"]');
  await cdp.until(`/上传状态未确认/.test(document.getElementById('ud-actions').textContent)`, 'failure shown');
  await sleep(300);
  assert.equal((await calls('updream:upload')).length, 1);
  assert.equal(await cdp.eval(`document.getElementById('ud-refs').value`), 'https://cdn.example.com/keep.png');
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 语音：必须选音色，参数按范围校验；结果可播放，刷新后仍在，也能当参考音频上传', { skip, timeout: 90_000 }, async () => {
  await cdp.open(`${origin}/u3/${seedFor('UPdream 语音')}`);
  await resetMock({ resultMode: 'audio' });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await chooseType('audio', 'tts');
  assert.equal(await cdp.eval(`!!document.querySelector('.ud-materials')`), false, 'speech takes no references');
  await setField('#ud-prompt', '你好，世界');
  await cdp.until(`/请选择音色/.test(document.getElementById('ud-actions').textContent)`, 'voice needed');
  await setField('#ud-x-voiceId', 'Sweet Lady', 'change');
  await cdp.until(`!!document.querySelector('[data-action="ud-voice-preview"]')`, 'voice preview');
  await setField('#ud-x-speed', '3');
  await cdp.until(`/语速要在 0.5 到 2 之间/.test(document.getElementById('ud-actions').textContent)`, 'speed range');
  await setField('#ud-x-speed', '1.2');
  await setField('#ud-x-emotion', 'happy', 'change');
  await sleep(50);
  assert.equal(await cdp.eval(`[...document.querySelectorAll('#ud-x-format option')].map((option) => option.value).join()`), 'mp3', 'raw pcm cannot be played back');
  assert.deepEqual(await estimateDraft(), { type: 'audio', projectId: '123', model: 'tts', prompt: '你好，世界', referenceUrls: [], format: 'mp3', voiceId: 'Sweet Lady', speed: 1.2, emotion: 'happy' });
  assert.match(await text('.ud-preview'), /语音不提供预估，按 UPdream 实际扣费/);
  await click('[data-action="ud-submit"]');
  await cdp.until(`/已提交任务 task-1/.test(document.getElementById('ud-actions').textContent)`, 'submitted');
  await click('[data-action="close-dialog"]');
  const card = nodeCard('UPdream 语音 · tts');
  await cdp.until(`!!${card}?.querySelector('.ud-play')`, 'audio card', 15_000);
  assert.match(await cdp.eval(`${card}.querySelector('.node-foot').textContent`), /0:02 · UPdream 语音.*播放/);
  await cdp.until(`document.getElementById('save-button').dataset.state==='saved'`, 'saved', 8000);
  await cdp.reload();
  await cdp.until(`!!${card}?.querySelector('.ud-play')`, 'audio survives a reload');
  await cdp.eval(`${card}.querySelector('.node-foot [data-action="updream-play"]').click(); true`);
  await cdp.until(`!!${card}.querySelector('.ud-sound.is-playing')`, 'playing');
  await cdp.until(`!${card}.querySelector('.ud-sound.is-playing')`, 'stops at the end', 8000);
  await openUpdreamPanel();
  await panelReady('tts');
  await setField('#ud-model', 'seed', 'change');
  await click('[data-action="ud-pick"][data-value="audios"]');
  await click('.ud-picker [data-action="ud-pick-node"]');
  await cdp.until(`document.getElementById('ud-audio-refs').value==='https://cdn.example.com/up-1.mp3'`, 'audio uploaded');
  const body = await estimateDraft();
  assert.deepEqual([body.format, body.audioUrls, body.voiceId], ['wav', ['https://cdn.example.com/up-1.mp3'], undefined]);
  await setField('#ud-refs', 'https://cdn.example.com/x.png');
  await cdp.until(`/参考图和参考音频只能用一种/.test(document.getElementById('ud-actions').textContent)`, 'image or audio, not both');
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 音乐：歌词与纯音乐、曲风与参考用途随模型变化；翻唱模型标明暂不支持', { skip, timeout: 60_000 }, async () => {
  await cdp.open(`${origin}/u4/${seedFor('UPdream 音乐')}`);
  await resetMock({});
  await openUpdreamPanel();
  await panelReady('image-exact');
  await chooseType('music', 'music-2.6');
  await setField('#ud-prompt', '轻快的城市流行');
  await cdp.until(`/请输入歌词，或打开「纯音乐」/.test(document.getElementById('ud-actions').textContent)`, 'lyrics needed');
  await cdp.eval(`document.getElementById('ud-x-instrumental').click(); true`);
  await cdp.until(`!document.getElementById('ud-x-lyrics')`, 'no lyrics for instrumentals');
  assert.deepEqual(await estimateDraft(), { type: 'music', projectId: '123', model: 'music-2.6', prompt: '轻快的城市流行', lyrics: '', instrumental: true });
  await cdp.eval(`document.getElementById('ud-x-instrumental').click(); true`);
  await setField('#ud-model', 'music-cover', 'change');
  await cdp.until(`/翻唱模型的参考音频参数没有公开/.test(document.getElementById('ud-actions').textContent)`, 'cover blocked');
  await setField('#ud-model', 'mureka-9.6', 'change');
  await cdp.eval(`document.querySelector('[data-udx="style"][value="jazz"]').click(); true`);
  await sleep(50);
  let body = await estimateDraft();
  assert.deepEqual([body.styles, body.audioRefs, body.instrumental], [['jazz'], [], false]);
  await setField('#ud-x-lyrics', '[Verse] 雨落在窗');
  await setField('#ud-x-lyrics', '[Verse] 雨落在窗', 'change');
  await cdp.until(`!!document.getElementById('ud-x-gender') && !document.querySelector('.ud-styles')`, 'lyrics mode fields');
  await setField('#ud-audio-refs', 'https://cdn.example.com/a.mp3\nhttps://cdn.example.com/b.mid');
  await cdp.until(`document.querySelectorAll('#ud-mats-audios select').length===2`, 'purposes');
  await cdp.until(`/旋律参考只能单独使用/.test(document.getElementById('ud-actions').textContent)`, 'melody stands alone');
  await setField('#ud-audio-refs', 'https://cdn.example.com/a.mp3');
  await cdp.until(`/曲风参考和音乐描述只能用一种/.test(document.getElementById('ud-actions').textContent)`, 'style reference or prompt');
  await setField('#ud-prompt', '');
  body = await estimateDraft();
  assert.deepEqual([body.prompt, body.audioRefs], ['', [{ url: 'https://cdn.example.com/a.mp3', purpose: 'reference' }]]);
  assert.equal(body.styles, undefined);
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 文本：结果显示在卡片里，可存为文本节点；画布图片可作参考', { skip, timeout: 60_000 }, async () => {
  await cdp.open(`${origin}/u5/${seedFor('UPdream 文本')}`);
  await resetMock({ resultText: '一段<b>写好</b>的旁白' });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await chooseType('text', 'writer');
  await setField('#ud-prompt', '给这张立绘写旁白');
  await click('[data-action="ud-pick"][data-value="images"]');
  await click('.ud-picker [data-action="ud-pick-node"]');
  await cdp.until(`document.getElementById('ud-refs').value!==''`, 'picture attached');
  assert.deepEqual(await estimateDraft(), { type: 'text', projectId: '123', model: 'writer', prompt: '给这张立绘写旁白', referenceUrls: ['https://cdn.example.com/up-1.png'] });
  await click('[data-action="ud-submit"]');
  await cdp.until(`/已提交任务 task-1/.test(document.getElementById('ud-actions').textContent)`, 'submitted');
  await click('[data-action="close-dialog"]');
  const card = nodeCard('UPdream 文本 · writer');
  await cdp.until(`(${card}?.querySelector('.ud-text')?.textContent || '').includes('一段<b>写好</b>的旁白')`, 'escaped text result', 15_000);
  assert.equal((await calls('updream:result')).length, 0, 'text needs no file download');
  await cdp.eval(`${card}.querySelector('.node-foot [data-action="updream-text"]').click(); true`);
  await cdp.until(`[...document.querySelectorAll('.node.text .note-preview, .node.note .note-preview')].some((item) => /写好/.test(item.textContent))`, 'text node');
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 图片报价：确认按钮显示积分；提交被拒时显示 UPdream 给的原因，不建节点也不重发', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/u6/${seedFor('UPdream 图片报价')}`);
  await resetMock({ imageEstimate: 60, submitMode: 'rejected' });
  await openUpdreamPanel();
  await panelReady('image-exact');
  await setField('#ud-prompt', '雨夜站台');
  await estimateDraft();
  assert.match(await text('.ud-preview'), /预估 60 积分/);
  assert.match(await text('[data-action="ud-submit"]'), /确认提交 · 60 积分/);
  const nodes = (await cdp.nodes()).length;
  await click('[data-action="ud-submit"]');
  await cdp.until(`/参考图无法读取（REF_IMAGE_INVALID）/.test(document.getElementById('ud-actions').textContent)`, 'reason shown');
  await sleep(300);
  assert.equal((await calls('updream:submit')).length, 1);
  assert.equal((await cdp.nodes()).length, nodes);
  assert.equal(await cdp.eval(`document.querySelector('[data-action="ud-submit"]').disabled`), true);
  assert.deepEqual(cdp.errors, []);
});

test('UPdream 输出格式：只有平台标明支持的模型能选透明 PNG 或 SVG；参数随节点保存；SVG 结果保留矢量源，含不支持内容时放预览', { skip, timeout: 60_000 }, async () => {
  const card = (value) => `#popover .pv-card[data-key=outputFormat][data-value="${value}"]`;
  const values = () => cdp.eval("[...document.querySelectorAll('#popover .pv-card[data-key=outputFormat]')].map((item) => item.dataset.value)");
  const vector = '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 12"><path fill="#f00" d="M0 0h24v12H0z"/></svg>';
  await cdp.open(`${origin}/fmt/${seedFor('输出格式')}`);
  await resetMock({ formats: true, taskSequence: ['completed'], resultMode: 'svg', resultSvg: vector });
  await cdp.reload();
  await click('#prompt-bar .provider-pill');
  await cdp.until("!!document.querySelector('.provider-model[data-value=image-vector]')");
  await click('#popover .provider-model[data-value=image-exact]');
  assert.deepEqual(await values(), [], '不支持的模型不显示');
  await click('#popover .provider-model[data-value=image-alpha]');
  assert.deepEqual(await values(), ['', 'transparent', 'fine']);
  await click(card('transparent'));
  assert.match(await text('#prompt-bar .pill-specs'), /透明 · 1:1 · 1K · 高/);
  await click('#popover .provider-model[data-value=image-vector]');
  assert.deepEqual(await values(), ['', 'transparent', 'fine', 'svg']);
  await click(card(''));
  await setField('#prompt-bar textarea[data-field=subject]', '一颗红色方块');
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'saved', 8000);
  await click('#prompt-bar [data-action=generate]');
  await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')", 'default ticket');
  assert.equal('outputFormat' in (await calls('updream:prepare')).at(-1).body, false, '默认不带参数');
  for (const [format, source] of [['transparent', null], ['svg', vector]]) {
    await click(card(format));
    assert.equal(await cdp.eval("!!document.querySelector('#popover [data-action=ud-submit]:enabled')"), false, '换格式后旧凭证作废');
    await click('#popover [data-action=ud-prepare]');
    await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')", format);
    assert.equal((await calls('updream:prepare')).at(-1).body.outputFormat, format);
    if (!source) continue;
    await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'saved', 8000);
    await cdp.reload();
    assert.match(await text('#prompt-bar .pill-specs'), /SVG/, '刷新后仍是 SVG');
    await click('#prompt-bar [data-action=generate]');
    await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')", 'after reload');
    await click('#popover [data-action=ud-submit]');
  }
  const result = "[...document.querySelectorAll('.node')].find((item) => /UPdream 图片/.test(item.querySelector('.node-title')?.textContent))";
  await cdp.until(`!!${result}?.querySelector('.node-media.has-image')`, 'svg result', 15_000);
  assert.match(await cdp.eval(`${result}.textContent`), /1024 ?[×x] ?512 · SVG/);
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'saved', 8000);
  await cdp.reload();
  assert.match(await cdp.eval(`${result}.textContent`), /· SVG/, '刷新后仍保留矢量源');
  const styled = await cdp.eval(`(async () => { const real = window.fetch; window.fetch = async () => new Response('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><style>path{fill:red}</style><path d="M0 0h40v20H0z"/></svg>', { headers: { 'Content-Type': 'image/svg+xml' } });
    try { const out = await window.CanvasRuntime.updream.result({ taskId: 'task-1', projectId: '123' }); return [out.svgSource, out.svgPreviewOnly, out.width, out.height, out.dataUrl.slice(0, 21)]; } finally { window.fetch = real; } })()`);
  assert.deepEqual(styled, ['', true, 1024, 512, 'data:image/png;base64']);
  assert.deepEqual(cdp.errors, []);
});

// 精细透明：FINE_PAIR 指向放有 white.png、black.png 的文件夹时，用真实的一对图代替合成图。
function finePair() {
  if (process.env.FINE_PAIR) return ['white', 'black'].map((name) => readFileSync(resolve(process.env.FINE_PAIR, name + '.png')));
  const scene = (x, y) => {
    const grain = ((x * 7 + y * 13) % 29) * 4 + ((x >> 3) + (y >> 3)) % 2 * 60;
    if ((x - 90) ** 2 + (y - 128) ** 2 < 60 ** 2) return [[60 + grain, 90, 40 + grain / 2], 1];
    if (x > 160 && x < 230 && y > 60 && y < 200) return [[200 - grain / 2, 60 + grain / 2, 180], 0.5];
    return [[0, 0, 0], 0];
  };
  return [253, 6].map((ground) => paint(256, 256, (x, y) => { const [color, a] = scene(x, y); return [...color.map((v) => Math.round(v * a + ground * (1 - a))), 255]; }));
}
const fineResult = "[...document.querySelectorAll('.node')].find((item) => /UPdream 图片/.test(item.querySelector('.node-title')?.textContent))";
async function fineStart(name, config) {
  [files.white, files.black] = finePair();
  files.shifted = paint(256, 256, (x) => [x * 91 % 256, x * 37 % 200, 80, 255]);
  await cdp.open(`${origin}/${name}/${seedFor('精细透明')}`);
  await resetMock({ formats: true, imageEstimate: 45, results: { 'task-1': '/files/white', 'task-2': '/files/black' }, ...config });
  await cdp.eval("localStorage.removeItem('canvas-updream-fine')");
  await cdp.reload();
  await setField('#prompt-bar textarea[data-field=subject]', '撑透明伞的人');
  await click('#prompt-bar .provider-pill');
  await cdp.until("!!document.querySelector('.provider-model[data-value=image-alpha]')");
  await click('#popover .provider-model[data-value=image-alpha]');
  await click('#popover .pv-card[data-key=outputFormat][data-value=fine]');
  assert.match(await text('#prompt-bar .pill-specs'), /精细透明 · 1:1/);
  await click('#popover [data-action=ud-prepare]');
  await cdp.until("!!document.querySelector('#popover [data-action=ud-submit]:enabled')", 'fine quote');
}
const fineText = () => cdp.eval(`${fineResult}?.textContent || ''`);
const fineWait = (pattern, label) => cdp.until(`${pattern}.test(${fineResult}?.textContent || '')`, label, 20_000);

test('精细透明：一次确认总价，依次出白底和黑底图，在本机合成半透明 PNG；刷新后仍在', { skip, timeout: 60_000 }, async () => {
  await fineStart('fine', {});
  assert.match(await text('#popover .ud-preview'), /预估 90 积分.*白底图（45）和黑底图（45）/);
  const [first, second] = (await calls('updream:prepare')).map((call) => call.body);
  assert.equal('outputFormat' in first, false);
  assert.match(first.prompt, /撑透明伞的人[\s\S]*纯白色 #FFFFFF/);
  assert.equal(second.referenceUrls.length, 1);
  assert.equal((await calls('updream:submit')).length, 0, '确认前不提交');
  await click('#popover [data-action=ud-submit]');
  await fineWait('/精细透明/', 'composited');
  const submits = await calls('updream:submit');
  assert.equal(submits.length, 2);
  const black = (await calls('updream:prepare'))[2].body;
  assert.deepEqual([black.referenceUrls, black.model, black.ratio, black.projectId], [['https://cdn.example.com/out.png'], 'image-alpha', '1:1', first.projectId]);
  assert.match(black.prompt, /纯黑色 #000000/);
  await cdp.until(`${fineResult}.querySelector('.node-media img')?.naturalWidth > 0`, 'picture shown', 10_000);
  const pixels = await cdp.eval(`(async () => { const image = new Image(); image.src = ${fineResult}.querySelector('.node-media img').src; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; const g = canvas.getContext('2d'); g.drawImage(image, 0, 0);
    const data = g.getImageData(0, 0, canvas.width, canvas.height).data; let clear = 0, half = 0, solid = 0; for (let i = 3; i < data.length; i += 4) data[i] < 3 ? clear++ : data[i] > 252 ? solid++ : half++;
    const total = data.length / 4; return [clear / total, half / total, solid / total]; })()`);
  assert.ok(pixels.every((share) => share > 0.05), JSON.stringify(pixels));
  if (process.env.FINE_SHOT) writeFileSync(process.env.FINE_SHOT, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'saved', 15_000);
  await cdp.reload();
  assert.match(await fineText(), /精细透明/);
  await sleep(300);
  assert.equal((await calls('updream:submit')).length, 2, '刷新后不再提交');
  assert.deepEqual(cdp.errors, []);
});

test('精细透明：两张对不上时说明原因并保留白底图，不交出坏图', { skip, timeout: 60_000 }, async () => {
  await fineStart('fine-off', { results: { 'task-1': '/files/white', 'task-2': '/files/shifted' } });
  await click('#popover [data-action=ud-submit]');
  await fineWait('/白底图（未合成透明）/', 'white kept');
  assert.match(await toast(), /没有合成透明图，已保留白底图/);
  assert.equal(await cdp.eval(`!!${fineResult}.querySelector('.node-media.has-image')`), true);
  assert.deepEqual(cdp.errors, []);
});

test('精细透明：黑底图涨价时停下，按钮写明新积分，点了才提交', { skip, timeout: 60_000 }, async () => {
  await fineStart('fine-price', { estimates: [45, 45, 60, 60] });
  await click('#popover [data-action=ud-submit]');
  await fineWait('/继续出黑底图 · 60 积分/', 'held');
  assert.equal((await calls('updream:submit')).length, 1);
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'saved', 8000);
  await cdp.reload();
  await sleep(500);
  assert.match(await fineText(), /继续出黑底图 · 60 积分/);
  assert.equal((await calls('updream:submit')).length, 1, '刷新不会自己提交');
  await cdp.eval(`${fineResult}.querySelector('[data-action=retry]').click()`);
  await fineWait('/精细透明/', 'composited');
  assert.equal((await calls('updream:submit')).length, 2);
  assert.deepEqual(cdp.errors, []);
});

test('精细透明：黑底图提交未确认时，重新查询和刷新都不会再提交；明确被拒则可由用户继续', { skip, timeout: 60_000 }, async () => {
  await fineStart('fine-lost', { secondSubmit: 504 });
  await click('#popover [data-action=ud-submit]');
  await fineWait('/提交状态未确认/', 'unconfirmed');
  assert.equal((await calls('updream:submit')).length, 2);
  await cdp.eval(`${fineResult}.querySelector('[data-action=retry]').click()`);
  await sleep(400);
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'saved', 8000);
  await cdp.reload();
  await fineWait('/提交状态未确认/', 'still unconfirmed');
  assert.equal((await calls('updream:submit')).length, 2);
  await fineStart('fine-refused', { secondSubmit: 400 });
  await click('#popover [data-action=ud-submit]');
  await fineWait('/继续出黑底图 · 45 积分/', 'refused');
  assert.equal((await calls('updream:submit')).length, 2);
  assert.deepEqual(cdp.errors, []);
});

test('精细透明：黑底图任务失败退回白底图；同一张白底图已提交过黑底图时不重复提交；没有报价不给确认', { skip, timeout: 60_000 }, async () => {
  await fineStart('fine-failed', { statuses: { 'task-2': 'failed' } });
  await click('#popover [data-action=ud-submit]');
  await fineWait('/继续出黑底图 · 45 积分/', 'black failed');
  assert.match(await fineText(), /黑底图生成失败/);
  await cdp.eval("localStorage.setItem('canvas-updream-fine', '[\"task-1\"]')");
  await cdp.eval(`${fineResult}.querySelector('[data-action=retry]').click()`);
  await fineWait('/已经提交过黑底图/', 'ledger');
  assert.equal((await calls('updream:submit')).length, 2);
  await fineStart('fine-unpriced', {});
  await setMock({ formats: true, imageEstimate: null });
  await click('#popover [data-action=ud-prepare]');
  await cdp.until("/没有查到两张图的报价/.test(document.querySelector('#popover')?.textContent || '')", 'no quote');
  assert.deepEqual(cdp.errors, []);
});
