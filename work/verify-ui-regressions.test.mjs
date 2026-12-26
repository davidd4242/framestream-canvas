// Browser regressions for the 2026-12-05 P0 list (K1–K8) and the P1/P2 front-end list (F1–F11, U1–U6) in work/optimization-plan.md,
// plus the TapNow-style canvas (ports, prompt bar, reference picking, batches, Agent panel). Selectors follow work/tapnow-ui-migration.md.
// Runs the freshly built single-file canvas in headless Chrome against a local mock
// /generate endpoint. Nothing here talks to a real image model.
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
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=', 'base64');
const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
const skip = existsSync(browser) ? false : 'Google Chrome is not installed';
const restyleFixtures = JSON.parse(readFileSync(new URL('./fixtures/restyle-keypoints-phase2.json', import.meta.url), 'utf8'));
const restyleImageRoot = process.env.RESTYLE_PHASE2_IMAGES;

// ---- 测试用合成人物图（256×384）：后发 / 身体 / 脸三块纯色，叠放顺序后发 < 身体 < 脸 ----
const charW = 256, charH = 384;
const partColors = { 后发: [122, 74, 43], 身体: [59, 111, 181], 脸: [242, 199, 165] };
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
// 每个像素属于哪个部位（0 = 背景）：1 后发、2 身体、3 脸
function owner(x, y) {
  if ((x - 128) ** 2 + (y - 160) ** 2 <= 56 ** 2) return 3;
  if (x >= 80 && x < 176 && y >= 210) return 2;
  if (((x - 128) / 78) ** 2 + ((y - 150) / 104) ** 2 <= 1) return 1;
  return 0;
}
function paintPng(colors) {
  const pixels = Buffer.alloc(charW * charH * 4);
  for (let y = 0; y < charH; y++) for (let x = 0; x < charW; x++) {
    const [r, g, b] = colors[owner(x, y)];
    pixels.set([r, g, b, 255], (y * charW + x) * 4);
  }
  return encodePng(charW, charH, pixels);
}
const characterPng = () => paintPng([[255, 255, 255], partColors.后发, partColors.身体, partColors.脸]);
const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const partitionPng = (legend) => paintPng([[0, 0, 0], hexToRgb(legend.后发), hexToRgb(legend.身体), hexToRgb(legend.脸)]);
const flatPng = ([r, g, b]) => encodePng(charW, charH, Buffer.from(Array.from({ length: charW * charH }, () => [r, g, b, 255]).flat()));

// 真实 1344×1776 恶魔女孩立绘用的按比例伪分区图（336×444，和原图同比例，decodePartMap 会按比例映射到原图）
function demonPartitionPng(legend) {
  const w = 336, h = 444;
  const pixels = Buffer.alloc(w * h * 4);
  const colorOf = (name) => (legend[name] ? hexToRgb(legend[name]) : null);
  const inEllipse = (nx, ny, cx, cy, rx, ry) => ((nx - cx) / rx) ** 2 + ((ny - cy) / ry) ** 2 <= 1;
  const inBox = (nx, ny, x0, y0, x1, y1) => nx >= x0 && nx <= x1 && ny >= y0 && ny <= y1;
  const pick = (nx, ny) => {
    // 五官与前发优先（小部件）
    if (inEllipse(nx, ny, 0.455, 0.178, 0.028, 0.017) || inEllipse(nx, ny, 0.545, 0.178, 0.023, 0.015)) return '眼睛';
    if (inEllipse(nx, ny, 0.506, 0.211, 0.017, 0.008)) return '嘴';
    if (inEllipse(nx, ny, 0.51, 0.118, 0.095, 0.048) && ny < 0.158) return '前发';
    // 脸
    if (inEllipse(nx, ny, 0.505, 0.184, 0.082, 0.046)) return '脸';
    // 角（左侧稍大，使锚点落在左列）
    if (inEllipse(nx, ny, 0.415, 0.075, 0.042, 0.055) || inEllipse(nx, ny, 0.578, 0.078, 0.032, 0.048)) return '角';
    // 后发（左双马尾略大，使锚点落在左列）
    if (inEllipse(nx, ny, 0.375, 0.225, 0.058, 0.064) || inEllipse(nx, ny, 0.618, 0.225, 0.046, 0.056)) return '后发';
    // 衣服（上衣 + 裙子 + 袜靴，右偏略大）
    if (inBox(nx, ny, 0.39, 0.255, 0.615, 0.365) || inBox(nx, ny, 0.34, 0.405, 0.66, 0.545) || inBox(nx, ny, 0.39, 0.72, 0.615, 0.965)) return '衣服';
    // 手臂（左臂略宽）
    if ((nx >= 0.20 && nx <= 0.40 && Math.abs((ny - 0.31) - (0.39 - nx) * 0.95) < 0.042)
      || (nx >= 0.60 && nx <= 0.79 && Math.abs((ny - 0.31) - (nx - 0.61) * 0.95) < 0.032)) return '手臂';
    // 身体（腰腹 + 腿，右偏）
    if (inBox(nx, ny, 0.43, 0.365, 0.58, 0.41) || inBox(nx, ny, 0.41, 0.545, 0.595, 0.725)) return '身体';
    // 翅膀（左翼略大）
    if (inEllipse(nx, ny, 0.20, 0.585, 0.145, 0.068) || inEllipse(nx, ny, 0.80, 0.585, 0.125, 0.058)) return '翅膀';
    return null;
  };
  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const part = pick(nx, ny);
      const rgb = (part && colorOf(part)) || [255, 255, 255];
      pixels.set([rgb[0], rgb[1], rgb[2], 255], (y * w + x) * 4);
    }
  }
  return encodePng(w, h, pixels);
}

function faceRefinePng(legend) {
  const size = 256;
  const pixels = Buffer.alloc(size * size * 4);
  const colorOf = (name) => (legend[name] ? hexToRgb(legend[name]) : null);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rgb = [255, 255, 255];
      const dx = x - 128, dy = y - 128;
      if (dx * dx + dy * dy <= 76 * 76) rgb = colorOf('脸') ?? rgb;
      if (((x - 98) ** 2 + (y - 118) ** 2 <= 18 ** 2) || ((x - 158) ** 2 + (y - 118) ** 2 <= 18 ** 2)) rgb = colorOf('眼睛') ?? colorOf('瞳孔') ?? colorOf('眼白') ?? rgb;
      if ((x - 128) ** 2 / 225 + (y - 158) ** 2 / 64 <= 1) rgb = colorOf('嘴') ?? rgb;
      pixels.set([rgb[0], rgb[1], rgb[2], 255], (y * size + x) * 4);
    }
  }
  return encodePng(size, size, pixels);
}

const characterSeed = seedHash({ title: '立绘', fields: { subject: '立绘' }, references: [{ name: '立绘', dataUrl: `data:image/png;base64,${characterPng().toString('base64')}` }] });

let sandbox, html, server, origin, chrome, cdp;
const mock = { mode: 'ok', partMaps: 0, facePartMaps: 0, lastPartPrompt: '', partMapMode: 'default', repaints: 0, repaintMode: 'ok', openRepaint: new Set(), requests: 0, describes: 0, describeMode: 'ok', describeText: '', describeRelease: null, agentRequests: 0, agentBody: null, open: new Set(), optimize: null,
  update: { mode: 'none', applyMode: 'ok', checks: [], applies: 0, notes: '修复若干问题\n<img src=x onerror="window.__pwned=1"> 第二行', url: 'https://github.com/owner/repo/releases/tag/v0.2.0' } };

function seedHash(seed) {
  return '#seed=' + Buffer.from(JSON.stringify(seed)).toString('base64url');
}

const boardSeed = seedHash({ title: '回归', fields: { subject: '雨夜站台' }, references: [{ name: '参考', dataUrl }] });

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

  async until(expression, label = expression, timeout = 5000) {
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
    await this.until(`location.href===${JSON.stringify(url)} && document.readyState==='complete' &&
      !!document.querySelector('#save-status:not(:empty)') && document.getElementById('save-status').textContent!=='正在打开'`, 'canvas start');
    // F11: the first local generation of a tab session asks for confirmation; most tests are not about that.
    await this.eval("sessionStorage.setItem('canvas-local-generation-confirmed','1')");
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
      // Grab the node by the left part of its header, away from the toolbar of a selected node.
      return {id:card.dataset.node,type:card.className.split(' ')[1],x:Math.round(header.left+24),y:Math.round(header.top+header.height/2),
        left:card.style.left,top:card.style.top,foot:card.querySelector('.node-foot span')?.textContent ?? ''};
    })`);
  }

  viewport(width, height) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  touch(type, ...points) {
    return this.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  }

  async drag(from, dx, dy) {
    await this.mouse('mousePressed', from.x, from.y);
    for (let step = 1; step <= 4; step++) {
      await this.mouse('mouseMoved', from.x + dx * step / 4, from.y + dy * step / 4);
      await sleep(30);
    }
    await this.mouse('mouseReleased', from.x + dx, from.y + dy);
    await sleep(60);
  }
}

before(async () => {
  if (skip) return;
  sandbox = mkdtempSync(resolve(work, 'ui-regressions-'));
  const output = resolve(sandbox, 'canvas.html');
  execFileSync('python3', [resolve(work, 'build.py'), '--ui-dir', resolve(work, 'final-ui'), '--output', output]);
  html = readFileSync(output);
  server = createServer(async (request, response) => {
    const restyleSample = restyleFixtures.find(({ name }) => request.url === '/restyle-phase2/' + name + '.png');
    if (request.method === 'GET' && restyleSample) {
      const bitmap = restyleImageRoot ? readFileSync(resolve(restyleImageRoot, restyleSample.image)) : characterPng();
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(bitmap);
      return;
    }
    if (request.method === 'POST' && request.url === '/keypoints' && (mock.flowMode?.keypoints || mock.keypoints)) {
      const mode=mock.flowMode;
      const points=mode?.keypoints || mock.keypoints;
      for await (const _chunk of request);
      if (mode?.keypoints) {
        mode.keypointRequests++;
        await mode.keypointGate?.promise;
      } else mock.keypointRequests++;
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(points));
      return;
    }
    if (request.method === 'GET' && request.url === '/demon-girl.png') {
      const file = resolve(work, 'real-split', 'demon-girl.png');
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(readFileSync(file));
      return;
    }
    if (request.url.startsWith('/api/')) {
      const json = (code, body) => response.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
      const update = mock.update;
      if (request.method === 'GET' && request.url.startsWith('/api/update/check')) {
        update.checks.push(request.url);
        if (update.mode === 'new') return json(200, { status: 'ok', current: '0.1.0', latest: '0.2.0', available: true, notes: update.notes, url: update.url, asset: { name: 'infinite-canvas.html', size: 1234 } });
        if (update.mode === 'latest') return json(200, { status: 'ok', current: '0.1.0', latest: '0.1.0', available: false });
        if (update.mode === 'unavailable') return json(200, { status: 'unavailable', reason: 'offline', current: '0.1.0' });
        if (update.mode === 'disabled') return json(200, { status: 'disabled' });
        return json(404, {});
      }
      if (request.method === 'GET' && request.url === '/api/version') return update.mode === 'none' ? json(404, {}) : json(200, { version: '0.1.0', repo: 'owner/repo' });
      if (request.method === 'POST' && request.url === '/api/update/apply') {
        update.applies++;
        for await (const _chunk of request);
        if (update.applyMode === 'hang') { await new Promise((done) => { update.release = done; }); }
        if (update.applyMode === 'fail') return json(500, { error: '下载更新失败：网络中断' });
        return json(200, { ok: true, version: '0.2.0', backup: 'infinite-canvas.html.bak' });
      }
      return json(404, {});
    }
    if (request.method === 'GET' && request.url === '/agent-models') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ defaultModel: 'gpt-test-a',
        models: [{ id: 'gpt-test-a', label: 'GPT-Test-A', efforts: ['low', 'medium', 'high'], defaultEffort: 'low' }, { id: 'gpt-test-b', label: 'GPT-Test-B', efforts: ['medium', 'high'], defaultEffort: 'medium' },
          ...(mock.claudeDown ? [] : [{ id: 'claude-test', label: 'Claude Test', provider: 'claude', efforts: ['low', 'high'], defaultEffort: 'high' }])],
        providers: { codex: { available: true, error: '' }, claude: mock.claudeDown ? { available: false, error: '请先登录 Claude <官方> 账号。' } : { available: true, error: '' } } }));
      return;
    }
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    if (request.method === 'POST' && mock.flowMode && ['/restyle/flat','/repaint/preview-mask'].includes(request.url)) {
      const mode=mock.flowMode;
      let body='';
      for await (const chunk of request) body+=chunk;
      const job=JSON.parse(body);
      if (request.url==='/repaint/preview-mask') {
        mode.previews++;
        response.writeHead(200,{'Content-Type':'image/png'}).end(Buffer.from(mode.mask.split(',')[1],'base64'));
      } else {
        const palette=job.parts.map(({id,index}) => ({id:'mat-'+index,partId:id,index,color:'#888888',locked:false}));
        response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({version:1,palette,warnings:[],
          image:{dataUrl:mode.image,width:job.source.width,height:job.source.height},materialLabels:mode.labels}));
      }
      return;
    }
    if (request.method === 'POST' && request.url === '/generate') {
      mock.requests++;
      let body = '';
      for await (const chunk of request) body += chunk;
      // 图层拆分第 1 步 / 脸部放大复识别：按图例上色的部位分区图。
      let promptText = '';
      try { promptText = JSON.parse(body).prompt || ''; } catch { promptText = body; }
      try { mock.lastJob = JSON.parse(body); } catch { mock.lastJob = null; }
      if (mock.flowMode) {
        const mode=mock.flowMode;
        const job=JSON.parse(body);
        if (job.nodeName==='部位分区图') {
          const legend=Object.fromEntries([...promptText.matchAll(/([^；=\s"：]+) = (#[0-9a-f]{6})/g)].map(([,name,color]) => [name,color]));
          const colors=['后发','躯干衣料','脸'].map((name) => hexToRgb(legend[name] || '#ffffff'));
          response.writeHead(200,{'Content-Type':'image/png'}).end(paintPng([[255,255,255],...colors]));
          return;
        }
        mode.jobs.push(job);
        if (mode.fail==='rate') {
          response.writeHead(429,{'Content-Type':'application/json','X-Canvas-Model-Dispatched':'0'})
            .end(JSON.stringify({error:'已有图片正在生成，请等待当前任务完成后重试。'}));
        } else {
          response.writeHead(200,{'Content-Type':'image/png', ...(mode.warning && {'X-Canvas-Generation-Warning':mode.warning})})
            .end(Buffer.from(mode.image.split(',')[1],'base64'));
        }
        return;
      }
      if (promptText.includes('部位分区图') && mock.mode !== 'fail') {
        mock.lastPartPrompt = promptText;
        const legend = Object.fromEntries([...promptText.matchAll(/([^；=\s"：]+) = (#[0-9a-f]{6})/g)].map(([, name, color]) => [name, color]));
        if (promptText.includes('放大裁片')) {
          mock.facePartMaps++;
          response.writeHead(200, { 'Content-Type': 'image/png' }).end(faceRefinePng(legend));
          return;
        }
        mock.partMaps++;
        const outPng = mock.partMapMode === 'demon' ? demonPartitionPng(legend) : partitionPng(legend);
        response.writeHead(200, { 'Content-Type': 'image/png' }).end(outPng);
        return;
      }
      if (mock.mode === 'fail') {
        response.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: '模型额度不足：请稍后再试\n第二行细节' }));
        return;
      }
      // 偶发失败：flaky 第一次 502、之后成功；broken 一直 502；reject 一直 422（参数问题，不该重试）。
      if (mock.mode === 'broken' || mock.mode === 'reject' || (mock.mode === 'flaky' && !mock.flakyDone)) {
        if (mock.mode === 'flaky') mock.flakyDone = true;
        const status = mock.mode === 'reject' ? 422 : 502;
        response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: status === 422 ? '图片模型未接受这次请求，请调整提示词或参考图后重试。' : '图片模型生成失败，请在 Magpie 检查图像模型状态后重试。' }));
        return;
      }
      if (mock.mode === 'hang') {
        mock.open.add(response);
        response.on('close', () => mock.open.delete(response));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
      return;
    }
    if (request.method === 'POST' && request.url === '/repaint') {
      mock.repaints++;
      let body = '';
      for await (const chunk of request) body += chunk;
      try { mock.lastRepaint = JSON.parse(body); } catch { mock.lastRepaint = null; }
      if (mock.flowMode) {
        mock.flowMode.repaints.push(JSON.parse(body));
        response.writeHead(200,{'Content-Type':'image/png'}).end(Buffer.from(mock.flowMode.image.split(',')[1],'base64'));
        return;
      }
      if (mock.repaintMode === 'hang') {
        mock.openRepaint.add(response);
        response.on('close', () => mock.openRepaint.delete(response));
        return;
      }
      // 补画结果：整张图铺成该部位的纯色（内核只取填补区像素）。
      const name = /「(.+?)」/.exec(JSON.parse(body).prompt)?.[1];
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(flatPng(partColors[name] ?? [200, 200, 200]));
      return;
    }
    if (request.method === 'POST' && request.url === '/optimize-prompt' && mock.optimize) {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      mock.optimizeBody = JSON.parse(raw);
      await mock.optimize;
      if (mock.optimizeError) { response.writeHead(503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: mock.optimizeError })); return; }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ prompt: '优化后的提示词' }));
      return;
    }
    if (request.method === 'POST' && request.url === '/agent-chat') {
      mock.agentRequests++;
      let raw = '';
      for await (const chunk of request) raw += chunk;
      try { mock.agentBody = JSON.parse(raw); } catch { mock.agentBody = null; }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        text: '可以先记一条笔记。',
        actions: mock.agentActions ? mock.agentActions(mock.agentBody) : [{ type: 'create-text', name: 'Agent 笔记', text: '来自 Agent 的固定文字' }],
      }));
      return;
    }
    if (request.method === 'POST' && request.url === '/run-agent') {
      mock.runAgentRequests = (mock.runAgentRequests || 0) + 1;
      let raw = '';
      for await (const chunk of request) raw += chunk;
      try { mock.runAgentBody = JSON.parse(raw); } catch { mock.runAgentBody = null; }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text: '画布上有一张参考图和一个生图节点。' }));
      return;
    }
    if (request.method === 'POST' && request.url === '/describe-image') {
      mock.describes++;
      for await (const _chunk of request);
      const json = (code, body) => response.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
      if (mock.describeMode === 'fail') return json(500, { error: '识别服务暂时不可用（测试）' });
      if (mock.describeMode === 'hang') { await new Promise((done) => { mock.describeRelease = done; }); }
      return json(200, { text: mock.describeText });
    }
    // Every other model endpoint is deliberately unavailable in tests.
    response.writeHead(404).end();
  });
  await new Promise((done,fail) => { server.once('error',fail); server.listen(0,'127.0.0.1',done); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const profile = resolve(sandbox, 'profile');
  chrome = spawn(browser, [
    '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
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
});

after(async () => {
  cdp?.socket.close();
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill();
    await once(chrome, 'exit');
  }
  for (const response of mock.open) response.destroy();
  for (const response of mock.openRepaint) response.destroy();
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done()));
  if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const generateClick = "document.querySelector('#prompt-bar [data-action=\"generate\"]').click()";
// Clicks the header of the first node of a type (the header is outside the card and never covered by the prompt bar).
async function selectNode(type) {
  const node = (await cdp.nodes()).find((item) => item.type === type);
  await cdp.mouse('mousePressed', node.x, node.y);
  await cdp.mouse('mouseReleased', node.x, node.y);
  await sleep(60);
  return node;
}
const toast = () => cdp.eval("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent");

test('画风迁移编辑器用七图的实测关键点计算头身比，保留手动点和草稿并兼容旧响应', { skip, timeout: 45_000 }, async () => {
  await cdp.open(`${origin}/restyle-keypoints/${boardSeed}`);
  const generations = mock.requests;
  mock.keypointRequests = 0;
  const open = (sample, params = 'CanvasGraph.normalizeRestyle({})') => cdp.eval(`(async () => {
    const name = ${JSON.stringify(sample.name)};
    const blob = await (await fetch('/restyle-phase2/' + name + '.png')).blob();
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    window.latestRestyle = null;
    RestyleEditor.open({
      name, params: ${params}, target: { name, dataUrl }, style: null,
      onKeypoints: CanvasRuntime.bodyKeypoints,
      onChange: (draft) => { window.latestRestyle = draft; },
      onClose: () => {},
    });
  })()`);
  const click = (selector) => cdp.eval(`document.querySelector(${JSON.stringify('.rs-editor ' + selector)}).click()`);
  const headsText = () => cdp.eval("document.querySelector('.rs-editor [data-metric=heads]').closest('.rs-metric').querySelector('small').textContent.split(' / ')[0]");
  try {
    for (const sample of restyleFixtures) {
      mock.keypoints = sample.enhanced;
      await open(sample);
      await cdp.until('window.latestRestyle?.points.target', sample.name + ' merged points');
      const measured = await cdp.eval(`RestyleWarp.measure(latestRestyle.points.target, ${sample.enhanced.width / sample.enhanced.height},
        { bodyUnmeasured: latestRestyle.bodyUnmeasured.target }).heads`);
      assert.ok(measured !== null && Math.abs(measured - sample.truthHeads) <= 0.15, `${sample.name}: ${measured}`);
      await click('[data-view=warp]');
      assert.equal(await headsText(), measured.toFixed(1), sample.name);
      await click('[data-close]');
    }
    assert.equal(mock.keypointRequests, restyleFixtures.length);

    const sample = restyleFixtures[0];
    mock.keypoints = sample.enhanced;
    await open(sample);
    await cdp.until('latestRestyle?.points.target', 'detected character');
    await click('[data-point=chin]');
    await cdp.eval("document.querySelector('.rs-editor').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true }))");
    const manual = await cdp.eval('latestRestyle.points.target.chin');
    assert.notDeepEqual(manual, sample.enhanced.bodies[0].points.chin.slice(0, 2));
    await cdp.eval('window.savedRestyle = JSON.parse(JSON.stringify(latestRestyle));');
    await click('[data-auto]');
    await cdp.until("!document.querySelector('.rs-editor [data-auto]').disabled", 'redetection completed');
    assert.deepEqual(await cdp.eval('latestRestyle.points.target.chin'), manual);
    await click('[data-close]');

    const beforeReopen = mock.keypointRequests;
    await open(sample, 'CanvasGraph.normalizeRestyle(window.savedRestyle)');
    await cdp.until("!document.querySelector('.rs-editor [data-output]').disabled", 'draft image loaded');
    assert.equal(mock.keypointRequests, beforeReopen);
    await click('[data-view=warp]');
    const savedHeads = await cdp.eval('RestyleWarp.measure(savedRestyle.points.target, 1).heads');
    assert.equal(await headsText(), savedHeads.toFixed(1));
    await click('[data-close]');

    mock.keypoints = sample.native;
    await open(sample);
    await cdp.until('latestRestyle?.points.target', 'legacy route response accepted');
    const legacy = await cdp.eval('latestRestyle.points.target');
    assert.equal(Object.keys(legacy).length, 22);
    assert.notDeepEqual(legacy.chin, sample.enhanced.bodies[0].points.chin.slice(0, 2));
    assert.equal(mock.requests, generations);
    assert.deepEqual(cdp.errors, []);
  } finally {
    await cdp.eval("document.querySelector('.rs-editor [data-close]')?.click()");
    delete mock.keypoints;
  }
});

test('K1/K2 a generated result survives an immediate reload, and plain clicks do not mark the draft dirty', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'ok';
  await cdp.open(`${origin}/k1/${boardSeed}`);
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'first save');
  const before = mock.requests;
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"generate\"]').click()");
  await cdp.until("[...document.querySelectorAll('.node.output .node-foot span')].some((item) => item.textContent==='1 × 1')", 'generated result');
  assert.equal(mock.requests, before + 1);
  await cdp.reload();
  const results = (await cdp.nodes()).filter((node) => node.type === 'output');
  assert.deepEqual(results.map((node) => node.foot), ['1 × 1']);
  assert.equal(await cdp.eval("document.getElementById('save-status').textContent"), '已载入本机草稿');

  // K2: selecting a node is not an edit. (The restored view is centred on the result, which can leave
  // the left-hand nodes under the tool rail, so the result node, which is on screen, is used.)
  const [, , generator] = await cdp.nodes();
  await cdp.mouse('mousePressed', generator.x, generator.y);
  await cdp.mouse('mouseReleased', generator.x, generator.y);
  await sleep(100);
  assert.equal(await cdp.eval("document.getElementById('save-status').textContent"), '已载入本机草稿');
  // K1: an edit is written after a short debounce instead of a minute later.
  await cdp.drag(generator, 40, 30);
  assert.equal(await cdp.eval("document.getElementById('save-status').textContent"), '待自动保存');
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'debounced save', 3500);
  assert.deepEqual(cdp.errors, []);
});

test('K3/K4 deleting a node mid-drag or under an open menu leaves the canvas usable', { skip, timeout: 30_000 }, async () => {
  await cdp.open(`${origin}/k3/${boardSeed}`);
  let [reference, generator] = await cdp.nodes();
  await cdp.mouse('mousePressed', reference.x, reference.y);
  await cdp.mouse('mouseMoved', reference.x + 20, reference.y + 10);
  await sleep(40);
  await cdp.key('Delete', 'Delete', 46);
  for (let step = 1; step <= 3; step++) {
    await cdp.mouse('mouseMoved', reference.x + 20 + step * 15, reference.y + 10);
    await sleep(30);
  }
  await cdp.mouse('mouseReleased', reference.x + 70, reference.y + 10);
  await sleep(60);
  assert.equal((await cdp.nodes()).length, 1);
  const startLeft = generator.left;
  [generator] = await cdp.nodes();
  await cdp.drag(generator, 60, 40);
  [generator] = await cdp.nodes();
  assert.notEqual(generator.left, startLeft, 'canvas still drags after the deleted drag target');

  // K4: open the node menu, delete the node, then use the stale menu.
  await cdp.eval("document.querySelector('.node.gen .node-card').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX:700, clientY:500}))");
  await cdp.until("!document.getElementById('popover').hidden", 'node menu');
  // U5: opening a menu moves focus into it, where Delete must not remove the node; return focus to the canvas first (F2).
  assert.equal(await cdp.eval("document.activeElement.closest('#popover')!==null"), true, 'focus moves into the menu');
  await cdp.eval("document.getElementById('canvas').focus()");
  await cdp.key('Delete', 'Delete', 46);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true, 'deleting closes the menu');
  await cdp.eval("document.querySelector('#popover [data-action=\"node-mark\"]').click()");
  await cdp.eval("document.getElementById('popover').insertAdjacentHTML('beforeend','<button data-action=\"duplicate\" data-id=\"gone\"></button><button data-action=\"rename\" data-id=\"gone\"></button>');" +
    "document.querySelectorAll('#popover [data-id=\"gone\"]').forEach((item) => item.click())");
  await sleep(80);
  assert.doesNotMatch(await toast(), /Cannot|undefined|null/);
  assert.deepEqual(cdp.errors, []);
});

test('K5 a running generation can be cancelled from its result node', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'hang';
  await cdp.open(`${origin}/k5/${boardSeed}`);
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"generate\"]').click()");
  await cdp.until("document.querySelector('.node.output [data-action=\"cancel-run\"]')", 'cancel button');
  assert.equal(mock.open.size, 1);
  await cdp.eval("document.querySelector('.node.output [data-action=\"cancel-run\"]').click()");
  await cdp.until("/^失败：已取消/.test(document.querySelector('.node.output .node-foot span')?.textContent)", 'cancelled result');
  assert.ok(await cdp.eval("Boolean(document.querySelector('.node.output [data-action=\"retry\"]'))"));
  await sleep(60);
  assert.equal(mock.open.size, 0, 'the request was aborted');

  await cdp.eval('CanvasRuntime.configure({generationTimeoutMs:300})');
  await cdp.eval("document.querySelector('.node.output [data-action=\"retry\"]').click()");
  await cdp.until("/生成超时/.test(document.getElementById('toast').textContent)", 'timeout message', 3000);
  mock.mode = 'ok';
  assert.deepEqual(cdp.errors, []);
});

test('K6 offline double click on 生成 creates a single result node', { skip, timeout: 30_000 }, async () => {
  // localhost is not the loopback IP the page treats as the local generator, so it runs offline.
  await cdp.open(`${origin.replace('127.0.0.1', 'localhost')}/k6/${boardSeed}`);
  assert.equal(await cdp.eval("document.getElementById('mode-label').textContent"), '离线编排');
  const before = mock.requests;
  await cdp.eval("{const button=document.querySelector('#prompt-bar [data-action=\"generate\"]'); button.click(); button.click();}");
  await sleep(100);
  assert.equal((await cdp.nodes()).filter((node) => node.type === 'output').length, 1);
  await cdp.eval("document.getElementById('dialog').close()");
  await sleep(60); // the dialog's close event (which frees the slot) is dispatched asynchronously
  await selectNode('gen');
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"generate\"]').click()");
  await sleep(60);
  assert.equal((await cdp.nodes()).filter((node) => node.type === 'output').length, 2, 'a later deliberate click still works');
  assert.equal(mock.requests, before);
  assert.deepEqual(cdp.errors, []);
});

test('K8 Cmd/Ctrl+Z undoes drag, delete and connection edits; text fields keep their own undo', { skip, timeout: 30_000 }, async () => {
  await cdp.open(`${origin}/k8/${boardSeed}`);
  await cdp.eval("document.getElementById('dialog').open && document.getElementById('dialog').close()");
  let [reference, generator] = await cdp.nodes();
  const original = reference.left;
  await cdp.drag(reference, 80, 0);
  [reference] = await cdp.nodes();
  assert.notEqual(reference.left, original);
  await cdp.key('z', 'KeyZ', 90, 4);
  [reference] = await cdp.nodes();
  assert.equal(reference.left, original, 'Cmd+Z');
  await cdp.key('Z', 'KeyZ', 90, 4 | 8);
  [reference] = await cdp.nodes();
  assert.notEqual(reference.left, original, 'Shift+Cmd+Z');
  await cdp.key('z', 'KeyZ', 90, 2);
  await cdp.key('y', 'KeyY', 89, 2);
  [reference] = await cdp.nodes();
  assert.notEqual(reference.left, original, 'Ctrl+Y');

  const edges = () => cdp.eval("document.getElementById('graph-count').textContent");
  assert.equal(await edges(), '2 节点 · 1 连线');
  await cdp.mouse('mousePressed', reference.x, reference.y);
  await cdp.mouse('mouseReleased', reference.x, reference.y);
  await cdp.key('Delete', 'Delete', 46);
  assert.equal(await edges(), '1 节点 · 0 连线');
  await cdp.key('z', 'KeyZ', 90, 2);
  assert.equal(await edges(), '2 节点 · 1 连线', 'delete undone with its connection');

  // Focused text field: the canvas must not take over the system undo.
  // Undo restores nodes in a different DOM order, so pick the generator by type.
  generator = (await cdp.nodes()).find((node) => node.type === 'gen');
  await cdp.mouse('mousePressed', generator.x, generator.y);
  await cdp.mouse('mouseReleased', generator.x, generator.y);
  await cdp.until("document.querySelector('#prompt-body textarea[data-field]')", 'prompt editor');
  const prevented = await cdp.eval(`(() => {
    const field = document.querySelector('#prompt-body textarea[data-field]');
    field.focus();
    const event = new KeyboardEvent('keydown', {key:'z', code:'KeyZ', metaKey:true, bubbles:true, cancelable:true});
    field.dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
  assert.equal(prevented, false);
  assert.equal(await edges(), '2 节点 · 1 连线');
  assert.deepEqual(cdp.errors, []);
});

const visible = (selector) => `(() => { const item = document.querySelector(${JSON.stringify(selector)}); return Boolean(item) && !item.hidden && item.getBoundingClientRect().width > 0; })()`;
const rectOf = (selector) => cdp.eval(`(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {left:box.left,top:box.top,right:box.right,bottom:box.bottom,width:box.width,height:box.height}; })()`);

test('U1/U2/U3 TapNow layout: top bar, dock, tool belt, 248 cards with outside titles, 680 prompt bar, no inspector; readable type sizes', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/u1/${boardSeed}`);
  await cdp.until("document.querySelector('#prompt-bar:not([hidden]) textarea')", 'prompt bar');
  // The old chrome is gone.
  for (const gone of ['#inspector', '.canvas-hint', '[data-action="select-tool"]', '[data-action="pan-tool"]', '[data-action="inspector"]', '[data-action="zoom-in"]', '[data-action="zoom-out"]']) {
    assert.equal(await cdp.eval(`document.querySelector(${JSON.stringify(gone)})`), null, gone);
  }
  assert.equal(await cdp.eval("document.getElementById('project-name').textContent"), '回归');
  for (const present of ['[data-action="canvas-menu"]', '[data-action="agent-toggle"]', '#mode-label', '[data-action="search-open"]', '[data-action="more-menu"]', '[data-action="share-menu"]', '#save-button',
    '[data-action="new-menu"]', '[data-action="panel-library"]', '[data-action="panel-templates"]', '[data-action="panel-history"]',
    '[data-action="minimap"]', '[data-action="hide-edges"]', '[data-action="snap-grid"]', '[data-action="fit"]', '#zoom-slider', '[data-action="help"]']) {
    assert.equal(await cdp.eval(visible(present)), true, present);
  }
  // Cards are 248 squares and the title sits above the card.
  assert.deepEqual(await cdp.eval("(() => { const card = document.querySelector('.node.gen'); return [card.offsetWidth, card.offsetHeight]; })()"), [248, 248]);
  assert.equal(await cdp.eval("(() => { const head = document.querySelector('.node.gen .node-header').getBoundingClientRect(); const card = document.querySelector('.node.gen .node-card').getBoundingClientRect(); return head.bottom <= card.top + 1; })()"), true, 'title outside the card');
  // The prompt bar hugs the selected node: 680 wide, #171717, radius 16, at least 200 high, below the card.
  const bar = await rectOf('#prompt-bar');
  const card = await rectOf('.node.gen .node-card');
  assert.equal(Math.round(bar.width), 680);
  assert.ok(bar.height >= 199, `bar height ${bar.height}`);
  assert.ok(bar.top >= card.bottom, 'bar below the node');
  assert.ok(Math.abs((bar.left + bar.width / 2) - (card.left + card.width / 2)) < 200, 'bar centred under the node');
  assert.deepEqual(await cdp.eval("(() => { const style = getComputedStyle(document.getElementById('prompt-bar')); return [style.backgroundColor, style.borderTopLeftRadius]; })()"), ['rgb(23, 23, 23)', '16px']);
  assert.equal(await cdp.eval("document.querySelectorAll('#prompt-bar .ref-thumb').length"), 1, 'the connected reference is a thumbnail');
  // Nothing selected: the bar goes away.
  await cdp.mouse('mousePressed', 300, 650);
  await cdp.mouse('mouseReleased', 300, 650);
  await sleep(80);
  assert.equal(await cdp.eval(visible('#prompt-bar')), false);
  // U2: type scale.
  await selectNode('gen');
  const small = await cdp.eval(`(() => { const sizes = new Set(); for (const item of document.querySelectorAll('body *')) {
    if (item.closest('.sr-only')) continue;
    if (item.childNodes.length && [...item.childNodes].some((node) => node.nodeType === 3 && node.data.trim())) sizes.add(parseFloat(getComputedStyle(item).fontSize)); }
    return [...sizes].filter((size) => size < 11); })()`);
  assert.deepEqual(small, [], 'no text below 11px');

  // The bar stays inside the canvas on narrower screens.
  for (const [width, height] of [[768, 1024], [375, 812]]) {
    await cdp.viewport(width, height);
    await sleep(300);
    await selectNode('gen');
    const narrow = await rectOf('#prompt-bar');
    assert.ok(narrow.left >= 0 && narrow.right <= width + 0.5 && narrow.bottom <= height, `bar fits ${width}px: ${JSON.stringify(narrow)}`);
  }
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('U4 the save indicator has three states and a failed save can be retried by clicking it', { skip, timeout: 30_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/u4/${boardSeed}`);
  const state = () => cdp.eval("document.getElementById('save-button').dataset.state");
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'saved', 8000);
  assert.equal(await state(), 'saved');
  // Make the storage layer reject, then edit.
  await cdp.eval("window.__stringify = JSON.stringify; JSON.stringify = (value, replacer, space) => { if (typeof replacer === 'function') throw new Error('disk full'); return window.__stringify(value, replacer, space); }");
  const [, generator] = await cdp.nodes();
  await cdp.drag(generator, 30, 20);
  assert.equal(await state(), 'pending');
  await cdp.until("document.getElementById('save-button').dataset.state==='failed'", 'failed state', 5000);
  assert.match(await cdp.eval("document.getElementById('save-status').textContent"), /保存失败/);
  await cdp.eval("JSON.stringify = window.__stringify");
  await cdp.eval("document.getElementById('save-button').click()");
  await cdp.until("document.getElementById('save-button').dataset.state==='saved'", 'retry saved');
  assert.deepEqual(cdp.errors, []);
});

test('F1 the view follows the viewport: reload on another screen and window resizes keep things in sight', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f1/${boardSeed}`);
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'saved', 8000);
  await sleep(400); // the first 250 ms refit on resize
  const offset = () => cdp.eval(`(() => { const canvas = document.getElementById('canvas').getBoundingClientRect(); const card = document.querySelector('.node.ref').getBoundingClientRect();
    return {x:Math.round(card.left + card.width/2 - (canvas.left + canvas.width/2)), y:Math.round(card.top + card.height/2 - (canvas.top + canvas.height/2))}; })()`);
  const before = await offset();
  await cdp.viewport(1000, 700);
  await sleep(150);
  assert.deepEqual(await offset(), before, 'the centre point stays put when the window changes size');

  await cdp.viewport(1440, 900);
  await sleep(100);
  await cdp.viewport(390, 800);
  await cdp.reload();
  const inView = await cdp.eval(`(() => { const canvas = document.getElementById('canvas').getBoundingClientRect();
    return [...document.querySelectorAll('.node')].some((card) => { const box = card.getBoundingClientRect();
      return box.right > canvas.left && box.left < canvas.right && box.bottom > canvas.top && box.top < canvas.bottom; }); })()`);
  assert.equal(inView, true, 'a draft saved on a large screen still shows nodes on a phone');
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('F2/F3/F4 delete, IME and Esc handling', { skip, timeout: 40_000 }, async () => {
  mock.mode = 'hang';
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f2/${boardSeed}`);
  let [reference, generator] = await cdp.nodes();
  await cdp.mouse('mousePressed', reference.x, reference.y);
  await cdp.mouse('mouseReleased', reference.x, reference.y);
  // F2: focus on a button does not delete the selected node.
  await cdp.eval("document.querySelector('[data-action=\"fit\"]').focus()");
  await cdp.key('Backspace', 'Backspace', 8);
  assert.equal((await cdp.nodes()).length, 2);
  // F3: IME composition keys are ignored.
  await cdp.eval("document.getElementById('canvas').focus(); document.getElementById('canvas').dispatchEvent(new KeyboardEvent('keydown', {key:'Delete', isComposing:true, bubbles:true}));" +
    "document.getElementById('canvas').dispatchEvent(new KeyboardEvent('keydown', {key:'Delete', keyCode:229, bubbles:true}))");
  assert.equal((await cdp.nodes()).length, 2);
  // F4: Esc during a drag restores the node.
  const original = reference.left;
  await cdp.mouse('mousePressed', reference.x, reference.y);
  await cdp.mouse('mouseMoved', reference.x + 40, reference.y + 20);
  await sleep(60);
  await cdp.mouse('mouseMoved', reference.x + 90, reference.y + 30);
  await sleep(60);
  await cdp.key('Escape', 'Escape', 27);
  await cdp.mouse('mouseReleased', reference.x + 90, reference.y + 30);
  await sleep(60);
  assert.equal((await cdp.nodes()).find((node) => node.type === 'ref').left, original);
  // F2: deleting a running node asks first.
  await selectNode('gen');
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"generate\"]').click()");
  await cdp.until("document.querySelector('.node.output [data-action=\"cancel-run\"]')", 'running result');
  // 应用内确认（不用 window.confirm：桌面应用的内置浏览器会屏蔽它并直接返回 false）。
  await cdp.eval("window.__asked = 0; window.confirm = () => { window.__asked++; return false; }; document.getElementById('canvas').focus()");
  await cdp.key('Delete', 'Delete', 46);
  await cdp.until("document.getElementById('dialog').open && document.querySelector('#dialog [data-action=\"confirm-ok\"]')", 'in-app delete confirm');
  assert.equal(await cdp.eval('window.__asked'), 0, 'window.confirm is not used');
  await cdp.eval("document.querySelector('#dialog [data-action=\"close-dialog\"]').click()");
  await sleep(60);
  assert.equal((await cdp.nodes()).length, 3, 'declined: the running result stays');
  await cdp.eval("document.getElementById('canvas').focus()");
  await cdp.key('Delete', 'Delete', 46);
  await cdp.until("document.getElementById('dialog').open && document.querySelector('#dialog [data-action=\"confirm-ok\"]')", 'in-app delete confirm again');
  await cdp.eval("document.querySelector('#dialog [data-action=\"confirm-ok\"]').click()");
  await sleep(60);
  assert.equal((await cdp.nodes()).length, 2);
  await sleep(60);
  assert.equal(mock.open.size, 0, 'deleting the running node aborted its request');
  mock.mode = 'ok';

  // F4: Esc inside a dialog closes only the dialog, not the Agent panel that overlays the canvas.
  await cdp.viewport(900, 800);
  await cdp.eval("document.querySelector('[data-action=\"agent-toggle\"]').click()");
  await cdp.until(visible('#agent-panel'), 'agent panel open');
  await cdp.eval("document.querySelector('[data-action=\"settings\"]').click()");
  await cdp.until("document.getElementById('dialog').open", 'dialog');
  await cdp.key('Escape', 'Escape', 27);
  await sleep(80);
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), false);
  assert.equal(await cdp.eval(visible('#agent-panel')), true, 'the panel is still open');
  await cdp.eval("document.querySelector('[data-action=\"agent-close\"]').click()");
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('F5 touch: tap on empty canvas deselects, buttons stay clickable, two fingers zoom', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f5/${boardSeed}`);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  try {
    assert.equal(await cdp.eval("Boolean(document.querySelector('.node.selected'))"), true);
    await cdp.touch('touchStart', [1250, 250]);
    await cdp.touch('touchMove', [1253, 252]);
    await cdp.touch('touchEnd');
    await sleep(80);
    assert.equal(await cdp.eval("Boolean(document.querySelector('.node.selected'))"), false, 'a short touch on empty canvas clears the selection');
    const zoom = () => cdp.eval("parseInt(document.getElementById('zoom-value').textContent)");
    const start = await zoom();
    await cdp.touch('touchStart', [600, 500], [700, 500]);
    for (let step = 1; step <= 5; step++) {
      await cdp.touch('touchMove', [600 - step * 20, 500], [700 + step * 20, 500]);
      await sleep(30);
    }
    await cdp.touch('touchEnd');
    await sleep(60);
    assert.ok(await zoom() > start + 20, `pinch zoomed in (${start} -> ${await zoom()})`);
    // The tool belt's buttons are not swallowed by canvas panning.
    const box = await rectOf('[data-action="hide-edges"]');
    await cdp.touch('touchStart', [box.left + box.width / 2, box.top + box.height / 2]);
    await cdp.touch('touchEnd');
    await sleep(80);
    assert.equal(await cdp.eval("document.querySelector('[data-action=\"hide-edges\"]').getAttribute('aria-pressed')"), 'true', 'hide-edges button reacts to touch');
  } finally {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
  assert.deepEqual(cdp.errors, []);
});

test('F6/F7/F8 the focused field survives refreshes, text paste is not an import, late prompt optimisation asks', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f6/${boardSeed}`);
  const [, generator] = await cdp.nodes();
  await cdp.mouse('mousePressed', generator.x, generator.y);
  await cdp.mouse('mouseReleased', generator.x, generator.y);
  await cdp.until("document.querySelector('#prompt-body textarea[data-field=\"subject\"]')", 'editor');
  // F6: another part of the panel changes while the field has focus.
  await cdp.eval(`(() => { const field = document.querySelector('#prompt-body textarea[data-field="subject"]'); field.focus(); field.setSelectionRange(1, 2); window.__field = field;
    const id = document.querySelector('.node.gen').dataset.node;
    document.getElementById('popover').innerHTML = '<button data-action="set-resolution" data-id="' + id + '" data-value="4K"></button>';
    document.querySelector('#popover button').click(); })()`);
  assert.equal(await cdp.eval("document.querySelector('#prompt-body textarea[data-field=\"subject\"]')===window.__field && document.activeElement===window.__field"), true, 'same focused textarea');
  assert.equal(await cdp.eval("[window.__field.selectionStart, window.__field.selectionEnd].join()"), '1,2');
  assert.match(await cdp.eval("document.querySelector('#prompt-body .provider-pill').textContent.trim()"), /4K/, 'the rest of the bar did update');
  // F7: pasting text into a field does not become an import.
  const prevented = await cdp.eval(`(() => { const data = new DataTransfer(); data.setData('text/plain', '粘贴的文字'); data.items.add(new File([new Uint8Array(4)], 'a.png', {type:'image/png'}));
    const event = new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true}); window.__field.dispatchEvent(event); return event.defaultPrevented; })()`);
  assert.equal(prevented, false);
  // F8: the subject is edited while an optimisation is in flight.
  let release;
  mock.optimize = new Promise((done) => { release = done; });
  await cdp.eval("document.querySelector('#prompt-body [data-action=\"optimize-prompt\"]').click()");
  await sleep(100);
  await cdp.eval("(() => { const field = document.querySelector('#prompt-body textarea[data-field=\"subject\"]'); field.value = '我又改了主体'; field.dispatchEvent(new Event('input', {bubbles:true})); })()");
  release();
  await cdp.until("document.querySelector('#toast .toast-action')", 'replace / discard toast');
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#toast .toast-action')].map((item) => item.textContent)"), ['替换', '放弃']);
  assert.equal(await cdp.eval("document.querySelector('#prompt-body textarea[data-field=\"subject\"]').value"), '我又改了主体', 'nothing replaced yet');
  await cdp.eval("document.querySelector('#toast .toast-action').click()");
  assert.equal(await cdp.eval("document.querySelector('#prompt-body textarea[data-field=\"subject\"]').value"), '优化后的提示词');
  mock.optimize = null;
  assert.deepEqual(cdp.errors, []);
});

test('Agent models are grouped by provider and the prompt optimizer follows the sidebar model', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  const menu = async () => {
    await cdp.eval("document.querySelector('#agent-tools [data-action=\"chat-model-menu\"]').click()");
    await cdp.until("document.querySelector('#popover [data-value=\"gpt-test-b\"]')", 'model menu');
    return cdp.eval("[...document.querySelectorAll('#popover .menu-title')].map((item) => item.textContent)");
  };
  const optimize = async () => {
    mock.optimizeBody = null;
    await selectNode('gen');
    await cdp.eval("(() => { const field = document.querySelector('#prompt-body textarea[data-field=\"subject\"]'); field.value = '站台'; field.dispatchEvent(new Event('input', {bubbles:true})); document.querySelector('#prompt-body [data-action=\"optimize-prompt\"]').click(); })()");
    for (let i = 0; i < 50 && !mock.optimizeBody; i++) await sleep(40);
    await sleep(120);
    return mock.optimizeBody;
  };
  try {
    mock.optimize = Promise.resolve();
    mock.claudeDown = true;
    await cdp.open(`${origin}/providers/${boardSeed}`);
    await cdp.eval("localStorage.removeItem('canvas-agent-chat'); document.getElementById('agent-toggle').click()");
    await cdp.until("document.querySelector('#agent-tools [data-action=\"chat-model-menu\"]')?.textContent.includes('GPT-Test-A')", 'catalog');
    assert.deepEqual(await menu(), ['Agent 模型', 'Codex', 'Claude']);
    assert.equal(await cdp.eval("document.querySelector('#popover .agent-provider-note').textContent"), '请先登录 Claude <官方> 账号。');
    mock.claudeDown = false;
    await cdp.eval("document.querySelector('#popover [data-action=\"reload-agent-models\"]').click()");
    await sleep(200);
    await cdp.eval("document.getElementById('popover').hidden || document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
    if (!await cdp.eval("Boolean(document.querySelector('#popover [data-value=\"claude-test\"]'))")) await menu();
    assert.equal(await cdp.eval("document.querySelectorAll('#popover .agent-provider-note').length"), 0);
    assert.deepEqual(await optimize(), { prompt: '站台' }, 'automatic leaves the choice to the server');
    await menu();
    await cdp.eval("document.querySelector('#popover [data-value=\"claude-test\"]').click()");
    assert.match(await cdp.eval("document.getElementById('agent-tools').textContent"), /Claude Test.*推理 高/s);
    assert.deepEqual(await optimize(), { prompt: '站台', model: 'claude-test' });
    mock.optimizeError = 'Claude 登录已失效。';
    await optimize();
    assert.match(await cdp.eval("document.getElementById('toast').textContent"), /Claude 登录已失效。 已改用本地文字润色/);
    assert.deepEqual(cdp.errors, []);
  } finally {
    mock.optimize = null; mock.optimizeError = ''; mock.claudeDown = false;
    await cdp.eval("localStorage.removeItem('canvas-agent-chat'); document.querySelector('#app.agent-open') && document.getElementById('agent-toggle').click()");
  }
});

test('⌘C on a node replaces the system clipboard, so ⌘V pastes that node and not an older copied image', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/clip/${boardSeed}`);
  await selectNode('gen');
  await cdp.eval(`(() => { window.__written = []; Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:(text) => { window.__written.push(text); return Promise.resolve(); }}});
    getSelection().selectAllChildren(document.body); getSelection().removeAllRanges(); })()`);
  const count = () => cdp.eval("document.querySelectorAll('.node.gen').length");
  const before = await count();
  await cdp.eval("document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'c', code:'KeyC', metaKey:true, bubbles:true, cancelable:true}))");
  const token = await cdp.eval('window.__written[0]');
  assert.match(token, /^frameflow-nodes:/, 'a marker went to the system clipboard');
  const paste = (text, file) => cdp.eval(`(() => { const data = new DataTransfer(); ${text ? `data.setData('text/plain', ${JSON.stringify(text)});` : ''}
    ${file ? "data.items.add(new File([new Uint8Array(4)], 'old.png', {type:'image/png'}));" : ''}
    document.body.dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true})); })()`);
  await paste(token);
  await cdp.until(`document.querySelectorAll('.node.gen').length === ${before + 1}`, 'the copied node pasted');
  // Something else was copied afterwards (text from another app): the old nodes are not pasted again.
  await paste('别处复制的文字');
  await sleep(200);
  assert.equal(await count(), before + 1);
  assert.deepEqual(cdp.errors, []);
});

test('marquee multi-select: drag on empty canvas, move / copy / delete / align the group, touch long-press, Esc clears', { skip, timeout: 60_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/marquee/${boardSeed}`);
  const box = await cdp.eval(`(() => { const cards = [...document.querySelectorAll('.node[data-node]')].map((card) => card.getBoundingClientRect());
    return {n:cards.length, left:Math.min(...cards.map((r) => r.left)), top:Math.min(...cards.map((r) => r.top)), right:Math.max(...cards.map((r) => r.right)), bottom:Math.max(...cards.map((r) => r.bottom))}; })()`);
  assert.ok(box.n >= 2, 'the board has several cards');
  const start = [Math.round(box.left - 20), Math.round(box.top - 20)], end = [Math.round(box.right + 20), Math.round(box.bottom + 20)];
  assert.equal(await cdp.eval(`!document.elementFromPoint(${start[0]}, ${start[1]}).closest('.node,[data-action],button')`), true, 'the marquee starts on empty canvas');
  const marquee = async (from, to, extra = {}) => {
    await cdp.mouse('mousePressed', ...from, extra);
    await cdp.mouse('mouseMoved', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, extra);
    await cdp.mouse('mouseMoved', ...to, extra);
    await cdp.mouse('mouseReleased', ...to, extra);
    await sleep(80);
  };
  const picked = () => cdp.eval("document.querySelectorAll('.node.group-selected').length");
  // ⇧-click builds a group card by card.
  const cards = await cdp.nodes();
  await cdp.mouse('mousePressed', cards[0].x, cards[0].y);
  await cdp.mouse('mouseReleased', cards[0].x, cards[0].y);
  await cdp.mouse('mousePressed', cards[1].x, cards[1].y, { modifiers: 8 });
  await cdp.mouse('mouseReleased', cards[1].x, cards[1].y, { modifiers: 8 });
  await sleep(60);
  assert.equal(await picked(), 2, '⇧-click adds the second card');
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await picked(), 0, 'Esc clears the group');
  // Touch: a plain drag still pans; holding still first turns it into a marquee.
  await cdp.touch('touchStart', start);
  await sleep(520);
  await cdp.touch('touchMove', [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2]);
  await cdp.touch('touchMove', end);
  await cdp.touch('touchEnd');
  await sleep(120);
  assert.equal(await picked(), box.n, 'long-press then drag selects by touch');
  await cdp.key('Escape', 'Escape', 27);
  await marquee(start, end);
  assert.equal(await picked(), box.n, 'every card inside the box is selected');
  assert.equal(await cdp.eval("!document.querySelector('.marquee')"), true, 'the box is gone after release');
  assert.match(await cdp.eval("document.querySelector('.group-bar:not([hidden])')?.textContent || ''"), new RegExp(`已选 ${box.n} 个`));
  // Dragging one selected card moves the whole group by the same amount.
  const before = await cdp.nodes();
  await cdp.mouse('mousePressed', before[0].x, before[0].y);
  await cdp.mouse('mouseMoved', before[0].x + 30, before[0].y + 20);
  await cdp.mouse('mouseMoved', before[0].x + 60, before[0].y + 40);
  await cdp.mouse('mouseReleased', before[0].x + 60, before[0].y + 40);
  await sleep(80);
  const after = await cdp.nodes();
  for (const node of before) {
    const moved = after.find((item) => item.id === node.id);
    assert.equal(parseFloat(moved.left) - parseFloat(node.left), parseFloat(after[0].left) - parseFloat(before[0].left), 'same shift for ' + node.id);
  }
  assert.notEqual(after[0].left, before[0].left, 'the group did move');
  assert.equal(await picked(), box.n, 'still a group after the move');
  // Align left: every selected card shares one left edge.
  await cdp.eval("document.querySelector('.group-bar [data-group=\"left\"]').click()");
  assert.equal(await cdp.eval("new Set([...document.querySelectorAll('.node.group-selected')].map((card) => card.style.left)).size"), 1);
  // ⌘C / ⌘V copies the whole group and selects the pasted copies.
  await cdp.eval(`(() => { window.__written = []; Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:(text) => { window.__written.push(text); return Promise.resolve(); }}}); })()`);
  await cdp.eval("document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'c', code:'KeyC', metaKey:true, bubbles:true, cancelable:true}))");
  const token = await cdp.eval('window.__written.at(-1)');
  await cdp.eval(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(token)}); document.body.dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true})); })()`);
  await cdp.until(`document.querySelectorAll('.node[data-node]').length === ${box.n * 2}`, 'the group pasted');
  assert.equal(await picked(), box.n, 'the pasted copies are the new group');
  // Delete removes the group after an in-app confirm.
  await cdp.eval("document.body.focus(); document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'Delete', code:'Delete', bubbles:true, cancelable:true}))");
  await cdp.until("document.getElementById('dialog').open && document.querySelector('#dialog [data-action=\"confirm-ok\"]')", 'group delete confirm');
  await cdp.eval("document.querySelector('#dialog [data-action=\"confirm-ok\"]').click()");
  await cdp.until(`document.querySelectorAll('.node[data-node]').length === ${box.n}`, 'the pasted group deleted');
  assert.deepEqual(cdp.errors, []);
});

test('F9/U5 menus: bounded height, role=menu, keyboard focus loop, Esc returns focus, ports open the menu, resize closes', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/u5/${boardSeed}`);
  await selectNode('gen');
  await cdp.until("document.querySelector('#prompt-body [data-action=\"count-menu\"]')", 'count pill');
  await cdp.eval("window.__anchor = document.querySelector('#prompt-body [data-action=\"count-menu\"]'); window.__anchor.click()");
  await cdp.until("!document.getElementById('popover').hidden", 'menu');
  assert.equal(await cdp.eval("document.getElementById('popover').getAttribute('role')"), 'menu');
  assert.equal(await cdp.eval("[...document.querySelectorAll('#popover button')].every((item) => item.getAttribute('role')==='menuitemradio')"), true);
  assert.equal(await cdp.eval("getComputedStyle(document.querySelector('#popover .ctx-list')).maxHeight"), '882px');
  const focusIndex = () => cdp.eval("[...document.querySelectorAll('#popover .ctx-row')].indexOf(document.activeElement)");
  assert.equal(await cdp.eval('document.activeElement.id'), 'popover', 'a click opens the menu without preselecting a row');
  await cdp.key('Escape', 'Escape', 27);
  await cdp.eval('window.__anchor.focus()');
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await cdp.until("!document.getElementById('popover').hidden", 'menu by keyboard');
  assert.equal(await focusIndex(), 0, 'opening by keyboard selects the first item');
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  assert.equal(await focusIndex(), 1);
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  const count = await cdp.eval("document.querySelectorAll('#popover .ctx-row').length");
  assert.equal(await focusIndex(), count - 1, 'arrow keys wrap around');
  await cdp.key('Tab', 'Tab', 9);
  assert.equal(await focusIndex(), 0, 'Tab wraps around too');
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true);
  assert.equal(await cdp.eval("document.activeElement===window.__anchor"), true, 'focus returns to the anchor');

  // A focused port opens its menu with Enter; the right ⊕ generates from the node.
  const before = await cdp.eval("document.querySelectorAll('.node').length");
  await cdp.eval("document.querySelector('.node.gen .port.out').focus()");
  await cdp.key('Enter', 'Enter', 13);
  await cdp.until("!document.getElementById('popover').hidden", 'port menu');
  assert.match(await cdp.eval("document.getElementById('popover').textContent"), /引用该节点生成/);
  await cdp.eval("document.querySelector('#popover [role=menuitem]').click()");
  await sleep(80);
  assert.equal(await cdp.eval("document.querySelectorAll('.node').length"), before + 1, 'a node was created and connected');
  assert.equal(await cdp.eval("document.getElementById('graph-count').textContent"), '3 节点 · 2 连线');

  // Resizing closes an open menu.
  await selectNode('gen');
  await cdp.until("document.querySelector('#prompt-body [data-action=\"count-menu\"]')", 'generator bar');
  await cdp.eval("document.querySelector('#prompt-body [data-action=\"count-menu\"]').click()");
  await cdp.until("!document.getElementById('popover').hidden", 'menu');
  await cdp.viewport(1300, 900);
  await sleep(100);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true);
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('U6 a failed result shows a one-line error summary with the full text, retry, and cancel while running', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'fail';
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/u6/${boardSeed}`);
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"generate\"]').click()");
  await cdp.until("document.querySelector('.node.output .node-error')", 'error summary');
  assert.equal(await cdp.eval("document.querySelector('.node.output .node-error').textContent"), '失败：模型额度不足：请稍后再试');
  assert.match(await cdp.eval("document.querySelector('.node.output .node-error').title"), /第二行细节/);
  assert.equal(await cdp.eval("getComputedStyle(document.querySelector('.node.output .node-error')).textOverflow"), 'ellipsis');
  assert.ok(await cdp.eval("Boolean(document.querySelector('.node.output [data-action=\"retry\"]'))"), 'retry button');
  mock.mode = 'hang';
  await cdp.eval("document.querySelector('.node.output [data-action=\"retry\"]').click()");
  await cdp.until("document.querySelector('.node.output [data-action=\"cancel-run\"]')", 'cancel while running');
  await cdp.eval("document.querySelector('.node.output [data-action=\"cancel-run\"]').click()");
  await sleep(100);
  mock.mode = 'ok';
  assert.deepEqual(cdp.errors, []);
});

test('R1 模型偶发失败（502）自动重试 1 次；额度（429）、参数（422）不重试；重试最多 1 次；关闭开关后不重试', { skip, timeout: 60_000 }, async () => {
  await cdp.viewport(1440, 900);
  const generate = "document.querySelector('#prompt-bar [data-action=\"generate\"]').click()";
  const lastOutput = "[...document.querySelectorAll('.node.output')].at(-1)";
  const run = async (mode, name) => {
    mock.mode = mode;
    mock.flakyDone = false;
    await cdp.open(`${origin}/r1-${name}/${boardSeed}`);
    await cdp.eval("sessionStorage.setItem('canvas-local-generation-confirmed','1')");
    const before = mock.requests;
    await cdp.eval(generate);
    return before;
  };
  // 502 一次后成功：卡片先显示自动重试，再成功并标记「已自动重试」，共 2 次请求。
  let before = await run('flaky', 'flaky');
  await cdp.until(`${lastOutput}?.textContent.includes('自动重试')`, 'retrying label');
  await cdp.until(`${lastOutput}?.querySelector('.node-foot span')?.textContent === '1 × 1 · 已自动重试'`, 'retried result');
  assert.equal(mock.requests - before, 2);
  // 一直 502：只重试 1 次，最后显示错误。
  before = await run('broken', 'broken');
  await cdp.until(`${lastOutput}?.querySelector('.node-error')`, 'error after retry');
  await sleep(300);
  assert.equal(mock.requests - before, 2);
  // 429、422：不重试。
  for (const mode of ['fail', 'reject']) {
    before = await run(mode, mode);
    await cdp.until(`${lastOutput}?.querySelector('.node-error')`, mode + ' error');
    await sleep(3500);
    assert.equal(mock.requests - before, 1, mode);
  }
  // 关闭开关：502 也不重试。
  await cdp.eval("localStorage.setItem('canvas-auto-retry','0')");
  before = await run('broken', 'off');
  await cdp.until(`${lastOutput}?.querySelector('.node-error')`, 'error without retry');
  await sleep(3500);
  assert.equal(mock.requests - before, 1);
  await cdp.eval("localStorage.removeItem('canvas-auto-retry')");
  mock.mode = 'ok';
  assert.deepEqual(cdp.errors, []);
});

test('R2 自动重试等待中可以取消，取消后不再请求；确认框写明最多调用次数', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  mock.mode = 'broken';
  await cdp.open(`${origin}/r2/${boardSeed}`);
  await cdp.eval("sessionStorage.removeItem('canvas-local-generation-confirmed')");
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"generate\"]').click()");
  await cdp.until("document.getElementById('dialog').open", 'confirmation');
  assert.match(await cdp.eval("document.getElementById('dialog-content').textContent"), /失败时自动重试 1 次（仅模型偶发失败），最多 2 次调用/);
  const before = mock.requests;
  await cdp.eval("document.querySelector('#dialog [data-action=\"confirm-generate\"]').click()");
  await cdp.until("[...document.querySelectorAll('.node.output')].at(-1)?.textContent.includes('自动重试')", 'retrying');
  await cdp.eval("[...document.querySelectorAll('.node.output')].at(-1).querySelector('[data-action=\"cancel-run\"]').click()");
  await sleep(3500);
  assert.equal(mock.requests - before, 1, 'cancel stops the retry');
  assert.match(await cdp.eval("[...document.querySelectorAll('.node.output')].at(-1).querySelector('.node-error')?.textContent || ''"), /已取消/);
  mock.mode = 'ok';
  assert.deepEqual(cdp.errors, []);
});

test('F11 the first local generation of a tab session asks for confirmation', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'ok';
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f11/${boardSeed}`);
  await cdp.eval("sessionStorage.removeItem('canvas-local-generation-confirmed')");
  const before = mock.requests;
  const generate = "document.querySelector('#prompt-bar [data-action=\"generate\"]').click()";
  await cdp.eval(generate);
  await cdp.until("document.getElementById('dialog').open", 'confirmation');
  assert.match(await cdp.eval("document.getElementById('dialog-content').textContent"), /将调用本机生图模型，可能消耗积分/);
  assert.equal(mock.requests, before);
  await cdp.eval("document.querySelector('#dialog [data-action=\"close-dialog\"]').click()");
  await sleep(100);
  assert.equal(mock.requests, before, 'cancel sends nothing');
  assert.equal((await cdp.nodes()).filter((node) => node.type === 'output').length, 0);
  await cdp.eval(generate);
  await cdp.until("document.getElementById('dialog').open", 'confirmation again');
  await cdp.eval("document.getElementById('confirm-remember').click(); document.querySelector('#dialog [data-action=\"confirm-generate\"]').click()");
  await cdp.until("[...document.querySelectorAll('.node.output .node-foot span')].some((item) => item.textContent==='1 × 1')", 'generated result');
  assert.equal(mock.requests, before + 1);
  assert.equal(await cdp.eval("sessionStorage.getItem('canvas-local-generation-confirmed')"), '1');
  await selectNode('gen');
  await cdp.eval(generate);
  await sleep(150);
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), false, 'no second prompt in this session');
  assert.deepEqual(cdp.errors, []);
});

test('F1 a draft saved at 768px refits at 375px, and crossing a layout tier refits while same-tier resizes keep the centre', { skip, timeout: 40_000 }, async () => {
  const allInView = () => cdp.eval(`(() => { const canvas = document.getElementById('canvas').getBoundingClientRect();
    const cards = [...document.querySelectorAll('.node')]; const box = (card) => card.getBoundingClientRect();
    return cards.length > 0 && cards.filter((card) => box(card).left >= canvas.left - 1 && box(card).right <= canvas.right + 1).length === cards.length; })()`);
  await cdp.viewport(768, 900);
  await cdp.open(`${origin}/f1b/${boardSeed}`);
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'saved', 8000);
  await cdp.viewport(375, 800);
  await cdp.reload();
  assert.equal(await allInView(), true, 'every node is on screen after restoring on a much narrower screen');

  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f1c/${boardSeed}`);
  await sleep(400);
  await cdp.viewport(1300, 900); // same tier: centre kept
  await sleep(150);
  const offset = () => cdp.eval(`(() => { const canvas = document.getElementById('canvas').getBoundingClientRect(); const card = document.querySelector('.node.ref').getBoundingClientRect();
    return {x:Math.round(card.left + card.width/2 - (canvas.left + canvas.width/2)), y:Math.round(card.top + card.height/2 - (canvas.top + canvas.height/2))}; })()`);
  const kept = await offset();
  await cdp.viewport(1200, 900);
  await sleep(150);
  assert.deepEqual(await offset(), kept, 'same tier keeps the centre');
  await cdp.viewport(375, 800); // side -> sheet
  await sleep(250);
  assert.equal(await allInView(), true, 'crossing to the phone tier refits');
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

// ---- TapNow style canvas ----
const nodeCount = () => cdp.eval("document.querySelectorAll('.node').length");
const graphCount = () => cdp.eval("document.getElementById('graph-count').textContent");
const clickCenter = async (selector) => {
  const box = await rectOf(selector);
  await cdp.mouse('mousePressed', box.left + box.width / 2, box.top + box.height / 2);
  await cdp.mouse('mouseReleased', box.left + box.width / 2, box.top + box.height / 2);
  await sleep(80);
};

test('E1 the right ⊕ menu "图片生成" creates a connected node and the prompt bar shows the reference thumbnail', { skip, timeout: 30_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/e1/${boardSeed}`);
  await selectNode('ref');
  assert.equal(await graphCount(), '2 节点 · 1 连线');
  await clickCenter('.node.ref .port.out');
  await cdp.until("!document.getElementById('popover').hidden", 'port menu');
  assert.match(await cdp.eval("document.getElementById('popover').textContent"), /引用该节点生成/);
  assert.match(await cdp.eval("document.getElementById('popover').textContent"), /图片生成/);
  await cdp.eval("document.querySelector('#popover [data-action=\"wire-create\"][data-value=\"generate\"]').click()");
  await sleep(100);
  assert.equal(await nodeCount(), 3);
  assert.equal(await graphCount(), '3 节点 · 2 连线', 'the new node is connected');
  assert.equal(await cdp.eval(visible('#prompt-bar')), true, 'the new generate node is selected, so its bar shows');
  assert.equal(await cdp.eval("document.querySelectorAll('#prompt-bar .ref-thumb').length"), 1, 'one reference thumbnail');
  assert.equal(await cdp.eval("document.querySelectorAll('#prompt-bar .ref-thumb img[data-image-node]').length >= 1"), true);
  // × disconnects the reference again.
  await cdp.eval("document.querySelector('#prompt-bar .thumb-x').click()");
  await sleep(80);
  assert.equal(await graphCount(), '3 节点 · 1 连线');
  assert.equal(await cdp.eval("document.querySelectorAll('#prompt-bar .ref-thumb').length"), 0);
  assert.deepEqual(cdp.errors, []);
});

test('E2 reference picking mode: a click on a node adds one connection, Esc leaves the mode', { skip, timeout: 30_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/e2/${boardSeed}`);
  // Create a text node from the ⊕ menu in the dock (it opens in edit mode; Esc ends that).
  await cdp.eval("document.querySelector('[data-action=\"new-menu\"]').click()");
  await cdp.until("!document.getElementById('popover').hidden", 'new menu');
  await cdp.eval("document.querySelector('#popover [data-action=\"new-text\"]').click()");
  await sleep(150);
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await nodeCount(), 3);
  assert.equal(await graphCount(), '3 节点 · 1 连线');
  await selectNode('gen');
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"pick-refs\"]').click()");
  await cdp.until("!document.getElementById('mode-banner').hidden", 'banner');
  assert.match(await cdp.eval("document.getElementById('mode-banner').textContent"), /从画布选择参考\s*1\/20\s*完成/);
  // Click the text node: pointerdown on its card (the bar may cover its title on small canvases).
  await cdp.eval(`(() => { const card = document.querySelector('.node.text .node-card'); const box = card.getBoundingClientRect();
    card.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, cancelable:true, button:0, pointerId:9, pointerType:'mouse', clientX:box.left + 40, clientY:box.top + 40})); })()`);
  await sleep(100);
  assert.equal(await graphCount(), '3 节点 · 2 连线', 'one more connection');
  // A text node feeds the prompt text, so the reference counter (images with a role) stays at 1.
  assert.match(await cdp.eval("document.getElementById('mode-banner').textContent"), /1\/20/);
  // The generator stays selected and the mode continues until Esc.
  assert.equal(await cdp.eval(visible('#prompt-bar')), true);
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval("document.getElementById('mode-banner').hidden"), true, 'Esc leaves the mode');
  assert.equal(await graphCount(), '3 节点 · 2 连线');
  assert.deepEqual(cdp.errors, []);
});

test('E3 2× generates two result nodes after one confirmation (mock endpoint)', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'ok';
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/e3/${boardSeed}`);
  const before = mock.requests;
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"count-menu\"]').click()");
  await cdp.until("!document.getElementById('popover').hidden", 'count menu');
  await cdp.eval("document.querySelector('#popover [data-action=\"set-variants\"][data-value=\"2\"]').click()");
  await sleep(80);
  assert.equal(await cdp.eval("document.querySelector('#prompt-bar .count-pill').textContent.trim()"), '2×');
  await cdp.eval(generateClick);
  await cdp.until("document.getElementById('dialog').open", 'batch confirmation');
  assert.match(await cdp.eval("document.getElementById('dialog-content').textContent"), /2 次/);
  assert.equal(mock.requests, before, 'nothing is sent before the confirmation');
  await cdp.eval("document.querySelector('#dialog [data-action=\"confirm-generate\"]').click()");
  await cdp.until("[...document.querySelectorAll('.node.output .node-foot span')].filter((item) => item.textContent==='1 × 1').length===2", 'two generated results', 8000);
  assert.equal((await cdp.nodes()).filter((node) => node.type === 'output').length, 2);
  assert.equal(mock.requests, before + 2, 'one request per picture');
  assert.deepEqual(cdp.errors, []);
});

test('E4 Agent panel: edits run at once (one undo), 应用 when auto is off, generation and delete wait for a confirm', { skip, timeout: 40_000 }, async () => {
  mock.mode = 'ok';
  mock.agentActions = null;
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/e4/${boardSeed}`);
  await cdp.eval("localStorage.removeItem('canvas-agent-chat')");
  await cdp.reload();
  const generations = mock.requests;
  const before = mock.agentRequests;
  assert.equal(await cdp.eval(visible('#agent-panel')), false, 'collapsed by default');
  await cdp.eval("document.querySelector('[data-action=\"agent-toggle\"]').click()");
  await cdp.until(visible('#agent-panel'), 'agent panel');
  assert.equal(await cdp.eval("document.querySelectorAll('#agent-panel .suggest-card').length"), 2, 'two suggestion cards');
  assert.equal(await cdp.eval("document.getElementById('canvas').clientWidth"), 1440 - 360, 'the canvas gives up the panel column');
  await cdp.until("document.querySelector('#agent-tools [data-action=\"chat-model-menu\"]')?.textContent.includes('GPT-Test-A')", 'model pill shows the resolved model');
  const send = async (text) => {
    const replies = await cdp.eval("document.querySelectorAll('#agent-panel .msg.bot:not(.pending)').length");
    await cdp.eval(`(() => { document.getElementById('agent-input').value = ${JSON.stringify(text)}; document.getElementById('agent-send').click(); })()`);
    await cdp.until(`document.querySelectorAll('#agent-panel .msg.bot:not(.pending)').length >= ${replies + 1}`, 'agent reply');
    await sleep(80);
  };
  // Auto (default): the edit runs straight away as one undo step.
  await send('帮我记一条笔记');
  assert.equal(mock.agentRequests, before + 1);
  assert.equal(mock.agentBody.messages.at(-1).text, '帮我记一条笔记');
  assert.ok(Array.isArray(mock.agentBody.canvas.nodes) && mock.agentBody.canvas.nodes.length === 2, 'canvas context is sent');
  assert.ok(Array.isArray(mock.agentBody.canvas.edges), 'edges are sent');
  assert.ok(Number.isFinite(mock.agentBody.canvas.nodes[0].x), 'node positions are sent');
  assert.equal(await nodeCount(), 3, 'auto-executed');
  assert.match(await cdp.eval("document.querySelector('.node.text .note-preview').textContent"), /来自 Agent 的固定文字/);
  assert.match(await cdp.eval("document.querySelector('#agent-panel .agent-summary').textContent"), /已执行 1 步/);
  await cdp.eval("document.querySelector('#agent-panel [data-action=\"agent-undo\"]').click()");
  await sleep(100);
  assert.equal(await nodeCount(), 2, '撤销 removes what the reply did');
  // Auto off: nothing happens until 应用; Cmd+Z undoes it.
  await cdp.eval("document.querySelector('#agent-tools [data-action=\"agent-auto\"]').click()");
  await send('再记一条');
  assert.equal(await nodeCount(), 2, 'nothing is created before 应用');
  await cdp.eval("[...document.querySelectorAll('#agent-panel [data-action=\"agent-apply\"]')].at(-1).click()");
  await sleep(120);
  assert.equal(await nodeCount(), 3);
  await cdp.key('z', 'KeyZ', 90, 4);
  await sleep(100);
  assert.equal(await nodeCount(), 2, 'Cmd+Z removed the node again');
  await cdp.eval("document.querySelector('#agent-tools [data-action=\"agent-auto\"]').click()");
  // A plan that creates and wires nodes by temporary ref, then asks to generate and delete.
  mock.agentActions = (body) => {
    const gen = body.canvas.nodes.find((node) => node.type === 'generate');
    const ref = body.canvas.nodes.find((node) => node.type === 'reference');
    return [
      { type: 'create-text', ref: '$1', name: '构图笔记', text: '仰拍' },
      { type: 'connect', sourceId: '$1', targetId: gen.id, role: null },
      { type: 'set-params', nodeId: gen.id, ratio: '16:9', resolution: null, count: 2 },
      { type: 'arrange', nodeIds: [ref.id, gen.id], mode: 'top' },
      { type: 'run-generate', nodeId: gen.id },
      { type: 'delete', nodeId: '$1' },
      { type: 'connect', sourceId: '$9', targetId: gen.id, role: null },
    ];
  };
  await send('建一条构图笔记，连到生图，16:9 两张，然后生成');
  assert.equal(await nodeCount(), 3, 'the note was created');
  assert.equal(await cdp.eval("[...document.querySelectorAll('#agent-panel .msg.bot')].at(-1).querySelectorAll('.aa-state').length"), 5, '4 edits done + 1 failed');
  assert.match(await cdp.eval("[...document.querySelectorAll('#agent-panel .agent-action')].at(-1).textContent"), /失败/, 'an unknown ref fails alone');
  assert.equal(mock.requests, generations, 'nothing generated before the confirm');
  const confirm = await cdp.eval("[...document.querySelectorAll('#agent-panel [data-action=\"agent-confirm\"]')].map((button) => button.textContent)");
  assert.deepEqual(confirm, ['调用 2 次', '确认删除'], 'costly steps wait, with the call count');
  assert.equal(await cdp.eval("document.querySelector('.node.gen') && [...document.querySelectorAll('.node[data-node]')].filter((card) => card.classList.contains('gen') || card.classList.contains('ref')).map((card) => card.style.top).reduce((a, b) => a === b ? a : 'x')") !== 'x', true, 'arrange top aligned them');
  await cdp.eval("[...document.querySelectorAll('#agent-panel [data-action=\"agent-confirm\"]')].at(-1).click()");
  await sleep(120);
  assert.equal(await nodeCount(), 2, 'confirmed delete removes the note');
  assert.equal(mock.requests, generations, 'delete never generates');
  mock.agentActions = null;
  assert.deepEqual(cdp.errors, []);
});

test('Agent panel: a multi-selection shows as context chips, @ mentions canvas nodes, both are sent with their images', { skip, timeout: 40_000 }, async () => {
  mock.agentActions = () => [];
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/agent-ctx/${boardSeed}`);
  if (!(await cdp.eval(visible('#agent-panel')))) await cdp.eval("document.querySelector('[data-action=\"agent-toggle\"]').click()");
  await cdp.until(visible('#agent-panel'), 'agent panel');
  const cards = await cdp.nodes();
  await cdp.mouse('mousePressed', cards[0].x, cards[0].y);
  await cdp.mouse('mouseReleased', cards[0].x, cards[0].y);
  await cdp.mouse('mousePressed', cards[1].x, cards[1].y, { modifiers: 8 });
  await cdp.mouse('mouseReleased', cards[1].x, cards[1].y, { modifiers: 8 });
  await cdp.until("document.querySelectorAll('#agent-context .ctx-chip').length === 2", 'two context chips');
  // Clicking a chip's name puts @name into the input.
  await cdp.eval("document.querySelector('#agent-context .ctx-main').click()");
  assert.match(await cdp.eval("document.getElementById('agent-input').value"), /^@参考 $/);
  // A bare @ lists every node; image nodes carry a thumbnail, as do the context chips.
  await cdp.eval(`(() => { const field = document.getElementById('agent-input'); field.focus(); field.value = '@'; field.setSelectionRange(1, 1); field.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await cdp.until("document.querySelector('#popover [data-action=\"choose-chat-mention\"] img.mention-thumb[src]')", 'image nodes show a thumbnail in the @ menu');
  assert.equal(await cdp.eval("Boolean(document.querySelector('#popover [data-action=\"choose-chat-mention\"] .icon'))"), true, 'nodes without an image keep their type icon');
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#popover [data-action=\"choose-chat-mention\"]')].map((item) => item.dataset.id).sort()"), cards.slice(0, 2).map((card) => card.id).sort(),
    'with a selection, @ lists only the selected nodes');
  assert.equal(await cdp.eval("Boolean(document.querySelector('#agent-context img.ctx-thumb[src]'))"), true, 'context chips show thumbnails');
  // Typing @ offers canvas nodes, selected first; Enter picks one.
  await cdp.eval(`(() => { const field = document.getElementById('agent-input'); field.focus(); field.value = '把 @参考 和 @图像'; field.setSelectionRange(field.value.length, field.value.length);
    field.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await cdp.until("document.querySelector('#popover [data-action=\"choose-chat-mention\"]')", 'mention menu');
  await cdp.eval("document.getElementById('agent-input').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}))");
  assert.equal(await cdp.eval("document.getElementById('agent-input').value"), '把 @参考 和 @图像生成 ');
  // × keeps the generate node out of the context; the @ mention still brings it in.
  await cdp.eval("document.querySelectorAll('#agent-context .ctx-x')[1].click()");
  assert.equal(await cdp.eval("document.querySelectorAll('#agent-context .ctx-chip.off').length"), 1);
  const before = mock.agentRequests;
  await cdp.eval("document.getElementById('agent-send').click()");
  await cdp.until(`${before} < 0 || document.querySelectorAll('#agent-panel .msg.bot:not(.pending)').length >= 1`, 'reply');
  assert.equal(mock.agentRequests, before + 1);
  const ids = cards.slice(0, 2).map((card) => card.id);
  assert.deepEqual([...mock.agentBody.canvas.selected].sort(), [...ids].sort(), 'selected + mentioned nodes are the focus');
  assert.ok(mock.agentBody.references.some((item) => item.name === '参考'), 'the selected image is attached');
  mock.agentActions = null;
  assert.deepEqual(cdp.errors, []);
});

test('Agent node: no dialog, a bar under the card with model / effort menus, canvas context and output to a text node', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/agent-node/${boardSeed}`);
  await cdp.eval("document.getElementById('canvas').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX:900, clientY:650}))");
  await cdp.until("document.querySelector('#popover [data-action=\"new-agent\"]')", 'canvas menu');
  await cdp.eval("document.querySelector('#popover [data-action=\"new-agent\"]').click()");
  await cdp.until("document.querySelector('#prompt-bar[data-kind=\"agent\"]:not([hidden]) textarea[data-agent-id]')", 'agent bar');
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), false, 'no full-screen dialog');
  await cdp.until("document.activeElement.matches('textarea[data-agent-id]')", 'the instruction field has focus');
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"agent-model-menu\"]').click()");
  await cdp.until("[...document.querySelectorAll('#popover [data-action=\"set-agent-model\"]')].some((item) => item.textContent.includes('GPT-Test-B'))", 'model menu');
  await cdp.eval("[...document.querySelectorAll('#popover [data-action=\"set-agent-model\"]')].find((item) => item.textContent.includes('GPT-Test-B')).click()");
  await cdp.until("document.querySelector('#prompt-bar [data-action=\"agent-effort-menu\"]')", 'bar after model change');
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"agent-effort-menu\"]').click()");
  await cdp.until("document.querySelector('#popover [data-action=\"set-agent-effort\"]')", 'effort menu');
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#popover [data-action=\"set-agent-effort\"]')].map((item) => item.dataset.value)"), ['', 'medium', 'high'], 'only the efforts of the chosen model');
  await cdp.eval("document.querySelector('#popover [data-action=\"set-agent-effort\"][data-value=\"high\"]').click()");
  await sleep(80);
  assert.match(await cdp.eval("document.querySelector('.node.agent .vision-status').textContent"), /GPT-Test-B · 推理 高/);
  await cdp.eval(`(() => { const field = document.querySelector('#prompt-bar textarea[data-agent-id]'); field.value = '画布上有什么？'; field.dispatchEvent(new Event('input', {bubbles:true})); field.focus();
    field.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', metaKey:true, bubbles:true, cancelable:true})); })()`);
  await cdp.until("document.querySelector('.node.text') && document.querySelector('.node.text .note-preview')?.textContent.includes('参考图和一个生图节点')", 'output text node');
  const body = mock.runAgentBody;
  assert.equal(body.model, 'gpt-test-b');
  assert.equal(body.effort, 'high');
  assert.ok(body.canvas && body.canvas.nodes.length >= 3 && body.canvas.self, 'the whole canvas is described');
  assert.ok(body.references.some((item) => item.name.startsWith('画布：')), 'unlinked images go along as thumbnails');
  assert.match(await cdp.eval("document.querySelector('.node.agent .agent-output').textContent"), /参考图和一个生图节点/);
  // Turning 读整张画布 off sends only the wired inputs.
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"agent-flag\"][data-value=\"agentCanvas\"]').click()");
  const runs = mock.runAgentRequests;
  await cdp.eval("document.querySelector('#prompt-bar [data-action=\"run-agent\"]').click()");
  await cdp.until(`(${runs} < 0) || document.querySelector('.node.agent [data-action="run-agent"]:not([disabled])')`, 'second run');
  await sleep(150);
  assert.equal(mock.runAgentRequests, runs + 1);
  assert.equal(mock.runAgentBody.canvas, undefined);
  assert.equal(await cdp.eval("document.querySelectorAll('.node.text').length"), 1, 'the same output node is reused');
  assert.deepEqual(cdp.errors, []);
});

test('E5 node menu marks OK/NG, canvas menu creates a node, panels open and degrade without the kernel interfaces', { skip, timeout: 30_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/e5/${boardSeed}`);
  await cdp.eval("document.querySelector('.node.ref .node-card').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX:500, clientY:400}))");
  await cdp.until("!document.getElementById('popover').hidden", 'node menu');
  assert.match(await cdp.eval("document.getElementById('popover').textContent"), /复制[\s\S]*副本[\s\S]*标记[\s\S]*删除[\s\S]*OK[\s\S]*NG/);
  await cdp.eval("document.querySelector('#popover [data-action=\"node-mark\"][data-value=\"ok\"]').click()");
  await sleep(80);
  assert.equal(await cdp.eval("Boolean(document.querySelector('.node.ref .mark-badge.ok'))"), true);
  await cdp.key('z', 'KeyZ', 90, 4);
  await sleep(80);
  assert.equal(await cdp.eval("Boolean(document.querySelector('.mark-badge'))"), false, 'the mark is undoable');

  // Right-clicking empty canvas offers upload, new nodes, undo / redo and paste.
  await cdp.eval("document.getElementById('canvas').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX:300, clientY:700}))");
  await cdp.until("!document.getElementById('popover').hidden", 'canvas menu');
  assert.match(await cdp.eval("document.getElementById('popover').textContent"), /新建节点[\s\S]*上传[\s\S]*粘贴[\s\S]*撤销[\s\S]*重做[\s\S]*图片生成[\s\S]*文字/);
  await cdp.eval("document.querySelector('#popover [data-action=\"new-text\"]').click()");
  await sleep(100);
  assert.equal(await nodeCount(), 3);
  await cdp.key('Escape', 'Escape', 27);

  // Dock panels.
  await cdp.eval("document.querySelector('[data-action=\"panel-templates\"]').click()");
  assert.equal(await cdp.eval(visible('#side-panel')), true);
  assert.match(await cdp.eval("document.getElementById('side-panel').textContent"), /雨夜信使/);
  await cdp.eval("document.querySelector('[data-action=\"panel-library\"]').click()");
  assert.match(await cdp.eval("document.getElementById('side-panel').textContent"), /素材库/);
  await cdp.until("document.querySelector('#side-panel .panel-note')", 'library state');
  await cdp.eval("document.querySelector('[data-action=\"panel-close\"]').click()");
  assert.equal(await cdp.eval(visible('#side-panel')), false);
  assert.deepEqual(cdp.errors, []);
});


test('RM1 右键菜单：移到带箭头的行在旁边弹出二级菜单，斜着移入不会跳走，点选生效', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/m1/${boardSeed}`);
  const box = (expression) => cdp.eval(`(() => { const b = (${expression})?.getBoundingClientRect(); return b && { x: b.left, y: b.top, r: b.right, b: b.bottom, cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2 }; })()`);
  const row = (label) => `[...document.querySelectorAll('#popover .ctx-row')].find((item) => item.querySelector('span').textContent === ${JSON.stringify(label)})`;
  const move = (x, y) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  const press = async (x, y, button = 'left') => { for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 }); };
  const openSub = () => cdp.eval("[...document.querySelectorAll('#popover .ctx-sub:not([hidden])')].map((item) => item.getAttribute('aria-label')).join()");
  const card = await box("document.querySelector('.node.ref .node-card')");
  await press(card.cx, card.cy, 'right');
  await cdp.until("document.querySelector('#popover.ctx:not([hidden])')", 'menu');
  await sleep(150);
  assert.equal(await openSub(), '', '打开时没有二级菜单');
  const edit = await box(row('编辑图片')), rename = await box(row('重命名'));
  await move(edit.cx, edit.cy);
  await cdp.until("document.querySelector('#popover .ctx-sub:not([hidden])')", 'submenu');
  assert.equal(await openSub(), '编辑图片');
  const sub = await box("document.querySelector('#popover .ctx-sub:not([hidden])')"), list = await box("document.querySelector('#popover .ctx-list')");
  assert.ok(sub.x > list.r - 12 && sub.r <= 1440, '在一级菜单右边');
  // 斜着移向二级菜单最后一行，途中经过「重命名」等行。
  const target = await box(row('图层拆分')) || await box(row('调色板'));
  assert.ok(target.cy > rename.y, '路线会经过别的行');
  for (let step = 1; step <= 12; step++) { await move(edit.cx + (sub.x + 20 - edit.cx) * step / 12, edit.cy + (target.cy - edit.cy) * step / 12); await sleep(25); }
  await sleep(400);
  assert.equal(await openSub(), '编辑图片', '斜着移入时不切换');
  await move(rename.cx, rename.cy);
  await cdp.until("!document.querySelector('#popover .ctx-sub:not([hidden])')", 'closed on plain row');
  const marks = await box(row('标记'));
  await move(marks.cx, marks.cy);
  await cdp.until("document.querySelector('#popover .ctx-sub:not([hidden])')?.getAttribute('aria-label') === '标记'", 'mark submenu');
  const ok = await box(row('OK'));
  await move(ok.cx, ok.cy);
  await press(ok.cx, ok.cy);
  await cdp.until("document.querySelector('.node.ref .mark-badge.ok')", 'marked');
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true, '选完就关闭');
  // 靠右下角：菜单翻到鼠标左上方，二级菜单向左弹；全部留在窗口内。
  await cdp.eval("document.getElementById('canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1425, clientY: 885 }))");
  await sleep(150);
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  await cdp.key('ArrowRight', 'ArrowRight', 39);
  const flipped = await box("document.querySelector('#popover .ctx-sub:not([hidden])')"), corner = await box("document.querySelector('#popover .ctx-list')");
  assert.ok(flipped.r < corner.x + 12 && flipped.x >= 0 && flipped.b <= 900 && corner.r <= 1440 && corner.b <= 900, JSON.stringify([flipped, corner]));
  assert.deepEqual(cdp.errors, []);
});

test('RM2 右键菜单：方向键进出二级菜单，回车执行，Esc 关闭；手机宽度不出界，点一下打开', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/m2/${boardSeed}`);
  const context = (x, y) => cdp.eval(`document.getElementById('canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y} }))`);
  const active = () => cdp.eval("document.activeElement.id || document.activeElement.querySelector('span')?.textContent");
  const open = () => cdp.eval("document.querySelectorAll('#popover .ctx-sub:not([hidden])').length");
  const before = await nodeCount();
  await context(300, 700);
  assert.equal(await active(), 'popover', '打开时不预选');
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  assert.equal(await active(), '新建节点');
  await cdp.key('ArrowRight', 'ArrowRight', 39);
  assert.equal(await active(), '图片生成');
  await cdp.key('ArrowLeft', 'ArrowLeft', 37);
  assert.deepEqual([await active(), await open()], ['新建节点', 0]);
  await cdp.key('ArrowRight', 'ArrowRight', 39);
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  assert.equal(await active(), '文字');
  await cdp.eval('document.activeElement.click()');
  await sleep(100);
  assert.equal(await nodeCount(), before + 1);
  await context(300, 700);
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true);
  await cdp.viewport(375, 700);
  await sleep(150);
  await context(200, 400);
  await cdp.eval("document.querySelector('#popover .ctx-row[aria-controls]').click()");
  assert.equal(await open(), 1);
  assert.equal(await cdp.eval("[...document.querySelectorAll('#popover .ctx-list, #popover .ctx-sub:not([hidden])')].every((item) => { const b = item.getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; })"), true, '都在屏幕内');
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('RM3 其他菜单也用竖排样式：新增、更多工具、分享、画布、更多编辑；手机宽度不出界，Esc 关闭', { skip, timeout: 60_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/m3/${boardSeed}`);
  const look = () => cdp.eval(`(() => {
    const pop = document.getElementById('popover'); const box = pop.getBoundingClientRect();
    const rows = [...pop.querySelectorAll('.ctx-list > .ctx-row')];
    return { list: !pop.hidden && pop.classList.contains('ctx'), rows: rows.map((item) => item.querySelector('span').textContent),
      stacked: rows.every((item, i) => !i || item.getBoundingClientRect().top >= rows[i - 1].getBoundingClientRect().bottom - 1),
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, old: pop.querySelectorAll('.tile,.sheet-head').length };
  })()`);
  const open = async (code, first, label) => {
    await cdp.eval(code);
    await sleep(80);
    const menu = await look();
    assert.deepEqual([menu.list, menu.stacked, menu.inside, menu.old], [true, true, true, 0], label + ' ' + JSON.stringify(menu));
    assert.ok(menu.rows.includes(first), label + ' ' + menu.rows);
  };
  const press = (action) => `document.querySelector('[data-action="${action}"]').click()`;
  for (const width of [1440, 375]) {
    await cdp.viewport(width, 800);
    await sleep(150);
    for (const [action, first] of [['new-menu', '图片生成'], ['more-menu', '生成方式'], ['share-menu', '复制交接指令'], ['canvas-menu', '新建画布']]) {
      if (await cdp.eval(`!document.querySelector('[data-action="${action}"]')?.getClientRects().length`)) continue;
      await open(press(action), first, action + ' ' + width);
      await cdp.key('Escape', 'Escape', 27);
      assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true, action + ' 按 Esc 关闭');
    }
  }
  await cdp.viewport(1440, 900);
  await selectNode('ref');
  await open("document.querySelector('.node.ref [data-action=\"image-edit\"]').click()", '智能擦除', '更多编辑');
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  assert.equal(await cdp.eval("document.activeElement.querySelector('span')?.textContent"), '智能擦除', '方向键从第一行开始');
  await cdp.key('Escape', 'Escape', 27);
  assert.deepEqual(cdp.errors, []);
});

// ---- 图层拆分（三步：蒙版 → 填补区 → 拆分）。真内核 + 本地 mock 的 /generate（分区图）与 /repaint；不调用任何真实模型。 ----
// 第三轮：蒙版编辑器是画布内编辑模式（#editor-stage + 右侧栏 #editor-panel），图层列表只在双击图层组后的侧栏里。
const clickIn = (selector) => cdp.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
const rowsWith = (status) => cdp.eval(`document.querySelectorAll('#editor-panel .layer-row[data-status="${status}"]').length`);
const legendPercents = () => cdp.eval("[...document.querySelectorAll('#le-side .le-part')].map((row) => row.querySelector('.le-name').textContent + ':' + row.querySelector('small').textContent)");
const editorOpen = (label) => cdp.until(`!document.getElementById('editor-stage').hidden && document.querySelector('#le-steps .le-step.on')?.textContent.includes('${label}')`, `editor step ${label}`, 15_000);
const layerViewOpen = () => cdp.until("!document.getElementById('editor-stage').hidden && document.getElementById('editor-panel').dataset.mode==='layers'", 'layer view', 15_000);
const stageClosed = () => cdp.until("document.getElementById('editor-stage').hidden && document.getElementById('editor-panel').hidden", 'stage closed');
const boxOf = (selector) => cdp.eval(`(() => { const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:b.left,y:b.top,w:b.width,h:b.height,r:b.right,b:b.bottom}; })()`);

async function doubleClick(x, y) {
  for (const count of [1, 2]) {
    await cdp.mouse('mousePressed', x, y, { clickCount: count });
    await cdp.mouse('mouseReleased', x, y, { clickCount: count });
  }
  await sleep(120);
}
// 双击图层组节点的卡片主体，进入图层视图
async function openLayerView() {
  await selectNode('layers');
  // 对图层组卡片主体派发 dblclick（CDP 的合成双击会在首次点击重绘后落到画布上）
  await cdp.eval("document.querySelector('.node.layers .node-card').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))");
  await layerViewOpen();
}

// 在蒙版编辑器里选中某个部位，并用画笔在原图的 (fx, fy) 比例位置涂一笔
async function paintPart(name, fx, fy) {
  await cdp.eval(`[...document.querySelectorAll('#le-side .le-part')].find((row) => row.querySelector('.le-name').textContent==='${name}').click()`);
  await clickIn('#es-toolbar [data-action="le-tool"][data-value="brush"]');
  const box = await boxOf('.le-overlay');
  const at = (dx) => [box.x + box.w * (fx + dx), box.y + box.h * fy];
  await cdp.mouse('mousePressed', ...at(0));
  for (let step = 1; step <= 4; step++) { await cdp.mouse('mouseMoved', ...at(step * 0.02)); await sleep(30); }
  await cdp.mouse('mouseReleased', ...at(0.08));
  await sleep(80);
}

// 打开立绘 → 图层拆分 → 自定义「后发、身体、脸」3 层 → 提交，停在第 1 步蒙版编辑器
async function openMaskEditor(tag, [width, height] = [1440, 900], seed = characterSeed) {
  mock.mode = 'ok';
  mock.repaintMode = 'ok';
  await cdp.viewport(width, height);
  await cdp.open(`${origin}/${tag}/${seed}`);
  assert.ok(await cdp.eval("typeof CanvasRuntime.requestPartMap==='function' && typeof CanvasRuntime.splitByMasks==='function' && typeof CanvasGraph.setPartLabel==='function'"), '内核已提供三步流程接口');
  await cdp.until("document.querySelector('.node.ref')", 'ref node');
  await sleep(250);
  await selectNode('ref');
  await cdp.until("document.querySelector('.node.ref .toolbar [data-action=\"layer-split\"]')", 'ref toolbar');
  await clickIn('.node.ref .toolbar [data-action="layer-split"]');
  await cdp.until("document.querySelector('#prompt-bar [data-split=\"instruction\"]')", 'split panel');
  assert.equal(await cdp.eval("document.querySelector('.node.ref .split-pending')?.textContent"), '待拆分图片');
  await clickIn('#prompt-bar [data-action="split-preset"][data-value="custom"]');
  await cdp.eval(`{const t=document.querySelector('#prompt-bar [data-split="instruction"]'); t.value='后发、身体、脸'; t.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await cdp.eval(`{const c=document.querySelector('#prompt-bar [data-split="count"]'); c.value='3'; c.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await sleep(60);
  assert.match(await cdp.eval("document.querySelector('#prompt-bar .split-calls').textContent"), /1 次调用/);
  const before = { partMaps: mock.partMaps, repaints: mock.repaints };
  await clickIn('#prompt-bar [data-action="split-submit"]');
  await editorOpen('蒙版');
  assert.equal(mock.partMaps - before.partMaps, 1, '第 1 步恰好调用 1 次 /generate');
  assert.equal(mock.repaints, before.repaints, '蒙版步骤没有 /repaint');
}

test('M1 三步流程：蒙版 → 改分区 → 填补区勾一层不补 → 确认 → 拆分 → 刷新仍在 → 返回修改只重跑受影响层 → 拖出并撤销', { skip, timeout: 120_000 }, async () => {
  await openMaskEditor('m1');
  assert.equal(await cdp.eval("document.querySelector('dialog[open]')"), null, '编辑器不再是对话框');
  assert.equal(await cdp.eval("document.querySelectorAll('#le-side .le-part').length"), 4, '3 个部位 + 未认领');
  const percents = await legendPercents();
  assert.ok(percents.slice(0, 3).every((item) => parseFloat(item.split(':')[1]) > 3), `每个部位都有像素：${percents}`);
  // 改一个分区归属：把背景左上角涂给「后发」
  await paintPart('后发', 0.04, 0.05);
  const painted = await legendPercents();
  assert.ok(parseFloat(painted.find((item) => item.startsWith('后发')).split(':')[1]) > parseFloat(percents.find((item) => item.startsWith('后发')).split(':')[1]), '涂抹后「后发」占比变大');
  // 新增并撤销一个部位
  await clickIn('#editor-panel [data-action="le-add-part"]');
  await cdp.until("document.querySelectorAll('#le-side .le-part').length===5", 'added part');
  await clickIn('#es-toolbar [data-action="le-undo"]');
  await cdp.until("document.querySelectorAll('#le-side .le-part').length===4", 'editor undo');
  assert.deepEqual(await legendPercents(), painted, '撤销新增部位不影响涂抹结果');

  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  assert.match(await cdp.eval("document.querySelector('.le-summary').textContent"), /需补画 2 层 · 预计调用 2 次/);
  assert.equal(await cdp.eval("document.querySelectorAll('#editor-panel input[data-le-nofill]:checked').length"), 1, '最上层的脸没有可补的区域，默认不补画');
  // 勾掉「身体」：只剩「后发」需要补画
  await cdp.eval("[...document.querySelectorAll('#le-side .le-part')].find((row) => row.querySelector('.le-name').textContent==='身体').querySelector('input').click()");
  await cdp.until("/需补画 1 层/.test(document.querySelector('.le-summary')?.textContent)", 'no-fill checkbox');
  await cdp.eval("[...document.querySelectorAll('#le-side .le-part')].find((row) => row.querySelector('.le-name').textContent==='身体').querySelector('input').click()");
  await cdp.until("/需补画 2 层/.test(document.querySelector('.le-summary')?.textContent)", 'no-fill unchecked again');
  // 第 3 步：确认页只汇总，不发请求；点「开始拆分」才跑
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  assert.equal(mock.repaints, 0, '确认页不发 /repaint');
  assert.match(await cdp.eval("document.querySelector('.le-summary').textContent"), /预计调用 2 次/);
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'all four layers ready', 40_000);
  assert.equal(mock.repaints, 2, '/repaint 次数 = 需补画的层数');
  assert.equal(mock.partMaps, 1, '/generate 只在蒙版步骤调用 1 次');
  const names = await cdp.eval("[...document.querySelectorAll('#editor-panel .layer-name')].map((item) => item.textContent)");
  assert.deepEqual(names, ['脸', '身体', '后发', '其他'], '其他层在最底层，列表由上到下');
  assert.ok(await cdp.eval("document.querySelectorAll('#editor-panel .layer-delta').length") >= 1, '补画层显示对齐指标');
  assert.equal(await cdp.eval("document.querySelector('.node.layers .layer-badge').textContent"), '4 层');
  assert.match(await cdp.eval("document.querySelector('.node.layers .node-foot span').textContent"), /全部完成/);

  // 微调滑条：本地运算，可撤销
  await clickIn('#editor-panel .layer-row:nth-child(3) [data-action="layer-select"]');
  await cdp.until("document.querySelector('#editor-panel input[data-adjust=\"brightness\"]')", 'adjust sliders');
  await cdp.eval("{const s=document.querySelector('#editor-panel input[data-adjust=\"brightness\"]'); s.value='25'; s.dispatchEvent(new Event('change',{bubbles:true}));}");
  await sleep(600);
  assert.doesNotMatch(await toast(), /失败|无效|Cannot|undefined/);
  await cdp.key('z', 'KeyZ', 90, 4);
  await sleep(120);

  // 刷新后蒙版与图层仍在；图层列表只在双击放大后出现
  await sleep(400);
  await cdp.reload();
  await cdp.until("document.querySelector('.node.layers')", 'group after reload');
  assert.equal(await cdp.eval("document.getElementById('editor-stage').hidden"), true, '刷新后回到画布');
  await selectNode('layers');
  assert.equal(await cdp.eval("document.querySelectorAll('#prompt-bar .layer-row').length"), 0, '单击图层组不再在画布底部弹出图层面板');
  assert.equal(await cdp.eval("document.getElementById('prompt-bar').hidden"), true);
  await openLayerView();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'layers after reload');
  await clickIn('#editor-panel [data-action="layer-edit-mask"]');
  await editorOpen('蒙版');
  assert.deepEqual(await legendPercents(), painted, '刷新后蒙版（labelMap）还在，占比与刷新前一致');

  // 返回修改蒙版：只改「后发」，只重跑「后发」（1 次 /repaint），「身体」不重跑
  const repaintsBefore = mock.repaints;
  await paintPart('后发', 0.04, 0.2);
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  for (let attempt = 0; attempt < 100 && mock.repaints === repaintsBefore; attempt++) await sleep(100);
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4 && !document.querySelector('#editor-panel [data-action=\"cancel-run\"]')", 'rerun done', 40_000);
  await sleep(200);
  assert.equal(mock.repaints - repaintsBefore, 1, '只重跑受影响的一层');

  // 单层「拖出为画布节点」，Cmd+Z 撤销（图层视图里 ⌘Z 作用于图层组的步骤）
  const refs = await cdp.eval("document.querySelectorAll('.node.ref').length");
  await clickIn('#editor-panel .layer-row:nth-child(2) [data-action="layer-select"]');
  await clickIn('#editor-panel [data-action="layer-extract"]');
  await cdp.until(`document.querySelectorAll('.node.ref').length===${refs + 1}`, 'extracted reference node');
  await cdp.key('z', 'KeyZ', 90, 4);
  await sleep(150);
  assert.equal(await cdp.eval("document.querySelectorAll('.node.ref').length"), refs, 'Cmd+Z removes the extracted node');
  assert.deepEqual(cdp.errors, []);
});

test('M5 可信背景口径只做补充说明：徽标数字与告警不变，差 <2 或缺字段不显示', { skip, timeout: 120_000 }, async () => {
  await openMaskEditor('m5');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'all four layers ready', 40_000);
  // 重载后在运行时上包一层 realignLayer，只覆盖 metrics（内核对象是冻结的，所以在脚本加载时换掉；不调用任何模型）。
  await sleep(600);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { let kernel;
    window.__mockMetrics = null; window.__realigned = 0;
    Object.defineProperty(globalThis, 'CanvasRuntime', { configurable: true, get: () => kernel, set(value) {
      const real = value.realignLayer;
      kernel = Object.freeze({ ...value, realignLayer: async (args) => { const out = await real(args), m = window.__mockMetrics; window.__realigned += 1;
        if (!m) return out; const metrics = { ...out.metrics, ...m.metrics }; for (const key of m.drop) delete metrics[key];
        return { ...out, metrics, alignmentWarning: m.warning }; } }); } }); })()` });
  await cdp.reload();
  await openLayerView();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'layers after reload');
  const note = '可信背景口径 ΔE';
  let realigns = 0;
  const probe = async (metrics, warning, drop = []) => {
    await cdp.eval(`window.__mockMetrics = { metrics: ${JSON.stringify(metrics)}, warning: ${JSON.stringify(warning)}, drop: ${JSON.stringify(drop)} }`);
    await clickIn('#editor-panel .layer-row:nth-child(3) [data-action="layer-select"]');
    await cdp.until("document.querySelector('#editor-panel [data-action=\"layer-realign\"]')", 'realign button');
    await clickIn('#editor-panel [data-action="layer-realign"]');
    await cdp.until(`window.__realigned===${++realigns} && !document.querySelector('#editor-panel [data-action="cancel-run"]')`, 'realigned', 20_000);
    await sleep(300);
    return cdp.eval(`(() => { const badge = document.querySelector('#editor-panel .layer-row:nth-child(3) .layer-delta');
      return { text: badge.textContent, title: badge.title, bad: badge.classList.contains('bad'),
        card: document.querySelector('#editor-panel .lc-note')?.textContent ?? null }; })()`);
  };
  const dirty = await probe({ deltaE: 12.3, deltaETrusted: 3.4 }, '颜色未对齐');
  assert.match(dirty.text, /颜色未对齐 12\.3/);
  assert.ok(dirty.bad);
  assert.ok(dirty.title.includes(note) && dirty.title.includes('3.4'), dirty.title);
  assert.ok(dirty.card?.includes(note) && dirty.card.includes('告警仍按评分判定'), String(dirty.card));
  assert.match(await toast(), /可信口径 3\.4/);
  const clean = await probe({ deltaE: 4, deltaETrusted: 4 }, '');
  assert.equal(clean.text, 'ΔE 4.0');
  assert.ok(!clean.title.includes(note));
  assert.equal(clean.card, null);
  const legacy = await probe({ deltaE: 4 }, '', ['deltaETrusted']);
  assert.equal(legacy.text, 'ΔE 4.0');
  assert.ok(!legacy.title.includes(note));
  assert.equal(legacy.card, null);
  assert.deepEqual(cdp.errors, []);
});

test('M2 拆分中点取消：后续层停止，在途 /repaint 被中止；单层重试', { skip, timeout: 90_000 }, async () => {
  await openMaskEditor('m2');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  mock.repaintMode = 'hang';
  const before = mock.repaints;
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  await cdp.until("document.querySelector('#editor-panel [data-action=\"cancel-run\"]') && document.querySelectorAll('.layer-row').length", 'cancel button');
  await sleep(300);
  assert.equal(mock.openRepaint.size, 1, '第一个补画请求在途');
  await clickIn('#editor-panel [data-action="cancel-run"]');
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"error\"]').length===3", 'cancelled layers');
  await sleep(300);
  assert.equal(mock.openRepaint.size, 0, '在途请求已中止');
  assert.equal(mock.repaints - before, 1, '后面的层没有再发请求');
  assert.equal(await rowsWith('ready'), 1, '只有免费的「其他」层完成，后面的层都停止');
  assert.match(await cdp.eval("document.querySelector('#editor-panel .layer-row[data-status=\"error\"]').textContent"), /已取消/);
  mock.repaintMode = 'ok';
  // 单层重试：选中该层，点翻修卡片的「重新生成此层」
  await clickIn('#editor-panel .layer-row:nth-child(3) [data-action="layer-select"]');
  await cdp.until("document.querySelector('#editor-panel .layer-card [data-action=\"layer-retry\"]')", 'layer card');
  await clickIn('#editor-panel .layer-card [data-action="layer-retry"]');
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===2", 'single layer retry', 30_000);
  assert.equal(await rowsWith('error'), 2, '其余层不受影响');
  assert.equal(mock.repaints - before, 2, '单层重试只多一次 /repaint');
  assert.deepEqual(cdp.errors, []);
});

async function assertCalloutsReadable(label) {
  const report = await cdp.eval(`(() => {
    const tags = [...document.querySelectorAll('#le-board .le-callout')].map((el) => {
      const r = el.getBoundingClientRect();
      return { name: el.querySelector('.le-cname')?.textContent, pct: el.querySelector('small')?.textContent, side: el.closest('.le-rail')?.classList.contains('left') ? 'left' : 'right',
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
    });
    const overlaps = [];
    for (let i = 0; i < tags.length; i++) {
      for (let j = i + 1; j < tags.length; j++) {
        const a = tags[i], b = tags[j];
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) overlaps.push([a.name, b.name]);
      }
    }
    const leaders = document.querySelectorAll('#le-leaders .le-leader').length;
    return { count: tags.length, left: tags.filter((t) => t.side === 'left').length, right: tags.filter((t) => t.side === 'right').length, leaders, overlaps, tags };
  })()`);
  assert.ok(report.count >= 8, `${label}: 至少渲染 8 个非空部位引线标签（实得 ${report.count}）`);
  assert.ok(report.left >= 1 && report.right >= 1, `${label}: 左右两列均有引线标签（左 ${report.left}，右 ${report.right}）`);
  assert.equal(report.leaders, report.count, `${label}: 引线数量与标签一致`);
  assert.deepEqual(report.overlaps, [], `${label}: 标签之间不得重叠`);
  return report;
}

async function loadDemonNode() {
  await cdp.eval(`(async () => {
    const blob = await (await fetch('/demon-girl.png')).blob();
    const file = new File([blob], 'demon-girl.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('file-input');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await cdp.until("[...document.querySelectorAll('.node.ref .node-foot span')].some((el) => el.textContent==='1344 × 1776')", 'demon girl uploaded', 10_000);
  await cdp.eval(`(() => {
    const card = [...document.querySelectorAll('.node.ref')].find((el) => el.querySelector('.node-foot span')?.textContent==='1344 × 1776');
    if (card && !card.classList.contains('selected')) card.querySelector('.node-header')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
  })()`);
  await cdp.until("document.querySelector('.node.ref.selected .toolbar [data-action=\"layer-split\"]')", 'demon girl selected', 5_000);
}

test('M4 自定义清单自动切自定义、小地图不遮挡、引线标注不重叠与悬停点击、小部件免补画、放大识别脸部确认', { skip, timeout: 90_000 }, async () => {
  mock.mode = 'ok';
  mock.repaintMode = 'ok';
  mock.partMapMode = 'demon';
  try {
    await cdp.viewport(1440, 900);
    await cdp.open(`${origin}/m4/${characterSeed}`);
    await loadDemonNode();
    await clickIn('.node.ref.selected .toolbar [data-action="layer-split"]');
    await cdp.until("document.querySelector('#prompt-bar [data-split=\"instruction\"]')", 'split panel');

    // 小地图不得遮挡拆分面板或层数输入框
    const miniOverlap = await cdp.eval(`(() => {
      const mini = document.getElementById('mini');
      const bar = document.getElementById('prompt-bar');
      if (!mini || mini.hidden || getComputedStyle(mini).display === 'none') return false;
      const m = mini.getBoundingClientRect(), b = bar.getBoundingClientRect();
      return m.width > 0 && m.height > 0 && m.left < b.right && m.right > b.left && m.top < b.bottom && m.bottom > b.top;
    })()`);
    assert.equal(miniOverlap, false, '打开拆分面板时小地图不得与面板重叠');

    // 不点「自定义」胶囊，直接编辑说明框：应自动切到自定义，层数自动同步，提交时用自定义清单
    assert.equal(await cdp.eval("document.querySelector('#prompt-bar [data-action=\"split-preset\"][data-value=\"portrait\"]').getAttribute('aria-pressed')"), 'true');
    const customList = '翅膀、后发、身体、衣服、手臂、脸、眼睛、嘴、前发、角、配饰';
    await cdp.eval(`{const t=document.querySelector('#prompt-bar [data-split="instruction"]'); t.value=${JSON.stringify(customList)}; t.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await sleep(60);
    assert.equal(await cdp.eval("document.querySelector('#prompt-bar [data-action=\"split-preset\"][data-value=\"custom\"]').getAttribute('aria-pressed')"), 'true', '改说明框后自动切到自定义');
    assert.equal(await cdp.eval("document.querySelector('#prompt-bar [data-split=\"count\"]').value"), '11', '层数自动同步为清单项数');

    const beforePart = mock.partMaps;
    const beforeFace = mock.facePartMaps;
    await clickIn('#prompt-bar [data-action="split-submit"]');
    await editorOpen('蒙版');
    assert.equal(mock.partMaps - beforePart, 1, '提交触发 1 次分区图请求');
    assert.match(mock.lastPartPrompt, /翅膀/, '提交使用了自定义清单中的翅膀');
    assert.match(mock.lastPartPrompt, /角/, '提交使用了自定义清单中的角');

    // 引线标注检查：10 个有像素部位有引线且不重叠；面积为 0 的「配饰」不画标签并在图例标灰「未识别」
    await sleep(120);
    const step1 = await assertCalloutsReadable('M4-蒙版');
    assert.equal(step1.count, 10, '面积为 0 的「配饰」不画引线标签');
    const emptyLegend = await cdp.eval(`(() => {
      const row = [...document.querySelectorAll('#le-side .le-part')].find((r) => r.querySelector('.le-name')?.textContent === '配饰');
      return row ? { empty: row.classList.contains('is-empty'), text: row.querySelector('small')?.textContent } : null;
    })()`);
    assert.deepEqual(emptyLegend, { empty: true, text: '未识别' }, '0 像素部位在图例标灰未识别');

    // 悬停标签高亮该部位、其余变暗；点击标签等同选中图例
    const hoverState = await cdp.eval(`(() => {
      const btns = [...document.querySelectorAll('#le-board .le-callout')];
      const first = btns[0];
      first.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
      const hot = first.classList.contains('is-hot');
      const dimmed = btns.slice(1).every((b) => b.classList.contains('is-dim'));
      first.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
      const cleared = !first.classList.contains('is-hot') && btns.every((b) => !b.classList.contains('is-dim'));
      return { hot, dimmed, cleared, targetIndex: first.dataset.index };
    })()`);
    assert.equal(hoverState.hot, true, '悬停标签高亮自身');
    assert.equal(hoverState.dimmed, true, '悬停标签使其余标签变暗');
    assert.equal(hoverState.cleared, true, '移出后恢复');
    await cdp.eval(`document.querySelector('#le-board .le-callout[data-index="${hoverState.targetIndex}"]').click()`);
    assert.equal(await cdp.eval(`document.querySelector('#le-side .le-part[data-value="${hoverState.targetIndex}"]').getAttribute('aria-current')`), 'true', '点标签等同选中图例');

    // 放大识别脸部按钮：点按钮先弹出确认不发请求，点确认才调用 1 次 R.requestFacePartMap
    assert.ok(await cdp.eval("Boolean(document.querySelector('#editor-panel [data-action=\"le-face\"]'))"), '存在放大识别脸部按钮');
    await clickIn('#editor-panel [data-action="le-face"]');
    await cdp.until("document.querySelector('#editor-panel .le-face-confirm')", 'face refine confirm');
    assert.equal(mock.facePartMaps, beforeFace, '确认前不发送脸部放大请求');
    await clickIn('#editor-panel [data-action="le-face-confirm"]');
    await cdp.until(`!document.querySelector('#editor-panel .le-face-confirm') && !document.querySelector('#editor-panel [data-action="le-face"]')?.disabled`, 'face refine done', 15_000);
    assert.equal(mock.facePartMaps - beforeFace, 1, '确认后恰好调用 1 次脸部放大识别');
    assert.equal(await cdp.eval("document.querySelector('#es-toolbar [data-action=\"le-undo\"]').disabled"), false, '脸部识别结果可撤销');

    // 第 2 步填补区：同样带引线标注不重叠，且小部件默认免补画
    await clickIn('#editor-panel [data-action="le-next"]');
    await editorOpen('填补区');
    await sleep(120);
    await assertCalloutsReadable('M4-填补区');
    const preChecked = await cdp.eval(`[...document.querySelectorAll('#le-side .le-part')].filter((r) => r.querySelector('input[data-le-nofill]:checked')).map((r) => r.querySelector('.le-name').textContent)`);
    for (const small of ['眼睛', '嘴', '前发', '配饰']) {
      assert.ok(preChecked.includes(small), `小部件「${small}」默认勾上不需要补画（当前：${preChecked.join(',')}）`);
    }
    const summaryText = await cdp.eval("document.querySelector('.le-summary').textContent");
    assert.match(summaryText, /需补画 \d+ 层 · 预计调用 \d+ 次/);
    assert.ok(Number(/需补画 (\d+) 层/.exec(summaryText)[1]) <= 7, `免补画生效后补画层数减少：${summaryText}`);
    assert.deepEqual(cdp.errors, []);
  } finally {
    mock.partMapMode = 'default';
  }
});

// ================= 第三轮：相机滚轮、编辑模式、魔棒、快捷键、侧栏停靠、图层视图、统一风格 =================
const wheelState = () => cdp.eval(`(() => { const out = {}; for (const slot of document.querySelectorAll('#popover .wheel-slot')) { const sel = slot.querySelector('.wheel-item[aria-selected="true"]'); out[slot.dataset.key] = sel ? sel.dataset.value : null; } for (const dial of document.querySelectorAll('#popover .dial')) { const text = dial.querySelector('output').textContent; out[dial.dataset.key] = text === '不指定' ? '' : text; } return out; })()`);
const cameraPill = () => cdp.eval("document.querySelector('#prompt-bar [data-action=\"camera-menu\"] span').textContent");
async function wheelOn(selector, deltaY) {
  const box = await boxOf(selector);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x + box.w / 2, y: box.y + box.h / 2, deltaX: 0, deltaY });
  await sleep(350);
}

test('N1 相机控制：机身与镜头是滚轮，焦段与光圈是无级刻度；滚动/拖动/点击/键盘、「不指定」取消、整个弹层只算一个撤销步骤、无横向滚动条', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/n1/${boardSeed}`);
  await selectNode('gen');
  assert.equal(await cameraPill(), '摄影机控制');
  await clickIn('#prompt-bar [data-action="camera-menu"]');
  await cdp.until("document.querySelectorAll('#popover .wheel').length===2 && document.querySelectorAll('#popover .dial').length===2", 'four wheels');
  assert.deepEqual(await wheelState(), { body: '', lens: '', focal: '', aperture: '' }, '初始全部「不指定」');
  const layout = await cdp.eval(`(() => {
    const pop = document.getElementById('popover');
    const wheel = pop.querySelector('.wheel');
    const style = getComputedStyle(wheel);
    const first = pop.querySelector('.wheel-item');
    return { overflowY: style.overflowY, snap: style.scrollSnapType, h: wheel.clientHeight, item: first.getBoundingClientRect().height, firstText: first.textContent,
      popX: pop.scrollWidth > pop.clientWidth, wheelX: [...pop.querySelectorAll('.wheel')].some((w) => w.scrollWidth > w.clientWidth), titles: [...pop.querySelectorAll('.wheel-title')].map((e) => e.textContent), bar: style.scrollbarWidth };
  })()`);
  assert.equal(layout.overflowY, 'auto');
  assert.match(layout.snap, /y mandatory/);
  assert.equal(layout.h, 160, '可见 5 行 × 32px');
  assert.equal(layout.item, 32);
  assert.equal(layout.firstText, '不指定');
  assert.deepEqual(layout.titles, ['机身', '镜头', '焦段', '光圈']);
  assert.equal(layout.popX || layout.wheelX, false, '没有横向滚动条');
  assert.equal(layout.bar, 'none', '滚轮隐藏滚动条');

  // 鼠标滚轮每格一项：机身滚一格 = ARRI Alexa 35，立刻写入摄影机胶囊
  await wheelOn('#popover .wheel-slot[data-key="body"] .wheel', 100);
  assert.equal((await wheelState()).body, 'ARRI Alexa 35');
  assert.match(await cameraPill(), /ARRI/);
  // 焦段：点标数字的刻度会对准它；方向键每次 1mm；滚轮连续走
  const track = (key) => `#popover .dial[data-key="${key}"] .dial-track`;
  await cdp.eval(`document.querySelector('${track('focal')}').focus()`);
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  assert.equal((await wheelState()).focal, '41mm', '从 40mm 起按 1mm 走');
  const mark = await cdp.eval(`(() => { const b = [...document.querySelectorAll('${track('focal')} b')].find((e) => e.textContent === '50').getBoundingClientRect(); return { x: b.left + 8, y: b.top }; })()`);
  await cdp.mouse('mousePressed', mark.x, mark.y + 4); await cdp.mouse('mouseReleased', mark.x, mark.y + 4);
  await sleep(500);
  assert.equal((await wheelState()).focal, '50mm', '点刻度附近对准标数');
  await wheelOn(track('focal'), 100);
  const focal = parseInt((await wheelState()).focal, 10);
  assert.ok(focal > 50 && focal < 85, `滚一下只走一小段：${focal}`);
  // 光圈：拖动时连续取值，能停在标准档之间
  const aperture = await boxOf(track('aperture'));
  const from = { x: aperture.x + aperture.w / 2, y: aperture.y + aperture.h / 2 }, seen = new Set();
  await cdp.mouse('mousePressed', from.x, from.y);
  for (let i = 1; i <= 8; i++) { await cdp.mouse('mouseMoved', from.x, from.y + i * 7); await sleep(20); seen.add((await wheelState()).aperture); }
  await sleep(120);
  await cdp.mouse('mouseReleased', from.x, from.y + 56);
  await sleep(300);
  assert.ok(seen.size >= 6, `拖动中数值连续变化：${[...seen]}`);
  assert.match((await wheelState()).aperture, /^f\/[23]\.\d$/);
  assert.match(await cameraPill(), /ARRI/);
  const written = await cdp.eval("document.querySelector('#popover .dial[data-key=\"aperture\"] .dial-track').getAttribute('aria-valuetext')");
  assert.equal(written, (await wheelState()).aperture);
  // 单独清除一项，不影响另一项；Delete 只清数值，不会删掉节点
  await clickIn('#popover .dial[data-key="aperture"] .dial-clear');
  assert.equal((await wheelState()).aperture, '');
  assert.equal((await wheelState()).focal, `${focal}mm`);
  await cdp.eval(`document.querySelector('${track('focal')}').focus()`);
  await cdp.key('Delete', 'Delete', 46);
  assert.equal((await wheelState()).focal, '');
  assert.equal(await cdp.eval("Boolean(document.querySelector('#prompt-bar [data-action=\"camera-menu\"]')) && !document.getElementById('popover').hidden"), true, '节点与面板都还在');
  // 键盘：焦点在镜头列，↓ 换一项，← 换到机身列
  await cdp.eval("document.querySelector('#popover .wheel-slot[data-key=\"lens\"] .wheel').focus()");
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  await sleep(450);
  assert.equal((await wheelState()).lens, 'Cooke S4');
  await cdp.key('ArrowLeft', 'ArrowLeft', 37);
  assert.equal(await cdp.eval("document.activeElement.closest('.wheel-slot')?.dataset.key"), 'body');
  // 四列并排，刻度列也能用 ←→ 切换
  const tops = await cdp.eval("[...document.querySelectorAll('#popover .wheel, #popover .dial-track')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; })");
  assert.equal(tops.length, 4); assert.equal(new Set(tops.map(String)).size, 1, `四列同一高度：${tops}`);
  await cdp.eval(`document.querySelector('${track('focal')}').focus()`);
  await cdp.key('ArrowLeft', 'ArrowLeft', 37);
  assert.equal(await cdp.eval("document.activeElement.closest('.wheel-slot')?.dataset.key"), 'lens');
  // 「不指定」= 取消：机身滚回第一项
  await wheelOn('#popover .wheel-slot[data-key="body"] .wheel', -100);
  assert.equal((await wheelState()).body, '', '滚回「不指定」清除机身');
  assert.doesNotMatch(await cameraPill(), /ARRI/);
  // 清除全部
  await clickIn('#popover [data-action="camera-clear-all"]');
  await sleep(500);
  assert.deepEqual(await wheelState(), { body: '', lens: '', focal: '', aperture: '' });
  assert.equal(await cameraPill(), '摄影机控制');
  // 再选一次，Esc 关闭；整个弹层会话只算一个撤销步骤
  await wheelOn('#popover .wheel-slot[data-key="body"] .wheel', 100);
  await wheelOn('#popover .wheel-slot[data-key="lens"] .wheel', 100);
  await wheelOn(track('focal'), 100);
  await wheelOn(track('focal'), 100);
  assert.match(await cameraPill(), /ARRI/);
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true, 'Esc 关闭弹层');
  await cdp.key('z', 'KeyZ', 90, 4);
  await sleep(150);
  assert.equal(await cameraPill(), '摄影机控制', '一次 ⌘Z 撤销弹层里的全部相机改动');
  // 点外部关闭
  await selectNode('gen');
  await clickIn('#prompt-bar [data-action="camera-menu"]');
  await cdp.until("!document.getElementById('popover').hidden", 'reopen');
  await cdp.mouse('mousePressed', 700, 150);
  await cdp.mouse('mouseReleased', 700, 150);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true, '点外部关闭');
  // 375 宽度同样没有横向滚动条
  await cdp.viewport(375, 812);
  await cdp.open(`${origin}/n1b/${boardSeed}`);
  await selectNode('gen');
  await clickIn('#prompt-bar [data-action="camera-menu"]');
  await cdp.until("document.querySelectorAll('#popover .wheel').length===2 && document.querySelectorAll('#popover .dial').length===2", 'wheels at 375');
  assert.equal(await cdp.eval("(() => { const pop = document.getElementById('popover'); const box = pop.getBoundingClientRect(); return pop.scrollWidth <= pop.clientWidth && box.left >= 0 && box.right <= innerWidth; })()"), true, '375 下弹层不横向溢出');
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('N1b 摄影机预览卡片：贴在面板旁且不重叠、未指定时是基本画面、每一项都会改变画面、清除后还原、随面板关闭', { skip, timeout: 60_000 }, async () => {
  const boxes = () => cdp.eval("(() => { const b = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }; return { card: b('camera-preview'), pop: b('popover'), w: innerWidth, h: innerHeight, hidden: document.getElementById('camera-preview').hidden }; })()");
  const apart = ({ card, pop, w, h }) => {
    assert.ok(card.l >= 0 && card.t >= 0 && card.r <= w && card.b <= h, `卡片在窗口内：${JSON.stringify(card)}`);
    assert.ok(card.l >= pop.r || card.r <= pop.l || card.t >= pop.b || card.b <= pop.t, '卡片不压住滚轮面板');
  };
  // 重画后立刻读像素，再与上一张比较平均差
  const grab = async (camera) => cdp.eval(`(() => { const P = CanvasCameraPreview, c = window.__cam ||= document.createElement('canvas'), r = window.__camR ||= P.renderer(c); const ok = r.draw(P.settings(${JSON.stringify(camera)}), 240, 160); if (!ok) return null;
    const k = document.createElement('canvas'); k.width = 60; k.height = 40; const x = k.getContext('2d'); x.drawImage(c, 0, 0, 60, 40); return [...x.getImageData(0, 0, 60, 40).data]; })()`);
  const apartBy = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/n1cam/${boardSeed}`);
  await selectNode('gen');
  await clickIn('#prompt-bar [data-action="camera-menu"]');
  await cdp.until("!document.getElementById('camera-preview').hidden", 'preview card');
  await sleep(800);
  apart(await boxes());
  const title = () => cdp.eval("document.querySelector('#camera-preview strong').textContent");
  assert.equal(await title(), '基本预览');
  if (await cdp.eval("document.querySelector('#camera-preview .cp-empty').hidden")) {
    const base = await grab({});
    assert.equal(apartBy(base, await grab({})), 0, '同一组设定画面一致');
    for (const camera of [{ body: 'ARRI Alexa 35' }, { body: 'RED V-Raptor' }, { lens: 'Cooke S4' }, { lens: 'Panavision C 系列' }, { focal: '16mm' }, { focal: '135mm' }, { aperture: 'f/1.4' }]) assert.ok(apartBy(base, await grab(camera)) > 1, `画面有变化：${JSON.stringify(camera)}`);
  }
  await wheelOn('#popover .dial[data-key="focal"] .dial-track', 100);
  await sleep(500);
  assert.match(await title(), /^4\dmm$/);
  await clickIn('#camera-preview');
  assert.equal((await boxes()).hidden, false, '点卡片不会关闭面板');
  await clickIn('#popover [data-action="camera-clear-all"]');
  await sleep(500);
  assert.equal(await title(), '基本预览', '清除全部后回到基本画面');
  await cdp.key('Escape', 'Escape', 27);
  assert.equal((await boxes()).hidden, true, '随面板关闭');
  await cdp.viewport(375, 812);
  await cdp.open(`${origin}/n1cam375/${boardSeed}`);
  await selectNode('gen');
  await clickIn('#prompt-bar [data-action="camera-menu"]');
  await cdp.until("document.querySelectorAll('#popover .wheel').length===2 && document.querySelectorAll('#popover .dial').length===2", 'wheels at 375');
  await sleep(800);
  const small = await boxes();
  if (!small.hidden) apart(small);
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

// ---- 编辑模式：几何、Esc、快捷键 ----
const toolPressed = () => cdp.eval("document.querySelector('#es-toolbar [data-action=\"le-tool\"][aria-pressed=\"true\"]')?.dataset.value");
const currentPart = () => cdp.eval("document.querySelector('#le-side .le-part[aria-current=\"true\"] .le-name')?.textContent");
const selInfo = () => cdp.eval("document.querySelector('[data-sel-info]')?.textContent || ''");
const selCount = async () => { const m = /选区 ([\d,]+) 像素/.exec(await selInfo()); return m ? Number(m[1].replace(/,/g, '')) : 0; };
async function clickImage(fx, fy, modifiers = 0) {
  const box = await boxOf('.le-overlay');
  const x = box.x + box.w * fx, y = box.y + box.h * fy;
  await cdp.mouse('mouseMoved', x, y);
  await cdp.mouse('mousePressed', x, y, { modifiers });
  await cdp.mouse('mouseReleased', x, y, { modifiers });
  await sleep(160);
}

test('N2 编辑模式替代居中对话框：舞台占满画布、右侧栏三档停靠、无横向滚动条、Esc 与未保存提示', { skip, timeout: 90_000 }, async () => {
  await openMaskEditor('n2');
  assert.equal(await cdp.eval("Boolean(document.querySelector('dialog[open]')) || Boolean(document.querySelector('dialog.layer-edit'))"), false, '没有居中对话框');
  const geometry = async (label, expectPanel) => {
    const g = await cdp.eval(`(() => {
      const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return {l:b.left,t:b.top,r:b.right,b:b.bottom,w:b.width,h:b.height}; };
      const panel = document.getElementById('editor-panel');
      return { stage: r('#editor-stage'), panel: r('#editor-panel'), vw: innerWidth, vh: innerHeight, docX: document.documentElement.scrollWidth > innerWidth,
        panelX: panel.scrollWidth > panel.clientWidth, sideX: document.getElementById('le-side').scrollWidth > document.getElementById('le-side').clientWidth,
        bar: getComputedStyle(document.getElementById('le-side')).scrollbarWidth, agentHidden: getComputedStyle(document.getElementById('agent-panel')).display,
        dockHidden: getComputedStyle(document.querySelector('.dock')).display };
    })()`);
    assert.equal(g.docX || g.panelX || g.sideX, false, `${label}: 没有横向滚动条`);
    assert.equal(g.bar, 'none', `${label}: 侧栏隐藏滚动条`);
    assert.equal(g.dockHidden, 'none', `${label}: 编辑模式收起 dock`);
    if (expectPanel==='side') {
      assert.ok(Math.abs(g.stage.r - g.panel.l) <= 1, `${label}: 舞台右缘贴着侧栏左缘（${g.stage.r} vs ${g.panel.l}）`);
      assert.ok(g.panel.w >= 330 && g.panel.w <= 361, `${label}: 侧栏宽 ${g.panel.w}`);
      assert.ok(Math.abs(g.panel.r - g.vw) <= 1);
    } else {
      assert.ok(g.panel.t >= g.stage.b - 1, `${label}: 舞台上移，不被底部抽屉遮挡（舞台底 ${g.stage.b}，抽屉顶 ${g.panel.t}）`);
      assert.ok(g.panel.h > g.vh * 0.3 && g.panel.h < g.vh * 0.6, `${label}: 抽屉高度 ${g.panel.h}`);
      assert.ok(Math.abs(g.panel.b - g.vh) <= 1 && g.panel.w >= g.vw - 1);
    }
    assert.ok(g.stage.h > 150, `${label}: 舞台仍有可用高度 ${g.stage.h}`);
    return g;
  };
  const wide = await geometry('1440', 'side');
  assert.equal(wide.panel.w, 360, '宽屏侧栏宽 = --agent-w');
  assert.equal(wide.agentHidden, 'none', 'Agent 面板临时收起');
  await cdp.viewport(768, 1024);
  await sleep(250);
  await geometry('768', 'side');
  await cdp.viewport(375, 812);
  await sleep(250);
  await geometry('375', 'sheet');
  // 375 下标签与图例在画面内、工具条不溢出
  assert.equal(await cdp.eval("(() => { const t = document.getElementById('es-toolbar').getBoundingClientRect(); return t.left >= 0 && t.right <= innerWidth; })()"), true, '375 工具条不溢出');
  await cdp.viewport(1440, 900);
  await sleep(250);

  // 工具条与悬停提示
  const tips = await cdp.eval("[...document.querySelectorAll('#es-toolbar [data-action=\"le-tool\"]')].map((b) => b.title)");
  assert.deepEqual(tips, ['选块 (V)', '魔棒 (W)', '画笔 (B)', '橡皮 (E)']);
  assert.equal(await cdp.eval("document.querySelector('#es-toolbar [data-action=\"le-undo\"]').title"), '撤销（⌘Z）');
  // ? 打开快捷键弹层，再按一次收起
  await cdp.key('?', 'Slash', 191, 8);
  await cdp.until("!document.getElementById('es-help').hidden", 'shortcut help');
  const help = await cdp.eval("document.getElementById('es-help').textContent");
  for (const word of ['魔棒', '橡皮', 'Alt + 点击', '⌘/Ctrl + D', '反选', 'Tab', 'Esc']) assert.ok(help.includes(word), `快捷键弹层包含「${word}」`);
  await cdp.key('?', 'Slash', 191, 8);
  assert.equal(await cdp.eval("document.getElementById('es-help').hidden"), true);

  // 没有改动：Esc 直接退出（图层组保留 stage），回到画布
  await cdp.key('Escape', 'Escape', 27);
  await stageClosed();
  assert.equal(await cdp.eval("document.querySelector('.node.layers')!==null"), true);
  // 通过工具条「编辑蒙版」再次进入；做一笔 → Esc 先问一次，Esc 再关提示，放弃改动则恢复
  await selectNode('layers');
  await clickIn('.node.layers .toolbar [data-action="layer-edit-mask"]');
  await editorOpen('蒙版');
  const before = await legendPercents();
  await paintPart('后发', 0.04, 0.05);
  assert.notDeepEqual(await legendPercents(), before);
  await cdp.key('Escape', 'Escape', 27);
  await cdp.until("document.querySelector('#editor-panel .le-exit-ask')", 'unsaved prompt');
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval("Boolean(document.querySelector('#editor-panel .le-exit-ask'))"), false, '再按 Esc 只关掉提示');
  assert.equal(await cdp.eval("document.getElementById('editor-stage').hidden"), false, '仍在编辑');
  await cdp.key('Escape', 'Escape', 27);
  await clickIn('#editor-panel [data-action="le-exit-discard"]');
  await stageClosed();
  await clickIn('.node.layers .toolbar [data-action="layer-edit-mask"]');
  await editorOpen('蒙版');
  assert.deepEqual(await legendPercents(), before, '放弃改动后蒙版恢复');
  await paintPart('后发', 0.04, 0.05);
  await cdp.key('Escape', 'Escape', 27);
  await clickIn('#editor-panel [data-action="le-exit-save"]');
  await stageClosed();
  await clickIn('.node.layers .toolbar [data-action="layer-edit-mask"]');
  await editorOpen('蒙版');
  assert.notDeepEqual(await legendPercents(), before, '保存并退出后改动还在');
  assert.deepEqual(cdp.errors, []);
});

async function twinSeed() {
  // 白底 + 左右两个同色红方块（互不相连），用来区分连续 / 不连续魔棒
  const pixels = Buffer.alloc(charW * charH * 4, 255);
  const square = (x0, y0, size, rgb) => { for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) pixels.set([...rgb, 255], (y * charW + x) * 4); };
  square(20, 20, 40, [220, 30, 30]);
  square(190, 20, 40, [220, 30, 30]);
  square(100, 200, 40, [30, 60, 220]);
  return seedHash({ title: '双块', fields: { subject: '双块' }, references: [{ name: '双块', dataUrl: `data:image/png;base64,${encodePng(charW, charH, pixels).toString('base64')}` }] });
}

test('N3 魔棒（容差、连续、加减交、归入部位、撤销）与全部快捷键', { skip, timeout: 120_000 }, async () => {
  await openMaskEditor('n3', [1440, 900], await twinSeed());
  assert.equal(await toolPressed(), 'segment');
  // 工具快捷键
  await cdp.key('w', 'KeyW', 87);
  assert.equal(await toolPressed(), 'wand');
  await cdp.key('b', 'KeyB', 66);
  assert.equal(await toolPressed(), 'brush');
  await cdp.key('x', 'KeyX', 88);
  assert.equal(await toolPressed(), 'erase', 'X 互换画笔 / 橡皮');
  await cdp.key('x', 'KeyX', 88);
  assert.equal(await toolPressed(), 'brush');
  await cdp.key('e', 'KeyE', 69);
  assert.equal(await toolPressed(), 'erase');
  await cdp.key('v', 'KeyV', 86);
  assert.equal(await toolPressed(), 'segment');
  // [ ] 调笔刷
  await cdp.key('b', 'KeyB', 66);
  const radius0 = Number(await cdp.eval("document.querySelector('[data-le=\"radius\"]').value"));
  await cdp.key(']', 'BracketRight', 221);
  assert.equal(Number(await cdp.eval("document.querySelector('[data-le=\"radius\"]').value")), radius0 + 3);
  await cdp.key('[', 'BracketLeft', 219);
  await cdp.key('[', 'BracketLeft', 219);
  assert.equal(Number(await cdp.eval("document.querySelector('[data-le=\"radius\"]').value")), radius0 - 3);
  // 数字键切换部位（列表由上到下：脸、身体、后发）
  await cdp.key('2', 'Digit2', 50);
  assert.equal(await currentPart(), '身体');
  await cdp.key('3', 'Digit3', 51);
  assert.equal(await currentPart(), '后发');
  await cdp.key('1', 'Digit1', 49);
  assert.equal(await currentPart(), '脸');

  // 魔棒：点左侧红块（连续）= 40×40
  await cdp.key('w', 'KeyW', 87);
  assert.equal(await cdp.eval("document.querySelector('[data-le=\"tol\"]').value"), '32', '默认容差 32');
  await clickImage(40 / charW, 40 / charH);
  assert.equal(await selCount(), 1600, '连续：只选相连的左红块');
  assert.ok(await cdp.eval("document.getElementById('le-ants').getContext('2d').getImageData(0,0,document.getElementById('le-ants').width,document.getElementById('le-ants').height).data.some((v, i) => i % 4 === 3 && v > 0)"), '蚂蚁线画在叠加画布上');
  // Shift 加：右红块 → 3200；Alt 减：左红块 → 1600
  await clickImage(210 / charW, 40 / charH, 8);
  assert.equal(await selCount(), 3200, 'Shift 加入选区');
  await clickImage(40 / charW, 40 / charH, 1);
  assert.equal(await selCount(), 1600, 'Alt 从选区减去');
  // Shift+Alt 交集：与右块相交 = 不变；与左块相交 = 空
  await clickImage(210 / charW, 40 / charH, 9);
  assert.equal(await selCount(), 1600, 'Shift+Alt 交集（相同块）');
  await clickImage(40 / charW, 40 / charH, 9);
  assert.equal(await selCount(), 0, 'Shift+Alt 交集（不同块）= 空选区');
  // 不连续：取消勾选「连续」，点一个红块会选中两块
  await cdp.eval("document.querySelector('[data-le=\"contiguous\"]').click()");
  await clickImage(40 / charW, 40 / charH);
  assert.equal(await selCount(), 3200, '不连续：整图相似色（两个红块）');
  await cdp.eval("document.querySelector('[data-le=\"contiguous\"]').click()");
  // 容差：0 只选完全相同颜色，100 选满整张图
  await cdp.eval("{const s=document.querySelector('[data-le=\"tol\"]'); s.value='0'; s.dispatchEvent(new Event('input',{bubbles:true}));}");
  await clickImage(40 / charW, 40 / charH);
  assert.equal(await selCount(), 1600, '容差 0：只选完全相同颜色的相连块');
  await cdp.eval("{const s=document.querySelector('[data-le=\"tol\"]'); s.value='100'; s.dispatchEvent(new Event('input',{bubbles:true}));}");
  await clickImage(40 / charW, 40 / charH);
  assert.ok(await selCount() > 3200, `容差 100：选中范围明显变大（${await selCount()}）`);
  await cdp.eval("{const s=document.querySelector('[data-le=\"tol\"]'); s.value='32'; s.dispatchEvent(new Event('input',{bubbles:true}));}");
  // 反选 / 取消选择：⌘⇧I、⌘D
  await clickImage(40 / charW, 40 / charH);
  assert.equal(await selCount(), 1600);
  await cdp.key('i', 'KeyI', 73, 12);
  assert.equal(await selCount(), charW * charH - 1600, '⌘⇧I 反选');
  await cdp.key('d', 'KeyD', 68, 4);
  assert.equal(await selInfo(), '当前没有选区', '⌘D 取消选区');
  // 归入当前部位：魔棒选区 → 部位占比变大，且可撤销
  await cdp.key('1', 'Digit1', 49);
  await clickImage(210 / charW, 40 / charH);
  const beforeParts = await legendPercents();
  await clickIn('[data-action="le-commit-sel"]');
  await sleep(150);
  assert.notDeepEqual(await legendPercents(), beforeParts, '选区归入部位后占比变化');
  await cdp.key('z', 'KeyZ', 90, 4);
  await sleep(150);
  assert.deepEqual(await legendPercents(), beforeParts, '⌘Z 撤销归入');
  assert.deepEqual(cdp.errors, []);
});

test('N4 图层视图：真实双击进入、底部无图层面板、眼睛显隐、选层出翻修卡、重新对齐按内核能力出现、提取与撤销；统一风格不变量', { skip, timeout: 120_000 }, async () => {
  await openMaskEditor('n4');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'ready', 40_000);
  await cdp.key('Escape', 'Escape', 27);
  await stageClosed();
  // 真实双击图层组进入图层视图；不得在空白处多出画布节点
  const nodesBefore = await cdp.eval("document.querySelectorAll('.node').length");
  const card = await boxOf('.node.layers .node-card');
  await doubleClick(card.x + card.w / 2, card.y + card.h / 2);
  await layerViewOpen();
  assert.equal(await cdp.eval("document.querySelectorAll('.node').length"), nodesBefore, '双击没有新建节点');
  assert.equal(await cdp.eval("document.querySelectorAll('#prompt-bar .layer-row').length"), 0, '底部没有图层面板');
  // 眼睛显隐
  const eye = '#editor-panel .layer-row:nth-child(2) [data-action="layer-eye"]';
  assert.equal(await cdp.eval(`document.querySelector('${eye}').getAttribute('aria-pressed')`), 'true');
  await clickIn(eye);
  assert.equal(await cdp.eval(`document.querySelector('${eye}').getAttribute('aria-pressed')`), 'false');
  await clickIn(eye);
  // 选层 → 翻修卡
  await clickIn('#editor-panel .layer-row:nth-child(3) [data-action="layer-select"]');
  await cdp.until("document.querySelector('#editor-panel .layer-card')", 'layer card');
  const hasRealign = await cdp.eval("typeof CanvasRuntime.realignLayer==='function'");
  assert.equal(await cdp.eval("Boolean(document.querySelector('#editor-panel [data-action=\"layer-realign\"]'))"), hasRealign, '重新对齐按钮与内核能力一致');
  for (const action of ['layer-retry', 'layer-extract']) assert.ok(await cdp.eval(`Boolean(document.querySelector('#editor-panel [data-action="${action}"]'))`), action);
  assert.equal(await cdp.eval("document.documentElement.scrollWidth > innerWidth || document.getElementById('editor-panel').scrollWidth > document.getElementById('editor-panel').clientWidth"), false, '无横向滚动条');
  await cdp.key('Escape', 'Escape', 27);
  await stageClosed();
  // 统一风格：状态色只在 :root 定义一次，滚动区隐藏滚动条
  const css = await cdp.eval("[...document.styleSheets].flatMap((s) => [...s.cssRules]).map((r) => r.cssText).join('\\n')");
  const outsideRoot = css.split('\n').filter((rule) => !rule.startsWith(':root')).join('\n');
  for (const hex of ['#c0392b', '#e5484d', '#2f9e44']) assert.equal(outsideRoot.toLowerCase().includes(hex), false, `状态色 ${hex} 不得在 :root 之外硬编码`);
  assert.deepEqual(cdp.errors, []);
});

test('N6 真集成：自动重新对齐走真内核 R.realignLayer，0 次模型调用，指标更新，⌘Z 可撤销', { skip, timeout: 120_000 }, async () => {
  await openMaskEditor('n6');
  assert.equal(await cdp.eval("typeof CanvasRuntime.realignLayer"), 'function', '内核提供 realignLayer');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'ready', 40_000);
  // 「后发」是有填补区的层（自上而下第 3 行），有 rawDataUrl
  await clickIn('#editor-panel .layer-row:nth-child(3) [data-action="layer-select"]');
  await cdp.until("document.querySelector('#editor-panel [data-action=\"layer-realign\"]')", 'realign button');
  const calls = { partMaps: mock.partMaps, repaints: mock.repaints };
  const deltaBefore = await cdp.eval("document.querySelector('#editor-panel .layer-row:nth-child(3) .layer-delta')?.textContent || ''");
  const imageBefore = await cdp.eval("document.querySelector('#editor-panel .layer-row:nth-child(3) .layer-thumb img')?.src.length || 0");
  await clickIn('#editor-panel [data-action="layer-realign"]');
  await cdp.until("/已重新对齐/.test(document.getElementById('toast').textContent)", 'realigned toast', 20_000);
  assert.match(await toast(), /0 次模型调用/);
  const deltaAfter = await cdp.eval("document.querySelector('#editor-panel .layer-row:nth-child(3) .layer-delta')?.textContent || ''");
  const value = Number(/ΔE\s*([\d.]+)/.exec(deltaAfter)?.[1]);
  assert.ok(Number.isFinite(value), `重新对齐后该层有有限的 ΔE：${deltaAfter}（之前 ${deltaBefore}）`);
  assert.equal(mock.partMaps, calls.partMaps, '/generate 请求数不变');
  assert.equal(mock.repaints, calls.repaints, '/repaint 请求数不变');
  await sleep(300);
  const imageAfter = await cdp.eval("document.querySelector('#editor-panel .layer-row:nth-child(3) .layer-thumb img')?.src.length || 0");
  await cdp.key('z', 'KeyZ', 90, 4);
  await sleep(250);
  assert.equal(await cdp.eval("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length"), 4, '撤销后各层仍完成');
  assert.equal(mock.repaints, calls.repaints);
  assert.ok(imageBefore > 0 && imageAfter > 0);
  assert.deepEqual(cdp.errors, []);
});

test('N7 大图魔棒性能：1344×1776 点选到选区描边出现 < 800ms', { skip, timeout: 90_000 }, async () => {
  mock.mode = 'ok';
  mock.repaintMode = 'ok';
  mock.partMapMode = 'demon';
  try {
    await cdp.viewport(1440, 900);
    await cdp.open(`${origin}/n7/${characterSeed}`);
    await loadDemonNode();
    await clickIn('.node.ref.selected .toolbar [data-action="layer-split"]');
    await cdp.until("document.querySelector('#prompt-bar [data-split=\"instruction\"]')", 'split panel');
    await clickIn('#prompt-bar [data-action="split-submit"]');
    await editorOpen('蒙版');
    await sleep(500);
    await cdp.key('w', 'KeyW', 87);
    const box = await boxOf('.le-overlay');
    const x = box.x + box.w * 0.5, y = box.y + box.h * 0.35;
    await cdp.mouse('mouseMoved', x, y);
    const started = Date.now();
    await cdp.mouse('mousePressed', x, y);
    await cdp.mouse('mouseReleased', x, y);
    await cdp.until("(() => { const c = document.getElementById('le-ants'); return /\\d/.test(document.querySelector('[data-sel-info]')?.textContent || '') && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v, i) => i % 4 === 3 && v > 0); })()", 'wand selection outline', 5_000);
    const elapsed = Date.now() - started;
    console.log(`N7 wand 1344x1776 elapsed ${elapsed}ms`);
    assert.ok(elapsed < 800, `魔棒到描边 ${elapsed}ms`);
    assert.deepEqual(cdp.errors, []);
  } finally {
    mock.partMapMode = 'default';
  }
});

test('N8 评审修正：四个工具图标各不相同、相机四列等宽单一高亮带、编辑时画布节点层隐藏、手机工具条单行/部位在上/toast 不压工具条', { skip, timeout: 90_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/n8/${boardSeed}`);
  await selectNode('gen');
  await clickIn('#prompt-bar [data-action="camera-menu"]');
  await cdp.until("document.querySelectorAll('#popover .wheel').length===2 && document.querySelectorAll('#popover .dial').length===2", 'wheels');
  const cam = await cdp.eval(`(() => { const w = [...document.querySelectorAll('#popover .wheel-slot, #popover .dial-slot')].map((e) => Math.round(e.getBoundingClientRect().width));
    const pop = document.getElementById('popover').getBoundingClientRect();
    const bands = getComputedStyle(document.querySelector('#popover .wheel-row'), '::before');
    const slotBorders = [...document.querySelectorAll('#popover .wheel-slot, #popover .wheel')].some((e) => parseFloat(getComputedStyle(e).borderLeftWidth) > 0 || getComputedStyle(e, '::before').content !== 'none');
    const bandBox = { left: parseFloat(bands.left), right: parseFloat(bands.right), h: parseFloat(bands.height) };
    return { w, pop: pop.width, slotBorders, bandH: bandBox.h, truncated: [...document.querySelectorAll('#popover .wheel-item')].some((e) => getComputedStyle(e).textOverflow === 'ellipsis') }; })()`);
  assert.equal(new Set(cam.w).size, 1, `四列等宽：${cam.w}`);
  assert.ok(cam.pop >= 470 && cam.pop <= 500, `弹层约 480px：${cam.pop}`);
  assert.equal(cam.slotBorders, false, '各列没有自己的描边或高亮');
  assert.equal(cam.bandH, 32, '整个选择器只有一条 32px 高亮带');
  assert.equal(cam.truncated, false, '文字不用省略号截断');
  await cdp.key('Escape', 'Escape', 27);

  for (const [w, h] of [[1440, 900], [375, 812]]) {
    await openMaskEditor(`n8-${w}`, [1440, 900]);
    await cdp.viewport(w, h);
    await sleep(350);
    const icons = await cdp.eval("[...document.querySelectorAll('#es-toolbar .es-tool')].map((b) => b.querySelector('path').getAttribute('d'))");
    assert.equal(icons.length, 4);
    assert.equal(new Set(icons).size, 4, '四个工具图标各不相同');
    assert.equal(await cdp.eval("document.querySelector('#es-toolbar [data-value=\"wand\"]').getAttribute('aria-label')"), '魔棒 (W)');
    assert.equal(await cdp.eval("getComputedStyle(document.getElementById('stage')).visibility"), 'hidden', '编辑时画布节点层隐藏');
    const g = await cdp.eval(`(() => { const t = document.getElementById('es-toolbar'); const r = t.getBoundingClientRect(); const kids = [...t.children].map((c) => { const b = c.getBoundingClientRect(); return b.top + b.height / 2; });
      const body = document.getElementById('le-side'); const part = body.querySelector('.le-legend').getBoundingClientRect(); const opts = body.querySelector('.ep-sec').getBoundingClientRect();
      return { h: r.height, singleRow: Math.max(...kids) - Math.min(...kids) < 6, partsFirst: part.top < opts.top || innerWidth > 720 }; })()`);
    assert.equal(g.singleRow, true, `${w}: 工具条单行`);
    assert.equal(g.partsFirst, true, `${w}: 手机上部位列表在工具选项上方`);
  }
  // 375：完成拆分后的 toast 位置在工具条之下，选中层后翻修卡滚入可见
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'ready', 40_000);
  const toastTop = await cdp.eval("parseFloat(getComputedStyle(document.getElementById('toast')).top)");
  const barBottom = await cdp.eval("document.getElementById('es-toolbar').getBoundingClientRect().bottom");
  assert.ok(toastTop >= barBottom - 1, `toast(${toastTop}) 在工具条(${barBottom})之下`);
  await clickIn('#editor-panel .layer-row:nth-child(3) [data-action="layer-select"]');
  await cdp.until("document.querySelector('#editor-panel .layer-card')", 'card');
  await sleep(300);
  const vis = await cdp.eval("(() => { const c = document.querySelector('#editor-panel .layer-card').getBoundingClientRect(); const p = document.getElementById('le-side').getBoundingClientRect(); return c.top < p.bottom - 20 && c.bottom > p.top; })()");
  assert.equal(vis, true, '选中层后翻修卡自动滚入可见');
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('N5 第三轮截图：编辑模式 / 图层视图 / 相机滚轮（1440、768、375）', { skip: skip || (process.env.ROUND3_SHOTS ? false : '设置 ROUND3_SHOTS=1 才截图'), timeout: 180_000 }, async () => {
  const { writeFileSync } = await import('node:fs');
  const shot = async (name) => {
    await sleep(400);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(new URL(`./shots-round3/${name}.png`, import.meta.url), Buffer.from(data, 'base64'));
  };
  for (const [w, h] of [[1440, 900], [768, 1024], [375, 812]]) {
    await openMaskEditor(`shot${w}`, [w, h]);
    await shot(`edit-${w}`);
    await clickIn('#editor-panel [data-action="le-next"]');
    await editorOpen('填补区');
    await clickIn('#editor-panel [data-action="le-next"]');
    await editorOpen('拆分');
    await clickIn('#editor-panel [data-action="le-confirm"]');
    await layerViewOpen();
    await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'ready', 40_000);
    await clickIn('#editor-panel .layer-row:nth-child(2) [data-action="layer-select"]');
    await shot(`layers-${w}`);
    await cdp.open(`${origin}/camshot${w}/${boardSeed}`);
    await selectNode('gen');
    await clickIn('#prompt-bar [data-action="camera-menu"]');
    await cdp.until("document.querySelectorAll('#popover .wheel').length===2 && document.querySelectorAll('#popover .dial').length===2", 'wheels');
    await wheelOn('#popover .wheel-slot[data-key="body"] .wheel', 100);
    await shot(`camera-${w}`);
  }
});

// ---- 版本更新：只做前端，后端接口用 mock.update ----
const updateButton = "document.getElementById('update-button')";
const updateShown = `!${updateButton}.hidden`;
const openUpdatePage = async (name, mode, size = [1440, 900]) => {
  mock.update.mode = mode;
  mock.update.checks = [];
  await cdp.viewport(...size);
  await cdp.open(`${origin}/${name}/${boardSeed}`);
  await cdp.eval("localStorage.removeItem('update-dismissed:0.2.0')");
  cdp.errors = [];
};

test('V1 静默：无新版 / 不可用 / 未启用 / 404 都不出现按钮、不弹 toast、控制台无异常', { skip, timeout: 60_000 }, async () => {
  for (const mode of ['latest', 'unavailable', 'disabled', 'none']) {
    await openUpdatePage(`v1-${mode}`, mode);
    await cdp.until(`document.querySelector('meta[name="app-version"]').content===${JSON.stringify(readFileSync(resolve(work,'..','outputs','VERSION'),'utf8').trim())}`, 'version meta');
    if (mode !== 'none') await cdp.until(`true`, 'noop').then(() => sleep(3600));
    else await sleep(3600);
    assert.ok(mock.update.checks.length >= (mode === 'none' ? 0 : 1), `${mode} 已检查`);
    assert.equal(await cdp.eval(updateShown), false, mode);
    assert.equal(await cdp.eval("document.getElementById('toast').hidden"), true, `${mode} toast`);
    assert.deepEqual(cdp.errors, [], mode);
  }
});

test('V2 有新版：按钮 + 圆点；确认层纯文本 notes；稍后 24 小时内不再出现；手动检查仍可见', { skip, timeout: 60_000 }, async () => {
  await openUpdatePage('v2', 'new');
  await cdp.until(updateShown, 'update button', 8000);
  assert.equal(await cdp.eval(`${updateButton}.querySelector('.update-text').textContent`), '更新 v0.2.0');
  assert.equal(await cdp.eval(`${updateButton}.getAttribute('aria-label')`), '更新 v0.2.0');
  assert.equal(await cdp.eval(`!!${updateButton}.querySelector('.update-dot')`), true);
  assert.ok(mock.update.checks.every((url) => !url.includes('force')), '自动检查不带 force');
  await clickIn('#update-button');
  await cdp.until("document.getElementById('dialog').open && document.getElementById('dialog').classList.contains('update')", 'dialog');
  assert.match(await cdp.eval("document.querySelector('#dialog .dialog-head strong').textContent"), /发现新版本 v0\.2\.0（当前 v0\.1\.0）/);
  assert.equal(await cdp.eval("document.getElementById('update-notes').children.length"), 0, 'notes 不含任何元素');
  assert.ok((await cdp.eval("document.getElementById('update-notes').textContent")).includes('<img src=x onerror='));
  assert.equal(await cdp.eval('window.__pwned || 0'), 0);
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#update-actions button')].map((b) => b.textContent)"), ['更新', '稍后']);
  assert.deepEqual(await cdp.eval("(() => { const a = document.querySelector('#update-actions a'); return [a.textContent, a.rel, a.target, a.href]; })()"),
    ['在 GitHub 查看', 'noopener noreferrer', '_blank', 'https://github.com/owner/repo/releases/tag/v0.2.0']);
  // 非 github.com 的链接不渲染
  mock.update.url = 'https://evil.example/x';
  await clickIn('#update-actions [data-action="update-later"]');
  assert.equal(await cdp.eval(updateShown), false, '稍后后按钮消失');
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), false);
  assert.ok(await cdp.eval("Date.now() - Number(localStorage.getItem('update-dismissed:0.2.0')) < 5000"));
  await cdp.reload();
  await cdp.until(`true`).then(() => sleep(3800));
  assert.equal(await cdp.eval(updateShown), false, '24 小时内不再自动出现');
  // 手动检查：更多工具 → 检查更新
  await clickIn('[data-action="more-menu"]');
  assert.equal(await cdp.eval("document.querySelector('#popover [data-action=\"update-check\"] kbd').textContent"), 'v0.1.0');
  await clickIn('#popover [data-action="update-check"]');
  await cdp.until(updateShown, 'manual check shows button');
  assert.ok(mock.update.checks.at(-1).includes('force=1'));
  assert.match(await cdp.eval("document.getElementById('toast').textContent"), /发现新版本 v0\.2\.0/);
  await clickIn('#update-button');
  await cdp.until("document.getElementById('update-actions')", 'dialog again');
  assert.equal(await cdp.eval("document.querySelector('#update-actions a')"), null, '非 GitHub 链接不渲染');
  assert.deepEqual(cdp.errors, []);
  await cdp.eval("document.getElementById('dialog').close()");
});

test('V3 手动检查的反馈：已是最新 / 无法连接', { skip, timeout: 40_000 }, async () => {
  for (const [mode, text] of [['latest', /已是最新版本 v0\.1\.0/], ['unavailable', /无法连接 GitHub/], ['none', /无法连接 GitHub/]]) {
    await openUpdatePage(`v3-${mode}`, mode);
    await clickIn('[data-action="more-menu"]');
    await clickIn('#popover [data-action="update-check"]');
    await cdp.until(`document.getElementById('toast').hidden===false`, 'toast');
    assert.match(await cdp.eval("document.getElementById('toast').textContent"), text);
    assert.equal(await cdp.eval(updateShown), false);
  }
});

test('V4 更新：先保存草稿再 POST；失败显示中文错误与重试且旧版本仍在；成功后立即刷新', { skip, timeout: 60_000 }, async () => {
  await openUpdatePage('v4', 'new');
  mock.update.applyMode = 'fail';
  mock.update.applies = 0;
  await cdp.until(updateShown, 'update button', 8000);
  await cdp.eval(`window.__saveAtApply = null; const f = window.fetch; window.fetch = function (url, init) { if (String(url).includes('/api/update/apply')) window.__saveAtApply = document.getElementById('save-status').textContent; return f.apply(this, arguments); };`);
  await cdp.eval("document.querySelector('.node[data-node]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))").catch(() => {});
  await clickIn('#update-button');
  await cdp.until("document.getElementById('update-actions')", 'dialog');
  await clickIn('#update-actions [data-action="update-apply"]');
  await cdp.until("document.getElementById('update-message').textContent.includes('下载更新失败：网络中断')", 'error shown');
  assert.equal(mock.update.applies, 1);
  assert.equal(await cdp.eval('window.__saveAtApply'), '已保存到本机', 'POST 时草稿已保存');
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#update-actions button')].map((b) => b.textContent)"), ['重试', '稍后']);
  assert.equal(await cdp.eval(updateShown), true, '失败后顶栏按钮仍在');
  assert.equal(await cdp.eval("document.getElementById('update-progress').hidden"), true);
  // 重试成功
  mock.update.applyMode = 'ok';
  await clickIn('#update-actions [data-action="update-apply"]');
  await cdp.until("document.querySelector('#dialog .dialog-head strong').textContent.includes('已更新到 v0.2.0，刷新页面后生效')", 'done');
  assert.equal(mock.update.applies, 2);
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#update-actions button')].map((b) => b.textContent)"), ['立即刷新', '稍后刷新']);
  assert.equal(await cdp.eval(updateShown), false, '成功后顶栏按钮消失');
  await clickIn('#update-actions [data-action="close-dialog"]');
  assert.equal(await cdp.eval(updateShown), false);
  assert.deepEqual(cdp.errors, []);
});

test('V5 有任务进行时先提示；更新中按钮「更新中…」、Esc 不能关闭确认层', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'hang';
  await openUpdatePage('v5', 'new');
  mock.update.applyMode = 'hang';
  mock.update.applies = 0;
  await cdp.until(updateShown, 'update button', 8000);
  await clickIn('#prompt-bar [data-action="generate"]');
  await cdp.until('document.querySelectorAll(".node.output").length>0 && ' + String(mock.open.size >= 0), 'job started');
  await sleep(300);
  await clickIn('#update-button');
  await cdp.until("document.getElementById('update-actions')", 'dialog');
  await clickIn('#update-actions [data-action="update-apply"]');
  assert.ok(await cdp.eval("document.getElementById('update-message').textContent.includes('有任务进行中，更新会在刷新后中断，仍要继续？')"), '先提示');
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#update-actions button')].map((b) => b.textContent)"), ['仍要继续', '取消']);
  assert.equal(mock.update.applies, 0);
  await clickIn('#update-actions [data-action="update-apply-force"]');
  await cdp.until('mock' && "document.getElementById('update-button').querySelector('.update-text').textContent==='更新中…'", 'applying label');
  assert.equal(await cdp.eval(`${updateButton}.disabled`), true);
  assert.equal(await cdp.eval("document.getElementById('update-progress').hidden"), false);
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), true, 'Esc 前确认层开着');
  await cdp.key('Escape', 'Escape', 27);
  await sleep(150);
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), true, '更新中 Esc 不关闭');
  assert.equal(await cdp.eval("document.querySelector('#dialog [data-action=\"close-dialog\"]').disabled"), true);
  mock.update.release();
  await cdp.until("document.querySelector('#dialog .dialog-head strong').textContent.includes('已更新')", 'done');
  await cdp.key('Escape', 'Escape', 27);
  await cdp.until("!document.getElementById('dialog').open", 'Esc closes after done');
  for (const response of mock.open) response.destroy();
  mock.open.clear();
  mock.mode = 'ok';
  mock.update.applyMode = 'ok';
});

test('V6 窄屏只显示图标与圆点，仍有 aria-label；三档截图自查', { skip, timeout: 60_000 }, async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const dir = new URL('./shots-update/', import.meta.url);
  for (const [w, h] of [[1440, 900], [768, 1024], [375, 812]]) {
    await openUpdatePage(`v6-${w}`, 'new', [w, h]);
    await cdp.eval("localStorage.setItem('canvas-agent-open','0')");
    await cdp.reload();
    mock.update.checks = [];
    await cdp.until(updateShown, 'update button', 8000);
    const box = await boxOf('#update-button');
    const textShown = await cdp.eval(`getComputedStyle(${updateButton}.querySelector('.update-text')).display!=='none'`);
    assert.equal(textShown, w > 720, `${w} 文本显隐`);
    if (w <= 720) assert.ok(box.w <= 40, `窄屏宽度 ${box.w}`);
    assert.equal(await cdp.eval(`${updateButton}.getAttribute('aria-label')`), '更新 v0.2.0');
    assert.ok(box.r <= w, '按钮在屏内');
    if (process.env.UPDATE_SHOTS) {
      mkdirSync(dir, { recursive: true });
      const shot = async (name) => { await sleep(300); const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(new URL(name, dir), Buffer.from(data, 'base64')); };
      await shot(`topbar-${w}.png`);
      await clickIn('#update-button');
      await cdp.until("document.getElementById('update-actions')", 'dialog');
      await shot(`dialog-${w}.png`);
      await clickIn('#update-actions [data-action="update-later"]');
    }
    assert.deepEqual(cdp.errors, []);
  }
  await cdp.viewport(1440, 900);
});

// ---- 图像识别卡片：结果直接显示在卡片里（不再自动新增文本卡），滚轮 / 触屏滚文字，双击放大 ----
const longVision = (tag) => Array.from({ length: 60 }, (_, index) => `${tag}第${index + 1}段：画面中央是一位站在雨夜站台的少女，霓虹灯在积水里拉出长长的倒影。`).join('\n') + `\n【${tag}结尾标记】`;
const zoomValue = () => cdp.eval("parseInt(document.getElementById('zoom-value').textContent)");
const wheelAt = async (x, y, deltaY) => { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY }); await sleep(260); };
const visionCard = '.node.vision .vision-result';

// 参考图 → 右键「连接图像识别」，得到连好线的识别节点。
async function boardWithVision(tag) {
  mock.describeMode = 'ok';
  mock.describeText = longVision('甲');
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/${tag}/${boardSeed}`);
  await cdp.eval(`(() => { const card = document.querySelector('.node.ref'); const b = card.getBoundingClientRect();
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 20 })); })()`);
  await cdp.until("document.querySelector('[data-action=\"new-vision-from\"]')", 'vision menu row');
  await cdp.eval("document.querySelector('[data-action=\"new-vision-from\"]').click()");
  await cdp.until("document.querySelector('.node.vision')", 'vision node');
  await sleep(150);
}
const runVision = async (expectText) => {
  await cdp.eval("document.querySelector('.node.vision [data-action=\"describe-image\"]').click()");
  await cdp.until(`document.querySelector('${visionCard}')?.textContent.includes(${JSON.stringify(expectText)})`, 'recognised text in card', 8000);
  await sleep(120);
};

test('S1 弹簧切换：卡片打开会冲过终点再弹回；右键卡片换成精修时从原位接着弹；减弱动态效果时直接到位', { skip, timeout: 60_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/s1/${characterSeed}`);
  await cdp.until("document.querySelector('.node.ref')", 'ref node');
  const trace = (action, id = 'popover') => cdp.eval(`(async () => {
    const card = document.getElementById('${id}'), out = [], start = performance.now();
    ${action};
    while (performance.now() - start < 900) {
      const box = card.getBoundingClientRect();
      out.push({ x: box.left, w: box.width, h: box.height });
      await new Promise(requestAnimationFrame);
    }
    return { out, running: card.getAnimations({ subtree: true }).filter((item) => Number.isFinite(item.effect.getComputedTiming().endTime)).length };
  })()`);
  const close = async () => { await cdp.eval("document.querySelector('#popover [data-action=menu-close]').click()"); await sleep(350); };
  const context = "document.querySelector('.node.ref .node-card').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))";
  const sheet = "document.querySelector('[data-action=more-menu]').click(); document.querySelector('#popover [data-action=settings]').click()";

  const opened = await trace(sheet, 'dialog');
  const end = opened.out.at(-1).x;
  assert.ok(opened.out[0].x > end + 30, '设置从右侧滑入');
  assert.ok(Math.min(...opened.out.map((item) => item.x)) < end - 1.5, '冲过终点再弹回');
  assert.equal(opened.running, 0, '动画会停下');
  await cdp.eval("document.getElementById('dialog').close()");
  await sleep(350);

  const node = await trace(context);
  const swapped = await trace("document.querySelector('#popover [data-action=artcoach-open]').click()");
  assert.ok(Math.abs(swapped.out[0].x - node.out.at(-1).x) < 12, '新卡片从旧卡片的位置出发');
  assert.ok(Math.abs(swapped.out[0].h - node.out.at(-1).h) < 24, '新卡片从旧卡片的高度出发');
  assert.ok(Math.abs(swapped.out.at(-1).x - node.out.at(-1).x) > 40, '弹到节点旁边');
  await close();

  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    const still = await trace(sheet, 'dialog');
    assert.ok(still.out.every((item) => Math.abs(item.x - end) < 0.6), '减弱动态效果时没有位移');
    await cdp.eval("document.getElementById('dialog').close()");
  } finally {
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  }
});

test('W1 图像识别：结果显示在原卡片、不新增文本卡；正文滚轮只滚文字；双击放大；输出为文本节点；已有下游同步；刷新后兼容', { skip, timeout: 90_000 }, async () => {
  await boardWithVision('w1');
  const nodes = await nodeCount();
  const graphCount = await cdp.eval("document.getElementById('graph-count').textContent");
  assert.equal(await cdp.eval("document.querySelector('.node.vision .vision-result').textContent.includes('识别')"), true, '识别前有占位说明');
  assert.equal(await cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]')"), null, '没有结果时不显示输出按钮');

  // 识别中状态
  mock.describeMode = 'hang';
  mock.describeRelease = null;
  await cdp.eval("document.querySelector('.node.vision [data-action=\"describe-image\"]').click()");
  await cdp.until("document.querySelector('.node.vision .vision-status')?.textContent.includes('识别中')", 'running status');
  assert.equal(await cdp.eval("document.querySelector('.node.vision [data-action=\"describe-image\"]').disabled"), true);
  for (let attempt = 0; attempt < 100 && !mock.describeRelease; attempt++) await sleep(40);
  mock.describeMode = 'ok';
  mock.describeRelease();
  await cdp.until(`document.querySelector('${visionCard}').textContent.includes('甲结尾标记')`, 'result in card', 8000);
  await sleep(150);

  // 1) 不新增卡片，结果在原卡片里（超过 700 字也完整）
  assert.equal(await nodeCount(), nodes, '识别后节点总数不变');
  assert.equal(await cdp.eval("document.getElementById('graph-count').textContent"), graphCount, '连线数不变');
  assert.equal(await cdp.eval("document.querySelectorAll('.node.text').length"), 0, '没有自动生成文本卡');
  assert.ok((await toast()).includes('已显示在卡片中'), await toast());
  const full = longVision('甲');
  assert.ok(full.length > 700);
  assert.equal(await cdp.eval(`document.querySelector('${visionCard}').textContent`), full, '卡片里是全文，没有被截成 700 字');

  // 2) 卡片尺寸：宽 312，高不超过 300，正文约 8–10 行，可滚动到底
  const card = await rectOf('.node.vision .node-card');
  assert.ok(card.width >= 300 && card.width <= 320 && card.height <= 300, `${card.width}×${card.height}`);
  const metrics = await cdp.eval(`(() => { const e = document.querySelector('${visionCard}'); const style = getComputedStyle(e);
    return { client: e.clientHeight, scroll: e.scrollHeight, line: parseFloat(style.lineHeight), overflow: style.overflowY, bar: style.scrollbarWidth }; })()`);
  assert.ok(metrics.scroll > metrics.client * 2, '文字明显多于可视区');
  assert.ok(metrics.client / metrics.line >= 8 && metrics.client / metrics.line <= 11, `可见行数 ${metrics.client / metrics.line}`);
  assert.equal(metrics.overflow, 'auto');
  assert.equal(metrics.bar, 'none', '滚动条隐藏');
  assert.match(await cdp.eval(`getComputedStyle(document.querySelector('${visionCard}')).maskImage`), /linear-gradient/, '顶/底渐隐');
  assert.equal(await cdp.eval(`document.querySelector('${visionCard}').style.getPropertyValue('--fade-top')`), '0px', '顶部时无顶部渐隐');
  assert.equal(await cdp.eval(`document.querySelector('${visionCard}').style.getPropertyValue('--fade-bottom')`), '22px', '有底部渐隐提示');

  // 3) 滚轮：滚文字，画布缩放不变；到头也不冒泡成缩放
  const box = await rectOf(visionCard);
  const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
  const zoom0 = await zoomValue();
  await wheelAt(cx, cy, 160);
  const top1 = await cdp.eval(`document.querySelector('${visionCard}').scrollTop`);
  assert.ok(top1 > 40, `滚轮滚动了文字 (${top1})`);
  assert.equal(await zoomValue(), zoom0, '滚文字时画布缩放比例不变');
  assert.equal(await cdp.eval(`document.querySelector('${visionCard}').style.getPropertyValue('--fade-top')`), '22px', '滚动后出现顶部渐隐');
  for (let i = 0; i < 12; i++) await wheelAt(cx, cy, 600);
  const end = await cdp.eval(`(() => { const e = document.querySelector('${visionCard}'); return e.scrollTop + e.clientHeight >= e.scrollHeight - 1; })()`);
  assert.equal(end, true, '能滚到末尾');
  await wheelAt(cx, cy, 600);
  assert.equal(await zoomValue(), zoom0, '滚到头后继续滚也不缩放画布');
  assert.equal(await cdp.eval(`document.querySelector('${visionCard}').style.getPropertyValue('--fade-bottom')`), '0px', '到底后无底部渐隐');
  // 前面的测试可能留着 Agent 面板，先找一个确实是空白画布的位置。
  const blank = await cdp.eval("(() => { for (let y = 780; y > 80; y -= 40) for (let x = 1400; x > 40; x -= 40) { const e = document.elementFromPoint(x, y); if (e?.id === 'canvas') return [x, y]; } return null; })()");
  assert.ok(blank, '找到空白画布');
  await wheelAt(...blank, -240);
  assert.notEqual(await zoomValue(), zoom0, '在空白画布上滚轮仍然缩放');
  await cdp.eval("document.getElementById('zoom-slider').value = 100; document.getElementById('zoom-slider').dispatchEvent(new Event('input', { bubbles: true }))");
  await sleep(200);

  // 4) 双击放大：全文、可选中、复制 / 重新识别 / 关闭，Esc 关闭
  const body = await rectOf('.node.vision .node-card');
  await doubleClick(body.left + body.width / 2, body.top + 40);
  await cdp.until("document.getElementById('dialog').open || document.querySelector('dialog')?.open", 'zoom dialog');
  assert.equal(await cdp.eval("document.querySelector('dialog .vision-full').textContent"), full, '放大层含全文');
  assert.equal(await cdp.eval("getComputedStyle(document.querySelector('dialog .vision-full')).userSelect"), 'text', '文字可选中');
  const labels = await cdp.eval("[...document.querySelectorAll('dialog .dialog-body button')].map((b) => b.textContent.trim())");
  assert.deepEqual(labels, ['复制', '重新识别', '关闭']);
  assert.equal(await cdp.eval("(() => { const e = document.querySelector('dialog .vision-full'); return e.scrollHeight > e.clientHeight; })()"), true, '放大层可滚动');
  await cdp.eval("document.querySelector('dialog [data-action=\"vision-copy\"]').click()");
  await cdp.until("document.getElementById('toast') && !document.getElementById('toast').hidden && document.getElementById('toast').textContent.includes('已复制')", 'copy toast');
  await cdp.key('Escape', 'Escape', 27);
  await sleep(120);
  assert.equal(await cdp.eval("document.querySelector('dialog').open"), false, 'Esc 关闭放大层');
  // 关闭按钮
  await doubleClick(body.left + body.width / 2, body.top + 40);
  await cdp.until("document.querySelector('dialog')?.open", 'zoom dialog again');
  await cdp.eval("document.querySelector('dialog .dialog-body [data-action=\"close-dialog\"]').click()");
  assert.equal(await cdp.eval("document.querySelector('dialog').open"), false, '关闭按钮');
  // 放大层里「重新识别」：识别完成后放大层内容同步
  await doubleClick(body.left + body.width / 2, body.top + 40);
  await cdp.until("document.querySelector('dialog')?.open", 'zoom dialog third');
  mock.describeText = longVision('乙');
  await cdp.eval("document.querySelector('dialog [data-action=\"describe-image\"]').click()");
  await cdp.until("document.querySelector('dialog .vision-full')?.textContent.includes('乙结尾标记')", 'dialog refreshed', 8000);
  await cdp.key('Escape', 'Escape', 27);
  await sleep(100);
  assert.equal(await nodeCount(), nodes, '重新识别仍不新增卡片');

  // 5) 输出为文本节点：创建并连线，选中；按钮变为「定位到文本节点」
  const outputLabel = () => cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]').textContent.trim()");
  assert.equal(await outputLabel(), '输出为文本节点');
  await cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]').click()");
  await cdp.until("document.querySelector('.node.text')", 'text node');
  await sleep(150);
  assert.equal(await nodeCount(), nodes + 1);
  assert.equal(await cdp.eval("document.getElementById('graph-count').textContent"), graphCount.replace(/\d+ 节点 · (\d+) 连线/, (_all, edges) => `${nodes + 1} 节点 · ${Number(edges) + 1} 连线`));
  assert.equal(await cdp.eval("document.querySelector('.node.text').classList.contains('selected')"), true, '创建后选中文本节点');
  assert.ok((await cdp.eval("document.querySelector('.node.text .note-preview').textContent")).includes('乙结尾标记'), '文本卡里是识别全文');
  assert.equal(await outputLabel(), '定位到文本节点');
  // 再点一次只定位，不重复创建
  await selectNode('vision');
  await cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]').click()");
  await sleep(150);
  assert.equal(await nodeCount(), nodes + 1, '不重复创建');
  assert.equal(await cdp.eval("document.querySelector('.node.text').classList.contains('selected')"), true, '定位到文本节点');

  // 6) 已有下游文本节点：重新识别后文本卡被同步更新，仍不新增卡片
  mock.describeText = longVision('丙');
  await selectNode('vision');
  await runVision('丙结尾标记');
  await cdp.until("document.querySelector('.node.text .note-preview').textContent.includes('丙结尾标记')", 'downstream text synced');
  assert.ok(!(await cdp.eval("document.querySelector('.node.text .note-preview').textContent")).includes('乙结尾标记'), '旧内容已被替换');
  assert.equal(await nodeCount(), nodes + 1);
  assert.ok((await toast()).includes('同步到文本节点'), await toast());

  // 7) 文本节点正文同样可滚动，滚轮不缩放
  const textBox = await rectOf('.node.text .note-preview');
  const scrollInfo = await cdp.eval("(() => { const e = document.querySelector('.node.text .note-preview'); return { over: e.scrollHeight > e.clientHeight, scroll: e.scrollHeight, text: e.textContent.length }; })()");
  assert.equal(scrollInfo.over, true, '文本卡正文可滚动');
  assert.ok(scrollInfo.text > 700, '文本卡不再截断 700 字');
  await wheelAt(textBox.left + textBox.width / 2, textBox.top + textBox.height / 2, 200);
  assert.ok(await cdp.eval("document.querySelector('.node.text .note-preview').scrollTop") > 40, '文本卡滚轮滚文字');
  assert.equal(await zoomValue(), 100, '文本卡滚轮不缩放画布');

  // 8) 老存档：刷新后（识别节点 + 下游文本节点 + 已有结果）照常载入，无报错
  await cdp.reload();
  await cdp.until("document.querySelectorAll('.node').length === " + (nodes + 1), 'reloaded');
  assert.equal(await cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]').textContent.trim()"), '定位到文本节点');
  assert.ok((await cdp.eval(`document.querySelector('${visionCard}').textContent`)).includes('丙结尾标记'));
  assert.deepEqual(cdp.errors, []);
});

test('W2 图像识别失败显示错误与重试；触屏在正文区上下滑动滚文字而不拖画布', { skip, timeout: 60_000 }, async () => {
  await boardWithVision('w2');
  mock.describeMode = 'fail';
  await cdp.eval("document.querySelector('.node.vision [data-action=\"describe-image\"]').click()");
  await cdp.until("document.querySelector('.node.vision .vision-status')?.textContent.includes('识别服务暂时不可用')", 'error status', 8000);
  assert.equal(await cdp.eval("document.querySelector('.node.vision [data-action=\"describe-image\"]').disabled"), false, '失败后可重试');
  mock.describeMode = 'ok';
  mock.describeText = longVision('触');
  await runVision('触结尾标记');
  assert.equal(await cdp.eval("document.querySelector('.node.vision .vision-status').textContent.includes('识别服务')"), false, '重试成功后错误消失');

  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  try {
    const box = await rectOf(visionCard);
    const x = box.left + box.width / 2;
    const nodeBefore = await cdp.eval("document.querySelector('.node.vision').style.left + '/' + document.querySelector('.node.vision').style.top");
    const zoom0 = await zoomValue();
    await cdp.touch('touchStart', [x, box.top + box.height - 20]);
    for (let step = 1; step <= 6; step++) {
      await cdp.touch('touchMove', [x, box.top + box.height - 20 - step * 22]);
      await sleep(40);
    }
    await cdp.touch('touchEnd');
    await sleep(150);
    assert.ok(await cdp.eval(`document.querySelector('${visionCard}').scrollTop`) > 60, '触屏上滑滚动了文字');
    assert.equal(await cdp.eval("document.querySelector('.node.vision').style.left + '/' + document.querySelector('.node.vision').style.top"), nodeBefore, '卡片没有被拖动');
    assert.equal(await zoomValue(), zoom0);
  } finally {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
  assert.deepEqual(cdp.errors, []);
});

test('W3 老存档：已有识别节点 + 下游文本节点（自动创建时代的图）载入后不报错，重新识别仍同步文本卡', { skip, timeout: 60_000 }, async () => {
  await boardWithVision('w3');
  // 用旧流程的结果搭出老存档：识别后点输出，再刷新（草稿即老存档形态）。
  await runVision('甲结尾标记');
  await cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]').click()");
  await cdp.until("document.querySelector('.node.text')", 'text node');
  await cdp.reload();
  await cdp.until("document.querySelectorAll('.node').length === 4", 'reloaded');
  assert.deepEqual(cdp.errors, []);
  mock.describeText = longVision('丁');
  await selectNode('vision');
  await runVision('丁结尾标记');
  assert.ok((await cdp.eval("document.querySelector('.node.text .note-preview').textContent")).includes('丁结尾标记'));
  assert.equal(await nodeCount(), 4);
  assert.deepEqual(cdp.errors, []);
});

test('W4 三档截图自查（VISION_SHOTS=1）', { skip: skip || (process.env.VISION_SHOTS ? false : '设置 VISION_SHOTS=1 才截图'), timeout: 120_000 }, async () => {
  const dir = resolve(work, 'shots-vision');
  mkdirSync(dir, { recursive: true });
  for (const [w, h] of [[1440, 900], [768, 1024], [375, 812]]) {
    await boardWithVision(`w4-${w}`);
    await cdp.viewport(w, h);
    await sleep(300);
    await runVision('甲结尾标记');
    await cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]').click()");
    await sleep(500);
    await cdp.eval("document.querySelector('.node.vision .vision-result').scrollTop = 120");
    await sleep(300);
    const shot = async (name) => { await sleep(250); const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(resolve(dir, name), Buffer.from(data, 'base64')); };
    await shot(`card-${w}.png`);
    // 窄屏时卡片可能在提示栏后面：截图只关心放大层本身，直接派发 dblclick。
    await cdp.eval("(() => { const card = document.querySelector('.node.vision .node-card'); const b = card.getBoundingClientRect(); card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: b.left + 30, clientY: b.top + 30 })); })()");
    await cdp.until("document.querySelector('dialog')?.open", 'zoom dialog');
    await shot(`dialog-${w}.png`);
    await cdp.key('Escape', 'Escape', 27);
  }
  await cdp.viewport(1440, 900);
});

test('Agent panel: connecting a recognition to a generator goes through its text output (reused), other bad wires explain why', { skip, timeout: 40_000 }, async () => {
  await boardWithVision('agent-bridge');
  await runVision('甲结尾标记');
  if (!(await cdp.eval(visible('#agent-panel')))) await cdp.eval("document.querySelector('[data-action=\"agent-toggle\"]').click()");
  await cdp.until(visible('#agent-panel'), 'agent panel');
  mock.agentActions = (body) => {
    const vision = body.canvas.nodes.find((node) => node.type === 'vision');
    const gen = body.canvas.nodes.find((node) => node.type === 'generate');
    const ref = body.canvas.nodes.find((node) => node.type === 'reference');
    return [
      { type: 'connect', sourceId: vision.id, targetId: gen.id, role: null },
      { type: 'connect', sourceId: vision.id, targetId: gen.id, role: null },
      { type: 'connect', sourceId: gen.id, targetId: ref.id, role: null },
    ];
  };
  const replies = await cdp.eval("document.querySelectorAll('#agent-panel .msg.bot:not(.pending)').length");
  await cdp.eval("(() => { const field = document.getElementById('agent-input'); field.value = '把识别结果接到生图'; document.getElementById('agent-send').click(); })()");
  await cdp.until(`document.querySelectorAll('#agent-panel .msg.bot:not(.pending)').length > ${replies}`, 'reply');
  await sleep(150);
  const texts = await cdp.eval("[...document.querySelectorAll('.node.text')].length");
  assert.equal(texts, 1, 'one text output, reused by the second connect');
  const states = await cdp.eval("[...[...document.querySelectorAll('#agent-panel .msg.bot')].at(-1).querySelectorAll('.agent-action')].map((card) => card.textContent)");
  assert.equal(states.filter((text) => /失败/.test(text)).length, 1, 'only the generate → reference wire fails');
  assert.match(states.at(-1), /不能连到.*：/, 'the failure says why');
  if (!(await cdp.eval("document.querySelector('.node.vision [data-action=\"vision-output\"]')?.textContent.includes('定位')"))) assert.fail('the recognition now has its text output');
  mock.agentActions = null;
  assert.deepEqual(cdp.errors, []);
});

test('image preview: wheel zooms around the pointer, drag pans when zoomed, double click and 适应 reset', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/preview-zoom/${boardSeed}`);
  await cdp.eval("document.querySelector('.node.ref [data-action=\"preview\"]').click()");
  await cdp.until("document.querySelector('dialog.preview .zoom-stage img')?.complete", 'preview image');
  const box = await cdp.eval("(() => { const b = document.querySelector('.zoom-stage').getBoundingClientRect(); return {x: b.left + b.width * 0.3, y: b.top + b.height * 0.3, w: b.width, h: b.height}; })()");
  const scale = () => cdp.eval("Math.round(document.querySelector('.zoom-stage').zoomView.scale * 1000) / 1000");
  const shift = () => cdp.eval("[parseFloat(document.querySelector('.zoom-stage img').style.left), parseFloat(document.querySelector('.zoom-stage img').style.top)]");
  // Sharpness: zooming changes the image's layout size (re-sampled from source pixels), never a CSS transform of a small bitmap.
  const sized = () => cdp.eval("(() => { const img = document.querySelector('.zoom-stage img'); const st = document.querySelector('.zoom-stage').getBoundingClientRect(); return [getComputedStyle(img).transform, Math.round(img.getBoundingClientRect().width / st.width * 100) / 100]; })()");
  assert.equal(await scale(), 1);
  assert.equal(await cdp.eval("document.querySelector('.zoom-fit').hidden"), true);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: -400 });
  await sleep(120);
  const zoomed = await scale();
  assert.ok(zoomed > 1.8, `wheel up zooms in (${zoomed})`);
  const [transform, ratio] = await sized();
  assert.equal(transform, 'none', 'no CSS transform scaling (it blurs)');
  assert.ok(Math.abs(ratio - zoomed) < 0.02, 'the image is laid out at the zoomed size');
  assert.equal(await cdp.eval("document.querySelector('.zoom-fit').hidden"), false, '适应 shows when zoomed');
  assert.match(await cdp.eval("document.querySelector('.zoom-level').textContent"), /^\d+%$/);
  // The point under the cursor stays put.
  const [ex, ey] = await shift();
  const left = await cdp.eval("document.querySelector('.zoom-stage').getBoundingClientRect().left");
  const top = await cdp.eval("document.querySelector('.zoom-stage').getBoundingClientRect().top");
  assert.ok(Math.abs((box.x - left - ex) / zoomed - (box.x - left)) < 1.5 && Math.abs((box.y - top - ey) / zoomed - (box.y - top)) < 1.5, 'zoom is centred on the pointer');
  // Drag pans.
  await cdp.mouse('mousePressed', box.x, box.y);
  await cdp.mouse('mouseMoved', box.x + 60, box.y + 40, { buttons: 1 });
  await cdp.mouse('mouseReleased', box.x + 60, box.y + 40);
  const [px, py] = await shift();
  assert.ok(Math.abs(px - ex - 60) < 2 && Math.abs(py - ey - 40) < 2, 'drag pans the image');
  assert.equal(await cdp.eval("document.querySelector('dialog.preview').open"), true, 'dragging does not close the preview');
  await cdp.eval("document.querySelector('.zoom-fit').click()");
  assert.equal(await scale(), 1, '适应 resets');
  await cdp.eval(`document.querySelector('.zoom-stage').dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true, clientX: ${box.x}, clientY: ${box.y}}))`);
  assert.equal(await scale(), await cdp.eval("(() => { const img = document.querySelector('.zoom-stage img'), st = document.querySelector('.zoom-stage').getBoundingClientRect(); const fit = Math.min(st.width / img.naturalWidth, st.height / img.naturalHeight); return Math.round(Math.min(Math.max(2, 8 / fit), Math.max(2, 1 / fit)) * 1000) / 1000; })()"), 'double click zooms to native pixels (at least 2x)');
  await cdp.eval(`document.querySelector('.zoom-stage').dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true, clientX: ${box.x}, clientY: ${box.y}}))`);
  assert.equal(await scale(), 1, 'double click again fits');
  // Zooming out never goes below fit and never leaves a gap.
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: 800 });
  await sleep(80);
  assert.equal(await scale(), 1);
  assert.deepEqual(await shift(), [0, 0]);
  await cdp.eval("document.querySelector('[data-action=\"close-dialog\"]').click()");
  assert.deepEqual(cdp.errors, []);
});

test('Agent panel: free-text wire roles from the Agent map to a valid reference role when wiring an image into a generator', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/agent-role/${boardSeed}`);
  if (!(await cdp.eval(visible('#agent-panel')))) await cdp.eval("document.querySelector('[data-action=\"agent-toggle\"]').click()");
  await cdp.until(visible('#agent-panel'), 'agent panel');
  mock.agentActions = (body) => {
    const ref = body.canvas.nodes.find((node) => node.type === 'reference');
    return [
      { type: 'create-generate', ref: '$1', name: '新生图', prompt: '测试', ratio: null, resolution: null, referenceIds: null, x: null, y: null },
      { type: 'connect', sourceId: ref.id, targetId: '$1', role: '角色：画风、光影与比例说明' },
      { type: 'create-generate', ref: '$2', name: '新生图二', prompt: '测试', ratio: null, resolution: null, referenceIds: null, x: null, y: null },
      { type: 'connect', sourceId: ref.id, targetId: '$2', role: '这张图的笔触和上色' },
      { type: 'create-generate', ref: '$3', name: '新生图三', prompt: '测试', ratio: null, resolution: null, referenceIds: null, x: null, y: null },
      { type: 'connect', sourceId: ref.id, targetId: '$3', role: '随便看看' },
    ];
  };
  const replies = await cdp.eval("document.querySelectorAll('#agent-panel .msg.bot:not(.pending)').length");
  await cdp.eval("(() => { document.getElementById('agent-input').value = '连一下'; document.getElementById('agent-send').click(); })()");
  await cdp.until(`document.querySelectorAll('#agent-panel .msg.bot:not(.pending)').length > ${replies}`, 'reply');
  await sleep(150);
  const states = await cdp.eval("[...[...document.querySelectorAll('#agent-panel .msg.bot')].at(-1).querySelectorAll('.agent-action')].map((card) => card.textContent)");
  assert.equal(states.filter((text) => /失败/.test(text)).length, 0, states.join(' | '));
  mock.agentActions = null;
  assert.deepEqual(cdp.errors, []);
});

function grayFlowPng(width,height,sample) {
  const rows=Buffer.alloc((width+1)*height);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) rows[y*(width+1)+x+1]=sample(x,y);
  const chunk=(type,data) => {
    const output=Buffer.alloc(data.length+12);
    output.writeUInt32BE(data.length);
    output.write(type,4);
    data.copy(output,8);
    output.writeUInt32BE(crc32(output.subarray(4,-4)),output.length-4);
    return output;
  };
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  header[8]=8;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

const flowTestUrl=(buffer) => 'data:image/png;base64,' + buffer.toString('base64');

function flowTestCharacter() {
  const pixels=Buffer.alloc(charW*charH*4,255);
  const labels=new Uint8Array(charW*charH);
  const rect=(x0,y0,x1,y1,color,label) => {
    for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) {
      const i=y*charW+x;
      pixels.set([...color,255],i*4);
      labels[i]=label;
    }
  };
  rect(35,68,89,168,[111,76,57],11);
  rect(167,68,220,168,[111,76,57],12);
  rect(88,100,168,249,[80,68,94],7);
  rect(101,45,154,92,[236,190,160],9);
  rect(101,249,119,337,[83,78,89],2);
  rect(137,249,155,339,[83,78,89],3);
  return {image:flowTestUrl(encodePng(charW,charH,pixels)),labels:flowTestUrl(grayFlowPng(charW,charH,(x,y) => labels[y*charW+x]))};
}

for (const width of [375,768,1440]) test('画风迁移完整流程 · ' + width + ' 像素', { skip }, async () => {
  const narrow=width===375;
  const count=mock.requests;
  const repaintCount=mock.repaints;
  const start=seedHash({title:'回归流程 '+width,fields:{subject:'空白'}});
  const {image,labels}=flowTestCharacter();
  const mask=flowTestUrl(grayFlowPng(charW,charH,(x,y) => x>=80 && x<100 && y>=220 && y<240 ? 128 : 0));
  const click=(selector) => cdp.eval('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const control=(name) => '#dialog[open].flow-dialog .flow-editor:enabled [data-flow-control="' + name + '"]:enabled';
  const exists=(selector) => '!!document.querySelector(' + JSON.stringify(selector) + ')';
  const wait=(selector) => cdp.until(exists(selector),selector);
  const heading=(title) => "document.querySelector('#dialog[open] .dialog-head strong')?.textContent===" + JSON.stringify(title);
  const fill=async (selector,value) => cdp.eval(`(() => {
    const input=document.querySelector(${JSON.stringify(selector)});
    input.value=${JSON.stringify(value)};
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const file=async (selector,name,url,event='change') => {
    await wait(selector);
    await cdp.eval(`(async () => {
      const blob=await (await fetch(${JSON.stringify(url)})).blob();
      const data=new DataTransfer();
      data.items.add(new File([blob],${JSON.stringify(name)},{type:'image/png'}));
      const target=document.querySelector(${JSON.stringify(selector)});
      if (!target) throw new Error('导入入口已离开当前页面：' + ${JSON.stringify(selector)});
      if (${JSON.stringify(event)}==='drop') target.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,clientX:150,clientY:180}));
      else {target.files=data.files;target.dispatchEvent(new Event('change',{bubbles:true}));}
    })()`);
  };
  // 换步骤时内容会弹入：等有终点的动画都停下再量。
  const fileVisible=(name) => cdp.eval(`(async () => {
    await Promise.allSettled(document.querySelector('#dialog').getAnimations({subtree:true}).filter((item) => Number.isFinite(item.effect.getComputedTiming().endTime)).map((item) => item.finished));
    const input=document.querySelector(${JSON.stringify(control(name))});
    if (!input) return false;
    const rect=input.getBoundingClientRect();
    return rect.width>24 && rect.height>0 && rect.left>=0 && rect.right<=innerWidth &&
      rect.top>=0 && rect.bottom<=innerHeight &&
      document.elementFromPoint(rect.left+12,rect.top+rect.height/2)===input;
  })()`);
  const cards={layers:'.node.layers.is-restyle-flow',proportion:'.node[aria-label^="比例调整"]',flat:'.node[aria-label^="平涂设计图"]',
    generate:'.node.gen.is-restyle-flow',candidate:'.node.output.is-restyle-flow'};
  const ready=(title,name,hasCanvas=true) => cdp.until(`(() => {
    if (!(${heading(title)}) || !(${exists(control(name))})) return false;
    const canvas=document.querySelector('#dialog .flow-stage canvas');
    return ${!hasCanvas} || (canvas?.width===${charW} && canvas.height===${charH});
  })()`,title + ' · ' + name + ' 就绪');
  const open=async (card,title,name,hasCanvas=true) => {
    await click(card + ' [data-action="flow-open"]');
    await ready(title,name,hasCanvas);
  };
  // 窗口从右侧滑入：等动画停下再量最终位置。
  const fits=() => cdp.eval(`(async () => { const dialog=document.querySelector('#dialog'); await Promise.allSettled(dialog.getAnimations().map((item) => item.finished)); const box=dialog.getBoundingClientRect(); return box.left>=0 && box.right<=innerWidth+1; })()`);
  const confirm=async (title,accept=true) => {
    const ok='#dialog[open] [data-action="confirm-ok"]:enabled';
    await cdp.until(`(${heading(title)}) && ${exists(ok)}`,'确认弹窗「' + title + '」');
    await click(accept?ok:'#dialog[open] .dialog-body [data-action="close-dialog"]');
  };
  const points={headTop:[128,45],chin:[128,92],neck:[128,102],hipL:[110,173],hipR:[147,173],footL:[110,337],footR:[146,339]};
  const canonical=Object.fromEntries(Object.entries(points).map(([id,[x,y]]) => [id,[x/(charW-1),y/(charH-1),0.99]]));
  const keypoints={width:charW,height:charH,bodies:[{points:canonical}]};
  mock.flowMode={image,labels,mask,jobs:[],repaints:[],previews:0,fail:null,keypoints,keypointRequests:0,warning:'flat-reference-too-similar'};
  const mode=mock.flowMode;
  const measures=() => cdp.eval("document.querySelector('#dialog [data-flow-measures]')?.textContent");
  const holdKeypoints=async (card,title,pending) => {
    const count=mode.keypointRequests;
    mode.keypointGate=Promise.withResolvers();
    await click(card + ' [data-action="flow-open"]');
    await cdp.until(heading(title),title);
    for (let i=0;i<100 && mode.keypointRequests===count;i++) await sleep(30);
    assert.equal(mode.keypointRequests,count+1,'打开后自动请求关键点');
    assert.equal(await measures(),pending);
    mode.keypointGate.resolve();
  };
  try {
    await cdp.viewport(width,narrow?812:900);
    await cdp.open(origin + '/' + start);
    await file('#canvas','角色.png',image,'drop');
    await wait('[data-action="flow-new"][data-id]');
    await click('[data-action="flow-new"][data-id]');
    await wait(cards.layers);
    assert.equal(mock.requests,count);
    await open(cards.layers,'编辑分区','import');
    assert.ok(await fits());
    if (narrow) {
      assert.ok(await fileVisible('import'),'375 像素下应能直接点击分区导入');
      await click(control('auto'));
      await confirm('自动分区 · 1 次',false);
      await ready('编辑分区','auto');
      assert.equal(mock.requests,count);
      await click(control('auto'));
      await confirm('自动分区 · 1 次');
      await cdp.until(`document.querySelector(${JSON.stringify(cards.layers)})?.textContent.includes('自动分区 1')`,'自动分区记账');
      await ready('编辑分区','import');
    }
    await file(control('import'),'labels-source.png',labels);
    await cdp.until(`${exists(control('accept'))} && document.querySelector('#dialog .flow-message')?.textContent.includes('已导入分区')`,'标签导入并可确认');
    await click(control('accept'));
    await cdp.until(`document.querySelector(${JSON.stringify(cards.layers)})?.textContent.includes('已确认')`,'确认可见层');
    await holdKeypoints(cards.proportion,'编辑比例','识别中…');
    await ready('编辑比例','apply');
    assert.match(await measures(),/头身 6\.23/);
    await click(control('apply'));
    await cdp.until(`document.querySelector(${JSON.stringify(cards.proportion)})?.textContent.includes('已确认')`,'比例图发布',10000);
    await open(cards.flat,'制作平涂','render');
    await click(control('render'));
    await cdp.until("document.querySelector('#dialog .flow-message')?.textContent.includes('已完成平涂')",'平涂替身');
    await click(control('accept'));
    await cdp.until(`document.querySelector(${JSON.stringify(cards.flat)})?.textContent.includes('已确认')`,'平涂已确认');
    await open(cards.generate,'生成底稿','main',false);
    await fill(control('width'),charW);
    await fill(control('height'),charH);
    await file(control('main'),'主画风.png',image);
    await cdp.until(`document.querySelector(${JSON.stringify(cards.generate)})?.textContent.includes('主风格图')`,'风格图已连接');
    await cdp.until("document.querySelector('#dialog').textContent.includes('主风格图 主风格图')",'主风格图已载入');
    await file(control('face'),'脸部.png',image);
    await ready('生成底稿','remove',false);
    if (narrow) {
      mode.fail='rate';
      await click(control('generate'));
      await confirm('整图生图 · 1 次');
      await cdp.until("document.querySelector('#toast:not([hidden])')?.textContent.includes('已有图片正在生成')",'限流');
      await open(cards.generate,'生成底稿','generate',false);
      await cdp.until("document.querySelector('[data-flow-usage]')?.textContent.includes('整图 0')",'限流不计次');
      mode.fail=null;
    }
    await cdp.eval(`(() => { const button=document.querySelector(${JSON.stringify(control('generate'))}); button.click(); button.click(); })()`);
    await confirm('整图生图 · 1 次');
    await cdp.until(`document.querySelector(${JSON.stringify(cards.candidate)})?.textContent.includes('待复核')`,'生成底稿');
    assert.equal(mode.jobs.length,narrow?2:1);
    const job=mode.jobs.at(-1);
    assert.deepEqual(job.references.map(({role}) => role),['构图参考','画风参考','画风参考']);
    assert.deepEqual(job.output,{width:charW,height:charH,ratio:'custom',format:'png',background:'opaque'});
    assert.match(await cdp.eval(`document.querySelector(${JSON.stringify(cards.candidate + ' .flow-generation-warning')})?.textContent`),/结果与平涂参考过于相似.*重新生成/);
    await holdKeypoints(cards.candidate,'复核候选与定稿','复测中…');
    await ready('复核候选与定稿','detect');
    assert.match(await cdp.eval("document.querySelector('#dialog .flow-generation-warning')?.textContent"),/结果与平涂参考过于相似.*重新生成/);
    assert.match(await measures(),/头身 6\.23.*双马尾 186 像素.*颜色阈值.*脚底留白 44 像素.*前景像素/);
    await click(control('accept'));
    await ready('复核候选与定稿','final');
    await click(control('repaint'));
    await ready('局部重绘','load');
    if (narrow) assert.ok(await fileVisible('load'),'375 像素下应能直接点击蒙版导入');
    await file(control('load'),'选区.png',mask);
    await cdp.until(`document.querySelector(${JSON.stringify(control('mode'))})?.value==='as-is' &&
      document.querySelector('#dialog .flow-message')?.textContent.includes('已导入蒙版')`,'原尺寸蒙版已导入');
    await fill(control('prompt'),'细饰件修补');
    await click(control('preview'));
    await cdp.until(`${exists(control('submit'))} && document.querySelector('#dialog .flow-message')?.textContent.includes('实际影响范围已更新')`,'重绘蒙版已预览并可提交');
    assert.equal(mock.repaints,repaintCount);
    await click(control('submit'));
    await confirm('局部重绘 · 1 次');
    await cdp.until("document.querySelectorAll('.node.output.is-restyle-flow').length===2",'重绘新候选');
    await ready('复核候选与定稿','adopt');
    await click(control('accept'));
    await ready('复核候选与定稿','final');
    await click(control('final'));
    await confirm('标为定稿');
    await ready('复核候选与定稿','download');
    assert.equal(mode.previews,1);
    assert.equal(mode.repaints.length,1);
    assert.equal(mode.repaints[0].maskMode,'as-is');
    assert.equal(mock.requests-count,narrow?3:1);
    assert.equal(mock.repaints-repaintCount,1);
    assert.ok(await fits());
    await cdp.until("document.getElementById('save-status')?.textContent.includes('已保存')",'已保存');
    await cdp.reload();
    await cdp.until("Array.from(document.querySelectorAll('.node.output.is-restyle-flow')).some(card => card.textContent.includes('定稿'))",'重载已恢复定稿');
    assert.deepEqual(cdp.errors,[]);
  } finally { mode.keypointGate?.resolve(); mock.flowMode=null; }
});

test('画风迁移记账在并发、取消、限流和中断后恢复', {skip}, async () => {
  await cdp.open(origin + '/' + seedHash({title:'流程记账回归'}));
  const outcome=await cdp.eval(`(async () => {
    const runtime=CanvasRuntime, id=crypto.randomUUID(), details={stage:'generate',endpoint:'/generate',inputRevision:'v1',local:true};
    let calls=0, release;
    const blocked=new Promise((resolve) => { release=resolve; });
    const submitted=Promise.withResolvers();
    const run=runtime.runFlowAttempt(id,details,async () => { calls++; submitted.resolve(); await blocked; return 'image'; });
    await submitted.promise;
    const concurrent=await runtime.runFlowAttempt(id,details,async () => { calls++; }).then(() => false, () => true);
    const active=(await runtime.flowUsage(id)).counts;
    release(); await run;
    const controller=new AbortController(); controller.abort();
    await runtime.runFlowAttempt(id,details,async () => { calls++; },{signal:controller.signal});
    await runtime.runFlowAttempt(id,details,async () => { throw Object.assign(new Error('忙'),{status:429,modelDispatched:'0'}); }).catch(() => {});
    await runtime.runFlowAttempt(id,details,async () => { calls++; throw new Error('连接中断'); }).catch(() => {});
    await runtime.runFlowAttempt(id,{...details,stage:'repaint'},async () => { calls++; return 'retry'; });
    const saved=await runtime.flowUsage(id);
    const fresh=await runtime.flowUsage(crypto.randomUUID());
    return {calls,concurrent,active,total:saved.counts.total,generation:saved.counts.generate,repaint:saved.counts.repaint,
      unknown:saved.counts.unknown,skipped:saved.records.filter(({outcome}) => outcome==='skipped').length,fresh:fresh.counts.total};
  })()`);
  assert.deepEqual(outcome,{calls:3,concurrent:true,active:{partition:0,generate:1,repaint:0,total:1,unknown:0,pending:1},
    total:3,generation:2,repaint:1,unknown:1,skipped:2,fresh:0});
});

// ---- 图片工具：更多编辑 ----
const openTool = async (kind, type = 'ref') => {
  // 新结果会把画面带过去，先缩放回全部节点再点。
  await cdp.eval("document.querySelector('[data-action=\"fit\"]').click()");
  await sleep(350);
  await selectNode(type);
  await cdp.eval(`document.querySelector('.node.${type} [data-action="image-edit"]').click()`);
  await cdp.until("document.querySelector('#popover [data-action=\"image-tool\"]')", 'edit menu');
  await cdp.eval(`document.querySelector('#popover [data-action="image-tool"][data-value="${kind}"]').click()`);
  await cdp.until("document.getElementById('dialog').open", kind + ' dialog');
};
const runTool = () => cdp.eval("document.querySelector('#dialog [data-action=\"it-run\"]').click()");
const setTool = (key, value) => cdp.eval(`(() => { const field = document.querySelector('#dialog [data-it="${key}"]'); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const cardCount = () => cdp.eval("document.querySelectorAll('.node[data-node]').length");
const pngSize = (url) => { const bytes = Buffer.from(url.split(',')[1], 'base64'); return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]; };

test('T1 切分、调色板、拼图：本机完成、0 次调用、结果是新节点、⌘Z 可撤销', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'ok';
  await cdp.open(`${origin}/t1/${characterSeed}`);
  const calls = [mock.requests, mock.repaints], start = await cardCount();
  await openTool('split');
  await cdp.eval("document.querySelector('#dialog [data-key=\"grid\"][data-value=\"2x2\"]').click()");
  assert.equal(await cdp.eval("document.querySelectorAll('#dialog .it-cell').length"), 4);
  await cdp.eval("document.querySelector('#dialog .it-cell').click()");
  assert.match(await cdp.eval("document.querySelector('#dialog [data-action=\"it-run\"]').textContent"), /切成 3 张/);
  await runTool();
  await cdp.until(`document.querySelectorAll('.node[data-node]').length===${start + 3}`, 'three pieces');
  assert.equal(await cdp.eval("[...document.querySelectorAll('.node.ref .node-foot span')].filter((item) => item.textContent==='128 × 192').length"), 3);
  await cdp.eval("document.getElementById('canvas').focus()");
  // 切出的三张保持选中，可以直接拼回一张
  await cdp.eval("document.querySelector('.group-bar [data-group=\"collage\"]').click()");
  await cdp.until("document.querySelector('#dialog .it-preview canvas')?.width>300", 'collage preview');
  assert.equal(await cdp.eval("document.querySelectorAll('#dialog .it-picks [aria-pressed=\"true\"]').length"), 3);
  await setTool('gap', '0');
  await setTool('columns', '3');
  await runTool();
  await cdp.until(`document.querySelectorAll('.node[data-node]').length===${start + 4}`, 'collage');
  assert.ok(await cdp.eval("[...document.querySelectorAll('.node.ref .node-foot span')].some((item) => item.textContent==='2046 × 1023')"));
  await cdp.eval("document.getElementById('canvas').focus()");
  await cdp.key('z', 'KeyZ', 90, 4);
  await cdp.key('z', 'KeyZ', 90, 4);
  await cdp.until(`document.querySelectorAll('.node[data-node]').length===${start}`, 'undone');
  await openTool('palette');
  await cdp.until("document.querySelectorAll('#dialog .it-palette button').length>=4", 'palette');
  assert.equal(await cdp.eval("document.querySelector('#dialog .it-palette button').dataset.value"), '#ffffff');
  assert.ok(await cdp.eval("[...document.querySelectorAll('#dialog .it-palette button')].some((item) => item.dataset.value==='#7a4a2b')"));
  await runTool();
  await cdp.until(`document.querySelectorAll('.node[data-node]').length===${start + 1}`, 'palette card');
  assert.deepEqual([mock.requests, mock.repaints], calls, '没有调用模型');
  assert.deepEqual(cdp.errors, []);
});

test('T2 扩图与擦除：各 1 次 /repaint，扩图送出放大的画框，擦除不必写提示词，原图不变', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'ok';
  await cdp.open(`${origin}/t2/${characterSeed}`);
  const before = mock.repaints, start = await cardCount();
  await openTool('outpaint');
  await cdp.eval("document.querySelector('#dialog [data-key=\"ratio\"][data-value=\"same\"]').click()");
  assert.equal(await cdp.eval("document.querySelector('#dialog [data-action=\"it-run\"]').disabled"), true, '画框没变大时不能提交');
  await cdp.eval("document.querySelector('#dialog [data-key=\"ratio\"][data-value=\"1:1\"]').click()");
  // 拖动原图到最左边
  const frame = await cdp.eval("(() => { const box = document.querySelector('#dialog .it-frame').getBoundingClientRect(); return {x:box.x+box.width/2,y:box.y+box.height/2}; })()");
  await cdp.drag(frame, -400, 0);
  assert.equal(await cdp.eval("document.querySelector('#dialog .it-source').style.left"), '0%');
  await runTool();
  await cdp.until("[...document.querySelectorAll('.node.output .node-foot span')].length===1", 'outpaint result');
  for (let i = 0; i < 50 && mock.repaints === before; i++) await sleep(50);
  assert.equal(mock.repaints, before + 1);
  assert.deepEqual(pngSize(mock.lastRepaint.source.dataUrl), [charH, charH]);
  assert.deepEqual(pngSize(mock.lastRepaint.mask.dataUrl), [charH, charH]);
  assert.match(mock.lastRepaint.prompt, /向外延伸/);
  await cdp.until("/扩图完成/.test(document.getElementById('toast').textContent)", 'outpaint done');
  await openTool('erase');
  const overlay = await cdp.eval("(() => { const box = document.querySelector('#dialog .repaint-overlay').getBoundingClientRect(); return {x:box.x+box.width/2,y:box.y+box.height/2}; })()");
  await cdp.drag(overlay, 30, 20);
  await cdp.eval("document.querySelector('#dialog [data-action=\"repaint-submit\"]').click()");
  await cdp.until("/擦除完成/.test(document.getElementById('toast').textContent)", 'erase done');
  assert.equal(mock.repaints, before + 2);
  assert.match(mock.lastRepaint.prompt, /去掉选区里的内容/);
  assert.equal(await cardCount(), start + 2);
  assert.equal(await cdp.eval("document.querySelector('.node.ref .node-foot span').textContent"), '256 × 384');
  assert.deepEqual(cdp.errors, []);
});

test('T3 多宫格与全景：新建连好线的生图节点，按钮写明 1 次调用后不再问第二遍', { skip, timeout: 60_000 }, async () => {
  mock.mode = 'ok';
  await cdp.open(`${origin}/t3/${characterSeed}`);
  await cdp.eval("sessionStorage.removeItem('canvas-local-generation-confirmed')");
  const before = mock.requests, start = await cardCount();
  await openTool('grid');
  await cdp.eval("document.querySelector('#dialog [data-key=\"preset\"][data-value=\"storyboard\"]').click()");
  await cdp.eval("document.querySelector('#dialog [data-key=\"grid\"][data-value=\"3x3\"]').click()");
  await setTool('story', '她推开门');
  assert.match(await cdp.eval("document.querySelector('#dialog [data-action=\"it-run\"]').textContent"), /1 次调用/);
  await runTool();
  await cdp.until("[...document.querySelectorAll('.node.output .node-foot span')].some((item) => item.textContent==='1 × 1')", 'grid result');
  assert.equal(mock.requests, before + 1);
  assert.match(mock.lastJob.prompt, /3 行 3 列/);
  assert.match(mock.lastJob.prompt, /她推开门/);
  assert.equal(mock.lastJob.references.length, 1);
  assert.equal(mock.lastJob.output.ratio, '16:9');
  assert.equal(await cardCount(), start + 2);
  await openTool('panorama');
  await cdp.eval("document.querySelector('#dialog [data-action=\"it-place\"]').click()");
  assert.equal(await cardCount(), start + 3);
  assert.equal(mock.requests, before + 1, '只放到画布不会生图');
  assert.deepEqual(cdp.errors, []);
});

test('T4 图层编辑：翻转、不透明度可还原，向下合并、合成、撤销，0 次模型调用', { skip, timeout: 120_000 }, async () => {
  await openMaskEditor('t4');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length===4", 'ready', 40_000);
  const calls = [mock.requests, mock.repaints];
  await clickIn('#editor-panel .layer-row:nth-child(1) [data-action="layer-select"]');
  await cdp.until("document.querySelector('#editor-panel [data-action=\"layer-flip\"]')", 'layer tools');
  const press = (selector) => cdp.eval(`document.querySelector('#editor-panel ${selector}').click()`);
  // 画面中心一列的像素签名：翻转、透明都会改变
  const paint = () => cdp.eval("(async () => { await new Promise((done) => setTimeout(done, 250)); const c = document.querySelector('#es-comp'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 1) h = (h * 31 + d[i]) | 0; return h; })()");
  const original = await paint();
  await cdp.eval("(() => { const s = document.querySelector('#editor-panel [data-adjust=\"dx\"]'); s.value = '20'; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  const moved = await paint();
  assert.notEqual(moved, original, '移动后画面改变');
  await press('[data-action="layer-flip"][data-value="flipY"]');
  await sleep(200);
  assert.equal(await cdp.eval("document.querySelector('#editor-panel [data-adjust=\"dx\"]').value"), '20', '翻转保留位移');
  await press('[data-action="layer-adjust-reset"]');
  assert.equal(await paint(), original, '还原到调整前的像素');
  assert.equal(await cdp.eval("document.querySelector('#editor-panel [data-adjust=\"dx\"]').value"), '0');
  const top = await cdp.eval("document.querySelector('#editor-panel .layer-row .layer-name').textContent");
  await press('[data-action="layer-shift"][data-value="-1"]');
  assert.equal(await cdp.eval("document.querySelector('#editor-panel .layer-row:nth-child(2) .layer-name').textContent"), top, '下移一层');
  await press('[data-action="layer-shift"][data-value="1"]');
  await press('[data-action="layer-merge"]');
  await cdp.until("document.querySelectorAll('#editor-panel .layer-row').length===3", 'merged');
  assert.equal(await cdp.eval("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length"), 3, '合并后每层仍然可用');
  const start = await cardCount();
  await press('[data-action="layer-flatten"]');
  await stageClosed();
  await cdp.until(`document.querySelectorAll('.node[data-node]').length===${start + 1}`, 'flattened');
  assert.deepEqual([mock.requests, mock.repaints], calls, '没有调用模型');
  assert.deepEqual(cdp.errors, []);
});

test('T5 查看全景：2:1 图片可以转动视角并存为节点', { skip, timeout: 60_000 }, async () => {
  const w = 512, h = 256, pixels = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixels.set(x < w / 2 ? [200, 40, 40, 255] : [40, 40, 200, 255], (y * w + x) * 4);
  await cdp.open(`${origin}/t5/${seedHash({ title: '全景', fields: { subject: '全景' }, references: [{ name: '全景', dataUrl: `data:image/png;base64,${encodePng(w, h, pixels).toString('base64')}` }] })}`);
  const start = await cardCount();
  await openTool('pano-view');
  await cdp.until("document.querySelector('#dialog .it-pano')", 'viewer');
  await sleep(400);
  const pixel = (x) => cdp.eval(`(() => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'); g.drawImage(document.querySelector('#dialog .it-pano'), 0, 0); return [...g.getImageData(${x}, 360, 1, 1).data]; })()`);
  // 画面正中就是全景图正中：左红右蓝
  assert.deepEqual([await pixel(200), await pixel(1080)], [[200, 40, 40, 255], [40, 40, 200, 255]]);
  await runTool();
  await cdp.until(`document.querySelectorAll('.node[data-node]').length===${start + 1}`, 'view saved');
  assert.deepEqual(cdp.errors, []);
});

test('V1 语音输入失败时讲明原因和做法，不显示英文代码；主动停止不提示', { skip, timeout: 40_000 }, async () => {
  await cdp.open(`${origin}/v1/${boardSeed}`);
  await cdp.eval("window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { setTimeout(() => { this.onerror({ error: window.__voice }); this.onend(); }, 0); } stop() {} }");
  await selectNode('gen');
  const say = async (code, agent) => {
    await cdp.eval(`(() => { window.__voice = '${code}'; Object.defineProperty(navigator, 'userAgent', { configurable: true, value: '${agent}' }); document.getElementById('toast').hidden = true; })()`);
    await clickIn('#prompt-bar [data-action="voice"]');
    await sleep(150);
    return cdp.eval("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent");
  };
  assert.match(await say('not-allowed', 'Mozilla/5.0 Claude/20.1 Chrome/156'), /Claude 内置浏览器不允许.*听写/);
  assert.match(await say('not-allowed', 'Mozilla/5.0 Chrome/156'), /网站设置.*允许/);
  for (const code of ['service-not-allowed', 'audio-capture', 'network', 'no-speech', 'language-not-supported', 'something-new']) {
    const text = await say(code, 'Mozilla/5.0 Chrome/156');
    assert.ok(text.length > 8, code);
    assert.ok(!text.includes(code), `不显示代码：${text}`);
  }
  assert.equal(await say('aborted', 'Mozilla/5.0 Chrome/156'), '');
  assert.deepEqual(cdp.errors, []);
});
