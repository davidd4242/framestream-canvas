(() => {
  'use strict';
  const G = CanvasGraph;
  const R = CanvasRuntime;
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icons = {
    plus:'M12 5v14M5 12h14',minus:'M5 12h14',upload:'M12 15V3m-4 4 4-4 4 4M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5',
    settings:'M4 7h16M4 17h16M9 4v6m6 4v6',sliders:'M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m8 4v6',
    panel:'M4 5h16v14H4zM14 5v14',close:'m6 6 12 12M18 6 6 18',cursor:'m5 3 13 9-6 1-3 6L5 3z',
    hand:'M8 11V6a1.5 1.5 0 0 1 3 0v4-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v5-2a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-14 2l-2-3a1.5 1.5 0 0 1 2.4-1.8L8 13',
    fit:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',help:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9 9a3 3 0 1 1 4.7 2.5c-1 .7-1.7 1.3-1.7 2.5m0 3h.01',
    map:'m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2V6zm6-2v14m6-12v14',network:'M3 5h6v6H3zm12 8h6v6h-6zm-6-5h2a3 3 0 0 1 3 3v2a3 3 0 0 0 1 2',
    image:'M3 5h18v14H3zm0 11 5-5 5 5 3-3 5 5m-6-9h.01',spark:'M12 2v5m0 10v5M2 12h5m10 0h5M8 6l2 4-4-2m12 0-4 2 2-4m2 12-4-2 2 4m-8 0 2-4-4 2',
    output:'M3 7h18v13H3zM8 4h8m-9 11 3 3 6-6',copy:'M9 8h11v12H9zM5 16H4V4h11v1',preview:'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    trash:'M4 6h16m-14 0 1 14h10l1-14M9 6V3h6v3m-5 4v6m4-6v6',chevron:'m7 10 5 5 5-5',ratio:'M3 6h18v12H3zM8 9H6v2m10 4h2v-2',
    link:'m9 15 6-6M8 17l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 8a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-1 1',
    unlink:'m4 4 16 16M4 13l-1 1a4 4 0 0 0 6 6l3-3m0-10 3-3a4 4 0 0 1 6 6l-1 1',arrow:'M4 12h15m-6-6 6 6-6 6',
    edit:'m5 16-1 4 4-1 11-11-3-3L5 16zm9-9 3 3',download:'M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4',clock:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm0-15v5l3 2',
  };
  const icon = (name) => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[name] + '"></path></svg>';
  document.querySelectorAll('[data-icon]').forEach((item) => { item.innerHTML = icon(item.dataset.icon); });

  const canvas = $('#canvas');
  const stage = $('#stage');
  const nodesLayer = $('#nodes');
  const edgesLayer = $('#edges');
  const labelsLayer = $('#edge-labels');
  const inspector = $('#inspector');
  const details = $('#details');
  const popover = $('#popover');
  const dialog = $('#dialog');
  const fileInput = $('#file-input');
  const zoomSlider = $('#zoom-slider');
  const nodeSelector = '.node[data-node]';

  const pins = [['琥珀','#e2b275'],['青玉','#72d2bf'],['雾蓝','#84b4e8'],['淡紫','#bfa1e8'],['珊瑚','#ea929b'],['苔绿','#a1be89']];
  const roleColors = {'角色参考':'#72d2bf','画风参考':'#bfa1e8','构图参考':'#e2b275','动作参考':'#84b4e8','生成结果':'#9aa8b8'};
  const fields = [
    ['subject','主体与总览','主体','描述核心画面，可用 @ 引用已连接的参考图'],
    ['style','画风','画风','例如电影胶片质感、冷青与琥珀色、柔和边缘光'],
    ['expression','表情','表情','例如眉梢微挑、神情自信、直视镜头'],
    ['composition','构图','构图','例如低机位三分构图、浅景深背景虚化'],
    ['action','肢体动作','动作','例如单手插兜、侧身回眸、衣角微扬'],
  ];
  const ratioBoxes = {'1:1':[14,14],'16:9':[18,10],'9:16':[10,18],'4:3':[16,12],'3:4':[12,16],'21:9':[20,9],'custom':[14,14]};
  const resHints = {'1K':'1024px','2K':'1920px','4K':'3840px'};
  const typeInfo = {reference:['参考图','image','ref'],generate:['生图','spark','gen'],result:['结果','output','output']};

  const jobsInFlight = new Map();
  let state, storage, selected, fileTarget, drag, inspectorOpen, toastTimer, saveTimer, hoverRef, currentMenu, miniTransform;
  let spaceHeld = false;
  let panTool = false;
  let endpoint = '';
  let example = false;
  let restoreFit = true;
  let dragDepth = 0;
  let miniPointer = null;
  let dialogJob = null;
  let lastPromptKey = 'subject';
  let allFieldsOpen = false;

  const lookup = (id) => state.nodes.find((node) => node.id === id);
  const canSeeImage = (node) => Boolean(node?.dataUrl && /^data:image\/(?!svg)[\w.+-]+[;,]/i.test(node.dataUrl));
  const pin = (node) => /^#[\da-f]{6}$/i.test(node.pin) ? node.pin : '#e2b275';
  const narrow = () => matchMedia('(max-width: 720px)').matches;
  const localPoint = (x, y) => { const box = canvas.getBoundingClientRect(); return {x:x-box.left,y:y-box.top}; };
  const worldPoint = ({x,y}) => ({x:(x-state.view.x)/state.view.scale,y:(y-state.view.y)/state.view.scale});
  const center = () => worldPoint({x:canvas.clientWidth/2,y:canvas.clientHeight/2});
  const referenceName = (node) => node.type === 'reference' ? '@' + node.name : node.name;
  const shownRatio = (ratio) => ratio === 'custom' ? '自定义' : ratio;
  const shownSize = (width,height) => width && height ? width + ' × ' + height : '尺寸待定';

  function sizeText(node) {
    try {
      const size = G.dimensions(node);
      return shownSize(size.width,size.height) + ' · ' + size.resolution;
    } catch {
      return '请输入有效宽高';
    }
  }

  function toast(message) {
    const item = $('#toast');
    clearTimeout(toastTimer);
    item.textContent = message;
    item.hidden = false;
    toastTimer = setTimeout(() => { item.hidden = true; }, 3200);
  }

  function report(error) { toast(error?.message || '操作失败，请重试'); }
  function snapshot() { return {state, selected, endpoint, example}; }

  function persist() {
    clearTimeout(saveTimer);
    if (!storage || !state) return;
    $('#save-status').textContent = '正在保存';
    saveTimer = setTimeout(() => {
      storage.save(snapshot()).then(() => {
        $('#save-status').textContent = '已保存到本机';
      }).catch(() => { $('#save-status').textContent = '保存失败'; });
    }, 160);
  }

  function dimensionsOf(node) {
    const element = nodesLayer.querySelector('[data-node="' + CSS.escape(node.id) + '"]');
    if (element) return {w:element.offsetWidth,h:element.offsetHeight};
    return {w:{reference:232,generate:296,result:258}[node.type],h:{reference:152,generate:192,result:168}[node.type]};
  }

  function graphBounds() {
    if (!state.nodes.length) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const node of state.nodes) {
      const {w,h} = dimensionsOf(node);
      left = Math.min(left,node.x);
      top = Math.min(top,node.y - 26);
      right = Math.max(right,node.x+w);
      bottom = Math.max(bottom,node.y+h);
    }
    return {x:left,y:top,w:right-left,h:bottom-top};
  }

  function fit() {
    const bounds = graphBounds();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!bounds) {
      state.view = {x:w/2,y:h/2,scale:1};
    } else {
      const padLeft = w < 720 ? 58 : 88;
      const padRight = w < 720 ? 22 : 48;
      const padTop = h < 600 ? 64 : 92;
      const padBottom = (!narrow() && inspectorOpen && selected) ? 210 : (h < 600 ? 74 : 112);
      const scale = Math.min(1.08, Math.max(0.08, Math.min((w - padLeft - padRight) / bounds.w, (h - padTop - padBottom) / bounds.h)));
      state.view = {
        scale,
        x: padLeft + (w - padLeft - padRight - bounds.w * scale) / 2 - bounds.x * scale,
        y: padTop + (h - padTop - padBottom - bounds.h * scale) / 2 - bounds.y * scale,
      };
    }
    closePopover();
    showView();
    persist();
  }

  function iconButton(name, actionName, label, id='', classes='') {
    return '<button type="button" class="icon-button ' + classes + '" data-action="' + actionName + '" data-id="' + esc(id) + '" aria-label="' + label + '" title="' + label + '">' + icon(name) + '</button>';
  }

  function button(name, actionName, label, id='', classes='') {
    return '<button type="button" class="button ' + classes + '" data-action="' + actionName + '" data-id="' + esc(id) + '">' + (name?icon(name):'') + esc(label) + '</button>';
  }

  function pill(node,key,label,name) {
    return '<button type="button" class="pill" data-action="option" data-key="' + key + '" data-id="' + esc(node.id) + '">' + (name?icon(name):'') + esc(label) + icon('chevron') + '</button>';
  }

  function positionInspector() {
    if (inspector.hidden || !selected) return;
    if (narrow()) {
      inspector.style.left = '';
      inspector.style.top = '';
      return;
    }
    let anchor = null;
    if (selected.kind === 'node') {
      anchor = nodesLayer.querySelector('[data-node="' + CSS.escape(selected.id) + '"]');
    } else if (selected.kind === 'edge') {
      anchor = labelsLayer.querySelector('[data-id="' + CSS.escape(selected.id) + '"]');
    }
    const w = inspector.offsetWidth || 540;
    const h = inspector.offsetHeight || 170;
    const minLeft = 72;
    const maxLeft = Math.max(minLeft, innerWidth - w - 16);
    const minTop = 64;
    const maxTop = Math.max(minTop, innerHeight - h - 16);
    let left = (innerWidth - w) / 2;
    let top = maxTop;
    if (anchor) {
      const box = anchor.getBoundingClientRect();
      left = box.left + box.width / 2 - w / 2;
      top = box.bottom + 14;
      if (top > maxTop && box.top - h - 46 > minTop) {
        top = maxTop;
      }
    }
    inspector.style.left = Math.round(Math.max(minLeft, Math.min(maxLeft, left))) + 'px';
    inspector.style.top = Math.round(Math.max(minTop, Math.min(maxTop, top))) + 'px';
  }

  function showView() {
    const {x,y,scale} = state.view;
    stage.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
    const pct = Math.round(scale * 100);
    $('#zoom-value').textContent = pct + '%';
    if (zoomSlider) zoomSlider.value = String(Math.max(15, Math.min(250, pct)));
    const spacing = (scale < .25 ? 80 : scale < .5 ? 48 : 24) * scale;
    $('#grid').style.backgroundSize = spacing + 'px ' + spacing + 'px';
    $('#grid').style.backgroundPosition = (x % spacing) + 'px ' + (y % spacing) + 'px';
    drawMini();
    positionInspector();
  }

  function centerAt(point) {
    state.view.x = canvas.clientWidth/2 - point.x*state.view.scale;
    state.view.y = canvas.clientHeight/2 - point.y*state.view.scale;
    showView();
  }

  function zoomAt(value, point = {x:canvas.clientWidth/2,y:canvas.clientHeight/2}) {
    const prior = worldPoint(point);
    const scale = Math.max(.08,Math.min(4,value));
    state.view = {x:point.x-prior.x*scale,y:point.y-prior.y*scale,scale};
    showView();
    persist();
  }

  function svg(name, attributes) {
    const child = document.createElementNS('http://www.w3.org/2000/svg',name);
    Object.entries(attributes).forEach(([key,value]) => child.setAttribute(key,value));
    return child;
  }

  function drawMini() {
    const mini = $('#mini-map');
    if ($('#mini').hidden || !state.nodes.length) { mini.replaceChildren(); return; }
    const bounds = graphBounds();
    const viewport = worldPoint({x:0,y:0});
    const vw = canvas.clientWidth/state.view.scale;
    const vh = canvas.clientHeight/state.view.scale;
    const w = Math.max(bounds.w + 140, vw * .72);
    const h = Math.max(bounds.h + 140, vh * .72);
    const s = Math.min(152/w,80/h);
    const x = 83-(bounds.x+bounds.w/2)*s;
    const y = 47-(bounds.y+bounds.h/2)*s;
    miniTransform = {x,y,s};
    const visible = svg('rect',{x:x+viewport.x*s,y:y+viewport.y*s,width:vw*s,height:vh*s,rx:3,fill:'rgba(255,255,255,0.06)',stroke:'rgba(226,178,117,0.45)','stroke-width':0.9});
    const items = state.nodes.map((node) => {
      const size = dimensionsOf(node);
      return svg('rect',{x:x+node.x*s,y:y+node.y*s,width:size.w*s,height:size.h*s,rx:2,fill:pin(node),opacity:node.id===selected?.id ? 1 : .52});
    });
    mini.replaceChildren(visible,...items);
  }

  function portPoint(node, direction) {
    const {w,h} = dimensionsOf(node);
    return {x:node.x+(direction==='out' ? w : 0),y:node.y+h/2};
  }

  function bezier(a,b) {
    const c = Math.max(46,Math.min(260,Math.abs(b.x-a.x)*.52 + Math.abs(b.y-a.y)*.04));
    return 'M ' + a.x + ' ' + a.y + ' C ' + (a.x+c) + ' ' + a.y + ', ' + (b.x-c) + ' ' + b.y + ', ' + b.x + ' ' + b.y;
  }

  function drawEdges() {
    const lines = document.createDocumentFragment();
    const labels = document.createDocumentFragment();
    for (const edge of state.edges) {
      const source = lookup(edge.source), target = lookup(edge.target);
      if (!source || !target) continue;
      const a = portPoint(source,'out'), b = portPoint(target,'in');
      const path = bezier(a,b);
      const color = roleColors[edge.role] || '#9aa8b8';
      const active = hoverRef === source.id || currentMenu?.id === edge.id || selected?.id === target.id || selected?.id === source.id || selected?.id === edge.id;
      const hit = svg('path',{d:path,class:'edge-hit','data-action':'edge','data-id':edge.id});
      const line = svg('path',{d:path,class:'edge-line' + (active?' emphasized':'')});
      line.style.setProperty('--edge-color',color);
      lines.append(hit,line);
      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'edge-label' + (active?' is-active':'');
      label.style.cssText = '--edge-color:' + color + ';left:' + ((a.x+b.x)/2) + 'px;top:' + ((a.y+b.y)/2) + 'px';
      label.dataset.action = 'edge';
      label.dataset.id = edge.id;
      label.textContent = edge.role;
      label.title = '点击编辑连线用途或断开';
      labels.append(label);
    }
    if (drag?.kind === 'wire') {
      const origin = lookup(drag.id);
      const fixed = portPoint(origin,drag.direction);
      const pattern = drag.direction === 'out' ? bezier(fixed,drag.point) : bezier(drag.point,fixed);
      const line = svg('path',{d:pattern,class:'edge-line pending emphasized'});
      line.style.setProperty('--edge-color','#e2b275');
      lines.append(line);
    }
    edgesLayer.replaceChildren(lines);
    labelsLayer.replaceChildren(labels);
  }

  function toolbar(node) {
    const id = esc(node.id);
    const previewLabel = node.type === 'generate' ? '查看结构化指令' : '预览图片';
    return '<div class="toolbar glass" aria-label="节点快捷工具">' +
      '<button type="button" class="icon-button pin-toggle" data-action="pin" data-id="' + id + '" aria-label="更换 Pin 颜色" title="更换 Pin 颜色"><span class="pin-dot"></span></button><i></i>' +
      iconButton('sliders','inspector','展开/收起节点参数',id) +
      iconButton('copy','duplicate','复制节点',id) +
      iconButton('plus','derive','派生下游节点',id) +
      iconButton('preview','preview',previewLabel,id) +
      iconButton('edit','rename','重命名节点',id) + '<i></i>' +
      iconButton('trash','delete','删除节点',id,'danger') + '</div>';
  }

  function bindingChip(binding,generatorId,insert=false) {
    const label = '@' + binding.name;
    return '<button type="button" class="ref-chip" data-action="' + (insert?'mention':'focus-ref') + '" data-id="' + esc(binding.id) + '" data-gen="' + esc(generatorId) + '" title="' + esc((insert?'插入 ':'定位 ') + label + ' · ' + binding.role) + '">' +
      (canSeeImage(binding)?'<img alt="" src="' + esc(binding.dataUrl) + '">':icon('link')) +
      '<span class="ref-label">' + esc(label) + '</span></button>';
  }

  function formatMentions(text, bindings) {
    let cursor = 0;
    let result = '';
    for (const item of G.mentionRanges(text,bindings)) {
      result += esc(text.slice(cursor,item.start));
      result += '<span class="mention" data-ref="' + esc(item.id) + '">' + esc(text.slice(item.start,item.end)) + '</span>';
      cursor = item.end;
    }
    return result + esc(text.slice(cursor));
  }

  function media(node) {
    if (canSeeImage(node)) {
      return '<div class="node-media has-image" data-preview="true" data-id="' + esc(node.id) + '"><img src="' + esc(node.dataUrl) + '" alt="' + esc(node.name) + '" draggable="false"></div>';
    }
    const status = node.type === 'reference' ? '导入参考图' : ({running:'正在生成…',waiting:'等待载入结果图',error:'生成失败'})[node.status] || '载入结果图';
    return '<button type="button" class="node-media is-empty" data-action="' + (node.status === 'running'?'ignore':'fill') + '" data-id="' + esc(node.id) + '">' + icon(node.status==='running'?'clock':'image') + esc(status) + '</button>';
  }

  function port(node,direction) {
    const label = direction === 'out' ? '输出端口' : (node.type === 'generate'?'参考输入端口':'生成结果输入端口');
    return '<button type="button" class="port ' + direction + '" data-port="' + direction + '" aria-label="' + esc(node.name + ' ' + label) + '" title="' + label + '（拖动连线）"></button>';
  }

  function renderNode(node) {
    const [label,mark,type] = typeInfo[node.type];
    const id = esc(node.id);
    const active = selected?.id === node.id && selected.kind === 'node';
    const nodeElement = document.createElement('article');
    nodeElement.dataset.node = node.id;
    nodeElement.setAttribute('aria-label',node.name + ' · ' + label);
    nodeElement.className = 'node ' + type + (active?' selected':'') + (hoverRef===node.id?' mentioned':'');
    nodeElement.tabIndex = 0;
    nodeElement.style.cssText = 'left:' + node.x + 'px;top:' + node.y + 'px;--pin:' + pin(node);
    const status = node.example && node.type==='result' ? '示例' : label;

    let content;
    if (node.type === 'generate') {
      const binds = G.refBindings(state,node.id);
      const body = node.fields.subject ? formatMentions(node.fields.subject,binds) : '<span class="placeholder">点击描述画面，可用 @ 引用已连线参考图…</span>';
      const busy = jobsInFlight.has(node.id);
      const filledDims = fields.slice(1).filter(([key]) => node.fields[key]?.trim()).map(([, , short]) => '<span class="dim-badge">' + short + '</span>').join('');
      content = '<div class="gen-body">' +
        '<div class="node-refs">' + (binds.length ? binds.map((ref) => bindingChip(ref,node.id)).join('') : '<span class="placeholder" style="font-size:10px">将参考图连线至左侧端口</span>') + '</div>' +
        '<div class="gen-brief" data-action="edit-prompt" data-id="' + id + '" title="点击展开参数浮层编辑提示词">' + body + '</div>' +
        (filledDims ? '<div class="gen-dims">' + filledDims + '</div>' : '') +
        '<div class="gen-options">' +
          pill(node,'ratio',shownRatio(node.ratio),'ratio') +
          pill(node,'resolution',node.resolution) +
          '<button type="button" class="button generate-button" style="margin-left:auto" data-action="generate" data-id="' + id + '"' + (busy?' disabled':'') + '>' + icon('spark') + (busy?'生成中…':'生成') + '</button>' +
        '</div></div>';
    } else {
      const meta = node.status === 'error' ? '失败，可重试' : node.status === 'running' ? '生成中' : shownSize(node.width,node.height);
      const footBtn = node.type==='result' && node.job
        ? '<button type="button" data-action="handoff" data-id="' + id + '">' + icon('copy') + '交接指令</button>'
        : '<button type="button" data-action="' + (canSeeImage(node)?'preview':'fill') + '" data-id="' + id + '">' + icon(canSeeImage(node)?'preview':'upload') + (canSeeImage(node)?'预览':'载入') + '</button>';
      content = '<div class="node-frame">' + media(node) + '<footer class="node-foot"><span>' + esc(meta) + '</span>' + footBtn + '</footer></div>';
    }

    nodeElement.innerHTML =
      '<header class="node-header" data-role="node-header">' +
        '<span class="node-pin-dot" aria-hidden="true"></span>' +
        '<span class="node-icon">' + icon(mark) + '</span>' +
        '<strong class="node-title" title="' + esc(referenceName(node)) + '">' + esc(referenceName(node)) + '</strong>' +
        '<span class="node-tag">' + status + '</span>' +
      '</header>' +
      content +
      (node.type!=='reference'?port(node,'in'):'') +
      (node.type==='result' && !canSeeImage(node)?'':port(node,'out')) +
      (active?toolbar(node):'');
    return nodeElement;
  }

  function renderGraph() {
    if (!state) return;
    nodesLayer.replaceChildren(...state.nodes.map(renderNode));
    $('#graph-count').textContent = state.nodes.length + ' 节点 · ' + state.edges.length + ' 连线';
    $('#empty').hidden = Boolean(state.nodes.length);
    drawEdges();
    drawMini();
  }

  function customSize(node) {
    if (node.ratio!=='custom') return '';
    const input = (key,label) => '<label class="field"><span>' + label + '</span><input type="number" min="1" step="1" data-setting="' + key + '" data-id="' +
      esc(node.id) + '" value="' + esc(node[key]) + '"></label>';
    return '<div class="custom-size">' + input('customWidth','宽度 px') + '<span aria-hidden="true">×</span>' + input('customHeight','高度 px') + '</div>';
  }

  function updateMentionShelf(node) {
    const shelf = $('#mentions-found');
    if (!shelf) return;
    const bindings = G.refBindings(state,node.id);
    const matches = new Set(fields.flatMap(([key]) => G.mentionRanges(node.fields[key],bindings).map((ref) => ref.id)));
    shelf.hidden = !matches.size;
    shelf.innerHTML = '<span style="font-size:10px;color:var(--quiet)">已引用：</span>' + bindings.filter((ref) => matches.has(ref.id)).map((ref) => bindingChip(ref,node.id)).join('');
  }

  function renderDetails() {
    if (!state) return;
    const node = selected?.kind === 'node' ? lookup(selected.id) : null;
    const edge = selected?.kind === 'edge' ? state.edges.find((item) => item.id === selected.id) : null;

    if (!inspectorOpen || (!node && !edge)) {
      inspector.hidden = true;
      $('[data-action="inspector"]').setAttribute('aria-pressed', 'false');
      return;
    }

    inspector.hidden = false;
    $('[data-action="inspector"]').setAttribute('aria-pressed', 'true');

    if (edge) {
      inspector.classList.add('is-compact-card');
      details.innerHTML = '<div class="dock-card">' +
        '<div class="dock-top"><strong>连线用途 · ' + esc(edge.role) + '</strong>' + iconButton('close','inspector','关闭参数浮层') + '</div>' +
        '<p class="item-note">' + esc(lookup(edge.source)?.name) + ' → ' + esc(lookup(edge.target)?.name) + '</p>' +
        '<div class="inline-actions">' +
          (G.roles.includes(edge.role) ? button('sliders','edge','更改用途',edge.id) : '') +
          button('unlink','disconnect','断开连线',edge.id,'danger') +
        '</div></div>';
      requestAnimationFrame(positionInspector);
      return;
    }

    if (node.type === 'generate') {
      inspector.classList.remove('is-compact-card');
      const binds = G.refBindings(state,node.id);
      const busy = jobsInFlight.has(node.id);
      const activeMeta = fields.find(([key]) => key === lastPromptKey) || fields[0];
      const tabsHtml = fields.map(([key, , short]) => {
        const hasVal = Boolean(node.fields[key]?.trim());
        const isCurrent = !allFieldsOpen && key === activeMeta[0];
        return '<button type="button" class="dim-tab' + (isCurrent?' active':'') + (hasVal?' has-value':'') + '" data-action="dim-tab" data-key="' + key + '" data-id="' + esc(node.id) + '">' + short + '</button>';
      }).join('');

      const inputsHtml = allFieldsOpen
        ? '<div class="fields-grid">' + fields.map(([key,label,,hint]) =>
            '<label class="field ' + key + '"><span>' + label + '</span><textarea data-field="' + key + '" data-id="' + esc(node.id) + '" placeholder="' + esc(hint) + '" spellcheck="false">' + esc(node.fields[key]) + '</textarea></label>'
          ).join('') + '</div>'
        : '<label class="field ' + activeMeta[0] + '"><textarea data-field="' + activeMeta[0] + '" data-id="' + esc(node.id) + '" placeholder="' + esc(activeMeta[3]) + '" spellcheck="false">' + esc(node.fields[activeMeta[0]]) + '</textarea></label>';

      details.innerHTML = '<div class="dock-card">' +
        '<div class="dock-top">' +
          '<div class="dock-refs">' + (binds.length ? binds.map((ref) => bindingChip(ref,node.id,true)).join('') : '<span class="item-note">连接参考图后可点此插入 @引用</span>') + '</div>' +
          iconButton('close','inspector','收起参数浮层') +
        '</div>' +
        '<div class="dock-tabs">' + tabsHtml +
          '<button type="button" class="dock-toggle" data-action="toggle-fields">' + (allFieldsOpen ? '收起为单栏' : '展开全部 5 项') + '</button>' +
        '</div>' +
        inputsHtml +
        '<div class="linked-refs" id="mentions-found" aria-label="已引用图片" hidden></div>' +
        customSize(node) +
        '<div class="dock-bar">' +
          pill(node,'ratio',shownRatio(node.ratio),'ratio') +
          pill(node,'resolution',node.resolution) +
          '<output class="inspector-size">' + esc(sizeText(node)) + '</output>' +
          '<span class="dock-spacer"></span>' +
          button('preview','preview','结构化指令',node.id,'subtle') +
          '<button type="button" class="button generate-button" data-action="generate" data-id="' + esc(node.id) + '"' + (busy?' disabled':'') + '>' + icon('spark') + (busy?'生成中…':'生成') + '</button>' +
        '</div></div>';
      updateMentionShelf(node);
      requestAnimationFrame(positionInspector);
      return;
    }

    inspector.classList.add('is-compact-card');
    const [label,mark] = typeInfo[node.type];
    const preview = canSeeImage(node) ? '<img class="inspector-image" alt="" src="' + esc(node.dataUrl) + '">' : '';
    const source = state.edges.find((item) => item.target === node.id && item.role === '生成结果');
    const retry = source && node.status==='error' ? button('spark','retry','重试生成',node.id) : '';
    const desc = node.status==='error' ? node.error : node.status==='running' ? '生成请求正在进行…' :
      node.status==='waiting' && node.type==='result' ? '载入生成的图片后，可继续作为下游参考图串联。' : '';
    details.innerHTML = '<div class="dock-card">' +
      '<div class="detail-heading"><span class="detail-icon">' + icon(mark) + '</span><div><strong>' + esc(referenceName(node)) + '</strong><small>' + label + ' · ' + esc(shownSize(node.width,node.height)) + '</small></div>' +
        iconButton('edit','rename','重命名节点',node.id) + iconButton('close','inspector','关闭参数浮层') + '</div>' +
      preview +
      (desc ? '<p class="item-note">' + esc(desc) + '</p>' : '') +
      '<div class="inline-actions">' +
        (node.status==='running' ? '' : button('upload','fill',canSeeImage(node)?'更换图片':'载入图片',node.id)) +
        (canSeeImage(node) ? button('preview','preview','查看大图',node.id) : retry) +
        (node.job ? button('copy','handoff','交接指令',node.id) : '') +
      '</div></div>';
    requestAnimationFrame(positionInspector);
  }

  function showInspector(open) {
    inspectorOpen = Boolean(open);
    if (inspectorOpen && !selected && state?.nodes.length) {
      const gen = state.nodes.find((item) => item.type === 'generate') || state.nodes[0];
      selected = {kind:'node',id:gen.id};
      renderGraph();
    }
    renderDetails();
  }

  function setSelection(kind,id,options={}) {
    const changed = !(selected?.kind===kind && selected?.id===id);
    selected = id ? {kind,id} : null;
    if (!selected) {
      inspectorOpen = false;
    } else if (options.openInspector !== undefined) {
      inspectorOpen = options.openInspector;
    } else if (kind === 'node' && !narrow()) {
      const target = lookup(id);
      if (target?.type === 'generate') inspectorOpen = true;
      else if (changed) inspectorOpen = false;
    }
    closePopover();
    renderGraph();
    renderDetails();
    if (changed) persist();
  }

  function closePopover() {
    const previous = currentMenu;
    currentMenu = null;
    popover.hidden = true;
    if (previous?.kind === 'edge' && state) drawEdges();
  }

  function placeMenu(anchor, html, data) {
    currentMenu = data;
    popover.innerHTML = html;
    popover.hidden = false;
    const box = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
    const pivot = Math.max(8,Math.min(innerWidth - popover.offsetWidth - 8,box.left));
    let y = box.bottom + 6;
    if (y + popover.offsetHeight + 8 > innerHeight) y = box.top - popover.offsetHeight - 6;
    popover.style.left = pivot + 'px';
    popover.style.top = Math.max(8,y) + 'px';
  }

  function menuItem(actionName,label,id='',value='',active=false,name='',extraClass='') {
    return '<button type="button" class="menu-item ' + extraClass + (actionName==='disconnect'||actionName==='delete'?' danger':'') +
      '" data-action="' + actionName + '" data-id="' + esc(id) + '" data-value="' + esc(value) + '" aria-current="' + active + '">' +
      (name?icon(name):'') + esc(label) + '</button>';
  }

  function openEdgeMenu(id,anchor) {
    const edge = state.edges.find((item) => item.id===id);
    if (!edge) return;
    const bounds = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
    const wasOpen = currentMenu?.kind==='edge' && currentMenu.id===id;
    setSelection('edge',id,{openInspector:false});
    if (wasOpen) return closePopover();
    const options = G.roles.includes(edge.role) ? '<div class="menu-title">参考用途</div>' +
      G.roles.map((role) => menuItem('set-role',role,id,role,role===edge.role)).join('') : '<div class="menu-title">生成结果</div>';
    placeMenu(bounds,options + '<div class="menu-sep"></div>' + menuItem('disconnect','断开连线',id,'',false,'unlink'),{kind:'edge',id});
    drawEdges();
  }

  function openOption(anchor,node,key) {
    if (currentMenu?.kind===key && currentMenu.id===node.id) return closePopover();
    if (key === 'ratio') {
      const items = G.ratios.map((value) => {
        const [bw,bh] = ratioBoxes[value] || [14,14];
        return '<button type="button" class="menu-item ratio-item" data-action="set-ratio" data-id="' + esc(node.id) + '" data-value="' + esc(value) + '" aria-current="' + (value===node.ratio) + '">' +
          '<span class="ratio-box" style="width:' + bw + 'px;height:' + bh + 'px"></span><span>' + esc(shownRatio(value)) + '</span></button>';
      }).join('');
      placeMenu(anchor,'<div class="menu-title">画幅比例</div><div class="menu-grid">' + items + '</div>',{kind:key,id:node.id});
      return;
    }
    const items = G.resolutions.map((value) =>
      '<button type="button" class="menu-item" data-action="set-resolution" data-id="' + esc(node.id) + '" data-value="' + esc(value) + '" aria-current="' + (value===node.resolution) + '">' +
        '<span>' + esc(value) + '</span><small>' + esc(resHints[value] || '') + '</small></button>'
    ).join('');
    placeMenu(anchor,'<div class="menu-title">输出解析度</div><div class="menu-seg">' + items + '</div>',{kind:key,id:node.id});
  }

  function openPins(anchor,node) {
    if (currentMenu?.kind==='pin' && currentMenu.id===node.id) return closePopover();
    const palette = pins.map(([name,color]) => '<button type="button" class="swatch" style="--pin:' + color + '" data-action="set-pin" data-id="' +
      esc(node.id) + '" data-value="' + color + '" aria-label="' + name + ' Pin" aria-current="' + (pin(node)===color) + '"></button>').join('');
    placeMenu(anchor,'<div class="menu-title">Pin 颜色标记</div><div class="swatch-row">' + palette + '</div>',{kind:'pin',id:node.id});
  }

  function openNodeMenu(node,point) {
    const id = node.id;
    const html = '<div class="menu-title">' + esc(referenceName(node)) + '</div>' +
      menuItem('inspector','展开/收起参数',id,'',false,'sliders') +
      menuItem('preview',node.type==='generate'?'查看结构化指令':'查看大图',id,'',false,'preview') +
      menuItem('derive','派生下游节点',id,'',false,'plus') +
      menuItem('duplicate','复制节点',id,'',false,'copy') +
      menuItem('rename','重命名',id,'',false,'edit') +
      '<div class="menu-sep"></div>' +
      menuItem('delete','删除节点',id,'',false,'trash');
    placeMenu({left:point.x,top:point.y,bottom:point.y},html,{kind:'node-menu',id});
  }

  function showDialog(title,content,kind='') {
    closePopover();
    dialog.className = kind;
    $('#dialog-content').innerHTML = '<header class="dialog-head"><strong>' + esc(title) + '</strong>' +
      iconButton('close','close-dialog','关闭') + '</header><div class="dialog-body">' + content + '</div>';
    if (!dialog.open) dialog.showModal();
  }

  function openSettings() {
    showDialog('生成方式','<p>留空时会生成交接指令和待载入的结果节点。接入兼容端点后，点击「生成」将把指令和已连线的参考图发送至该地址。</p>' +
      '<form id="endpoint-form" class="field"><span>生图端点 URL</span><input type="url" id="endpoint" class="form-input" placeholder="http://127.0.0.1:8180/generate" value="' +
      esc(endpoint) + '"><button class="button generate-button" type="submit">保存设置</button></form>' +
      '<p>端点接受 JSON POST，返回图片、imageDataUrl 或 imageUrl。跨域端点需允许当前预览来源。</p>');
  }

  function openHelp() {
    showDialog('操作说明','<ul class="help-list"><li>中键拖动或按住空格拖动平移画布；滚轮、左下角滑块与小地图均可缩放导航。</li>' +
      '<li>直接拖入本地图片、点左侧导入按钮或 Ctrl / Cmd + V 粘贴创建参考图节点。</li><li>拖动节点左右端口连线，点击连线标签可更改参考用途或断开。</li>' +
      '<li>选中生图节点后，在节点下方浮层用自然语言编辑主体、画风、表情、构图与动作，键入 @ 可插入参考图。</li><li>右键任意节点可呼出快捷菜单；离线生成支持复制指令或导出含参考图的 JSON。</li></ul>');
  }

  function openImage(node) {
    if (!canSeeImage(node)) return fileForNode(node);
    showDialog(referenceName(node),'<img class="dialog-image" src="' + esc(node.dataUrl) + '" alt="' + esc(node.name) + '"><p>' + esc(shownSize(node.width,node.height)) + '</p>','preview');
  }

  function showJob(job,result) {
    dialogJob = job;
    const hint = result && result.status==='waiting' ? '<p>该结果节点正在等待图片，可将交接指令发给 Codex 出图后再载入本节点。</p>' :
      '<p>导出的 JSON 包含完整结构化指令、绑定清单与内嵌参考图。</p>';
    const inputs = job.references.length ? '<p>已绑定 ' + job.references.length + ' 张参考图。</p>' : '';
    showDialog(result?'生成交接':'结构化生图指令',hint + '<pre>' + esc(job.prompt) + '</pre>' + inputs +
      '<div class="inline-actions">' + button('copy','copy-job','复制指令') + button('download','export-job','导出交接 JSON') +
      (result && result.status!=='running'?button('upload','fill','载入结果图片',result.id):'') + '</div>');
  }

  function reveal(node,always=false) {
    const {x,y,scale} = state.view;
    const {w,h} = dimensionsOf(node);
    const left = node.x*scale+x, top = node.y*scale+y;
    if (always || left < 68 || top < 64 || left+w*scale>canvas.clientWidth-20 || top+h*scale>canvas.clientHeight-24) {
      centerAt({x:node.x+w/2,y:node.y+h/2});
      persist();
    }
  }

  function fileForNode(node) {
    if (!node || node.status==='running') return;
    if (dialog.open) dialog.close();
    fileTarget = {id:node.id};
    fileInput.multiple = false;
    fileInput.click();
  }

  function chooseImage(point = center()) {
    fileTarget = {point};
    fileInput.multiple = true;
    fileInput.click();
  }

  async function importImages(files,target={point:center()}) {
    const loaded = await Promise.allSettled([...files].map(R.readImage));
    const images = loaded.filter((record) => record.status==='fulfilled').map((record) => record.value);
    let chosen;
    if (target.id && images.length) {
      const node = lookup(target.id);
      if (!node || node.status==='running') return;
      const {dataUrl,width,height} = images[0];
      Object.assign(node,{dataUrl,width,height,status:'ready',error:'',example:false});
      chosen = node;
    } else if (target.point) {
      images.forEach((image,index) => {
        const data = {...image,name:image.name.replace(/\.[^.]+$/,'').trim() || '参考图',x:target.point.x+index*26,y:target.point.y+index*196};
        chosen = G.addNode(state,'reference',data);
      });
    }
    if (chosen) {
      setSelection('node',chosen.id,{openInspector:false});
      persist();
      toast(target.id?'图片已载入':'已导入 ' + images.length + ' 张参考图');
    }
    const invalid = loaded.find((record) => record.status==='rejected');
    if (invalid) report(invalid.reason);
  }

  function rename(node) {
    showDialog('重命名节点','<form id="name-form" data-id="' + esc(node.id) + '" class="field"><span>节点名称</span><input id="node-name" class="form-input" maxlength="72" required value="' +
      esc(node.name) + '"><button type="submit" class="button generate-button">保存名称</button></form>');
    $('#node-name').select();
  }

  async function generate(node, retryResult) {
    if (!node || jobsInFlight.has(node.id)) return;
    const job = retryResult?.job ?? G.buildJob(state,node.id);
    if (!job.references.length && !Object.values(job.fields).some((value) => value.trim())) throw new Error('请先填写提示词或连接参考图');
    const result = retryResult || G.makeResult(state,node.id,job);
    if (!endpoint) {
      result.status = 'waiting';
      setSelection('node',result.id,{openInspector:false});
      reveal(result);
      persist();
      showJob(job,result);
      return;
    }
    const controller = new AbortController();
    jobsInFlight.set(node.id,{controller,resultId:result.id});
    result.status = 'running';
    result.error = '';
    setSelection('node',result.id,{openInspector:false});
    reveal(result);
    persist();
    try {
      const image = await R.execute(endpoint,job,{signal:controller.signal});
      if (!lookup(result.id) || controller.signal.aborted) return;
      Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',error:''});
      toast('生成完成，结果图已连接');
    } catch (error) {
      if (!lookup(result.id) || controller.signal.aborted) return;
      result.status = 'error';
      result.error = error.message || '生成失败';
      report(error);
    } finally {
      jobsInFlight.delete(node.id);
      renderGraph();
      renderDetails();
      persist();
    }
  }

  function removeNode(node) {
    for (const [source,job] of jobsInFlight) {
      if (![source,job.resultId].includes(node.id)) continue;
      job.controller.abort();
      const result = lookup(job.resultId);
      if (result && result.id!==node.id) { result.status = 'waiting'; result.error = ''; }
    }
    G.removeNode(state,node.id);
    if (selected?.id===node.id) {
      selected = null;
      inspectorOpen = false;
    }
    renderGraph();
    renderDetails();
    persist();
  }

  function putMention(node,binding,field,range) {
    if (!field) {
      setSelection('node',node.id,{openInspector:true});
      field = $('textarea[data-field="' + lastPromptKey + '"]',details) || $('textarea',details);
    }
    if (!field) return;
    const start = range?.start ?? field.selectionStart ?? field.value.length;
    const end = range?.end ?? field.selectionEnd ?? field.value.length;
    const buffer = field.value.slice(0,start);
    const prefix = buffer && !/[\s\p{P}]$/u.test(buffer) ? ' ' : '';
    field.setRangeText(prefix+'@'+binding.name+' ',start,end,'end');
    node.fields[field.dataset.field] = field.value;
    closePopover();
    field.focus();
    renderGraph();
    updateMentionShelf(node);
    persist();
    highlight(binding.id);
  }

  function mentionOptions(field,node) {
    const end = field.selectionStart;
    const text = field.value.slice(0,end);
    const start = text.lastIndexOf('@');
    if (start < 0 || /[\n,，。:：]/.test(text.slice(start+1)) || /[A-Za-z0-9_.+%@-]/.test(text[start-1] || '')) {
      if (currentMenu?.kind==='mention') closePopover();
      return;
    }
    const term = text.slice(start+1).trim().toLowerCase();
    const possible = G.refBindings(state,node.id).filter((ref) => ref.name.toLowerCase().includes(term));
    if (!possible.length) { if (currentMenu?.kind==='mention') closePopover(); return; }
    placeMenu(field,'<div class="menu-title">插入已绑定参考</div>' +
      possible.map((ref) => menuItem('choose-mention','@'+ref.name,ref.id,'',false,'link')).join(''),
    {kind:'mention',id:node.id,field,start,end});
  }

  function highlight(id) {
    if (hoverRef===id) return;
    hoverRef=id;
    for (const element of nodesLayer.querySelectorAll(nodeSelector)) element.classList.toggle('mentioned',element.dataset.node===id);
    drawEdges();
  }

  async function action(event,control) {
    const {action:command,id,value,key,gen} = control.dataset;
    if (!state) return;
    const node = lookup(id);
    const direction = command==='zoom-in' ? 1.22 : 1/1.22;
    if (!['edge','option','pin','choose-mention'].includes(command)) closePopover();
    switch (command) {
      case 'new': {
        const pos = center();
        const generated = G.addNode(state,'generate',{x:pos.x-148,y:pos.y-96});
        setSelection('node',generated.id,{openInspector:true});
        return;
      }
      case 'upload': return chooseImage();
      case 'fill': return fileForNode(node);
      case 'settings': return openSettings();
      case 'help': return openHelp();
      case 'inspector': return showInspector(!inspectorOpen);
      case 'dim-tab':
        lastPromptKey = key;
        allFieldsOpen = false;
        renderDetails();
        $('textarea[data-field="' + key + '"]',details)?.focus();
        return;
      case 'toggle-fields':
        allFieldsOpen = !allFieldsOpen;
        renderDetails();
        return;
      case 'pan-tool':
      case 'select-tool':
        panTool = command==='pan-tool';
        for (const [name,active] of [['pan-tool',panTool],['select-tool',!panTool]]) {
          const item = $('[data-action="' + name + '"]');
          item.classList.toggle('active',active);
          item.setAttribute('aria-pressed',String(active));
        }
        document.body.classList.toggle('pan-ready',panTool||spaceHeld);
        return;
      case 'minimap':
        $('#mini').hidden = !$('#mini').hidden;
        control.setAttribute('aria-pressed',String(!$('#mini').hidden));
        return drawMini();
      case 'fit': return fit();
      case 'zoom-out':
      case 'zoom-in': return zoomAt(state.view.scale*direction);
      case 'zoom-reset': return zoomAt(1);
      case 'pin': return openPins(control,node);
      case 'set-pin':
        node.pin = value;
        renderGraph();
        return persist();
      case 'edge':
        return openEdgeMenu(id, control instanceof SVGElement ? {left:event.clientX,top:event.clientY,bottom:event.clientY} : control);
      case 'set-role':
        G.setRole(state,id,value);
        renderGraph();
        renderDetails();
        return persist();
      case 'disconnect':
        G.removeEdge(state,id);
        setSelection(null,null);
        renderGraph();
        return persist();
      case 'option': return openOption(control,node,key);
      case 'set-ratio':
      case 'set-resolution':
        node[command.slice(4)] = value;
        renderGraph();
        renderDetails();
        return persist();
      case 'delete': return removeNode(node);
      case 'rename': return rename(node);
      case 'duplicate': {
        const copy = G.duplicateNode(state,id);
        setSelection('node',copy.id);
        return reveal(copy);
      }
      case 'derive': {
        const next = G.derive(state,id);
        setSelection('node',next.id);
        return reveal(next);
      }
      case 'preview': return node.type==='generate'?showJob(G.buildJob(state,node.id)):openImage(node);
      case 'handoff': return showJob(node.job,node);
      case 'generate': return generate(node);
      case 'retry': {
        const source = state.edges.find((edge) => edge.target===id && edge.role==='生成结果');
        return generate(source && lookup(source.source),node);
      }
      case 'close-dialog': return dialog.close();
      case 'copy-job':
        await R.copyText(dialogJob.prompt);
        return toast('结构化指令已复制');
      case 'export-job':
        R.downloadJson(dialogJob,'帧流-生图交接.json');
        return toast('已导出指令与参考图');
      case 'edit-prompt':
        lastPromptKey = 'subject';
        setSelection('node',id,{openInspector:true});
        $('textarea[data-field="subject"]',details)?.focus();
        return;
      case 'focus-ref':
        highlight(id);
        return reveal(node);
      case 'mention':
        return putMention(lookup(gen),node);
      case 'choose-mention': {
        const menu = currentMenu;
        if (menu?.kind==='mention') putMention(lookup(menu.id),node,menu.field,menu);
        return;
      }
    }
  }

  document.addEventListener('click',(event) => {
    const control = event.target.closest('[data-action]');
    if (!control) { if (!popover.contains(event.target)) closePopover(); return; }
    action(event,control).catch(report);
  });

  document.addEventListener('submit',(event) => {
    const form = event.target;
    if (!['name-form','endpoint-form'].includes(form.id)) return;
    event.preventDefault();
    if (form.id==='name-form') {
      G.renameNode(state,form.dataset.id,$('#node-name').value);
      renderGraph();
      renderDetails();
    } else {
      const value = $('#endpoint').value.trim();
      if (value && !/^https?:\/\//i.test(value)) { toast('请输入 HTTP 或 HTTPS 端点'); return; }
      endpoint = value;
      updateMode();
    }
    dialog.close();
    persist();
  });

  function updateMode() { $('#mode-label').textContent = endpoint ? '已接入后端' : '离线编排'; }

  if (zoomSlider) {
    zoomSlider.addEventListener('input',() => {
      if (!state) return;
      zoomAt(Number(zoomSlider.value) / 100);
    });
  }

  details.addEventListener('input',(event) => {
    const control = event.target;
    if (!control.dataset.id) return;
    const node = lookup(control.dataset.id);
    if (!node) return;
    if (control.dataset.field) {
      lastPromptKey = control.dataset.field;
      node.fields[lastPromptKey] = control.value;
      mentionOptions(control,node);
      updateMentionShelf(node);
      const tab = details.querySelector('.dim-tab[data-key="' + CSS.escape(lastPromptKey) + '"]');
      if (tab) tab.classList.toggle('has-value', Boolean(control.value.trim()));
    } else if (control.dataset.setting) {
      node[control.dataset.setting] = control.value;
      const out = $('.inspector-size',details);
      if (out) out.textContent = sizeText(node);
    }
    renderGraph();
    persist();
  });

  details.addEventListener('focusin',(event) => {
    if (event.target.dataset.field) lastPromptKey = event.target.dataset.field;
  });

  function hoverTarget(event) {
    const control = event.target.closest('[data-ref],.ref-chip');
    return control ? control.dataset.ref || control.dataset.id : undefined;
  }

  document.addEventListener('pointerover',(event) => {
    const id = hoverTarget(event);
    if (id) highlight(id);
  });

  document.addEventListener('pointerout',(event) => {
    if (hoverTarget(event) && !event.relatedTarget?.closest?.('[data-ref],.ref-chip')) highlight(undefined);
  });

  function typing(target) { return target instanceof Element && Boolean(target.closest('textarea,input,select,[contenteditable=true]')); }

  document.addEventListener('keydown',(event) => {
    if (!state) return;
    if (event.key==='Escape') {
      if (!popover.hidden) closePopover();
      else if (inspectorOpen) showInspector(false);
      return;
    }
    if (currentMenu?.kind==='mention' && event.key==='Enter' && event.target===currentMenu.field && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $('[data-action="choose-mention"]',popover)?.click();
      return;
    }
    if (typing(event.target) || dialog.open || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code==='Space' && !(event.target instanceof Element && event.target.closest('button'))) {
      event.preventDefault();
      spaceHeld = true;
      document.body.classList.add('pan-ready');
    } else if ((event.key==='Delete' || event.key==='Backspace') && selected) {
      event.preventDefault();
      if (selected.kind==='node') removeNode(lookup(selected.id));
      else { G.removeEdge(state,selected.id); setSelection(null,null); }
    } else if (event.key==='Enter' && event.target.matches?.(nodeSelector)) {
      setSelection('node',event.target.dataset.node,{openInspector:true});
    }
  });

  function releaseSpace() {
    spaceHeld = false;
    document.body.classList.toggle('pan-ready',panTool);
  }

  window.addEventListener('keyup',(event) => { if (event.code==='Space') releaseSpace(); });
  window.addEventListener('blur',releaseSpace);
  window.addEventListener('pagehide',() => { if (state && storage) storage.save(snapshot()).catch(() => {}); });

  function beginPointer(event) {
    if (!state || event.button===2 || drag) return;
    const point = localPoint(event.clientX,event.clientY);
    const element = event.target.closest(nodeSelector);
    const node = element && lookup(element.dataset.node);
    const portEl = event.target.closest('[data-port]');
    const canPan = event.button===1 || (event.button===0 && (spaceHeld || panTool || (event.pointerType==='touch'&&!node)));
    if (canPan) {
      drag = {kind:'pan',point,initial:{...state.view},pointer:event.pointerId};
      document.body.classList.add('is-panning');
    } else if (portEl && node) {
      closePopover();
      drag = {kind:'wire',id:node.id,direction:portEl.dataset.port,point:worldPoint(point),pointer:event.pointerId};
      portEl.classList.add('is-source');
      drawEdges();
    } else if (node && !event.target.closest('[data-action],button')) {
      setSelection('node',node.id);
      drag = {kind:'move',id:node.id,point,initial:{x:node.x,y:node.y},pointer:event.pointerId};
    } else if (!node && !event.target.closest('[data-action],button')) {
      setSelection(null,null);
      return;
    } else {
      return;
    }
    if (event.button===0 && !typing(document.activeElement)) canvas.focus({preventScroll:true});
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  canvas.addEventListener('pointerdown',beginPointer);
  canvas.addEventListener('pointermove',(event) => {
    if (!drag || drag.pointer!==event.pointerId) return;
    const point = localPoint(event.clientX,event.clientY);
    if (drag.kind==='wire') {
      drag.point = worldPoint(point);
      drawEdges();
    } else {
      const dx = point.x-drag.point.x, dy = point.y-drag.point.y;
      if (drag.kind==='pan') {
        state.view.x = drag.initial.x+dx;
        state.view.y = drag.initial.y+dy;
        showView();
      } else if (Math.abs(dx)+Math.abs(dy)>2 || drag.moved) {
        drag.moved = true;
        const node = lookup(drag.id);
        node.x = drag.initial.x+dx/state.view.scale;
        node.y = drag.initial.y+dy/state.view.scale;
        const element = $(nodeSelector+'[data-node="' + CSS.escape(node.id) + '"]',nodesLayer);
        element.style.left = node.x+'px';
        element.style.top = node.y+'px';
        drawEdges();
        drawMini();
        positionInspector();
      }
    }
  });

  function endPointer(event,cancelled=false) {
    if (!drag || drag.pointer!==event.pointerId) return;
    const finished = drag;
    drag = null;
    document.body.classList.remove('is-panning');
    if (finished.kind==='wire') {
      const target = cancelled ? null : document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-port]');
      const targetNode = target?.closest(nodeSelector);
      if (targetNode && target.dataset.port!==finished.direction) {
        const source = finished.direction==='out'?finished.id:targetNode.dataset.node;
        const dest = finished.direction==='out'?targetNode.dataset.node:finished.id;
        try {
          const edge = G.connect(state,source,dest);
          setSelection('node',dest);
          toast(edge.role==='生成结果'?'已连接结果':'已连接 · '+edge.role);
        } catch (error) { report(error); }
      }
      renderGraph();
      renderDetails();
    }
    persist();
  }

  canvas.addEventListener('pointerup',(event) => endPointer(event));
  canvas.addEventListener('pointercancel',(event) => endPointer(event,true));
  canvas.addEventListener('auxclick',(event) => { if (event.button===1) event.preventDefault(); });
  canvas.addEventListener('contextmenu',(event) => {
    const card = event.target.closest(nodeSelector);
    if (!card || !state) return;
    event.preventDefault();
    const node = lookup(card.dataset.node);
    if (!node) return;
    setSelection('node',node.id,{openInspector:false});
    openNodeMenu(node,{x:event.clientX,y:event.clientY});
  });

  canvas.addEventListener('dblclick',(event) => {
    if (!state) return;
    const card = event.target.closest(nodeSelector);
    if (card) {
      const node = lookup(card.dataset.node);
      if (event.target.closest('[data-preview]') && canSeeImage(node)) openImage(node);
      else if (event.target.closest('.node-header')) rename(node);
      return;
    }
    if (event.target.closest('button,[data-action]')) return;
    const point = worldPoint(localPoint(event.clientX,event.clientY));
    const node = G.addNode(state,'generate',{x:point.x-148,y:point.y-96});
    setSelection('node',node.id,{openInspector:true});
  });

  let wheelZoom, wheelPoint, wheelFrame;
  canvas.addEventListener('wheel',(event) => {
    if (!state || drag) return;
    event.preventDefault();
    closePopover();
    const factor = event.deltaMode===1 ? 16 : event.deltaMode===2 ? 240 : 1;
    wheelZoom = (wheelZoom ?? state.view.scale)*Math.exp(-Math.max(-180,Math.min(180,event.deltaY*factor))*.0027);
    wheelPoint = localPoint(event.clientX,event.clientY);
    if (wheelFrame) return;
    wheelFrame = requestAnimationFrame(() => {
      wheelFrame = null;
      zoomAt(wheelZoom,wheelPoint);
      wheelZoom = undefined;
    });
  },{passive:false});

  const mini = $('#mini');
  function moveMini(event) {
    if (!miniTransform) return;
    const bounds = mini.getBoundingClientRect();
    const {x,y,s} = miniTransform;
    centerAt({x:((event.clientX-bounds.left)/bounds.width*166-x)/s,y:((event.clientY-bounds.top)/bounds.height*94-y)/s});
  }

  mini.addEventListener('pointerdown',(event) => {
    if (!state?.nodes.length) return;
    miniPointer = event.pointerId;
    mini.setPointerCapture(event.pointerId);
    moveMini(event);
  });
  mini.addEventListener('pointermove',(event) => { if (event.pointerId===miniPointer) moveMini(event); });
  mini.addEventListener('lostpointercapture',() => { miniPointer=null; persist(); });

  const fileDrag = (event) => event.dataTransfer.types.includes('Files');
  canvas.addEventListener('dragenter',(event) => {
    if (!fileDrag(event)) return;
    dragDepth++;
    $('#drop-overlay').hidden = false;
  });
  canvas.addEventListener('dragover',(event) => {
    if (!fileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  canvas.addEventListener('dragleave',(event) => {
    if (!fileDrag(event)) return;
    dragDepth = Math.max(0,dragDepth-1);
    if (!dragDepth) $('#drop-overlay').hidden = true;
  });
  canvas.addEventListener('drop',(event) => {
    if (!state || !fileDrag(event)) return;
    event.preventDefault();
    dragDepth=0;
    $('#drop-overlay').hidden = true;
    importImages(event.dataTransfer.files,{point:worldPoint(localPoint(event.clientX,event.clientY))}).catch(report);
  });
  window.addEventListener('dragover',(event) => { if (fileDrag(event)) event.preventDefault(); });
  window.addEventListener('drop',(event) => { if (fileDrag(event)) event.preventDefault(); });
  window.addEventListener('paste',(event) => {
    if (!state || dialog.open) return;
    const files = [...(event.clipboardData?.items ?? [])].filter((item) => item.kind==='file'&&item.type.startsWith('image/')).map((item) => item.getAsFile()).filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    importImages(files).catch(report);
  });

  fileInput.addEventListener('change',() => {
    if (!fileInput.files.length) return;
    importImages([...fileInput.files],fileTarget).catch(report);
    fileTarget = undefined;
    fileInput.value = '';
  });

  let lastNarrow = narrow();
  window.addEventListener('resize',() => {
    if (!state) return;
    if (narrow() !== lastNarrow) {
      lastNarrow = narrow();
      if (lastNarrow) {
        $('#mini').hidden = true;
        $('[data-action="minimap"]').setAttribute('aria-pressed','false');
      }
      positionInspector();
    }
    if (restoreFit) requestAnimationFrame(fit);
    else showView();
  });

  async function imageSeed(seed) {
    const refs = seed.references ?? [];
    const sources = await Promise.all(refs.map(async (ref,index) => {
      let image = {};
      if (ref.dataUrl || ref.url) {
        try { image = await R.resolveImage(ref); }
        catch (error) { report(error); }
      }
      return G.addNode(state,'reference',{...ref,...image,name:ref.name || image.name,x:0,y:index*214,example});
    }));
    const generator = G.addNode(state,'generate',{
      name:'图像生成',x:362,y:sources.length>1?Math.max(0,(sources.length-1)*107-12):0,
      fields:seed.fields,ratio:seed.ratio,resolution:seed.resolution,customWidth:seed.customWidth,customHeight:seed.customHeight,example,
    });
    sources.forEach((source,index) => G.connect(state,source.id,generator.id,
      G.roles.includes(refs[index].role)?refs[index].role:G.roles[0]));
    if (seed.result) {
      let resultImage;
      try { resultImage = await R.resolveImage(seed.result); } catch (error) { report(error); }
      const output = G.makeResult(state,generator.id);
      Object.assign(output,{...resultImage,example,name:seed.result.name||output.name,status:resultImage?'ready':'waiting',y:generator.y+10});
    }
    return {kind:'node',id:generator.id};
  }

  async function start() {
    let seed;
    let key = 'default';
    try { ({key,value:seed} = await R.readSeed()); }
    catch (error) { key=error.seedKey || key; report(error); }
    storage = await R.openStorage(key);
    let saved;
    try { saved = await storage.load(); } catch (error) { report(error); }
    if (narrow()) {
      $('#mini').hidden = true;
      $('[data-action="minimap"]').setAttribute('aria-pressed','false');
    }
    if (saved?.state) {
      state = G.create(saved.state);
      selected = saved.selected && (lookup(saved.selected.id) || state.edges.some((edge) => edge.id===saved.selected.id)) ? saved.selected : null;
      endpoint = typeof saved.endpoint==='string'?saved.endpoint:'';
      example = Boolean(saved.example);
      restoreFit = false;
      for (const item of state.nodes) if (item.status==='running') {
        item.status = 'error';
        item.error = '上次请求中断，可以重试。';
      }
    } else {
      example = key==='default' && !seed;
      const config = seed || (example ? JSON.parse($('#canvas-demo').textContent) : {title:'新工作流',fields:{}});
      state = G.create({title:config.title});
      selected = await imageSeed(config);
    }
    inspectorOpen = Boolean(!narrow() && selected?.kind === 'node' && lookup(selected.id)?.type === 'generate');
    $('#project-name').textContent = state.title;
    $('#demo-badge').hidden = !example;
    updateMode();
    renderGraph();
    renderDetails();
    if (restoreFit) fit();
    else { showView(); persist(); }
    window.setTimeout(() => { restoreFit = false; },250);
  }

  start().catch((error) => {
    $('#save-status').textContent='打开失败';
    report(error);
  });
})();
