// 图片工具：切分、拼图、调色板、扩图画布、图层变形、全景查看。纯计算部分可在 Node 里测试，像素部分在浏览器里跑，不调用模型。
(() => {
  'use strict';

  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const maxSide = 8192, maxPixels = 40_000_000, maskSide = 1536;
  // 局部重绘接口最多羽化 24 像素；扩图蒙版要多压进原图一些，接缝才不会露出灰底。
  const featherLimit = 24, seamMargin = 6;

  function surface(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('浏览器无法创建画布。');
    return { canvas, context };
  }

  // ---- 切分 ----
  // gap 是格子之间的分隔线宽度，margin 是最外圈的边框宽度，都会被裁掉。
  function gridCells(width, height, { rows, cols, gap = 0, margin = 0 }) {
    if (![rows, cols].every((value) => Number.isInteger(value) && value >= 1 && value <= 8)) throw new Error('行数和列数需在 1 到 8 之间。');
    const spans = (total, count) => {
      const usable = total - margin * 2 - gap * (count - 1);
      if (usable < count * 8) throw new Error('格子太小，请减少行列数或间隔。');
      return Array.from({ length: count }, (_, index) => {
        const offset = margin + gap * index;
        const start = Math.round(offset + usable * index / count);
        return [start, Math.round(offset + usable * (index + 1) / count) - start];
      });
    };
    const columns = spans(width, cols);
    return spans(height, rows).flatMap(([y, h], row) => columns.map(([x, w], col) => ({ x, y, width: w, height: h, row, col })));
  }

  function gridFromPrompt(text) {
    const match = /(\d) 行 (\d) 列/u.exec(String(text || ''));
    return match ? { rows: clamp(Number(match[1]), 1, 8), cols: clamp(Number(match[2]), 1, 8) } : null;
  }

  function crop(image, cell) {
    const { canvas, context } = surface(cell.width, cell.height);
    context.drawImage(image, cell.x, cell.y, cell.width, cell.height, 0, 0, cell.width, cell.height);
    return canvas.toDataURL('image/png');
  }

  // ---- 拼图 ----
  function collageLayout(sizes, { columns, gap = 0, ratio = 1, fit = 'cover', edge = 2048 }) {
    const count = sizes.length;
    if (!count) throw new Error('请至少选择一张图片。');
    const cols = clamp(Math.trunc(columns) || 1, 1, count);
    const rows = Math.ceil(count / cols);
    const cellWidth = Math.max(8, Math.floor(Math.min((edge - gap * (cols + 1)) / cols, (edge - gap * (rows + 1)) / rows * ratio)));
    const cellHeight = Math.max(8, Math.round(cellWidth / ratio));
    const cells = sizes.map(({ width, height }, index) => {
      const x = gap + index % cols * (cellWidth + gap), y = gap + Math.floor(index / cols) * (cellHeight + gap);
      const scale = (fit === 'cover' ? Math.max : Math.min)(cellWidth / width, cellHeight / height);
      const w = width * scale, h = height * scale;
      return { x, y, width: cellWidth, height: cellHeight, draw: { x: x + (cellWidth - w) / 2, y: y + (cellHeight - h) / 2, width: w, height: h } };
    });
    return { width: cols * cellWidth + gap * (cols + 1), height: rows * cellHeight + gap * (rows + 1), rows, cols, cells };
  }

  function drawCollage(images, layout, background) {
    const { canvas, context } = surface(layout.width, layout.height);
    if (background && background !== 'transparent') {
      context.fillStyle = background;
      context.fillRect(0, 0, layout.width, layout.height);
    }
    context.imageSmoothingQuality = 'high';
    layout.cells.forEach((cell, index) => {
      context.save();
      context.beginPath();
      context.rect(cell.x, cell.y, cell.width, cell.height);
      context.clip();
      context.drawImage(images[index], cell.draw.x, cell.draw.y, cell.draw.width, cell.draw.height);
      context.restore();
    });
    return canvas;
  }

  // ---- 调色板 ----
  const linear = (value) => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  function oklab(r, g, b) {
    r = linear(r); g = linear(g); b = linear(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  const hex = (rgb) => '#' + rgb.map((value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('');

  function palette(pixels, count = 6) {
    const bins = new Map();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 128) continue;
      const key = pixels[i] >> 3 << 10 | pixels[i + 1] >> 3 << 5 | pixels[i + 2] >> 3;
      const bin = bins.get(key) ?? [0, 0, 0, 0];
      bin[0] += pixels[i]; bin[1] += pixels[i + 1]; bin[2] += pixels[i + 2]; bin[3]++;
      bins.set(key, bin);
    }
    const colors = [...bins.values()].map(([r, g, b, weight]) => {
      const rgb = [r / weight, g / weight, b / weight];
      return { rgb, weight, lab: oklab(...rgb) };
    });
    if (!colors.length) return [];
    const total = colors.reduce((sum, color) => sum + color.weight, 0);
    const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    // 起点固定，同一张图每次结果相同：先取最多的颜色，再依次取「离已选颜色远、占比又够」的颜色。
    const centers = [colors.reduce((best, color) => color.weight > best.weight ? color : best).lab];
    while (centers.length < Math.min(count, colors.length)) {
      let best = null, score = 0;
      for (const color of colors) {
        const value = Math.min(...centers.map((center) => distance(center, color.lab))) * Math.sqrt(color.weight);
        if (value > score) { best = color; score = value; }
      }
      if (!best) break;
      centers.push(best.lab);
    }
    let groups = [];
    for (let round = 0; round < 10; round++) {
      groups = centers.map(() => ({ rgb: [0, 0, 0], lab: [0, 0, 0], weight: 0 }));
      for (const color of colors) {
        let near = 0;
        for (let i = 1; i < centers.length; i++) if (distance(centers[i], color.lab) < distance(centers[near], color.lab)) near = i;
        const group = groups[near];
        group.weight += color.weight;
        for (let c = 0; c < 3; c++) { group.rgb[c] += color.rgb[c] * color.weight; group.lab[c] += color.lab[c] * color.weight; }
      }
      groups.forEach((group, index) => { if (group.weight) centers[index] = group.lab.map((value) => value / group.weight); });
    }
    return groups.filter((group) => group.weight).sort((a, b) => b.weight - a.weight)
      .map((group) => ({ hex: hex(group.rgb.map((value) => value / group.weight)), share: group.weight / total }));
  }

  function imagePalette(image, count) {
    const scale = Math.min(1, 160 / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale)), height = Math.max(1, Math.round(image.naturalHeight * scale));
    const { context } = surface(width, height);
    // 不做平滑：缩小时混出来的过渡色会把色块的取值带偏。
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0, width, height);
    return palette(context.getImageData(0, 0, width, height).data, count);
  }

  function paletteCard(colors) {
    const cell = 200, { canvas, context } = surface(cell * colors.length, 280);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.textAlign = 'center';
    colors.forEach((color, index) => {
      context.fillStyle = color.hex;
      context.fillRect(index * cell, 0, cell, 210);
      context.fillStyle = '#222222';
      context.font = '600 26px ui-monospace, Menlo, monospace';
      context.fillText(color.hex.toUpperCase(), index * cell + cell / 2, 255);
    });
    return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
  }

  // ---- 扩图 ----
  // ratio 为空时保持原比例；zoom 是在刚好放下原图的画框上再放大多少；ax / ay 是原图在画框里的位置（0–1）。
  function outpaintLayout(width, height, { ratio = null, zoom = 1, ax = 0.5, ay = 0.5 } = {}) {
    const target = ratio || width / height;
    const base = ratio ? Math.max(width, height * target) : width;
    const outWidth = Math.max(width, Math.round(base * zoom));
    const outHeight = Math.max(height, Math.round(base * zoom / target));
    const x = Math.round((outWidth - width) * clamp(ax, 0, 1)), y = Math.round((outHeight - height) * clamp(ay, 0, 1));
    const reason = outWidth === width && outHeight === height ? '画框和原图一样大，请换个比例或放大画框。'
      : Math.max(outWidth, outHeight) > maxSide || outWidth * outHeight > maxPixels ? '扩图后的尺寸过大，请缩小画框。'
      : Math.max(outWidth / outHeight, outHeight / outWidth) > 3 ? '扩图后的画面过于狭长，长宽比最多 3:1。' : '';
    return { width: outWidth, height: outHeight, x, y, source: { width, height }, reason };
  }

  // 蒙版里保留（黑色）的矩形。只在真的往外扩的那几边向内收，贴着画框的边不动。
  function outpaintKeep(layout) {
    const { width, height, x, y, source } = layout;
    let maskWidth, maskHeight;
    const scale = Math.min(1, maskSide / Math.max(width, height));
    if (width >= height) { maskWidth = Math.round(width * scale); maskHeight = Math.max(1, Math.round(maskWidth * height / width)); }
    else { maskHeight = Math.round(height * scale); maskWidth = Math.max(1, Math.round(maskHeight * width / height)); }
    const feather = clamp(Math.round(0.015 * Math.min(width, height)), 3, featherLimit) + seamMargin;
    const inset = (side) => Math.min(feather, Math.floor(side / 4));
    const left = x > 0 ? x + inset(source.width) : 0, top = y > 0 ? y + inset(source.height) : 0;
    const right = x + source.width < width ? x + source.width - inset(source.width) : width;
    const bottom = y + source.height < height ? y + source.height - inset(source.height) : height;
    const sx = maskWidth / width, sy = maskHeight / height;
    const mx = Math.ceil(left * sx), my = Math.ceil(top * sy);
    return { maskWidth, maskHeight, x: mx, y: my, width: Math.max(1, Math.floor(right * sx) - mx), height: Math.max(1, Math.floor(bottom * sy) - my) };
  }

  function outpaintImages(image, layout) {
    const source = surface(layout.width, layout.height);
    source.context.drawImage(image, layout.x, layout.y, layout.source.width, layout.source.height);
    const kept = source.context.getImageData(layout.x, layout.y, layout.source.width, layout.source.height).data;
    let opaque = true;
    for (let i = 3; i < kept.length; i += 4) if (kept[i] !== 255) { opaque = false; break; }
    // 不透明原图的空白区填中性灰，接口会把灰色当作待补画；透明立绘保持透明。
    if (opaque) {
      source.context.globalCompositeOperation = 'destination-over';
      source.context.fillStyle = '#808080';
      source.context.fillRect(0, 0, layout.width, layout.height);
    }
    const keep = outpaintKeep(layout);
    const mask = surface(keep.maskWidth, keep.maskHeight);
    mask.context.fillStyle = '#fff';
    mask.context.fillRect(0, 0, keep.maskWidth, keep.maskHeight);
    mask.context.fillStyle = '#000';
    mask.context.fillRect(keep.x, keep.y, keep.width, keep.height);
    return { source: source.canvas.toDataURL('image/png'), mask: mask.canvas.toDataURL('image/png') };
  }

  // 提示词里避开「去掉、不要」一类的字：接口看到这些字会改走擦除流程。
  function outpaintPrompt(extra = '') {
    return '把这张画向外延伸，补画选区里原本画框以外的内容。延续原图的场景、透视、光线、配色、画风和线条粗细，与已有画面自然接上；' +
      '保持主体只有一个，画面边缘已经露出的人物或物体顺着原来的结构补完整。' + (extra.trim() ? '\n延伸区域的内容：' + extra.trim() : '');
  }
  const erasePrompt = (what = '') => '去掉选区里的' + (what.trim() || '内容') + '，按周围画面把背景补完整。';

  // ---- 多宫格 ----
  const cameraAngles = ['正面平视中景', '正面近景特写', '左侧 45 度', '右侧 45 度', '正侧面', '背面', '低机位仰拍', '高机位俯拍', '远景全身'];
  const grids = Object.freeze({
    turnaround: { label: '三视图', note: '正面、侧面、背面，做角色设定', rows: 1, cols: 3, ratio: '16:9', role: '角色参考', sizes: [[1, 3]],
      prompt: () => '角色三视图设定稿：从左到右依次是正面、侧面、背面的全身站姿。三个视图是同一个角色，发型、五官、服装、配饰、配色和身材比例完全一致，头顶和脚底对齐在同一水平线上，自然站立，双臂微微张开。纯白背景，均匀柔光。' },
    angles: { label: '多机位', note: '同一场景换不同镜头', rows: 3, cols: 3, ratio: null, role: '构图参考', sizes: [[2, 2], [2, 3], [3, 3]],
      prompt: (count) => '把参考图的同一瞬间用 ' + count + ' 个机位重新拍摄，依次是：' + cameraAngles.slice(0, count).join('、') + '。人物、服装、场景、光线和画风在每一格都保持一致，只改变镜头。' },
    storyboard: { label: '故事板', note: '按剧情排成连续分镜', rows: 2, cols: 3, ratio: '16:9', role: '角色参考', sizes: [[2, 2], [2, 3], [3, 3]], story: true,
      prompt: (count, story) => '连续的 ' + count + ' 格分镜故事板，按从左到右、从上到下的顺序讲一段剧情，镜头景别有变化。角色外貌、服装和画风在每一格都保持一致。' +
        (story.trim() ? '\n剧情：' + story.trim() : '\n剧情：从参考图这一刻开始，自然地往下发展。') },
  });
  function gridPrompt(kind, { rows, cols, story = '' }) {
    const preset = grids[kind];
    return preset.prompt(rows * cols, story) + '\n版式：共 ' + rows + ' 行 ' + cols + ' 列，每格大小完全相同，铺满整张画面，格与格之间只用一条细白线隔开，画面里没有文字和编号。';
  }
  // 让每一格接近 cellRatio 时，整张图最接近哪个可选比例。
  function gridRatio(cellRatio, rows, cols, choices) {
    const wanted = Math.log(cellRatio * cols / rows);
    const value = (ratio) => { const [w, h] = ratio.split(':').map(Number); return Math.abs(Math.log(w / h) - wanted); };
    return choices.filter((ratio) => /^\d+:\d+$/u.test(ratio)).reduce((best, ratio) => value(ratio) < value(best) ? ratio : best);
  }

  const panoramaPrompt = (extra = '') => '以参考图的场景为中心，画成一张 360 度等距柱状投影（equirectangular）全景图，宽高比 2:1。参考图的内容放在画面正中，' +
    '左右两端首尾相接、内容连续；地平线水平居中，顶部是完整的天空或天花板，底部是完整的地面。延续参考图的画风、光线和配色。' + (extra.trim() ? '\n周围环境：' + extra.trim() : '');
  const isPanorama = (node) => Boolean(node?.width && node?.height) && Math.abs(node.width / node.height - 2) < 0.06;

  // ---- 图层 ----
  const layerMoves = Object.freeze({ dx: 0, dy: 0, scale: 100, rotate: 0, opacity: 100, flipX: 0, flipY: 0 });
  // 翻转、旋转、缩放都以这一层有像素的范围为中心，角色的一只手转动时不会绕着整张画布跑。
  function layerMatrix(box, width, height, values) {
    const { dx, dy, scale, rotate, flipX, flipY } = { ...layerMoves, ...values };
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const angle = rotate * Math.PI / 180, size = scale / 100;
    const mx = flipX ? -size : size, my = flipY ? -size : size;
    const a = Math.cos(angle) * mx, b = Math.sin(angle) * mx, c = -Math.sin(angle) * my, d = Math.cos(angle) * my;
    return [a, b, c, d, cx + dx / 100 * width - a * cx - c * cy, cy + dy / 100 * height - b * cx - d * cy];
  }
  function alphaBounds(pixels, width, height) {
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
    return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  }
  function layerMoved(values) {
    return Object.keys(layerMoves).some((key) => (values[key] ?? layerMoves[key]) !== layerMoves[key]);
  }
  function transformLayer(image, width, height, values) {
    const from = surface(width, height);
    from.context.drawImage(image, 0, 0, width, height);
    const box = alphaBounds(from.context.getImageData(0, 0, width, height).data, width, height);
    const to = surface(width, height);
    if (box) {
      to.context.imageSmoothingQuality = 'high';
      to.context.globalAlpha = clamp((values.opacity ?? 100) / 100, 0, 1);
      to.context.setTransform(...layerMatrix(box, width, height, values));
      to.context.drawImage(from.canvas, 0, 0);
    }
    return to.canvas.toDataURL('image/png');
  }

  // ---- 全景查看：拖动转头，滚轮改视角 ----
  function mountPanorama(canvas, image) {
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('这个浏览器不支持 WebGL，无法查看全景。');
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('全景查看器无法启动。');
      return shader;
    };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}'));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, `precision highp float;varying vec2 v;uniform sampler2D t;uniform vec4 u;
      void main(){vec3 d=normalize(vec3(v.x*u.z*u.w,v.y*u.z,-1.));float c=cos(u.y),s=sin(u.y);
      d=vec3(d.x,d.y*c-d.z*s,d.y*s+d.z*c);float lon=atan(d.x,-d.z)+u.x;
      gl_FragColor=texture2D(t,vec2(fract(lon/6.2831853+.5),.5-asin(clamp(d.y,-1.,1.))/3.14159265));}`));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, 'p');
    gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
    const limit = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
    const texture = surface(Math.round(image.naturalWidth * scale), Math.round(image.naturalHeight * scale));
    texture.context.drawImage(image, 0, 0, texture.canvas.width, texture.canvas.height);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, texture.canvas);
    for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    const view = { yaw: 0, pitch: 0, fov: 80 };
    const place = gl.getUniformLocation(program, 'u');
    function draw() {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform4f(place, view.yaw, view.pitch, Math.tan(view.fov * Math.PI / 360), canvas.width / canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    let last = null;
    canvas.addEventListener('pointerdown', (event) => { last = { x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener('pointermove', (event) => {
      if (!last) return;
      const turn = view.fov * Math.PI / 180 / canvas.getBoundingClientRect().height;
      view.yaw -= (event.clientX - last.x) * turn;
      view.pitch = clamp(view.pitch + (event.clientY - last.y) * turn, -1.5, 1.5);
      last = { x: event.clientX, y: event.clientY };
      draw();
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, () => { last = null; });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      view.fov = clamp(view.fov + event.deltaY * 0.05, 30, 110);
      draw();
    }, { passive: false });
    draw();
    return { view, draw, capture: () => { draw(); return canvas.toDataURL('image/png'); }, dispose: () => gl.getExtension('WEBGL_lose_context')?.loseContext() };
  }

  globalThis.CanvasImageTools = Object.freeze({
    gridCells, gridFromPrompt, crop, collageLayout, drawCollage, palette, imagePalette, paletteCard,
    outpaintLayout, outpaintKeep, outpaintImages, outpaintPrompt, erasePrompt, grids, gridPrompt, gridRatio, panoramaPrompt, isPanorama,
    layerMoves, layerMatrix, alphaBounds, layerMoved, transformLayer, mountPanorama,
  });
})();
