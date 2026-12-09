// 画风迁移关键点识别：本地图像分析、/keypoints 的 Vision 与规范点、可选 AI 关键点。
// 坐标一律为 [0,1] 归一化、原点左上角，左右按画面左右。纯函数，可在 node 测试。
const RestyleDetect = (() => {
  const LIMIT = 640;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const mul = (a, k) => [a[0] * k, a[1] * k];
  const len = (a) => Math.hypot(a[0], a[1]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  // 缩到长边 640 以内（盒式平均），透明像素按背景处理。
  function shrink(image) {
    const { width, height, data } = image;
    const k = Math.max(1, Math.max(width, height) / LIMIT);
    const w = Math.max(1, Math.round(width / k)), h = Math.max(1, Math.round(height / k));
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor(y * height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / h));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x * width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / w));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * width + xx) * 4;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; n++;
        }
        const o = (y * w + x) * 4;
        out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
      }
    }
    return { width: w, height: h, data: out };
  }

  // 每个像素的分类：0 背景，1 前景其他，2 皮肤，3 特征（深色或高饱和的非皮肤）。
  function classify(img) {
    const { width: w, height: h, data } = img;
    const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => (y * w + x) * 4);
    const median = [0, 1, 2, 3].map((c) => corners.map((i) => data[i + c]).sort((a, b) => a - b)[1]);
    const clear = median[3] < 32;
    const kind = new Uint8Array(w * h);
    const lum = new Float32Array(w * h);
    for (let p = 0; p < w * h; p++) {
      const i = p * 4, r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      const L = 0.299 * r + 0.587 * g + 0.114 * b;
      lum[p] = L;
      const back = clear ? a <= 32 : a <= 32 || Math.abs(r - median[0]) + Math.abs(g - median[1]) + Math.abs(b - median[2]) <= 30;
      if (back) continue;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const s = max ? (max - min) / max : 0;
      let hue = 0;
      if (max > min) {
        if (max === r) hue = ((g - b) / (max - min) + 6) % 6;
        else if (max === g) hue = (b - r) / (max - min) + 2;
        else hue = (r - g) / (max - min) + 4;
        hue *= 60;
      }
      // 粉色、玫红衣物常被当成皮肤：偏品红的只在低饱和时算皮肤。
      const skin = L > 145 && r >= g && r - b >= 8 && s >= 0.04 && s <= 0.45 && (hue <= 42 || (hue >= 345 && s <= 0.22));
      kind[p] = skin ? 2 : (L < 150 || s > 0.3) ? 3 : 1;
    }
    return { kind, lum, w, h };
  }

  function components(mask, w, h, minArea) {
    const label = new Int32Array(w * h).fill(-1);
    const list = [];
    const stack = [];
    for (let start = 0; start < w * h; start++) {
      if (!mask[start] || label[start] >= 0) continue;
      const pixels = [];
      label[start] = list.length;
      stack.push(start);
      while (stack.length) {
        const p = stack.pop();
        pixels.push(p);
        const x = p % w, y = (p - x) / w;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (mask[q] && label[q] < 0) { label[q] = list.length; stack.push(q); }
        }
      }
      if (pixels.length < minArea) { list.push(null); continue; }
      let sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (const p of pixels) {
        const x = p % w, y = (p - x) / w;
        sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      list.push({ pixels, area: pixels.length, cx: sx / pixels.length, cy: sy / pixels.length, x0, y0, x1, y1 });
    }
    return list.filter(Boolean);
  }

  // 被皮肤围住的特征像素：下方有皮肤，且左或右有皮肤。眼睛、眉毛、嘴都会落在这里。
  function enclosed(cls) {
    const { kind, w, h } = cls;
    const d = Math.max(3, Math.round(Math.max(w, h) * 0.012));
    const out = new Uint8Array(w * h);
    const skinAt = (x, y) => x >= 0 && y >= 0 && x < w && y < h && kind[y * w + x] === 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (kind[y * w + x] !== 3) continue;
      let below = false, left = false, right = false;
      for (let k = 1; k <= d && !below; k++) below = skinAt(x, y + k);
      if (!below) continue;
      for (let k = 1; k <= d * 2 && !(left && right); k++) { left = left || skinAt(x - k, y); right = right || skinAt(x + k, y); }
      if (left || right) out[y * w + x] = 1;
    }
    return out;
  }

  // 沿线段采样皮肤比例。
  function skinRatio(cls, a, b) {
    const n = Math.max(4, Math.round(len(sub(b, a))));
    let hit = 0;
    for (let i = 0; i <= n; i++) {
      const x = Math.round(a[0] + (b[0] - a[0]) * i / n), y = Math.round(a[1] + (b[1] - a[1]) * i / n);
      if (x >= 0 && y >= 0 && x < cls.w && y < cls.h && cls.kind[y * cls.w + x] === 2) hit++;
    }
    return hit / (n + 1);
  }

  // 选眼睛：成对、大小相近、近水平、两眼之间与下方是皮肤；有 Vision/AI 提示时靠近提示的加分。
  function findEyes(cls, blobs, hints) {
    const { w, h, kind } = cls;
    // 人物纵向范围：脸一般在人物上部，越往下越不可能。
    let top = -1, bottom = -1;
    for (let y = 0; y < h && top < 0; y++) { let n = 0; for (let x = 0; x < w; x++) if (kind[y * w + x]) n++; if (n > w * 0.01) top = y; }
    for (let y = h - 1; y >= 0 && bottom < 0; y--) { let n = 0; for (let x = 0; x < w; x++) if (kind[y * w + x]) n++; if (n > w * 0.01) bottom = y; }
    if (top < 0 || bottom <= top) { top = 0; bottom = h - 1; }
    const diag = Math.hypot(w, h);
    const usable = blobs.filter((b) => {
      const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
      return b.area >= 6 && bw <= w * 0.25 && bh <= h * 0.12 && bw / bh <= 6 && bh / bw <= 3;
    });
    let best = null, second = null;
    for (let i = 0; i < usable.length; i++) for (let j = i + 1; j < usable.length; j++) {
      let a = usable[i], b = usable[j];
      if (a.cx > b.cx) [a, b] = [b, a];
      const dx = b.cx - a.cx, dy = b.cy - a.cy;
      if (dx <= 0 || Math.abs(dy) > dx * 0.7) continue;
      const wa = a.x1 - a.x0 + 1, wb = b.x1 - b.x0 + 1;
      const mean = (wa + wb) / 2;
      const gap = Math.hypot(dx, dy);
      if (gap < mean * 1.1 || gap > mean * 5) continue;
      const ratio = Math.min(a.area, b.area) / Math.max(a.area, b.area);
      if (ratio < 0.18) continue;
      const between = skinRatio(cls, [a.x1 + 1, a.cy], [b.x0 - 1, b.cy]);
      if (between < 0.25) continue;
      const down = [-dy / gap, dx / gap];
      const reach = gap * 0.45;
      const under = (skinRatio(cls, [a.cx, a.cy], add([a.cx, a.cy], mul(down, reach))) + skinRatio(cls, [b.cx, b.cy], add([b.cx, b.cy], mul(down, reach)))) / 2;
      if (under < 0.3) continue;
      // 脸颊：两眼下方 0.25D–0.75D、横向 ±0.6D 的区域应以皮肤为主。
      let cheekSkin = 0, cheekN = 0;
      const eyeMid = [(a.cx + b.cx) / 2, (a.cy + b.cy) / 2];
      const along = [dx / gap, dy / gap];
      for (let t = 0.25; t <= 0.75; t += 0.1) for (let k = -0.6; k <= 0.6; k += 0.15) {
        const q = add(eyeMid, add(mul(down, gap * t), mul(along, gap * k)));
        const x = Math.round(q[0]), y = Math.round(q[1]);
        cheekN++;
        if (x >= 0 && y >= 0 && x < w && y < h && kind[y * w + x] === 2) cheekSkin++;
      }
      const cheek = cheekSkin / cheekN;
      if (cheek < 0.35) continue;
      // 眼睛通常比眉毛更厚：按色块高度加权。
      const thick = Math.min(a.y1 - a.y0 + 1, b.y1 - b.y0 + 1) / (gap * 0.2);
      let score = Math.sqrt(ratio) * between * under * cheek * cheek * Math.sqrt(Math.min(a.area, b.area)) * Math.min(1.5, thick);
      const rel = ((a.cy + b.cy) / 2 - top) / (bottom - top);
      score *= rel <= 0.3 ? 1 : Math.max(0.005, Math.exp(-(rel - 0.3) * 16));
      if (hints) {
        const center = [(a.cx + b.cx) / 2, (a.cy + b.cy) / 2];
        const off = len(sub(center, [hints[0] * w, hints[1] * h])) / diag;
        score *= off < 0.03 ? 3 : off < 0.08 ? 1.5 : 0.4;
      }
      const item = { a, b, score, gap };
      if (!best || score > best.score) { if (best && best.a !== a && best.a !== b && best.b !== a && best.b !== b) second = best; else if (second && (second.a === a || second.a === b || second.b === a || second.b === b)) second = null; best = item; }
      else if ((!second || score > second.score) && best.a !== a && best.a !== b && best.b !== a && best.b !== b) second = item;
      if (findEyes.trace) findEyes.trace.push({ a: [a.cx / w, a.cy / h], b: [b.cx / w, b.cy / h], score, ratio, between, under, rel, cheek });
    }
    // 第二名（不共用色块）分数接近时，说明画面里有别的像脸的地方，把握降低。
    if (best) best.margin = second ? best.score / second.score : 9;
    return best;
  }

  // 「被皮肤围住」会切掉眼睛上半（上方是刘海），选定后把相连的特征像素补回来，范围限制在色块附近。
  function grow(cls, blob) {
    const { kind, w } = cls;
    const bw = blob.x1 - blob.x0 + 1, bh = blob.y1 - blob.y0 + 1;
    // 色块已经够高（眼睛一般高宽比 0.5 以上）就不补，免得连上刘海和眉毛。
    if (bh >= bw * 0.5) return blob;
    const x0 = Math.max(0, Math.floor(blob.x0 - bw * 0.05)), x1 = Math.min(w - 1, Math.ceil(blob.x1 + bw * 0.05));
    const y0 = Math.max(0, Math.floor(blob.y1 - bw * 0.75)), y1 = blob.y1;
    const seen = new Set(blob.pixels);
    const stack = [...blob.pixels];
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = (p - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
        const q = ny * w + nx;
        if (!seen.has(q) && kind[q] === 3) { seen.add(q); stack.push(q); }
      }
    }
    const pixels = [...seen];
    let sx = 0, sy = 0;
    for (const p of pixels) { sx += p % w; sy += (p - p % w) / w; }
    return { ...blob, pixels, cx: sx / pixels.length, cy: sy / pixels.length };
  }

  // 一只眼的四个点。色块常连着睫毛尾、发丝：先用中位数定中心，只在中心横带内取左右端（去掉两端 3% 的零散像素），
  // 再在中段取最高/最低。
  function eyePoints(blob, w, axis, center, cls = null) {
    const down = [-axis[1], axis[0]];
    const xs = blob.pixels.map((p) => p % w).sort((a, b) => a - b);
    const ys = blob.pixels.map((p) => (p - p % w) / w).sort((a, b) => a - b);
    const c = [xs[xs.length >> 1], ys[ys.length >> 1]];
    const rows = blob.pixels.map((p) => { const x = p % w, y = (p - x) / w; const v = sub([x, y], c); return [dot(v, axis), dot(v, down), x, y]; });
    const spread = rows.map((r) => Math.abs(r[1])).sort((a, b) => a - b);
    const band = Math.max(2, spread[Math.floor(spread.length * 0.8)] * 1.2);
    const core = rows.filter((r) => Math.abs(r[1]) <= band).sort((a, b) => a[0] - b[0]);
    const cut = Math.floor(core.length * 0.03);
    const loR = core[cut] || rows[0], hiR = core[core.length - 1 - cut] || rows[rows.length - 1];
    const lo = loR[0], hi = hiR[0];
    let loP = [loR[2], loR[3]], hiP = [hiR[2], hiR[3]];
    let top = Infinity, bottom = -Infinity, topP = c, bottomP = c;
    for (const [t, sd, x, y] of rows) {
      if (t < lo + (hi - lo) * 0.25 || t > hi - (hi - lo) * 0.25 || Math.abs(sd) > band * 1.6) continue;
      if (sd < top) { top = sd; topP = [x, y]; }
      if (sd > bottom) { bottom = sd; bottomP = [x, y]; }
    }
    // 上眼睑上方没有皮肤，会被「被皮肤围住」切掉：从最高点沿列往上补连续的特征像素。
    if (cls) {
      let x = topP[0], y = topP[1], k = 0;
      const cap = (hi - lo) * 0.45;
      while (k < cap && y - 1 >= 0 && cls.kind[(y - 1) * w + x] === 3) { y--; k++; }
      // 一直连到上限多半是连上了刘海，放弃补。
      if (k < cap) topP = [x, y];
    }
    const outerIsLo = dot(sub(c, center), axis) < 0;
    return { out: outerIsLo ? loP : hiP, in: outerIsLo ? hiP : loP, top: topP, bottom: bottomP, center: c, width: hi - lo };
  }

  // 沿方向找第一处离开皮肤（轮廓线或换成别的东西）的位置。
  // 轮廓线缩图后会变淡，所以亮度明显低于起点附近的皮肤也算离开。
  function march(cls, from, dir, start, end, step = 1) {
    const { kind, lum, w, h } = cls;
    let run = 0, base = 0, n = 0;
    for (let t = start; t <= end; t += step) {
      const x = Math.round(from[0] + dir[0] * t), y = Math.round(from[1] + dir[1] * t);
      if (x < 0 || y < 0 || x >= w || y >= h) return t;
      const p = y * w + x;
      const skin = kind[p] === 2 && (n < 2 || lum[p] > base / n - 22);
      if (skin && run === 0) { base += lum[p]; n++; }
      run = skin ? 0 : run + 1;
      if (run >= 2) return t - step;
    }
    return null;
  }

  function detectFace(cls, hints) {
    const { w, h } = cls;
    const blobs = components(enclosed(cls), w, h, 4);
    const pair = findEyes(cls, blobs, hints);
    if (!pair) return null;
    const med = (blob) => {
      const xs = blob.pixels.map((p) => p % w).sort((a, b) => a - b), ys = blob.pixels.map((p) => (p - p % w) / w).sort((a, b) => a - b);
      return [xs[xs.length >> 1], ys[ys.length >> 1]];
    };
    const ca = med(pair.a), cb = med(pair.b);
    const axis = mul(sub(cb, ca), 1 / Math.max(1e-6, len(sub(cb, ca))));
    const down = [-axis[1], axis[0]];
    const center = mid(ca, cb);
    const L = eyePoints(grow(cls, pair.a), w, axis, center, cls), R = eyePoints(grow(cls, pair.b), w, axis, center, cls);
    const D = len(sub(cb, ca));
    // 嘴：中线附近 0.3D–0.8D 内离眼睛最近的特征色块（更下面的多半是项圈或领口）。
    let mouth = null;
    for (const b of blobs) {
      if (b === pair.a || b === pair.b) continue;
      const v = sub([b.cx, b.cy], center);
      const t = dot(v, down), side = Math.abs(dot(v, axis));
      if (t < D * 0.3 || t > D * 0.8 || side > D * 0.3 || (b.x1 - b.x0) > D * 0.7) continue;
      if (!mouth || t < mouth.t) mouth = { t, at: [b.cx, b.cy], bottom: t + (b.y1 - b.y0) / 2 };
    }
    // 下巴：从嘴下方（或 0.55D）沿中线找皮肤结束处，限制在 0.6D–1.35D。
    const from = mouth ? Math.max(mouth.bottom + 2, D * 0.55) : D * 0.55;
    let chinT = march(cls, center, down, from, D * 1.35);
    const chinFound = chinT !== null && chinT >= D * 0.6;
    if (!chinFound) chinT = D * 0.85;
    const chin = add(center, mul(down, chinT));
    const mouthPoint = mouth ? mouth.at : add(center, mul(down, chinT * 0.68));
    const headTop = sub(center, mul(down, chinT * 1.15));
    // 脸宽：眼睛下方 0.35 个眼到下巴距离处，向两侧找皮肤边界。
    const cheek = add(center, mul(down, chinT * 0.35));
    const reachL = dot(sub(center, L.out), axis) + D * 0.5, reachR = dot(sub(R.out, center), axis) + D * 0.5;
    const tl = march(cls, cheek, mul(axis, -1), 0, reachL), tr = march(cls, cheek, axis, 0, reachR);
    const faceL = tl !== null && tl > D * 0.35 ? sub(cheek, mul(axis, tl)) : sub(L.out, mul(axis, D * 0.05));
    const faceR = tr !== null && tr > D * 0.35 ? add(cheek, mul(axis, tr)) : add(R.out, mul(axis, D * 0.05));
    const sure = pair.margin >= 1.6 || Boolean(hints);
    const conf = sure ? clamp(0.55 + pair.score / (pair.score + 8) * 0.35, 0.6, 0.9) : 0.4;
    const ratio = Math.min(L.width, R.width) / Math.max(L.width, R.width);
    const faceMid = (dot(sub(faceL, center), axis) + dot(sub(faceR, center), axis)) / 2;
    const faceWidth = dot(sub(faceR, faceL), axis);
    return {
      sure,
      turned: ratio < 0.62 || Math.abs(faceMid) > faceWidth * 0.2,
      chinT, axis, down, center, D,
      points: {
        headTop: [headTop, 0.45, 'estimate'], chin: [chin, chinFound ? 0.7 : 0.4, chinFound ? 'edge' : 'estimate'],
        faceL: [faceL, tl !== null ? 0.6 : 0.35, tl !== null ? 'edge' : 'estimate'],
        faceR: [faceR, tr !== null ? 0.6 : 0.35, tr !== null ? 'edge' : 'estimate'],
        eyeLOut: [L.out, conf, 'eye'], eyeLIn: [L.in, conf, 'eye'], eyeLTop: [L.top, conf, 'eye'], eyeLBottom: [L.bottom, conf, 'eye'],
        eyeROut: [R.out, conf, 'eye'], eyeRIn: [R.in, conf, 'eye'], eyeRTop: [R.top, conf, 'eye'], eyeRBottom: [R.bottom, conf, 'eye'],
        mouth: [mouthPoint, mouth ? 0.6 : 0.35, mouth ? 'eye' : 'estimate'],
      },
    };
  }

  // 脚：人物最下方的前景，按列分成左右两块，各取最低点上方 0.6 个头高。
  function findFeet(cls, centerX, headH) {
    const { kind, w, h } = cls;
    const x0 = Math.max(0, Math.round(centerX - headH * 2.5)), x1 = Math.min(w - 1, Math.round(centerX + headH * 2.5));
    const lowest = new Int32Array(x1 - x0 + 1).fill(-1);
    for (let x = x0; x <= x1; x++) for (let y = h - 1; y >= 0; y--) if (kind[y * w + x]) { lowest[x - x0] = y; break; }
    const bottom = Math.max(...lowest);
    if (bottom < 0) return null;
    const band = bottom - headH * 0.6;
    const runs = [];
    let run = null;
    for (let i = 0; i < lowest.length; i++) {
      if (lowest[i] >= band) { if (!run) run = { a: i, b: i, low: lowest[i], lowX: i }; run.b = i; if (lowest[i] > run.low) { run.low = lowest[i]; run.lowX = i; } }
      else if (run) { runs.push(run); run = null; }
    }
    if (run) runs.push(run);
    const wide = runs.filter((r) => r.b - r.a >= headH * 0.12).sort((p, q) => q.b - q.a - (p.b - p.a)).slice(0, 2).sort((p, q) => p.a - q.a);
    if (wide.length === 2) return wide.map((r) => [x0 + (r.a + r.b) / 2, r.low - headH * 0.6]);
    if (wide.length === 1 && wide[0].b - wide[0].a > headH * 0.6) {
      const r = wide[0], m = (r.a + r.b) / 2;
      return [[x0 + (r.a + m) / 2, r.low - headH * 0.6], [x0 + (m + r.b) / 2, r.low - headH * 0.6]];
    }
    return null;
  }

  // Vision 关节（画面左右）：低于 0.3 置信度的不用。
  function visionJoints(vision) {
    const body = vision?.bodies?.[0]?.points;
    if (!body) return {};
    const get = (name) => { const p = body[name]; return Array.isArray(p) && p[2] >= 0.3 ? [p[0], p[1], p[2]] : null; };
    const pair = (a, b) => {
      const p = get(a), q = get(b);
      if (!p || !q) return [p, q].filter(Boolean).length ? { single: p || q } : null;
      return p[0] <= q[0] ? { L: p, R: q } : { L: q, R: p };
    };
    return {
      eyes: pair('left_eye_joint', 'right_eye_joint'),
      neck: get('neck_1_joint'),
      shoulder: pair('left_shoulder_1_joint', 'right_shoulder_1_joint'),
      hip: pair('left_upLeg_joint', 'right_upLeg_joint'),
      knee: pair('left_leg_joint', 'right_leg_joint'),
      foot: pair('left_foot_joint', 'right_foot_joint'),
      crossed: (() => {
        const k = pair('left_leg_joint', 'right_leg_joint'), f = pair('left_foot_joint', 'right_foot_joint');
        const kl = get('left_leg_joint'), fl = get('left_foot_joint');
        if (!k?.L || !f?.L || !kl || !fl) return false;
        // 主体左膝在画面左侧、左脚却在右侧（或反过来）＝两腿交叉。
        return (k.L[0] === kl[0]) !== (f.L[0] === fl[0]);
      })(),
    };
  }

  // 主入口。image 为原图 ImageData 形状；vision 为 /keypoints 结果；ai 为 /describe-image?mode=points 结果。
  // 返回 { points, confidence, source, pose: standing|other|unknown, turned, found }。
  function detect(image, { vision = null, ai = null } = {}) {
    const img = shrink(image);
    const cls = classify(img);
    const { w, h } = cls;
    const toPx = (p) => [p[0] * w, p[1] * h];
    const joints = visionJoints(vision);
    const canonical = vision?.bodies?.[0]?.points;
    const aiPoints = ai?.points || {};
    const aiEye = isPoint(aiPoints.eyeLOut) && isPoint(aiPoints.eyeROut) ? mid(aiPoints.eyeLOut, aiPoints.eyeROut)
      : isPoint(aiPoints.eyeLIn) && isPoint(aiPoints.eyeRIn) ? mid(aiPoints.eyeLIn, aiPoints.eyeRIn) : null;
    const visEye = joints.eyes?.L && joints.eyes?.R ? mid(joints.eyes.L, joints.eyes.R) : null;
    const face = detectFace(cls, aiEye || visEye);
    const out = {}, confidence = {}, source = {};
    const put = (name, px, conf, src) => {
      if (!isPoint(px)) return;
      out[name] = [clamp(px[0] / w, 0, 1), clamp(px[1] / h, 0, 1)];
      confidence[name] = Math.round(conf * 100) / 100;
      source[name] = src;
    };
    const useCanonical = (name) => {
      const p = canonical?.[name];
      if (!isPoint(p) || p.length !== 3 || !Number.isFinite(p[2]) ||
          p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1 || p[2] < 0.3 || p[2] > 1 ||
          source[name] === 'ai' || p[2] < (confidence[name] ?? 0)) return;
      // 同置信度优先取按规范定义定位的点，例如下巴轮廓和脚底。
      put(name, toPx(p), p[2], 'keypoints');
    };
    const useAI = (name, floor = 0.55) => {
      if (!isPoint(aiPoints[name])) return false;
      if (confidence[name] >= floor) return false;
      put(name, toPx(aiPoints[name]), 0.6, 'ai');
      return true;
    };

    if (face) for (const [name, [p, c, s]] of Object.entries(face.points)) put(name, p, c, s);
    // AI 的眼睛离本地色块太远时，说明本地选错了脸，整组改用 AI。
    const faceNames = ['headTop', 'chin', 'faceL', 'faceR', 'eyeLOut', 'eyeLIn', 'eyeLTop', 'eyeLBottom', 'eyeROut', 'eyeRIn', 'eyeRTop', 'eyeRBottom', 'mouth'];
    // 用眼角和下巴推算缺的头顶、脸缘、嘴（与本地识别同一套比例），置信度低。
    function fillFace() {
      const at = (name) => out[name] && toPx(out[name]);
      const eL = at('eyeLOut') && at('eyeLIn') ? mid(at('eyeLOut'), at('eyeLIn')) : at('eyeLOut') || at('eyeLIn');
      const eR = at('eyeROut') && at('eyeRIn') ? mid(at('eyeROut'), at('eyeRIn')) : at('eyeROut') || at('eyeRIn');
      if (!eL || !eR) return;
      const center = mid(eL, eR), D = len(sub(eR, eL));
      if (!(D > 0)) return;
      const axis = mul(sub(eR, eL), 1 / D);
      let down = [-axis[1], axis[0]];
      const chin = at('chin');
      if (chin && dot(sub(chin, center), down) < 0) down = mul(down, -1);
      const chinT = chin ? Math.max(D * 0.5, dot(sub(chin, center), down)) : D * 0.85;
      if (!chin) put('chin', add(center, mul(down, chinT)), 0.3, 'estimate');
      if (!out.headTop) put('headTop', sub(center, mul(down, chinT * 1.15)), 0.35, 'estimate');
      if (!out.mouth) put('mouth', add(center, mul(down, chinT * 0.68)), 0.3, 'estimate');
      const cheek = add(center, mul(down, chinT * 0.35));
      const fl = at('faceL'), fr = at('faceR');
      if (!fl && fr) put('faceL', sub(cheek, mul(axis, dot(sub(fr, cheek), axis))), 0.3, 'estimate');
      else if (!fl) put('faceL', sub(toPx(out.eyeLOut || out.eyeLIn), mul(axis, D * 0.05)), 0.3, 'estimate');
      if (!fr && fl) put('faceR', add(cheek, mul(axis, dot(sub(cheek, fl), axis))), 0.3, 'estimate');
      else if (!fr) put('faceR', add(toPx(out.eyeROut || out.eyeRIn), mul(axis, D * 0.05)), 0.3, 'estimate');
    }
    const wrongFace = face && aiEye && len(sub(face.center, toPx(aiEye))) > face.D * 1.2;
    if (wrongFace || (!face && aiEye)) {
      // 本地选错了脸（或没找到）：本地的五官点全部作废，用 AI；AI 缺的点按 AI 的眼睛和下巴推算。
      for (const name of faceNames) { delete out[name]; delete confidence[name]; delete source[name]; }
      for (const name of faceNames) if (isPoint(aiPoints[name])) put(name, toPx(aiPoints[name]), 0.6, 'ai');
      fillFace();
    } else if (face && aiEye) {
      // 同一张脸：眼睛用本地色块（与 AI 相差不超过 0.25D 时），轮廓类的点本地只是推算，改用 AI。
      for (const name of faceNames) {
        if (!isPoint(aiPoints[name])) continue;
        const local = out[name] && toPx(out[name]);
        const keep = source[name] === 'eye' && local && len(sub(local, toPx(aiPoints[name]))) <= face.D * 0.25;
        if (!keep) put(name, toPx(aiPoints[name]), source[name] === 'eye' ? 0.55 : 0.65, 'ai');
      }
    } else {
      for (const name of faceNames) useAI(name, 0.99);
    }
    for (const name of faceNames) useCanonical(name);
    const canonicalFace = source.headTop === 'keypoints' && source.chin === 'keypoints' &&
      out.chin[1] > out.headTop[1] + 0.005;
    if (!out.chin || !out.headTop) {
      return { points: out, confidence, source, pose: ai?.pose || 'unknown', turned: Boolean(ai?.turned), found: false, sure: false };
    }

    const top = toPx(out.headTop), chin = toPx(out.chin);
    const headH = len(sub(chin, top));
    // 颈：Vision 优先，其次 AI，否则下巴下方 0.35 个头高。
    if (joints.neck) put('neck', toPx(joints.neck), joints.neck[2], 'vision');
    else if (isPoint(aiPoints.neck)) put('neck', toPx(aiPoints.neck), 0.55, 'ai');
    else put('neck', add(chin, mul([0, 1], headH * 0.35)), 0.3, 'estimate');
    useCanonical('neck');
    const neck = toPx(out.neck);

    const feet = findFeet(cls, neck[0], headH);
    const fromPair = (key, nameL, nameR) => {
      const j = joints[key];
      if (j?.L && j?.R) { put(nameL, toPx(j.L), j.L[2], 'vision'); put(nameR, toPx(j.R), j.R[2], 'vision'); return true; }
      return false;
    };
    const have = { shoulder: fromPair('shoulder', 'shoulderL', 'shoulderR'), hip: fromPair('hip', 'hipL', 'hipR'),
      knee: fromPair('knee', 'kneeL', 'kneeR'), foot: fromPair('foot', 'footL', 'footR') };
    for (const [key, l, r] of [['shoulder', 'shoulderL', 'shoulderR'], ['hip', 'hipL', 'hipR'], ['knee', 'kneeL', 'kneeR'], ['foot', 'footL', 'footR']]) {
      if (have[key]) continue;
      if (isPoint(aiPoints[l]) && isPoint(aiPoints[r])) { put(l, toPx(aiPoints[l]), 0.55, 'ai'); put(r, toPx(aiPoints[r]), 0.55, 'ai'); have[key] = 'ai'; }
    }
    if (!have.foot && feet) { put('footL', feet[0], 0.5, 'edge'); put('footR', feet[1], 0.5, 'edge'); have.foot = 'edge'; }
    const canonicalPair = (l, r) => {
      useCanonical(l);
      useCanonical(r);
      return source[l] === 'keypoints' && source[r] === 'keypoints';
    };
    if (canonicalPair('footL', 'footR')) have.foot = 'keypoints';
    if (canonicalPair('shoulderL', 'shoulderR')) have.shoulder = 'keypoints';
    if (canonicalPair('hipL', 'hipR')) have.hip = 'keypoints';
    if (canonicalPair('kneeL', 'kneeR')) have.knee = 'keypoints';
    if (!have.shoulder) {
      const y = chin[1] + headH * 0.5;
      if (!out.shoulderL) put('shoulderL', [neck[0] - headH * 0.65, y], 0.25, 'estimate');
      if (!out.shoulderR) put('shoulderR', [neck[0] + headH * 0.65, y], 0.25, 'estimate');
    }
    if (have.foot) {
      const fL = toPx(out.footL), fR = toPx(out.footR);
      const feetY = (fL[1] + fR[1]) / 2;
      if (!have.hip) {
        const y = top[1] + (feetY - top[1]) * 0.49;
        const cx = (neck[0] + (fL[0] + fR[0]) / 2) / 2;
        if (!out.hipL) put('hipL', [cx - headH * 0.5, y], 0.3, 'estimate');
        if (!out.hipR) put('hipR', [cx + headH * 0.5, y], 0.3, 'estimate');
      }
      if (!have.knee) {
        const hL = toPx(out.hipL), hR = toPx(out.hipR);
        if (!out.kneeL) put('kneeL', mid(hL, fL), 0.3, 'estimate');
        if (!out.kneeR) put('kneeR', mid(hR, fR), 0.3, 'estimate');
      }
    }

    // 姿势：AI 判断优先；否则只在证据充分时下结论。
    let pose = ai?.pose === 'standing' || ai?.pose === 'other' ? ai.pose : 'unknown';
    if (pose === 'unknown' && joints.crossed) pose = 'other';
    if (pose === 'unknown' && (face?.sure || canonicalFace)) {
      if (out.footL && out.footR && out.hipL && out.hipR) {
        const fL = toPx(out.footL), fR = toPx(out.footR), hL = toPx(out.hipL), hR = toPx(out.hipR);
        const feetMid = mid(fL, fR), hipMid = mid(hL, hR);
        const tall = (feetMid[1] - top[1]) / headH;
        const lean = Math.abs(Math.atan2(hipMid[0] - neck[0], hipMid[1] - neck[1])) * 180 / Math.PI;
        if (tall < 2.2 || tall > 10 || lean > 25 || feetMid[1] < hipMid[1]) pose = 'other';
        else if (have.foot && have.foot !== 'edge' && have.hip) pose = 'standing';
        else if (have.foot === 'edge' && Math.abs(feetMid[0] - top[0]) < headH * 0.8) pose = 'standing';
      } else pose = 'other';
    }
    const turned = typeof ai?.turned === 'boolean' ? ai.turned || Boolean(face?.turned) : Boolean(face?.turned);
    return { points: out, confidence, source, pose, turned, found: Boolean(face) || canonicalFace, sure: Boolean(face?.sure || aiEye) || canonicalFace };
  }

  // 重新识别时保留用户手动调过的点。
  function mergeKeep(previous, detected, manual = []) {
    const keep = new Set(manual);
    const points = { ...detected.points };
    for (const name of keep) if (isPoint(previous?.[name])) points[name] = previous[name];
    return points;
  }

  return Object.freeze({ detect, mergeKeep, shrink, classify, visionJoints });
})();
if (typeof module !== 'undefined') module.exports = RestyleDetect;
