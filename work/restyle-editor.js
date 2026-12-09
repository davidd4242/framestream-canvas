/* 画风迁移编辑器：标关键点、调比例、预览变形（0 次调用）。只经回调与画布交互。 */
var RestyleEditor = (() => {
  'use strict';

  const labels = {
    headTop: '头顶（不含发饰）', chin: '下巴', faceL: '左脸缘', faceR: '右脸缘',
    eyeLOut: '左眼外角', eyeLIn: '左眼内角', eyeLTop: '左眼上缘', eyeLBottom: '左眼下缘',
    eyeROut: '右眼外角', eyeRIn: '右眼内角', eyeRTop: '右眼上缘', eyeRBottom: '右眼下缘',
    mouth: '嘴', neck: '颈根', shoulderL: '左肩', shoulderR: '右肩', hipL: '左胯', hipR: '右胯',
    kneeL: '左膝', kneeR: '右膝', footL: '左脚底', footR: '右脚底',
  };
  const metricInfo = {
    heads: ['头身比', 0.1], legRatio: ['腿占下身', 0.01], shoulder: ['肩宽/头', 0.02], faceWidth: ['脸宽/头', 0.01],
    eyeWidth: ['眼宽/脸', 0.005], eyeHeight: ['眼高/头', 0.005], eyeGap: ['眼距/脸', 0.005], eyePos: ['眼位', 0.005], mouthPos: ['嘴位', 0.005],
  };
  const presetNames = { '': '按风格图', q3: 'Q 版 3 头身', moe5: '萌系 5 头身', std65: '标准 6.5 头身', real75: '写实 7.5 头身' };
  const lines = [['headTop', 'chin'], ['faceL', 'faceR'], ['eyeLOut', 'eyeLIn'], ['eyeLTop', 'eyeLBottom'], ['eyeROut', 'eyeRIn'], ['eyeRTop', 'eyeRBottom'],
    ['neck', 'shoulderL'], ['neck', 'shoulderR'], ['shoulderL', 'hipL'], ['shoulderR', 'hipR'], ['hipL', 'hipR'], ['hipL', 'kneeL'], ['hipR', 'kneeR'], ['kneeL', 'footL'], ['kneeR', 'footR']];
  const previewSide = 900;

  const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function canvasOf(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  async function load(dataUrl) {
    const element = new Image();
    element.src = dataUrl;
    await element.decode();
    const full = canvasOf(element.naturalWidth, element.naturalHeight);
    const context = full.getContext('2d', { willReadFrequently: true });
    context.drawImage(element, 0, 0);
    const scale = Math.min(1, previewSide / Math.max(full.width, full.height));
    const small = canvasOf(Math.max(1, Math.round(full.width * scale)), Math.max(1, Math.round(full.height * scale)));
    const smallContext = small.getContext('2d', { willReadFrequently: true });
    smallContext.drawImage(full, 0, 0, small.width, small.height);
    const pixels = smallContext.getImageData(0, 0, small.width, small.height);
    return { full, small, pixels, box: RestyleWarp.silhouette(pixels), aspect: full.width / full.height };
  }

  // options: { name, params, target:{name,dataUrl}|null, style:{name,dataUrl}|null（当前风格图）, styles:[{id,name,dataUrl}]（同一画师的全部风格图）,
  //            onKeypoints(dataUrl) -> Vision 结果|null（0 次调用）, onDetectAI(dataUrl) -> AI 关键点|null（1 次调用，内部先确认）,
  //            onChange(params), onSwap() -> {params,target,style}, onOutput({dataUrl,width,height}), onClose() }
  function open(options) {
    let params = structuredClone(options.params);
    let sources = { target: options.target, style: options.style };
    let images = { target: null, style: null };
    // 同一位画师的几张风格图：当前那张的关键点在 points.style，其余存在 styleBank[id]。
    let styleList = options.styles?.length ? options.styles.slice() : (options.style ? [{ id: '', ...options.style }] : []);
    let activeId = styleList.find((item) => item.dataUrl === options.style?.dataUrl && item.name === options.style?.name)?.id ?? styleList[0]?.id ?? '';
    const styleImages = {};
    params.styleBank = params.styleBank || {};
    const stash = (id) => {
      params.styleBank[id] = { points: params.points.style || null, bodyUnmeasured: params.bodyUnmeasured.style === true, turned: params.turned.style === true,
        manual: (params.manual.style || []).slice(), confidence: { ...(params.confidence.style || {}) } };
    };
    const restore = (id) => {
      const entry = params.styleBank[id] || {};
      params.points.style = entry.points || null;
      params.bodyUnmeasured.style = entry.bodyUnmeasured === true;
      params.turned.style = entry.turned === true;
      params.manual.style = (entry.manual || []).slice();
      params.confidence.style = { ...(entry.confidence || {}) };
      delete params.styleBank[id];
    };
    // 卡片上次记的当前风格图已断开或换了：先把旧的存起来，再取出这张的。旧草稿 activeStyle 为空，视为同一张。
    if (params.activeStyle && params.activeStyle !== activeId) { stash(params.activeStyle); restore(activeId); }
    params.activeStyle = activeId;
    let view = 'target';
    let selectedPoint = 'headTop';
    let split = 0.5;
    let zoom = null; // null = 适应窗口
    let drag = null;
    let holding = false;
    let warped = null;
    let frame = 0;
    let closed = false;
    let groupMode = false;
    const detecting = { target: false, style: false };
    const info = { target: null, style: null }; // 最近一次识别：{ found, sure, pose, ai }
    const previous = document.activeElement;

    const root = document.createElement('div');
    root.className = 'rs-editor';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '画风迁移编辑器');
    root.tabIndex = -1;
    root.innerHTML = '<div class="rs-stage"><canvas></canvas><div class="rs-bar glass"><div class="seg" data-views></div>' +
      '<button type="button" class="button" data-fit>适应</button></div><p class="rs-note" role="status"></p></div>' +
      '<aside class="rs-panel"><header class="ep-head"><div class="ep-title"><strong>比例迁移</strong><span class="ep-sub">' + esc(options.name) + ' · 0 次调用</span></div></header>' +
      '<div class="ep-body"></div><footer class="ep-foot"><button type="button" class="button" data-close>完成</button>' +
      '<button type="button" class="button generate-button" data-output>输出比例图</button></footer></aside>';
    document.body.appendChild(root);
    const canvas = root.querySelector('canvas');
    const context = canvas.getContext('2d');
    const stage = root.querySelector('.rs-stage');
    const body = root.querySelector('.ep-body');
    const note = root.querySelector('.rs-note');
    const outputButton = root.querySelector('[data-output]');

    const role = () => view === 'style' ? 'style' : 'target';
    const pointsOf = (key) => images[key] ? params.points[key] || RestyleWarp.autoPoints(images[key].box, images[key].aspect) : null;
    const metricsOf = (key) => images[key] ? RestyleWarp.measure(pointsOf(key), images[key].aspect, { bodyUnmeasured: params.bodyUnmeasured[key] }) : null;
    const multiStyle = () => styleList.length > 1;
    // 非当前风格图：用存下的点，没有就按剪影模板铺。
    const bankPoints = (id) => {
      const image = styleImages[id];
      return image ? params.styleBank[id]?.points || RestyleWarp.autoPoints(image.box, image.aspect) : null;
    };
    const metricsOfStyle = (id) => {
      if (id === activeId) return metricsOf('style');
      const image = styleImages[id];
      return image ? RestyleWarp.measure(bankPoints(id), image.aspect, { bodyUnmeasured: params.styleBank[id]?.bodyUnmeasured }) : null;
    };
    // 迁移用的风格比例：当前那张，或全部风格图的平均。
    const styleMetrics = () => multiStyle() && params.ratioFrom === 'average'
      ? RestyleWarp.averageMetrics(styleList.map((item) => metricsOfStyle(item.id))) : metricsOf('style');
    const changed = () => { warped = null; options.onChange(structuredClone(params)); };
    const markManual = (key, names) => {
      params.manual[key] = [...new Set([...(params.manual[key] || []), ...names])];
      for (const name of names) delete params.confidence[key]?.[name];
    };

    // 自动识别：本地图像分析 + 本机 Vision（0 次调用），可选叠加 AI 关键点。手动调过的点保留，除非 all。
    async function detect(key, { ai = null, all = false, first = false } = {}) {
      const image = images[key];
      if (!image || detecting[key]) return;
      detecting[key] = true;
      if (role() === key) { renderPanel(); draw(); }
      const vision = options.onKeypoints ? await options.onKeypoints(sources[key].dataUrl).catch(() => null) : null;
      if (closed || images[key] !== image) { detecting[key] = false; return; }
      const result = RestyleDetect.detect(image.pixels, { vision, ai });
      const template = RestyleWarp.autoPoints(image.box, image.aspect);
      const filled = { ...template, ...result.points };
      const keep = all ? [] : (params.manual[key] || []);
      params.points[key] = RestyleDetect.mergeKeep(params.points[key], { points: filled }, keep);
      params.manual[key] = keep.slice();
      params.confidence[key] = Object.fromEntries(RestyleWarp.pointNames.filter((name) => !keep.includes(name))
        .map((name) => [name, result.confidence[name] ?? 0.2]));
      // 有把握（或用了 AI）时，姿势与斜脸一并按识别结果更新；用户之后仍可手动改勾选。
      if (first || ai || result.sure) {
        if (result.pose === 'other') params.bodyUnmeasured[key] = true;
        else if (result.pose === 'standing') params.bodyUnmeasured[key] = false;
        if (ai || result.sure) params.turned[key] = result.turned;
      }
      info[key] = { found: result.found, sure: result.sure, pose: result.pose, ai: Boolean(ai) };
      detecting[key] = false;
      changed();
      renderPanel();
      draw();
    }

    async function detectAI() {
      const key = role();
      if (!images[key] || !options.onDetectAI || detecting[key]) return;
      const button = body.querySelector('[data-ai]');
      if (button) { button.disabled = true; button.textContent = '识别中…'; }
      try {
        const ai = await options.onDetectAI(sources[key].dataUrl);
        if (closed) return;
        if (ai) await detect(key, { ai });
        else renderPanel();
      } catch (error) {
        if (!closed) { note.textContent = error?.message || 'AI 识别失败，请重试'; renderPanel(); }
      }
    }

    // 五官整体：平移或绕中心缩放。
    const faceNames = ['headTop', 'chin', 'faceL', 'faceR', 'eyeLOut', 'eyeLIn', 'eyeLTop', 'eyeLBottom', 'eyeROut', 'eyeRIn', 'eyeRTop', 'eyeRBottom', 'mouth'];
    function moveFace(from, dx, dy, scale = 1) {
      const key = role();
      const points = { ...pointsOf(key) };
      const names = faceNames.filter((name) => from[name]);
      const cx = names.reduce((sum, name) => sum + from[name][0], 0) / names.length;
      const cy = names.reduce((sum, name) => sum + from[name][1], 0) / names.length;
      for (const name of names) {
        points[name] = [Math.min(1, Math.max(0, cx + (from[name][0] - cx) * scale + dx)), Math.min(1, Math.max(0, cy + (from[name][1] - cy) * scale + dy))];
      }
      params.points[key] = points;
      markManual(key, names);
      changed();
    }

    function planFor(image, size) {
      return RestyleWarp.plan({
        points: pointsOf('target'), size, box: image.box,
        targetMetrics: metricsOf('target'), styleMetrics: styleMetrics() || {},
        strength: params.strength, preset: params.preset, overrides: params.overrides, styleTurned: params.turned.style,
      });
    }

    function preview() {
      if (warped || !images.target) return warped;
      const image = images.target;
      const plan = planFor(image, { width: image.small.width, height: image.small.height });
      const out = RestyleWarp.render(image.pixels, plan.grid);
      const result = canvasOf(out.width, out.height);
      result.getContext('2d').putImageData(new ImageData(out.data, out.width, out.height), 0, 0);
      warped = { canvas: result, plan };
      return warped;
    }

    // 舞台上图片的位置（CSS 像素）。
    function placement(width, height) {
      const area = stage.getBoundingClientRect();
      const fit = Math.min((area.width - 48) / width, (area.height - 96) / height);
      const scale = fit * (zoom?.scale || 1);
      return { scale, x: (area.width - width * scale) / 2 + (zoom?.x || 0), y: (area.height - height * scale) / 2 + 24 + (zoom?.y || 0) };
    }

    const shownSource = () => images[role()];

    function draw() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (closed) return;
        const area = stage.getBoundingClientRect();
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.round(area.width * ratio));
        canvas.height = Math.max(1, Math.round(area.height * ratio));
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        const image = shownSource();
        if (!image) return;
        const editing = view === 'target' || view === 'style';
        const place = placement(image.small.width, image.small.height);
        const width = image.small.width * place.scale;
        const height = image.small.height * place.scale;
        const result = editing ? null : preview();
        const resultTop = result ? place.y - result.plan.grid.pad * place.scale : 0;
        const paintResult = () => context.drawImage(result.canvas, place.x, resultTop, result.canvas.width * place.scale, result.canvas.height * place.scale);
        if (editing || holding || !result) context.drawImage(image.small, place.x, place.y, width, height);
        else if (view === 'warp') paintResult();
        else {
          const at = area.width * split;
          context.save(); context.beginPath(); context.rect(0, 0, at, area.height); context.clip();
          context.drawImage(image.small, place.x, place.y, width, height); context.restore();
          context.save(); context.beginPath(); context.rect(at, 0, area.width - at, area.height); context.clip();
          paintResult(); context.restore();
          context.fillStyle = '#fff'; context.fillRect(at - 1, 0, 2, area.height);
        }
        if (editing) drawPoints(place, width, height);
        status(result);
      });
    }

    function drawPoints(place, width, height) {
      const points = pointsOf(role());
      const at = (name) => [place.x + points[name][0] * width, place.y + points[name][1] * height];
      const hidden = params.bodyUnmeasured[role()] ? new Set(RestyleWarp.bodyPoints) : new Set();
      context.lineWidth = 1.5;
      context.strokeStyle = 'rgba(26,155,230,0.9)';
      for (const [a, b] of lines) {
        if (!points[a] || !points[b] || hidden.has(a) || hidden.has(b)) continue;
        context.beginPath(); context.moveTo(...at(a)); context.lineTo(...at(b)); context.stroke();
      }
      if (groupMode) {
        const names = faceNames.filter((name) => points[name]);
        const xs = names.map((name) => at(name)[0]), ys = names.map((name) => at(name)[1]);
        context.save();
        context.setLineDash([5, 4]);
        context.strokeStyle = 'rgba(255,255,255,0.85)';
        context.strokeRect(Math.min(...xs) - 10, Math.min(...ys) - 10, Math.max(...xs) - Math.min(...xs) + 20, Math.max(...ys) - Math.min(...ys) + 20);
        context.restore();
      }
      const confidence = params.confidence[role()] || {};
      for (const name of RestyleWarp.pointNames) {
        if (!points[name] || hidden.has(name)) continue;
        context.beginPath();
        context.arc(...at(name), name === selectedPoint ? 6 : 3.5, 0, Math.PI * 2);
        const unsure = !params.manual[role()]?.includes(name) && name in confidence && confidence[name] < 0.5;
        context.fillStyle = name === selectedPoint ? '#fff' : unsure ? '#f5b301' : '#1a9be6';
        context.fill();
        context.strokeStyle = '#111';
        context.stroke();
      }
    }

    function status(result) {
      let text = '';
      if (view === 'target' || view === 'style') {
        text = detecting[role()] ? '正在识别关键点…' : groupMode ? '拖动任一五官点整体移动 · − / = 缩放五官' : '拖动圆点对准部位 · 当前：' + labels[selectedPoint];
        const unsure = Object.entries(params.confidence[role()] || {}).filter(([name, c]) => c < 0.5 && !params.manual[role()]?.includes(name)
          && !(params.bodyUnmeasured[role()] && RestyleWarp.bodyPoints.includes(name))).length;
        if (!detecting[role()] && unsure) text += ' · ' + unsure + ' 个黄点把握不大，请校准';
      }
      else if (result && result.plan.factor < 0.99) text = '比例差太大，已自动降到 ' + Math.round(result.plan.factor * 100) + '%';
      else if (!params.points.target) text = '目标图关键点还没校准，预览仅供参考';
      note.textContent = text;
      note.classList.toggle('warn', Boolean(result && result.plan.factor < 0.99));
    }

    function renderViews() {
      const items = [['target', '目标图'], ['style', '风格图'], ['warp', '变形预览'], ['compare', '对比']];
      root.querySelector('[data-views]').innerHTML = items.map(([key, label]) =>
        '<button type="button" data-view="' + key + '" aria-pressed="' + (view === key) + '"' + (key === 'style' && !images.style ? ' disabled title="还没有连接风格图"' : '') + '>' + label + '</button>').join('');
    }

    const number = (value, step) => value === null || value === undefined ? '—' : value.toFixed(step >= 0.1 ? 1 : 2);

    // 识别完成等异步重绘时，正在输入的画法要点不丢焦点和光标。
    function renderPanel() {
      const typing = body.querySelector('[data-notes]');
      const keep = typing && typing === document.activeElement ? [typing.selectionStart, typing.selectionEnd, typing.scrollTop] : null;
      renderPanelBody();
      const notes = keep && body.querySelector('[data-notes]');
      if (notes) { notes.focus(); notes.setSelectionRange(keep[0], keep[1]); notes.scrollTop = keep[2]; }
    }

    function renderPanelBody() {
      renderViews();
      outputButton.disabled = !images.target;
      const editing = view === 'target' || view === 'style';
      if (editing) {
        const points = pointsOf(role()) || {};
        body.innerHTML = '<section class="ep-sec"><h4>' + (role() === 'target' ? '目标图' : '风格图') + ' · ' + esc(sources[role()]?.name || '未连接') + '</h4>' +
          '<div class="ep-tools"><button type="button" class="button" data-auto' + (detecting[role()] ? ' disabled' : '') + '>重新识别</button>' +
          '<button type="button" class="button" data-ai' + (options.onDetectAI && !detecting[role()] ? '' : ' disabled') + '>AI 识别（1 次调用）</button>' +
          '<button type="button" class="button" data-mirror>按左侧对称右侧</button>' +
          '<button type="button" class="button" data-swap' + (multiStyle() ? ' disabled title="多张风格图时不能互换"' : '') + '>互换两张图</button></div>' +
          (role() === 'style' && multiStyle() ? '<div class="rs-check">当前风格图<div class="seg">' + styleList.map((item, index) =>
            '<button type="button" data-style-pick="' + esc(item.id) + '" aria-pressed="' + (item.id === activeId) + '" title="' + esc(item.name || '') + '">' + (index + 1) + '</button>').join('') + '</div></div>' : '') +
          detectHint() +
          '<div class="rs-check">拖动<div class="seg"><button type="button" data-group="0" aria-pressed="' + !groupMode + '">单点</button>' +
          '<button type="button" data-group="1" aria-pressed="' + groupMode + '">五官整体</button></div>' +
          (groupMode ? '<button type="button" class="button" data-scale="0.96" title="缩小五官（−）">−</button><button type="button" class="button" data-scale="1.04" title="放大五官（=）">＋</button>' : '') + '</div>' +
          '<label class="rs-check"><input type="checkbox" data-unmeasured' + (params.bodyUnmeasured[role()] ? ' checked' : '') + '>身体不可测（跪坐、半身等）</label>' +
          '<label class="rs-check"><input type="checkbox" data-turned' + (params.turned[role()] ? ' checked' : '') + '>斜脸（脸宽、眼距不参与迁移，眼睛大小按近侧眼换算）</label></section>' +
          '<section class="ep-sec"><h4>关键点</h4><div class="rs-points">' + RestyleWarp.pointNames
            .filter((name) => points[name] && !(params.bodyUnmeasured[role()] && RestyleWarp.bodyPoints.includes(name)))
            .map((name) => '<button type="button" data-point="' + name + '" aria-pressed="' + (name === selectedPoint) + '">' + labels[name] + '</button>').join('') + '</div></section>' +
          (role() === 'target' ? styleSection() : '');
        return;
      }
      const own = metricsOf('target') || {};
      const style = styleMetrics() || {};
      const result = preview()?.plan.metrics || {};
      body.innerHTML = '<section class="ep-sec"><h4>总强度 <output data-strength-out>' + Math.round(params.strength * 100) + '%</output></h4>' +
        '<input type="range" min="0" max="1" step="0.01" value="' + params.strength + '" data-strength aria-label="总强度">' +
        '<label class="rs-check">头身比来源<select data-preset>' + Object.entries(presetNames)
          .map(([key, label]) => '<option value="' + key + '"' + (params.preset === key ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>' +
        (multiStyle() ? '<div class="rs-check">比例取自<div class="seg">' + Object.entries({ active: '当前风格图', average: '全部平均（' + styleList.length + ' 张）' }).map(([key, label]) =>
          '<button type="button" data-ratio="' + key + '" aria-pressed="' + (params.ratioFrom === key) + '">' + label + '</button>').join('') + '</div></div>' : '') +
        (images.style ? '' : '<p class="ep-hint">还没有风格图：用上面的预设或下面的滑条。</p>') + '</section>' +
        '<section class="ep-sec"><h4>逐项（目标 / ' + (multiStyle() && params.ratioFrom === 'average' ? '平均' : '风格') + ' → 结果）</h4>' + Object.entries(metricInfo).map(([key, [label, step]]) => {
          const value = result[key];
          const [low, high] = RestyleWarp.limits[key];
          const off = own[key] === null || own[key] === undefined;
          return '<div class="rs-metric"><span>' + label + '</span><small>' + number(own[key], step) + ' / ' + number(style[key], step) + '</small>' +
            '<output data-out="' + key + '">' + number(value, step) + '</output>' +
            '<input type="range" min="' + low + '" max="' + high + '" step="' + step + '" value="' + (value ?? low) + '" data-metric="' + key + '"' + (off ? ' disabled' : '') + ' aria-label="' + label + '">' +
            (key in params.overrides ? '<button type="button" data-reset="' + key + '" title="恢复自动">↺</button>' : '<i></i>') + '</div>';
        }).join('') + '</section>' + styleSection();
    }

    function detectHint() {
      const key = role();
      const last = info[key];
      const manual = (params.manual[key] || []).length;
      const parts = [];
      if (detecting[key]) parts.push('正在识别…');
      else if (last && (!last.found || !last.sure) && !last.ai) parts.push('<b>本地识别没把握找到脸，建议用 AI 识别（1 次调用）。</b>');
      if (last && !detecting[key]) parts.push('姿势：' + ({ standing: '站立', other: '非站立（已勾选身体不可测）', unknown: '未判断' }[last.pose] || '未判断') + (last.ai ? ' · 已用 AI 校正' : ''));
      if (manual) parts.push('手动调过 ' + manual + ' 个点，重新识别会保留 · <button type="button" class="link" data-auto-all>连同手动点一起重算</button>');
      return parts.length ? '<p class="ep-hint rs-detect">' + parts.join('<br>') + '</p>' : '';
    }

    function styleSection() {
      const details = { strict: '严格', balanced: '平衡', loose: '宽松' };
      return '<section class="ep-sec"><h4>画风重绘（每张 1 次调用，改线稿、上色、阴影和高光' + (/^svg/.test(params.format) ? '' : '，出图后按「变形预览」里的比例在本地变形') + '）</h4>' +
        '<textarea class="rs-notes" data-notes rows="5" maxlength="2000" placeholder="画法要点：线稿、上色、阴影、眼睛画法…（可留空）">' + esc(params.notes) + '</textarea>' +
        '<div class="ep-tools"><button type="button" class="button" data-describe' + (images.style && options.onDescribe ? '' : ' disabled') + '>识别画风（1 次调用）</button></div>' +
        '<div class="rs-check">细节保留<div class="seg">' + Object.entries(details).map(([key, label]) =>
          '<button type="button" data-detail="' + key + '" aria-pressed="' + (params.detail === key) + '">' + label + '</button>').join('') + '</div></div>' +
        '<div class="rs-check">画风力度<div class="seg">' + Object.entries({ light: '轻', medium: '中', strong: '强' }).map(([key, label]) =>
          '<button type="button" data-force="' + key + '" aria-pressed="' + (params.force === key) + '">' + label + '</button>').join('') + '</div></div>' +
        '<div class="rs-check">输出格式<div class="seg">' + Object.entries({ png: 'PNG', 'png-transparent': '透明 PNG' }).map(([key, label]) =>
          '<button type="button" data-format="' + key + '" aria-pressed="' + (params.format === key) + '">' + label + '</button>').join('') + '</div></div>' +
        (/^svg/.test(params.format) ? '<p class="ep-hint">SVG 由本机 Codex 直接画成矢量，不经过本地比例变形；比例以角色原图为准。</p>' : '') +
        '<label class="rs-check"><input type="checkbox" data-whole' + (params.wholeStyle ? ' checked' : '') + '>同时发整张风格图（姿势、表情可能被带过来）</label>' +
        '<button type="button" class="button generate-button" data-redraw' + (images.target && images.style && options.onGenerate ? '' : ' disabled') +
        (images.style ? '' : ' title="先连接风格图"') + '>画风重绘…</button></section>';
    }

    function refreshOutputs() {
      const result = preview()?.plan.metrics || {};
      for (const element of body.querySelectorAll('[data-out]')) {
        element.textContent = number(result[element.dataset.out], metricInfo[element.dataset.out][1]);
      }
    }

    function setView(next) {
      if (next === 'style' && !images.style) return;
      view = next;
      if (view === 'target' || view === 'style') {
        const points = pointsOf(role());
        if (points && !points[selectedPoint]) selectedPoint = 'headTop';
      }
      renderPanel();
      draw();
    }

    function setPoint(name, x, y) {
      const key = role();
      const points = { ...pointsOf(key) };
      points[name] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
      params.points[key] = points;
      markManual(key, [name]);
      changed();
    }

    async function loadSources() {
      note.textContent = '正在读取图片…';
      try { images.target = sources.target ? await load(sources.target.dataUrl) : null; }
      catch { images.target = null; }
      for (const item of styleList) {
        try { styleImages[item.id] = await load(item.dataUrl); }
        catch { delete styleImages[item.id]; }
      }
      images.style = styleImages[activeId] || null;
      if (closed) return;
      // 其余风格图本地识别一次（0 次调用），平均比例和脸部裁切用得上。
      for (const item of styleList) {
        const image = styleImages[item.id];
        if (item.id === activeId || !image || params.styleBank[item.id]?.points) continue;
        const result = RestyleDetect.detect(image.pixels, {});
        params.styleBank[item.id] = { points: { ...RestyleWarp.autoPoints(image.box, image.aspect), ...result.points },
          bodyUnmeasured: result.pose === 'other', turned: result.sure ? result.turned : false, manual: [], confidence: { ...result.confidence } };
      }
      warped = null;
      renderPanel();
      draw();
      if (!images.target) note.textContent = '没有可用的目标图，请先连接一张位图。';
      for (const key of ['target', 'style']) if (images[key] && !params.points[key]) detect(key, { first: true });
    }

    // 切换当前风格图：关键点、不可测、斜脸跟着各自的图走。
    function pickStyle(id) {
      if (id === activeId || !styleImages[id]) return;
      stash(activeId);
      restore(id);
      activeId = id;
      params.activeStyle = id;
      const item = styleList.find((entry) => entry.id === id);
      sources.style = { name: item.name, dataUrl: item.dataUrl };
      images.style = styleImages[id];
      info.style = null;
      changed();
      renderPanel();
      draw();
      if (!params.points.style) detect('style', { first: true });
    }

    async function describe() {
      const button = body.querySelector('[data-describe]');
      button.disabled = true;
      button.textContent = '识别中…';
      try {
        const text = await options.onDescribe(sources.style.dataUrl);
        if (closed) return;
        if (text) { params.notes = text.slice(0, 2000); changed(); }
      } catch (error) {
        if (!closed) note.textContent = error?.message || '识别失败，请重试';
      }
      if (!closed && view !== 'target' && view !== 'style') renderPanel();
    }

    async function output(redraw = false) {
      if (!images.target) return;
      outputButton.disabled = true;
      note.textContent = redraw ? '正在准备参考图…' : '正在按原分辨率生成…';
      await new Promise((resolve) => setTimeout(resolve, 20));
      const image = images.target;
      const size = { width: image.full.width, height: image.full.height };
      // 先把自动铺的点写进卡片，输出和卡片保持一致。
      params.points.target = pointsOf('target');
      if (images.style) params.points.style = pointsOf('style');
      options.onChange(structuredClone(params));
      if (!redraw) {
        const plan = planFor(image, size);
        const pixels = image.full.getContext('2d').getImageData(0, 0, size.width, size.height);
        const out = RestyleWarp.render(pixels, plan.grid);
        const result = canvasOf(out.width, out.height);
        result.getContext('2d').putImageData(new ImageData(out.data, out.width, out.height), 0, 0);
        close();
        options.onOutput({ dataUrl: result.toDataURL('image/png'), width: out.width, height: out.height });
        return;
      }
      // 重绘（先画后变形）：角色原图 + 风格图的脸部与上色局部（整图可选）；出图后由 finish() 在本地按同一组参数变形。
      const reference = (name, role, source, area) => {
        const crop = area || { x: 0, y: 0, width: source.width, height: source.height };
        const scale = Math.min(1, 2048 / Math.max(crop.width, crop.height));
        const small = canvasOf(Math.max(1, Math.round(crop.width * scale)), Math.max(1, Math.round(crop.height * scale)));
        small.getContext('2d').drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, small.width, small.height);
        return { name, role, dataUrl: small.toDataURL('image/png'), width: small.width, height: small.height };
      };
      // 当前风格图在前；每张取脸部，再按余量取下巴以下的上色局部，风格参考最多 6 张。
      const order = [styleList.find((item) => item.id === activeId), ...styleList.filter((item) => item.id !== activeId)].filter((item) => item && styleImages[item.id]);
      const suffix = (index) => order.length > 1 ? ' ' + (index + 1) : '';
      const boxes = order.map((item) => {
        const full = styleImages[item.id].full;
        const points = item.id === activeId ? pointsOf('style') : bankPoints(item.id);
        return { full, face: RestyleWarp.faceBox(points, full), patch: RestyleWarp.patchBox(points, full) };
      });
      const faces = boxes.flatMap((box, index) => box.face ? [reference('画风脸部' + suffix(index), '画风参考', box.full, box.face)] : []);
      const patches = boxes.flatMap((box, index) => box.patch ? [reference('画风局部' + suffix(index), '画风参考', box.full, box.patch)] : []);
      const styles = [...faces, ...patches].slice(0, 6);
      if (params.wholeStyle || !styles.length) styles.push(reference('画风图', '画风参考', images.style.full));
      const references = [reference('角色原图', '角色参考', image.full), ...styles];
      const format = params.format || 'png';
      const prompt = RestyleWarp.buildPrompt({ notes: params.notes, detail: params.detail, force: params.force, styleNames: styles.map((item) => item.name),
        transparent: /transparent$/.test(format), vector: /^svg/.test(format), sameArtist: order.length > 1 });
      const warp = { points: pointsOf('target'), box: image.box, targetMetrics: metricsOf('target'), styleMetrics: styleMetrics() || {},
        strength: params.strength, preset: params.preset, overrides: { ...params.overrides }, styleTurned: params.turned.style };
      close();
      options.onGenerate({ prompt, references, width: size.width, height: size.height, warp: /^svg/.test(format) ? null : warp, format });
    }

    function close() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      root.remove();
      previous?.focus?.();
      options.onClose();
    }

    root.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      const data = button.dataset;
      if (data.view) return setView(data.view);
      if (data.point) { selectedPoint = data.point; renderPanel(); draw(); return; }
      if (data.stylePick !== undefined) return pickStyle(data.stylePick);
      if ('describe' in data) return describe();
      if ('redraw' in data) return output(true);
      if (data.detail) params.detail = data.detail;
      else if (data.force) params.force = data.force;
      else if (data.format) params.format = data.format;
      else if (data.ratio) params.ratioFrom = data.ratio === 'average' ? 'average' : 'active';
      else if (data.reset) delete params.overrides[data.reset];
      else if ('auto' in data) return detect(role());
      else if ('autoAll' in data) return detect(role(), { all: true });
      else if ('ai' in data) return detectAI();
      else if (data.group) { groupMode = data.group === '1'; renderPanel(); draw(); return; }
      else if (data.scale) { moveFace(pointsOf(role()), 0, 0, Number(data.scale)); draw(); return; }
      else if ('mirror' in data) {
        const points = { ...pointsOf(role()) };
        const axis = (points.headTop[0] + points.chin[0]) / 2;
        for (const [left, right] of [['faceL', 'faceR'], ['eyeLOut', 'eyeROut'], ['eyeLIn', 'eyeRIn'], ['eyeLTop', 'eyeRTop'], ['eyeLBottom', 'eyeRBottom'],
          ['shoulderL', 'shoulderR'], ['hipL', 'hipR'], ['kneeL', 'kneeR'], ['footL', 'footR']]) {
          points[right] = [Math.min(1, Math.max(0, 2 * axis - points[left][0])), points[left][1]];
        }
        params.points[role()] = points;
        markManual(role(), ['faceR', 'eyeROut', 'eyeRIn', 'eyeRTop', 'eyeRBottom', 'shoulderR', 'hipR', 'kneeR', 'footR']);
      } else if ('swap' in data) {
        const next = options.onSwap();
        if (!next) return;
        params = structuredClone(next.params);
        sources = { target: next.target, style: next.style };
        styleList = next.styles?.length ? next.styles.slice() : (next.style ? [{ id: '', ...next.style }] : []);
        activeId = styleList[0]?.id ?? '';
        params.activeStyle = activeId;
        for (const id of Object.keys(styleImages)) delete styleImages[id];
        [info.target, info.style] = [info.style, info.target];
        view = 'target';
        loadSources();
        return;
      } else if ('fit' in data) { zoom = null; draw(); return; }
      else if ('close' in data) return close();
      else if ('output' in data) return output();
      else return;
      changed();
      renderPanel();
      draw();
    });

    root.addEventListener('input', (event) => {
      const target = event.target;
      if ('strength' in target.dataset) {
        params.strength = Number(target.value);
        body.querySelector('[data-strength-out]').textContent = Math.round(params.strength * 100) + '%';
      } else if (target.dataset.metric) params.overrides[target.dataset.metric] = Number(target.value);
      else if ('notes' in target.dataset) { params.notes = target.value; options.onChange(structuredClone(params)); return; }
      else return;
      changed();
      refreshOutputs();
      draw();
    });

    root.addEventListener('change', (event) => {
      const target = event.target;
      if ('whole' in target.dataset) params.wholeStyle = target.checked;
      else if ('unmeasured' in target.dataset) params.bodyUnmeasured[role()] = target.checked;
      else if ('turned' in target.dataset) params.turned[role()] = target.checked;
      else if ('preset' in target.dataset) { params.preset = target.value; delete params.overrides.heads; }
      else if (!('strength' in target.dataset || target.dataset.metric)) return;
      if (!('strength' in target.dataset || target.dataset.metric)) changed();
      renderPanel();
      draw();
    });

    const local = (event) => {
      const area = stage.getBoundingClientRect();
      return [event.clientX - area.left, event.clientY - area.top];
    };

    canvas.addEventListener('pointerdown', (event) => {
      const image = shownSource();
      if (!image) return;
      root.focus();
      const [x, y] = local(event);
      canvas.setPointerCapture(event.pointerId);
      if (view === 'compare' && Math.abs(x - stage.clientWidth * split) < 24) { drag = { kind: 'split' }; return; }
      if (view === 'target' || view === 'style') {
        const place = placement(image.small.width, image.small.height);
        const points = pointsOf(role());
        let best = null;
        let reach = event.pointerType === 'touch' ? 24 : 12;
        for (const name of RestyleWarp.pointNames) {
          if (!points[name] || (params.bodyUnmeasured[role()] && RestyleWarp.bodyPoints.includes(name))) continue;
          const d = Math.hypot(place.x + points[name][0] * image.small.width * place.scale - x, place.y + points[name][1] * image.small.height * place.scale - y);
          // 重叠时优先当前选中的点。
          if (d < reach || (d <= reach && name === selectedPoint)) { best = name; reach = d; }
        }
        if (best && groupMode && faceNames.includes(best)) { selectedPoint = best; drag = { kind: 'group', x, y, from: { ...points } }; draw(); return; }
        if (best) { selectedPoint = best; drag = { kind: 'point', name: best }; renderPanel(); draw(); return; }
      }
      drag = { kind: 'pan', x, y, from: { scale: zoom?.scale || 1, x: zoom?.x || 0, y: zoom?.y || 0 } };
    });

    canvas.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const [x, y] = local(event);
      if (drag.kind === 'split') split = Math.min(1, Math.max(0, x / stage.clientWidth));
      else if (drag.kind === 'pan') zoom = { scale: drag.from.scale, x: drag.from.x + x - drag.x, y: drag.from.y + y - drag.y };
      else if (drag.kind === 'group') {
        const image = shownSource();
        const place = placement(image.small.width, image.small.height);
        moveFace(drag.from, (x - drag.x) / (image.small.width * place.scale), (y - drag.y) / (image.small.height * place.scale));
      } else {
        const image = shownSource();
        const place = placement(image.small.width, image.small.height);
        setPoint(drag.name, (x - place.x) / (image.small.width * place.scale), (y - place.y) / (image.small.height * place.scale));
      }
      draw();
    });

    // 松手后刷新面板，让「手动调过 N 个点」及时出现。
    const endDrag = () => { const moved = drag && (drag.kind === 'point' || drag.kind === 'group'); drag = null; if (moved) renderPanel(); };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const image = shownSource();
      if (!image) return;
      const [x, y] = local(event);
      const before = placement(image.small.width, image.small.height);
      const scale = Math.min(12, Math.max(0.5, (zoom?.scale || 1) * Math.exp(-event.deltaY * 0.0015)));
      zoom = { scale, x: zoom?.x || 0, y: zoom?.y || 0 };
      const after = placement(image.small.width, image.small.height);
      const k = after.scale / before.scale;
      zoom.x += x - (x - before.x) * k - after.x;
      zoom.y += y - (y - before.y) * k - after.y;
      draw();
    }, { passive: false });

    // 编辑器打开时，按键不传给画布。
    root.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.isComposing) return;
      const typing = event.target.matches('input, select, textarea');
      if (event.key === 'Escape') { event.preventDefault(); return close(); }
      if (typing) return;
      const editing = view === 'target' || view === 'style';
      const views = { 1: 'target', 2: 'style', 3: 'warp', 4: 'compare' };
      if (views[event.key]) { event.preventDefault(); setView(views[event.key]); }
      else if (event.key === '0') { zoom = null; draw(); }
      else if (event.key === '\\') { holding = true; draw(); }
      else if (editing && shownSource() && groupMode && (event.key === '-' || event.key === '=')) {
        event.preventDefault();
        moveFace(pointsOf(role()), 0, 0, event.key === '=' ? 1.02 : 0.98);
        draw();
      } else if (editing && shownSource() && groupMode && event.key.startsWith('Arrow')) {
        event.preventDefault();
        const image = shownSource();
        const unit = event.shiftKey ? 10 : 1;
        moveFace(pointsOf(role()), (event.key === 'ArrowLeft' ? -unit : event.key === 'ArrowRight' ? unit : 0) / image.full.width,
          (event.key === 'ArrowUp' ? -unit : event.key === 'ArrowDown' ? unit : 0) / image.full.height);
        draw();
      } else if (editing && shownSource() && event.key.startsWith('Arrow')) {
        event.preventDefault();
        const image = shownSource();
        const p = pointsOf(role())[selectedPoint];
        const unit = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -unit : event.key === 'ArrowRight' ? unit : 0;
        const dy = event.key === 'ArrowUp' ? -unit : event.key === 'ArrowDown' ? unit : 0;
        setPoint(selectedPoint, p[0] + dx / image.full.width, p[1] + dy / image.full.height);
        draw();
      } else if (editing && shownSource() && (event.key === '[' || event.key === ']')) {
        const names = RestyleWarp.pointNames.filter((name) => !(params.bodyUnmeasured[role()] && RestyleWarp.bodyPoints.includes(name)));
        selectedPoint = names[(names.indexOf(selectedPoint) + (event.key === ']' ? 1 : names.length - 1)) % names.length];
        renderPanel();
        draw();
      }
    });
    root.addEventListener('keyup', (event) => { if (event.key === '\\') { holding = false; draw(); } });
    for (const type of ['paste', 'drop', 'dragover', 'contextmenu']) {
      root.addEventListener(type, (event) => { if (event.target.matches('textarea')) { event.stopPropagation(); return; } event.preventDefault(); event.stopPropagation(); });
    }

    const observer = new ResizeObserver(() => draw());
    observer.observe(stage);
    renderPanel();
    root.focus();
    loadSources();
    return { close };
  }

  // 出图后的本地变形：对齐人物框后按任务里冻结的参数变形。返回新图，模型原图放在 rawDataUrl。
  async function finish(warp, image) {
    if (!warp?.points || !image?.dataUrl) return image;
    const loaded = await load(image.dataUrl);
    const size = { width: loaded.full.width, height: loaded.full.height };
    const points = RestyleWarp.remapPoints(warp.points, warp.box, loaded.box);
    const plan = RestyleWarp.plan({ ...warp, points, size, box: loaded.box });
    const pixels = loaded.full.getContext('2d').getImageData(0, 0, size.width, size.height);
    const out = RestyleWarp.render(pixels, plan.grid);
    const canvas = canvasOf(out.width, out.height);
    canvas.getContext('2d').putImageData(new ImageData(out.data, out.width, out.height), 0, 0);
    return { ...image, dataUrl: canvas.toDataURL('image/png'), width: out.width, height: out.height, rawDataUrl: image.dataUrl };
  }

  return Object.freeze({ open, finish });
})();
