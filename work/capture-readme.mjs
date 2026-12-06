// 生成 README 用的演示截图 -> docs/images/01..08-*.png
// 重新生成：在项目根目录运行  node work/capture-readme.mjs
// 说明：用 work/build.py 构建 work/final-ui 的单文件应用，在无头 Chrome（CDP）里加载，
//       服务端全部是本脚本内的 mock（部位分区图 / 补画 / 更新检查），绝不调用真实生图模型。
//       第 8 张图需要本机夹具 REAL_FIXTURE（不在仓库里）和 git 历史里的旧版运行时，缺失时自动跳过。
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const browser = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(work, '..');
const outDir = resolve(root, 'docs', 'images');
const REAL_FIXTURE = process.env.REAL_FIXTURE || '';
const OLD_RUNTIME_REV = process.env.OLD_RUNTIME_REV || '677c78e'; // 纹理匹配 / 可信背景口径之前的颜色对齐运行时
const MAX_BYTES = 400 * 1024;
if (!existsSync(browser)) throw new Error('需要安装 Google Chrome');
mkdirSync(outDir, { recursive: true });

// ---------- 小工具：PNG 编码、按图例上色的分区图 ----------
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
const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const inEllipse = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// 演示结果图（1100×551 雨衣信使）的伪分区：脸 > 头发 > 外套 > 背包（归一化坐标）
function courierPartitionPng(legend) {
  const w = 550, h = 276;
  const pixels = Buffer.alloc(w * h * 4);
  const coat = [[0.48, 0.17], [0.60, 0.15], [0.63, 0.30], [0.66, 0.50], [0.72, 0.80], [0.72, 1], [0.34, 1], [0.40, 0.80], [0.43, 0.55], [0.43, 0.30]];
  const pack = [[0.29, 0.43], [0.40, 0.42], [0.43, 0.80], [0.38, 0.91], [0.29, 0.87]];
  const pick = (x, y) => {
    if (inEllipse(x, y, 0.585, 0.155, 0.038, 0.085)) return '脸';
    if (inEllipse(x, y, 0.575, 0.07, 0.065, 0.085)) return '头发';
    if (inPoly(x, y, coat)) return '外套';
    if (inPoly(x, y, pack)) return '背包';
    return null;
  };
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const name = pick((px + 0.5) / w, (py + 0.5) / h);
    const rgb = (name && legend[name] && hexToRgb(legend[name])) || [255, 255, 255];
    pixels.set([...rgb, 255], (py * w + px) * 4);
  }
  return encodePng(w, h, pixels);
}

// ---------- 构建页面、mock 服务 ----------
const sandbox = mkdtempSync(resolve(tmpdir(), 'readme-shots-'));
const output = resolve(sandbox, 'canvas.html');
execFileSync('python3', [resolve(work, 'build.py'), '--ui-dir', resolve(work, 'final-ui'), '--output', output]);
const html = readFileSync(output);
const resultWebp = readFileSync(resolve(work, 'demo-result.webp'));
execFileSync('sips', ['-s', 'format', 'png', resolve(work, 'demo-result.webp'), '--out', resolve(sandbox, 'demo-result.png')], { stdio: 'ignore' });
const resultPng = readFileSync(resolve(sandbox, 'demo-result.png'));
// 补画 mock 的返回图：把演示图缩成 72×36 再放大回去，得到颜色与场景接近、没有细节的柔和底图
execFileSync('sips', ['-z', '36', '72', resolve(sandbox, 'demo-result.png'), '--out', resolve(sandbox, 'tiny.png')], { stdio: 'ignore' });
execFileSync('sips', ['-z', '551', '1100', resolve(sandbox, 'tiny.png'), '--out', resolve(sandbox, 'soft.png')], { stdio: 'ignore' });
const softPng = readFileSync(resolve(sandbox, 'soft.png'));
const resultDataUrl = `data:image/webp;base64,${resultWebp.toString('base64')}`;
const mock = { update: 'none' };
let origin;
const server = createServer(async (request, response) => {
  const json = (code, body) => response.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (request.url.startsWith('/api/')) {
    if (request.url.startsWith('/api/update/check') && mock.update === 'new') {
      return json(200, { status: 'ok', current: '0.1.0', latest: '0.2.0', available: true, notes: '修复若干问题\n优化画布与图层拆分体验', url: 'https://example.com/releases/v0.2.0', asset: { name: 'infinite-canvas.html', size: 1234 } });
    }
    if (request.url === '/api/version') return mock.update === 'new' ? json(200, { version: '0.1.0', repo: 'owner/repo' }) : json(404, {});
    return json(404, {});
  }
  if (request.method === 'GET') return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  let body = '';
  for await (const chunk of request) body += chunk;
  if (request.method === 'POST' && request.url === '/generate') {
    let prompt = '';
    try { prompt = JSON.parse(body).prompt || ''; } catch { prompt = body; }
    if (prompt.includes('部位分区图')) {
      const legend = Object.fromEntries([...prompt.matchAll(/([^；=\s"：]+) = (#[0-9a-f]{6})/g)].map(([, name, color]) => [name, color]));
      return response.writeHead(200, { 'Content-Type': 'image/png' }).end(courierPartitionPng(legend));
    }
  }
  if (request.method === 'POST' && request.url === '/repaint') {
    // 补画 mock：返回柔和底图（内核只取填补区里的像素，再做颜色对齐）
    return response.writeHead(200, { 'Content-Type': 'image/png' }).end(softPng);
  }
  response.writeHead(404).end(); // 其余模型接口一律不可用：不会真的生图
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
origin = `http://127.0.0.1:${server.address().port}`;

// ---------- 无头 Chrome（CDP） ----------
const profile = resolve(sandbox, 'profile');
const chrome = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--force-color-profile=srgb', '--hide-scrollbars', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const portFile = resolve(profile, 'DevToolsActivePort');
for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
const [port] = readFileSync(portFile, 'utf8').split('\n');
let target;
for (let i = 0; i < 50 && !target; i++) {
  target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(({ type }) => type === 'page');
  if (!target) await sleep(100);
}
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, fail) => { socket.addEventListener('open', ok, { once: true }); socket.addEventListener('error', fail, { once: true }); });
let nextId = 0;
const waiting = new Map();
const errors = [];
socket.addEventListener('message', ({ data }) => {
  const m = JSON.parse(data);
  if (m.id && waiting.has(m.id)) {
    const { done, fail } = waiting.get(m.id);
    waiting.delete(m.id);
    m.error ? fail(new Error(m.error.message)) : done(m.result);
  } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (method, params = {}) => {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((done, fail) => waiting.set(id, { done, fail }));
};
const ev = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
};
const until = async (expression, label = expression, timeout = 15_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await ev(expression)) return; await sleep(50); }
  throw new Error(`等待超时：${label}`);
};
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });

async function open(url) {
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url });
  await until("document.readyState==='complete' && document.getElementById('save-status')?.textContent!=='正在打开'", '画布启动');
  await ev("sessionStorage.setItem('canvas-local-generation-confirmed','1')");
  await settle();
}
// 等字体与所有图片就绪
async function settle() {
  await until("document.fonts.ready.then(() => [...document.images].every((i) => i.complete))", '字体与图片');
  await sleep(500);
}
const clickIn = (selector) => ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
const boxOf = (selector) => ev(`(() => { const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:b.left,y:b.top,w:b.width,h:b.height}; })()`);
async function selectNode(type) {
  const node = await ev(`(() => { const header = document.querySelector('.node.${type} .node-header').getBoundingClientRect(); return {x: Math.round(header.left + 24), y: Math.round(header.top + header.height / 2)}; })()`);
  await mouse('mousePressed', node.x, node.y);
  await mouse('mouseReleased', node.x, node.y);
  await sleep(150);
}
const editorOpen = (label) => until(`!document.getElementById('editor-stage').hidden && document.querySelector('#le-steps .le-step.on')?.textContent.includes('${label}')`, `编辑器 ${label}`);
const layerViewOpen = () => until("!document.getElementById('editor-stage').hidden && document.getElementById('editor-panel').dataset.mode==='layers'", '图层视图');
const closeAgent = () => ev("(() => { const p = document.getElementById('agent-panel'); if (!p.hidden) document.getElementById('agent-toggle').click(); })()");
const toastText = () => ev("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent");

// 保存：先出原始 PNG，再用 ffmpeg 降色到 ≤400KB
function save(name, data, clip) {
  const raw = resolve(sandbox, `${name}.raw.png`);
  writeFileSync(raw, data);
  const file = resolve(outDir, name);
  const sizes = [256, 128, 96, 64, 48];
  const plain = statSync(raw).size;
  if (plain <= MAX_BYTES) { writeFileSync(file, data); return; }
  for (const colors of sizes) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-vf', `split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3`, file]);
    if (statSync(file).size <= MAX_BYTES) return;
  }
}
async function shot(name, clip) {
  const problems = [];
  const toast = await toastText().catch(() => '');
  if (toast) problems.push(`toast: ${toast}`);
  if (errors.length) problems.push(`控制台异常: ${errors.join(' | ')}`);
  if (problems.length) console.warn(`[警告] ${name}: ${problems.join('；')}`);
  const params = { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) };
  const { data } = await send('Page.captureScreenshot', params);
  save(name, Buffer.from(data, 'base64'));
  console.log('已生成', name, statSync(resolve(outDir, name)).size, 'bytes');
}

const seedHash = (seed) => '#seed=' + Buffer.from(JSON.stringify(seed)).toString('base64url');
const courierSeed = seedHash({ title: '雨夜信使', fields: { subject: '雨夜信使' }, references: [{ name: '信使', dataUrl: resultDataUrl }] });
const skipped = [];

try {
  // ===== 01 画布全貌（内置演示） =====
  await viewport(1440, 900);
  await open(`${origin}/`);
  await closeAgent();
  await until("document.querySelectorAll('.node[data-node]').length>=4", '演示节点');
  await clickIn('[data-action="fit"]');
  await sleep(400);
  await selectNode('gen');
  await until("!document.getElementById('prompt-bar').hidden", '提示词栏');
  await settle();
  await shot('01-canvas.png');

  // ===== 02 相机滚轮 =====
  await clickIn('#prompt-bar [data-action="camera-menu"]');
  await until("document.querySelectorAll('#popover .wheel').length===4", '四列滚轮');
  const body = await boxOf('#popover .wheel-slot[data-key="body"] .wheel');
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: body.x + body.w / 2, y: body.y + body.h / 2, deltaX: 0, deltaY: 100 });
  await sleep(600);
  await mouse('mouseMoved', 720, 60); // 移开鼠标，避免悬停高亮
  await sleep(200);
  await shot('02-camera.png');
  await clickIn('#popover [data-action="camera-clear-all"]'); // 清掉相机设置，避免带进后面的截图
  await sleep(500);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

  // ===== 03/04/05 图层拆分：蒙版 → 填补区 → 图层视图 =====
  await open(`${origin}/readme-split/${courierSeed}`);
  await until("document.querySelector('.node.ref')", '参考节点');
  await sleep(300);
  await selectNode('ref');
  await until("document.querySelector('.node.ref .toolbar [data-action=\"layer-split\"]')", '拆分按钮');
  await clickIn('.node.ref .toolbar [data-action="layer-split"]');
  await until("document.querySelector('#prompt-bar [data-split=\"instruction\"]')", '拆分面板');
  await clickIn('#prompt-bar [data-action="split-preset"][data-value="custom"]');
  await ev(`{const t=document.querySelector('#prompt-bar [data-split="instruction"]'); t.value='背包、外套、头发、脸'; t.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await ev(`{const c=document.querySelector('#prompt-bar [data-split="count"]'); c.value='4'; c.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await sleep(100);
  await clickIn('#prompt-bar [data-action="split-submit"]');
  await editorOpen('蒙版');
  await sleep(600);
  // 选中「外套」部位，切到魔棒，在外套上点一下让选区描边出现
  await ev(`[...document.querySelectorAll('#le-side .le-part')].find((row) => row.querySelector('.le-name').textContent==='外套').click()`);
  await clickIn('#es-toolbar [data-action="le-tool"][data-value="wand"]');
  const overlay = await boxOf('.le-overlay');
  const at = (fx, fy) => [overlay.x + overlay.w * fx, overlay.y + overlay.h * fy];
  await sleep(300);
  await mouse('mouseMoved', ...at(0.96, 0.08)); // 鼠标放到不遮挡内容的角落
  await sleep(300);
  await shot('03-mask-editor.png');

  // 第 2 步：填补区
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('填补区');
  await sleep(600);
  // 选中「外套」层，让红色斜线（被头发和脸盖住的一圈）所在的层处于当前层
  await ev(`[...document.querySelectorAll('#le-side .le-part')].find((row) => row.querySelector('.le-name').textContent==='外套').click()`);
  await sleep(400);
  await mouse('mouseMoved', ...at(0.96, 0.08));
  await shot('04-fill-region.png');

  // 截图之后：头发、外套勾「此层不需要补画」，只补画背包（演示用 mock 补画只对背包能完美对齐，避免 README 里出现告警徽标）
  for (const name of ['头发', '外套']) {
    await ev(`[...document.querySelectorAll('#le-side .le-part')].find((row) => row.querySelector('.le-name').textContent==='${name}').querySelector('input').click()`);
    await sleep(150);
  }
  // 第 3 步确认 → 拆分完成 → 图层视图
  await clickIn('#editor-panel [data-action="le-next"]');
  await editorOpen('拆分');
  await clickIn('#editor-panel [data-action="le-confirm"]');
  await layerViewOpen();
  try { await until("document.querySelectorAll('#editor-panel .layer-row[data-status=\"ready\"]').length>=5", '全部图层完成', 40_000); }
  catch (e) { console.log(await ev("[...document.querySelectorAll('#editor-panel .layer-row')].map((r) => r.dataset.status + ':' + r.textContent.trim().slice(0, 60)).join(' | ')"), await toastText()); throw e; }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until("document.getElementById('editor-stage').hidden", '回到画布');
  await selectNode('layers');
  await ev("document.querySelector('.node.layers .node-card').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))");
  await layerViewOpen();
  await clickIn('#editor-panel .layer-row:nth-child(4) [data-action="layer-select"]');
  await until("document.querySelector('#editor-panel .layer-card')", '翻修卡');
  await until("document.getElementById('toast').hidden", 'toast 消失', 10_000);
  await ev("(() => { for (let el = document.querySelector('#editor-panel .layer-row'); el; el = el.parentElement) el.scrollTop = 0; })()");
  await mouse('mouseMoved', 720, 880);
  await settle();
  await shot('05-layer-view.png');

  // ===== 06 手机宽度 =====
  await viewport(375, 812);
  await open(`${origin}/`);
  await closeAgent();
  await until("document.querySelectorAll('.node[data-node]').length>=4", '演示节点');
  await clickIn('[data-action="fit"]');
  await sleep(400);
  await selectNode('gen');
  await settle();
  await shot('06-phone-375.png');

  // ===== 07 顶栏更新按钮 =====
  await viewport(1440, 900);
  mock.update = 'new';
  await open(`${origin}/`);
  await ev("localStorage.removeItem('update-dismissed:0.2.0')");
  await send('Page.reload');
  await until("document.readyState==='complete'", '重新加载');
  await until("document.getElementById('update-button') && !document.getElementById('update-button').hidden", '更新按钮', 10_000);
  await closeAgent();
  await settle();
  await shot('07-update-button.png', { x: 0, y: 0, width: 1440, height: 120 });
  mock.update = 'none';

  // ===== 08 颜色对齐前后对比 =====
  if (!existsSync(REAL_FIXTURE)) {
    skipped.push('08-color-align.png（夹具文件不存在）');
  } else {
    let oldSource = '';
    try { oldSource = execFileSync('git', ['show', `${OLD_RUNTIME_REV}:work/runtime.js`], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString(); } catch { /* 取不到旧运行时 */ }
    if (!oldSource) skipped.push(`08-color-align.png（git 里没有 ${OLD_RUNTIME_REV}:work/runtime.js）`);
    else {
      await open(`${origin}/`);
      const fixture = JSON.parse(readFileSync(REAL_FIXTURE, 'utf8'));
      await ev(`window.__fx = ${JSON.stringify(fixture)}; window.__oldSrc = ${JSON.stringify(oldSource)}; 1`);
      const info = await ev(`(async () => {
        const fx = window.__fx;
        const request = { original: fx.original, labelMap: fx.labelMap, parts: fx.parts, partId: fx.partId, fillMask: fx.fillMask, rawDataUrl: fx.rawDataUrl, strength: 'normal' };
        const load = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });
        const modern = window.CanvasRuntime;
        const fresh = await modern.realignLayer(request);
        let legacy;
        try { (0, eval)(window.__oldSrc); legacy = await window.CanvasRuntime.realignLayer(request); }
        finally { window.CanvasRuntime = modern; }
        const [orig, oldImg, newImg, mask] = await Promise.all([load(fx.original.dataUrl), load(legacy.dataUrl), load(fresh.dataUrl), load(fx.fillMask)]);
        const W = orig.naturalWidth, H = orig.naturalHeight;
        const read = (img) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(img, 0, 0, W, H); return x.getImageData(0, 0, W, H); };
        const m = read(mask).data;
        let x0 = W, y0 = H, x1 = 0, y1 = 0;
        for (let i = 0; i < W * H; i++) { const on = m[4 * i + 3] > 0 && (m[4 * i] + m[4 * i + 1] + m[4 * i + 2] > 0 || true) && (m[4 * i] > 127 || m[4 * i + 1] > 127 || m[4 * i + 2] > 127); if (on) { const px = i % W, py = (i / W) | 0; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); } }
        window.__cmp = { orig, oldImg, newImg, mask, W, H, box: [x0, y0, x1, y1] };
        return { W, H, box: [x0, y0, x1, y1], oldMetrics: legacy.metrics, newMetrics: fresh.metrics, oldStage: legacy.stage ?? null, newStage: fresh.stage ?? null };
      })()`);
      console.log('颜色对齐夹具：', JSON.stringify(info));
      writeFileSync(resolve(sandbox, 'align-info.json'), JSON.stringify(info));
      // 在页面里排版：三栏，每栏 420×330 局部，补画层垫品红底色；中心取填补区包围盒边缘附近
      await ev(`(() => {
        const { orig, oldImg, newImg, W, H, box } = window.__cmp;
        document.body.innerHTML = '';
        document.body.style.cssText = 'margin:0;background:#16181d;color:#e8eaf0;font:600 22px -apple-system,"PingFang SC","Helvetica Neue",sans-serif;';
        const cw = 420, ch = 330;
        // 取局部：以填补区右上附近的边缘为中心（避免大片纯色）
        const sx = Math.max(0, Math.min(W - cw, box[0] - 170)), sy = Math.max(0, Math.min(H - ch, Math.round((box[1] + box[3]) / 2) - ch / 2));
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:grid;grid-template-columns:repeat(3,' + cw + 'px);gap:24px;padding:40px 0 32px;width:' + (cw * 3 + 48) + 'px;margin:0 auto;';
        const cell = (title, img, magenta) => {
          const col = document.createElement('div');
          const t = document.createElement('div'); t.textContent = title; t.style.cssText = 'margin-bottom:12px;text-align:center;';
          const c = document.createElement('canvas'); c.width = cw; c.height = ch; c.style.cssText = 'display:block;border-radius:8px;';
          const x = c.getContext('2d');
          if (magenta) { x.fillStyle = '#ff00ff'; x.fillRect(0, 0, cw, ch); }
          x.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
          col.append(t, c); wrap.append(col);
        };
        cell('原图', orig, false);
        cell('模型补画·旧算法', oldImg, true);
        cell('模型补画·新算法', newImg, true);
        document.body.append(wrap);
        document.documentElement.style.background = '#16181d';
      })()`);
      await viewport(1440, 900);
      await sleep(400);
      await shot('08-color-align.png', { x: 0, y: 0, width: 1440, height: 460 });
    }
  }
} finally {
  socket.close();
  if (chrome.exitCode === null && chrome.signalCode === null) { chrome.kill(); await once(chrome, 'exit'); }
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
if (skipped.length) console.warn('已跳过：', skipped.join('；'));
