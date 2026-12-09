/* 画风迁移 · 比例变形（design-style-transfer.md §3、§4）。纯函数，无 DOM，可在 Node 单测。
 * 关键点一律是相对图片宽高的归一化坐标 [x, y]。 */
var RestyleWarp = (() => {
  'use strict';

  // 「6 头身动漫立绘」模板：x 相对身高（以人物中线为 0），y 相对身高（头顶 0、脚底 1）。左右按画面方向。
  const template = Object.freeze({
    headTop: [0, 0], chin: [0, 0.167],
    faceL: [-0.055, 0.105], faceR: [0.055, 0.105],
    eyeLOut: [-0.045, 0.105], eyeLIn: [-0.014, 0.105], eyeLTop: [-0.03, 0.092], eyeLBottom: [-0.03, 0.118],
    eyeROut: [0.045, 0.105], eyeRIn: [0.014, 0.105], eyeRTop: [0.03, 0.092], eyeRBottom: [0.03, 0.118],
    mouth: [0, 0.14],
    neck: [0, 0.19], shoulderL: [-0.1, 0.225], shoulderR: [0.1, 0.225],
    hipL: [-0.065, 0.48], hipR: [0.065, 0.48],
    kneeL: [-0.055, 0.72], kneeR: [0.055, 0.72],
    footL: [-0.05, 1], footR: [0.05, 1],
  });
  const pointNames = Object.freeze(Object.keys(template));
  const bodyPoints = Object.freeze(['shoulderL', 'shoulderR', 'hipL', 'hipR', 'kneeL', 'kneeR', 'footL', 'footR']);
  const metricKeys = Object.freeze(['heads', 'legRatio', 'shoulder', 'faceWidth', 'eyeWidth', 'eyeHeight', 'eyeGap', 'eyePos', 'mouthPos']);
  const bodyMetrics = Object.freeze(['heads', 'legRatio', 'shoulder']);
  const limits = Object.freeze({
    heads: [2, 9], legRatio: [0.45, 0.75], shoulder: [0.7, 2.6], faceWidth: [0.4, 1.2],
    eyeWidth: [0.12, 0.45], eyeHeight: [0.04, 0.35], eyeGap: [0.1, 0.55], eyePos: [0.4, 0.8], mouthPos: [0.6, 0.95],
  });
  const presets = Object.freeze({ q3: 3, moe5: 5, std65: 6.5, real75: 7.5 });

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

  // 人物外接框：透明底按 alpha，否则按与四角中位色的差异。认不出来时返回整张图。
  function silhouette(image) {
    const { data, width, height } = image;
    const corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]
      .map(([x, y]) => { const i = (y * width + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; });
    const median = [0, 1, 2, 3].map((c) => corners.map((p) => p[c]).sort((a, b) => a - b)[1]);
    const clear = median[3] < 32;
    const rows = new Int32Array(height);
    const columns = new Int32Array(width);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const solid = clear ? data[i + 3] > 32
          : data[i + 3] > 32 && Math.abs(data[i] - median[0]) + Math.abs(data[i + 1] - median[1]) + Math.abs(data[i + 2] - median[2]) > 36;
        if (solid) { rows[y]++; columns[x]++; }
      }
    }
    const first = (list, floor) => list.findIndex((count) => count > floor);
    const last = (list, floor) => { for (let i = list.length - 1; i >= 0; i--) if (list[i] > floor) return i; return -1; };
    const top = first(rows, width * 0.004);
    const bottom = last(rows, width * 0.004);
    const left = first(columns, height * 0.004);
    const right = last(columns, height * 0.004);
    if (top < 0 || left < 0 || bottom - top < height * 0.2) return { x: 0, y: 0, width: 1, height: 1 };
    return { x: left / width, y: top / height, width: (right - left + 1) / width, height: (bottom - top + 1) / height };
  }

  // 按模板在人物框里铺一组初始关键点。aspect = 图片宽 / 高。
  function autoPoints(box, aspect) {
    const full = box.width >= 0.999 && box.height >= 0.999;
    const tall = full ? 0.9 : box.height;
    const top = full ? 0.05 : box.y;
    const middle = box.x + box.width / 2;
    return Object.fromEntries(pointNames.map((name) => {
      const [x, y] = template[name];
      return [name, [clamp(middle + x * tall / aspect, 0, 1), clamp(top + y * tall, 0, 1)]];
    }));
  }

  // 归一化坐标 → 以图片高为 1 的等比坐标。
  function metricSpace(points, aspect) {
    const out = {};
    for (const name of pointNames) if (isPoint(points?.[name])) out[name] = [points[name][0] * aspect, points[name][1]];
    return out;
  }

  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // §3.2 比例数值。缺点或身体不可测时对应项为 null。
  function measure(points, aspect, options = {}) {
    const p = metricSpace(points, aspect);
    const out = Object.fromEntries(metricKeys.map((key) => [key, null]));
    const has = (...names) => names.every((name) => p[name]);
    if (!has('headTop', 'chin')) return out;
    const head = p.chin[1] - p.headTop[1];
    if (!(head > 0.005)) return out;
    const face = has('faceL', 'faceR') ? dist(p.faceL, p.faceR) : 0;
    if (face) out.faceWidth = face / head;
    if (has('eyeLOut', 'eyeLIn', 'eyeROut', 'eyeRIn', 'eyeLTop', 'eyeLBottom', 'eyeRTop', 'eyeRBottom')) {
      if (face) {
        out.eyeWidth = (dist(p.eyeLOut, p.eyeLIn) + dist(p.eyeROut, p.eyeRIn)) / 2 / face;
        out.eyeGap = dist(p.eyeLIn, p.eyeRIn) / face;
      }
      out.eyeHeight = (dist(p.eyeLTop, p.eyeLBottom) + dist(p.eyeRTop, p.eyeRBottom)) / 2 / head;
      // 近侧眼宽 / 头高：斜脸时横向量被透视压缩，只有近侧眼还基本可信。
      out.eyeSpan = Math.max(dist(p.eyeLOut, p.eyeLIn), dist(p.eyeROut, p.eyeRIn)) / head;
      const centre = (p.eyeLTop[1] + p.eyeLBottom[1] + p.eyeRTop[1] + p.eyeRBottom[1]) / 4;
      out.eyePos = (centre - p.headTop[1]) / head;
    }
    if (has('mouth')) out.mouthPos = (p.mouth[1] - p.headTop[1]) / head;
    if (!options.bodyUnmeasured && has('neck', 'shoulderL', 'shoulderR', 'hipL', 'hipR', 'footL', 'footR')) {
      const hip = mid(p.hipL, p.hipR);
      const feet = mid(p.footL, p.footR);
      const total = feet[1] - p.headTop[1];
      const torso = hip[1] - p.neck[1];
      const legs = feet[1] - hip[1];
      if (total > head && torso > 0 && legs > 0) {
        out.heads = total / head;
        out.legRatio = legs / (torso + legs);
        out.shoulder = dist(p.shoulderL, p.shoulderR) / head;
      }
    }
    return out;
  }

  // 结果值 = 目标值向风格值插值 strength；预设只决定风格侧头身比；单项覆盖优先。
  // styleTurned：风格图是斜脸，不用它的脸宽、眼距，眼睛大小改用近侧眼宽换算。
  // 眼睛只做等比缩放（眼高跟随眼宽），眼型交给模型去画。
  function blend(target, style, strength, options = {}) {
    const t = clamp(Number.isFinite(strength) ? strength : 0, 0, 1);
    const wanted = { ...style };
    if (presets[options.preset]) wanted.heads = presets[options.preset];
    if (options.styleTurned) {
      wanted.faceWidth = null;
      wanted.eyeGap = null;
      wanted.eyeWidth = style?.eyeSpan && target?.faceWidth ? style.eyeSpan / target.faceWidth : null;
    }
    delete wanted.eyeHeight;
    const out = Object.fromEntries(metricKeys.map((key) => {
      const own = target?.[key] ?? null;
      const forced = options.overrides?.[key];
      if (Number.isFinite(forced)) return [key, clamp(forced, ...limits[key])];
      if (own === null) return [key, null];
      const goal = wanted[key] ?? null;
      return [key, goal === null ? own : own + (clamp(goal, ...limits[key]) - own) * t];
    }));
    if (!Number.isFinite(options.overrides?.eyeHeight) && target?.eyeHeight && target.eyeWidth && target.faceWidth && out.eyeWidth && out.faceWidth) {
      out.eyeHeight = clamp(target.eyeHeight * (out.eyeWidth * out.faceWidth) / (target.eyeWidth * target.faceWidth), ...limits.eyeHeight);
    }
    return out;
  }

  // §3.3 目标关键点：总高度与脚底不动，按新比例从上到下重排。返回归一化坐标。
  function targetPoints(points, metrics, aspect) {
    const p = metricSpace(points, aspect);
    const out = {};
    for (const name of Object.keys(p)) out[name] = p[name].slice();
    const own = measure(points, aspect);
    if (!p.headTop || !p.chin) return normalized(out, aspect);
    const oldHead = p.chin[1] - p.headTop[1];
    const feet = p.footL && p.footR ? mid(p.footL, p.footR) : null;
    const body = own.heads !== null && feet;
    const total = body ? feet[1] - p.headTop[1] : 0;
    const head = body && metrics.heads ? total / metrics.heads : oldHead;
    const scale = head / oldHead;
    const axis = p.faceL && p.faceR ? (p.faceL[0] + p.faceR[0]) / 2 : p.chin[0];
    const top = p.headTop[1];
    // 头部整体等比缩放（以头顶中点为锚），五官再按各自比例摆放。
    const headMap = (point) => [axis + (point[0] - axis) * scale, top + (point[1] - top) * scale];
    for (const name of ['chin', 'faceL', 'faceR', 'mouth', 'headTop']) if (p[name]) out[name] = headMap(p[name]);
    const face = p.faceL && p.faceR ? (metrics.faceWidth ?? own.faceWidth) * head : 0;
    if (face) {
      for (const [name, sign] of [['faceL', -1], ['faceR', 1]]) out[name] = [axis + sign * face / 2, out[name][1]];
    }
    if (p.mouth && metrics.mouthPos) out.mouth[1] = top + metrics.mouthPos * head;
    if (face && own.eyeWidth !== null) {
      const width = (metrics.eyeWidth ?? own.eyeWidth) * face;
      const gap = (metrics.eyeGap ?? own.eyeGap) * face;
      const height = (metrics.eyeHeight ?? own.eyeHeight) * head;
      const centre = top + (metrics.eyePos ?? own.eyePos) * head;
      for (const [side, sign] of [['L', -1], ['R', 1]]) {
        const names = ['Out', 'In', 'Top', 'Bottom'].map((part) => 'eye' + side + part);
        const [outer, inner, upper, lower] = names.map((name) => p[name]);
        const oldCentre = [(outer[0] + inner[0]) / 2, (upper[1] + lower[1]) / 2];
        const oldWidth = Math.abs(outer[0] - inner[0]) || 1;
        const oldHeight = Math.abs(lower[1] - upper[1]) || 1;
        const cx = axis + sign * (gap + width) / 2;
        for (const name of names) {
          out[name] = [cx + (p[name][0] - oldCentre[0]) / oldWidth * width, centre + (p[name][1] - oldCentre[1]) / oldHeight * height];
        }
      }
    }
    if (body) {
      const neckGap = (p.neck[1] - p.chin[1]) / oldHead;
      const neckY = out.chin[1] + neckGap * head;
      const trunk = feet[1] - neckY;
      const legRatio = metrics.legRatio ?? own.legRatio;
      const hip = mid(p.hipL, p.hipR);
      const hipY = feet[1] - trunk * legRatio;
      const torsoScale = (hipY - neckY) / (hip[1] - p.neck[1]);
      const legScale = (feet[1] - hipY) / (feet[1] - hip[1]);
      const neckX = axis + (p.neck[0] - axis) * scale;
      out.neck = [neckX, neckY];
      const shoulderScale = (metrics.shoulder ?? own.shoulder) * head / dist(p.shoulderL, p.shoulderR);
      for (const name of ['shoulderL', 'shoulderR']) {
        out[name] = [neckX + (p[name][0] - p.neck[0]) * shoulderScale, neckY + (p[name][1] - p.neck[1]) * torsoScale];
      }
      const widthScale = Math.sqrt(Math.max(0.01, shoulderScale));
      for (const name of ['hipL', 'hipR']) {
        out[name] = [hip[0] + (p[name][0] - hip[0]) * widthScale, hipY + (p[name][1] - hip[1]) * torsoScale];
      }
      for (const name of ['kneeL', 'kneeR']) {
        if (p[name]) out[name] = [hip[0] + (p[name][0] - hip[0]) * widthScale, hipY + (p[name][1] - hip[1]) * legScale];
      }
      out.footL = p.footL.slice();
      out.footR = p.footR.slice();
    }
    return normalized(out, aspect);
  }

  function normalized(points, aspect) {
    return Object.fromEntries(Object.entries(points).map(([name, p]) => [name, [p[0] / aspect, p[1]]]));
  }

  // 变形所需的控制点对（像素坐标）：关键点 + 跟随头部缩放的虚拟发顶点 + 固定的画布边框锚点。
  function controls(source, target, size, box) {
    const { width, height } = size;
    const pixel = (p) => [p[0] * width, p[1] * height];
    const from = [];
    const to = [];
    const add = (a, b) => { from.push(a); to.push(b); };
    for (const name of pointNames) if (isPoint(source[name]) && isPoint(target[name])) add(pixel(source[name]), pixel(target[name]));
    let pad = 0;
    if (isPoint(source.headTop) && isPoint(source.chin)) {
      const top = pixel(source.headTop);
      const newTop = pixel(target.headTop);
      const chin = pixel(source.chin);
      const head = chin[1] - top[1];
      const scale = (pixel(target.chin)[1] - newTop[1]) / (head || 1);
      const place = (dx, dy) => add([top[0] + dx * head, top[1] + dy * head], [newTop[0] + dx * head * scale, newTop[1] + dy * head * scale]);
      const above = box ? clamp((top[1] - box.y * height) / head, 0, 0.8) : 0.25;
      for (const dx of [-0.75, 0, 0.75]) if (dx || above > 0.05) place(dx, -above);
      for (const dx of [-0.75, 0.75]) place(dx, 0.5);
      const reach = newTop[1] - above * head * scale;
      if (reach < 0) pad = Math.min(Math.ceil(-reach), Math.round(height * 0.15));
    }
    for (const x of [0, width / 2, width]) {
      for (const y of [-pad, height / 2, height]) {
        if (x === width / 2 && y === height / 2) continue;
        add([x, y === -pad ? 0 : y], [x, y]);
      }
    }
    return { from, to, pad };
  }

  // MLS 相似变形（Schaefer 2006）在一点的取值：把 p 空间的 (x, y) 映到 q 空间。
  function mls(p, q, x, y, out) {
    let sw = 0, px = 0, py = 0, qx = 0, qy = 0;
    const weights = mls.weights;
    for (let i = 0; i < p.length; i++) {
      const dx = p[i][0] - x;
      const dy = p[i][1] - y;
      const d = dx * dx + dy * dy;
      if (d < 1e-6) { out[0] = q[i][0]; out[1] = q[i][1]; return out; }
      const w = 1 / d;
      weights[i] = w;
      sw += w; px += w * p[i][0]; py += w * p[i][1]; qx += w * q[i][0]; qy += w * q[i][1];
    }
    px /= sw; py /= sw; qx /= sw; qy /= sw;
    let mu = 0, a = 0, b = 0;
    for (let i = 0; i < p.length; i++) {
      const w = weights[i];
      const ax = p[i][0] - px, ay = p[i][1] - py;
      const bx = q[i][0] - qx, by = q[i][1] - qy;
      mu += w * (ax * ax + ay * ay);
      a += w * (ax * bx + ay * by);
      b += w * (ax * by - ay * bx);
    }
    if (mu < 1e-9) { out[0] = x - px + qx; out[1] = y - py + qy; return out; }
    const vx = x - px, vy = y - py;
    out[0] = qx + (a * vx - b * vy) / mu;
    out[1] = qy + (b * vx + a * vy) / mu;
    return out;
  }
  mls.weights = new Float64Array(256);

  // 反向映射网格：输出画布上每个网格节点该从源图哪个像素取色。
  function buildGrid(control, size, step) {
    const { from, to, pad } = control;
    const width = size.width;
    const height = size.height + pad;
    const cell = step || Math.max(4, Math.ceil(Math.max(width, height) / 128));
    const columns = Math.ceil(width / cell) + 1;
    const rows = Math.ceil(height / cell) + 1;
    const map = new Float32Array(columns * rows * 2);
    const out = [0, 0];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        mls(to, from, column * cell, row * cell - pad, out);
        const i = (row * columns + column) * 2;
        map[i] = out[0];
        map[i + 1] = out[1];
      }
    }
    return { map, columns, rows, cell, width, height, pad };
  }

  // 折叠检查：反向映射的局部面积比（雅可比行列式）。翻转或过度压缩都算折叠。
  function foldCheck(grid) {
    const { map, columns, rows, cell } = grid;
    let min = Infinity, max = -Infinity;
    for (let row = 0; row < rows - 1; row++) {
      for (let column = 0; column < columns - 1; column++) {
        const i = (row * columns + column) * 2;
        const ax = map[i + 2] - map[i], ay = map[i + 3] - map[i + 1];
        const bx = map[i + columns * 2] - map[i], by = map[i + columns * 2 + 1] - map[i + 1];
        const area = (ax * by - ay * bx) / (cell * cell);
        if (area < min) min = area;
        if (area > max) max = area;
      }
    }
    // 反向面积比 max 对应正向最强压缩 1/max。
    return { folded: !(min > 0.05) || max > 1 / 0.35, minArea: min, maxArea: max };
  }

  // 按网格重采样（预乘 alpha 的双线性）。画布外：透明底保持透明，不透明底延伸边缘色。
  function render(image, grid) {
    const { data, width: sw, height: sh } = image;
    const { map, columns, cell, width, height } = grid;
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const gy = y / cell;
      const row = Math.floor(gy);
      const fy = gy - row;
      for (let x = 0; x < width; x++) {
        const gx = x / cell;
        const column = Math.floor(gx);
        const fx = gx - column;
        const i = (row * columns + column) * 2;
        const j = i + columns * 2;
        let sx = (map[i] * (1 - fx) + map[i + 2] * fx) * (1 - fy) + (map[j] * (1 - fx) + map[j + 2] * fx) * fy;
        let sy = (map[i + 1] * (1 - fx) + map[i + 3] * fx) * (1 - fy) + (map[j + 1] * (1 - fx) + map[j + 3] * fx) * fy;
        sx = sx < 0 ? 0 : sx > sw - 1 ? sw - 1 : sx;
        sy = sy < 0 ? 0 : sy > sh - 1 ? sh - 1 : sy;
        const x0 = sx | 0, y0 = sy | 0;
        const x1 = x0 + 1 < sw ? x0 + 1 : x0;
        const y1 = y0 + 1 < sh ? y0 + 1 : y0;
        const tx = sx - x0, ty = sy - y0;
        const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
        const wa = (1 - tx) * (1 - ty) * data[a + 3], wb = tx * (1 - ty) * data[b + 3];
        const wc = (1 - tx) * ty * data[c + 3], wd = tx * ty * data[d + 3];
        const alpha = wa + wb + wc + wd;
        const o = (y * width + x) * 4;
        if (alpha > 0) {
          out[o] = (data[a] * wa + data[b] * wb + data[c] * wc + data[d] * wd) / alpha;
          out[o + 1] = (data[a + 1] * wa + data[b + 1] * wb + data[c + 1] * wc + data[d + 1] * wd) / alpha;
          out[o + 2] = (data[a + 2] * wa + data[b + 2] * wb + data[c + 2] * wc + data[d + 2] * wd) / alpha;
          out[o + 3] = alpha;
        }
      }
    }
    return { data: out, width, height };
  }

  // 一步算出变形网格；折叠时二分降低强度。返回实际使用的强度与目标点。
  function plan({ points, size, box, targetMetrics, styleMetrics, strength, preset, overrides, styleTurned }) {
    const aspect = size.width / size.height;
    const own = measure(points, aspect);
    const attempt = (factor) => {
      const forced = Object.fromEntries(Object.entries(overrides || {})
        .filter(([key, value]) => Number.isFinite(value) && metricKeys.includes(key))
        .map(([key, value]) => [key, own[key] === null ? value : own[key] + (value - own[key]) * factor]));
      const metrics = blend(targetMetrics || own, styleMetrics || {}, strength * factor, { preset, overrides: forced, styleTurned });
      const goal = targetPoints(points, metrics, aspect);
      const grid = buildGrid(controls(points, goal, size, box), size);
      return { metrics, points: goal, grid, factor, fold: foldCheck(grid) };
    };
    let best = attempt(1);
    if (!best.fold.folded) return best;
    let low = 0, high = 1;
    best = attempt(0);
    for (let i = 0; i < 6; i++) {
      const middle = (low + high) / 2;
      const candidate = attempt(middle);
      if (candidate.fold.folded) high = middle;
      else { low = middle; best = candidate; }
    }
    return best;
  }

  // §5.3 画风重绘提示词。references 顺序固定：比例图、角色原图、风格图、（可选）风格脸部。
  const detailLines = {
    strict: '服装纹样、纽扣与绑带的数量和走向、每个饰品的形状都要和角色原图一致。',
    balanced: '主要结构和每件饰品都要保留，极细小的纹样可以按新画风适度概括。',
    loose: '允许按新画风简化细节，但不能删掉或新增服装部件与饰品。',
  };

  // 画法描述里混进的表情、姿势短句会被模型照做，发送前去掉。
  const contentWords = /半阖|半闭|眯|闭眼|张嘴|张口|微笑|笑容|表情|神态|姿势|姿态|侧身|歪头|回眸|构图/;
  const cleanNotes = (notes) => String(notes || '').split(/(?<=[，；。,;])/).filter((part) => !contentWords.test(part)).join('').trim();

  // 识别结果里的分级（N/5），以及「本图没有」一行。分级从文字里拿掉，改成明确的程度描述，避免模型把定性词往重了画。
  const gradeKeys = { 线宽: 'lineWidth', 线色深度: 'lineDark', 反差: 'shadeContrast', 边缘硬度: 'shadeHard', 强度: 'highlight', 饱和度: 'saturation', 对比: 'contrast' };
  function parseGrades(notes) {
    const grades = {};
    let absent = '';
    const kept = [];
    for (const line of String(notes || '').split(/\n+/)) {
      const none = line.match(/^\s*本图没有[:：]\s*(.+)$/);
      if (none) { absent = none[1].trim().replace(/[。.]$/, ''); continue; }
      let text = line;
      for (const [label, key] of Object.entries(gradeKeys)) {
        const m = text.match(new RegExp(label + '\\s*([1-5])\\s*/\\s*5'));
        if (m && !(key in grades)) grades[key] = Number(m[1]);
      }
      text = text.replace(/[。，,；;]?\s*(线宽|线色深度|反差|边缘硬度|强度|饱和度|对比|层数)\s*[0-9]+(\s*\/\s*5)?/g, '').replace(/^\s*[，,；;]+/, '');
      if (text.trim()) kept.push(text.trim().replace(/([^。.])$/, '$1。'));
    }
    return { grades, absent, text: kept.join('') };
  }

  const gradeLines = {
    lineWidth: ['线条极细，外轮廓也只是细线，不要加粗描边', '线条细，外轮廓只比内部线稍粗，不要加粗描边', '线条中等粗细', '外轮廓线较粗', '外轮廓线很粗'],
    lineDark: ['线色很浅，接近所在颜色', '线色浅淡，不用纯黑', '线色是深色但不是纯黑', '线色较深', '线色接近纯黑'],
    shadeContrast: ['阴影极浅，几乎只是轻微变暗', '阴影浅淡，与底色明暗差小', '阴影深浅适中', '阴影较深', '阴影很深、明暗反差大'],
    shadeHard: ['阴影边缘完全柔和、渐变过渡', '阴影边缘柔和、有过渡', '阴影边缘软硬适中', '阴影边缘清晰', '阴影边缘锐利'],
    highlight: ['几乎没有高光', '高光少而弱', '高光适中', '高光较明显', '高光强烈'],
    saturation: ['整体低饱和', '整体饱和度偏低、偏粉彩', '饱和度适中', '饱和度较高', '饱和度很高'],
    contrast: ['整体对比很柔和', '整体对比柔和', '整体对比适中', '整体对比较强', '整体对比强烈'],
  };
  const forceLines = {
    light: '画法只轻度靠拢参考：保留 @角色原图 的大部分质感，只调整线条、阴影和高光的画法方向。',
    medium: '画法向参考靠拢：线条粗细与颜色深浅、阴影反差与边缘软硬、高光强弱、饱和度都按参考的程度来，不要比参考更重，也不要只做调色。',
    strong: '画法尽量贴近参考：线稿、上色、阴影、高光、眼睛与头发都按参考的方式重画，但线条与阴影的轻重仍以参考为准，不要更重。',
  };

  // 先画后变形：模型只换画法，构图与比例保持角色原图，出图后在本地按关键点变形。
  // references 顺序固定：角色原图、（可选）画风脸部、画风局部、画风图。
  // 同一位画师的几张风格图：逐项取能量到的平均值，全都量不到的项为 null。
  function averageMetrics(list) {
    const valid = (list || []).filter((item) => item && typeof item === 'object');
    if (!valid.length) return null;
    const keys = [...new Set(valid.flatMap((item) => Object.keys(item)))];
    return Object.fromEntries(keys.map((key) => {
      const values = valid.map((item) => item[key]).filter((value) => Number.isFinite(value));
      return [key, values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null];
    }));
  }

  function buildPrompt({ notes, detail, styleNames = ['画风图'], transparent, force = 'medium', vector = false, sameArtist = false }) {
    const parsed = parseGrades(notes);
    const clean = cleanNotes(parsed.text);
    const levels = Object.entries(gradeLines).filter(([key]) => parsed.grades[key]).map(([key, list]) => list[parsed.grades[key] - 1]);
    const sources = styleNames.map((name) => '@' + name).join(' 与 ');
    const avoid = [...new Set([...parsed.absent.split(/[、，,；;]/),
      (parsed.grades.lineWidth || 3) <= 2 || (parsed.grades.lineDark || 3) <= 2 ? '纯黑粗描边' : '',
      (parsed.grades.shadeContrast || 3) <= 2 || (parsed.grades.shadeHard || 3) <= 2 ? '高反差硬边阴影' : ''].map((item) => item.trim()).filter(Boolean))].join('、');
    return [
      '任务：把 @角色原图 换一种画法重画。输出完整全身立绘，只有一个角色。',
      '构图：画布比例、取景、人物在画面中的位置和大小、头身比、五官位置和大小都与 @角色原图 完全一致，逐处对齐，方便叠图比对；不要放大、缩小或移动人物。',
      '姿势与表情：身体朝向、站姿、手脚位置、视线、眼睛睁开程度和嘴型全部与 @角色原图 一致。',
      '角色内容：发型、发色、瞳色、服装、每件配饰和配色以 @角色原图 为准逐件保留，不增不减。' + (detailLines[detail] || detailLines.balanced),
      '画法：把线稿、上色、阴影、高光、眼睛与头发的画法改成 ' + sources + ' 的风格。' + (forceLines[force] || forceLines.medium) +
        (levels.length ? '程度：' + levels.join('；') + '。' : '') + (clean ? '画法要点：' + clean : ''),
      ...(sameArtist ? ['画风参考：' + sources + ' 出自同一位画师的几张作品，取它们共同的画法，不要偏向其中某一张的角色。'] : []),
      '禁止：画风参考只提供画法，不要借用其中的发型、服装、耳朵、尾巴、光环、道具、姿势、表情、背景、构图和文字水印。' +
        (avoid ? '不要出现：' + avoid + '。' : ''),
      '呈现：日常、得体的立绘，服装按原图完整穿着，不突出身体部位。',
      '背景：' + (transparent ? '透明背景。' : '纯白背景。'),
      ...(vector ? ['矢量：用干净的色块与路径表现上述画法，线稿与阴影按参考的轻重分层，保持可编辑。'] : []),
    ].join('\n');
  }

  // 模型出图后人物可能整体平移或缩放：按两张图的人物框把关键点映射过去。
  function remapPoints(points, from, to) {
    if (!from || !to || !(from.width > 0) || !(from.height > 0)) return points;
    return Object.fromEntries(Object.entries(points).filter(([, p]) => isPoint(p)).map(([name, [x, y]]) =>
      [name, [clamp(to.x + (x - from.x) / from.width * to.width, 0, 1), clamp(to.y + (y - from.y) / from.height * to.height, 0, 1)]]));
  }

  // 风格图脸部裁切框（像素），取不到头部点时返回 null。
  function faceBox(points, size) {
    if (!isPoint(points?.headTop) || !isPoint(points?.chin)) return null;
    const head = (points.chin[1] - points.headTop[1]) * size.height;
    if (!(head > 8)) return null;
    const cx = (points.faceL && points.faceR ? (points.faceL[0] + points.faceR[0]) / 2 : points.chin[0]) * size.width;
    const side = head * 1.4;
    const x = Math.round(clamp(cx - side / 2, 0, size.width - 1));
    const y = Math.round(clamp(points.headTop[1] * size.height - head * 0.2, 0, size.height - 1));
    return { x, y, width: Math.round(Math.min(side, size.width - x)), height: Math.round(Math.min(side, size.height - y)) };
  }

  // 下巴以下的一块上色样本，用来传达阴影与质感，又不带整体构图。
  function patchBox(points, size) {
    const face = faceBox(points, size);
    if (!face) return null;
    const y = Math.round(points.chin[1] * size.height);
    const height = Math.min(face.height, size.height - y);
    return height >= 16 ? { x: face.x, y, width: face.width, height } : null;
  }

  const meanRow = (points,left,right) => isPoint(points?.[left]) && isPoint(points?.[right])
    ? (points[left][1]+points[right][1])/2 : null;

  function flowMeasure(points, { width=0,height=0,labels,silhouette,parts=[],tail=false } = {}) {
    const feet=meanRow(points,'footL','footR');
    const hips=meanRow(points,'hipL','hipR');
    const crown=isPoint(points?.headTop) ? points.headTop[1] : null;
    const chin=isPoint(points?.chin) ? points.chin[1] : null;
    const neck=isPoint(points?.neck) ? points.neck[1] : null;
    const pairedFeet=feet!==null && Math.abs(points.footL[0]-points.footR[0])>0.002;
    const heads=pairedFeet && crown!==null && chin!==null && crown<chin && chin<feet ? (feet-crown)/(chin-crown) : null;
    const legRatio=pairedFeet && neck!==null && hips!==null && neck<hips && hips<feet ? (feet-hips)/(feet-neck) : null;
    const tails=parts.filter((part) => part.kind==='tail').map((part) => part.index);
    const legs=parts.filter((part) => /^(?:leg|sock|foot|shoe)$/.test(part.kind)).map((part) => part.index);
    const tailSet=new Set(tails), legSet=new Set(legs);
    const seenTails=new Set();
    let left=width,right=-1,bottom=-1;
    if (labels || silhouette) for (let i=0;i<width*height;i++) {
      const label=labels?.[i];
      if (tailSet.has(label)) {
        seenTails.add(label);
        left=Math.min(left,i%width);
        right=Math.max(right,i%width);
      }
      if (legSet.size ? legSet.has(label) : silhouette?.[i]) bottom=Math.floor(i/width);
    }
    const marked=tail && isPoint(points?.tailL) && isPoint(points?.tailR);
    const span=seenTails.size>=2 ? right-left+1 : marked ? Math.round(Math.abs(points.tailL[0]-points.tailR[0])*(width-1))+1 : null;
    const markedSoles=isPoint(points?.soleL) && isPoint(points?.soleR);
    const measuredBottom=markedSoles ? Math.round(Math.max(points.soleL[1],points.soleR[1])*(height-1)) : bottom;
    return {heads,legRatio,span,spanRatio:span===null || !width ? null : span/width,spanMethod:seenTails.size>=2?'标签':marked?'手标':null,
      clearance:measuredBottom<0 ? null : height-1-measuredBottom,clearanceMethod:markedSoles?'手标':legSet.size?'腿足标签':'轮廓'};
  }

  function segmentValue(x, from, to) {
    for (let i=1;i<from.length;i++) if (x<=from[i]) return to[i-1]+(to[i]-to[i-1])*(x-from[i-1])/(from[i]-from[i-1]);
    return to.at(-1);
  }

  function flowPlan(points, { heads, legRatio, anchor='feet', skirtOnly=false } = {}) {
    const measures=flowMeasure(points);
    const controlsComplete=Object.values(points).filter(isPoint).every((point) => point[0]>=0 && point[0]<=1 && point[1]>=0 && point[1]<=1);
    if (!controlsComplete) throw new Error('关键点超出画布。');
    if (heads==null && legRatio==null && !skirtOnly) return {source:[0,1],target:[0,1],rows:[0,1],scales:[1,1],center:0.5,points};
    const actualHeads=measures.heads, actualLeg=measures.legRatio;
    if (actualHeads==null || actualLeg==null) throw new Error('请校准头冠、下巴、颈根、双髋和两只可见脚底。');
    heads ??= actualHeads;
    legRatio ??= actualLeg;
    if (!Number.isFinite(heads) || heads<2 || heads>12 || !Number.isFinite(legRatio) || legRatio<=0.1 || legRatio>=0.95) {
      throw new Error('目标头身须在 2–12 之间，目标腿长须在 10%–95% 之间。');
    }
    const top=points.headTop[1], chin=points.chin[1], neck=points.neck[1], center=points.chin[0];
    const hip=meanRow(points,'hipL','hipR'), feet=meanRow(points,'footL','footR');
    const knee=meanRow(points,'kneeL','kneeR') ?? (hip+feet)/2;
    const ankle=meanRow(points,'ankleL','ankleR') ?? feet-(feet-knee)*0.22;
    const scale=skirtOnly ? 1 : (feet-top)/(heads*(chin-top));
    const lockFeet=anchor!=='crown' || skirtOnly;
    const lockCrown=anchor!=='feet' || skirtOnly;
    const targetTop=lockCrown ? top : top+(1-scale)*(chin-top)*0.25;
    const targetFeet=skirtOnly ? (hip-legRatio*neck)/(1-legRatio) : lockFeet ? feet : feet+(1-scale)*(feet-neck)*0.08;
    const headScale=skirtOnly ? 1 : (targetFeet-targetTop)/(heads*(chin-top));
    const headY=(y) => targetTop+(y-top)*headScale;
    const targetHip=targetFeet-(targetFeet-headY(neck))*legRatio;
    let source, target, rows, scales;
    if (skirtOnly) {
      const hem=isPoint(points.hem) ? points.hem[1] : (hip+knee)/2;
      const kneeTop=knee-(knee-hem)*0.12, kneeBottom=knee+(ankle-knee)*0.18;
      const footShift=targetFeet-feet;
      const kneeShift=footShift*0.46;
      // Move the knee and the ankle/sole as continuous sections, with length
      // distributed between their protected rows.
      const footBottom=Math.max(points.footL[1],points.footR[1]);
      source=[0,hem,kneeTop,kneeBottom,ankle,footBottom,1];
      target=[0,hem,kneeTop+kneeShift,kneeBottom+kneeShift,ankle+footShift,footBottom+footShift,1];
      rows=[0,1]; scales=[1,1];
    } else {
      const topOrnament=top*0.62;
      const targetKnee=targetHip+(targetFeet-targetHip)*(knee-hip)/(feet-hip);
      const targetAnkle=ankle+(targetFeet-feet);
      source=[0,topOrnament,top,chin,neck,hip,knee,ankle,1];
      target=[0,headY(topOrnament),targetTop,headY(chin),headY(neck),targetHip,targetKnee,targetAnkle,1];
      const soleAnchors = [points.footL[1],points.footR[1]].filter((y) => y>ankle && y<1).sort((a,b) => a-b);
      for (const y of new Set(soleAnchors)) {
        source.splice(-1,0,y);
        target.splice(-1,0,y+targetFeet-feet);
      }
      if (top===0 && targetTop===0) { source.splice(1,2); target.splice(1,2); }
      rows=[0,chin,neck+(hip-neck)*0.75,hip,knee,1];
      const taper=Math.max(0,1-headScale);
      scales=[headScale,headScale,1-taper*0.065,1-taper*0.036,1-taper*0.05,1];
    }
    if (source.some((y,i) => i && y-source[i-1]<1e-7) || target.some((y,i) => i && y-target[i-1]<1e-7)) {
      throw new Error('锚点顺序或目标比例导致映射折回，请调整锚点或减小变化。');
    }
    const mapPoint=([x,y]) => [center+(x-center)*segmentValue(y,rows,scales),segmentValue(y,source,target)];
    const mapped=Object.fromEntries(Object.entries(points).filter(([,p]) => isPoint(p)).map(([key,p]) => [key,mapPoint(p)]));
    return {source,target,rows,scales,center,points:mapped,skirtOnly};
  }

  function sampleFlowColor(input, output, offset, width, height, x, y) {
    const x0=Math.floor(x),y0=Math.floor(y);
    const xx=x-x0, yy=y-y0;
    let alpha=0,red=0,green=0,blue=0;
    for (let j=0;j<2;j++) for (let i=0;i<2;i++) {
      if (x0+i<0 || x0+i>=width || y0+j<0 || y0+j>=height) continue;
      const at=((y0+j)*width+x0+i)*4;
      const weight=(i?xx:1-xx)*(j?yy:1-yy)*input[at+3];
      alpha+=weight;
      red+=input[at]*weight; green+=input[at+1]*weight; blue+=input[at+2]*weight;
    }
    output[offset+3]=alpha;
    if (alpha) {
      output[offset]=red/alpha; output[offset+1]=green/alpha; output[offset+2]=blue/alpha;
    }
  }

  function flowRender(grid, plan) {
    const {width,height,pixels,labels,silhouette}=grid;
    const color=new Uint8ClampedArray(pixels.length);
    const mappedLabels=labels && new Uint8Array(labels.length);
    const mappedSolid=silhouette && new Uint8Array(silhouette.length);
    const lastX=Math.max(1,width-1),lastY=Math.max(1,height-1);
    let cropped=false;
    for (let y=0;y<height;y++) {
      const sourceY=segmentValue(y/lastY,plan.target,plan.source);
      const scale=segmentValue(sourceY,plan.rows,plan.scales);
      const yy=sourceY*lastY,sy=Math.round(yy);
      for (let x=0;x<width;x++) {
        const sx=(plan.center+(x/lastX-plan.center)/scale)*lastX;
        const ix=Math.round(sx), offset=y*width+x;
        sampleFlowColor(pixels,color,offset*4,width,height,sx,yy);
        if (ix<0 || ix>=width) continue;
        if (mappedLabels) mappedLabels[offset]=labels[sy*width+ix];
        if (mappedSolid) mappedSolid[offset]=silhouette[sy*width+ix];
      }
      if (!silhouette) continue;
      const scaleAtSource=segmentValue(y/lastY,plan.rows,plan.scales);
      if (scaleAtSource>1) for (let x=0;x<width;x++) if (silhouette[y*width+x]) {
        const forward=plan.center+(x/lastX-plan.center)*scaleAtSource;
        if (forward<0 || forward>1) cropped=true;
      }
    }
    return {width,height,pixels:color,labels:mappedLabels,silhouette:mappedSolid,cropped};
  }

  function flowPatch(image, settings, base = null) {
    const {width,height,pixels}=image;
    const {mode,region,destination,dx=0,dy=0,scaleX=1,scaleY=1,angle=0,axis=0,feather=8,
      side='left',fixed=0.8,restore}=settings;
    const rect=(value) => {
      const [x0,y0,x1,y1]=Array.isArray(value) ? value : [];
      if ([x0,y0,x1,y1].some((v) => !Number.isFinite(v) || v<0 || v>1) || x1<=x0 || y1<=y0) {
        throw new Error('请先框出有效范围。');
      }
      return [x0*width,y0*height,x1*width,y1*height];
    };
    const bounds=rect(region);
    const restoreBounds=restore ? rect(restore) : null;
    const [left,top,right,bottom]=bounds;
    const center=[(left+right)/2,(top+bottom)/2];
    const patch=pixels.slice(), replacement=new Uint8ClampedArray(4);
    const edge=(x,y,box,soft=feather) => {
      const distance=Math.min(x-box[0],y-box[1],box[2]-x,box[3]-y);
      if (distance<0) return 0;
      return soft<=0 ? 1 : clamp((distance+0.5)/soft,0,1);
    };
    const blendPixel=(at,source,weight,sourceOffset=0) => {
      const oldAlpha=patch[at+3]*(1-weight), newAlpha=source[sourceOffset+3]*weight;
      const sum=oldAlpha+newAlpha;
      if (sum) for (let channel=0;channel<3;channel++) {
        patch[at+channel]=(patch[at+channel]*oldAlpha+source[sourceOffset+channel]*newAlpha)/sum;
      }
      patch[at+3]=sum;
    };
    if (![dx,dy,scaleX,scaleY,angle,axis,feather,fixed].every(Number.isFinite) || !['edge','transform','copy'].includes(mode) ||
        scaleX<0.05 || scaleY<0.05 || scaleX>6 || scaleY>6 || feather<0 || fixed<=0 || fixed>=1) throw new Error('局部变换参数无效。');
    if (mode==='edge') {
      const limit=(right-left)*fixed;
      if (Math.abs(dx)>=limit*0.45) throw new Error('位移过大会折回，请扩大选区或减小位移。');
      for (let y=Math.max(0,Math.ceil(top));y<Math.min(height,Math.ceil(bottom));y++) {
        for (let x=Math.max(0,Math.ceil(left));x<Math.min(width,Math.ceil(right));x++) {
          const fromEdge=side==='right'?right-x:x-left;
          const ramp=clamp(fromEdge/limit,0,1);
          const weight=1-ramp*ramp*(3-2*ramp);
          const transition=edge(x,y,bounds,Math.max(1,feather));
          if (!weight || !transition || !dx) continue;
          const sx=clamp(x-dx*weight*transition,left,right-1);
          sampleFlowColor(pixels,replacement,0,width,height,sx,y);
          patch.set(replacement,4*(y*width+x));
        }
      }
    } else {
      const target=destination?.length===2 && destination.every((v) => Number.isFinite(v) && v>=0 && v<=1)
        ? [destination[0]*width+dx,destination[1]*height+dy] : [center[0]+dx,center[1]+dy];
      const rotate=([x,y],a) => [Math.cos(a)*x-Math.sin(a)*y,Math.sin(a)*x+Math.cos(a)*y];
      const axisRad=axis*Math.PI/180, rad=angle*Math.PI/180;
      const forward=(x,y) => {
        const aligned=rotate([x-center[0],y-center[1]],-axisRad);
        const projected=rotate([aligned[0]*scaleX,aligned[1]*scaleY],axisRad+rad);
        return [target[0]+projected[0],target[1]+projected[1]];
      };
      const corners=[[left,top],[right,top],[left,bottom],[right,bottom]].map(([x,y]) => forward(x,y));
      const targetRect=[Math.min(...corners.map(([x]) => x)),Math.min(...corners.map(([,y]) => y)),
        Math.max(...corners.map(([x]) => x)),Math.max(...corners.map(([,y]) => y))];
      if (targetRect[0]<0 || targetRect[1]<0 || targetRect[2]>width || targetRect[3]>height) throw new Error('变换后的选区会被画布裁切。');
      if (mode==='transform') {
        // Clear the old patch using a same-grid base when available. Otherwise extend the nearest edge.
        for (let y=Math.ceil(top);y<Math.min(height,Math.ceil(bottom));y++) for (let x=Math.ceil(left);x<Math.min(width,Math.ceil(right));x++) {
          const at=4*(y*width+x);
          if (base?.length===patch.length) blendPixel(at,base,edge(x,y,bounds),at);
          else {
            const weights=[x-left,y-top,right-x,bottom-y];
            const nearest=weights.indexOf(Math.min(...weights));
            const rx=nearest===0?left-1:nearest===2?right+1:x;
            const ry=nearest===1?top-1:nearest===3?bottom+1:y;
            sampleFlowColor(pixels,replacement,0,width,height,clamp(rx,0,width-1),clamp(ry,0,height-1));
            blendPixel(at,replacement,edge(x,y,bounds));
          }
        }
      }
      for (let y=Math.floor(targetRect[1]);y<Math.ceil(targetRect[3]);y++) for (let x=Math.floor(targetRect[0]);x<Math.ceil(targetRect[2]);x++) {
        const aligned=rotate([x-target[0],y-target[1]],-axisRad-rad);
        const [u,v]=rotate([aligned[0]/scaleX,aligned[1]/scaleY],axisRad);
        const sx=center[0]+u,sy=center[1]+v;
        const amount=edge(sx,sy,bounds,feather/Math.max(scaleX,scaleY));
        if (!amount) continue;
        sampleFlowColor(pixels,replacement,0,width,height,sx,sy);
        blendPixel(4*(y*width+x),replacement,amount);
      }
    }
    if (restoreBounds) {
      const original=base?.length===patch.length ? base : pixels;
      const [a,b,c,d]=restoreBounds;
      for (let y=Math.ceil(b);y<Math.ceil(d);y++) for (let x=Math.ceil(a);x<Math.ceil(c);x++) {
        const at=4*(y*width+x);
        blendPixel(at,original,edge(x,y,restoreBounds),at);
      }
    }
    return {width,height,pixels:patch};
  }

  return Object.freeze({
    flowMeasure, flowPlan, flowRender, flowPatch,
    buildPrompt, averageMetrics, parseGrades, cleanNotes, remapPoints, faceBox, patchBox,
    pointNames, bodyPoints, metricKeys, bodyMetrics, limits, presets,
    silhouette, autoPoints, measure, blend, targetPoints, controls, buildGrid, foldCheck, render, plan,
  });
})();
