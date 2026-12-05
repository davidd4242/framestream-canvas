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
    document:'M6 3h8l4 4v14H6V3zm8 0v5h4M9 12h6m-6 4h6',scan:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5M8 10h8m-8 4h8',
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
  const documentInput = $('#document-input');
  const referenceFileTypes = fileInput.accept;
  const zoomSlider = $('#zoom-slider');
  const nodeSelector = '.node[data-node]';

  const pins = [['琥珀','#e2b275'],['青玉','#72d2bf'],['雾蓝','#84b4e8'],['淡紫','#bfa1e8'],['珊瑚','#ea929b'],['苔绿','#a1be89']];
  const roleColors = {'角色参考':'#72d2bf','画风参考':'#bfa1e8','构图参考':'#e2b275','动作参考':'#84b4e8','生成结果':'#9aa8b8','图片转文字':'#d2a7e8','文档上下文':'#bfa1e8','识别参考图':'#84b4e8','识别文本':'#c7a5e8','Agent 参考图':'#84b4e8','Agent 上下文':'#a1be89','Agent 输出':'#a1be89','局部重绘':'#72d2bf'};
  const fields = [
    ['subject','主体与总览','主体','描述核心画面，可用 @ 引用已连接的参考图'],
    ['style','画风','画风','例如电影胶片质感、冷青与琥珀色、柔和边缘光'],
    ['expression','表情','表情','例如眉梢微挑、神情自信、直视镜头'],
    ['composition','构图','构图','例如低机位三分构图、浅景深背景虚化'],
    ['action','肢体动作','动作','例如单手插兜、侧身回眸、衣角微扬'],
  ];
  const ratioBoxes = {'1:1':[14,14],'16:9':[18,10],'9:16':[10,18],'4:3':[16,12],'3:4':[12,16],'21:9':[20,9],'custom':[14,14]};
  const resHints = {'1K':'1024px','2K':'1920px','4K':'3840px'};
  const formatTitles = {'png-transparent':'透明 PNG','png-opaque':'不透明 PNG','svg':'SVG'};
  const transparencyTitles = {native:'原生透明 PNG',matte:'本地去底 PNG'};
  const correctionFields = [['saturation','饱和度'],['brightness','明度'],['contrast','对比度']];
  const typeInfo = {reference:['参考图','image','ref'],generate:['生图','spark','gen'],result:['结果','output','output'],text:['文本','document','text'],vision:['图像识别','scan','vision'],agent:['Agent','network','agent']};
  const nodeMenuLabels = {reference:'图片节点 · 参考图',generate:'图片节点 · 生图',result:'图片节点 · 结果',text:'文字节点',vision:'图像识别节点',agent:'Agent 节点'};

  const jobsInFlight = new Map();
  const optimizingPrompts = new Set();
  const recognizingNodes = new Set();
  const visionRuns = new Map();
  const agentRuns = new Map();
  const repaintRuns = new Map();
  const renderedCards = new Map();
  const incidentEdges = new Map();
  const miniMarks = new Map();
  // K1: edits are saved after a short debounce (bounded by a maximum wait);
  // finished generation/repaint/import results are written immediately.
  const saveDebounceMs = 1500;
  const saveMaxWaitMs = 5000;
  // K8: graph snapshots for undo/redo (limit G.historyLimit).
  const history = G.createHistory();
  const userCancel = new Error('已取消');
  let dirtySince = 0;
  let state, storage, selected, fileTarget, documentTarget, drag, inspectorOpen, toastTimer, saveTimer, hoverRef, currentMenu, miniTransform;
  let spaceHeld = false;
  let panTool = false;
  let endpoint = '';
  let example = false;
  let restoreFit = true;
  let dragDepth = 0;
  let miniPointer = null;
  let dialogJob = null;
  let videoPreview = null;
  let repaintEditor = null;
  let lastPromptKey = 'subject';
  let allFieldsOpen = false;
  let agentCatalog, agentCatalogRequest, agentCatalogError;
  let saveRevision = 0;
  let savedRevision = 0;
  let writingRevision = 0;
  let pendingEdge, wireHover, pointerFrame, lastPointer;

  const lookup = (id) => state.nodes.find((node) => node.id === id);
  const localGenerationEndpoint = location.protocol === 'http:' && location.hostname === '127.0.0.1'
    ? new URL('/generate',location.origin).href : '';
  const generationTarget = () => endpoint || localGenerationEndpoint;
  const canSeeImage = (node) => Boolean(node?.dataUrl && /^data:image\/(?!svg)[\w.+-]+[;,]/i.test(node.dataUrl));
  const canRepaint = (node) => canSeeImage(node) && !node.svgSource && !hasVideo(node) && node.status==='ready' && node.width>0 && node.height>0;
  const hasVideo = (node) => node?.media?.kind === 'video' && node.media.blob instanceof Blob;
  const pin = (node) => /^#[\da-f]{6}$/i.test(node.pin) ? node.pin : '#e2b275';
  const narrow = () => matchMedia('(max-width: 720px)').matches;
  // U3: >=1100 fixed side panel, 721-1099 right drawer over the canvas, <=720 bottom sheet.
  const layoutMode = () => matchMedia('(min-width: 1100px)').matches ? 'side' : narrow() ? 'sheet' : 'drawer';
  const editableTypes = ['generate','text','vision','agent'];
  const localPoint = (x, y) => { const box = canvas.getBoundingClientRect(); return {x:x-box.left,y:y-box.top}; };
  const worldPoint = ({x,y}) => ({x:(x-state.view.x)/state.view.scale,y:(y-state.view.y)/state.view.scale});
  // F10: the bottom sheet covers the lower part of the canvas on phones. In side mode the
  // canvas element itself is narrower than the window, so its client size is already the visible area.
  const sheetInset = () => layoutMode()==='sheet' && !inspector.hidden ? inspector.offsetHeight + 50 : 0;
  const visibleHeight = () => Math.max(120,canvas.clientHeight - sheetInset());
  const center = () => worldPoint({x:canvas.clientWidth/2,y:visibleHeight()/2});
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

  // A toast with buttons stays until a choice is made (or the delay runs out).
  function actionToast(message,choices,delay=15000) {
    const item = $('#toast');
    clearTimeout(toastTimer);
    item.replaceChildren(message + ' ');
    for (const [label,run] of choices) {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'toast-action';
      choice.textContent = label;
      choice.addEventListener('click',() => { item.hidden = true; run(); });
      item.append(choice);
    }
    item.hidden = false;
    toastTimer = setTimeout(() => { item.hidden = true; },delay);
  }

  function report(error) { toast(error?.message || '操作失败，请重试'); }
  // F1: besides the pixel offset, remember the viewport size and its centre in world coordinates.
  function viewportInfo() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!state || !w || !h) return undefined;
    const middle = worldPoint({x:w/2,y:h/2});
    return {w,h,cx:middle.x,cy:middle.y};
  }
  function snapshot() { return {state, selected, endpoint, example, viewport:viewportInfo()}; }

  // U4: saved (green) / saving or pending (grey) / failed (red, click to retry).
  const saveButton = $('#save-button');
  function setSaveState(kind,text) {
    const label = $('#save-status');
    if (label.textContent!==text) label.textContent = text;
    if (saveButton.dataset.state!==kind) saveButton.dataset.state = kind;
    saveButton.title = kind==='failed' ? '点击立即重试保存' : '';
  }

  function queueAutosave() {
    const now = Date.now();
    if (!dirtySince) dirtySince = now;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft,Math.max(0,Math.min(saveDebounceMs,dirtySince+saveMaxWaitMs-now)));
  }

  function markUnsaved() {
    if (!storage || !state) return false;
    saveRevision++;
    setSaveState('pending','待自动保存');
    return true;
  }

  function persist() {
    if (markUnsaved()) queueAutosave();
  }

  // Results that cost a model call (generation, repaint, imports) are written right away.
  function persistNow() {
    if (markUnsaved()) saveDraft();
  }

  function saveDraft(leaving=false) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    dirtySince = 0;
    if (!storage || !state || saveRevision<=Math.max(savedRevision,writingRevision)) return;
    const revision = saveRevision;
    writingRevision = revision;
    setSaveState('pending','正在保存');
    storage.save(snapshot(),{leaving}).then(() => {
      savedRevision = Math.max(savedRevision,revision);
      if (revision===saveRevision) setSaveState('saved','已保存到本机');
      else if (!leaving) queueAutosave();
    }).catch(() => {
      // A failed write is retried on the next edit, when the page becomes visible again, or by clicking the status.
      if (revision===saveRevision) setSaveState('failed','保存失败，点击重试');
    }).finally(() => {
      if (writingRevision===revision) writingRevision = 0;
    });
  }

  // ---- K8 undo / redo ----
  function checkpoint(key=null) {
    if (state) history.record(state,key);
  }

  function step(mutate) {
    const before = G.snapshotGraph(state);
    const result = mutate();
    history.push(before);
    persist();
    return result;
  }

  function runIsActive(id) {
    if (repaintRuns.has(id) || visionRuns.has(id) || agentRuns.has(id)) return true;
    for (const job of jobsInFlight.values()) if (job.resultId===id && !job.offline) return true;
    return false;
  }

  // Background work whose node disappeared is stopped; nodes that say "running"
  // without any request behind them are marked interrupted.
  function settleRuns() {
    for (const [source,job] of jobsInFlight) {
      if (lookup(job.resultId)) continue;
      job.controller.abort();
      jobsInFlight.delete(source);
    }
    for (const runs of [repaintRuns,visionRuns,agentRuns]) {
      for (const [id,controller] of runs) if (!lookup(id)) { controller.abort(); runs.delete(id); }
    }
    for (const node of state.nodes) {
      if (node.status==='running' && !runIsActive(node.id)) {
        node.status = 'error';
        node.error = '上次请求中断，可以重试。';
      }
    }
  }

  function applyHistory(direction) {
    if (!state || drag) return;
    const changed = direction<0 ? history.undo(state) : history.redo(state);
    if (!changed) return toast(direction<0 ? '没有可撤销的操作' : '没有可重做的操作');
    closePopover();
    settleRuns();
    if (selected && !(selected.kind==='node' ? lookup(selected.id) : state.edges.some((edge) => edge.id===selected.id))) {
      selected = null;
      inspectorOpen = false;
    }
    renderGraph();
    renderDetails();
    persist();
  }

  function dimensionsOf(node) {
    const element = renderedCards.get(node.id)?.element;
    if (element) return {w:element.offsetWidth,h:element.offsetHeight};
    const {width,height} = G.mediaCardSize(node);
    return {w:width,h:height};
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

  function fit(save=true) {
    const bounds = graphBounds();
    const w = canvas.clientWidth;
    const h = visibleHeight();
    if (!bounds) {
      state.view = {x:w/2,y:h/2,scale:1};
    } else {
      const padLeft = w < 720 ? 58 : 88;
      const padRight = w < 720 ? 22 : 48;
      const padTop = h < 600 ? 64 : 92;
      const padBottom = h < 600 ? 74 : 112;
      const scale = Math.min(1.08, Math.max(0.08, Math.min((w - padLeft - padRight) / bounds.w, (h - padTop - padBottom) / bounds.h)));
      state.view = {
        scale,
        x: padLeft + (w - padLeft - padRight - bounds.w * scale) / 2 - bounds.x * scale,
        y: padTop + (h - padTop - padBottom - bounds.h * scale) / 2 - bounds.y * scale,
      };
    }
    closePopover();
    showView();
    if (save) persist();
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

  function outputFormatPill(node) {
    const label = formatTitles[node.outputFormat];
    return '<button type="button" class="pill" data-action="option" data-key="outputFormat" data-id="' + esc(node.id) +
      '" aria-label="输出格式' + (label?'：' + esc(label):'') + '">' + icon('output') + esc(label || '格式') + icon('chevron') + '</button>';
  }

  function processingPill(node) {
    return '<button type="button" class="pill" data-action="processing" data-id="' + esc(node.id) +
      '" aria-label="色彩校正与降噪">' + icon('sliders') + '处理' + icon('chevron') + '</button>';
  }

  function showView(panning=false) {
    const {x,y,scale} = state.view;
    stage.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
    const pct = Math.round(scale * 100);
    $('#zoom-value').textContent = pct + '%';
    if (zoomSlider) zoomSlider.value = String(Math.max(15, Math.min(250, pct)));
    const spacing = (scale < .25 ? 80 : scale < .5 ? 48 : 24) * scale;
    $('#grid').style.backgroundSize = spacing + 'px ' + spacing + 'px';
    $('#grid').style.backgroundPosition = (x % spacing) + 'px ' + (y % spacing) + 'px';
    if (panning) updateMiniViewport();
    else drawMini();
  }

  function centerAt(point) {
    state.view.x = canvas.clientWidth/2 - point.x*state.view.scale;
    state.view.y = visibleHeight()/2 - point.y*state.view.scale;
    showView();
  }

  function zoomAt(value, point = {x:canvas.clientWidth/2,y:visibleHeight()/2}) {
    closePopover();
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
    miniMarks.clear();
    if ($('#mini').hidden || !state.nodes.length) { mini.replaceChildren(); return; }
    const bounds = graphBounds();
    const vw = canvas.clientWidth/state.view.scale;
    const vh = visibleHeight()/state.view.scale;
    const w = Math.max(bounds.w + 140, vw * .72);
    const h = Math.max(bounds.h + 140, vh * .72);
    const s = Math.min(152/w,80/h);
    const x = 83-(bounds.x+bounds.w/2)*s;
    const y = 47-(bounds.y+bounds.h/2)*s;
    miniTransform = {x,y,s};
    const visible = svg('rect',{'data-mini-view':'',width:vw*s,height:vh*s,rx:3,fill:'rgba(255,255,255,0.06)',stroke:'rgba(226,178,117,0.45)','stroke-width':0.9});
    const items = state.nodes.map((node) => {
      const size = dimensionsOf(node);
      const mark = svg('rect',{x:x+node.x*s,y:y+node.y*s,width:size.w*s,height:size.h*s,rx:2,fill:pin(node),opacity:node.id===selected?.id ? 1 : .52});
      miniMarks.set(node.id,mark);
      return mark;
    });
    mini.replaceChildren(visible,...items);
    updateMiniViewport();
  }

  function moveMiniMark(node) {
    const mark = miniMarks.get(node.id);
    if (!mark) return;
    const {x,y,s} = miniTransform;
    mark.setAttribute('x',x+node.x*s);
    mark.setAttribute('y',y+node.y*s);
  }

  function updateMiniViewport() {
    const rect = $('[data-mini-view]');
    if (!rect || !miniTransform) return;
    const point = worldPoint({x:0,y:0});
    const {x,y,s} = miniTransform;
    rect.setAttribute('x',x+point.x*s);
    rect.setAttribute('y',y+point.y*s);
  }

  function portPoint(node, direction) {
    const {w,h} = dimensionsOf(node);
    return {x:node.x+(direction==='out' ? w : 0),y:node.y+h/2};
  }

  function bezier(a,b) {
    const c = Math.max(46,Math.min(260,Math.abs(b.x-a.x)*.52 + Math.abs(b.y-a.y)*.04));
    return 'M ' + a.x + ' ' + a.y + ' C ' + (a.x+c) + ' ' + a.y + ', ' + (b.x-c) + ' ' + b.y + ', ' + b.x + ' ' + b.y;
  }

  function positionEdge({source,target,sourceSize,targetSize,hit,line,label}) {
    const a = {x:source.x+sourceSize.w,y:source.y+sourceSize.h/2};
    const b = {x:target.x,y:target.y+targetSize.h/2};
    const path = bezier(a,b);
    hit.setAttribute('d',path);
    line.setAttribute('d',path);
    label.style.left = ((a.x+b.x)/2) + 'px';
    label.style.top = ((a.y+b.y)/2) + 'px';
  }

  function drawEdges() {
    const lines = document.createDocumentFragment();
    const labels = document.createDocumentFragment();
    incidentEdges.clear();
    const nodes = new Map(state.nodes.map((node) => [node.id,node]));
    const geometry = new Map();
    const sizeOf = (node) => {
      if (!geometry.has(node.id)) geometry.set(node.id,dimensionsOf(node));
      return geometry.get(node.id);
    };
    for (const edge of state.edges) {
      const source = nodes.get(edge.source), target = nodes.get(edge.target);
      if (!source || !target) continue;
      const color = roleColors[edge.role] || '#9aa8b8';
      const active = hoverRef === source.id || currentMenu?.id === edge.id || selected?.id === target.id || selected?.id === source.id || selected?.id === edge.id;
      const hit = svg('path',{class:'edge-hit','data-action':'edge','data-id':edge.id});
      const line = svg('path',{class:'edge-line' + (active?' emphasized':'')});
      line.style.setProperty('--edge-color',color);
      lines.append(hit,line);
      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'edge-label' + (active?' is-active':'');
      label.style.setProperty('--edge-color',color);
      label.dataset.action = 'edge';
      label.dataset.id = edge.id;
      label.textContent = edge.role;
      label.title = '点击编辑连线用途或断开';
      const view = {source,target,sourceSize:sizeOf(source),targetSize:sizeOf(target),hit,line,label};
      positionEdge(view);
      for (const id of [source.id,target.id]) {
        if (!incidentEdges.has(id)) incidentEdges.set(id,[]);
        incidentEdges.get(id).push(view);
      }
      labels.append(label);
    }
    edgesLayer.replaceChildren(lines);
    labelsLayer.replaceChildren(labels);
    drawPendingEdge();
  }

  function drawPendingEdge() {
    if (drag?.kind!=='wire') { pendingEdge?.remove(); return; }
    if (!pendingEdge) {
      pendingEdge = svg('path',{class:'edge-line pending emphasized'});
      pendingEdge.style.setProperty('--edge-color','#e2b275');
    }
    const {fixed,point,direction} = drag;
    pendingEdge.setAttribute('d',direction==='out' ? bezier(fixed,point) : bezier(point,fixed));
    if (!pendingEdge.isConnected) edgesLayer.append(pendingEdge);
  }

  function toolbar(node) {
    const id = esc(node.id);
    const promptActions = {
      generate:['spark','optimize-prompt','优化提示词'],
      text:['edit','edit-note','编辑文本'],
      vision:['scan','describe-image','识别图像'],
      agent:['edit','edit-agent','编辑 Agent 指令'],
    };
    const promptAction = iconButton(...(promptActions[node.type] || ['preview','preview','预览图片']),id);
    return '<div class="toolbar glass" aria-label="节点快捷工具">' +
      '<button type="button" class="icon-button pin-toggle" data-action="pin" data-id="' + id + '" aria-label="更换 Pin 颜色" title="更换 Pin 颜色"><span class="pin-dot"></span></button><i></i>' +
      iconButton('sliders','inspector','展开/收起节点参数',id) +
      iconButton('copy','duplicate','复制节点',id) +
      iconButton('plus','derive','派生下游节点',id) +
      promptAction +
      iconButton('edit','rename','重命名节点',id) + '<i></i>' +
      iconButton('trash','delete','删除节点',id,'danger') + '</div>';
  }

  function optimizeButton(node) {
    const busy = optimizingPrompts.has(node.id);
    const label = '优化提示词';
    return '<button type="button" class="button subtle optimize-button" data-action="optimize-prompt" data-id="' + esc(node.id) +
      '" aria-label="优化提示词" title="优化提示词"' + (busy ? ' disabled' : '') + '>' + icon('spark') +
      '<span class="optimize-label" data-idle-label="' + label + '">' + (busy ? '优化中…' : label) + '</span></button>';
  }

  function bindingChip(binding,generatorId,insert=false) {
    const label = '@' + binding.name;
    return '<button type="button" class="ref-chip" data-action="' + (insert?'mention':'focus-ref') + '" data-id="' + esc(binding.id) + '" data-gen="' + esc(generatorId) + '" title="' + esc((insert?'插入 ':'定位 ') + label + ' · ' + binding.role) + '">' +
      (canSeeImage(binding)?'<img alt="" data-image-node="' + esc(binding.id) + '">':icon(binding.role==='文档上下文'?'document':'link')) +
      '<span class="ref-label">' + esc(label) + '</span></button>';
  }

  function promptBindings(node) {
    return [...G.refBindings(state,node.id), ...G.textBindings(state,node.id).map((ref) => ({...ref,role:'文档上下文'}))];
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
      return '<div class="node-media has-image" title="' + (hasVideo(node)?'双击预览视频':'双击查看大图') +
        '" data-preview="true" data-id="' + esc(node.id) + '"><img data-image-node="' + esc(node.id) + '" alt="' + esc(node.name) + '" draggable="false"></div>';
    }
    const status = node.type === 'reference' ? '导入参考素材' : ({running:'正在生成…',waiting:'等待载入结果图',error:'生成失败'})[node.status] || '载入结果图';
    return '<button type="button" class="node-media is-empty" data-action="' + (node.status === 'running'?'ignore':'fill') + '" data-id="' + esc(node.id) + '">' + icon(node.status==='running'?'clock':'image') + esc(status) + '</button>';
  }

  function port(node,direction) {
    const inputs = {generate:'参考输入端口',result:'生成结果输入端口',text:'文本输入端口',vision:'图像识别输入端口',agent:'Agent 输入端口'};
    const outputs = {vision:'识别文本输出端口',agent:'Agent 文本输出端口'};
    const label = direction === 'in' ? inputs[node.type] : outputs[node.type] || '输出端口';
    return '<button type="button" class="port ' + direction + '" data-port="' + direction + '" aria-label="' + esc(node.name + ' ' + label) + '" aria-haspopup="menu" title="' + label + '（拖到空白处新建节点；聚焦后按 Enter 新建并连接）"></button>';
  }

  function recognizeButton(node) {
    const busy = recognizingNodes.has(node.id);
    return '<button type="button" class="button subtle" data-action="ocr" data-id="' + esc(node.id) + '"' + (busy?' disabled':'') + '>' +
      icon('scan') + (busy?'正在识别…':'识别图片文字') + '</button>';
  }

  function describeButton(node) {
    const busy = visionRuns.has(node.id);
    const label = busy ? '正在识别…' : node.text ? '重新识别' : '识别图像';
    return '<button type="button" class="button generate-button" data-action="describe-image" data-id="' + esc(node.id) +
      '"' + (busy?' disabled':'') + '>' + icon('scan') + label + '</button>';
  }

  function agentButton(node) {
    const busy = agentRuns.has(node.id);
    return '<button type="button" class="button generate-button" data-action="run-agent" data-id="' + esc(node.id) +
      '"' + (busy?' disabled':'') + '>' + icon('spark') + (busy?'运行中…':'运行 Agent') + '</button>';
  }

  function agentInstruction(node) {
    return node.instruction ? esc(node.instruction.slice(0,500)) : '<span class="placeholder">点击输入 Agent 指令</span>';
  }

  function effectiveAgentModel(node) {
    return agentCatalog?.models.find(({id}) => id===(node.agentModel || agentCatalog.defaultModel));
  }

  const agentEffortTitles = {minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'最大',ultra:'Ultra'};

  function agentPicker(node) {
    const model = effectiveAgentModel(node);
    const catalog = agentCatalog?.models || [];
    const availableModel = catalog.some(({id}) => id===node.agentModel);
    const automaticModel = agentCatalog?.defaultModel;
    const automaticEffort = model?.defaultEffort;
    const option = (value,label,selectedValue) => '<option value="' + esc(value) + '"' +
      (value===selectedValue?' selected':'') + '>' + esc(label) + '</option>';
    return '<label class="field"><span>Codex 模型</span><select aria-label="Codex 模型" class="form-input" data-agent-setting="agentModel">' +
      option('',automaticModel?'自动 · ' + automaticModel:'自动',node.agentModel) +
      (node.agentModel && !availableModel ? option(node.agentModel,node.agentModel,node.agentModel) : '') +
      catalog.map(({id,label}) => option(id,label || id,node.agentModel)).join('') + '</select></label>' +
      '<label class="field"><span>推理强度</span><select aria-label="推理强度" class="form-input" data-agent-setting="agentEffort">' +
      option('',automaticEffort?'自动 · ' + (agentEffortTitles[automaticEffort] || automaticEffort):'自动',node.agentEffort) +
      (node.agentEffort && !model?.efforts.includes(node.agentEffort) ? option(node.agentEffort,node.agentEffort,node.agentEffort) : '') +
      (model?.efforts || []).map((effort) => option(effort,agentEffortTitles[effort] || effort,node.agentEffort)).join('') + '</select></label>' +
      (agentCatalogError ? '<p class="item-note">' + esc(agentCatalogError) + '</p>' + button(null,'reload-agent-models','重试加载') : '');
  }

  function refreshAgentPicker() {
    const node = lookup(selected?.id);
    const picker = $('#agent-picker',details);
    if (!inspector.hidden && node?.type==='agent' && picker) picker.innerHTML = agentPicker(node);
  }

  function loadAgentCatalog(retry=false) {
    if (agentCatalogRequest || (!retry && (agentCatalog || agentCatalogError))) return;
    if (!localGenerationEndpoint) {
      agentCatalogError = '请在本机预览中使用 Agent。';
      refreshAgentPicker();
      return;
    }
    agentCatalogError = '';
    agentCatalogRequest = R.agentModels().then((catalog) => { agentCatalog = catalog; }).catch((error) => {
      agentCatalogError = error.message || '无法读取 Codex 模型列表。';
    }).finally(() => {
      agentCatalogRequest = null;
      refreshAgentPicker();
    });
  }

  function visionStatus(node) {
    if (node.status==='error') return node.error;
    const sources = G.visionSources(state,node.id);
    return sources.length ? sources.map((source) => '@' + source.name).join('、') : '连接参考图或结果图';
  }

  function notePreview(node) {
    const text = G.textContent(state,node.id);
    return text ? esc(text.slice(0,700)) : '<span class="placeholder">输入文字、锚定文档或连接识别结果</span>';
  }

  function loadCardImages(element, original=false) {
    for (const image of element.querySelectorAll('img[data-image-node]:not([src]):not([data-loading])')) {
      const node = lookup(image.dataset.imageNode);
      if (!canSeeImage(node)) continue;
      const {dataUrl,width,height,id} = node;
      if (original) {
        image.src = dataUrl;
        continue;
      }
      image.dataset.loading = '';
      const load = (source) => {
        delete image.dataset.loading;
        if (image.isConnected && lookup(id)?.dataUrl===dataUrl) image.src = source;
      };
      R.previewImage(dataUrl,width,height).then(load,() => load(dataUrl));
    }
  }

  function promptPreview(node, bindings) {
    return node.fields.subject ? formatMentions(node.fields.subject.slice(0,700),bindings) :
      '<span class="placeholder">点击描述画面，可用 @ 引用已连线参考图…</span>';
  }

  function dimensionBadges(node) {
    return fields.slice(1).filter(([key]) => node.fields[key]?.trim()).map(([, , short]) =>
      '<span class="dim-badge">' + short + '</span>').join('');
  }

  const formatShort = {'png-transparent':'透明 PNG','png-opaque':'PNG','svg':'SVG'};

  // U1: the card only shows a read-only summary of the output settings.
  function paramSummary(node) {
    return [shownRatio(node.ratio),node.resolution,formatShort[node.outputFormat]].filter(Boolean).join(' · ');
  }

  function nodeVisualKey(node) {
    const common = [node.name,node.type,node.pin];
    if (node.type==='generate') {
      return common.concat(Object.values(node.fields),node.ratio,node.resolution,node.outputFormat,jobsInFlight.has(node.id),optimizingPrompts.has(node.id),
        promptBindings(node).flatMap(({id,name,role,dataUrl}) => [id,name,role,dataUrl]));
    }
    if (node.type==='text') return common.concat(G.textContent(state,node.id),node.document?.name,Boolean(node.document),recognizingNodes.has(node.id));
    if (node.type==='vision') return common.concat(visionStatus(node),node.text,visionRuns.has(node.id));
    if (node.type==='agent') return common.concat(node.instruction,node.agentModel,node.agentEffort,node.text,node.error,agentRuns.has(node.id));
    return common.concat(node.dataUrl,node.width,node.height,node.status,node.error,Boolean(node.job),node.example,Boolean(node.svgSource),Boolean(node.repaint),
      node.media?.kind,node.media?.format,hasVideo(node),resultRunLabel(node),runIsActive(node.id));
  }

  function visionAnchors(node) {
    const sources = [
      ...G.visionTextBindings(state,node.id).map((source) => ({...source,label:'识别文本'})),
      ...G.agentTextBindings(state,node.id).map((source) => ({...source,label:'Agent 输出'})),
    ];
    return sources.map(({name,text,label}) =>
      '<details class="vision-anchor"><summary>' + icon('link') + '<span>' + label + ' · ' + esc(name) + '</span>' +
        icon('chevron') + '</summary><div>' + esc(text) + '</div></details>'
    ).join('');
  }

  function resultSource(node) {
    const link = state.edges.find((edge) => edge.target===node.id && edge.role==='生成结果');
    return link && lookup(link.source);
  }

  function resultRunLabel(node) {
    if (node.type!=='result') return '';
    if (node.repaint && node.status==='error' && localGenerationEndpoint) return '重试重绘';
    if (!generationTarget() || !resultSource(node)) return '';
    if (node.status==='error') return '重试生成';
    return node.status==='waiting' && node.job ? '生成' : '';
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
    const status = node.svgSource ? 'SVG' : node.media?.kind === 'video' ? '视频帧' :
      (node.media?.format ?? (node.example && node.type==='result' ? '示例' : label));
    if (node.type === 'reference' || node.type === 'result') {
      const size = G.mediaCardSize(node);
      nodeElement.style.setProperty('--media-card-width',size.width + 'px');
      nodeElement.style.setProperty('--media-card-height',size.imageHeight + 'px');
    }

    let content;
    if (node.type === 'generate') {
      const binds = promptBindings(node);
      const busy = jobsInFlight.has(node.id);
      const filledDims = dimensionBadges(node);
      content = '<div class="gen-body">' +
        '<div class="node-refs">' + (binds.length ? binds.map((ref) => bindingChip(ref,node.id)).join('') : '<span class="placeholder">将参考图连线至左侧端口</span>') + '</div>' +
        '<div class="gen-brief" data-action="edit-prompt" data-id="' + id + '" title="点击在参数面板编辑提示词">' + promptPreview(node,binds) + '</div>' +
        '<div class="gen-dims"' + (filledDims?'':' hidden') + '>' + filledDims + '</div>' +
        '<div class="gen-options">' +
          '<button type="button" class="gen-summary" data-action="open-params" data-id="' + id + '" title="打开节点参数" aria-label="输出参数：' + esc(paramSummary(node)) + '，点击打开节点参数">' + esc(paramSummary(node)) + '</button>' +
          '<button type="button" class="button generate-button" data-action="generate" data-id="' + id + '"' + (busy?' disabled':'') + '>' + icon('spark') + (busy?'生成中…':'生成') + '</button>' +
        '</div></div>';
    } else if (node.type === 'vision') {
      content = '<div class="note-body"><p class="item-note vision-status">' + esc(visionStatus(node)) + '</p>' +
        '<div class="gen-brief note-preview">' + (node.text ? esc(node.text.slice(0,700)) :
          '<span class="placeholder">识别画面内容，自动连出文本节点</span>') + '</div>' +
        '<div class="note-actions">' + describeButton(node) + '</div></div>';
    } else if (node.type === 'text') {
      content = '<div class="note-body">' +
        '<button type="button" class="gen-brief note-preview" data-action="edit-note" data-id="' + id + '" aria-label="编辑文本">' +
        notePreview(node) + '</button>' +
        (node.document ? '<div class="note-attachment" title="' + esc(node.document.name) + '">' + icon('document') + '<span>' + esc(node.document.name) + '</span></div>' : '') +
        '<div class="note-actions">' + recognizeButton(node) + button('link','anchor-document',node.document?'更换文档':'锚定文档',node.id,'subtle') + '</div></div>';
    } else if (node.type==='agent') {
      const setting = [node.agentModel || '自动模型',node.agentEffort && (agentEffortTitles[node.agentEffort] || node.agentEffort)].filter(Boolean).join(' · ');
      content = '<div class="note-body"><p class="item-note vision-status">' + esc(setting) + '</p>' +
        '<button type="button" class="gen-brief note-preview agent-instruction" data-action="edit-agent" data-id="' + id + '" aria-label="编辑 Agent 指令">' + agentInstruction(node) + '</button>' +
        (node.error || node.text ? '<p class="item-note agent-result-preview">' + esc((node.error || node.text).slice(0,140)) + '</p>' : '') +
        '<div class="note-actions">' + agentButton(node) + '</div></div>';
    } else {
      const failure = node.status==='error' ? (node.error || '生成失败').split('\n')[0] : '';
      const meta = failure ? '失败：' + failure : node.status === 'running' ? '生成中' : shownSize(node.width,node.height);
      const runLabel = resultRunLabel(node);
      let footBtn = '';
      if (runLabel) {
        footBtn = '<button type="button" data-action="retry" data-id="' + id + '">' + icon('spark') + runLabel + '</button>';
      } else if (node.status==='running' && runIsActive(node.id)) {
        footBtn = '<button type="button" data-action="cancel-run" data-id="' + id + '">' + icon('close') + '取消</button>';
      } else if (node.status!=='running') {
        const handoff = node.type==='result' && node.job && !canSeeImage(node);
        const action = handoff ? 'handoff' : canSeeImage(node) ? 'preview' : 'fill';
        const label = handoff ? '交接指令' : hasVideo(node) ? '选帧' : canSeeImage(node) ? '预览' : '载入';
        footBtn = '<button type="button" data-action="' + action + '" data-id="' + id + '">' +
          icon(handoff ? 'copy' : canSeeImage(node) ? 'preview' : 'upload') + label + '</button>';
      }
      content = '<div class="node-frame">' + media(node) + '<footer class="node-foot' + (failure?' has-error':'') + '"><span' + (failure ? ' class="node-error" title="' + esc(node.error) + '"' : '') + '>' + esc(meta) + '</span>' + footBtn + '</footer></div>';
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
    loadCardImages(nodeElement);
    return nodeElement;
  }

  function renderGraph() {
    if (!state) return;
    const live = new Set();
    for (const node of state.nodes) {
      live.add(node.id);
      const view = renderedCards.get(node.id);
      const key = nodeVisualKey(node);
      const active = selected?.kind==='node' && selected.id===node.id;
      if (!view || view.key.length!==key.length || key.some((value,index) => value!==view.key[index])) {
        const element = renderNode(node);
        if (view) view.element.replaceWith(element);
        else nodesLayer.append(element);
        renderedCards.set(node.id,{element,key,active});
      } else {
        const {element} = view;
        if (view.active!==active) {
          element.classList.toggle('selected',active);
          if (active) element.insertAdjacentHTML('beforeend',toolbar(node));
          else $('.toolbar',element)?.remove();
          view.active = active;
        }
        element.classList.toggle('mentioned',hoverRef===node.id);
        if (element.style.left!==node.x+'px') element.style.left = node.x+'px';
        if (element.style.top!==node.y+'px') element.style.top = node.y+'px';
      }
    }
    for (const [id,view] of renderedCards) if (!live.has(id)) {
      view.element.remove();
      renderedCards.delete(id);
    }
    R.prunePreviewImages(state.nodes.map(({dataUrl}) => dataUrl));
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
    const bindings = promptBindings(node);
    const matches = new Set(fields.flatMap(([key]) => G.mentionRanges(node.fields[key],bindings).map((ref) => ref.id)));
    const shown = bindings.filter((ref) => matches.has(ref.id));
    const signature = JSON.stringify(shown.map(({id,name,role}) => [id,name,role]));
    shelf.hidden = !shown.length;
    if (shelf.dataset.bindings===signature) return;
    shelf.dataset.bindings = signature;
    shelf.innerHTML = '<span class="linked-label">已引用：</span>' + shown.map((ref) => bindingChip(ref,node.id)).join('');
    loadCardImages(shelf);
  }

  function promptEditor(node,[key,label,,hint],showLabel=false) {
    return '<label class="field ' + key + '">' + (showLabel ? '<span>' + esc(label) + '</span>' : '') +
      '<textarea aria-label="' + esc(label) + '" data-field="' + key + '" data-id="' + esc(node.id) + '" placeholder="' + esc(hint) +
      '" spellcheck="false">\n' + esc(node.fields[key]) + '</textarea></label>';
  }

  // F6: while a text field in the panel has focus, patch the panel in place instead of rebuilding it,
  // so IME composition, the caret and the field's own undo history survive background refreshes.
  function sameField(a,b) {
    return ['field','noteId','agentId','id','setting','processing','agentSetting'].every((key) => a.dataset[key]===b.dataset[key]);
  }

  function morph(from,to) {
    const active = document.activeElement;
    const target = [...to.childNodes];
    target.forEach((next,index) => {
      const current = from.childNodes[index];
      if (!current) return from.append(next);
      if (current.nodeType!==next.nodeType || current.nodeName!==next.nodeName ||
          (current.nodeType===1 && /^(?:TEXTAREA|INPUT|SELECT)$/.test(current.nodeName) && !sameField(current,next))) {
        return current.replaceWith(next);
      }
      if (current.nodeType===3) {
        if (current.data!==next.data) current.data = next.data;
        return;
      }
      if (current.nodeType!==1) return;
      for (const {name,value} of [...next.attributes]) if (current.getAttribute(name)!==value) current.setAttribute(name,value);
      for (const {name} of [...current.attributes]) if (!next.hasAttribute(name) && !(current.nodeName==='IMG' && name==='src')) current.removeAttribute(name);
      if (current===active && /^(?:TEXTAREA|INPUT)$/.test(current.nodeName)) return;
      if (current.nodeName==='TEXTAREA') { if (current.value!==next.value) current.value = next.value; return; }
      if (current.nodeName==='INPUT') {
        if (current.value!==next.value) current.value = next.value;
        if (current.checked!==next.checked) current.checked = next.checked;
        return;
      }
      if (current.nodeName==='SELECT') {
        morph(current,next);
        current.value = next.querySelector('option[selected]')?.value ?? current.value;
        return;
      }
      morph(current,next);
    });
    while (from.childNodes.length>target.length) from.lastChild.remove();
  }

  function setDetails(html) {
    const active = document.activeElement;
    if (!(active instanceof Element) || !details.contains(active) || !active.matches('textarea,input')) {
      details.innerHTML = html;
      return;
    }
    const next = document.createElement('div');
    next.innerHTML = html;
    morph(details,next);
  }

  function renderDetails() {
    if (!state) return;
    const node = selected?.kind === 'node' ? lookup(selected.id) : null;
    const edge = selected?.kind === 'edge' ? state.edges.find((item) => item.id === selected.id) : null;

    // U1/U3: the side panel is always present on wide screens (empty state when nothing editable is
    // selected); the drawer and the bottom sheet only exist while they are open.
    const mode = layoutMode();
    const editable = Boolean(node && editableTypes.includes(node.type));
    const shown = Boolean(node || edge) && (inspectorOpen || (mode==='side' && editable));
    $('.panels').setAttribute('aria-pressed',String(shown && mode!=='side'));
    inspector.classList.toggle('is-empty',!shown);
    if (!shown) {
      inspector.hidden = mode!=='side';
      details.innerHTML = mode==='side' ? '<div class="side-empty">' + icon('sliders') +
        '<p>选中生图、文本、识别或 Agent 节点后，在这里编辑参数。</p>' +
        '<button type="button" class="button generate-button" data-action="new">' + icon('plus') + '新建生图节点</button></div>' : '';
      return;
    }
    inspector.hidden = false;

    if (edge) {
      inspector.classList.add('is-compact-card');
      setDetails('<div class="dock-card">' +
        '<div class="dock-top"><strong>连线用途 · ' + esc(edge.role) + '</strong>' + iconButton('close','inspector','关闭参数面板') + '</div>' +
        '<p class="item-note">' + esc(lookup(edge.source)?.name) + ' → ' + esc(lookup(edge.target)?.name) + '</p>' +
        '<div class="inline-actions">' +
          (G.roles.includes(edge.role) ? button('sliders','edge','更改用途',edge.id) : '') +
          button('unlink','disconnect','断开连线',edge.id,'danger') +
        '</div></div>');
      return;
    }

    if (node.type === 'generate') {
      inspector.classList.remove('is-compact-card');
      const binds = promptBindings(node);
      const busy = jobsInFlight.has(node.id);
      const activeMeta = fields.find(([key]) => key === lastPromptKey) || fields[0];
      const tabsHtml = fields.map(([key, , short]) => {
        const hasVal = Boolean(node.fields[key].trim());
        const isCurrent = !allFieldsOpen && key === activeMeta[0];
        return '<button type="button" class="dim-tab' + (isCurrent?' active':'') + (hasVal?' has-value':'') + '" data-action="dim-tab" aria-pressed="' + String(isCurrent) + '" data-key="' + key + '" data-id="' + esc(node.id) + '">' + short + '</button>';
      }).join('');

      const inputsHtml = allFieldsOpen
        ? '<div class="fields-grid">' + fields.map((meta) => promptEditor(node,meta,true)).join('') + '</div>'
        : promptEditor(node,activeMeta);

      setDetails('<div class="dock-card">' +
        '<div class="dock-top">' +
          '<div class="dock-refs">' + (binds.length ? binds.map((ref) => bindingChip(ref,node.id,true)).join('') : '<span class="item-note">连接参考图或文本后可插入 @引用</span>') + '</div>' +
          iconButton('close','inspector','收起参数面板') +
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
          outputFormatPill(node) +
          processingPill(node) +
          '<output class="inspector-size">' + esc(sizeText(node)) + '</output>' +
          '<span class="dock-spacer"></span>' +
          optimizeButton(node) +
          '<button type="button" class="button generate-button" data-action="generate" data-id="' + esc(node.id) + '"' + (busy?' disabled':'') + '>' + icon('spark') + (busy?'生成中…':'生成') + '</button>' +
        '</div></div>');
      updateMentionShelf(node);
      loadCardImages(details);
      return;
    }

    inspector.classList.add('is-compact-card');
    if (node.type==='agent') {
      setDetails('<div class="dock-card"><div class="dock-top"><strong>' + esc(node.name) + '</strong>' +
        iconButton('close','inspector','收起 Agent 参数') + '</div>' +
        '<label class="field"><span>Agent 指令</span><textarea class="note-editor" data-agent-id="' + esc(node.id) +
        '" placeholder="输入要 Codex 处理的任务">\n' + esc(node.instruction) + '</textarea></label>' +
        '<div class="agent-picker" id="agent-picker">' + agentPicker(node) + '</div>' +
        (node.error ? '<p class="item-note">' + esc(node.error) + '</p>' : '') +
        (node.text ? '<label class="field"><span>Agent 输出</span><textarea aria-label="Agent 输出" class="note-editor" readonly>\n' + esc(node.text) + '</textarea></label>' : '') +
        '<div class="inline-actions">' + agentButton(node) + '</div></div>');
      loadAgentCatalog();
      return;
    }
    if (node.type === 'vision') {
      setDetails('<div class="dock-card"><div class="dock-top"><strong>' + esc(node.name) + '</strong>' +
        iconButton('close','inspector','收起图像识别') + '</div>' +
        '<p class="item-note">' + esc(visionStatus(node)) + '</p>' +
        (node.text ? '<div class="vision-description">' + esc(node.text) + '</div>' : '') +
        '<div class="inline-actions">' + describeButton(node) + '</div></div>');
      return;
    }
    if (node.type === 'text') {
      const id = esc(node.id);
      const doc = node.document;
      setDetails('<div class="dock-card">' +
        '<div class="dock-top"><strong>' + esc(node.name) + '</strong>' + iconButton('close','inspector','收起文本编辑器') + '</div>' +
        '<label class="field"><span>文本内容</span><textarea class="note-editor" data-note-id="' + id + '" placeholder="可编辑文字或整理识别结果">\n' + esc(node.text) + '</textarea></label>' +
        '<div id="vision-anchors">' + visionAnchors(node) + '</div>' +
        (doc ? '<div class="note-attachment" title="' + esc(doc.name) + '">' + icon('document') + '<span>' + esc(doc.name) + '</span>' +
          (doc.blob instanceof Blob ? iconButton('download','download-document','下载原文档',node.id) : '') +
          iconButton('unlink','detach-document','取消锚定文档',node.id) + '</div>' : '') +
        '<div class="inline-actions note-actions">' + recognizeButton(node) +
          button('link','anchor-document',doc?'更换文档':'锚定文档',node.id,'subtle') +
          (doc?.text && node.text !== doc.text ? button('plus','insert-document','插入正文',node.id,'subtle') : '') + '</div></div>');
      return;
    }
    const [label,mark] = typeInfo[node.type];
    const preview = canSeeImage(node) ? '<img class="inspector-image" alt="" data-image-node="' + esc(node.id) + '">' : '';
    const runLabel = resultRunLabel(node);
    const retry = runLabel ? button('spark','retry',runLabel,node.id) : '';
    const desc = node.status==='error' ? node.error : node.status==='running' ? '生成请求正在进行…' :
      node.status==='waiting' && node.type==='result' ? '结果就绪后可连到下游用作参考图。' : '';
    setDetails('<div class="dock-card">' +
      '<div class="detail-heading"><span class="detail-icon">' + icon(mark) + '</span><div><strong>' + esc(referenceName(node)) + '</strong><small>' + label + ' · ' + esc(shownSize(node.width,node.height)) + '</small></div>' +
        iconButton('edit','rename','重命名节点',node.id) + iconButton('close','inspector','关闭参数面板') + '</div>' +
      preview +
      (desc ? '<p class="item-note">' + esc(desc) + '</p>' : '') +
      '<div class="inline-actions">' +
        (node.status==='running' ? (runIsActive(node.id) ? button('close','cancel-run','取消生成',node.id) : '') :
          button('upload','fill',canSeeImage(node)?'更换图片':'载入图片',node.id)) +
        (canSeeImage(node) ? button('preview','preview','查看大图',node.id) : retry) +
        (canRepaint(node) ? button('edit','repaint-open','局部重绘',node.id,'subtle') : '') +
        (node.job ? button('copy','handoff','交接指令',node.id) : '') +
      '</div></div>');
    loadCardImages(details);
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
    } else if (kind === 'node' && layoutMode()==='side') {
      const target = lookup(id);
      if (editableTypes.includes(target?.type)) inspectorOpen = true;
      else if (changed) inspectorOpen = false;
    }
    closePopover();
    renderGraph();
    renderDetails();
  }

  function closePopover() {
    const previous = currentMenu;
    currentMenu = null;
    popover.hidden = true;
    if (previous?.kind === 'edge' && state) drawEdges();
  }

  // U5: Esc closes the menu and hands focus back to whatever opened it.
  function dismissMenu() {
    const anchor = currentMenu?.anchor;
    closePopover();
    if (anchor?.isConnected) anchor.focus({preventScroll:true});
    else if (!typing(document.activeElement)) canvas.focus({preventScroll:true});
  }

  function placeMenu(anchor, html, data) {
    currentMenu = {...data,anchor:data.anchor || (anchor instanceof Element ? anchor : null)};
    popover.innerHTML = html;
    popover.setAttribute('role',data.kind==='processing' ? 'dialog' : 'menu');
    popover.setAttribute('aria-label',data.kind==='processing' ? '图像处理' : '操作菜单');
    popover.hidden = false;
    const box = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
    const pivot = Math.max(8,Math.min(innerWidth - popover.offsetWidth - 8,box.left));
    let y = box.bottom + 6;
    if (y + popover.offsetHeight + 8 > innerHeight) y = box.top - popover.offsetHeight - 6;
    popover.style.left = pivot + 'px';
    popover.style.top = Math.max(8,y) + 'px';
    // The @-mention list belongs to the text field and must not take focus from it.
    if (data.kind!=='mention') popover.querySelector('[role="menuitem"],input:not(:disabled)')?.focus({preventScroll:true});
  }

  popover.addEventListener('keydown',(event) => {
    if (!currentMenu || currentMenu.kind==='mention') return;
    const onInput = event.target instanceof HTMLInputElement;
    const forward = event.key==='ArrowDown' || (!onInput && event.key==='ArrowRight') || (event.key==='Tab' && !event.shiftKey);
    const backward = event.key==='ArrowUp' || (!onInput && event.key==='ArrowLeft') || (event.key==='Tab' && event.shiftKey);
    const edge = !onInput && (event.key==='Home' || event.key==='End');
    if (!forward && !backward && !edge) return;
    if (onInput && event.key!=='Tab' && event.target.type==='range') return;
    const items = [...popover.querySelectorAll('[role="menuitem"],input:not(:disabled)')];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement);
    const next = edge ? (event.key==='Home' ? 0 : items.length-1) :
      forward ? (index+1)%items.length : (index<=0 ? items.length-1 : index-1);
    event.preventDefault();
    items[next].focus({preventScroll:true});
  });

  function menuItem(actionName,label,id='',value='',active=false,name='',extraClass='') {
    return '<button type="button" role="menuitem" class="menu-item ' + extraClass + (actionName==='disconnect'||actionName==='delete'?' danger':'') +
      '" data-action="' + actionName + '" data-id="' + esc(id) + '" data-value="' + esc(value) + '" aria-current="' + active + '">' +
      (name?icon(name):'') + esc(label) + '</button>';
  }

  function openNewMenu(anchor) {
    if (currentMenu?.kind==='new-node') return closePopover();
    const choices = [['new','生图','spark'],['new-vision','图像识别','scan'],['new-text','文本','document'],['new-agent','Agent 节点','network']];
    placeMenu(anchor,'<div class="menu-title">新增节点</div>' +
      choices.map(([actionName,label,mark]) => menuItem(actionName,label,'','',false,mark)).join(''),{kind:'new-node'});
  }

  function openWireMenu(wire,event,point) {
    const choices = G.wireChoices(state,wire.id,wire.direction);
    if (!choices.length) return;
    const menuPoint = {left:event.clientX,top:event.clientY,bottom:event.clientY};
    const items = choices.map((type) => menuItem('wire-create',nodeMenuLabels[type],'',type,false,typeInfo[type][1])).join('');
    const drop = {x:event.clientX,y:event.clientY,time:event.timeStamp};
    placeMenu(menuPoint,'<div class="menu-title">连接到新节点</div>' + items,{kind:'wire-new',wire,point,drop,anchor:event.anchor});
  }

  function openEdgeMenu(id,anchor) {
    const edge = state.edges.find((item) => item.id===id);
    if (!edge) return;
    const bounds = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
    const wasOpen = currentMenu?.kind==='edge' && currentMenu.id===id;
    setSelection('edge',id,{openInspector:false});
    if (wasOpen) return closePopover();
    const options = G.roles.includes(edge.role) ? '<div class="menu-title">参考用途</div>' +
      G.roles.map((role) => menuItem('set-role',role,id,role,role===edge.role)).join('') : '<div class="menu-title">' + esc(edge.role) + '</div>';
    placeMenu(bounds,options + '<div class="menu-sep"></div>' + menuItem('disconnect','断开连线',id,'',false,'unlink'),{kind:'edge',id});
    drawEdges();
  }

  function openOption(anchor,node,key) {
    if (currentMenu?.kind===key && currentMenu.id===node.id) return closePopover();
    if (key==='outputFormat') {
      const items = G.outputFormats.map((value) =>
        menuItem('set-output-format',formatTitles[value],node.id,value,node.outputFormat===value)).join('');
      placeMenu(anchor,'<div class="menu-title">输出格式</div>' + items,{kind:key,id:node.id});
      return;
    }
    if (key === 'ratio') {
      const items = G.ratios.map((value) => {
        const [bw,bh] = ratioBoxes[value] || [14,14];
        return '<button type="button" role="menuitem" class="menu-item ratio-item" data-action="set-ratio" data-id="' + esc(node.id) + '" data-value="' + esc(value) + '" aria-current="' + (value===node.ratio) + '">' +
          '<span class="ratio-box" style="width:' + bw + 'px;height:' + bh + 'px"></span><span>' + esc(shownRatio(value)) + '</span></button>';
      }).join('');
      placeMenu(anchor,'<div class="menu-title">画幅比例</div><div class="menu-grid">' + items + '</div>',{kind:key,id:node.id});
      return;
    }
    const items = G.resolutions.map((value) =>
      '<button type="button" role="menuitem" class="menu-item" data-action="set-resolution" data-id="' + esc(node.id) + '" data-value="' + esc(value) + '" aria-current="' + (value===node.resolution) + '">' +
        '<span>' + esc(value) + '</span><small>' + esc(resHints[value] || '') + '</small></button>'
    ).join('');
    placeMenu(anchor,'<div class="menu-title">输出解析度</div><div class="menu-seg">' + items + '</div>',{kind:key,id:node.id});
  }

  function correctionValue(value) { return value>0 ? '+' + value : String(value); }

  function openProcessing(anchor,node) {
    if (currentMenu?.kind==='processing' && currentMenu.id===node.id) return closePopover();
    const settings = node.processing;
    const input = (key,label) => '<label class="processing-toggle"><input type="checkbox" data-processing="' + key +
      '"' + (settings[key]?' checked':'') + '><span>' + label + '</span></label>';
    const sliders = correctionFields.map(([key,label]) => '<label class="processing-row"><span>' + label + '</span>' +
      '<input type="range" aria-label="' + label + '" min="-100" max="100" step="1" value="' + settings[key] +
      '" data-processing="' + key + '"' + (settings.colorCorrection?'':' disabled') + '><output data-correction-value="' +
      key + '">' + correctionValue(settings[key]) + '</output></label>').join('');
    placeMenu(anchor,'<div class="menu-title">图像处理</div><div class="processing-menu">' +
      input('colorCorrection','生成前提取色板并校正') + sliders + input('denoise','出图后自动降噪（位图）') + '</div>',
    {kind:'processing',id:node.id});
  }

  function openPins(anchor,node) {
    if (currentMenu?.kind==='pin' && currentMenu.id===node.id) return closePopover();
    const palette = pins.map(([name,color]) => '<button type="button" role="menuitem" class="swatch" style="--pin:' + color + '" data-action="set-pin" data-id="' +
      esc(node.id) + '" data-value="' + color + '" aria-label="' + name + ' Pin" aria-current="' + (pin(node)===color) + '"></button>').join('');
    placeMenu(anchor,'<div class="menu-title">Pin 颜色标记</div><div class="swatch-row">' + palette + '</div>',{kind:'pin',id:node.id});
  }

  function openNodeMenu(node,point) {
    const id = node.id;
    const primaryActions = {
      generate:['optimize-prompt','优化提示词','spark'],
      text:['edit-note','编辑文本','edit'],
      vision:['describe-image','识别图像','scan'],
      agent:['edit-agent','编辑 Agent 指令','edit'],
    };
    const [actionName,label,mark] = primaryActions[node.type] || ['preview','查看大图','preview'];
    const html = '<div class="menu-title">' + esc(referenceName(node)) + '</div>' +
      menuItem('inspector','展开/收起参数',id,'',false,'sliders') +
      menuItem(actionName,label,id,'',false,mark) +
      (canRepaint(node) ? menuItem('repaint-open','局部重绘',id,'',false,'edit') : '') +
      (canSeeImage(node) ? menuItem('new-vision-from','连接图像识别',id,'',false,'scan') : '') +
      menuItem('derive','派生下游节点',id,'',false,'plus') +
      menuItem('duplicate','复制节点',id,'',false,'copy') +
      menuItem('rename','重命名',id,'',false,'edit') +
      '<div class="menu-sep"></div>' +
      menuItem('delete','删除节点',id,'',false,'trash');
    placeMenu({left:point.x,top:point.y,bottom:point.y},html,{kind:'node-menu',id});
  }

  function showDialog(title,content,kind='') {
    closePopover();
    closeVideoPreview();
    repaintEditor = null;
    dialog.className = kind;
    $('#dialog-content').innerHTML = '<header class="dialog-head"><strong>' + esc(title) + '</strong>' +
      iconButton('close','close-dialog','关闭') + '</header><div class="dialog-body">' + content + '</div>';
    if (!dialog.open) dialog.showModal();
  }

  function openSettings() {
    const defaultMode = localGenerationEndpoint ? '留空时通过本机 Magpie 调用 Codex 的生图模型，结果会直接显示在画布上。' :
      '留空时可导出生成指令并载入结果图。在本机预览中打开画布即可使用 Codex 生图。';
    showDialog('生成方式','<p>' + defaultMode + '</p>' +
      '<form id="endpoint-form" class="field"><span>自定义生图端点 URL（可选）</span><input type="url" id="endpoint" class="form-input" placeholder="http://127.0.0.1:8180/generate" value="' +
      esc(endpoint) + '"><button class="button generate-button" type="submit">保存设置</button></form>' +
      '<p>端点接受 JSON POST，返回图片、imageDataUrl 或 imageUrl。跨域端点需允许当前预览来源。</p>');
  }

  function openHelp() {
    showDialog('操作说明','<ul class="help-list"><li>中键拖动或按住空格拖动平移画布；滚轮、左下角滑块与小地图均可缩放导航。</li>' +
      '<li>可拖入或上传图片、PSD 和视频，也可用 Ctrl / Cmd + V 粘贴素材。点视频节点的「选帧」可更换生图参考帧。</li>' +
      '<li>双击参考图或生成结果可查看大图。参数面板的格式菜单可选透明 PNG、不透明 PNG 或 SVG。</li>' +
      '<li>参数面板的「处理」可调生成前的色彩校正和出图后的降噪。双击位图打开预览后可进入「局部重绘」。</li>' +
      '<li>从端口拖到兼容卡片即可连线，拖到空白处可选择新建什么节点。按住 Alt / Option 从图片输出端拖到空白处，可直接建文本节点。</li>' +
      '<li>在新增节点菜单选「图像识别」，连入图片后识别画面，描述会自动锚定到文本节点。文本可连到生图节点用作上下文。</li>' +
      '<li>文本节点也可以提取图片里的文字，或锚定 TXT、Markdown、PDF、DOCX 文档。</li>' +
      '<li>Agent 节点通过本机 Codex 处理连入的图片和文字，可设置模型与推理强度。它的输出可连到下游节点。</li>' +
      '<li>选中生图节点后，在参数面板编辑提示词，键入 @ 可插入参考图。点击「生成」，结果会显示在连出的节点上。</li><li>右键任意节点可呼出快捷菜单；离线编排支持复制指令或导出含参考图的 JSON。</li></ul>');
  }

  function openImage(node) {
    if (!canSeeImage(node)) return fileForNode(node);
    if (hasVideo(node)) return openVideoPreview(node);
    const format = node.svgSource ? 'SVG' : transparencyTitles[node.transparency] || '';
    const meta = format ? format + ' · ' : node.media?.kind === 'document' ? node.media.format + ' 合成图 · ' :
      (node.media?.kind === 'video' ? '已保存参考帧 · ' : '');
    const download = node.type==='result' ? button('download','download-result',node.svgSource?'下载 SVG':'下载图片',node.id) : '';
    const repaint = canRepaint(node) ? button('edit','repaint-open','局部重绘',node.id) : '';
    showDialog(referenceName(node),'<img class="dialog-image" data-image-node="' + esc(node.id) + '" alt="' + esc(node.name) + '"><p>' +
      esc(meta + shownSize(node.width,node.height)) + '</p>' + (download || repaint ? '<div class="inline-actions">' + repaint + download + '</div>':''),'preview');
    if (node.svgSource) $('.dialog-image',dialog).src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(node.svgSource);
    loadCardImages(dialog,true);
  }

  function openRepaint(node) {
    if (!canRepaint(node)) return;
    if (!localGenerationEndpoint) return toast('请在本机预览中使用局部重绘');
    const id = esc(node.id);
    showDialog('局部重绘 · ' + node.name,
      '<div class="inline-actions repaint-tools">' +
      '<button type="button" class="button" data-action="repaint-mode" data-value="brush" aria-pressed="true">画笔</button>' +
      '<button type="button" class="button" data-action="repaint-mode" data-value="rectangle" aria-pressed="false">框选</button>' +
      '<label class="repaint-size"><span>笔刷大小</span><input type="range" aria-label="笔刷大小" data-repaint-size min="8" max="120" value="36"></label>' +
      button(null,'repaint-clear','清空选区') + '</div>' +
      '<div class="repaint-stage" style="--paint-ratio:' + node.width/node.height + '">' +
      '<img data-image-node="' + id + '" alt="' + esc(node.name) + '" draggable="false">' +
      '<canvas class="repaint-overlay" aria-label="涂抹或框选需要修改的区域"></canvas><span class="repaint-rectangle" hidden></span></div>' +
      '<label class="field"><span>重绘指令</span><textarea class="note-editor repaint-instruction" data-repaint-prompt ' +
      'maxlength="4000" placeholder="描述选区内需要修改的内容"></textarea></label>' +
      '<div class="inline-actions"><button type="button" class="button generate-button" data-action="repaint-submit" disabled>' +
      icon('spark') + '重绘选区</button></div>', 'repaint');
    const editor = CanvasRepaint.mount($('.repaint-overlay',dialog),$('.repaint-rectangle',dialog),node.width,node.height,(selectedArea) => {
      const submit = $('[data-action="repaint-submit"]',dialog);
      if (submit) submit.disabled = !selectedArea;
    });
    repaintEditor = {node,editor};
    loadCardImages(dialog);
  }

  function setRepaintMode(mode) {
    if (!repaintEditor) return;
    repaintEditor.editor.setMode(mode);
    for (const control of dialog.querySelectorAll('[data-action="repaint-mode"]')) {
      control.setAttribute('aria-pressed',String(control.dataset.value===mode));
    }
    $('[data-repaint-size]',dialog).disabled = mode!=='brush';
  }

  function submitRepaint() {
    if (!repaintEditor) return;
    const promptField = $('[data-repaint-prompt]',dialog);
    const prompt = promptField.value.trim();
    if (!prompt) {
      promptField.focus();
      return toast('请输入重绘指令');
    }
    const {node,editor} = repaintEditor;
    const mask = editor.dataUrl();
    if (!mask) return toast('请先涂抹或框选需要重绘的区域');
    const result = step(() => G.makeRepaintResult(state,node.id,{prompt,source:{dataUrl:node.dataUrl},mask:{dataUrl:mask}}));
    dialog.close();
    return runRepaint(result);
  }

  async function runRepaint(result) {
    if (!result?.repaint || repaintRuns.has(result.id)) return;
    const controller = new AbortController();
    repaintRuns.set(result.id,controller);
    result.status = 'running';
    result.error = '';
    setSelection('node',result.id,{openInspector:false});
    reveal(result);
    persist();
    let finished = false;
    try {
      const image = await R.repaintImage({...result.repaint,processing:{denoise:true}},{signal:controller.signal});
      if (lookup(result.id)!==result || controller.signal.aborted) return;
      Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',error:'',repaint:null});
      finished = true;
      toast('局部重绘完成，结果已连回原图');
    } catch (error) {
      if (lookup(result.id)!==result) return;
      if (controller.signal.aborted) {
        if (controller.signal.reason!==userCancel) return;
        result.status = 'error';
        result.error = '已取消重绘，可以重试。';
        return;
      }
      result.status = 'error';
      result.error = error.message || '局部重绘失败，请重试';
      report(error);
    } finally {
      if (repaintRuns.get(result.id)===controller) repaintRuns.delete(result.id);
      renderGraph();
      if (selected?.id===result.id) renderDetails();
      if (finished) persistNow();
      else persist();
    }
  }

  function downloadResult(node) {
    if (node?.type!=='result' || !canSeeImage(node)) return;
    const imageType = /^data:image\/([a-z0-9.+-]+);/iu.exec(node.dataUrl)?.[1] || 'png';
    const extension = node.svgSource ? 'svg' : imageType==='jpeg' ? 'jpg' : imageType;
    const name = node.name.replace(/[\\/:*?"<>|\x00-\x1f]/gu,'-').trim() || '结果';
    const link = document.createElement('a');
    const svgUrl = node.svgSource && URL.createObjectURL(new Blob([node.svgSource],{type:'image/svg+xml'}));
    link.href = svgUrl || node.dataUrl;
    link.download = name + '.' + extension;
    document.body.append(link);
    try { link.click(); }
    finally {
      link.remove();
      if (svgUrl) setTimeout(() => URL.revokeObjectURL(svgUrl),30_000);
    }
  }

  function closeVideoPreview() {
    if (!videoPreview) return;
    const {video,url} = videoPreview;
    videoPreview = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }

  function openVideoPreview(node) {
    showDialog(referenceName(node),'<video class="dialog-image dialog-video" controls playsinline preload="auto" aria-label="原视频"></video>' +
      '<label class="frame-controls"><span>视频位置</span><input type="range" min="0" max="0" step="0.01" value="0" disabled><output></output></label>' +
      '<div class="inline-actions"><button class="button generate-button" type="button" data-action="capture-video" data-id="' + esc(node.id) +
      '" disabled>' + icon('image') + '用当前帧作为参考</button></div>', 'preview');
    const video = $('.dialog-video',dialog);
    const url = URL.createObjectURL(node.media.blob);
    const slider = $('.frame-controls input',dialog);
    const time = $('.frame-controls output',dialog);
    const capture = $('[data-action="capture-video"]',dialog);
    videoPreview = {video,url,nodeId:node.id};
    function refresh() {
      slider.value = video.currentTime;
      time.textContent = video.currentTime.toFixed(2) + ' 秒 / ' + CanvasMedia.durationText(video.duration);
      capture.disabled = video.readyState < 2 || video.seeking;
    }
    video.addEventListener('loadedmetadata',() => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        slider.max = Math.max(0,video.duration - .01);
        slider.disabled = false;
        if (node.media.time > 0) video.currentTime = Math.min(node.media.time,Number(slider.max));
      }
      refresh();
    });
    for (const event of ['loadeddata','timeupdate','seeking','seeked','pause']) video.addEventListener(event,refresh);
    video.addEventListener('error',() => { if (videoPreview?.video === video) toast('无法播放此视频，已保存的参考帧仍可使用'); });
    slider.addEventListener('input',() => {
      video.pause();
      video.currentTime = Number(slider.value);
    });
    video.src = url;
  }

  function applyVideoFrame(node) {
    if (videoPreview?.nodeId !== node?.id) return;
    const {video} = videoPreview;
    video.pause();
    const frame = CanvasMedia.captureVideoFrame(video);
    const {time,...image} = frame;
    checkpoint();
    Object.assign(node,image);
    node.media.time = time;
    dialog.close();
    renderGraph();
    renderDetails();
    persist();
    toast('已更新视频参考帧');
  }

  dialog.addEventListener('close',() => {
    if (!dialog.open) {
      answerGeneration(false);
      closeVideoPreview();
      repaintEditor = null;
      if ([...jobsInFlight.values()].some((job) => job.offline)) releaseOfflineJobs();
    }
  });

  dialog.addEventListener('input',(event) => {
    if (event.target.hasAttribute('data-repaint-size')) repaintEditor?.editor.setSize(Number(event.target.value));
  });

  function showJob(job,result) {
    dialogJob = job;
    const hint = result && result.status==='waiting' && !generationTarget() ? '<p>可将交接指令交给生图工具，再将结果载入此节点。</p>' :
      '<p>导出的 JSON 包含完整结构化指令、绑定清单与内嵌参考图。</p>';
    const bindings = [job.references.length ? job.references.length + ' 张参考图' : '', job.textReferences?.length ? job.textReferences.length + ' 个文本节点' : ''].filter(Boolean);
    const inputs = bindings.length ? '<p>已绑定 ' + bindings.join('、') + '。</p>' : '';
    showDialog('生成交接',hint + '<pre>' + esc(job.prompt) + '</pre>' + inputs +
      '<div class="inline-actions">' + button('copy','copy-job','复制指令') + button('download','export-job','导出交接 JSON') +
      (result && result.status!=='running'?button('upload','fill','载入结果图片',result.id):'') + '</div>');
  }

  function reveal(node,always=false) {
    const {x,y,scale} = state.view;
    const {w,h} = dimensionsOf(node);
    const left = node.x*scale+x, top = node.y*scale+y;
    if (always || left < 68 || top < 64 || left+w*scale>canvas.clientWidth-20 || top+h*scale>visibleHeight()-24) {
      centerAt({x:node.x+w/2,y:node.y+h/2});
      persist();
    }
  }

  function fileForNode(node) {
    if (!node || node.status==='running') return;
    if (dialog.open) dialog.close();
    fileTarget = {id:node.id};
    fileInput.accept = referenceFileTypes;
    fileInput.multiple = false;
    fileInput.click();
  }

  function chooseImage(point = center()) {
    fileTarget = {point};
    fileInput.accept = referenceFileTypes + ',' + documentInput.accept;
    fileInput.multiple = true;
    fileInput.click();
  }

  async function importReferences(files,target={point:center()}) {
    if (!files.length) return;
    toast('正在读取素材…');
    const loaded = await Promise.allSettled([...files].map(async (file) => {
      if (target.point && isTextDocument(file)) return { document:await R.readDocument(file),name:file.name };
      return R.readReference(file);
    }));
    const images = loaded.filter((record) => record.status==='fulfilled').map((record) => record.value);
    let chosen;
    if (target.id && images.length) {
      const node = lookup(target.id);
      if (!node || node.status==='running') return;
      checkpoint();
      const {dataUrl,width,height,media=null} = images[0];
      Object.assign(node,{dataUrl,width,height,media,status:'ready',error:'',example:false});
      if (node.type==='result') { node.svgSource = ''; node.repaint = null; node.transparency = ''; }
      chosen = node;
    } else if (target.point && images.length) {
      checkpoint();
      let y = target.point.y;
      images.forEach((image) => {
        const data = {...image,name:image.name.replace(/\.[^.]+$/,'').trim() || '参考素材',x:target.point.x,y};
        chosen = image.document ? G.addNode(state,'text',{...data,text:image.document.text}) : G.addNode(state,'reference',data);
        y += G.mediaCardSize(chosen).height + 52;
      });
    }
    if (chosen) {
      setSelection('node',chosen.id,{openInspector:false});
      persistNow();
      toast(target.id?'素材已载入':'已导入 ' + images.length + ' 个参考素材');
    }
    const invalid = loaded.find((record) => record.status==='rejected');
    if (invalid) report(invalid.reason);
  }

  function isTextDocument(file) {
    return /\.(?:txt|md|markdown|pdf|docx)$/iu.test(file?.name || '') || /^(?:text\/(?:plain|markdown)|application\/(?:pdf|vnd\.openxmlformats-officedocument\.wordprocessingml\.document))$/iu.test(file?.type || '');
  }

  // F6: renderDetails patches the panel in place while a field has focus, so the editor survives.
  function refreshNote(node) {
    renderGraph();
    if (selected?.id === node.id) renderDetails();
  }

  async function anchorDocument(node,file) {
    const attachment = await R.readDocument(file);
    if (lookup(node.id) !== node) return;
    checkpoint();
    if (!node.text.trim() || node.text === node.document?.text) node.text = attachment.text;
    node.document = attachment;
    refreshNote(node);
    persistNow();
    toast('已锚定 ' + attachment.name);
  }

  function chooseDocument(node) {
    documentTarget = node.id;
    documentInput.click();
  }

  function downloadDocument(node) {
    const doc = node.document;
    if (!(doc?.blob instanceof Blob)) return toast('请重新锚定原文档');
    const url = URL.createObjectURL(doc.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = doc.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }

  function appendNoteText(node,text) {
    const content = text.trim();
    if (!content || node.text.includes(content)) return;
    node.text = [node.text.trimEnd(),content].filter(Boolean).join('\n\n');
  }

  async function recognizeNote(node) {
    if (recognizingNodes.has(node.id)) return;
    const sources = G.ocrSources(state,node.id);
    if (!sources.length) return toast('请先将已载入的图片连到文本节点');
    recognizingNodes.add(node.id);
    refreshNote(node);
    const recognized = [];
    const errors = [];
    try {
      for (const source of sources) {
        if (lookup(node.id) !== node) return;
        try {
          const text = (await R.recognizeText(source.dataUrl)).trim();
          if (text) recognized.push({source,text});
        } catch (error) { errors.push(error); }
      }
      if (lookup(node.id) !== node) return;
      const current = new Map(G.ocrSources(state,node.id).map((source) => [source.id,source.dataUrl]));
      const results = recognized.filter(({source}) => current.get(source.id) === source.dataUrl);
      if (results.length) checkpoint();
      for (const {source,text} of results) appendNoteText(node,sources.length > 1 ? source.name + '\n' + text : text);
      if (results.length) {
        persist();
        toast(errors.length ? '已识别部分图片，' + errors.length + ' 张读取失败' : '已识别图片文字');
      } else if (errors.length) report(errors[0]);
      else toast('未从当前连入的图片找到可识别的文字');
    } finally {
      recognizingNodes.delete(node.id);
      if (lookup(node.id) === node) refreshNote(node);
    }
  }

  async function describeNode(node) {
    if (node?.type!=='vision' || visionRuns.has(node.id)) return;
    const sources = G.visionSources(state,node.id);
    if (!sources.length) return toast('请先连入参考图或已完成的结果图');
    const controller = new AbortController();
    const { signal } = controller;
    visionRuns.set(node.id,controller);
    node.status = 'running';
    node.error = '';
    renderGraph();
    if (selected?.id===node.id) renderDetails();
    let destination;
    try {
      const descriptions = [];
      for (const source of sources) {
        descriptions.push(await R.describeImage(source.dataUrl,{signal}));
        if (signal.aborted || lookup(node.id)!==node) return;
        const current = G.visionSources(state,node.id);
        if (current.length!==sources.length || current.some((item,index) =>
          item.id!==sources[index].id || item.dataUrl!==sources[index].dataUrl)) {
          throw new Error('连入的图片已变化，请重新识别。');
        }
      }
      node.text = descriptions.map((description,index) => descriptions.length===1 ? description :
        '@' + lookup(sources[index].id).name + '\n' + description).join('\n\n');
      node.status = 'ready';
      destination = step(() => G.ensureVisionText(state,node.id));
      toast('已将识别描述锚定到文本节点');
    } catch (error) {
      if (signal.aborted || lookup(node.id)!==node) return;
      node.status = 'error';
      node.error = error.message || '图像识别失败，请重试。';
      report(error);
    } finally {
      visionRuns.delete(node.id);
      if (lookup(node.id)===node) {
        if (destination && selected?.id===node.id) {
          setSelection('node',destination.id,{openInspector:true});
          reveal(destination);
        } else {
          renderGraph();
          if (selected?.id===node.id) renderDetails();
          else refreshSelectedAnchors();
        }
        if (node.status==='ready') persistNow();
        else persist();
      }
    }
  }

  function refreshSelectedAnchors() {
    const node = lookup(selected?.id);
    const anchors = $('#vision-anchors',details);
    if (!inspector.hidden && node?.type==='text' && anchors) anchors.innerHTML = visionAnchors(node);
    if (!inspector.hidden && node?.type==='generate') {
      const refs = $('.dock-refs',details);
      if (refs) {
        const bindings = promptBindings(node);
        refs.innerHTML = bindings.length ? bindings.map((ref) => bindingChip(ref,node.id,true)).join('') :
          '<span class="item-note">连接参考图或文本后可插入 @引用</span>';
        loadCardImages(refs);
      }
      updateMentionShelf(node);
    }
  }

  async function runCanvasAgent(node) {
    if (node?.type!=='agent' || agentRuns.has(node.id)) return;
    if (!node.instruction.trim()) {
      setSelection('node',node.id,{openInspector:true});
      $('[data-agent-id]',details)?.focus({preventScroll:true});
      return toast('请先输入 Agent 指令');
    }
    const controller = new AbortController();
    const {signal} = controller;
    const inputs = G.agentInputs(state,node.id);
    const job = {instruction:node.instruction,model:node.agentModel,effort:node.agentEffort,...inputs};
    agentRuns.set(node.id,controller);
    node.status = 'running';
    node.error = '';
    refreshNote(node);
    try {
      const text = await R.runAgent(job,{signal});
      if (signal.aborted || lookup(node.id)!==node) return;
      node.text = text;
      node.status = 'ready';
      toast('Agent 已返回文本');
    } catch (error) {
      if (signal.aborted || lookup(node.id)!==node) return;
      node.status = 'error';
      node.error = error.message || 'Agent 运行失败，请重试。';
      report(error);
    } finally {
      agentRuns.delete(node.id);
      if (lookup(node.id)===node) {
        refreshNote(node);
        if (selected?.id!==node.id) refreshSelectedAnchors();
        if (node.status==='ready') persistNow();
        else persist();
      }
    }
  }

  function rename(node) {
    showDialog('重命名节点','<form id="name-form" data-id="' + esc(node.id) + '" class="field"><span>节点名称</span><input id="node-name" class="form-input" maxlength="72" required value="' +
      esc(node.name) + '"><button type="submit" class="button generate-button">保存名称</button></form>');
    $('#node-name').select();
  }

  // F11: the local generator calls a paid model, so the first generation in a tab session is confirmed.
  const generationConfirmKey = 'canvas-local-generation-confirmed';
  let generationConfirm = null;
  const sessionFlag = (write) => {
    try {
      if (write) sessionStorage.setItem(generationConfirmKey,'1');
      return sessionStorage.getItem(generationConfirmKey)==='1';
    } catch { return false; }
  };

  const needsGenerationConfirm = () => !endpoint && Boolean(localGenerationEndpoint) && !sessionFlag(false);

  function confirmGeneration() {
    if (generationConfirm) return Promise.resolve(false);
    return new Promise((resolve) => {
      showDialog('确认生成','<p>将调用本机生图模型，可能消耗积分。</p>' +
        '<label class="processing-toggle"><input type="checkbox" id="confirm-remember"><span>本次会话不再提示</span></label>' +
        '<div class="inline-actions"><button type="button" class="button generate-button" data-action="confirm-generate">' + icon('spark') + '继续生成</button>' +
        button(null,'close-dialog','取消') + '</div>');
      generationConfirm = resolve;
    });
  }

  function answerGeneration(accepted) {
    const resolve = generationConfirm;
    if (!resolve) return;
    generationConfirm = null;
    if (accepted && $('#confirm-remember')?.checked) sessionFlag(true);
    if (dialog.open) dialog.close();
    resolve(accepted);
  }

  async function generate(node, retryResult) {
    if (!node || jobsInFlight.has(node.id)) return;
    const job = retryResult?.job ?? G.buildJob(state,node.id);
    if (!job.references.length && !job.textReferences?.length && !Object.values(job.fields).some((value) => value.trim())) throw new Error('请先填写提示词或连接参考素材');
    if (needsGenerationConfirm() && (!await confirmGeneration() || lookup(node.id)!==node || jobsInFlight.has(node.id))) return;
    const result = retryResult || step(() => G.makeResult(state,node.id,job));
    const target = generationTarget();
    result.job = job;
    const controller = new AbortController();
    if (!target) {
      // K6: the hand-off dialog holds the in-flight slot, so a double click creates one result.
      jobsInFlight.set(node.id,{controller,resultId:result.id,offline:true});
      result.status = 'waiting';
      result.error = '';
      setSelection('node',result.id,{openInspector:false});
      reveal(result);
      persist();
      showJob(job,result);
      if (!dialog.open) releaseOfflineJobs();
      return;
    }
    jobsInFlight.set(node.id,{controller,resultId:result.id});
    result.status = 'running';
    result.error = '';
    setSelection('node',result.id,{openInspector:false});
    reveal(result);
    persist();
    let finished = false;
    try {
      const image = await R.execute(target,job,{signal:controller.signal});
      if (lookup(result.id)!==result || controller.signal.aborted) return;
      Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,svgSource:G.normalizeSvgSource(image.svgSource),
        transparency:image.transparency || '',media:null,status:'ready',error:''});
      finished = true;
      toast(result.svgSource?'SVG 已生成并连接':result.transparency ? transparencyTitles[result.transparency] + ' 已生成' : '生成完成，结果图已连接');
    } catch (error) {
      if (lookup(result.id)!==result) return;
      if (controller.signal.aborted) {
        if (controller.signal.reason!==userCancel) return;
        result.status = 'error';
        result.error = '已取消生成，可以重试。';
        return;
      }
      result.status = 'error';
      result.error = error.message || '生成失败';
      report(error);
    } finally {
      if (jobsInFlight.get(node.id)?.controller===controller) jobsInFlight.delete(node.id);
      renderGraph();
      if (selected?.id === result.id || selected?.id === node.id) renderDetails();
      if (finished) persistNow();
      else persist();
    }
  }

  function releaseOfflineJobs() {
    for (const [source,job] of jobsInFlight) if (job.offline) jobsInFlight.delete(source);
    renderGraph();
  }

  function cancelRun(node) {
    if (!node) return;
    let cancelled = false;
    for (const job of jobsInFlight.values()) {
      if (job.resultId!==node.id || job.offline) continue;
      job.controller.abort(userCancel);
      cancelled = true;
    }
    const repaint = repaintRuns.get(node.id);
    if (repaint) { repaint.abort(userCancel); cancelled = true; }
    if (cancelled) toast('已取消生成');
  }

  function removeNode(node) {
    closePopover();
    if (!node || !lookup(node.id)) return;
    if (drag?.id===node.id) endPointer({pointerId:drag.pointer},true);
    checkpoint();
    visionRuns.get(node.id)?.abort();
    agentRuns.get(node.id)?.abort();
    repaintRuns.get(node.id)?.abort();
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
    checkpoint();
    field.setRangeText(prefix+'@'+binding.name+' ',start,end,'end');
    node.fields[field.dataset.field] = field.value;
    closePopover();
    field.focus();
    queueInputPreview(node);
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
    const possible = promptBindings(node).filter((ref) => ref.name.toLowerCase().includes(term));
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

  async function optimizeNodePrompt(node) {
    if (!node || optimizingPrompts.has(node.id)) return;
    const source = node.fields.subject;
    lastPromptKey = 'subject';
    if (source.trim()) optimizingPrompts.add(node.id);
    setSelection('node',node.id,{openInspector:true});
    $('textarea[data-field="subject"]',details)?.focus({preventScroll:true});
    if (!source.trim()) return toast('请先输入要优化的提示词');

    try {
      const revised = await R.optimizePrompt(source);
      if (lookup(node.id)!==node) return;
      const bindings = promptBindings(node);
      const mentions = (text) => G.mentionRanges(text,bindings).map((ref) => ref.id).sort().join('\n');
      if (mentions(revised.prompt) !== mentions(source)) throw new Error('参考图引用校验未通过，请重试');
      const applyRevised = () => {
        if (lookup(node.id)!==node) return;
        checkpoint();
        node.fields.subject = revised.prompt;
        if (selected?.id===node.id && inspectorOpen) {
          const editor = $('textarea[data-field="subject"]',details);
          if (editor) editor.value = revised.prompt;
          updateMentionShelf(node);
        }
        renderGraph();
        persist();
      };
      // F8: the subject was edited while the request was running; let the user choose.
      if (node.fields.subject!==source) {
        if (node.fields.subject===revised.prompt) return;
        actionToast('优化结果已返回，但主体内容在此期间已被修改。',[['替换',applyRevised],['放弃',() => {}]]);
        return;
      }
      applyRevised();
      toast(revised.mode==='model'?'提示词已优化':(revised.prompt===source?'当前提示词已简洁':'已完成本地文字润色'));
    } finally {
      optimizingPrompts.delete(node.id);
      const card = renderedCards.get(node.id)?.element;
      const height = card?.offsetHeight;
      const selector = '[data-action="optimize-prompt"][data-id="' + CSS.escape(node.id) + '"]';
      for (const control of document.querySelectorAll(selector)) {
        control.disabled = false;
        const label = $('.optimize-label',control);
        if (label) label.textContent = label.dataset.idleLabel;
      }
      if (card?.offsetHeight!==height) {
        drawEdges();
        drawMini();
          }
    }
  }

  const nodeActions = new Set(['new-vision-from','fill','pin','set-pin','option','processing','set-output-format','set-ratio','set-resolution',
    'delete','rename','duplicate','derive','preview','repaint-open','download-result','edit-note','ocr','describe-image','run-agent','edit-agent',
    'anchor-document','download-document','detach-document','insert-document','capture-video','optimize-prompt','handoff','generate','retry',
    'cancel-run','focus-ref','mention','edit-prompt','open-params']);

  async function action(event,control) {
    const {action:command,id,value,key,gen} = control.dataset;
    if (!state) return;
    const node = lookup(id);
    const wireMenu = command==='wire-create' && currentMenu?.kind==='wire-new' ? currentMenu : null;
    const direction = command==='zoom-in' ? 1.22 : 1/1.22;
    if (!['edge','option','pin','choose-mention','new-menu','processing'].includes(command)) closePopover();
    // K4: a menu can outlive its node (deleted, undone); node actions then do nothing.
    if (nodeActions.has(command) && !node) { closePopover(); return; }
    switch (command) {
      case 'new-menu': return openNewMenu(control);
      case 'new':
      case 'new-text':
      case 'new-vision':
      case 'new-agent': {
        const type = command==='new' ? 'generate' : command.slice(4);
        const pos = center();
        const size = G.mediaCardSize({type});
        const created = step(() => G.addNode(state,type,{x:pos.x-size.width/2,y:pos.y-size.height/2}));
        setSelection('node',created.id,{openInspector:true});
        if (type==='text') $('[data-note-id]',details)?.focus({preventScroll:true});
        return;
      }
      case 'wire-create': {
        if (!wireMenu) return;
        const {wire,point} = wireMenu;
        const {node:created} = step(() => G.createAtWireEnd(state,wire.id,wire.direction,point,value));
        setSelection('node',created.id);
        toast('已新建并连接' + typeInfo[created.type][0] + '节点');
        return;
      }
      case 'new-vision-from': {
        const point = {x:node.x+dimensionsOf(node).w+160,y:node.y};
        const {node:vision} = step(() => G.createAtWireEnd(state,node.id,'out',point,'vision'));
        setSelection('node',vision.id,{openInspector:true});
        return reveal(vision);
      }
      case 'upload': return chooseImage();
      case 'fill': return fileForNode(node);
      case 'settings': return openSettings();
      case 'help': return openHelp();
      case 'inspector': return showInspector(!inspectorOpen);
      case 'open-params':
        setSelection('node',id,{openInspector:true});
        return;
      case 'retry-save':
        if (saveButton.dataset.state==='failed') saveDraft();
        return;
      case 'confirm-generate': return answerGeneration(true);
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
        if (node.pin===value) return;
        checkpoint();
        node.pin = value;
        renderGraph();
        return persist();
      case 'edge':
        return openEdgeMenu(id, control instanceof SVGElement ? {left:event.clientX,top:event.clientY,bottom:event.clientY} : control);
      case 'set-role':
        if (!state.edges.some((edge) => edge.id===id)) return;
        step(() => G.setRole(state,id,value));
        renderGraph();
        renderDetails();
        return persist();
      case 'disconnect':
        if (!state.edges.some((edge) => edge.id===id)) return;
        step(() => G.removeEdge(state,id));
        setSelection(null,null);
        return persist();
      case 'option': return openOption(control,node,key);
      case 'processing': return openProcessing(control,node);
      case 'set-output-format':
        if (!G.outputFormats.includes(value) || node.outputFormat===value) return;
        checkpoint();
        node.outputFormat = value;
        renderGraph();
        renderDetails();
        return persist();
      case 'set-ratio':
      case 'set-resolution':
        if (node[command.slice(4)]===value) return;
        checkpoint();
        node[command.slice(4)] = value;
        renderGraph();
        renderDetails();
        return persist();
      case 'delete': return removeNode(node);
      case 'rename': return rename(node);
      case 'duplicate': {
        const copy = step(() => G.duplicateNode(state,id));
        setSelection('node',copy.id);
        return reveal(copy);
      }
      case 'derive': {
        const next = step(() => G.derive(state,id));
        setSelection('node',next.id);
        return reveal(next);
      }
      case 'preview': return openImage(node);
      case 'repaint-open': return openRepaint(node);
      case 'repaint-mode': return setRepaintMode(value);
      case 'repaint-clear': return repaintEditor?.editor.clear();
      case 'repaint-submit': return submitRepaint();
      case 'download-result': return downloadResult(node);
      case 'edit-note':
        setSelection('node',id,{openInspector:true});
        $('[data-note-id]',details)?.focus({preventScroll:true});
        return;
      case 'ocr': return recognizeNote(node);
      case 'describe-image': return describeNode(node);
      case 'run-agent': return runCanvasAgent(node);
      case 'reload-agent-models': return loadAgentCatalog(true);
      case 'edit-agent':
        setSelection('node',id,{openInspector:true});
        $('[data-agent-id]',details)?.focus({preventScroll:true});
        return;
      case 'anchor-document': return chooseDocument(node);
      case 'download-document': return downloadDocument(node);
      case 'detach-document':
        checkpoint();
        node.document = null;
        refreshNote(node);
        return persist();
      case 'insert-document':
        if (!node.document) return;
        checkpoint();
        appendNoteText(node,node.document.text);
        refreshNote(node);
        return persist();
      case 'capture-video': return applyVideoFrame(node);
      case 'optimize-prompt': return optimizeNodePrompt(node);
      case 'handoff': return node.job ? showJob(node.job,node) : undefined;
      case 'generate': return generate(node);
      case 'cancel-run': return cancelRun(node);
      case 'retry': return node?.repaint ? runRepaint(node) : generate(resultSource(node),node);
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
        if (!lookup(gen)) return;
        return putMention(lookup(gen),node);
      case 'choose-mention': {
        const menu = currentMenu;
        if (menu?.kind==='mention' && lookup(menu.id)) putMention(lookup(menu.id),node,menu.field,menu);
        return;
      }
    }
  }

  document.addEventListener('click',(event) => {
    const drop = currentMenu?.kind==='wire-new' ? currentMenu.drop : null;
    if (drop && event.detail && !popover.contains(event.target) && event.timeStamp-drop.time < 300 &&
        Math.hypot(event.clientX-drop.x,event.clientY-drop.y)<2) return;
    const control = event.target.closest('[data-action]');
    if (!control) { if (!popover.contains(event.target)) closePopover(); return; }
    action(event,control).catch(report);
  });

  popover.addEventListener('input',(event) => {
    if (currentMenu?.kind!=='processing') return;
    const control = event.target;
    const key = control.dataset.processing;
    if (!key) return;
    const node = lookup(currentMenu.id);
    if (node?.type!=='generate') return;
    checkpoint('processing:' + node.id + ':' + key);
    const value = control.type==='checkbox' ? control.checked : Number(control.value);
    node.processing[key] = value;
    if (key==='colorCorrection') {
      for (const slider of popover.querySelectorAll('input[type="range"]')) slider.disabled = !value;
    }
    const display = popover.querySelector('[data-correction-value="' + key + '"]');
    if (display) display.value = correctionValue(value);
    persist();
  });

  document.addEventListener('submit',(event) => {
    const form = event.target;
    if (!['name-form','endpoint-form'].includes(form.id)) return;
    event.preventDefault();
    if (form.id==='name-form') {
      if (!lookup(form.dataset.id)) { dialog.close(); return; }
      step(() => G.renameNode(state,form.dataset.id,$('#node-name').value));
      renderGraph();
      renderDetails();
    } else {
      const value = $('#endpoint').value.trim();
      if (value && !/^https?:\/\//i.test(value)) { toast('请输入 HTTP 或 HTTPS 端点'); return; }
      endpoint = value;
      updateMode();
      renderGraph();
      renderDetails();
    }
    dialog.close();
    persist();
  });

  function updateMode() { $('#mode-label').textContent = endpoint ? '自定义端点' : localGenerationEndpoint ? '本机生图' : '离线编排'; }

  if (zoomSlider) {
    zoomSlider.addEventListener('input',() => {
      if (!state) return;
      zoomAt(Number(zoomSlider.value) / 100);
    });
  }

  const editingCards = new Set();
  let editingFrame = 0;

  function queueInputPreview(node) {
    editingCards.add(node);
    if (editingFrame) return;
    editingFrame = requestAnimationFrame(() => {
      editingFrame = 0;
      let adjustLayout = false;
      for (const edited of editingCards) {
        if (lookup(edited.id)!==edited) continue;
        const view = renderedCards.get(edited.id);
        if (!view) continue;
        if (edited.type==='text') {
          $('.note-preview',view.element).innerHTML = notePreview(edited);
        } else if (edited.type==='agent') {
          $('.agent-instruction',view.element).innerHTML = agentInstruction(edited);
        } else {
          $('.gen-brief',view.element).innerHTML = promptPreview(edited,promptBindings(edited));
          const badges = $('.gen-dims',view.element);
          const markup = dimensionBadges(edited);
          const empty = !markup;
          adjustLayout ||= badges.hidden!==empty;
          if (badges.innerHTML!==markup) badges.innerHTML = markup;
          badges.hidden = empty;
          if (selected?.id===edited.id) updateMentionShelf(edited);
        }
        view.key = nodeVisualKey(edited);
      }
      editingCards.clear();
      if (adjustLayout) { drawEdges(); drawMini(); }
    });
  }

  details.addEventListener('input',(event) => {
    const control = event.target;
    if (control.dataset.agentId) {
      const node = lookup(control.dataset.agentId);
      if (node?.type==='agent') {
        checkpoint('agent:' + node.id);
        node.instruction = control.value;
        queueInputPreview(node);
        persist();
      }
      return;
    }
    if (control.dataset.noteId) {
      const node = lookup(control.dataset.noteId);
      if (node?.type === 'text') {
        checkpoint('note:' + node.id);
        const hadText = Boolean(G.textContent(state,node.id));
        node.text = control.value;
        if (hadText!==Boolean(G.textContent(state,node.id))) renderGraph();
        else queueInputPreview(node);
        persist();
      }
      return;
    }
    if (!control.dataset.id) return;
    const node = lookup(control.dataset.id);
    if (!node) return;
    if (control.dataset.field) {
      checkpoint('field:' + node.id + ':' + control.dataset.field);
      lastPromptKey = control.dataset.field;
      node.fields[lastPromptKey] = control.value;
      mentionOptions(control,node);
      queueInputPreview(node);
      const tab = details.querySelector('.dim-tab[data-key="' + CSS.escape(lastPromptKey) + '"]');
      if (tab) tab.classList.toggle('has-value', Boolean(control.value.trim()));
    } else if (control.dataset.setting) {
      checkpoint('setting:' + node.id + ':' + control.dataset.setting);
      node[control.dataset.setting] = control.value;
      const out = $('.inspector-size',details);
      if (out) out.textContent = sizeText(node);
    }
    persist();
  });

  details.addEventListener('change',(event) => {
    const setting = event.target.dataset.agentSetting;
    if (!['agentModel','agentEffort'].includes(setting)) return;
    const node = lookup(selected?.id);
    if (node?.type!=='agent') return;
    checkpoint();
    node[setting] = event.target.value;
    if (setting==='agentModel' && !effectiveAgentModel(node)?.efforts.includes(node.agentEffort)) node.agentEffort = '';
    if (setting==='agentModel') refreshAgentPicker();
    renderGraph();
    persist();
  });

  details.addEventListener('focusin',(event) => {
    if (event.target.dataset.field) lastPromptKey = event.target.dataset.field;
  });
  // Leaving a field ends its typing step; the next edit there is a new undo step.
  details.addEventListener('focusout',() => history.seal());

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

  // F4: Esc while dragging a node or panning puts everything back where it was.
  function cancelDrag() {
    const current = drag;
    if (!current) return;
    if (current.kind==='move') {
      const node = lookup(current.id);
      if (node && current.moved) {
        node.x = current.initial.x;
        node.y = current.initial.y;
        history.discard();
      }
      current.moved = false;
      endPointer({pointerId:current.pointer},true);
      if (node) {
        const element = renderedCards.get(node.id)?.element;
        if (element) { element.style.left = node.x+'px'; element.style.top = node.y+'px'; }
        drawEdges();
        drawMini();
      }
      return;
    }
    if (current.kind==='pan') {
      state.view = {...current.initial};
      endPointer({pointerId:current.pointer},true);
      showView();
      return;
    }
    endPointer({pointerId:current.pointer},true);
  }

  function openPortMenu(portElement) {
    const node = lookup(portElement.closest(nodeSelector)?.dataset.node);
    if (!node) return;
    const direction = portElement.dataset.port;
    const {w,h} = dimensionsOf(node);
    const box = portElement.getBoundingClientRect();
    const world = {x:direction==='out' ? node.x+w+120 : node.x-120,y:node.y+h/2};
    openWireMenu({id:node.id,direction},{clientX:box.left+box.width/2,clientY:box.bottom,timeStamp:-1e6,anchor:portElement},world);
  }

  document.addEventListener('keydown',(event) => {
    // F3: keys that belong to an IME composition (confirming or cancelling a candidate) are not shortcuts.
    if (event.isComposing || event.keyCode===229) return;
    if (!state) return;
    if (event.key==='Escape') {
      // F4: an open dialog owns Esc.
      if (dialog.open) return;
      if (drag) cancelDrag();
      else if (!popover.hidden) dismissMenu();
      else if (inspectorOpen && layoutMode()!=='side') showInspector(false);
      return;
    }
    if (currentMenu?.kind==='mention' && event.key==='Enter' && event.target===currentMenu.field && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $('[data-action="choose-mention"]',popover)?.click();
      return;
    }
    const undoKey = (event.metaKey || event.ctrlKey) && !event.altKey && !event.isComposing &&
      (event.key.toLowerCase()==='z' || (event.ctrlKey && !event.metaKey && event.key.toLowerCase()==='y'));
    // Text fields keep the browser's own undo history.
    if (undoKey && !typing(event.target) && !dialog.open) {
      event.preventDefault();
      applyHistory(event.key.toLowerCase()==='y' || event.shiftKey ? 1 : -1);
      return;
    }
    if (typing(event.target) || dialog.open || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code==='Space' && !(event.target instanceof Element && event.target.closest('button'))) {
      event.preventDefault();
      spaceHeld = true;
      document.body.classList.add('pan-ready');
    } else if ((event.key==='Delete' || event.key==='Backspace') && selected) {
      // F2: only when focus is on the canvas, the page body or a node card (not a button or menu).
      const focus = event.target;
      if (!(focus===document.body || focus===document.documentElement || focus===canvas ||
          (focus instanceof Element && focus.matches(nodeSelector)))) return;
      event.preventDefault();
      if (selected.kind==='node') {
        const doomed = lookup(selected.id);
        const running = doomed && (runIsActive(doomed.id) || (jobsInFlight.has(doomed.id) && !jobsInFlight.get(doomed.id).offline));
        if (running && !confirm('「' + doomed.name + '」正在运行，删除会取消当前任务。确定删除吗？')) return;
        removeNode(doomed);
      } else {
        if (state.edges.some((edge) => edge.id===selected.id)) step(() => G.removeEdge(state,selected.id));
        setSelection(null,null);
        persist();
      }
    } else if (event.key==='Enter' && event.target.matches?.('.port[data-port]')) {
      // U5: keyboard users open the "create and connect" menu from a focused port.
      event.preventDefault();
      openPortMenu(event.target);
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
  window.addEventListener('pagehide',() => { if (state && storage) saveDraft(true); });
  document.addEventListener('visibilitychange',() => {
    if (!state || !storage) return;
    if (document.visibilityState==='hidden') saveDraft(true);
    else if (saveRevision>savedRevision) queueAutosave();
  });

  // F5: active touches, so two fingers can pinch-zoom the canvas.
  const touches = new Map();
  let pinch = null;

  function pinchState() {
    const [a,b] = [...touches.values()];
    const mid = localPoint((a.x+b.x)/2,(a.y+b.y)/2);
    return {distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),mid};
  }

  function beginPinch() {
    if (drag) cancelDrag();
    closePopover();
    pinch = pinchState();
    for (const id of touches.keys()) { try { canvas.setPointerCapture(id); } catch { /* the pointer may already be gone */ } }
  }

  function movePinch() {
    const now = pinchState();
    state.view.x += now.mid.x-pinch.mid.x;
    state.view.y += now.mid.y-pinch.mid.y;
    zoomAt(state.view.scale*now.distance/pinch.distance,now.mid);
    pinch = now;
  }

  function releaseTouch(event) {
    if (!touches.delete(event.pointerId)) return;
    if (pinch && touches.size<2) pinch = null;
  }

  function beginPointer(event) {
    if (!state || event.button===2) return;
    if (event.pointerType==='touch') {
      touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if (touches.size===2) { beginPinch(); event.preventDefault(); return; }
      if (touches.size>2) return;
    }
    if (drag) return;
    const point = localPoint(event.clientX,event.clientY);
    const element = event.target.closest(nodeSelector);
    const node = element && lookup(element.dataset.node);
    const portEl = event.target.closest('[data-port]');
    const touchPan = event.pointerType==='touch' && !node && !event.target.closest('[data-action],button');
    const canPan = event.button===1 || (event.button===0 && (spaceHeld || panTool || touchPan));
    if (canPan) {
      closePopover();
      drag = {kind:'pan',point,initial:{...state.view},pointer:event.pointerId,touch:event.pointerType==='touch',travel:0};
      document.body.classList.add('is-panning');
    } else if (portEl && node) {
      closePopover();
      const direction = portEl.dataset.port;
      drag = {kind:'wire',id:node.id,direction,start:point,point:worldPoint(point),fixed:portPoint(node,direction),pointer:event.pointerId};
      portEl.classList.add('is-source');
      drawPendingEdge();
    } else if (node && !event.target.closest('[data-action],button')) {
      setSelection('node',node.id);
      const previewClick = event.button===0 && Boolean(event.target.closest('[data-preview]'));
      drag = {kind:'move',id:node.id,point,initial:{x:node.x,y:node.y},pointer:event.pointerId,previewClick};
      if (previewClick) return;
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

  function updateWireHover(card) {
    if (card===wireHover) return;
    wireHover?.classList.remove('wire-target');
    wireHover = card;
    wireHover?.classList.add('wire-target');
  }

  function wireDestination(wire,card) {
    const targetId = card?.dataset.node;
    if (!targetId || targetId===wire.id) return null;
    const outgoing = wire.direction==='out';
    return outgoing ? [wire.id,targetId] : [targetId,wire.id];
  }

  function movePointer(event) {
    if (!drag || drag.pointer!==event.pointerId) return;
    const point = localPoint(event.clientX,event.clientY);
    if (drag.kind==='wire') {
      drag.point = worldPoint(point);
      drawPendingEdge();
      const card = document.elementFromPoint(event.clientX,event.clientY)?.closest(nodeSelector);
      const ends = wireDestination(drag,card);
      updateWireHover(ends && G.canConnect(state,...ends) ? card : null);
    } else {
      const dx = point.x-drag.point.x, dy = point.y-drag.point.y;
      if (drag.kind==='pan') {
        state.view.x = drag.initial.x+dx;
        state.view.y = drag.initial.y+dy;
        drag.travel = Math.max(drag.travel,Math.hypot(dx,dy));
        showView(true);
      } else if (Math.abs(dx)+Math.abs(dy)>2 || drag.moved) {
        const node = lookup(drag.id);
        const element = node && renderedCards.get(node.id)?.element;
        // K3: the node was deleted (or undone) mid-drag.
        if (!element) return endPointer({pointerId:drag.pointer},true);
        if (!drag.moved) checkpoint();
        drag.moved = true;
        node.x = drag.initial.x+dx/state.view.scale;
        node.y = drag.initial.y+dy/state.view.scale;
        element.style.left = node.x+'px';
        element.style.top = node.y+'px';
        for (const edge of incidentEdges.get(node.id) || []) positionEdge(edge);
        moveMiniMark(node);
          }
    }
  }

  canvas.addEventListener('pointermove',(event) => {
    if (touches.has(event.pointerId)) {
      touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if (pinch) { movePinch(); return; }
    }
    if (!drag || drag.pointer!==event.pointerId) return;
    if (drag.previewClick) {
      const point = localPoint(event.clientX,event.clientY);
      if (Math.hypot(point.x-drag.point.x,point.y-drag.point.y)<4) return;
      drag.previewClick = false;
      canvas.setPointerCapture(event.pointerId);
      if (!typing(document.activeElement)) canvas.focus({preventScroll:true});
    }
    lastPointer = event;
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      movePointer(lastPointer);
    });
  });

  function finishWire(wire,event) {
    if (!lookup(wire.id)) return;
    const hit = document.elementFromPoint(event.clientX,event.clientY);
    const card = hit?.closest(nodeSelector);
    if (card) {
      const ends = wireDestination(wire,card);
      if (!ends) return;
      const existing = state.edges.length;
      const edge = step(() => G.connect(state,...ends));
      if (state.edges.length===existing) history.discard();
      setSelection('node',edge.target);
      persist();
      toast('已连接 · ' + edge.role);
      return;
    }

    if (!hit || !canvas.contains(hit) || hit.closest('[data-action], #empty, #drop-overlay')) return;
    const point = localPoint(event.clientX,event.clientY);
    if (Math.hypot(point.x-wire.start.x,point.y-wire.start.y) < 8) return;
    const origin = lookup(wire.id);
    const makeText = event.altKey && wire.direction==='out' && (origin?.type==='reference' || origin?.type==='result');
    const world = worldPoint(point);
    if (!makeText) return openWireMenu(wire,event,world);
    const {node} = step(() => G.createAtWireEnd(state,wire.id,wire.direction,world,'text'));
    setSelection('node',node.id);
    persist();
    toast('已新建并连接' + typeInfo[node.type][0] + '节点');
  }

  function endPointer(event,cancelled=false) {
    if (!drag || drag.pointer!==event.pointerId || drag.ending) return;
    const finished = drag;
    finished.ending = true;
    try {
      if (pointerFrame) {
        cancelAnimationFrame(pointerFrame);
        pointerFrame = 0;
        if (!cancelled && finished.kind!=='wire' && lastPointer) movePointer(lastPointer);
      }
    } finally {
      // K3: whatever happens above, the canvas never stays stuck in a drag.
      lastPointer = null;
      drag = null;
      document.body.classList.remove('is-panning');
      try {
        if (finished.kind==='wire') {
          updateWireHover(null);
          drawPendingEdge();
          $('.port.is-source',nodesLayer)?.classList.remove('is-source');
          try { if (!cancelled) finishWire(finished,event); }
          catch (error) { report(error); }
        } else if (finished.kind==='move' && finished.moved) {
          drawEdges();
          drawMini();
                persist();
        } else if (finished.kind==='pan' && finished.touch && !cancelled && finished.travel<6) {
          // F5: a touch that barely moved is a tap on empty canvas: keep the view and clear the selection.
          state.view = {...finished.initial};
          showView();
          setSelection(null,null);
        } else if (finished.kind==='pan' && (state.view.x!==finished.initial.x || state.view.y!==finished.initial.y)) {
          persist();
        }
      } finally {
        if (canvas.hasPointerCapture(finished.pointer)) canvas.releasePointerCapture(finished.pointer);
      }
    }
  }

  canvas.addEventListener('pointerup',(event) => { releaseTouch(event); endPointer(event); });
  canvas.addEventListener('pointerleave',(event) => { if (drag?.previewClick) endPointer(event,true); });
  canvas.addEventListener('pointercancel',(event) => { releaseTouch(event); endPointer(event,true); });
  canvas.addEventListener('lostpointercapture',(event) => { if (!pinch) releaseTouch(event); endPointer(event,true); });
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
      if (event.target.closest('[data-preview]') && canSeeImage(node)) {
        event.preventDefault();
        openImage(node);
      }
      else if (event.target.closest('.node-header')) rename(node);
      return;
    }
    if (event.target.closest('button,[data-action]')) return;
    const point = worldPoint(localPoint(event.clientX,event.clientY));
    const node = step(() => G.addNode(state,'generate',{x:point.x-148,y:point.y-96}));
    setSelection('node',node.id,{openInspector:true});
    persist();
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
    closePopover();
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
    const files = event.dataTransfer.files;
    const node = lookup(event.target.closest(nodeSelector)?.dataset.node);
    if (node?.type === 'text' && files.length === 1 && isTextDocument(files[0])) {
      anchorDocument(node,files[0]).catch(report);
    } else {
      importReferences(files,{point:worldPoint(localPoint(event.clientX,event.clientY))}).catch(report);
    }
  });
  window.addEventListener('dragover',(event) => { if (fileDrag(event)) event.preventDefault(); });
  window.addEventListener('drop',(event) => { if (fileDrag(event)) event.preventDefault(); });
  window.addEventListener('paste',(event) => {
    if (!state || dialog.open) return;
    // F7: pasting text into a field is the field's business, never an asset import.
    if (typing(document.activeElement) && event.clipboardData?.types.includes('text/plain')) return;
    const files = [...(event.clipboardData?.items ?? [])].filter((item) => item.kind==='file').map((item) => item.getAsFile()).filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    importReferences(files).catch(report);
  });

  fileInput.addEventListener('change',() => {
    if (!fileInput.files.length) return;
    importReferences([...fileInput.files],fileTarget).catch(report);
    fileTarget = undefined;
    fileInput.value = '';
  });

  documentInput.addEventListener('change',() => {
    const file = documentInput.files[0];
    const node = lookup(documentTarget);
    documentInput.value = '';
    documentTarget = undefined;
    if (file && node?.type === 'text') anchorDocument(node,file).catch(report);
  });

  let lastNarrow = narrow();
  let lastMode = layoutMode();
  let lastSize = {w:canvas.clientWidth,h:canvas.clientHeight};
  window.addEventListener('resize',() => {
    if (!state) return;
    closePopover();
    if (narrow() !== lastNarrow) {
      lastNarrow = narrow();
      if (lastNarrow) {
        $('#mini').hidden = true;
        $('[data-action="minimap"]').setAttribute('aria-pressed','false');
      }
    }
    let modeChanged = false;
    if (layoutMode()!==lastMode) {
      modeChanged = true;
      lastMode = layoutMode();
      if (lastMode==='side' && selected?.kind==='node' && editableTypes.includes(lookup(selected.id)?.type)) inspectorOpen = true;
      renderDetails();
    }
    if (restoreFit) { requestAnimationFrame(() => fit()); lastSize = {w:canvas.clientWidth,h:canvas.clientHeight}; return; }
    // F1: crossing a layout tier (side / drawer / sheet) refits; within a tier the centre point stays fixed.
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (modeChanged && w && h) {
      lastSize = {w,h};
      fit();
      return;
    }
    if (w && h && (w!==lastSize.w || h!==lastSize.h)) {
      state.view.x += (w-lastSize.w)/2;
      state.view.y += (h-lastSize.h)/2;
      lastSize = {w,h};
    }
    showView();
  });

  async function imageSeed(seed) {
    const refs = seed.references ?? [];
    const hydrated = await Promise.all(refs.map(async (ref) => {
      if (!ref.dataUrl && !ref.url) return {};
      try { return await R.resolveReference(ref); }
      catch (error) { report(error); return {}; }
    }));
    let nextY = 0;
    const sources = refs.map((ref,index) => {
      const image = hydrated[index];
      const node = G.addNode(state,'reference',{...image,name:ref.name || image.name,x:0,y:nextY,example});
      nextY += G.mediaCardSize(node).height + 52;
      return node;
    });
    const generator = G.addNode(state,'generate',{
      name:'图像生成',x:362,y:sources.length>1?Math.max(0,(nextY-52-192)/2):0,
      fields:seed.fields,ratio:seed.ratio,resolution:seed.resolution,customWidth:seed.customWidth,customHeight:seed.customHeight,example,
    });
    sources.forEach((source,index) => G.connect(state,source.id,generator.id,
      G.roles.includes(refs[index].role)?refs[index].role:G.roles[0]));
    if (seed.result) {
      let resultImage;
      try { resultImage = await R.resolveReference(seed.result); } catch (error) { report(error); }
      const output = G.makeResult(state,generator.id);
      if (seed.result.name) G.renameNode(state,output.id,seed.result.name);
      const {dataUrl = '',width = 0,height = 0,media = null} = resultImage ?? {};
      Object.assign(output,{dataUrl,width,height,media,example,status:resultImage?'ready':'waiting',y:generator.y+10});
    }
    return {kind:'node',id:generator.id};
  }

  // F1: re-centre on the saved world point for the current viewport; if the saved view would show
  // none of the nodes (different screen, rotation), fit everything instead.
  function restoreView(saved) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const scale = Math.max(.08,Math.min(4,state.view.scale));
    state.view.scale = scale;
    if ([saved?.w,saved?.h,saved?.cx,saved?.cy].every(Number.isFinite) && saved.w>0 && saved.h>0) {
      state.view.x = w/2 - saved.cx*scale;
      state.view.y = h/2 - saved.cy*scale;
    }
    const bounds = graphBounds();
    if (bounds) {
      // Refit when the screen differs a lot from the one the draft was saved on, or when more than
      // half of the nodes' bounding box would sit outside the visible area.
      const differs = Number.isFinite(saved?.w) && Number.isFinite(saved?.h) && saved.w>0 && saved.h>0 &&
        (Math.abs(w-saved.w)/saved.w>.2 || Math.abs(h-saved.h)/saved.h>.2);
      const left = -state.view.x/scale, top = -state.view.y/scale;
      const right = left + w/scale, bottom = top + h/scale;
      const overlap = Math.max(0,Math.min(right,bounds.x+bounds.w)-Math.max(left,bounds.x)) *
        Math.max(0,Math.min(bottom,bounds.y+bounds.h)-Math.max(top,bounds.y));
      if (differs || overlap < bounds.w*bounds.h/2) return fit(false);
    }
    showView();
  }

  async function start() {
    let seed;
    let key = 'default';
    try { ({key,value:seed} = await R.readSeed()); }
    catch (error) { key=error.seedKey || key; report(error); }
    storage = await R.openStorage(key);
    let saved;
    let interrupted = false;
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
        interrupted = true;
      }
    } else {
      example = key==='default' && !seed;
      const config = seed || (example ? JSON.parse($('#canvas-demo').textContent) : {title:'新工作流',fields:{}});
      state = G.create({title:config.title});
      selected = await imageSeed(config);
    }
    inspectorOpen = Boolean(layoutMode()==='side' && selected?.kind === 'node' && editableTypes.includes(lookup(selected.id)?.type));
    $('#project-name').textContent = state.title;
    $('#demo-badge').hidden = !example;
    updateMode();
    renderGraph();
    renderDetails();
    if (restoreFit) fit();
    else {
      restoreView(saved?.viewport);
      setSaveState('saved','已载入本机草稿');
      if (interrupted) persist();
    }
    lastSize = {w:canvas.clientWidth,h:canvas.clientHeight};
    window.setTimeout(() => { restoreFit = false; },250);
  }

  start().catch((error) => {
    setSaveState('failed','打开失败');
    report(error);
  });
})();
