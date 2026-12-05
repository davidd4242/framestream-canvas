// Browser regressions for the 2026-12-05 P0 list (K1–K8) and the P1/P2 front-end list (F1–F11, U1–U6) in work/optimization-plan.md.
// Runs the freshly built single-file canvas in headless Chrome against a local mock
// /generate endpoint. Nothing here talks to a real image model.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

const browser = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = fileURLToPath(new URL('.', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=', 'base64');
const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
const skip = existsSync(browser) ? false : 'Google Chrome is not installed';

let sandbox, html, server, origin, chrome, cdp;
const mock = { mode: 'ok', requests: 0, open: new Set(), optimize: null };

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
    await this.until("document.readyState==='complete' && document.getElementById('save-status')?.textContent!=='正在打开'", 'canvas start');
    // F11: the first local generation of a tab session asks for confirmation; most tests are not about that.
    await this.eval("sessionStorage.setItem('canvas-local-generation-confirmed','1')");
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
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    if (request.method === 'POST' && request.url === '/generate') {
      mock.requests++;
      for await (const _chunk of request);
      if (mock.mode === 'fail') {
        response.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: '模型额度不足：请稍后再试\n第二行细节' }));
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
    if (request.method === 'POST' && request.url === '/optimize-prompt' && mock.optimize) {
      for await (const _chunk of request);
      await mock.optimize;
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ prompt: '优化后的提示词' }));
      return;
    }
    // Every other model endpoint is deliberately unavailable in tests.
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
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
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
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

test('K1/K2 a generated result survives an immediate reload, and plain clicks do not mark the draft dirty', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'ok';
  await cdp.open(`${origin}/k1/${boardSeed}`);
  await cdp.until("document.getElementById('save-status').textContent==='已保存到本机'", 'first save');
  const before = mock.requests;
  await cdp.eval("document.querySelector('.node.gen [data-action=\"generate\"]').click()");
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

  // K4: open the Pin palette, delete the node, then use the stale palette.
  await cdp.eval("document.querySelector('.node.gen [data-action=\"pin\"]').click()");
  await cdp.until("!document.getElementById('popover').hidden", 'pin palette');
  // U5: opening a menu moves focus into it, where Delete must not remove the node; return focus to the canvas first (F2).
  assert.equal(await cdp.eval("document.activeElement.closest('#popover')!==null"), true, 'focus moves into the menu');
  await cdp.eval("document.getElementById('canvas').focus()");
  await cdp.key('Delete', 'Delete', 46);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true, 'deleting closes the menu');
  await cdp.eval("document.querySelector('#popover [data-action=\"set-pin\"]').click()");
  await cdp.eval("document.getElementById('popover').insertAdjacentHTML('beforeend','<button data-action=\"duplicate\" data-id=\"gone\"></button><button data-action=\"rename\" data-id=\"gone\"></button>');" +
    "document.querySelectorAll('#popover [data-id=\"gone\"]').forEach((item) => item.click())");
  await sleep(80);
  assert.doesNotMatch(await toast(), /Cannot|undefined|null/);
  assert.deepEqual(cdp.errors, []);
});

test('K5 a running generation can be cancelled from its result node', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'hang';
  await cdp.open(`${origin}/k5/${boardSeed}`);
  await cdp.eval("document.querySelector('.node.gen [data-action=\"generate\"]').click()");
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
  await cdp.eval("{const button=document.querySelector('.node.gen [data-action=\"generate\"]'); button.click(); button.click();}");
  await sleep(100);
  assert.equal((await cdp.nodes()).filter((node) => node.type === 'output').length, 1);
  await cdp.eval("document.getElementById('dialog').close()");
  await sleep(60); // the dialog's close event (which frees the slot) is dispatched asynchronously
  await cdp.eval("document.querySelector('.node.gen [data-action=\"generate\"]').click()");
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
  await cdp.until("document.querySelector('#details textarea[data-field]')", 'prompt editor');
  const prevented = await cdp.eval(`(() => {
    const field = document.querySelector('#details textarea[data-field]');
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

test('U1/U2/U3 side panel, drawer and bottom sheet; cards only show a summary; readable type sizes', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/u1/${boardSeed}`);
  await cdp.until("document.querySelector('.node.gen .gen-summary')", 'card summary');
  assert.equal(await cdp.eval("document.querySelector('.node.gen .gen-summary').textContent"), '16:9 · 1K');
  assert.equal(await cdp.eval("document.querySelectorAll('.node.gen .pill, .node.gen .optimize-button').length"), 0, 'no duplicated controls on the card');
  const width = await cdp.eval('innerWidth');
  let panel = await rectOf('#inspector');
  assert.equal(panel.width, 360);
  assert.equal(panel.right, width);
  assert.equal(await cdp.eval("document.getElementById('canvas').clientWidth"), width - 360, 'the canvas gives up the panel width');
  assert.equal(await cdp.eval("document.querySelectorAll('#details .pill').length"), 4, 'ratio, resolution, format, processing live in the panel');
  // Nothing editable selected: the panel shows its empty state with a way to create a node.
  await cdp.mouse('mousePressed', 600, 650);
  await cdp.mouse('mouseReleased', 600, 650);
  await cdp.until("document.querySelector('#details .side-empty [data-action=\"new\"]')", 'empty state');
  assert.equal(await cdp.eval(visible('#inspector')), true);
  // U2: type scale.
  const small = await cdp.eval(`(() => { const sizes = new Set(); for (const item of document.querySelectorAll('body *')) {
    if (item.childNodes.length && [...item.childNodes].some((node) => node.nodeType === 3 && node.data.trim())) sizes.add(parseFloat(getComputedStyle(item).fontSize)); }
    return [...sizes].filter((size) => size < 11); })()`);
  assert.deepEqual(small, [], 'no text below 11px');

  await cdp.viewport(900, 800);
  await cdp.until(`!${visible('#inspector')}`, 'drawer closed');
  await cdp.eval("document.querySelector('.node.gen [data-action=\"open-params\"]').click()");
  await cdp.until(visible('#inspector'), 'drawer open');
  panel = await rectOf('#inspector');
  assert.ok(panel.right <= 900 && panel.width <= 380 && panel.width > 300, 'drawer overlays the canvas');
  assert.equal(await cdp.eval("document.getElementById('canvas').clientWidth"), 900, 'the drawer does not shrink the canvas');
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval(visible('#inspector')), false, 'Esc closes the drawer');

  await cdp.viewport(390, 800);
  await cdp.eval("document.querySelector('.node.gen [data-action=\"open-params\"]').click()");
  await cdp.until(visible('#inspector'), 'sheet open');
  panel = await rectOf('#inspector');
  assert.ok(panel.bottom > 600 && panel.width > 350 && panel.height <= 800 * 0.48 + 1, 'bottom sheet');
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
  await cdp.eval("document.querySelector('[data-action=\"zoom-in\"]').focus()");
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
  await cdp.eval("document.querySelector('.node.gen [data-action=\"generate\"]').click()");
  await cdp.until("document.querySelector('.node.output [data-action=\"cancel-run\"]')", 'running result');
  await cdp.eval("window.__asked = 0; window.confirm = () => { window.__asked++; return false; }; document.getElementById('canvas').focus()");
  await cdp.key('Delete', 'Delete', 46);
  assert.equal(await cdp.eval('window.__asked'), 1);
  assert.equal((await cdp.nodes()).length, 3, 'declined: the running result stays');
  await cdp.eval("window.confirm = () => true");
  await cdp.key('Delete', 'Delete', 46);
  assert.equal((await cdp.nodes()).length, 2);
  await sleep(60);
  assert.equal(mock.open.size, 0, 'deleting the running node aborted its request');
  mock.mode = 'ok';

  // F4: Esc inside a dialog closes only the dialog, not the drawer.
  await cdp.viewport(900, 800);
  await cdp.eval("document.querySelector('.node.gen [data-action=\"open-params\"]').click()");
  await cdp.until(visible('#inspector'), 'drawer open');
  await cdp.eval("document.querySelector('[data-action=\"settings\"]').click()");
  await cdp.until("document.getElementById('dialog').open", 'dialog');
  await cdp.key('Escape', 'Escape', 27);
  await sleep(80);
  assert.equal(await cdp.eval("document.getElementById('dialog').open"), false);
  assert.equal(await cdp.eval(visible('#inspector')), true, 'the drawer is still open');
  await cdp.viewport(1440, 900);
  assert.deepEqual(cdp.errors, []);
});

test('F5 touch: tap on empty canvas deselects, buttons stay clickable, two fingers zoom', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f5/${boardSeed}`);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  try {
    assert.equal(await cdp.eval("Boolean(document.querySelector('.node.selected'))"), true);
    await cdp.touch('touchStart', [700, 700]);
    await cdp.touch('touchMove', [703, 702]);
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
    // The rail's buttons are not swallowed by canvas panning.
    const before = await zoom();
    const box = await rectOf('[data-action="zoom-out"]');
    await cdp.touch('touchStart', [box.left + box.width / 2, box.top + box.height / 2]);
    await cdp.touch('touchEnd');
    await sleep(80);
    assert.ok(await zoom() < before, 'zoom-out button reacts to touch');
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
  await cdp.until("document.querySelector('#details textarea[data-field=\"subject\"]')", 'editor');
  // F6: another part of the panel changes while the field has focus.
  await cdp.eval(`(() => { const field = document.querySelector('#details textarea[data-field="subject"]'); field.focus(); field.setSelectionRange(1, 2); window.__field = field;
    const id = document.querySelector('.node.gen').dataset.node;
    document.getElementById('popover').innerHTML = '<button data-action="set-resolution" data-id="' + id + '" data-value="4K"></button>';
    document.querySelector('#popover button').click(); })()`);
  assert.equal(await cdp.eval("document.querySelector('#details textarea[data-field=\"subject\"]')===window.__field && document.activeElement===window.__field"), true, 'same focused textarea');
  assert.equal(await cdp.eval("[window.__field.selectionStart, window.__field.selectionEnd].join()"), '1,2');
  assert.equal(await cdp.eval("document.querySelector('#details .pill:nth-of-type(2)').textContent.trim()"), '4K', 'the rest of the panel did update');
  // F7: pasting text into a field does not become an import.
  const prevented = await cdp.eval(`(() => { const data = new DataTransfer(); data.setData('text/plain', '粘贴的文字'); data.items.add(new File([new Uint8Array(4)], 'a.png', {type:'image/png'}));
    const event = new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true}); window.__field.dispatchEvent(event); return event.defaultPrevented; })()`);
  assert.equal(prevented, false);
  // F8: the subject is edited while an optimisation is in flight.
  let release;
  mock.optimize = new Promise((done) => { release = done; });
  await cdp.eval("document.querySelector('#details [data-action=\"optimize-prompt\"]').click()");
  await sleep(100);
  await cdp.eval("(() => { const field = document.querySelector('#details textarea[data-field=\"subject\"]'); field.value = '我又改了主体'; field.dispatchEvent(new Event('input', {bubbles:true})); })()");
  release();
  await cdp.until("document.querySelector('#toast .toast-action')", 'replace / discard toast');
  assert.deepEqual(await cdp.eval("[...document.querySelectorAll('#toast .toast-action')].map((item) => item.textContent)"), ['替换', '放弃']);
  assert.equal(await cdp.eval("document.querySelector('#details textarea[data-field=\"subject\"]').value"), '我又改了主体', 'nothing replaced yet');
  await cdp.eval("document.querySelector('#toast .toast-action').click()");
  assert.equal(await cdp.eval("document.querySelector('#details textarea[data-field=\"subject\"]').value"), '优化后的提示词');
  mock.optimize = null;
  assert.deepEqual(cdp.errors, []);
});

test('F9/U5 menus: bounded height, role=menu, keyboard focus loop, Esc returns focus, ports open the connect menu, resize closes', { skip, timeout: 40_000 }, async () => {
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/u5/${boardSeed}`);
  const [, generator] = await cdp.nodes();
  await cdp.mouse('mousePressed', generator.x, generator.y);
  await cdp.mouse('mouseReleased', generator.x, generator.y);
  await cdp.until("document.querySelector('#details [data-action=\"option\"][data-key=\"ratio\"]')", 'ratio pill');
  await cdp.eval("window.__anchor = document.querySelector('#details [data-action=\"option\"][data-key=\"ratio\"]'); window.__anchor.click()");
  await cdp.until("!document.getElementById('popover').hidden", 'menu');
  assert.equal(await cdp.eval("document.getElementById('popover').getAttribute('role')"), 'menu');
  assert.equal(await cdp.eval("[...document.querySelectorAll('#popover button')].every((item) => item.getAttribute('role')==='menuitem')"), true);
  assert.equal(await cdp.eval("getComputedStyle(document.getElementById('popover')).maxHeight"), '884px');
  const focusIndex = () => cdp.eval("[...document.querySelectorAll('#popover [role=menuitem]')].indexOf(document.activeElement)");
  assert.equal(await focusIndex(), 0, 'focus moves to the first item');
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  assert.equal(await focusIndex(), 1);
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  const count = await cdp.eval("document.querySelectorAll('#popover [role=menuitem]').length");
  assert.equal(await focusIndex(), count - 1, 'arrow keys wrap around');
  await cdp.key('Tab', 'Tab', 9);
  assert.equal(await focusIndex(), 0, 'Tab wraps around too');
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval("document.getElementById('popover').hidden"), true);
  assert.equal(await cdp.eval("document.activeElement===window.__anchor"), true, 'focus returns to the anchor');

  // A focused port opens the "create and connect" menu with Enter.
  const before = await cdp.eval("document.querySelectorAll('.node').length");
  await cdp.eval("document.querySelector('.node.gen .port.out').focus()");
  await cdp.key('Enter', 'Enter', 13);
  await cdp.until("!document.getElementById('popover').hidden", 'port menu');
  assert.match(await cdp.eval("document.getElementById('popover').textContent"), /连接到新节点/);
  await cdp.eval("document.querySelector('#popover [role=menuitem]').click()");
  await sleep(80);
  assert.equal(await cdp.eval("document.querySelectorAll('.node').length"), before + 1, 'a node was created and connected');
  assert.equal(await cdp.eval("document.getElementById('graph-count').textContent"), '3 节点 · 2 连线');

  // Resizing closes an open menu.
  const again = (await cdp.nodes()).find((node) => node.type === 'gen');
  await cdp.mouse('mousePressed', again.x, again.y);
  await cdp.mouse('mouseReleased', again.x, again.y);
  await cdp.until("document.querySelector('#details [data-action=\"option\"][data-key=\"resolution\"]')", 'generator panel');
  await cdp.eval("document.querySelector('#details [data-action=\"option\"][data-key=\"resolution\"]').click()");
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
  await cdp.eval("document.querySelector('.node.gen [data-action=\"generate\"]').click()");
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

test('F11 the first local generation of a tab session asks for confirmation', { skip, timeout: 30_000 }, async () => {
  mock.mode = 'ok';
  await cdp.viewport(1440, 900);
  await cdp.open(`${origin}/f11/${boardSeed}`);
  await cdp.eval("sessionStorage.removeItem('canvas-local-generation-confirmed')");
  const before = mock.requests;
  const generate = "document.querySelector('.node.gen [data-action=\"generate\"]').click()";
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
