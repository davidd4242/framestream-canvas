// 精细透明：同一画面的白底图和黑底图逐像素相减，算出半透明和发丝的透明度。纯计算，可在 Node 里测试，不调用模型。
(() => {
  'use strict';

  const clamp01 = (value) => value < 0 ? 0 : value > 1 ? 1 : value;
  // 低于 floor 当作背景噪点，高于 solid 当作实心；中间按比例还原。
  const floor = 0.05, solid = 0.92;

  function fail(message) {
    const error = new Error(message);
    error.mismatch = true;
    throw error;
  }

  // 两张图里都是底色的像素，取每个通道的中位数当真正的底色（模型画的白和黑通常不是 255 和 0）。
  function backdrops(white, black, count) {
    const tally = Array.from({ length: 6 }, () => new Uint32Array(256));
    let found = 0;
    for (let i = 0; i < count; i += 1) {
      const o = i * 4;
      if (Math.max(black[o], black[o + 1], black[o + 2]) > 30 || Math.min(white[o], white[o + 1], white[o + 2]) < 225) continue;
      found += 1;
      for (let c = 0; c < 3; c += 1) { tally[c][white[o + c]] += 1; tally[c + 3][black[o + c]] += 1; }
    }
    if (found < count * 0.005) fail('两张图里找不到对应的纯白和纯黑背景');
    const middle = tally.map((bins) => {
      let sum = 0;
      for (let value = 0; value < 256; value += 1) { sum += bins[value]; if (sum * 2 >= found) return value; }
      return 255;
    });
    return { white: middle.slice(0, 3), black: middle.slice(3) };
  }

  // 半尺寸的边缘强度，只比较轮廓位置，不受底色影响。
  function edges(pixels, width, height) {
    const w = width >> 1, h = height >> 1, light = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (const o of [(2 * y * width + 2 * x) * 4, (2 * y * width + 2 * x + 1) * 4, ((2 * y + 1) * width + 2 * x) * 4, ((2 * y + 1) * width + 2 * x + 1) * 4]) {
        sum += pixels[o] + pixels[o + 1] + pixels[o + 2];
      }
      light[y * w + x] = sum / 12;
    }
    for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      out[i] = Math.hypot(light[i + 1] - light[i - 1], light[i + w] - light[i - w]);
    }
    return { w, h, data: out };
  }

  // 把画面分块，在 ±10 像素内找最吻合的位移。返回可靠块数、对不上的块数和偏移的块数。
  function alignment(white, black, width, height) {
    const a = edges(white, width, height), b = edges(black, width, height), reach = 5;
    const size = Math.max(16, Math.min(64, Math.round(Math.min(a.w, a.h) / 14)));
    let textured = 0, unmatched = 0, shifted = 0;
    const columns = Math.min(12, Math.floor((a.w - 2 * reach) / size)), rows = Math.min(12, Math.floor((a.h - 2 * reach) / size));
    for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
      const left = reach + Math.round((a.w - 2 * reach - size) * (columns > 1 ? column / (columns - 1) : 0));
      const top = reach + Math.round((a.h - 2 * reach - size) * (rows > 1 ? row / (rows - 1) : 0));
      const total = size * size;
      let sumA = 0, squareA = 0;
      for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) { const v = a.data[(top + y) * a.w + left + x]; sumA += v; squareA += v * v; }
      const spreadA = squareA - sumA * sumA / total;
      if (spreadA / total < 9) continue;
      let best = -1, distance = 0, still = -1;
      for (let dy = -reach; dy <= reach; dy += 1) for (let dx = -reach; dx <= reach; dx += 1) {
        let sumB = 0, squareB = 0, cross = 0;
        for (let y = 0; y < size; y += 1) {
          let i = (top + y) * a.w + left, j = (top + y + dy) * b.w + left + dx;
          for (let x = 0; x < size; x += 1, i += 1, j += 1) { const v = b.data[j]; sumB += v; squareB += v * v; cross += a.data[i] * v; }
        }
        const spreadB = squareB - sumB * sumB / total;
        const score = spreadB > 1 ? (cross - sumA * sumB / total) / Math.sqrt(spreadA * spreadB) : -1;
        if (!dx && !dy) still = score;
        if (score > best) { best = score; distance = Math.hypot(dx, dy); }
      }
      textured += 1;
      if (best < 0.35) unmatched += 1;
      // 原地几乎同样吻合时不算偏移（长直边沿着自己滑动，位移没有意义）。
      else if (distance >= 2 && best - still > 0.08) shifted += 1;
    }
    return { textured, unmatched, shifted };
  }

  // 按连通块处理：实心区域里的小孔补实，背景里的淡噪点清掉。
  function tidy(alpha, raw, width, height) {
    const count = width * height, area = Math.max(12, Math.round(count / 4_194_304 * 600));
    const seen = new Uint8Array(count), stack = new Int32Array(count);
    let filled = 0;
    const sweep = (inside, settle) => {
      seen.fill(0);
      for (let start = 0; start < count; start += 1) {
        if (seen[start] || !inside(start)) continue;
        let size = 0, top = 0, sum = 0, peak = 0, border = false;
        stack[top++] = start; seen[start] = 1;
        const members = [];
        while (top) {
          const i = stack[--top], x = i % width, y = (i - x) / width;
          size += 1; sum += raw[i]; if (alpha[i] > peak) peak = alpha[i];
          if (size <= area) members.push(i);
          if (!x || !y || x === width - 1 || y === height - 1) border = true;
          if (x && !seen[i - 1] && inside(i - 1)) { seen[i - 1] = 1; stack[top++] = i - 1; }
          if (x < width - 1 && !seen[i + 1] && inside(i + 1)) { seen[i + 1] = 1; stack[top++] = i + 1; }
          if (y && !seen[i - width] && inside(i - width)) { seen[i - width] = 1; stack[top++] = i - width; }
          if (y < height - 1 && !seen[i + width] && inside(i + width)) { seen[i + width] = 1; stack[top++] = i + width; }
        }
        if (size <= area) settle(members, sum / size, peak, border);
      }
    };
    // 发丝之间真正透光的小缝平均透明度很低，不会被补上。
    // 更透的小孔只在四周全是实心时才补（例如衣服上的水珠高光）。
    const buried = (members) => {
      let left = width, right = 0, top = height, bottom = 0, open = -members.length;
      for (const i of members) { const x = i % width, y = (i - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
      const reach = Math.max(6, Math.round(Math.sqrt(count) / 80));
      left = Math.max(0, left - reach); right = Math.min(width - 1, right + reach); top = Math.max(0, top - reach); bottom = Math.min(height - 1, bottom + reach);
      for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) if (alpha[y * width + x] < 1) open += 1;
      return open < (right - left + 1) * (bottom - top + 1) * 0.03;
    };
    sweep((i) => alpha[i] < 1, (members, mean, peak, border) => {
      if (border || (mean < 0.6 && !buried(members))) return;
      for (const i of members) alpha[i] = 1;
      filled += members.length;
    });
    sweep((i) => alpha[i] > 0, (members, mean, peak) => { if (peak < 0.3 && members.length < area / 6) for (const i of members) alpha[i] = 0; });
    return filled;
  }

  // white、black：同尺寸 RGBA。返回还原后的 RGBA；两张对不上时抛出 mismatch 错误。
  function solve(white, black, width, height) {
    const count = width * height;
    if (white.length !== count * 4 || black.length !== count * 4) fail('两张图尺寸不同');
    const base = backdrops(white, black, count);
    const match = alignment(white, black, width, height);
    if (match.textured && match.unmatched > match.textured * 0.4) fail('黑底图和白底图的内容不一致');
    if (match.textured && match.shifted > Math.max(1, match.textured * 0.2)) fail('黑底图和白底图的位置对不准');
    const raw = new Float32Array(count), alpha = new Float32Array(count);
    const span = base.white.map((value, c) => 3 * (value - base.black[c]));
    for (let i = 0; i < count; i += 1) {
      const o = i * 4;
      raw[i] = 1 - (white[o] - black[o]) / span[0] - (white[o + 1] - black[o + 1]) / span[1] - (white[o + 2] - black[o + 2]) / span[2];
      alpha[i] = clamp01((raw[i] - floor) / (solid - floor));
    }
    const filled = tidy(alpha, raw, width, height);
    const pixels = new Uint8ClampedArray(count * 4);
    let clear = 0, partial = 0;
    for (let i = 0; i < count; i += 1) {
      const a = alpha[i], o = i * 4;
      if (a * 255 < 0.5) { clear += 1; continue; }
      if (a < 1) partial += 1;
      // 半透明处两张各占一半，抵消底色残留；实心处只用白底图，避免细微错位造成重影。
      const t = clamp01((a - 0.8) / 0.2), mix = 0.5 * (1 - t * t * (3 - 2 * t));
      for (let c = 0; c < 3; c += 1) {
        const fromWhite = (white[o + c] - (1 - a) * base.white[c]) / a, fromBlack = (black[o + c] - (1 - a) * base.black[c]) / a;
        pixels[o + c] = Math.max(0, Math.min(255, fromWhite)) * (1 - mix) + Math.max(0, Math.min(255, fromBlack)) * mix;
      }
      pixels[o + 3] = Math.round(a * 255);
    }
    if (clear < count * 0.005) fail('没有还原出透明背景');
    return { pixels, clear: clear / count, partial: partial / count, filled, match, base };
  }

  async function read(dataUrl) {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('浏览器无法创建画布。');
    context.drawImage(image, 0, 0);
    return { canvas, context, width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
  }

  async function combine(whiteUrl, blackUrl) {
    const [white, black] = await Promise.all([read(whiteUrl), read(blackUrl)]);
    if (white.width !== black.width || white.height !== black.height) fail('两张图尺寸不同');
    const { pixels, ...report } = solve(white.data, black.data, white.width, white.height);
    white.context.putImageData(new ImageData(pixels, white.width, white.height), 0, 0);
    return { dataUrl: white.canvas.toDataURL('image/png'), width: white.width, height: white.height, report };
  }

  const whiteNote = '输出要求：只画主体，不画场景。背景是均匀的纯白色 #FFFFFF，没有渐变、阴影、地面和其他物体。透明或半透明的部分直接透出白色背景，发丝清晰地衬着背景。';
  const blackPrompt = '编辑参考图 1：只把白色背景换成均匀的纯黑色 #000000，其他一律不变。主体的位置、大小、姿势、表情、服装、光线和颜色，每一根发丝的位置和形状，每个物体的轮廓、纹理和反光，都与原图逐像素对齐，不要重画、移动、缩放或裁切。透明、半透明的部分和发丝缝隙后面原来透出的白色，也要变成透出纯黑色。不要添加轮廓光、阴影或其他物体。';

  globalThis.CanvasFineMatte = Object.freeze({ solve, combine, whiteNote, blackPrompt });
})();
