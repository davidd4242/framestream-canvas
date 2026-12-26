(() => {
  'use strict';
  const G = CanvasGraph;
  const R = CanvasRuntime;
  // 自动重试中 / 已自动重试的结果（只在本页会话里显示）。
  const retryingIds = new Set();
  const autoRetriedIds = new Set();
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icons = {
    plus:'M12 5v14M5 12h14',minus:'M5 12h14',upload:'M12 15V3m-4 4 4-4 4 4M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5',
    close:'m6 6 12 12M18 6 6 18',
    fit:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',upscale:'M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7',help:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9 9a3 3 0 1 1 4.7 2.5c-1 .7-1.7 1.3-1.7 2.5m0 3h.01',
    map:'m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2V6zm6-2v14m6-12v14',network:'M3 5h6v6H3zm12 8h6v6h-6zm-6-5h2a3 3 0 0 1 3 3v2a3 3 0 0 0 1 2',
    image:'M3 5h18v14H3zm0 11 5-5 5 5 3-3 5 5m-6-9h.01',spark:'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zm7 12 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z',
    output:'M3 7h18v13H3zM8 4h8m-9 11 3 3 6-6',copy:'M9 8h11v12H9zM5 16H4V4h11v1',preview:'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    trash:'M4 6h16m-14 0 1 14h10l1-14M9 6V3h6v3m-5 4v6m4-6v6',chevron:'m7 10 5 5 5-5',
    link:'m9 15 6-6M8 17l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 8a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-1 1',
    unlink:'m4 4 16 16M4 13l-1 1a4 4 0 0 0 6 6l3-3m0-10 3-3a4 4 0 0 1 6 6l-1 1',arrow:'M4 12h15m-6-6 6 6-6 6',
    edit:'m5 16-1 4 4-1 11-11-3-3L5 16zm9-9 3 3',download:'M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4',clock:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm0-15v5l3 2',
    document:'M6 3h8l4 4v14H6V3zm8 0v5h4M9 12h6m-6 4h6',scan:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5M8 10h8m-8 4h8',
    search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 3-4.2-4.2',menu:'M4 7h16M4 12h16M4 17h10',share:'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm12 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
    bolt:'M13 2 4 14h7l-1 8 9-12h-7l1-8z',library:'M4 8h16v12H4zM7 8V5h10v3M8 12h8',template:'M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5z',
    history:'M3 12a9 9 0 1 0 3-6.7L3 8m0-4v4h4M12 8v5l3 2',panel:'M4 5h16v14H4zM15 5v14',expand:'M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7',
    route:'M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm14-10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM7 17h6a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h6',
    grid:'M4 4h16v16H4zM4 12h16M12 4v16',play:'M7 4.5v15l12-7.5z',mic:'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm-6-3a6 6 0 0 0 12 0m-6 6v3',
    camera:'M4 7h4l2-2h4l2 2h4v12H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',style:'M12 3a9 9 0 1 0 0 18c1.4 0 2-1 1.5-2-.6-1.2.2-2.5 1.6-2.5H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3zM7.5 12h.01M10 8h.01M15 8h.01',
    arrowup:'M12 19V5m-6 6 6-6 6 6',stop:'M7 7h10v10H7z',check:'m5 12 5 5 9-10',focus:'M4 8V4h4m8 0h4v4m0 8v4h-4M8 20H4v-4M12 9v6M9 12h6',
    chat:'M4 5h16v11H9l-5 4V5z',palette:'M12 3a9 9 0 1 0 0 18c1.4 0 2-1 1.5-2-.6-1.2.2-2.5 1.6-2.5H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z',
    paste:'M9 4h6v3H9zM7 6H5v15h14V6h-2m-8 7h6m-6 4h6',undo:'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',redo:'m15 14 5-5-5-5m5 5H10a6 6 0 0 0 0 12h3',
    folder:'M3 6h7l2 2h9v11H3z',save:'M5 4h12l3 3v13H5zM8 4v5h7V4M8 20v-7h8v7',
    layers:'M12 3 3 8l9 5 9-5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',eyeoff:'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6zM4 4l16 16',retry:'M4 4v6h6M20 20v-6h-6M5.6 15a8 8 0 0 0 13.4 2M18.4 9A8 8 0 0 0 5 7',
    segment:'M9 9h6v6H9zM4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    wand:'m4 20 10-10M13 7l4 4M18 3v4M16 5h4M7 4v3M5.5 5.5h3M20 14v3M18.5 15.5h3',
    brush:'M19 3l2 2-9 9-3-3zM9 12c-3 0-4 2-4 4 0 2-1 3-2 4 4 1 8 0 8-4',
    eraser:'m4 15 9-9 6 6-6 6H7zM9 11l6 6M13 20h8',
    update:'M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5M12 8v5m-2-2 2 2 2-2',
    more:'M5 12h.01M12 12h.01M19 12h.01',grip:'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
    // 重新打光：被照亮的球（左半阴影线）+ 右上三道光线
    relight:'M10 21a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM10 7v14M10 8.5 5.2 13.3M10 12.5l-5.4 5.4M10 16.5l-3.2 3.2M17.5 2.5V5M21 6l-1.8 1.8M22.5 10H20',
    swap:'M7 7h12l-3-3m3 3-3 3M17 17H5l3 3m-3-3 3-3',flip:'M12 3v18M8 7 4 12l4 5M16 7l4 5-4 5',
  };
  const icon = (name) => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (icons[name] || icons.image) + '"></path></svg>';
  document.querySelectorAll('[data-icon]').forEach((item) => { item.innerHTML = icon(item.dataset.icon); });
  const canvas = $('#canvas');
  const stage = $('#stage');
  const nodesLayer = $('#nodes');
  const edgesLayer = $('#edges');
  const labelsLayer = $('#edge-labels');
  const promptBar = $('#prompt-bar');
  const details = $('#prompt-body');
  const sidePanel = $('#side-panel');
  const agentPanel = $('#agent-panel');
  const banner = $('#mode-banner');
  const popover = $('#popover');
  const dialog = $('#dialog');
  const fileInput = $('#file-input');
  const documentInput = $('#document-input');
  const draftInput = $('#draft-input');
  const maskInput = $('#mask-input');
  const referenceFileTypes = fileInput.accept;
  const zoomSlider = $('#zoom-slider');
  const nodeSelector = '.node[data-node]';
  const emptyMediaSelector = '.node-media.is-empty';   // 没有图片的结果 / 参考卡面（整块是「载入」按钮）

  const pins = [['琥珀','#e2b275'],['青玉','#72d2bf'],['雾蓝','#84b4e8'],['淡紫','#bfa1e8'],['珊瑚','#ea929b'],['苔绿','#a1be89']];
  const roleColors = {'角色参考':'#72d2bf','画风参考':'#bfa1e8','构图参考':'#e2b275','动作参考':'#84b4e8','生成结果':'#9aa8b8','图片转文字':'#d2a7e8','文档上下文':'#bfa1e8','识别参考图':'#84b4e8','识别文本':'#c7a5e8','Agent 参考图':'#84b4e8','Agent 上下文':'#a1be89','Agent 输出':'#a1be89','局部重绘':'#72d2bf','图层拆分':'#e6bd72','打光源图':'#f3d67a'};
  const fields = [
    ['subject','主体与总览','主体','描述核心画面，可用 @ 引用已连接的参考图'],
    ['style','画风','画风','例如电影胶片质感、冷青与琥珀色、柔和边缘光'],
    ['expression','表情','表情','例如眉梢微挑、神情自信、直视镜头'],
    ['composition','构图','构图','例如低机位三分构图、浅景深背景虚化'],
    ['action','肢体动作','动作','例如单手插兜、侧身回眸、衣角微扬'],
  ];
  const ratioBoxes = {'1:1':[14,14],'16:9':[18,10],'9:16':[10,18],'4:3':[16,12],'3:4':[12,16],'21:9':[20,9],'custom':[14,14]};
  const resHints = {'1K':'1024px','2K':'1920px','4K':'3840px','8K':'7680px · 放大','16K':'15360px · 放大'};
  const formatTitles = {'png-transparent':'透明 PNG','png-opaque':'不透明 PNG','svg':'SVG'};
  const transparencyTitles = {native:'原生透明 PNG',matte:'本地去底 PNG'};
  const correctionFields = [['saturation','饱和度'],['brightness','明度'],['contrast','对比度']];
  const typeInfo = {reference:['参考图','image','ref'],generate:['图片生成','spark','gen'],result:['结果','output','output'],text:['文本','document','text'],vision:['图像识别','scan','vision'],agent:['Agent','network','agent'],layers:['图层组','layers','layers'],relight:['打光','relight','relight'],restyle:['画风迁移','swap','restyle'],'restyle-proportions':['比例调整','swap','flow-node'],'restyle-flat':['平涂设计图','layers','flow-node']};
  const nodeMenuLabels = {reference:'图片 · 参考图',generate:'图片生成',result:'图片 · 结果',text:'文字节点',vision:'图像识别节点',agent:'Agent 节点',relight:'打光卡片',restyle:'画风迁移卡片','restyle-proportions':'比例调整','restyle-flat':'平涂设计图'};

  const jobsInFlight = new Map();
  const optimizingPrompts = new Set();
  const recognizingNodes = new Set();
  const visionRuns = new Map();
  const agentRuns = new Map();
  const repaintRuns = new Map();
  // 精修（本机 anime-art-coach）：结果节点 id → AbortController。
  const artCoachRuns = new Map();
  // UPdream 任务查询：结果节点 id → {controller}。只查询，从不重新提交。
  const updreamPolls = new Map();
  // 放大到 8K/16K（本机超分）：结果节点 id → AbortController；后端只有一个槽，前端串行排队。
  const upscaleRuns = new Map();
  const upscaleProgressById = new Map();
  let upscaleChain = Promise.resolve();
  // 重新打光：打光卡片 id → 进行中的生成 {controller, resultIds, done, total, phase}
  const relightRuns = new Map();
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
  const maxReferences = 20;
  const gridStep = 24;
  const cardSize = 248;
  const referenceRoles = ['角色参考','构图参考','动作参考'];
  const libraryCategories = ['角色','场景','道具','风格','其他'];
  const cameraOptions = {
    body:['ARRI Alexa 35','ARRI Alexa Mini LF','ARRI Alexa 65','Sony Venice','Sony Venice 2','Sony FX3','RED V-Raptor','RED Komodo 6K','Canon C500 Mark II','Canon C70','Blackmagic URSA','Panavision DXL2','Fujifilm GFX100 II','Hasselblad X2D','Leica M11','Arriflex 435 35mm 胶片','Arriflex 416 16mm 胶片','IMAX 65mm 胶片'],
    lens:['Cooke S4','Cooke S7/i','Cooke Anamorphic/i','Zeiss Supreme Prime','Zeiss Master Prime','Zeiss Super Speed','ARRI Signature Prime','Panavision Primo','Panavision C 系列','Leica Summilux-C','Leica Noctilux','Atlas Orion 变形宽银幕','Hawk V-Lite 变形宽银幕','Angénieux Optimo','Canon K35','Canon CN-E','Sigma Cine FF','Helios 44-2'],
    // 焦段与光圈是无级刻度，这里只列刻度上标数字的位置
    focal:['12mm','16mm','24mm','35mm','50mm','85mm','135mm','200mm'],
    aperture:['f/1','f/1.4','f/2','f/2.8','f/4','f/5.6','f/8','f/11','f/16','f/22'],
  };
  const cameraTitles = {body:'机身',lens:'镜头',focal:'焦段',aperture:'光圈'};
  let dirtySince = 0;
  let state, storage, selected, fileTarget, documentTarget, drag, toastTimer, saveTimer, hoverRef, currentMenu, miniTransform;
  let layerSplit = null, layerDrag = null, layerSel = null, layerCompare = null, layerEditor = null;
  const layerRuns = new Map();
  const compositeCache = new Map();
  const adjustMemory = new Map();
  const layerAttempts = new Map();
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
  let fieldsOpen = false;
  let agentCatalog, agentCatalogRequest, agentCatalogError;
  let saveRevision = 0;
  let savedRevision = 0;
  let writingRevision = 0;
  let pendingEdge, wireHover, pointerFrame, lastPointer;
  // Modes: picking references from the canvas, or picking a picture for focused repainting.
  let refPick = null;
  let focusEdit = null;
  let editingNote = null;
  let snapGrid = false;
  let hideEdges = false;
  let nodeClip = null;
  // 复制节点时同时往系统剪贴板写入这个标记，粘贴时据此判断剪贴板里是不是这次复制的节点。
  let nodeClipToken = null;
  // 框选 / ⇧点选得到的多选（两张及以上时生效；单选仍用 selected）。
  const groupSel = new Set();
  let groupBar = null;
  let marqueeEl = null;
  let panelKind = null;
  let libraryCategory = '全部';
  let librarySearch = '';
  let historySearch = '';
  let libraryItems = null;
  let historyItems = null;
  let panelError = '';
  let agentOpen = false;
  let agentFull = false;
  let agentMessages = [];
  let agentChatRun = null;
  // 侧栏上下文：画布上选中（含多选）的节点；用户点 × 关掉的记在这里。
  const agentContextOff = new Set();
  // 侧栏对话的模型 / 推理强度 / 自动执行（存在本机）。
  const chatSettings = (() => {
    try { return {agentModel:'',agentEffort:'',auto:true,...JSON.parse(localStorage.getItem('canvas-agent-chat') || '{}')}; }
    catch { return {agentModel:'',agentEffort:'',auto:true}; }
  })();
  function saveChatSettings() {
    try { localStorage.setItem('canvas-agent-chat',JSON.stringify(chatSettings)); } catch { /* storage is optional */ }
  }
  let recognition = null;
  let voiceTarget = null;
  const assetUrls = new Map();

  const lookup = (id) => state.nodes.find((node) => node.id === id);
  const localGenerationEndpoint = location.protocol === 'http:' && location.hostname === '127.0.0.1'
    ? new URL('/generate',location.origin).href : '';
  const generationTarget = () => endpoint || localGenerationEndpoint;
  const canSeeImage = (node) => Boolean(node?.dataUrl && /^data:image\/(?!svg)[\w.+-]+[;,]/i.test(node.dataUrl));
  const canRepaint = (node) => canSeeImage(node) && !node.svgSource && !hasVideo(node) && node.status==='ready' && node.width>0 && node.height>0;
  const hasVideo = (node) => node?.media?.kind === 'video' && node.media.blob instanceof Blob;
  const pin = (node) => /^#[\da-f]{6}$/i.test(node.pin) ? node.pin : '#e2b275';
  const narrow = () => matchMedia('(max-width: 720px)').matches;
  // >=1100: the Agent panel takes a column of its own; below that it overlays the canvas.
  const wide = () => matchMedia('(min-width: 1100px)').matches;
  const editableTypes = ['generate','text','vision','agent'];
  const localPoint = (x, y) => { const box = canvas.getBoundingClientRect(); return {x:x-box.left,y:y-box.top}; };
  const worldPoint = ({x,y}) => ({x:(x-state.view.x)/state.view.scale,y:(y-state.view.y)/state.view.scale});
  const visibleHeight = () => Math.max(120,canvas.clientHeight);
  const center = () => worldPoint({x:canvas.clientWidth/2,y:visibleHeight()/2});
  const referenceName = (node) => node.type === 'reference' ? '@' + node.name : node.name;
  const shownRatio = (ratio) => ratio === 'custom' ? '自定义' : ratio;
  const shownSize = (width,height) => width && height ? width + ' × ' + height : '尺寸待定';
  const variantsOf = (node) => Math.max(1,Math.min(4,Math.round(Number(node?.variants)) || 1));
  const hasFn = (owner,name) => typeof owner?.[name] === 'function';
  const modeText = () => endpoint ? '端点' : localGenerationEndpoint ? '本机' : '离线';
  const delay = (ms) => new Promise((done) => setTimeout(done,ms));

  // Upstream nodes feeding a generator, in connection order (prefers the kernel's own helper).
  function referencesOf(generator) {
    if (hasFn(G,'referencesOf')) {
      try { return G.referencesOf(state,generator.id); } catch { /* fall back to the edges below */ }
    }
    return state.edges.filter((edge) => edge.target===generator.id).map((edge) => ({edgeId:edge.id,node:lookup(edge.source),role:edge.role})).filter((item) => item.node);
  }

  // Next free spot to the right of the current content (or the view centre when empty).
  function freeSpot(size = {width:cardSize,height:cardSize}) {
    const base = center();
    let x = base.x - size.width/2, y = base.y - size.height/2;
    const busy = () => state.nodes.some((node) => Math.abs(node.x-x)<size.width+24 && Math.abs(node.y-y)<size.height+24);
    for (let attempt = 0; attempt < 40 && busy(); attempt++) y += size.height + 48;
    return {x,y};
  }
  let lastSize = {w:0,h:0};
  let lastNarrow = false;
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
  function snapshot() { return {state, selected, endpoint, example, viewport:viewportInfo(), updreamForm}; }

  // U4: saved (green) / saving or pending (grey) / failed (red, click to retry).
  const saveButton = $('#save-button');
  function setSaveState(kind,text) {
    const label = $('#save-status');
    if (label.textContent!==text) label.textContent = text;
    if (saveButton.dataset.state!==kind) saveButton.dataset.state = kind;
    saveButton.title = kind==='failed' ? '保存失败，点击立即重试' : text;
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

  // 立即保存并等到真正写进本机，返回是否成功。
  async function savedNow() {
    if (!storage) return true;
    persistNow();
    const revision = saveRevision;
    for (let tries=0;tries<100 && savedRevision<revision;tries++) await new Promise((done) => setTimeout(done,50));
    return savedRevision>=revision;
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

  const jobCovers = (job,id) => job.resultId===id || Boolean(job.resultIds?.includes(id));

  function runIsActive(id) {
    if (repaintRuns.has(id) || artCoachRuns.has(id) || updreamPolls.has(id) || upscaleRuns.has(id) || visionRuns.has(id) || agentRuns.has(id) || layerRuns.has(id) || relightRuns.has(id)) return true;
    for (const run of relightRuns.values()) if (run.resultIds.includes(id)) return true;
    for (const job of jobsInFlight.values()) if (jobCovers(job,id) && !job.offline) return true;
    return false;
  }

  // Background work whose node disappeared is stopped; nodes that say "running"
  // without any request behind them are marked interrupted.
  function settleRuns() {
    for (const [source,job] of jobsInFlight) {
      const ids = job.resultIds || [job.resultId];
      if (ids.some((id) => lookup(id))) continue;
      job.controller.abort();
      jobsInFlight.delete(source);
    }
    for (const runs of [repaintRuns,artCoachRuns,upscaleRuns,visionRuns,agentRuns]) {
      for (const [id,controller] of runs) if (!lookup(id)) { controller.abort(); runs.delete(id); }
    }
    let droppedTask = false;
    if (udPlayer && !lookup(udPlayer.key) && !ud) udStopAudio();
    for (const [id,run] of updreamPolls) if (!lookup(id)) { run.controller.abort(); updreamPolls.delete(id); droppedTask = true; }
    if (droppedTask) toast('已从画布移除 UPdream 节点；云端任务不会因此取消，重做即可继续查询。');
    for (const [id,run] of layerRuns) if (!lookup(id)) { run.controller.abort(); layerRuns.delete(id); }
    for (const [id,run] of relightRuns) if (!lookup(id)) { run.controller.abort(); relightRuns.delete(id); }
    for (const node of state.nodes) {
      if (node.type==='layers') settleLayers(node);
      // UPdream 任务在云端继续跑：节点回来时接着查询，而不是标成中断。
      if (node.updream && node.status==='running' && !runIsActive(node.id) && updreamLocal()) pollUpdream(node);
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
    if (selected && !(selected.kind==='node' ? lookup(selected.id) : state.edges.some((edge) => edge.id===selected.id))) selected = null;
    if (editingNote && !lookup(editingNote)) editingNote = null;
    if (refPick && !lookup(refPick.gen)) exitMode();
    if (layerSplit && !lookup(layerSplit.id)) layerSplit = null;
    $('#project-name').textContent = state.title;
    renderGraph();
    renderBar();
    renderPanel();
    updateBanner();
    persist();
  }

  // Image cards follow the picture's own aspect ratio (fit inside 248 × 440) instead of a fixed square.
  const cardLimit = {w:cardSize,h:440,minW:120,minH:96};
  function cardBox(node) {
    if (!['reference','result'].includes(node.type) || !canSeeImage(node)) return null;
    const width = Number(node.width), height = Number(node.height);
    if (!(width > 0) || !(height > 0)) return null;
    const scale = Math.min(cardLimit.w/width,cardLimit.h/height);
    return {w:Math.max(cardLimit.minW,Math.round(width*scale)),h:Math.max(cardLimit.minH,Math.round(height*scale))};
  }
  function applyCardBox(element,node) {
    const box = cardBox(node);
    const w = box ? box.w + 'px' : '', h = box ? box.h + 'px' : '';
    if (element.style.width!==w) element.style.width = w;
    if (element.style.height!==h) element.style.height = h;
  }

  function dimensionsOf(node) {
    const element = renderedCards.get(node.id)?.element;
    if (element && element.offsetWidth) return {w:element.offsetWidth,h:element.offsetHeight};
    return {w:cardSize,h:cardSize};
  }

  function graphBounds() {
    if (!state.nodes.length) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const node of state.nodes) {
      const {w,h} = dimensionsOf(node);
      left = Math.min(left,node.x);
      top = Math.min(top,node.y - 30);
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
      const padLeft = w < 720 ? 58 : 110;
      const padRight = w < 720 ? 28 : 90;
      const padTop = h < 600 ? 70 : 96;
      const padBottom = h < 600 ? 80 : 118;
      const scale = Math.min(1, Math.max(0.08, Math.min((w - padLeft - padRight) / bounds.w, (h - padTop - padBottom) / bounds.h)));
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
    positionBar();
    positionGroupBar();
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
      label.dataset.action = 'disconnect';
      label.dataset.id = edge.id;
      label.innerHTML = icon('close');
      label.setAttribute('aria-label','断开连线');
      label.title = '断开连线';
      let hideTimer = 0;
      const show = () => { clearTimeout(hideTimer); label.classList.add('show'); };
      const hide = () => { hideTimer = setTimeout(() => label.classList.remove('show'),250); };
      hit.addEventListener('pointerenter',show); hit.addEventListener('pointerleave',hide);
      label.addEventListener('pointerenter',show); label.addEventListener('pointerleave',hide);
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

  function floatTool(name,actionName,label,id,classes='') {
    return '<button type="button" class="float-btn ' + classes + '" data-action="' + actionName + '" data-id="' + esc(id) + '" aria-label="' + label + '" title="' + label + '">' + icon(name) + '</button>';
  }

  // TapNow style floating toolbar: pictures get preview / repaint / download / read text / copy,
  // text nodes get colour / copy / full-screen editing.
  function toolbar(node) {
    const id = node.id;
    let tools = '';
    if (node.type==='text') {
      tools = floatTool('palette','color-menu','文字卡片颜色',id) + floatTool('copy','node-copy','复制',id) + floatTool('expand','edit-note-full','全屏编辑',id);
    } else if (node.type==='reference' || node.type==='result') {
      const image = canSeeImage(node);
      tools = (image ? floatTool('preview','preview','预览',id) : '') +
        (canRepaint(node) ? floatTool('edit','repaint-open','局部重绘',id) + floatTool('grid','image-edit','更多编辑：擦除、扩图、多宫格、切分、拼图',id) : '') +
        (canRelight(node) ? floatTool('relight','relight-open','重新打光（按住 ⌥ 点击总是新建一张）',id) : '') +
        (node.type==='reference' && canRestyle(node) ? floatTool('network','flow-new','画风迁移流程',id) : '') +
        (canRestyle(node) ? floatTool('swap','restyle-new','画风迁移（以此图为目标）',id) : '') +
        (canArtCoach(node) ? floatTool('wand','artcoach-open','精修去 AI 味（本机算法 · 0 次调用）',id) : '') +
        (canUpscale(node) ? floatTool('upscale','upscale-open','放大到 8K / 16K（本机超分 · 0 次调用）',id) : '') +
        (node.updream && node.status!=='ready' && !fineHeld(node) && !updreamPolls.has(id) && updreamLocal() ? floatTool('retry','updream-refresh','查询 UPdream 任务状态（不会重新提交）',id) : '') +
        (node.updream?.resultUrls?.length ? floatTool('link','updream-link','打开 UPdream 结果外链',id) : '') +
        (updreamPictureless(node) && node.status==='ready' ? (node.updream.type==='text' ? floatTool('document','updream-text','存为文本节点',id) : '') + floatTool('download','updream-save','下载',id) : '') +
        (canRecompose(node) ? floatTool('swap','relight-compose',composeToggleLabel(node),id) : '') +
        (image ? floatTool('download','download-result','下载',id) : '') +
        (image ? floatTool('scan','ocr-image','识别文字',id) : '') +
        (canSplitNode(node) ? floatTool('layers','layer-split','图层拆分',id) : '') +
        floatTool('copy','node-copy','复制',id);
    } else if (node.flow && node.type==='layers') {
      tools = floatTool('edit','flow-open','编辑分区',id) + floatTool('copy','node-copy','复制',id);
    } else if (node.type==='layers') {
      tools = floatTool('layers','layer-view','图层视图（双击）',id) +
        (maskKernel() && node.labelMap && !layerRuns.has(node.id) ? floatTool('edit','layer-edit-mask','编辑蒙版',id) : '') + floatTool('copy','node-copy','复制',id);
    } else if (node.type==='relight') {
      tools = (relightRuns.has(id) ? floatTool('stop','relight-cancel','取消打光',id) : floatTool('spark','relight-generate','生成重新打光',id)) + floatTool('copy','node-copy','复制',id);
    } else if (node.type==='restyle') {
      tools = floatTool('expand','restyle-open','打开比例编辑器（双击）',id) + floatTool('copy','node-copy','复制',id);
    } else if (node.type==='generate') {
      tools = floatTool('spark','optimize-prompt','优化提示词',id) + floatTool('copy','node-copy','复制',id);
    } else if (node.type==='vision') {
      tools = floatTool('scan','describe-image','识别图像',id) + floatTool('copy','node-copy','复制',id);
    } else {
      tools = floatTool('edit','edit-agent','编辑 Agent 指令',id) + floatTool('copy','node-copy','复制',id);
    }
    return '<div class="toolbar" aria-label="节点快捷工具">' + tools + '</div>';
  }

  // The "上传" float above an empty picture node.
  function uploadFloat(node) {
    if (node.status==='running' || updreamPictureless(node)) return '';
    if (node.type==='generate') return '<button type="button" class="float-upload" data-action="upload-node" data-id="' + esc(node.id) + '">' + icon('upload') + '上传</button>';
    if ((node.type==='reference' || node.type==='result') && !canSeeImage(node)) {
      return '<button type="button" class="float-upload" data-action="fill" data-id="' + esc(node.id) + '">' + icon('upload') + '上传</button>';
    }
    return '';
  }

  const selectedExtras = (node) => toolbar(node) + uploadFloat(node);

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
    if (node.updream && !canSeeImage(node)) return updreamMedia(node);
    if (canSeeImage(node)) {
      return '<div class="node-media has-image" title="' + (hasVideo(node)?'双击预览视频':'双击查看大图') +
        '" data-preview="true" data-id="' + esc(node.id) + '"><img data-image-node="' + esc(node.id) + '" alt="' + esc(node.name) + '" draggable="false"></div>';
    }
    const status = node.type === 'reference' ? '导入参考素材' : node.status==='running' && retryingIds.has(node.id) ? '第 1 次失败，正在自动重试…' :
      node.status==='running' && upscaleRuns.has(node.id) ? upscaleText(node) :
      ({running:'正在生成…',waiting:'等待载入结果图',error:'生成失败'})[node.status] || '载入结果图';
    return '<button type="button" class="node-media is-empty" data-action="' + (node.status === 'running'?'ignore':'fill') + '" data-id="' + esc(node.id) + '">' + icon(node.status==='running'?'clock':'image') + '<span>' + esc(status) + '</span></button>';
  }

  function port(node,direction) {
    const inputs = {layers:'角色原图输入端口','restyle-proportions':'可见层输入端口','restyle-flat':'比例图输入端口',generate:'参考输入端口',result:'生成结果输入端口',text:'文本输入端口',vision:'图像识别输入端口',agent:'Agent 输入端口',relight:'打光源图输入端口',restyle:'画风迁移输入端口（目标图、风格图 1–4 张）'};
    const outputs = {vision:'识别文本输出端口',agent:'Agent 文本输出端口',relight:'打光结果输出端口',restyle:'比例图输出端口'};
    const label = direction === 'in' ? inputs[node.type] : outputs[node.type] || '输出端口';
    return '<button type="button" class="port ' + direction + '" data-port="' + direction + '" aria-label="' + esc(node.name + ' ' + label) + '" aria-haspopup="menu" title="' +
      (direction==='out' ? '引用该节点生成' : '添加上游') + '（也可拖出连线；聚焦后按 Enter 打开菜单）">' + icon('plus') + '</button>';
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

  function outputButton(node) {
    return button(visionOutput(node) ? 'fit' : 'link','vision-output',visionOutput(node) ? '定位到文本节点' : '输出为文本节点',node.id,'subtle');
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

  // 模型 / 推理强度：节点用自己的设置，侧栏对话用 chatSettings；「自动」时显示解析后的实际值。
  function agentModelOf(target) {
    return agentCatalog?.models.find(({id}) => id===(target.agentModel || agentCatalog.defaultModel));
  }
  function agentModelLabel(target) {
    const model = agentModelOf(target);
    return model ? (model.label || model.id) : (target.agentModel || '自动模型');
  }
  function agentEffortLabel(target) {
    const value = target.agentEffort || agentModelOf(target)?.defaultEffort || '';
    return value ? '推理 ' + (agentEffortTitles[value] || value) : '推理 自动';
  }

  // 旧版服务不带 provider，一律算 Codex。没有模型也没有错误的一组不显示。
  const agentProviders = {codex:'Codex',claude:'Claude'};
  function agentModelGroups() {
    return Object.entries(agentProviders).map(([key,title]) => ({key,title,
      models:(agentCatalog?.models || []).filter((model) => (model.provider || 'codex')===key),
      error:agentCatalog?.providers?.[key]?.available===false ? agentCatalog.providers[key].error || title + ' 暂不可用。' : '',
    })).filter(({models,error}) => models.length || error);
  }
  function agentProviderName(target) {
    const model = agentModelOf(target);
    return model ? agentProviders[model.provider || 'codex'] || 'Agent' : 'Agent';
  }

  function agentMenuHtml(kind,target,id) {
    const retry = menuRow('reload-agent-models','重试加载',{id,mark:'retry'});
    const note = (message) => '<p class="item-note agent-provider-note">' + esc(message) + '</p>';
    const loading = agentCatalog ? [] : [note(agentCatalogError || '正在读取本机 Agent 模型…'),agentCatalogError && retry];
    const model = agentModelOf(target);
    const pick = kind==='model' ? (label,value) => menuRow('set-agent-model',label,{id,value,checked:(target.agentModel || '')===value}) :
      (label,value) => menuRow('set-agent-effort',label,{id,value,checked:(target.agentEffort || '')===value});
    const groups = kind==='model' ?
      [[menuTitle('Agent 模型'),...loading,agentCatalog && pick('自动 · ' + (agentModelOf({})?.label || agentCatalog.defaultModel || '默认'),'')],
        ...(agentCatalog ? agentModelGroups().map(({title,models,error}) => [menuTitle(title),...models.map((item) => pick(item.label || item.id,item.id)),error && note(error),error && retry]) : [])] :
      [[menuTitle('推理强度'),...loading,...(agentCatalog ? [pick('自动 · ' + (agentEffortTitles[model?.defaultEffort] || model?.defaultEffort || '默认'),''),
        ...(model?.efforts || []).map((effort) => pick(agentEffortTitles[effort] || effort,effort))] : [])]];
    return listHtml(groups);
  }

  function agentSettingsTarget(id) {
    return id==='__chat' ? chatSettings : lookup(id);
  }

  function openAgentMenu(anchor,id,kind) {
    const target = agentSettingsTarget(id);
    if (!target) return;
    if (currentMenu?.kind==='agent-' + kind && currentMenu.id===id) return closePopover();
    loadAgentCatalog();
    placeMenu(anchor,agentMenuHtml(kind,target,id),{kind:'agent-' + kind,id,up:true,list:true,title:kind==='model' ? 'Agent 模型' : '推理强度'});
  }

  function setAgentSetting(id,key,value) {
    const target = agentSettingsTarget(id);
    if (!target) return;
    if (id!=='__chat') checkpoint();
    target[key] = value || '';
    if (key==='agentModel' && target.agentEffort && !agentModelOf(target)?.efforts.includes(target.agentEffort)) target.agentEffort = '';
    closePopover();
    if (id==='__chat') { saveChatSettings(); renderAgent(); return; }
    renderGraph();
    renderBar();
    persist();
  }

  // 选中 Agent 节点时，卡片下方的填空栏。
  function agentBarHtml(node) {
    const id = esc(node.id);
    const busy = agentRuns.has(node.id);
    const flag = (key,label,title) => '<button type="button" class="bar-pill toggle-pill' + (node[key]!==false ? ' on' : '') + '" data-action="agent-flag" data-id="' + id +
      '" data-value="' + key + '" aria-pressed="' + (node[key]!==false) + '" title="' + esc(title) + '"><i class="dot"></i><span>' + label + '</span></button>';
    return '<label class="field main-prompt agent-prompt"><textarea aria-label="Agent 指令" data-agent-id="' + id +
        '" placeholder="输入要 Agent 处理的任务，例如：看看画布上的角色，写一段生图提示词（⌘↩ 运行）" spellcheck="false">\n' + esc(node.instruction) + '</textarea></label>' +
      (node.error ? '<p class="item-note agent-error">' + esc(node.error) + '</p>' : '') +
      '<div class="bar-bottom">' +
        '<button type="button" class="bar-pill" data-action="agent-model-menu" data-id="' + id + '" aria-haspopup="menu" title="选择 Agent 模型">' + icon('network') + '<span>' + esc(agentModelLabel(node)) + '</span>' + icon('chevron') + '</button>' +
        '<button type="button" class="bar-pill" data-action="agent-effort-menu" data-id="' + id + '" aria-haspopup="menu" title="推理强度">' + icon('sliders') + '<span>' + esc(agentEffortLabel(node)) + '</span>' + icon('chevron') + '</button><i class="bar-sep"></i>' +
        flag('agentCanvas','读整张画布','没连线也把画布上的节点和缩略图一起发给 Agent') +
        flag('agentOutput','输出到文本','运行完把结果写进下游的文本节点（没有就新建）') +
        '<span class="bar-spacer"></span>' +
        (busy ? '<button type="button" class="send-pill running" data-action="cancel-agent" data-id="' + id + '" aria-label="取消 Agent">' + icon('stop') + '<span>取消</span></button>' :
          '<button type="button" class="send-pill" data-action="run-agent" data-id="' + id + '" aria-label="运行 Agent"><span class="send-mode">运行</span><span class="send-arrow">' + icon('arrowup') + '</span></button>') +
      '</div>';
  }

  function focusAgentBar(node) {
    if (!node) return;
    if (!(selected?.kind==='node' && selected.id===node.id)) setSelection('node',node.id);
    loadAgentCatalog();
    requestAnimationFrame(() => {
      const field = $('textarea[data-agent-id]',details);
      if (!field) return;
      field.focus({preventScroll:true});
      field.setSelectionRange(field.value.length,field.value.length);
    });
  }

  function agentPicker(node) {
    const model = effectiveAgentModel(node);
    const catalog = agentCatalog?.models || [];
    const availableModel = catalog.some(({id}) => id===node.agentModel);
    const automaticModel = agentCatalog?.defaultModel;
    const automaticEffort = model?.defaultEffort;
    const option = (value,label,selectedValue) => '<option value="' + esc(value) + '"' +
      (value===selectedValue?' selected':'') + '>' + esc(label) + '</option>';
    return '<label class="field"><span>Agent 模型</span><select aria-label="Agent 模型" class="form-input" data-agent-setting="agentModel">' +
      option('',automaticModel?'自动 · ' + automaticModel:'自动',node.agentModel) +
      (node.agentModel && !availableModel ? option(node.agentModel,node.agentModel,node.agentModel) : '') +
      agentModelGroups().filter(({models}) => models.length).map(({title,models}) => '<optgroup label="' + title + '">' +
        models.map(({id,label}) => option(id,label || id,node.agentModel)).join('') + '</optgroup>').join('') + '</select></label>' +
      '<label class="field"><span>推理强度</span><select aria-label="推理强度" class="form-input" data-agent-setting="agentEffort">' +
      option('',automaticEffort?'自动 · ' + (agentEffortTitles[automaticEffort] || automaticEffort):'自动',node.agentEffort) +
      (node.agentEffort && !model?.efforts.includes(node.agentEffort) ? option(node.agentEffort,node.agentEffort,node.agentEffort) : '') +
      (model?.efforts || []).map((effort) => option(effort,agentEffortTitles[effort] || effort,node.agentEffort)).join('') + '</select></label>' +
      (agentCatalogError ? '<p class="item-note">' + esc(agentCatalogError) + '</p>' + button(null,'reload-agent-models','重试加载') : '');
  }

  function refreshAgentPicker() {
    const node = lookup($('[data-agent-id]',dialog)?.dataset.agentId);
    const picker = $('#agent-picker',dialog);
    if (dialog.open && node?.type==='agent' && picker) picker.innerHTML = agentPicker(node);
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
      agentCatalogError = error.message || '无法读取 Agent 模型列表。';
    }).finally(() => {
      agentCatalogRequest = null;
      refreshAgentPicker();
      if (['agent-model','agent-effort'].includes(currentMenu?.kind)) {
        const target = agentSettingsTarget(currentMenu.id);
        if (target) popover.innerHTML = agentMenuHtml(currentMenu.kind.slice(6),target,currentMenu.id);
      }
      if (state) { renderGraph(); if (lookup(selected?.id)?.type==='agent' && !$('textarea[data-agent-id]:focus',details)) renderBar(); }
      if (agentOpen) renderAgentTools();
    });
  }

  function visionStatus(node) {
    if (visionRuns.has(node.id)) return '识别中…';
    if (node.status==='error') return node.error;
    const sources = G.visionSources(state,node.id);
    return sources.length ? sources.map((source) => '@' + source.name).join('、') : '连接参考图或结果图';
  }

  // Cards scroll their full text; only a pathological amount is cut so the DOM stays light.
  const cardTextLimit = 20000;
  function cardText(text,hint) {
    return text.length>cardTextLimit ? esc(text.slice(0,cardTextLimit)) + '<span class="placeholder">\n…（卡片仅显示前 ' + cardTextLimit + ' 字，' + hint + '）</span>' : esc(text);
  }

  function visionOutput(node) { return G.visionTextOutput(state,node.id); }

  function notePreview(node) {
    const text = G.textContent(state,node.id);
    return text ? cardText(text,'双击进入编辑查看全文') : '<span class="placeholder">双击开始编辑</span>';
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
    return node.fields.subject ? formatMentions(node.fields.subject.slice(0,700),bindings) : '';
  }

  const formatShort = {'png-transparent':'透明 PNG','png-opaque':'PNG','svg':'SVG'};

  // The card only shows a read-only summary of the output settings.
  function paramSummary(node) {
    return [shownRatio(node.ratio),node.resolution,formatShort[node.outputFormat]].filter(Boolean).join(' · ');
  }

  function nodeVisualKey(node) {
    const common = [node.name,node.type,node.pin,node.mark || '',node.color || ''];
    if (node.flow) return common.concat(flowVisualKey(node));
    if (node.type==='generate') {
      return common.concat(node.fields.subject,node.ratio,node.resolution,node.outputFormat,variantsOf(node),
        promptBindings(node).flatMap(({id,name,role}) => [id,name,role]));
    }
    if (node.type==='text') return common.concat(G.textContent(state,node.id),node.document?.name,Boolean(node.document),editingNote===node.id);
    if (node.type==='vision') return common.concat(visionStatus(node),node.text,visionRuns.has(node.id),visionOutput(node)?.id || '');
    if (node.type==='agent') return common.concat(node.instruction,node.agentModel,node.agentEffort,node.text,node.error,agentRuns.has(node.id),Boolean(agentCatalog));
    if (node.type==='layers') {
      return common.concat(node.width,node.height,node.stage || '',layerRuns.get(node.id)?.kind || '',layerCompare?.id===node.id && layerCompare.before,
        layerList(node).flatMap((layer) => [layer.id,layer.name,layer.status,layerVisible(layer),layer.dataUrl ? layer.dataUrl.length : 0,layer.rawDataUrl ? layer.rawDataUrl.length : 0,layer.error || '',layer.attempts || 0,layer.alignmentWarning || '']));
    }
    if (node.type==='relight') {
      const source = G.relightSource(state,node.id);
      return common.concat(source?.id || '',source?.name || '',relightRunText(node),relightRuns.has(node.id));
    }
    if (node.type==='restyle') {
      const {target,style,styles} = G.restyleSources(state,node.id);
      return common.concat(target?.id || '',target?.name || '',target?.dataUrl?.length || 0,style?.id || '',style?.name || '',style?.dataUrl?.length || 0,
        styles.map((item) => item.id + ':' + (item.dataUrl?.length || 0)).join(','),JSON.stringify([node.restyle?.strength,node.restyle?.preset,node.restyle?.ratioFrom]));
    }
    return common.concat(layerSplit?.id===node.id,node.dataUrl,node.width,node.height,node.status,node.error,Boolean(node.job),node.example,Boolean(node.svgSource),Boolean(node.repaint),node.artCoach?.strength ?? '',node.artCoach?.version || '',
      node.artCoach?.mode || '',node.artCoach?.summary ? JSON.stringify(node.artCoach.summary) : '',
      node.updream ? updreamMeta(node) : '',udPlayer?.key===node.id,udAudioNode(node),node.updream?.resultUrls?.length || 0,updreamPolls.has(node.id),
      node.original?.id || '',node.upscale?.width || 0,upscaleRuns.has(node.id) ? upscaleText(node) : '',
      node.media?.kind,node.media?.format,hasVideo(node),resultRunLabel(node),runIsActive(node.id),node.relightCheck?.mode || '',node.relightCheck?.drift ?? '',Boolean(node.rawDataUrl));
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
    if (node.upscale && upscaleSource(node)) return node.status==='error' && localGenerationEndpoint && !upscaleRuns.has(node.id) ? '重试放大' : '';
    if (node.updream) {
      if (node.status==='ready' && udAudioType(node.updream.type) && !udAudioNode(node) && updreamLocal() && !updreamPolls.has(node.id)) return '重新载入';
      if (updreamPolls.has(node.id) || !updreamLocal() || node.status==='ready') return '';
      if (fineHeld(node)) return '继续出黑底图 · ' + node.updream.fine.limit + ' 积分';
      return node.status==='error' ? (G.updreamPhase(node.updream.taskStatus)==='done' ? '重新载入' : '重新查询') : '查询状态';
    }
    if (node.artCoach) return node.status==='error' && localGenerationEndpoint && !artCoachRuns.has(node.id) ? (isSpillRepair(node) ? '重试修复' : '重试精修') : '';
    // 打光结果的上游是打光卡片（不是生图节点）：失败后只能按冻结的打光任务重试，且只走本机 /relight。
    if (isRelightResult(node)) return node.status==='error' && node.job?.type==='relight' && relightReady() && resultSource(node)?.type==='relight' ? '重试打光' : '';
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
    nodeElement.className = 'node ' + type + (node.type==='vision' && node.text?' has-result':'') + (node.type==='relight' && relightRuns.has(node.id)?' is-running':'') + (active?' selected':'') + (hoverRef===node.id?' mentioned':'');
    nodeElement.classList.toggle('is-restyle-flow',Boolean(node.flow));
    nodeElement.tabIndex = 0;
    nodeElement.style.cssText = 'left:' + node.x + 'px;top:' + node.y + 'px;--pin:' + pin(node) + (node.type==='text' && node.color ? ';--note-color:' + node.color : '');
    applyCardBox(nodeElement,node);

    let content;
    let cardClass = '';
    if (node.flow && node.type!=='reference') {
      content = flowCard(node);
    } else if (node.type === 'generate') {
      content = '<div class="gen-body"><span class="empty-mark">' + icon('image') + '</span></div>';
    } else if (node.type === 'vision') {
      content = '<div class="note-body"><p class="item-note vision-status">' + esc(visionStatus(node)) + '</p>' +
        '<div class="gen-brief note-preview note-scroll vision-result" aria-label="识别结果">' + (node.text ? cardText(node.text,'双击查看全文') :
          '<span class="placeholder">' + (visionRuns.has(node.id) ? '识别中…' : '识别画面内容，结果直接显示在卡片中') + '</span>') + '</div>' +
        '<div class="note-actions">' + describeButton(node) + (node.text ? outputButton(node) : '') + '</div></div>';
    } else if (node.type === 'text') {
      const editing = editingNote===node.id;
      content = '<div class="note-body">' +
        (editing ? '<textarea class="note-editor in-card" data-note-id="' + id + '" placeholder="输入文字，或连接识别结果" aria-label="文本内容">\n' + esc(node.text) + '</textarea>' :
          '<div class="gen-brief note-preview note-scroll" data-id="' + id + '" aria-label="文本内容">' + notePreview(node) + '</div>') +
        (node.document ? '<div class="note-attachment" title="' + esc(node.document.name) + '">' + icon('document') + '<span>' + esc(node.document.name) + '</span></div>' : '') + '</div>';
    } else if (node.type==='agent') {
      const setting = agentModelLabel(node) + ' · ' + agentEffortLabel(node);
      content = '<div class="note-body"><p class="item-note vision-status">' + esc(setting) + '</p>' +
        '<button type="button" class="gen-brief note-preview agent-instruction" data-action="edit-agent" data-id="' + id + '" aria-label="编辑 Agent 指令">' + agentInstruction(node) + '</button>' +
        (node.error || node.text ? '<div class="agent-output note-scroll' + (node.error ? ' is-error' : '') + '" aria-label="Agent 输出">' + cardText(node.error || node.text,'连到文本节点查看全文') + '</div>' : '') +
        '<div class="note-actions">' + agentButton(node) + '</div></div>';
    } else if (node.type==='layers') {
      content = layersCard(node);
    } else if (node.type==='relight') {
      content = relightCardHtml(node);
    } else if (node.type==='restyle') {
      content = restyleCardHtml(node);
    } else {
      const failure = node.status==='error' ? (node.error || '生成失败').split('\n')[0] : '';
      const meta = node.updream ? updreamMeta(node) : failure ? '失败：' + failure : node.status === 'running' ? (upscaleRuns.has(node.id) ? upscaleText(node) : retryingIds.has(node.id) ? '自动重试中' : isSpillRepair(node) ? '串色修复中' : '生成中') :
        node.original ? shownSize(node.original.width,node.original.height) + ' · 原图在本机' :
        isSpillRepair(node) && node.artCoach.summary ? spillSummaryText(node.artCoach,true) :
        shownSize(node.width,node.height) + (autoRetriedIds.has(node.id) ? ' · 已自动重试' : '');
      const runLabel = resultRunLabel(node);
      let footBtn = '';
      if (runLabel) {
        footBtn = '<button type="button" data-action="retry" data-id="' + id + '">' + icon(node.updream ? 'retry' : 'spark') + runLabel + '</button>';
      } else if (node.status==='running' && runIsActive(node.id)) {
        footBtn = '<button type="button" data-action="cancel-run" data-id="' + id + '">' + icon('close') + (updreamPolls.has(node.id) ? '停止查询' : '取消') + '</button>';
      } else if (updreamPictureless(node) && node.status==='ready') {
        const text = node.updream.type==='text';
        footBtn = '<button type="button" data-action="' + (text ? 'updream-text' : 'updream-play') + '" data-id="' + id + '">' + icon(text ? 'document' : udPlayer?.key===node.id ? 'stop' : 'play') + (text ? '存为文本节点' : udPlayer?.key===node.id ? '停止' : '播放') + '</button>';
      } else if (node.status!=='running') {
        const handoff = node.type==='result' && node.job && node.job.type!=='relight' && !canSeeImage(node);
        const action = handoff ? 'handoff' : canSeeImage(node) ? 'preview' : 'fill';
        const text = handoff ? '交接指令' : hasVideo(node) ? '选帧' : canSeeImage(node) ? '预览' : '载入';
        footBtn = '<button type="button" data-action="' + action + '" data-id="' + id + '">' +
          icon(handoff ? 'copy' : canSeeImage(node) ? 'preview' : 'upload') + text + '</button>';
      }
      const alwaysShown = failure || node.status==='running' || runLabel || (isSpillRepair(node) && node.artCoach.summary?.changed===0) ? ' persist' : '';
      content = (layerSplit?.id===node.id ? '<div class="split-pending"><span>待拆分图片</span></div>' : '') + relightBadge(node) + spillBadge(node) + media(node) + '<footer class="node-foot' + (failure?' has-error':'') + alwaysShown + '"><span' + (failure ? ' class="node-error" title="' + esc(node.error) + '"' : '') + '>' + esc(meta) + '</span>' + footBtn + '</footer>';
    }

    nodeElement.innerHTML =
      '<header class="node-header" data-role="node-header">' +
        '<span class="node-icon">' + icon(mark) + '</span>' +
        '<strong class="node-title" title="' + esc(referenceName(node)) + '">' + esc(referenceName(node)) + '</strong>' +
      '</header>' +
      '<div class="node-card' + cardClass + '">' + content + '</div>' +
      (node.mark ? '<span class="mark-badge ' + (node.mark==='ok' ? 'ok' : 'ng') + '" title="' + (node.mark==='ok' ? '已标为 OK' : '已标为 NG') + '">' + icon(node.mark==='ok' ? 'check' : 'close') + '</span>' : '') +
      (node.type!=='reference' && (node.type!=='layers' || node.flow)?port(node,'in'):'') +
      ((node.type==='result' && !canSeeImage(node)) || (node.type==='layers' && !node.flow)?'':port(node,'out')) +
      (active?selectedExtras(node):'');
    loadCardImages(nodeElement);
    return nodeElement;
  }

  // Top / bottom fade hints on scrollable card text (scrollbars are hidden).
  function syncFade(box) {
    const max = box.scrollHeight-box.clientHeight;
    box.style.setProperty('--fade-top',max>1 && box.scrollTop>1 ? '22px' : '0px');
    box.style.setProperty('--fade-bottom',max>1 && box.scrollTop<max-1 ? '22px' : '0px');
  }
  function syncFades(root) { for (const box of root.querySelectorAll('.note-scroll')) syncFade(box); }
  canvas.addEventListener('scroll',(event) => { if (event.target.classList?.contains('note-scroll')) syncFade(event.target); },true);

  function renderGraph() {
    if (!state) return;
    for (const id of groupSel) if (!lookup(id)) groupSel.delete(id);
    if (groupSel.size<2) groupSel.clear();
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
        syncFades(element);
        if (node.type==='layers') paintComposite(node);
        if (editingNote===node.id && node.type==='text') {
          const field = $('textarea[data-note-id]',element);
          if (field && !field.dataset.focused) { field.dataset.focused = '1'; requestAnimationFrame(() => { field.focus({preventScroll:true}); field.setSelectionRange(field.value.length,field.value.length); }); }
        }
      } else {
        const {element} = view;
        if (view.active!==active) {
          element.classList.toggle('selected',active);
          $('.toolbar',element)?.remove();
          $('.float-upload',element)?.remove();
          if (active) element.insertAdjacentHTML('beforeend',selectedExtras(node));
          view.active = active;
        }
        element.classList.toggle('mentioned',hoverRef===node.id);
        if (element.style.left!==node.x+'px') element.style.left = node.x+'px';
        if (element.style.top!==node.y+'px') element.style.top = node.y+'px';
        applyCardBox(element,node);
      }
      renderedCards.get(node.id)?.element.classList.toggle('group-selected',groupSel.has(node.id));
    }
    for (const [id,view] of renderedCards) if (!live.has(id)) {
      view.element.remove();
      renderedCards.delete(id);
    }
    R.prunePreviewImages(liveImages());
    for (const id of compositeCache.keys()) if (!live.has(id)) compositeCache.delete(id);
    queueRelightThumbs();
    $('#graph-count').textContent = state.nodes.length + ' 节点 · ' + state.edges.length + ' 连线';
    $('#empty').hidden = Boolean(state.nodes.length);
    drawEdges();
    drawMini();
    positionBar();
    positionGroupBar();
    renderAgentContext();
  }

  function customSize(node) {
    if (node.ratio!=='custom') return '';
    const input = (key,label) => '<label class="field"><span>' + label + '</span><input type="number" min="1" step="1" data-setting="' + key + '" data-id="' +
      esc(node.id) + '" value="' + esc(node[key]) + '"></label>';
    return '<div class="custom-size">' + input('customWidth','宽度 px') + '<span aria-hidden="true">×</span>' + input('customHeight','高度 px') + '</div>';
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

  function optimizeButton(node) {
    const busy = optimizingPrompts.has(node.id);
    const label = '优化提示词';
    return '<button type="button" class="bar-icon optimize-button" data-action="optimize-prompt" data-id="' + esc(node.id) +
      '" aria-label="优化提示词" title="优化提示词"' + (busy ? ' disabled' : '') + '>' + icon('spark') +
      '<span class="optimize-label sr-only" data-idle-label="' + label + '">' + (busy ? '优化中…' : label) + '</span></button>';
  }

  function promptEditor(node,[key,label,,hint],main=false) {
    return '<label class="field ' + key + (main?' main-prompt':'') + '">' + (main ? '' : '<span>' + esc(label) + '</span>') +
      '<textarea aria-label="' + esc(label) + '" data-field="' + key + '" data-id="' + esc(node.id) + '" placeholder="' + esc(main ? '描述任何你想要生成的内容' : hint) +
      '" spellcheck="false">\n' + esc(node.fields[key]) + '</textarea></label>';
  }

  // ---- camera control: only splices wording into the 构图 field ----
  const cameraPattern = /(?:^|；)(shot on [^；]*)$/;
  function cameraOf(node) {
    const found = cameraPattern.exec(node.fields.composition || '');
    if (!found) return null;
    const parts = found[1].replace(/^shot on /,'').split(', ');
    return {
      body:parts[0]==='cinema camera' ? '' : parts[0],
      lens:(parts.find((part) => / lens$/.test(part)) || '').replace(/ lens$/,''),
      focal:parts.find((part) => /^[\d.]+mm$/.test(part)) || '',
      aperture:parts.find((part) => /^f\/[\d.]+$/.test(part)) || '',
    };
  }

  function cameraSentence(camera) {
    if (!camera || !(camera.body || camera.lens || camera.focal || camera.aperture)) return '';
    return ['shot on ' + (camera.body || 'cinema camera'),camera.lens && camera.lens + ' lens',camera.focal,camera.aperture].filter(Boolean).join(', ');
  }

  function cameraLabel(camera) {
    const short = (text) => text.length>10 ? text.slice(0,9) + '…' : text;
    return short([camera?.body,camera?.focal,camera?.aperture].filter(Boolean).join(' ') || camera?.lens || '');
  }

  function setCamera(node,camera) {
    // 滚轮在一次弹层会话里连续改动，合并成一个撤销步骤
    checkpoint('camera:' + node.id);
    const text = node.fields.composition || '';
    const found = cameraPattern.exec(text);
    const base = (found ? text.slice(0,found.index) : text).trimEnd();
    const sentence = cameraSentence(camera);
    node.fields.composition = sentence ? (base ? base + '；' + sentence : sentence) : base;
    queueInputPreview(node);
    persist();
  }

  // ---- 可复用的滚轮选择器：竖向 picker，每项 32px，居中项即选中值 ----
  // options: [{value,label}]；onChange 在滚动停止后触发（scrollend，不支持则 120ms 防抖）。
  const wheelItemHeight = 32;
  function moveCameraColumn(from,by) {
    const columns = [...(from.closest('.wheel-row')?.querySelectorAll('.wheel,.dial-track') || [])];
    columns[Math.max(0,Math.min(columns.length-1,columns.indexOf(from)+by))]?.focus({preventScroll:true});
  }
  function wheelPicker(options,value,onChange,{label = ''} = {}) {
    const root = document.createElement('div');
    root.className = 'wheel';
    root.tabIndex = 0;
    root.setAttribute('role','listbox');
    if (label) root.setAttribute('aria-label',label);
    root.innerHTML = options.map((option,index) => '<div class="wheel-item" role="option" data-index="' + index + '" data-value="' + esc(option.value) + '" title="' + esc(option.label) + '">' + esc(option.label) + '</div>').join('');
    const items = [...root.children];
    let current = Math.max(0,options.findIndex((option) => option.value===value));
    let timer = 0, accumulated = 0, dragging = null, suppress = false;
    const indexAt = () => Math.max(0,Math.min(options.length-1,Math.round(root.scrollTop/wheelItemHeight)));
    const mark = (index) => items.forEach((item,at) => {
      const distance = Math.min(3,Math.abs(at-index));
      item.dataset.d = String(distance);
      item.setAttribute('aria-selected',String(at===index));
    });
    const settle = () => {
      clearTimeout(timer);
      timer = 0;
      const index = indexAt();
      mark(index);
      if (index!==current) {
        current = index;
        onChange(options[index].value,index);
      }
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(settle,120); };
    const goto = (index,smooth = true) => {
      index = Math.max(0,Math.min(options.length-1,index));
      root.scrollTo({top:index*wheelItemHeight,behavior:smooth ? 'smooth' : 'auto'});
      if (!smooth) mark(index);
      later();
    };
    root.addEventListener('scroll',() => { mark(indexAt()); later(); },{passive:true});
    if ('onscrollend' in root) root.addEventListener('scrollend',() => { if (!dragging) settle(); });
    root.addEventListener('wheel',(event) => {
      event.preventDefault();
      const unit = event.deltaMode===1 ? 40 : event.deltaMode===2 ? 400 : 1;
      accumulated += event.deltaY*unit;
      if (Math.abs(accumulated)<50) return;
      const direction = accumulated>0 ? 1 : -1;
      accumulated = 0;
      goto(indexAt()+direction);
    },{passive:false});
    root.addEventListener('keydown',(event) => {
      if (event.key==='ArrowDown' || event.key==='ArrowUp') goto(indexAt() + (event.key==='ArrowDown' ? 1 : -1));
      else if (event.key==='Home') goto(0);
      else if (event.key==='End') goto(options.length-1);
      else if (event.key==='ArrowRight' || event.key==='ArrowLeft') moveCameraColumn(root,event.key==='ArrowRight' ? 1 : -1);
      else return;
      event.preventDefault();
    });
    // 鼠标拖动列滚动；触屏交给原生滑动
    root.addEventListener('pointerdown',(event) => {
      if (event.pointerType==='touch' || event.button!==0) return;
      dragging = {y:event.clientY,top:root.scrollTop,moved:false,id:event.pointerId};
    });
    root.addEventListener('pointermove',(event) => {
      if (!dragging || dragging.id!==event.pointerId) return;
      const delta = event.clientY-dragging.y;
      if (!dragging.moved && Math.abs(delta)<4) return;
      if (!dragging.moved) { dragging.moved = true; root.classList.add('dragging'); root.setPointerCapture(event.pointerId); }
      root.scrollTop = dragging.top - delta;
    });
    const release = (event) => {
      if (!dragging || dragging.id!==event.pointerId) return;
      const moved = dragging.moved;
      dragging = null;
      root.classList.remove('dragging');
      if (moved) { suppress = true; setTimeout(() => { suppress = false; },0); goto(indexAt()); }
    };
    root.addEventListener('pointerup',release);
    root.addEventListener('pointercancel',release);
    root.addEventListener('click',(event) => {
      const item = event.target.closest('.wheel-item');
      if (item && !suppress) goto(Number(item.dataset.index));
    });
    return {
      element:root,
      get value() { return options[current]?.value; },
      sync() { root.scrollTop = current*wheelItemHeight; mark(current); },
      set(next) { const index = Math.max(0,options.findIndex((option) => option.value===next)); current = index; goto(index,false); },
    };
  }

  // ---- 无级刻度滑轮：和旁边的滚轮一样竖向，越往下数值越大；当前值固定在中间，拖动、滚轮、方向键都能连续调 ----
  const cameraScales = {
    focal:{min:12,max:200,rest:40,gap:200,
      at:Math.log,from:Math.exp,round:Math.round,step:() => 1,text:(value) => value + 'mm',mark:(text) => text.replace('mm',''),
      ticks() { const out = []; for (let v=12; v<=200; v += v<40 ? 1 : v<80 ? 2 : 5) out.push(v); return out; }},
    aperture:{min:1,max:22,rest:4,gap:62,
      at:(value) => 2*Math.log2(value),from:(value) => 2**(value/2),round:(value) => value<10 ? Math.round(value*10)/10 : Math.round(value*2)/2,
      step:(value) => value<10 ? 0.1 : 0.5,text:(value) => 'f/' + value,mark:(text) => text.replace('f/',''),
      // 每 1/3 档一条刻度
      ticks() { return Array.from({length:27},(_,at) => 2**(at/6)); }},
  };
  function dialPicker(key,value,onChange) {
    const scale = cameraScales[key], root = document.createElement('div'), low = scale.at(scale.min), high = scale.at(scale.max);
    const place = (number) => (scale.at(number)-low)*scale.gap;
    const width = place(scale.max);
    const marks = cameraOptions[key].map((text) => ({text:scale.mark(text),value:Number(/[\d.]+/.exec(text)[0])}));
    root.className = 'dial';
    root.dataset.key = key;
    root.innerHTML = '<div class="dial-head"><span class="wheel-title">' + cameraTitles[key] + '</span><button type="button" class="dial-clear" aria-label="清除' + cameraTitles[key] + '" title="不指定">' + icon('close') + '</button></div>' +
      '<div class="dial-track" role="slider" tabindex="0" aria-label="' + cameraTitles[key] + '" aria-valuemin="' + scale.min + '" aria-valuemax="' + scale.max + '" aria-orientation="vertical"><div class="dial-strip" style="height:' + width.toFixed(1) + 'px">' +
      scale.ticks().filter((tick) => !marks.some((mark) => Math.abs(place(mark.value)-place(tick))<3)).map((tick) => '<i style="top:' + place(tick).toFixed(1) + 'px"></i>').join('') +
      marks.map((mark) => '<b style="top:' + place(mark.value).toFixed(1) + 'px"><span>' + mark.text + '</span></b>').join('') + '</div><output></output></div>';
    const track = $('.dial-track',root), strip = $('.dial-strip',root), output = $('output',root), clear = $('.dial-clear',root), labels = [...root.querySelectorAll('.dial-strip b span')];
    let current = 0, offset = 0, frame = 0, timer = 0, drag = null;
    const paint = () => {
      strip.style.transform = 'translateY(' + (-offset).toFixed(2) + 'px)';
      // 靠近中间的标数让位给当前值
      labels.forEach((label,at) => { label.style.opacity = Math.max(0,Math.min(1,(Math.abs(place(marks[at].value)-offset)-16)/10)); });
      root.classList.toggle('unset',!current);
      output.textContent = current ? scale.text(current) : '不指定';
      clear.hidden = !current;
      track.setAttribute('aria-valuenow',current || scale.rest);
      track.setAttribute('aria-valuetext',output.textContent);
    };
    const settle = () => { clearTimeout(timer); timer = setTimeout(() => onChange(current ? scale.text(current) : '',true),140); };
    // 刻度带停在任意位置，数值取最接近的 1mm / 0.1 档
    const moveTo = (next) => {
      offset = Math.max(0,Math.min(width,next));
      const value = Math.max(scale.min,Math.min(scale.max,scale.round(scale.from(low + offset/scale.gap))));
      const changed = value!==current;
      current = value;
      paint();
      if (changed) onChange(scale.text(value),false);
      settle();
    };
    const setValue = (value) => moveTo(place(Math.max(scale.min,Math.min(scale.max,scale.round(value)))));
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const glide = (target) => {
      stop();
      if (still()) return setValue(target);
      const from = offset, to = place(target), start = performance.now();
      const step = (time) => {
        const t = Math.min(1,Math.max(0,(time-start)/220));
        if (!root.isConnected) return;
        if (t===1) return setValue(target);
        moveTo(from + (to-from)*(1-Math.pow(1-t,3)));
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    const coast = (speed) => {
      let last = performance.now();
      const step = (time) => {
        const passed = Math.min(40,Math.max(0,time-last)); last = time;
        speed *= Math.exp(-passed/140);
        if (!root.isConnected || Math.abs(speed)<0.03 || offset<=0 && speed<0 || offset>=width && speed>0) return;
        moveTo(offset + speed*passed);
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    track.addEventListener('wheel',(event) => {
      event.preventDefault();
      stop();
      const unit = event.deltaMode===1 ? 40 : event.deltaMode===2 ? 400 : 1;
      const delta = Math.abs(event.deltaX)>Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      moveTo(offset + Math.max(-60,Math.min(60,delta*unit*0.2)));
    },{passive:false});
    track.addEventListener('pointerdown',(event) => {
      if (event.button!==0) return;
      stop();
      drag = {id:event.pointerId,y:event.clientY,offset,moved:false,trail:[[event.timeStamp,event.clientY]]};
      track.setPointerCapture(event.pointerId);
    });
    track.addEventListener('pointermove',(event) => {
      if (drag?.id!==event.pointerId) return;
      const delta = event.clientY-drag.y;
      if (!drag.moved && Math.abs(delta)<3) return;
      drag.moved = true;
      track.classList.add('dragging');
      drag.trail = [...drag.trail.filter(([time]) => event.timeStamp-time<80),[event.timeStamp,event.clientY]];
      moveTo(drag.offset-delta);
    });
    const release = (event) => {
      if (drag?.id!==event.pointerId) return;
      const {moved,trail} = drag;
      drag = null;
      track.classList.remove('dragging');
      if (event.type!=='pointerup') return;
      if (!moved) {
        // 点刻度：滑到点的位置；靠近标数字的刻度时对准它
        const box = track.getBoundingClientRect(), hit = offset + event.clientY-box.top-box.height/2;
        const near = marks.find((mark) => Math.abs(place(mark.value)-hit)<12);
        return glide(near ? near.value : Math.max(scale.min,Math.min(scale.max,scale.round(scale.from(low + Math.max(0,Math.min(width,hit))/scale.gap)))));
      }
      const [time,y] = trail[0], passed = event.timeStamp-time;
      const speed = passed>0 && event.timeStamp-trail.at(-1)[0]<50 ? -(event.clientY-y)/passed : 0;
      // 惯性封顶，快速一甩也只多走一小段，不会冲过想要的数值
      if (Math.abs(speed)>0.2 && !still()) coast(Math.max(-0.5,Math.min(0.5,speed)));
    };
    track.addEventListener('pointerup',release);
    track.addEventListener('pointercancel',release);
    track.addEventListener('keydown',(event) => {
      const now = current || scale.rest, up = event.key==='ArrowDown', down = event.key==='ArrowUp';
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (up || down) { stop(); setValue(now + (up ? 1 : -1)*scale.step(down ? now-0.01 : now)); }
      else if (event.key==='ArrowLeft' || event.key==='ArrowRight') moveCameraColumn(track,event.key==='ArrowRight' ? 1 : -1);
      else if (event.key==='PageDown') { stop(); setValue((marks.find((mark) => mark.value>now) || marks.at(-1)).value); }
      else if (event.key==='PageUp') { stop(); setValue((marks.findLast((mark) => mark.value<now) || marks[0]).value); }
      else if (event.key==='Home') { stop(); setValue(scale.min); }
      else if (event.key==='End') { stop(); setValue(scale.max); }
      else if (event.key==='Delete' || event.key==='Backspace') { api.set(''); onChange('',true); }
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    clear.addEventListener('click',() => { api.set(''); onChange('',true); track.focus({preventScroll:true}); });
    const api = {
      element:root,
      get value() { return current ? scale.text(current) : ''; },
      sync() {},
      set(text) {
        stop();
        clearTimeout(timer);
        current = Number(/[\d.]+/.exec(text || '')?.[0]) || 0;
        offset = Math.max(0,Math.min(width,place(current || scale.rest)));
        paint();
      },
    };
    api.set(value);
    return api;
  }

  const cameraWheels = new Map();
  function cameraHtml(node) {
    const slot = (key) => '<div class="wheel-slot" data-key="' + key + '"></div>';
    return '<div class="camera-pop" data-camera="' + esc(node.id) + '"><div class="menu-title">摄影机控制</div><div class="wheel-row">' +
      ['body','lens'].map((key) => '<div class="wheel-col"><span class="wheel-title">' + cameraTitles[key] + '</span>' + slot(key) + '</div>').join('') +
      '<div class="dial-slot" data-key="focal"></div><div class="dial-slot" data-key="aperture"></div></div>' +
      '<div class="camera-foot"><span class="item-note">上下拖动或滚动调整；「不指定」即不写入该项。</span>' +
      '<button type="button" class="button" data-action="camera-clear-all" data-id="' + esc(node.id) + '">清除全部</button></div></div>';
  }

  function mountCameraWheels(node) {
    cameraWheels.clear();
    const current = cameraOf(node) || {};
    const change = (key,value) => {
      const target = lookup(node.id);
      if (!target) return null;
      if ((cameraOf(target)?.[key] || '')!==value) setCamera(target,{...(cameraOf(target) || {}),[key]:value});
      return target;
    };
    for (const slot of popover.querySelectorAll('.wheel-slot')) {
      const key = slot.dataset.key;
      const options = [{value:'',label:'不指定'},...cameraOptions[key].map((value) => ({value,label:value}))];
      const wheel = wheelPicker(options,current[key] || '',(value) => {
        const target = change(key,value);
        if (!target) return;
        renderBar();
        updateCameraPreview(cameraOf(target),key);
      },{label:cameraTitles[key]});
      slot.append(wheel.element);
      cameraWheels.set(key,wheel);
      wheel.sync();
    }
    for (const slot of popover.querySelectorAll('.dial-slot')) {
      const key = slot.dataset.key;
      const dial = dialPicker(key,current[key] || '',(value,done) => {
        // 面板已关闭时只补画提示栏，不再写入，免得盖掉撤销或别处的改动
        if (!slot.isConnected || cameraWheels.get(key)!==dial) return renderBar();
        const target = change(key,value);
        if (!target) return;
        if (done) renderBar();
        updateCameraPreview(cameraOf(target),key,!done);
      });
      slot.append(dial.element);
      cameraWheels.set(key,dial);
    }
  }

  // ---- 预览卡片：贴着滚轮面板，按当前四项实时重画（本机 WebGL2，不调用生图） ----
  const cameraCard = $('#camera-preview');
  const cameraView = {renderer:null,now:null,frame:0};
  function placeCameraPreview() {
    const gap = 8, box = {left:popover.offsetLeft,top:popover.offsetTop,width:popover.offsetWidth,height:popover.offsetHeight};
    const right = innerWidth-8-(box.left+box.width+gap), left = box.left-gap-8, above = box.top-gap-8, below = innerHeight-8-(box.top+box.height+gap);
    let width = Math.min(340,right>=240 ? right : left), height = box.height, x, y = box.top;
    if (width>=240) x = right>=width ? box.left+box.width+gap : box.left-gap-width;
    else {
      const space = Math.max(above,below);
      if (space<170) return false;
      width = Math.min(box.width,360); height = Math.min(280,space); x = box.left;
      y = above>=below ? box.top-gap-height : box.top+box.height+gap;
    }
    // 街景渲染图比例约 1:1.1，卡片太高会露出图外，所以画面高度跟着宽度封顶
    height = Math.min(height,Math.round(width*1.05)+62);
    Object.assign(cameraCard.style,{left:x + 'px',top:y + 'px',width:width + 'px',height:height + 'px'});
    return true;
  }
  function drawCameraPreview(settings,quick) {
    const canvas = $('canvas',cameraCard), ratio = Math.min(2,devicePixelRatio || 1);
    cameraView.now = settings;
    let ok = false;
    try { ok = cameraView.renderer.draw(settings,canvas.clientWidth*ratio,canvas.clientHeight*ratio,quick); }
    catch (error) { console.warn(error); }
    canvas.hidden = !ok;
    $('.cp-empty',cameraCard).hidden = ok;
    return ok;
  }
  function updateCameraPreview(camera,key,live) {
    if (cameraCard.hidden) return;
    const P = globalThis.CanvasCameraPreview, info = P.describe(camera,key), target = P.settings(camera), from = cameraView.now;
    $('strong',cameraCard).textContent = info.title;
    $('small',cameraCard).textContent = info.degrees ? '视角 ' + info.degrees + '° · 机位 ' + info.distance.toFixed(1) + ' m' : '';
    $('figcaption p',cameraCard).textContent = info.detail;
    cancelAnimationFrame(cameraView.frame);
    // 拖动刻度时直接跟手重画；同一帧里的多次改动只画最后一次
    if (live) { cameraView.frame = requestAnimationFrame(() => drawCameraPreview(target,true)); return; }
    if (!from || cameraView.renderer.slow || matchMedia('(prefers-reduced-motion: reduce)').matches) return drawCameraPreview(target,false);
    const start = performance.now();
    const step = (time) => {
      const t = Math.min(1,Math.max(0,(time-start)/320)), done = t===1;
      if (drawCameraPreview(done ? target : P.mix(from,target,1-Math.pow(1-t,3)),!done) && !done) cameraView.frame = requestAnimationFrame(step);
    };
    cameraView.frame = requestAnimationFrame(step);
  }
  function openCameraPreview(node) {
    if (!cameraView.renderer) {
      const canvas = $('canvas',cameraCard);
      cameraView.renderer = globalThis.CanvasCameraPreview.renderer(canvas);
      globalThis.CanvasCameraPreview.loadCharacter().then((ok) => { if (ok) canvas.dispatchEvent(new Event('preview-restored')); });
      canvas.addEventListener('preview-restored',() => { if (!cameraCard.hidden && cameraView.now) drawCameraPreview(cameraView.now,false); });
    }
    cameraView.now = null;
    cameraCard.hidden = !placeCameraPreview();
    updateCameraPreview(cameraOf(node));
  }
  function closeCameraPreview() {
    cancelAnimationFrame(cameraView.frame);
    cameraCard.hidden = true;
  }

  function paramsHtml(node) {
    const id = esc(node.id);
    const resolutions = G.resolutions.map((value) =>
      '<button type="button" role="menuitem" class="menu-item" data-action="set-resolution" data-id="' + id + '" data-value="' + esc(value) + '" aria-current="' + (value===node.resolution) + '">' +
        '<span>' + esc(value) + '</span><small>' + esc(resHints[value] || '') + '</small></button>').join('');
    const ratios = G.ratios.map((value) => {
      const [bw,bh] = ratioBoxes[value] || [14,14];
      return '<button type="button" role="menuitem" class="menu-item ratio-item" data-action="set-ratio" data-id="' + id + '" data-value="' + esc(value) + '" aria-current="' + (value===node.ratio) + '">' +
        '<span class="ratio-box" style="width:' + bw + 'px;height:' + bh + 'px"></span><span>' + esc(shownRatio(value)) + '</span></button>';
    }).join('');
    const formats = ['',...G.outputFormats].map((value) =>
      '<button type="button" role="menuitem" class="menu-item" data-action="set-output-format" data-id="' + id + '" data-value="' + esc(value) + '" aria-current="' + ((node.outputFormat || '')===value) + '">' +
        '<span>' + (value ? formatTitles[value] : '默认') + '</span></button>').join('');
    let processing = '';
    if (node.processing) {
      const input = (key,label) => '<label class="processing-toggle"><input type="checkbox" data-processing="' + key + '"' + (node.processing[key]?' checked':'') + '><span>' + label + '</span></label>';
      const sliders = correctionFields.map(([key,label]) => '<label class="processing-row"><span>' + label + '</span>' +
        '<input type="range" aria-label="' + label + '" min="-100" max="100" step="1" value="' + node.processing[key] +
        '" data-processing="' + key + '"' + (node.processing.colorCorrection?'':' disabled') + '><output data-correction-value="' +
        key + '">' + correctionValue(node.processing[key]) + '</output></label>').join('');
      processing = '<div class="menu-title">图像处理</div><div class="processing-menu">' + input('colorCorrection','生成前提取色板并校正') + sliders + input('denoise','出图后自动降噪（位图）') + '</div>';
    }
    return '<div class="params-pop"><div class="menu-title">分辨率</div><div class="menu-seg">' + resolutions + '</div>' +
      '<div class="menu-title">比例</div><div class="menu-grid ratio-grid">' + ratios + '</div>' + customSize(node) +
      '<div class="menu-title">输出格式</div><div class="menu-seg formats">' + formats + '</div>' + processing +
      '<output class="inspector-size">' + esc(sizeText(node)) + '</output></div>';
  }

  function correctionValue(value) { return value>0 ? '+' + value : String(value); }

  function refThumb(item,generator) {
    const {node,role,edgeId} = item;
    const label = '@' + node.name + ' · ' + role;
    const style = role==='画风参考';
    return '<div class="ref-thumb' + (style?' is-style':'') + '" data-ref="' + esc(node.id) + '">' +
      '<button type="button" class="thumb-img" data-action="ref-role" data-id="' + esc(edgeId) + '" data-gen="' + esc(generator.id) + '" aria-label="' + esc(label + '，点击更改用途') + '" title="' + esc(label) + '">' +
        (canSeeImage(node) ? '<img alt="" data-image-node="' + esc(node.id) + '">' : icon(node.type==='text' ? 'document' : 'link')) +
        (style ? '<small>风格</small>' : '') + '</button>' +
      '<button type="button" class="thumb-x" data-action="unref" data-id="' + esc(edgeId) + '" aria-label="断开 ' + esc(node.name) + '" title="断开">' + icon('close') + '</button>' +
      '<div class="ref-preview">' + (canSeeImage(node) ? '<img alt="" data-image-node="' + esc(node.id) + '">' : '') + '<span>' + esc(label) + '</span></div></div>';
  }

  function barHtml(node) {
    const id = esc(node.id);
    const cloud = node.updreamSettings;
    const provider = cloud ? cloud.label || cloud.model || 'UPdream' : endpoint ? '自定义端点' : localGenerationEndpoint ? '本机生图' : '离线编排';
    const specs = cloud ? [{transparent:'透明',fine:'精细透明',svg:'SVG'}[cloud.params.outputFormat],cloud.params.ratio && udChoiceLabel({label:cloud.params.ratio}),cloud.params.resolution && udChoiceLabel({label:cloud.params.resolution}),cloud.params.quality && udChoiceLabel({label:cloud.params.quality}),
      cloud.params.duration && cloud.params.duration + ' 秒',cloud.params.mode].filter(Boolean).join(' · ') || '选择规格' :
      shownRatio(node.ratio) + ' · ' + node.resolution;
    const refs = referencesOf(node);
    const busy = jobsInFlight.has(node.id) && !jobsInFlight.get(node.id).offline;
    const camera = cameraOf(node);
    const cameraText = cameraLabel(camera);
    const styleCount = refs.filter((item) => item.role==='画风参考').length;
    const voice = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    return '<div class="bar-top">' +
        '<button type="button" class="bar-icon" data-action="focus-edit" data-id="' + id + '" aria-pressed="' + Boolean(focusEdit) + '" aria-label="焦点编辑" title="焦点编辑：点选一张图进行局部重绘">' + icon('focus') + '</button><i class="bar-sep"></i>' +
        '<div class="ref-strip">' + refs.map((item) => refThumb(item,node)).join('') + '</div>' +
        '<button type="button" class="bar-icon" data-action="pick-refs" data-id="' + id + '" aria-pressed="' + Boolean(refPick && !refPick.role) + '" aria-label="从画布选参考" title="从画布选参考">' + icon('plus') + '</button>' +
      '</div>' +
      promptEditor(node,fields[0],true) +
      '<button type="button" class="fields-toggle" data-action="toggle-fields" aria-expanded="' + fieldsOpen + '">字段' + icon('chevron') + '</button>' +
      (fieldsOpen ? '<div class="fields-grid">' + fields.slice(1).map((meta) => promptEditor(node,meta)).join('') + '</div>' : '') +
      '<div class="bar-bottom">' +
        '<button type="button" class="bar-pill provider-pill' + (cloud?' on':'') + '" data-action="provider-menu" data-id="' + id + '" aria-haspopup="dialog" aria-expanded="false" title="' +
          esc((cloud ? 'UPdream · ' : '') + provider + ' · ' + (cloud ? specs : paramSummary(node)) + ' · 选择模型、比例和分辨率') + '">' + icon('bolt') + '<span class="pill-name">' + esc(provider) + '</span><i class="bar-sep"></i><span class="pill-specs">' + esc(specs) + '</span>' + icon('chevron') + '</button>' +
        '<button type="button" class="bar-pill' + (styleCount?' on':'') + '" data-action="style-menu" data-id="' + id + '" aria-haspopup="menu">' + icon('style') + '<span>风格' + (styleCount ? ' · ' + styleCount : '') + '</span></button>' +
        '<span class="pill-group' + (camera ? ' on' : '') + '"><button type="button" class="bar-pill" data-action="camera-menu" data-id="' + id + '" aria-haspopup="menu">' + icon('camera') + '<span>' + esc(cameraText || '摄影机控制') + '</span></button>' +
          (camera ? '<button type="button" class="pill-x" data-action="camera-clear" data-id="' + id + '" aria-label="清除摄影机控制" title="清除">' + icon('close') + '</button>' : '') + '</span>' +
        '<span class="bar-spacer"></span>' +
        (voice ? '<button type="button" class="bar-icon" data-action="voice" data-id="' + id + '" aria-pressed="' + Boolean(recognition) + '" aria-label="语音输入" title="语音输入">' + icon('mic') + '</button>' : '') +
        optimizeButton(node) +
        (cloud ? '' : '<button type="button" class="bar-pill count-pill" data-action="count-menu" data-id="' + id + '" aria-haspopup="menu" aria-label="生成数量 ' + variantsOf(node) + '×" title="一次生成几张">' + variantsOf(node) + '×</button>') +
        (busy ? '<button type="button" class="send-pill running" data-action="cancel-gen" data-id="' + id + '" aria-label="取消生成">' + icon('stop') + '<span>取消</span></button>' :
          '<button type="button" class="send-pill" data-action="generate" data-id="' + id + '" aria-label="生成">' + '<span class="send-mode">' + (cloud ? 'UPdream' : modeText()) + '</span><span class="send-arrow">' + icon('arrowup') + '</span></button>') +
      '</div>';
  }

  function renderBar() {
    if (!state) return;
    renderRelightPanel();
    const node = selected?.kind === 'node' ? lookup(selected.id) : null;
    const splitting = Boolean(layerSplit && node && layerSplit.id===node.id);
    const flow = node && flowNav(node);
    const kind = flow ? 'flow' : splitting ? 'split' : node?.type==='generate' ? 'generate' : node?.type==='agent' ? 'agent' : '';
    promptBar.hidden = !kind || editorOpen();
    if (layerView) renderLayerView();
    if (!kind || editorOpen()) {
      details.innerHTML = '';
      $('#mini')?.classList.remove('bar-avoid');
      return;
    }
    promptBar.dataset.kind = kind;
    setDetails(kind==='flow' ? flow : kind==='split' ? splitHtml(node) : kind==='agent' ? agentBarHtml(node) : barHtml(node));
    loadCardImages(details);
    positionBar();
    if (kind!=='generate') dockNodeAboveBar(node);
  }

  const renderDetails = renderBar;

  // The bar hugs the selected node's bottom edge at its on-screen position and stays inside the canvas.
  function positionBar() {
    const mini = $('#mini');
    if (!state || promptBar.hidden) { mini?.classList.remove('bar-avoid'); return; }
    const node = lookup(selected?.id);
    if (!node) return;
    const canvasW = canvas.clientWidth;
    const barW = Math.max(280,Math.min(['generate','agent'].includes(promptBar.dataset.kind) ? 680 : 520,canvasW - 16));
    promptBar.style.width = barW + 'px';
    const {w,h} = dimensionsOf(node);
    const {x,y,scale} = state.view;
    const barH = promptBar.offsetHeight;
    let left = (node.x + w/2)*scale + x - barW/2;
    const minLeft = canvasW > 820 ? 72 : 8;
    left = Math.max(minLeft,Math.min(canvasW - barW - 8,left));
    let top = (node.y + h)*scale + y + 18;
    top = Math.max(64,Math.min(visibleHeight() - barH - (narrow() ? 58 : 56),top));
    mini?.classList.remove('bar-avoid');
    if (mini && !mini.hidden) {
      const cRect = canvas.getBoundingClientRect();
      const mRect = mini.getBoundingClientRect();
      if (mRect.width>0 && mRect.height>0) {
        const mLeft = mRect.left - cRect.left, mRight = mRect.right - cRect.left;
        const mTop = mRect.top - cRect.top, mBottom = mRect.bottom - cRect.top;
        const overlaps = (l,t) => l < mRight + 8 && l + barW > mLeft - 8 && t < mBottom + 8 && t + barH > mTop - 8;
        if (overlaps(left,top)) {
          const shiftedLeft = mRight + 12;
          const liftedTop = mTop - barH - 12;
          if (shiftedLeft + barW <= canvasW - 8 && !overlaps(shiftedLeft,top)) left = shiftedLeft;
          else if (liftedTop >= 64 && !overlaps(left,liftedTop)) top = liftedTop;
          else mini.classList.add('bar-avoid');
        }
      }
    }
    promptBar.style.left = left + 'px';
    promptBar.style.top = top + 'px';
  }

  // 图层面板较高（手机上是底部抽屉）：选中的节点自动上移，不被面板盖住。
  function dockNodeAboveBar(node) {
    if (promptBar.hidden) return;
    const {h} = dimensionsOf(node);
    const {y,scale} = state.view;
    const bottom = (node.y+h)*scale + y;
    const top = (node.y)*scale + y;
    const barTop = parseFloat(promptBar.style.top) || 0;
    const overlap = bottom - (barTop - 12);
    if (overlap<=0) return;
    const shift = Math.min(overlap,Math.max(0,top-84));
    if (shift<=0) return;
    state.view.y -= shift;
    showView();
  }

  function updateBanner() {
    if (refPick) {
      const generator = lookup(refPick.gen);
      const count = generator ? referencesOf(generator).length : 0;
      banner.innerHTML = '<span>' + (refPick.role ? '从画布选择风格图' : '从画布选择参考') + '</span><b>' + count + '/' + maxReferences + '</b><button type="button" data-action="exit-mode">完成</button>';
      banner.hidden = false;
    } else if (focusEdit) {
      banner.innerHTML = '<span>焦点编辑：点选一张图片进行局部重绘</span><button type="button" data-action="exit-mode">退出</button>';
      banner.hidden = false;
    } else {
      banner.hidden = true;
      banner.innerHTML = '';
    }
    document.body.classList.toggle('is-picking',Boolean(refPick || focusEdit));
  }

  function enterMode(kind,generatorId,role=null) {
    closePopover();
    refPick = kind==='refs' ? {gen:generatorId,role} : null;
    focusEdit = kind==='focus' ? {gen:generatorId} : null;
    updateBanner();
    renderBar();
    canvas.focus({preventScroll:true});
  }

  function exitMode() {
    if (!refPick && !focusEdit) return;
    refPick = null;
    focusEdit = null;
    updateBanner();
    renderBar();
  }

  // Clicking a node in reference-picking mode wires it into the generator without changing the selection.
  function pickReference(node) {
    const generator = lookup(refPick?.gen);
    if (!generator) return exitMode();
    if (node.id===generator.id) return toast('不能引用节点自己');
    if (state.edges.some((edge) => edge.source===node.id && edge.target===generator.id)) return toast('「' + node.name + '」已经是参考');
    if (referencesOf(generator).length>=maxReferences) return toast('最多引用 ' + maxReferences + ' 个参考');
    if (!G.canConnect(state,node.id,generator.id)) return toast('「' + node.name + '」不能作为参考');
    const role = refPick.role || undefined;
    step(() => G.connect(state,node.id,generator.id,role));
    renderGraph();
    renderBar();
    updateBanner();
    toast('已添加参考「' + node.name + '」');
  }

  function setSelection(kind,id) {
    groupSel.clear();
    selected = id ? {kind,id} : null;
    if (layerSplit && layerSplit.id!==id) layerSplit = null;
    if (layerSel && layerSel.id!==id) layerSel = null;
    if (editingNote && editingNote!==selected?.id) editingNote = null;
    closePopover();
    renderGraph();
    renderBar();
  }

  // 点卡片里的按钮时，旧卡片先关、新卡片在同一次点击里打开；记下旧卡片的位置，让新卡片从那里接着弹。
  let closedCard = null;
  const cardNow = () => ({kind:currentMenu.kind,id:currentMenu.id,rect:popover.getBoundingClientRect(),at:performance.now()});

  function closePopover() {
    const previous = currentMenu;
    if (previous && !popover.hidden) closedCard = cardNow();
    currentMenu = null;
    popover.hidden = true;
    if (previous?.kind==='provider') {
      previous.anchor?.setAttribute('aria-expanded','false');
      if (ud?.generator) dropUpdreamPanel();
      history.seal();
    }
    if (previous?.kind==='camera') { history.seal(); cameraWheels.clear(); closeCameraPreview(); }
    if (previous?.kind === 'edge' && state) drawEdges();
  }

  // U5: Esc closes the menu and hands focus back to whatever opened it.
  function dismissMenu() {
    const anchor = currentMenu?.anchor;
    closePopover();
    if (anchor?.isConnected) anchor.focus({preventScroll:true});
    else if (!typing(document.activeElement)) canvas.focus({preventScroll:true});
  }

  // 菜单分两类：竖排菜单（data.list，见 openListMenu）和带内容的卡片（相机、模型规格、搜索等）；精修和放大另有标题栏。
  const headedKinds = new Set(['artcoach','upscale']);

  function sheetHtml(html, data) {
    return '<header class="sheet-head">' +
      (data.back ? '<button type="button" class="icon-button sheet-x sheet-back" data-action="node-card" data-id="' + esc(data.back) + '" aria-label="返回节点操作" title="返回节点操作">' + icon('chevron') + '</button>' : '') +
      '<div class="sheet-title"><strong>' + esc(data.title || '') + '</strong>' + (data.note ? '<small>' + esc(data.note) + '</small>' : '') + '</div>' +
      '<button type="button" class="icon-button sheet-x" data-action="menu-close" aria-label="关闭" title="关闭">' + icon('close') + '</button></header>' +
      '<div class="sheet-body">' + html + '</div>';
  }

  // ---- 弹簧切换 ----
  // 曲线和时长统一取自样式表的 --spring / --spring-t。减弱动态效果或不支持 linear() 时直接到位。
  const springTiming = () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !CSS.supports('transition-timing-function','linear(0, 1)')) return null;
    const style = getComputedStyle(document.documentElement);
    return {easing:style.getPropertyValue('--spring').trim(),duration:parseFloat(style.getPropertyValue('--spring-t'))*1000};
  };

  // 换内容：新内容从切换方向弹入。x 为正表示前进（从右来），为负表示返回。
  function springIn(element,{x=0,y=0} = {}) {
    const timing = element && springTiming();
    if (!timing) return;
    for (const item of element.getAnimations()) if (item.id==='spring-in') item.cancel();
    element.animate([{transform:'translate(' + x + 'px,' + y + 'px)'},{transform:'none'}],{...timing,id:'spring-in'});
    element.animate([{opacity:0},{opacity:1}],{duration:160,easing:'ease-out',id:'spring-in'});
  }

  // 卡片逐张弹入，间隔 18 毫秒，最多错开 10 张。
  function springTiles(root) {
    const timing = springTiming();
    if (!timing) return;
    [...root.querySelectorAll('.template-card')].forEach((item,index) => {
      const delay = Math.min(index,10)*18;
      item.animate([{transform:'translateY(14px)'},{transform:'none'}],{...timing,delay,fill:'backwards',id:'spring-in'});
      item.animate([{opacity:0},{opacity:1}],{duration:160,delay,fill:'backwards',id:'spring-in'});
    });
  }

  // 卡片换成另一张卡片：外框从旧的位置和大小弹到新的。中途再切换会从当时的画面接着走。
  function springFrame(element,from) {
    const timing = springTiming();
    if (!timing) return;
    for (const item of element.getAnimations()) item.finish();
    const to = element.getBoundingClientRect();
    if (Math.abs(from.left-to.left)+Math.abs(from.top-to.top)+Math.abs(from.width-to.width)+Math.abs(from.height-to.height)<2) return;
    element.animate([
      {transform:'translate(' + (from.left-to.left) + 'px,' + (from.top-to.top) + 'px)',width:from.width + 'px',height:from.height + 'px',maxHeight:'none',overflow:'hidden'},
      {transform:'none',width:to.width + 'px',height:to.height + 'px',maxHeight:'none',overflow:'hidden'}
    ],{...timing,id:'spring-frame'});
  }
  const stopFrame = (element) => { for (const item of element.getAnimations()) if (item.id==='spring-frame') item.cancel(); };
  globalThis.CanvasSpring = Object.freeze({swap:springIn});

  function placeMenu(anchor, html, data) {
    const before = !popover.hidden && currentMenu ? cardNow() : closedCard && performance.now()-closedCard.at<30 ? closedCard : null;
    closedCard = null;
    if (currentMenu?.kind==='provider' && data.kind!=='provider') closePopover();
    closeCameraPreview();
    currentMenu = {...data,anchor:data.anchor || (anchor instanceof Element ? anchor : null)};
    const headed = headedKinds.has(data.kind);
    // 用键盘打开时直接选中第一项；用鼠标打开时先不选。
    const byKeyboard = anchor instanceof Element && anchor===document.activeElement && anchor.matches(':focus-visible');
    resetSubmenu();
    popover.innerHTML = headed ? sheetHtml(html,data) : html;
    popover.className = 'glass ' + 'drop' + (headed ? ' headed' : '') + (data.className ? ' ' + data.className : '') + (data.list ? ' ctx' : '');
    const dialogLike = headed || ['camera','processing','search','artcoach','upscale','provider'].includes(data.kind);
    popover.setAttribute('role',dialogLike ? 'dialog' : 'menu');
    popover.setAttribute('aria-label',data.kind==='camera' ? '摄影机控制' : data.kind==='search' ? '搜索节点' : data.kind==='artcoach' ? '精修设置' : data.title || '操作菜单');
    if (data.kind==='provider') popover.setAttribute('aria-label','生成模型与规格');
    popover.hidden = false;
    positionPopover(anchor,data);
    if (data.kind!=='mention' && !data.list) {
      const swapped = before && (before.kind!==data.kind || before.id!==data.id);
      if (before) springFrame(popover,before.rect);
      if (swapped && headed) springIn($('.sheet-body',popover),{x:before.kind==='node-menu' ? 28 : 0});
      if (!before || swapped) springTiles(popover);
    }
    // The @-mention list belongs to the text field and must not take focus from it.
    if (data.list) (byKeyboard && contextRows($('.ctx-list',popover))[0] || popover).focus({preventScroll:true});
    else if (data.kind!=='mention' && data.kind!=='camera') popover.querySelector('[role="menuitem"],input:not(:disabled)')?.focus({preventScroll:true});
  }

  function positionPopover(anchor,data) {
    stopFrame(popover);
    const box = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
    if (data.pointer) {
      // 左上角贴着鼠标；右边或下边放不下就翻到另一侧。
      popover.style.removeProperty('max-height');
      const place = (at,size,room) => Math.max(8,at + size + 8 <= room ? at : at - size >= 8 ? at - size : room - size - 8);
      popover.style.left = place(box.left,popover.offsetWidth,innerWidth) + 'px';
      popover.style.top = place(box.top,popover.offsetHeight,innerHeight) + 'px';
      return;
    }
    if (data.kind==='provider') {
      const above = box.top-16, below = innerHeight-box.bottom-16;
      data.up = above>below;
      popover.style.maxHeight = Math.min(innerHeight-16, Math.max(260,above,below)) + 'px';
    } else {
      popover.style.removeProperty('max-height');
    }
    const width = popover.offsetWidth, height = popover.offsetHeight;
    let left = data.side==='right' ? box.right + 10 : data.align==='right' ? box.right - width : box.left;
    left = Math.max(8,Math.min(innerWidth - width - 8,left));
    let y = data.side==='right' ? box.top : data.up ? box.top - height - 8 : box.bottom + 6;
    if (!data.up && !data.side && y + height + 8 > innerHeight) y = box.top - height - 6;
    if (data.up && y < 8 && data.kind!=='provider') y = box.bottom + 6;
    y = Math.max(8,Math.min(innerHeight - height - 8,y));
    popover.style.left = left + 'px';
    popover.style.top = y + 'px';
    popover.classList.toggle('opens-up',y<box.top);
    const within = (value,size) => Math.max(0,Math.min(size,value)) + 'px';
    popover.style.setProperty('--ox',within((box.left+(box.right ?? box.left))/2-left,width));
    popover.style.setProperty('--oy',within((box.top+box.bottom)/2-y,height));
  }

  popover.addEventListener('input',(event) => {
    if (event.target.id==='ac-strength') { const out = $('#ac-strength-value'); if (out) out.textContent = Number(event.target.value).toFixed(2); }
  });

  popover.addEventListener('keydown',(event) => {
    if (currentMenu?.list) return contextKey(event);
    if (!currentMenu || currentMenu.kind==='mention' || currentMenu.kind==='camera') return;
    if (currentMenu.kind==='provider') {
      if (event.key!=='Tab') return;
      const items = [...popover.querySelectorAll('button:enabled,select:enabled,input:enabled,textarea:enabled,summary')].filter((item) => item.getClientRects().length);
      if (!items.length) return;
      const index = items.indexOf(document.activeElement);
      event.preventDefault();
      items[(index + (event.shiftKey ? items.length-1 : 1)) % items.length].focus();
      return;
    }
    const onInput = event.target instanceof HTMLInputElement;
    const forward = event.key==='ArrowDown' || (!onInput && event.key==='ArrowRight') || (event.key==='Tab' && !event.shiftKey);
    const backward = event.key==='ArrowUp' || (!onInput && event.key==='ArrowLeft') || (event.key==='Tab' && event.shiftKey);
    const edge = !onInput && (event.key==='Home' || event.key==='End');
    if (!forward && !backward && !edge) return;
    if (onInput && event.key!=='Tab' && event.target.type==='range') return;
    const items = [...popover.querySelectorAll('[role="menuitem"]:not(.is-disabled),input:not(:disabled),.sheet-x')];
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

  const nodeTypeNotes = {reference:'上传一张参考图',generate:'写提示词出图',text:'提示词或文档',vision:'读出图里的内容',agent:'按指令处理上游',result:'放一张结果图'};

  function openNewMenu(anchor) {
    if (currentMenu?.kind==='new-node') return closePopover();
    openListMenu(anchor,[
      [menuRow('upload','上传',{mark:'upload',note:'图片 / PSD / 视频 / 文档'})],
      [menuTitle('新建节点'),menuRow('new','图片生成',{mark:'image',note:nodeTypeNotes.generate}),menuRow('new-text','文字',{mark:'document',note:nodeTypeNotes.text}),
        menuRow('new-vision','图像识别',{mark:'scan',note:nodeTypeNotes.vision}),menuRow('new-agent','Agent 节点',{mark:'network',note:nodeTypeNotes.agent})],
      [menuTitle('处理选中的图片'),menuRow('focus-edit-any','局部重绘',{mark:'edit',note:'打开图片编辑器'}),menuRow('relight-open','重新打光',{mark:'relight',note:'先选中图片'}),
        menuRow('restyle-new','画风迁移',{mark:'swap',note:'先选中目标图'})],
    ],{kind:'new-node',title:'新增',side:'right'});
  }

  function openWireMenu(wire,event,point) {
    const choices = G.wireChoices(state,wire.id,wire.direction);
    if (!choices.length) return;
    const menuPoint = {left:event.clientX,top:event.clientY,bottom:event.clientY};
    const drop = {x:event.clientX,y:event.clientY,time:event.timeStamp};
    openListMenu(menuPoint,[[menuTitle('连接到新节点'),...choices.map((type) => menuRow('wire-create',nodeMenuLabels[type],{value:type,mark:typeInfo[type][1],note:nodeTypeNotes[type]}))]],
      {kind:'wire-new',title:'连接到新节点',wire,point,drop,anchor:event.anchor,pointer:true});
  }

  // TapNow style port menu: the right ⊕ generates from this node, the left ⊕ adds an upstream.
  function openPortMenu(portElement,event) {
    const node = lookup(portElement.closest(nodeSelector)?.dataset.node);
    if (!node) return;
    const direction = portElement.dataset.port;
    if (currentMenu?.kind==='port-menu' && currentMenu.wire.id===node.id && currentMenu.wire.direction===direction) return closePopover();
    const choices = G.wireChoices(state,node.id,direction);
    const {w,h} = dimensionsOf(node);
    const world = {x:direction==='out' ? node.x+w+110 : node.x-110,y:node.y+h/2};
    const out = {generate:['图片生成','image'],vision:['文字生成','scan'],text:['文字','document'],agent:['Agent 节点','network'],result:['生成结果','output']};
    const inbound = {reference:['上传参考','upload'],text:['文字','document'],vision:['图像识别','scan'],agent:['Agent 节点','network'],generate:['图片生成','image']};
    const labels = direction==='out' ? out : inbound;
    const order = direction==='out' ? ['generate','vision','text','agent','result'] : ['reference','text','vision','agent','generate'];
    const items = order.filter((type) => choices.includes(type)).map((type) =>
      menuRow(direction==='in' && type==='reference' ? 'wire-upload' : 'wire-create',labels[type][0],{value:type,mark:labels[type][1],note:nodeTypeNotes[type]}));
    if (!items.length) return toast(direction==='out' ? '结果完成后才能引用' : '此节点没有可添加的上游');
    const title = direction==='out' ? '引用该节点生成' : '添加上游';
    openListMenu(portElement,[[menuTitle(title),...items]],{kind:'port-menu',title,wire:{id:node.id,direction},point:world,anchor:portElement,drop:event ? {x:event.clientX,y:event.clientY,time:event.timeStamp} : undefined,side:direction==='out' ? 'right' : undefined,align:direction==='in' ? 'right' : undefined});
  }

  const roleRows = (roles,edge) => [menuTitle('参考用途'),...roles.map((role) => menuRow('set-role',role,{id:edge.id,value:role,checked:role===edge.role}))];

  function openEdgeMenu(id,anchor) {
    const edge = state.edges.find((item) => item.id===id);
    if (!edge) return;
    const bounds = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
    const wasOpen = currentMenu?.kind==='edge' && currentMenu.id===id;
    setSelection('edge',id);
    if (wasOpen) return closePopover();
    openListMenu(bounds,[G.roles.includes(edge.role) ? roleRows(G.roles,edge) : [menuTitle(edge.role)],
      [menuRow('disconnect','断开连线',{id,mark:'unlink',danger:true})]],{kind:'edge',id,title:'连线'});
    drawEdges();
  }

  function openRoleMenu(anchor,edgeId) {
    const edge = state.edges.find((item) => item.id===edgeId);
    if (!edge) return;
    if (currentMenu?.kind==='edge' && currentMenu.id===edgeId) return closePopover();
    const roles = G.roles.filter((role) => referenceRoles.includes(role) || role===edge.role);
    openListMenu(anchor,[roleRows(roles,edge)],{kind:'edge',id:edgeId,up:true,title:'参考用途'});
  }

  function openStyleMenu(anchor,node) {
    if (currentMenu?.kind==='style' && currentMenu.id===node.id) return closePopover();
    openListMenu(anchor,[[menuTitle('风格参考图'),menuRow('style-canvas','从画布点选',{id:node.id,mark:'focus'}),menuRow('style-library','从素材库选',{id:node.id,mark:'library'}),
      menuRow('style-upload','上传本机图片',{id:node.id,mark:'upload'})]],{kind:'style',id:node.id,up:true,title:'风格参考图'});
  }

  function openCountMenu(anchor,node) {
    if (currentMenu?.kind==='count' && currentMenu.id===node.id) return closePopover();
    openListMenu(anchor,[[menuTitle('一次生成几张'),...[1,2,3,4].map((n) => menuRow('set-variants',n + ' 张',{id:node.id,value:String(n),checked:n===variantsOf(node)}))]],
      {kind:'count',id:node.id,up:true,align:'right',title:'一次生成几张'});
  }

  function openCameraMenu(anchor,node) {
    if (currentMenu?.kind==='camera' && currentMenu.id===node.id) return closePopover();
    placeMenu(anchor,cameraHtml(node),{kind:'camera',id:node.id,up:true,className:'camera-wrap'});
    mountCameraWheels(node);
    openCameraPreview(node);
    cameraWheels.get(Object.keys(cameraOptions)[0])?.element.focus({preventScroll:true});
  }

  const colorRows = (node) => [['默认',''],...pins].map(([name,color]) => menuRow('set-color',name,{id:node.id,value:color,dot:color || 'transparent',checked:(node.color || '')===color}));

  function openColorMenu(anchor,node) {
    if (currentMenu?.kind==='color' && currentMenu.id===node.id) return closePopover();
    openListMenu(anchor,[[menuTitle('文字卡片颜色'),...colorRows(node)]],{kind:'color',id:node.id,title:'文字卡片颜色'});
  }

  // ================= 竖排菜单：右键和各个按钮共用，可带向旁边弹出的二级菜单 =================
  // groups 是分组的行，组与组之间画分隔线；行可以是 menuRow 或 subRow，空字符串会被忽略。
  // 二级菜单预先画好、默认隐藏，和一级列表并排放在 #popover 里，这样一级列表能滚动，又不会裁掉二级菜单。
  const submenu = {timer:0,row:null,panel:null,from:null};

  function menuRow(actionName,label,{id='',value='',mark='',hint='',note='',dot='',checked=null,off=false,danger=false}={}) {
    return '<button type="button" role="' + (checked===null ? 'menuitem' : 'menuitemradio') + '" tabindex="-1" class="menu-item ctx-row' + (danger ? ' danger' : '') + (off ? ' is-disabled' : '') + '" data-action="' + actionName +
      '" data-id="' + esc(id) + '" data-value="' + esc(value) + '"' + (checked===null ? '' : ' aria-checked="' + checked + '"') + (off ? ' aria-disabled="true"' : '') + (note ? ' title="' + esc(note) + '"' : '') + '>' +
      (dot ? '<i class="ctx-dot" style="--pin:' + dot + '"></i>' : mark ? icon(mark) : '') + '<span>' + esc(label) + '</span>' + (checked ? icon('check') : hint ? '<kbd>' + esc(hint) + '</kbd>' : '') + '</button>';
  }
  const menuTitle = (label) => '<div class="menu-title">' + esc(label) + '</div>';
  const menuGroups = (groups) => groups.map((rows) => rows.filter(Boolean).join('')).filter(Boolean).join('<div class="menu-sep" role="separator"></div>');
  // 二级菜单一行都没有时，一级那一行也不出现。
  const subRow = (label,mark,...groups) => ({label,mark,html:menuGroups(groups)});

  function listHtml(groups) {
    const subs = [];
    const rows = groups.map((group) => group.map((row) => {
      if (!row || typeof row==='string') return row;
      if (!row.html) return '';
      const key = 'ctx-sub-' + subs.length;
      subs.push('<div class="ctx-sub" id="' + key + '" role="menu" aria-label="' + esc(row.label) + '" hidden>' + row.html + '</div>');
      return '<button type="button" role="menuitem" tabindex="-1" class="menu-item ctx-row" aria-haspopup="menu" aria-expanded="false" aria-controls="' + key + '">' +
        icon(row.mark) + '<span>' + esc(row.label) + '</span>' + icon('chevron') + '</button>';
    }));
    return '<div class="ctx-list">' + menuGroups(rows) + '</div>' + subs.join('');
  }

  // anchor 是触发的按钮，或鼠标位置（data.pointer）。
  const openListMenu = (anchor,groups,data) => placeMenu(anchor,listHtml(groups),{...data,list:true});
  const openContextMenu = (point,groups,data) => openListMenu({left:point.x,top:point.y,right:point.x,bottom:point.y},groups,
    {...data,pointer:true,world:worldPoint(localPoint(point.x,point.y))});

  function resetSubmenu() {
    clearTimeout(submenu.timer);
    Object.assign(submenu,{timer:0,row:null,panel:null,from:null});
  }

  function closeSubmenu() {
    if (submenu.panel) submenu.panel.hidden = true;
    submenu.row?.setAttribute('aria-expanded','false');
    resetSubmenu();
  }

  function openSubmenu(row,focusFirst=false) {
    if (submenu.row!==row) {
      closeSubmenu();
      const panel = document.getElementById(row.getAttribute('aria-controls'));
      const list = $('.ctx-list',popover);
      panel.hidden = false;
      row.setAttribute('aria-expanded','true');
      // 用布局尺寸计算，不受弹出动画的缩放影响。
      const left = popover.offsetLeft, top = popover.offsetTop, width = panel.offsetWidth, height = panel.offsetHeight;
      const rowTop = row.offsetTop - list.scrollTop;
      let x = popover.offsetWidth - 5, y = rowTop - 6;
      if (left + x + width + 8 > innerWidth) x = 5 - width;
      if (left + x < 8) {
        // 手机上左右都放不下：叠在一级菜单上，露出点开的那一行。
        x = Math.min(28,innerWidth - 8 - width - left);
        y = rowTop + row.offsetHeight + 2;
      }
      y = Math.max(8,Math.min(innerHeight - height - 8,top + y)) - top;
      panel.style.left = x + 'px';
      panel.style.top = y + 'px';
      Object.assign(submenu,{row,panel});
    }
    if (focusFirst) contextRows(submenu.panel)[0]?.focus({preventScroll:true});
  }

  const contextRows = (panel) => [...panel.querySelectorAll('.ctx-row:not(.is-disabled)')];

  // 鼠标从一级行斜着移向二级菜单时会经过别的行：只要还在朝二级菜单靠近，就先不切换。
  function headingToSubmenu(event) {
    if (!submenu.panel || !submenu.from) return false;
    const box = submenu.panel.getBoundingClientRect(), {x,y} = submenu.from;
    const toRight = box.left + box.width/2 > x;
    const edge = toRight ? box.left : box.right;
    const dx = event.clientX - x;
    if (toRight ? dx<=0 : dx>=0) return false;
    const share = Math.min(1,dx/((edge - x) || dx));
    return event.clientY >= y + (box.top - 8 - y)*share - 4 && event.clientY <= y + (box.bottom + 8 - y)*share + 4;
  }

  popover.addEventListener('pointermove',(event) => {
    if (!currentMenu?.list || event.pointerType==='touch') return;
    const row = event.target.closest('.ctx-row:not(.is-disabled)');
    if (event.target.closest('.ctx-sub')) {
      clearTimeout(submenu.timer);
      submenu.from = null;
      row?.focus({preventScroll:true});
      return;
    }
    if (row && row===submenu.row) {
      clearTimeout(submenu.timer);
      submenu.from = {x:event.clientX,y:event.clientY};
      if (document.activeElement!==row) row.focus({preventScroll:true});
      return;
    }
    const heading = headingToSubmenu(event);
    if (!row) return;
    if (!heading) row.focus({preventScroll:true});
    clearTimeout(submenu.timer);
    submenu.timer = setTimeout(() => {
      if (!row.isConnected || popover.hidden) return;
      row.focus({preventScroll:true});
      if (row.hasAttribute('aria-controls')) { openSubmenu(row); submenu.from = {x:event.clientX,y:event.clientY}; }
      else closeSubmenu();
    },heading ? 320 : 90);
  });

  popover.addEventListener('pointerleave',() => {
    if (!currentMenu?.list) return;
    clearTimeout(submenu.timer);
    if (!submenu.panel && popover.contains(document.activeElement)) popover.focus({preventScroll:true});
  });

  popover.addEventListener('click',(event) => {
    const row = event.target.closest('.ctx-row[aria-controls]');
    if (row) openSubmenu(row,event.detail===0);
  });

  popover.addEventListener('contextmenu',(event) => { if (currentMenu?.list) event.preventDefault(); });

  function contextKey(event) {
    const {key} = event;
    if (!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End','Tab'].includes(key)) return;
    event.preventDefault();
    clearTimeout(submenu.timer);
    const active = document.activeElement;
    const inside = submenu.panel?.contains(active);
    if (key==='ArrowRight') { if (!inside && active.matches('.ctx-row[aria-controls]')) openSubmenu(active,true); return; }
    if (key==='ArrowLeft') {
      const row = submenu.row;
      closeSubmenu();
      row?.focus({preventScroll:true});
      return;
    }
    if (!inside) closeSubmenu();
    const rows = contextRows(inside ? submenu.panel : $('.ctx-list',popover));
    if (!rows.length) return;
    const index = rows.indexOf(active);
    const back = key==='ArrowUp' || (key==='Tab' && event.shiftKey);
    const next = key==='Home' ? 0 : key==='End' ? rows.length-1 : back ? (index<=0 ? rows.length-1 : index-1) : (index+1)%rows.length;
    rows[next].focus();
  }

  function openNodeMenu(node,point) {
    const id = node.id;
    const image = canSeeImage(node);
    const row = (actionName,label,mark,options={}) => menuRow(actionName,label,{id,mark,...options});
    const markRow = (value,label) => row('node-mark',label,'',{value,checked:(node.mark || '')===value});
    openContextMenu(point,[
      [row('node-copy','复制','copy',{hint:'⌘C'}),row('node-paste','粘贴','paste',{hint:'⌘V',off:!nodeClip}),row('duplicate','创建副本','layers'),image && row('copy-image','复制图片','image')],
      [node.type==='vision' && row('describe-image','识别图像','scan'),
        node.type==='agent' && row('edit-agent','编辑指令','edit'),
        node.type==='agent' && row('run-agent','运行 Agent','spark'),
        node.type==='restyle' && row('restyle-open','比例编辑器','expand'),
        node.type==='relight' && (relightRuns.has(id) ? row('relight-cancel','取消打光','stop') : row('relight-generate','生成打光','spark')),
        node.type==='layers' && row('layer-view','图层视图','layers'),
        canRecompose(node) && row('relight-compose',composeToggleLabel(node),'swap')],
      [subRow('AI 处理','spark',
        [image && row('new-vision-from','图像识别','scan'),
          canRelight(node) && row('relight-open','重新打光','relight'),
          canRestyle(node) && row('restyle-new','画风迁移','swap'),
          node.type==='reference' && canRestyle(node) && row('flow-new','画风迁移流程','network')],
        [canArtCoach(node) && row('artcoach-open','精修去 AI 味','wand'),
          canUpscale(node) && row('upscale-open','放大到 8K / 16K','upscale')]),
      subRow('编辑图片','image',
        ...imageEditGroups(node)),
      subRow('文档','document',node.type==='text' ? [row('anchor-document',node.document ? '更换文档' : '导入文档','document'),
        node.document?.text && node.text!==node.document.text && row('insert-document','插入正文','plus'),
        node.document?.blob instanceof Blob && row('download-document','下载原文档','download'),
        node.document && row('detach-document','取消锚定','unlink')] : [])],
      [row('rename','重命名','edit'),
        subRow('标记','check',[markRow('','无标记'),markRow('ok','OK'),markRow('ng','NG')]),
        subRow('卡片颜色','palette',node.type==='text' ? colorRows(node) : []),
        subRow('存到素材库','library',image && hasFn(R.library,'add') ? libraryCategories.map((name) => row('save-lib-cat',name,'',{value:name})) : [])],
      [row('delete','删除','trash',{hint:'⌫',danger:true})],
    ],{kind:'node-menu',id,title:referenceName(node) + ' 的操作'});
  }

  function openCanvasMenu(point) {
    openContextMenu(point,[
      [subRow('新建节点','plus',[menuRow('new','图片生成',{mark:'image'}),menuRow('new-text','文字',{mark:'document'}),menuRow('new-vision','图像识别',{mark:'scan'}),menuRow('new-agent','Agent 节点',{mark:'network'})]),
        menuRow('upload','上传到这里',{mark:'upload'})],
      [menuRow('node-paste','粘贴',{mark:'paste',hint:'⌘V',off:!nodeClip})],
      [menuRow('undo','撤销',{mark:'undo',hint:'⌘Z',off:!history.canUndo}),menuRow('redo','重做',{mark:'redo',hint:'⇧⌘Z',off:!history.canRedo})],
    ],{kind:'canvas-menu',title:'画布操作'});
  }

  function openCanvasNameMenu(anchor) {
    if (currentMenu?.kind==='canvas-name') return closePopover();
    openListMenu(anchor,[[menuRow('canvas-rename','重命名画布',{mark:'edit'}),menuRow('canvas-new','新建画布',{mark:'plus',note:'清空当前内容'})],
      [menuRow('draft-import','导入草稿',{mark:'upload',note:'读取 JSON'}),menuRow('draft-export','导出草稿',{mark:'download',note:'存为 JSON'})]],{kind:'canvas-name',title:'画布'});
  }

  function openMoreMenu(anchor) {
    if (currentMenu?.kind==='more') return closePopover();
    openListMenu(anchor,[[menuRow('panel-history','历史生成',{mark:'history',note:'找回以前的图'}),
      hasFn(R.updream,'prepare') && menuRow('updream-open','UPdream 生成',{mark:'spark',note:'图片、视频、语音、音乐'}),
      menuRow('settings','生成方式',{mark:'bolt',note:'端点与自动重试'})],
    [menuRow('help','操作说明',{mark:'help',note:'快捷键与用法'}),menuRow('update-check','检查更新',{mark:'update',hint:versionLabel()})]],{kind:'more',align:'right',title:'更多工具'});
  }

  function openShareMenu(anchor) {
    if (currentMenu?.kind==='share') return closePopover();
    openListMenu(anchor,[[menuRow('copy-handoff','复制交接指令',{mark:'copy',note:'粘贴给别的工具'}),menuRow('export-handoff','导出交接 JSON',{mark:'download',note:'包含参考图'})],
      [menuRow('download-all','下载全部结果',{mark:'image',note:'保存所有结果图'})]],{kind:'share',align:'right',title:'分享与导出'});
  }

  function searchResults(term) {
    const needle = term.trim().toLowerCase();
    const hits = state.nodes.filter((node) => !needle || [node.name,node.fields?.subject,node.text,node.instruction].some((value) => String(value || '').toLowerCase().includes(needle))).slice(0,30);
    return hits.length ? hits.map((node) => menuItem('goto-node',node.name,node.id,'',false,typeInfo[node.type][1])).join('') : '<p class="item-note search-empty">没有匹配的节点</p>';
  }

  function openSearch(anchor) {
    if (currentMenu?.kind==='search') return closePopover();
    placeMenu(anchor,'<div class="search-pop"><input id="node-search" class="form-input" placeholder="按名称、提示词或文字搜索节点" autocomplete="off"><div id="search-results" class="search-results">' + searchResults('') + '</div></div>',
      {kind:'search',align:'right',className:'search-wrap'});
  }

  function showDialog(title,content,kind='') {
    closeImageTool();
    if (kind!=='updream') dropUpdreamPanel();
    closePopover();
    closeVideoPreview();
    repaintEditor = null;
    const swapped = dialog.open && $('.dialog-head strong',dialog)?.textContent!==title;
    dialog.className = kind;
    $('#dialog-content').innerHTML = '<header class="dialog-head"><strong>' + esc(title) + '</strong>' +
      iconButton('close','close-dialog','关闭') + '</header><div class="dialog-body">' + content + '</div>';
    if (!dialog.open) dialog.showModal();
    else if (swapped) springIn($('.dialog-body',dialog),{x:40});
  }

  function openSettings() {
    const defaultMode = localGenerationEndpoint ? '留空时通过本机 Magpie 调用 Codex 的生图模型，结果会直接显示在画布上。' :
      '留空时可导出生成指令并载入结果图。在本机预览中打开画布即可使用 Codex 生图。';
    showDialog('生成方式','<p>' + defaultMode + '</p>' +
      '<form id="endpoint-form" class="field"><span>自定义生图端点 URL（可选）</span><input type="url" id="endpoint" class="form-input" placeholder="http://127.0.0.1:8180/generate" value="' +
      esc(endpoint) + '"><button class="button generate-button" type="submit">保存设置</button></form>' +
      '<label class="processing-toggle"><input type="checkbox" id="auto-retry"' + (autoRetryOn() ? ' checked' : '') + '><span>失败自动重试一次（仅模型偶发失败：生成失败或没返回有效图片；额度、参数、超时不重试。重试会多 1 次调用）</span></label>' +
      '<p>端点接受 JSON POST，返回图片、imageDataUrl 或 imageUrl。跨域端点需允许当前预览来源。</p>','settings');
  }

  function openHelp() {
    showDialog('操作说明','<ul class="help-list"><li>中键拖动或按住空格拖动平移画布；滚轮、左下角滑条与小地图均可缩放导航。</li>' +
      '<li>可拖入或上传图片、PSD 和视频，也可用 ⌘ / Ctrl + V 粘贴素材。左侧 ⊕ 菜单里还有上传入口。</li>' +
      '<li>选中节点，悬停出现左右 ⊕：右侧 ⊕ 用「引用该节点生成」，左侧 ⊕ 添加上游（上传参考、文字）。也可以直接从 ⊕ 拖出连线。</li>' +
      '<li>选中图片生成节点后，提示词栏会贴在它下方：左上 ✦ 进入焦点编辑（点一张图做局部重绘），⊕ 从画布点选参考，缩略图可悬停预览、点击改用途、× 断开。</li>' +
      '<li>提示词栏底部可设置比例和分辨率、输出格式、风格参考图、摄影机控制（旁边的预览卡片会即时示意效果，不调用生图）和一次生成张数。数量大于 1 时发送前会确认一次。</li>' +
      '<li>选中图片后点工具条的「更多编辑」：擦除、扩图、多宫格、全景每次调用 1 次生图；切分、拼图、调色板在本机完成。框选多张图片后也可以直接点「拼图」。结果都放在新节点。</li>' +
      '<li>图像识别的结果直接显示在卡片里，滚轮可滚动查看，双击放大；需要下游使用时点「输出为文本节点」。双击图片查看大图；预览或节点工具条里可以进入「局部重绘」「识别文字」。双击文字节点开始编辑。</li>' +
      '<li>选中一张立绘或结果，点工具条的「重新打光」会在右侧建一张打光卡片并连线；在右侧检查器拖光球、换预设、调强度色温，点「生成」前会确认调用次数（每张 1 次）。结果默认只把光影搬到原图，可在结果上切换为模型原图（0 次调用）。</li>' +
      '<li>选中一张位图，点工具条的「精修去 AI 味」：默认是「整图串色修复 v26」，修回色块之间渗进的串色，可以用画笔圈出或上传同尺寸灰度 PNG 作为保护区（白色不改动），结果附改动蒙版和修复统计；切到「经典精修」可减淡过度渲染和塑料反光。都在本机运行、不调用模型、不消耗积分，结果新建在右侧并连线，原图不变。</li>' +
      '<li>右上角「更多工具」里的「UPdream 生成」通过本机 UPdream CLI 生成图片、视频、语音、音乐和文本：先选项目、模型和参数，参考图和参考音频可以从画布选或直接上传，点「预估」拿到一次性确认凭证（视频会显示积分报价），再点「确认提交」。提交后结果节点自动查询任务并回填；重试只会重新查询，不会再提交。参考图只接受公网 HTTPS 地址。</li>' +
      '<li>右键节点打开菜单，带 › 的行会在旁边弹出二级菜单（AI 处理、编辑图片、标记、存到素材库）；右键画布可新建节点、上传、撤销重做。方向键也能操作：→ 进入二级，← 返回。</li>' +
      '<li>右侧 Agent 面板可读取画布并给出建议卡片，点「应用」才会改动画布，且永远不会自动生图。</li>' +
      '<li>离线编排时，点发送会弹出交接面板，可复制指令或导出含参考图的 JSON。</li></ul>','help');
  }

  function openImage(node) {
    if (!canSeeImage(node)) return fileForNode(node);
    if (hasVideo(node)) return openVideoPreview(node);
    const format = node.svgSource ? (node.transparency ? '透明 SVG' : 'SVG') : transparencyTitles[node.transparency] || '';
    const coached = node.artCoach && node.status==='ready' ? artCoachSummary(node.artCoach) + ' · ' : '';
    const meta = coached ? coached + (format ? format + ' · ' : '') : format ? format + ' · ' : node.media?.kind === 'document' ? node.media.format + ' 合成图 · ' :
      (node.media?.kind === 'video' ? '已保存参考帧 · ' : '');
    const download = node.type==='result' ? button('download','download-result',node.svgSource?'下载 SVG':node.original?'下载原图':'下载图片',node.id) : '';
    const spillMask = isSpillRepair(node) && node.status==='ready' && node.artCoach.changed && node.artCoach.summary?.changed ?
      '<button type="button" class="button" data-action="spill-mask-toggle" data-id="' + esc(node.id) + '" aria-pressed="false">' + icon('layers') + '显示改动蒙版</button>' +
      button('plus','spill-mask-node','改动蒙版存为节点',node.id) : '';
    const repaint = spillMask + (canRepaint(node) ? button('edit','repaint-open','局部重绘',node.id) : '');
    const size = node.original ? '原图 ' + shownSize(node.original.width,node.original.height) + (node.original.bytes ? '（' + formatBytes(node.original.bytes) + '）' : '') +
      ' 在本机 · 预览 ' + shownSize(node.width,node.height) : shownSize(node.width,node.height);
    showDialog(referenceName(node),'<div class="zoom-stage" tabindex="0" aria-label="大图：滚轮放大缩小，放大后拖动查看，双击切换，按 1 看原生像素">' +
      '<img class="dialog-image" data-image-node="' + esc(node.id) + '" alt="' + esc(node.name) + '" draggable="false">' +
      '<div class="zoom-hud"><span class="zoom-level">100%</span><button type="button" class="zoom-fit" hidden>适应</button></div></div><p>' +
      esc(meta + size) + ' · 滚轮放大看细节</p>' + (download || repaint ? '<div class="inline-actions">' + repaint + download + '</div>':''),'preview');
    if (node.svgSource) $('.dialog-image',dialog).src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(node.svgSource);
    loadCardImages(dialog,true);
    setupZoomStage($('.zoom-stage',dialog),node);
  }

  // 大图预览的放大镜：滚轮（触控板双指捏合）以指针为中心缩放 1–16 倍，放大后拖动平移，双击在 1 倍和 3 倍之间切换。
  // 放大到 2 倍以上且原图存在本机时，换成原图看细节。
  function setupZoomStage(stage,node) {
    if (!stage) return;
    const image = $('img',stage), level = $('.zoom-level',stage), fit = $('.zoom-fit',stage);
    const view = {scale:1,x:0,y:0};
    let pan = null, swapped = false;
    // 适应窗口时 1 张图像素对应多少屏幕像素；显示的百分比按原图像素算，100% 即原生分辨率。
    const fitRatio = () => {
      const {width,height} = stage.getBoundingClientRect();
      const w = image.naturalWidth || node.width || width, h = image.naturalHeight || node.height || height;
      return Math.min(width/w,height/h) || 1;
    };
    const maxScale = () => Math.max(2,8/fitRatio());
    // 不用 CSS transform 缩放（那样会把小尺寸的位图拉大而发糊），直接改图片的布局尺寸，浏览器按原图像素重新采样。
    const apply = () => {
      const {width,height} = stage.getBoundingClientRect();
      view.x = Math.min(0,Math.max(width - width*view.scale,view.x));
      view.y = Math.min(0,Math.max(height - height*view.scale,view.y));
      Object.assign(image.style,{left:view.x + 'px',top:view.y + 'px',width:width*view.scale + 'px',height:height*view.scale + 'px'});
      const native = fitRatio()*view.scale;
      level.textContent = (view.scale<=1 ? '适应 · ' : '') + Math.round(native*100) + '%';
      stage.classList.toggle('pixels',native>=2);
      fit.hidden = view.scale<=1;
      stage.classList.toggle('zoomed',view.scale>1);
      if (!swapped && view.scale>=2 && node.original?.id && !node.svgSource) {
        swapped = true;
        try {
          const url = R.originalUrl(node.original.id);
          const full = new Image();
          full.onload = () => { if (image.isConnected) image.src = url; };
          full.src = url;
        } catch { /* 原图不在本机时继续用预览图 */ }
      }
    };
    const zoomAt = (clientX,clientY,next) => {
      const box = stage.getBoundingClientRect();
      const scale = Math.min(maxScale(),Math.max(1,next));
      const px = clientX - box.left, py = clientY - box.top;
      view.x = px - (px - view.x) * scale / view.scale;
      view.y = py - (py - view.y) * scale / view.scale;
      view.scale = scale;
      apply();
    };
    stage.addEventListener('wheel',(event) => {
      event.preventDefault();
      const speed = event.ctrlKey ? 0.01 : 0.0018;
      const delta = event.deltaMode===1 ? event.deltaY*16 : event.deltaY;
      zoomAt(event.clientX,event.clientY,view.scale*Math.exp(-delta*speed));
    },{passive:false});
    stage.addEventListener('dblclick',(event) => {
      event.preventDefault();
      zoomAt(event.clientX,event.clientY,view.scale>1 ? 1 : Math.max(2,1/fitRatio()));  // 双击：适应 ↔ 原生 100%（小图至少放大 2 倍）
    });
    stage.addEventListener('pointerdown',(event) => {
      if (view.scale<=1 || event.button!==0 || event.target.closest('button')) return;
      pan = {id:event.pointerId,x:event.clientX,y:event.clientY,vx:view.x,vy:view.y};
      stage.setPointerCapture(event.pointerId);
      stage.classList.add('panning');
    });
    stage.addEventListener('pointermove',(event) => {
      if (!pan || event.pointerId!==pan.id) return;
      view.x = pan.vx + event.clientX - pan.x;
      view.y = pan.vy + event.clientY - pan.y;
      apply();
    });
    const endPan = (event) => {
      if (!pan || event.pointerId!==pan.id) return;
      pan = null;
      stage.classList.remove('panning');
    };
    stage.addEventListener('pointerup',endPan);
    stage.addEventListener('pointercancel',endPan);
    stage.addEventListener('keydown',(event) => {
      const box = stage.getBoundingClientRect(), cx = box.left + box.width/2, cy = box.top + box.height/2;
      if (event.key==='+' || event.key==='=') { event.preventDefault(); zoomAt(cx,cy,view.scale*1.5); }
      else if (event.key==='-') { event.preventDefault(); zoomAt(cx,cy,view.scale/1.5); }
      else if (event.key==='0') { event.preventDefault(); zoomAt(cx,cy,1); }
      else if (event.key==='1') { event.preventDefault(); zoomAt(cx,cy,1/fitRatio()); }
    });
    fit.addEventListener('click',() => { view.scale = 1; view.x = 0; view.y = 0; apply(); });
    stage.zoomView = view;
    image.addEventListener('load',apply);
    apply();
  }

  function openErase(node) { openRepaint(node,true); }

  // erase：智能擦除，和局部重绘共用涂抹界面，提示词可以不填。
  function openRepaint(node,erase=false) {
    if (!canRepaint(node)) return;
    if (!erase && node.type==='result' && node.flow) return openFlowRepaint(node);
    if (!localGenerationEndpoint) return toast('请在本机预览中使用局部重绘');
    const id = esc(node.id);
    showDialog((erase ? '智能擦除 · ' : '局部重绘 · ') + node.name,
      '<div class="inline-actions repaint-tools">' +
      '<button type="button" class="button" data-action="repaint-mode" data-value="brush" aria-pressed="true">画笔</button>' +
      '<button type="button" class="button" data-action="repaint-mode" data-value="rectangle" aria-pressed="false">框选</button>' +
      '<label class="repaint-size"><span>笔刷大小</span><input type="range" aria-label="笔刷大小" data-repaint-size min="8" max="120" value="36"></label>' +
      button(null,'repaint-clear','清空选区') + '</div>' +
      '<div class="repaint-stage" style="--paint-ratio:' + node.width/node.height + '">' +
      '<img data-image-node="' + id + '" alt="' + esc(node.name) + '" draggable="false">' +
      '<canvas class="repaint-overlay" aria-label="涂抹或框选需要修改的区域"></canvas><span class="repaint-rectangle" hidden></span></div>' +
      '<label class="field"><span>' + (erase ? '要擦除什么（可不填）' : '重绘指令') + '</span><textarea class="note-editor repaint-instruction" data-repaint-prompt ' +
      'maxlength="' + (erase ? 500 : 4000) + '" placeholder="' + (erase ? '例如：背景里的路人' : '描述选区内需要修改的内容') + '"></textarea></label>' +
      (erase ? paidHint : '') +
      '<div class="inline-actions"><button type="button" class="button generate-button" data-action="repaint-submit" disabled>' +
      icon('spark') + (erase ? '擦除选区 · 1 次调用' : '重绘选区') + '</button></div>', 'repaint');
    const editor = CanvasRepaint.mount($('.repaint-overlay',dialog),$('.repaint-rectangle',dialog),node.width,node.height,(selectedArea) => {
      const submit = $('[data-action="repaint-submit"]',dialog);
      if (submit) submit.disabled = !selectedArea;
    });
    repaintEditor = {node,editor,erase};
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
    const {node,editor,erase} = repaintEditor;
    const prompt = erase ? IT.erasePrompt(promptField.value) : promptField.value.trim();
    if (!prompt) {
      promptField.focus();
      return toast('请输入重绘指令');
    }
    const mask = editor.dataUrl();
    if (!mask) return toast('请先涂抹或框选需要重绘的区域');
    const result = step(() => {
      const made = G.makeRepaintResult(state,node.id,{prompt,source:{dataUrl:node.dataUrl},mask:{dataUrl:mask}});
      return erase ? Object.assign(made,{name:node.name + '擦除'}) : made;
    });
    dialog.close();
    return runRepaint(result,erase ? '擦除' : undefined);
  }

  async function runRepaint(result,label='局部重绘') {
    if (!result?.repaint || repaintRuns.has(result.id)) return;
    const controller = new AbortController();
    repaintRuns.set(result.id,controller);
    result.status = 'running';
    result.error = '';
    setSelection('node',result.id);
    reveal(result);
    persist();
    let finished = false;
    try {
      const image = await R.repaintImage({...result.repaint,processing:{denoise:true}},{signal:controller.signal});
      if (lookup(result.id)!==result || controller.signal.aborted) return;
      Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',error:'',repaint:null});
      finished = true;
      toast(label + '完成，结果已连回原图');
    } catch (error) {
      if (lookup(result.id)!==result) return;
      if (controller.signal.aborted) {
        if (controller.signal.reason!==userCancel) return;
        result.status = 'error';
        result.error = '已取消重绘，可以重试。';
        return;
      }
      result.status = 'error';
      result.error = error.message || label + '失败，请重试';
      report(error);
    } finally {
      if (repaintRuns.get(result.id)===controller) repaintRuns.delete(result.id);
      renderGraph();
      if (selected?.id===result.id) renderDetails();
      if (finished) persistNow();
      else persist();
    }
  }

  // ================= 精修（本机 anime-art-coach，0 次调用） =================
  // 默认页是第 26 轮整图串色修复（mode: 'spills'），「经典精修」保留原来的强度 / 高光 / 护眼操作。
  const canSpillRepair = () => hasFn(R,'spillRepairImage') && hasFn(R,'spillRepairStatus');
  const canArtCoach = (node) => ['reference','result'].includes(node?.type) && canRepaint(node) && (hasFn(R,'artCoachImage') || canSpillRepair()) && Boolean(localGenerationEndpoint);
  let artCoachLast = {strength:0.65,highlight:'artist',protectEyes:true};
  let artCoachTab = 'spills';
  let artCoachOpening = 0;
  // 待用的保护蒙版只属于一张源图的当前像素；源图换了图就不再使用。
  let spillLock = null;
  let spillLockReading = 0;
  const spillLockFor = (node) => spillLock && node && spillLock.nodeId===node.id && spillLock.sourceDataUrl===node.dataUrl &&
    spillLock.width===node.width && spillLock.height===node.height ? spillLock : null;
  const isSpillRepair = (node) => node?.artCoach?.mode==='spills';
  const pixelCount = (value) => Number(value).toLocaleString('zh-CN');
  function spillSummaryText(params,short=false) {
    const summary = params?.summary;
    if (!summary) return '整图串色修复';
    if (!summary.changed) return short ? '未检测到改动' : '串色修复 · 未检测到改动，结果与原图相同';
    const parts = ['修复 ' + summary.applied + ' 处','改动 ' + pixelCount(summary.changed) + ' 像素'];
    if (!short || summary.conflicts) parts.push('冲突 ' + summary.conflicts);
    if (!short || summary.deferred) parts.push('待复核 ' + summary.deferred);
    if (!short && Number.isFinite(params.seconds)) parts.push('用时 ' + params.seconds.toFixed(1) + ' 秒');
    return (short ? '' : '串色修复 · ') + parts.join(' · ');
  }
  const artCoachSummary = (params) => params.mode==='spills' ? spillSummaryText(params) :
    '已精修 · 强度 ' + Number(params.strength).toFixed(2) + (params.highlight==='keep' ? ' · 保留高光' : '') + (params.protectEyes===false ? ' · 不保护眼睛' : '');

  function artCoachTabs(node,tab) {
    const item = (value,label,enabled) => '<button type="button" role="tab" data-action="artcoach-tab" data-id="' + esc(node.id) + '" data-value="' + value +
      '" aria-selected="' + (tab===value) + '" aria-pressed="' + (tab===value) + '"' + (enabled ? '' : ' disabled') + '>' + label + '</button>';
    // 「全部精修工具」不是标签页：始终可见，点开独立的完整算法工具（work/art-coach-tools.js）。
    return '<div class="seg ac-tabs" role="tablist" aria-label="精修方式">' + item('spills','整图串色修复 v26',canSpillRepair()) +
      item('classic','经典精修',hasFn(R,'artCoachImage')) + '</div>' +
      '<button type="button" class="button ac-all-tools" data-action="artcoach-tab" data-value="tools" data-id="' + esc(node.id) + '">' +
      icon('grid') + '全部精修工具</button>';
  }

  function spillLockHtml(node) {
    const lock = spillLockFor(node);
    const id = esc(node.id);
    const note = lock ? '已设置' + (lock.origin==='brush' ? '（画笔）' : '（上传）') + ' · 保护 ' + Math.round(lock.coverage*100) + '%' +
      (lock.coverage<0.001 ? ' · 全黑，等于不保护' : lock.coverage>0.999 ? ' · 全白，不会有改动' : '') : '未设置，整图都可修复';
    return '<div class="ac-lock" role="group" aria-label="保护蒙版"><div class="ac-lock-head"><span>保护区</span><output id="ac-lock-state">' + esc(note) + '</output></div>' +
      '<div class="ac-lock-actions">' +
      '<button type="button" class="button subtle" data-action="artcoach-lock-draw" data-id="' + id + '">' + icon('brush') + '画笔圈出</button>' +
      '<button type="button" class="button subtle" data-action="artcoach-lock-upload" data-id="' + id + '">' + icon('upload') + '上传灰度 PNG</button>' +
      (lock ? '<button type="button" class="button subtle" data-action="artcoach-lock-clear" data-id="' + id + '">清除</button>' : '') + '</div>' +
      '<p class="ac-hint">白色为保护区（不会改动）。上传的 PNG 需与源图同为 ' + esc(shownSize(node.width,node.height)) + '。</p></div>';
  }

  // 设置卡片贴在节点右侧弹出，可返回节点操作，不遮住画布。环境检查期间先显示「检查中」，晚到的结果不会盖住别的菜单。
  async function openArtCoach(node,tab=artCoachTab) {
    if (!canArtCoach(node)) return toast('请先选中一张已就绪的位图（参考图或生成结果）');
    const spills = tab!=='classic' ? canSpillRepair() : !hasFn(R,'artCoachImage');
    artCoachTab = spills ? 'spills' : 'classic';
    const ticket = ++artCoachOpening;
    const anchor = document.querySelector('article[data-node="' + CSS.escape(node.id) + '"]') || canvas;
    const head = artCoachTabs(node,artCoachTab);
    const options = {kind:'artcoach',id:node.id,side:'right',className:'artcoach-card',title:'精修去 AI 味',note:'本机算法 · 0 次调用',back:node.id};
    placeMenu(anchor,head + '<div class="ac-body" aria-busy="true"><p class="ac-hint">正在检查本机环境…</p></div>',options);
    const status = await (spills ? R.spillRepairStatus() : R.artCoachStatus());
    if (ticket!==artCoachOpening || lookup(node.id)!==node || currentMenu?.kind!=='artcoach' || currentMenu.id!==node.id) return;
    if (!canArtCoach(node)) return closePopover();
    if (!status.ready) {
      return placeMenu(anchor,head + '<div class="ac-body"><p>' + esc(status.reason || (spills ? '本机串色修复环境还没有就绪。' : '本机精修环境还没有就绪。')) + '</p>' +
        '<p class="ac-hint">安装只需一次，装好后重启本机预览即可使用。' + (spills && hasFn(R,'artCoachImage') ? '也可以切到「经典精修」。' : '') + '</p></div>',options);
    }
    if (spills) {
      return placeMenu(anchor,head + '<div class="ac-body">' +
        '<p class="ac-hint">整图检测相邻色块之间渗进的串色并修回原色，不改透明度、不调用模型。约 10 秒；结果新建在右侧并附改动蒙版，原图不变。</p>' +
        spillLockHtml(node) +
        '<button type="button" class="button generate-button ac-run" data-action="artcoach-run" data-value="spills" data-id="' + esc(node.id) + '">' + icon('wand') + '修复串色</button>' +
        (status.version ? '<p class="ac-hint ac-version">' + esc(status.version) + '</p>' : '') + '</div>',options);
    }
    const p = artCoachLast;
    placeMenu(anchor,head + '<div class="ac-body">' +
      '<p class="ac-hint">减淡过度渲染和塑料感反光，保留渐变、浅色褶皱和发丝高光。约 10 秒，不消耗积分；结果新建在右侧，原图不变。</p>' +
      '<label class="ac-row"><span>强度 <output id="ac-strength-value">' + p.strength.toFixed(2) + '</output></span>' +
      '<input type="range" id="ac-strength" aria-label="精修强度" min="0.3" max="1" step="0.05" value="' + p.strength + '"></label>' +
      '<p class="ac-hint">越高改得越多；画面被压平时调低。</p>' +
      '<label class="processing-toggle ac-check"><input type="checkbox" id="ac-keep-highlight"' + (p.highlight==='keep' ? ' checked' : '') + '><span>保留高光（只整理阴影与描线）</span></label>' +
      '<label class="processing-toggle ac-check"><input type="checkbox" id="ac-protect-eyes"' + (p.protectEyes ? ' checked' : '') + '><span>保护眼睛</span></label>' +
      '<button type="button" class="button generate-button ac-run" data-action="artcoach-run" data-id="' + esc(node.id) + '">' + icon('wand') + '精修</button></div>',
    options);
  }

  // 全部精修工具：由独立模块 CanvasArtCoachTools 提供界面与算法；这里只负责打开它，以及在「放回画布」时新建已就绪的结果。
  // 结果是普通位图结果（不带 artCoach 重试配置），放在原图右侧并以「精修」连线；原图不变，可撤销，立即保存。
  function openArtCoachTools(node) {
    closePopover();
    const tools = globalThis.CanvasArtCoachTools;
    if (!hasFn(tools,'open')) return toast('全部精修工具还没有加载，请更新画布');
    if (!['reference','result'].includes(node?.type) || !canRepaint(node) || lookup(node.id)!==node) return toast('请先选中一张已就绪的位图（参考图或生成结果）');
    const owner = state;
    const nodes = G.snapshotGraph(state).nodes;
    const source = nodes.find((item) => item.id===node.id) || {...node};
    const placed = new Map();
    try {
      tools.open({source,nodes,
        onImage: (image) => placeArtCoachToolImage(owner,source,image,placed).catch(report),
        onError: (error) => report(error)});
    } catch (error) {
      report(error);
    }
  }

  async function placeArtCoachToolImage(owner,origin,image,placed) {
    const dataUrl = typeof image?.dataUrl==='string' ? image.dataUrl : '';
    if (!/^data:image\//i.test(dataUrl)) throw new Error('精修工具没有返回有效的图像');
    if (state!==owner) return toast('画布已切换，结果没有放回');
    const jobId = typeof image.jobId==='string' || Number.isFinite(image.jobId) ? String(image.jobId) : '';
    const again = jobId && lookup(placed.get(jobId));
    if (again && again.dataUrl===dataUrl) {
      setSelection('node',again.id);
      reveal(again);
      return toast('这张结果已经放回画布');
    }
    let width = Math.round(Number(image.width)), height = Math.round(Number(image.height));
    if (!(width>0 && height>0)) {
      const probe = new Image();
      probe.src = dataUrl;
      await probe.decode();
      width = probe.naturalWidth;
      height = probe.naturalHeight;
      if (state!==owner) return toast('画布已切换，结果没有放回');
    }
    const source = lookup(origin.id);
    const base = source?.name || origin.name || '图片';
    const name = String(image.name || '').trim().replace(/\.[^.\s]{1,5}$/,'') || base + '精修';
    checkpoint();
    let result;
    try {
      const spot = source ? spotRightOf(source) : freeSpot();
      result = G.addNode(state,'result',{x:spot.x,y:spot.y,name,dataUrl,width,height,status:'ready'});
    } catch (error) {
      return report(error);
    }
    // 原图还在且能连：沿用「精修」连线；连不上就只放结果，不打断。
    if (source && source.id!==result.id) {
      try { G.connect(state,source.id,result.id,G.artCoachRole); } catch { /* 无法连线时保留独立结果 */ }
    }
    if (jobId) placed.set(jobId,result.id);
    setSelection('node',result.id);
    reveal(result);
    persistNow();
    toast('已放回画布' + (source && state.edges.some((edge) => edge.source===source.id && edge.target===result.id) ? '，结果已连到原图右侧' : ''));
  }

  // 保护区画笔：复用局部重绘的画笔 / 框选编辑器（repaint-mode、repaint-clear、笔刷大小都照旧生效），只换掉提交按钮。
  function openSpillLockEditor(node) {
    if (!canArtCoach(node)) return toast('源图已不可用，请重新选择');
    const id = esc(node.id);
    showDialog('画出保护区 · ' + node.name,
      '<p class="ac-hint">涂抹或框选不想被改动的区域（例如需要保留的花纹、刻意的撞色）。重新画会替换当前保护区。</p>' +
      '<div class="inline-actions repaint-tools">' +
      '<button type="button" class="button" data-action="repaint-mode" data-value="brush" aria-pressed="true">画笔</button>' +
      '<button type="button" class="button" data-action="repaint-mode" data-value="rectangle" aria-pressed="false">框选</button>' +
      '<label class="repaint-size"><span>笔刷大小</span><input type="range" aria-label="笔刷大小" data-repaint-size min="8" max="120" value="36"></label>' +
      button(null,'repaint-clear','清空') + '</div>' +
      '<div class="repaint-stage" style="--paint-ratio:' + node.width/node.height + '">' +
      '<img data-image-node="' + id + '" alt="' + esc(node.name) + '" draggable="false">' +
      '<canvas class="repaint-overlay" aria-label="涂抹或框选需要保护的区域"></canvas><span class="repaint-rectangle" hidden></span></div>' +
      '<div class="inline-actions"><button type="button" class="button generate-button" data-action="artcoach-lock-apply" data-id="' + id + '" disabled>' +
      icon('check') + '使用此保护区</button></div>','repaint spill-lock');
    const editor = CanvasRepaint.mount($('.repaint-overlay',dialog),$('.repaint-rectangle',dialog),node.width,node.height,(selectedArea) => {
      const apply = $('[data-action="artcoach-lock-apply"]',dialog);
      if (apply) apply.disabled = !selectedArea;
    });
    repaintEditor = {node,editor,purpose:'spill-lock'};
    loadCardImages(dialog);
  }

  async function setSpillLock(node,input,origin) {
    const ticket = ++spillLockReading;
    const sourceDataUrl = node.dataUrl;
    try {
      const mask = await R.spillLockMask(input,{width:node.width,height:node.height,scale:origin==='brush'});
      if (ticket!==spillLockReading || lookup(node.id)!==node || node.dataUrl!==sourceDataUrl) return;
      spillLock = {...mask,nodeId:node.id,sourceDataUrl,origin};
      toast('已设置保护区（保护 ' + Math.round(mask.coverage*100) + '%）' + (mask.converted && origin==='upload' ? '，已按亮度转成灰度 PNG' : ''));
      openArtCoach(node,'spills');
    } catch (error) {
      if (ticket===spillLockReading) report(error);
    }
  }

  function applySpillLockEditor() {
    if (repaintEditor?.purpose!=='spill-lock') return;
    const {node,editor} = repaintEditor;
    const mask = editor.dataUrl();
    if (!mask) return toast('请先涂抹或框选需要保护的区域');
    dialog.close();
    if (lookup(node.id)!==node) return;
    return setSpillLock(node,mask,'brush');
  }

  let spillLockTarget = null;
  function chooseSpillLock(node) {
    spillLockTarget = node.id;
    maskInput.value = '';
    maskInput.click();
  }

  function startArtCoach(source,mode) {
    if (mode==='spills') return startSpillRepair(source);
    const strength = Number($('#ac-strength')?.value);
    artCoachLast = {
      strength: Number.isFinite(strength) ? Math.min(1,Math.max(0.3,strength)) : 0.65,
      highlight: $('#ac-keep-highlight')?.checked ? 'keep' : 'artist',
      protectEyes: $('#ac-protect-eyes')?.checked !== false,
    };
    closePopover();
    if (!canArtCoach(source)) return toast('源图已不可用，请重新选择');
    checkpoint();
    let result;
    try {
      result = G.makeArtCoachResult(state,source.id,artCoachLast);
    } catch (error) {
      return report(error);
    }
    renderGraph();
    runArtCoach(result);
  }

  function startSpillRepair(source) {
    closePopover();
    if (!canArtCoach(source) || !canSpillRepair()) return toast('源图已不可用，请重新选择');
    const lock = spillLockFor(source);
    checkpoint();
    let result;
    try {
      result = G.makeArtCoachResult(state,source.id,{mode:'spills',...(lock ? {editLock:{dataUrl:lock.dataUrl}} : {})});
    } catch (error) {
      return report(error);
    }
    renderGraph();
    runArtCoach(result);
  }

  async function runArtCoach(result) {
    if (!result?.artCoach || artCoachRuns.has(result.id)) return;
    const spills = isSpillRepair(result);
    if (spills ? !canSpillRepair() : !hasFn(R,'artCoachImage')) return toast('当前内核不支持这种精修，请更新画布');
    const controller = new AbortController();
    artCoachRuns.set(result.id,controller);
    result.status = 'running';
    result.error = '';
    // 重试前清掉上一次的统计和改动蒙版，免得失败后仍显示旧数字。
    if (spills) result.artCoach = G.normalizeArtCoach({mode:'spills',source:result.artCoach.source,editLock:result.artCoach.editLock});
    setSelection('node',result.id);
    reveal(result);
    renderGraph();
    persist();
    let finished = false;
    const label = spills ? '串色修复' : '精修';
    try {
      if (spills) {
        const {source,editLock} = result.artCoach;
        const image = await R.spillRepairImage({source,editLock:editLock || null,width:result.width,height:result.height},{signal:controller.signal});
        if (lookup(result.id)!==result || controller.signal.aborted) return;
        Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',error:'',svgSource:'',media:null,transparency:'',
          artCoach:G.normalizeArtCoach({...result.artCoach,changed:{dataUrl:image.changedDataUrl},summary:image.summary,
            ...(image.version ? {version:image.version} : {}),...(Number.isFinite(image.seconds) ? {seconds:image.seconds} : {})})});
        finished = true;
        const seconds = Number.isFinite(image.seconds) ? '（' + image.seconds.toFixed(1) + ' 秒）' : '';
        toast(image.summary.changed ? '串色修复完成' + seconds + '：' + spillSummaryText(result.artCoach,true) + '，结果已连到原图右侧' :
          '没有检测到需要修复的串色' + seconds + '，结果与原图相同');
      } else {
        const {source,strength,highlight,protectEyes} = result.artCoach;
        const image = await R.artCoachImage({source,strength,highlight,protectEyes},{signal:controller.signal});
        if (lookup(result.id)!==result || controller.signal.aborted) return;
        Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',error:'',svgSource:'',media:null,
          transparency:image.transparency || '',
          artCoach:{...result.artCoach,...(image.version ? {version:image.version} : {}),...(Number.isFinite(image.seconds) ? {seconds:image.seconds} : {})}});
        finished = true;
        toast('精修完成' + (Number.isFinite(image.seconds) ? '（' + image.seconds.toFixed(1) + ' 秒）' : '') + '，结果已连到原图右侧');
      }
    } catch (error) {
      if (lookup(result.id)!==result) return;
      if (controller.signal.aborted) {
        if (controller.signal.reason!==userCancel) return;
        result.status = 'error';
        result.error = '已取消' + label + '，可以重试。';
        return;
      }
      result.status = 'error';
      result.error = error.message || label + '失败，请重试';
      report(error);
    } finally {
      if (artCoachRuns.get(result.id)===controller) artCoachRuns.delete(result.id);
      renderGraph();
      if (selected?.id===result.id) renderDetails();
      if (finished) persistNow();
      else persist();
    }
  }

  function spillBadge(node) {
    if (!isSpillRepair(node) || node.status!=='ready' || !node.artCoach.summary) return '';
    const {changed,conflicts,deferred} = node.artCoach.summary;
    if (!changed) return '<span class="rl-badge info" title="第 26 轮串色修复没有检测到需要修复的串色，结果与原图相同">未检测到改动</span>';
    if (conflicts || deferred) return '<span class="rl-badge warn" title="' + esc((conflicts ? conflicts + ' 处冲突' : '') + (conflicts && deferred ? '、' : '') + (deferred ? deferred + ' 处待复核' : '') + '：这些位置没有自动修复，请在大图里对照改动蒙版检查。') + '">需复核</span>';
    return '';
  }

  // 大图预览里切换显示改动蒙版（白色为改动过的像素），与修复图同尺寸，放大镜照常可用。
  function toggleSpillMask(control,node) {
    const image = $('.dialog-image',dialog);
    if (!image || !isSpillRepair(node) || !node.artCoach.changed) return;
    const showing = control.getAttribute('aria-pressed')==='true';
    image.src = showing ? node.dataUrl : node.artCoach.changed.dataUrl;
    control.setAttribute('aria-pressed',String(!showing));
    control.lastChild.textContent = showing ? '显示改动蒙版' : '显示修复结果';
  }

  function spillMaskNode(node) {
    const mask = isSpillRepair(node) ? node.artCoach.changed?.dataUrl : '';
    if (!mask) return toast('这张结果没有改动蒙版');
    if (dialog.open) dialog.close();
    const created = step(() => G.addNode(state,'reference',{name:node.name + '改动蒙版',dataUrl:mask,width:node.width,height:node.height,
      x:node.x + cardSize + 110,y:node.y}));
    setSelection('node',created.id);
    reveal(created);
    persistNow();
    toast('改动蒙版已存为参考节点');
  }

  // ================= UPdream（复用本机 CLI 登录；预估与确认分两步，确认凭证只用一次） =================
  /* UPDREAM_CORE_UI */
  const updreamLocal = () => hasFn(R.updream,'prepare') && ['http:','https:'].includes(location.protocol) && ['127.0.0.1','localhost','[::1]'].includes(location.hostname);
  const updreamUsedTickets = new Set();
  const updreamParamKeys = ['ratio','resolution','quality','duration','mode','audio','generateType','outputFormat'];
  let updreamForm = normalizeUpdreamForm(null);
  let ud = null;

  // 面板草稿随画布草稿保存；旧草稿没有这一项或字段不对时一律回落默认值。
  function normalizeUpdreamForm(value) {
    const source = value && typeof value==='object' && !Array.isArray(value) && value.version===1 ? value : {};
    const text = (item,limit) => typeof item==='string' ? item.slice(0,limit) : '';
    const digits = (item) => typeof item==='string' && /^[0-9]{1,24}$/.test(item) ? item : '';
    const params = source.params && typeof source.params==='object' && !Array.isArray(source.params) ? Object.fromEntries(Object.entries(source.params)
      .filter(([key,item]) => updreamParamKeys.includes(key) && ((typeof item==='string' && item.length<=128) || typeof item==='boolean' || Number.isSafeInteger(item)))) : {};
    return {version:1,type:Object.hasOwn(G.updreamKinds,source.type) ? source.type : 'image',teamId:digits(source.teamId),projectId:digits(source.projectId),
      model:typeof source.model==='string' && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(source.model) ? source.model : '',
      prompt:text(source.prompt,12000),refs:text(source.refs,70000),params,extra:normalizeUpdreamExtra(source.extra)};
  }

  const updreamStatusLabels = {submitted:'已提交',queued:'排队中',pending:'排队中',waiting:'排队中',created:'已创建',running:'生成中',processing:'生成中',in_progress:'生成中',generating:'生成中'};
  function updreamStatusLabel(status) {
    const value = String(status || '').toLowerCase();
    const phase = G.updreamPhase(value);
    if (phase==='done') return '已完成';
    if (phase==='failed') return ['cancelled','canceled','aborted'].includes(value) ? '已取消' : ['timeout','timed_out','expired'].includes(value) ? '已超时' : '失败';
    return updreamStatusLabels[value] || (value ? value : '已提交');
  }

  function updreamElapsed(node) {
    const since = node.updream.submittedAt;
    if (!since) return '';
    const minutes = Math.floor((Date.now() - since)/60000);
    return minutes < 1 ? '不到 1 分钟' : minutes < 60 ? minutes + ' 分钟' : Math.floor(minutes/60) + ' 小时 ' + (minutes%60) + ' 分';
  }

  function updreamMeta(node) {
    const task = node.updream;
    const kind = G.updreamKinds[task.type];
    if (node.status==='ready') return (updreamPictureless(node) ? (task.type==='text' ? (task.resultText || '').length + ' 字' : node.media?.duration ? CanvasMedia.durationText(node.media.duration) : '音频') :
      shownSize(node.width,node.height)) + (node.svgSource ? ' · SVG' : task.fine ? node.transparency ? ' · 精细透明' : ' · 白底图（未合成透明）' : node.transparency==='native' ? ' · 透明' : '') + ' · UPdream ' + kind;
    if (node.status==='error') return (G.updreamPhase(task.taskStatus)==='failed' ? '失败：' : '') + (node.error || '未完成').split('\n')[0];
    if (node.status==='running') {
      const elapsed = Math.floor((Date.now() - (task.submittedAt || Date.now()))/60000);
      return 'UPdream ' + (fineStage(task) || updreamStatusLabel(task.taskStatus)) + (elapsed >= 1 ? ' · ' + elapsed + ' 分钟' : '');
    }
    return 'UPdream 任务 ' + task.taskId;
  }

  function updreamMedia(node) {
    const task = node.updream;
    if (node.status==='ready' && updreamPictureless(node)) return updreamReadyMedia(node);
    const text = node.status==='running' && task.fine ? 'UPdream ' + fineStage(task) + '…' : fineHeld(node) ? '白底图已完成，黑底图还没有提交' : node.status==='running' ? (G.updreamPhase(task.taskStatus)==='done' ? '正在载入结果…' : 'UPdream ' + updreamStatusLabel(task.taskStatus) + '…') :
      node.status==='error' ? (G.updreamPhase(task.taskStatus)==='done' ? '结果已生成，未能载入画布' : updreamStatusLabel(task.taskStatus)==='失败' ? '任务失败' : '已暂停查询') : '尚未载入结果';
    const link = task.resultUrls[0] ? '<button type="button" class="button subtle" data-action="updream-link" data-id="' + esc(node.id) + '">' + icon('link') + '打开结果外链</button>' : '';
    return '<div class="node-media updream-media" data-id="' + esc(node.id) + '">' + icon(node.status==='running' ? 'clock' : task.type==='video' ? 'camera' : task.type==='text' ? 'document' : udAudioType(task.type) ? 'mic' : 'image') +
      '<span>' + esc(text) + '</span><small>任务 ' + esc(task.taskId) + '</small>' + link + '</div>';
  }

  // 外链只来自任务结果（本机服务已过滤成公网 HTTPS），新窗口打开且不带来源。
  function openUpdreamLink(node) {
    const url = node?.updream?.resultUrls?.[0];
    if (!url || !G.publicHttpsUrl(url)) return toast('这个任务没有可打开的结果地址');
    const opened = window.open(url,'_blank','noopener,noreferrer');
    if (opened) opened.opener = null;
  }

  const updreamSleep = (ms,signal) => new Promise((done) => {
    const timer = setTimeout(done,ms);
    signal.addEventListener('abort',() => { clearTimeout(timer); done(); },{once:true});
  });

  function stopUpdreamPoll(node,message) {
    const run = updreamPolls.get(node.id);
    if (!run) return;
    run.controller.abort();
    updreamPolls.delete(node.id);
    if (lookup(node.id)===node && node.status==='running') {
      node.status = 'error';
      node.error = message;
    }
    renderGraph();
    renderUpdream();
    persist();
  }

  // 查询任务直到终态，完成后由本机服务按任务 ID 取回字节并回填。晚到的响应（节点被删、被替换、手动重查）一律丢弃。
  async function pollUpdream(node,{delayMs=0,restart=false,approved=false}={}) {
    if (!node?.updream || lookup(node.id)!==node || !updreamLocal()) return;
    const previous = updreamPolls.get(node.id);
    if (previous) {
      if (!restart) return;
      previous.controller.abort();
    }
    const run = {controller:new AbortController()};
    updreamPolls.set(node.id,run);
    const live = () => updreamPolls.get(node.id)===run && lookup(node.id)===node && !run.controller.signal.aborted;
    // 调用方负责重画（settleRuns 里不能中途渲染）。
    node.status = 'running';
    node.error = '';
    let failures = 0;
    let wait = delayMs;
    try {
      while (true) {
        if (wait) await updreamSleep(wait,run.controller.signal);
        if (!live()) return;
        let task;
        try {
          task = await R.updream.task(node.updream,{signal:run.controller.signal});
        } catch (error) {
          if (!live()) return;
          failures++;
          // 参数、权限、登录类错误不会自己好；网络和 CLI 繁忙最多退避重试 5 次。
          if ([400,401,402,403,404].includes(error.status) || failures>=5) {
            node.status = 'error';
            node.error = (error.message || '查询 UPdream 任务失败。') + ' 可点「重新查询」。';
            return;
          }
          wait = Math.min(30_000,4_000*2**failures);
          continue;
        }
        if (!live()) return;
        failures = 0;
        node.updream = {...node.updream,taskStatus:G.normalizeUpdream({...node.updream,taskStatus:task.status}).taskStatus,
          resultUrls:G.normalizeUpdream({...node.updream,resultUrls:task.resultUrls}).resultUrls,checkedAt:Date.now(),
          ...(node.updream.type==='text' && task.resultText ? {resultText:task.resultText} : {})};
        const phase = G.updreamPhase(node.updream.taskStatus);
        if (phase==='failed') {
          node.status = 'error';
          if (node.updream.fine?.step==='black') { fineBack(node); return; }
          node.error = 'UPdream 任务' + updreamStatusLabel(node.updream.taskStatus) + '，请到 UPdream 项目查看原因。';
          return;
        }
        if (phase==='done' && node.updream.fine && node.updream.fine.step!=='black') {
          renderGraph();
          if (!await fineNext(node,run,live,approved)) return;
          approved = false;
          wait = 3_000;
          continue;
        }
        if (phase==='done') {
          renderGraph();
          await loadUpdreamResult(node,run,live);
          return;
        }
        renderGraph();
        renderUpdream();
        persist();
        const elapsed = Date.now() - (node.updream.submittedAt || Date.now());
        if (elapsed > 6*3600_000) {
          node.status = 'error';
          node.error = '等待超过 6 小时，已停止自动查询，可点「重新查询」。';
          return;
        }
        wait = elapsed < 60_000 ? 4_000 : elapsed < 600_000 ? 8_000 : 20_000;
      }
    } finally {
      if (updreamPolls.get(node.id)===run) {
        updreamPolls.delete(node.id);
        if (lookup(node.id)===node) {
          if (node.status==='running') { node.status = 'error'; node.error = node.error || '查询已中断，可点「重新查询」。'; }
          renderGraph();
          renderUpdream();
          persistNow();
        }
      }
    }
  }

  async function loadUpdreamResult(node,run,live) {
    if (node.updream.type==='text') {
      node.status = node.updream.resultText ? 'ready' : 'error';
      node.error = node.updream.resultText ? '' : '任务已完成，但没有返回文本，请到 UPdream 项目查看。';
      if (node.status==='ready') toast('UPdream 文本已回填到画布');
      return;
    }
    try {
      const media = await R.updream.result({...node.updream,index:0},{signal:run.controller.signal});
      if (!live()) return;
      if (node.updream.fine) return await fineFinish(node,run,live,media);
      Object.assign(node,{dataUrl:media.dataUrl,width:media.width,height:media.height,media:media.media || null,status:'ready',error:'',
        svgSource:G.normalizeSvgSource(media.svgSource),transparency:media.transparency || ''});
      const asked = node.updream.params || {};
      toast(media.svgPreviewOnly ? 'SVG 含画布不支持的内容，已放入 PNG 预览；原 SVG 请用外链打开' :
        asked.transparent_background && !media.transparency ? 'UPdream 图片已回填，但这次结果没有透明像素' :
        'UPdream ' + (media.svgSource ? 'SVG ' : media.transparency ? '透明 PNG ' : G.updreamKinds[node.updream.type]) + '已回填到画布');
    } catch (error) {
      if (!live()) return;
      node.status = 'error';
      node.error = '任务已完成，但结果没能载入画布：' + (error.message || '载入失败') + (node.updream.resultUrls.length ? ' 可先打开外链查看。' : '');
    }
  }

  // 「重新查询 / 重新载入 / 查询状态」只会查询已提交的任务，永远不会再提交一次。
  // 唯一例外是精细透明的「继续出黑底图」：按钮写明积分，只有用户点了才提交。
  function refreshUpdream(node,approved=false) {
    if (!node?.updream) return;
    if (!updreamLocal()) return toast('请在本机预览中查询 UPdream 任务');
    if (fineHeld(node) && !approved) return toast('白底图已完成，请点卡片上的「继续出黑底图」');
    pollUpdream(node,{restart:true,approved});
    renderGraph();
    renderUpdream();
  }

  // ---- 面板 ----
  function openUpdream(generator=null,anchor=null,requestQuote=false) {
    if (generator && currentMenu?.kind==='provider' && currentMenu.anchor===anchor && !requestQuote) return dismissMenu();
    closePopover();
    dropUpdreamPanel();
    const form = generator ? normalizeUpdreamForm(generator.updreamSettings) : updreamForm;
    const panel = {generator,form,board:state,requestQuote,selectedCloud:Boolean(generator?.updreamSettings),
      status:{loading:false,data:null,error:''},projects:udProjectsState(null,false),
      models:{loading:false,list:[],error:'',type:null,stale:''},preview:null,preparing:false,submitting:false,notice:'',error:'',
      controllers:new Set(),latest:{},tokens:{status:0,projects:0,models:0,prepare:0},timer:0};
    if (generator) {
      anchor ||= $('.provider-pill',details);
      if (!anchor || lookup(generator.id)!==generator) return;
      placeMenu(anchor,'<div id="ud-inline" class="ud-panel"></div>',{kind:'provider',id:generator.id,className:'provider-menu'});
      anchor.setAttribute('aria-expanded','true');
    } else {
      showDialog('UPdream 生成','<div class="ud-panel" id="ud-panel"></div>','updream');
    }
    ud = panel;
    panel.timer = setInterval(() => updreamTick(panel),1000);
    renderUpdream();
    if (generator && !form.projectId) form.projectId = udLastProject();
    if (updreamLocal()) loadUpdreamStatus();
  }

  function dropUpdreamPanel() {
    if (!ud) return;
    for (const controller of ud.controllers) controller.abort();
    clearInterval(ud.timer);
    if (udPlayer && !lookup(udPlayer.key)) udStopAudio();
    ud = null;
  }

  const udLive = (panel) => Boolean(panel) && ud===panel && panel.board===state && (panel.generator ?
    currentMenu?.kind==='provider' && lookup(panel.generator.id)===panel.generator : dialog.open && dialog.classList.contains('updream'));

  function rememberProvider(panel) {
    if (!panel.generator) return persist();
    if (!udLive(panel) || !panel.selectedCloud) return;
    const model = updreamModelOf(panel);
    const params = {};
    if (model) {
      for (const [key,,options,fallback] of updreamParamFields(model)) {
        params[key] = updreamParamValue(key,options,fallback);
      }
      if (panel.form.type==='video' && model.supportsAudio) params.audio = panel.form.params.audio ?? model.defaultAudio;
    }
    const next = G.normalizeUpdreamSettings({...panel.form,params:model ? params : panel.form.params,
      label:model?.label || (panel.form.model===panel.generator.updreamSettings?.model ? panel.generator.updreamSettings.label : '')});
    if (JSON.stringify(next)===JSON.stringify(panel.generator.updreamSettings)) return;
    checkpoint('provider:' + panel.generator.id);
    panel.generator.updreamSettings = next;
    persist();
    renderBar();
    placeProvider();
  }

  // 底栏重画后原来的按钮已不在页面上，先换成新的再定位。
  function placeProvider() {
    if (currentMenu?.kind!=='provider') return;
    if (!currentMenu.anchor?.isConnected) currentMenu.anchor = $('.provider-pill',details);
    if (!currentMenu.anchor) return;
    currentMenu.anchor.setAttribute('aria-expanded','true');
    positionPopover(currentMenu.anchor,currentMenu);
  }

  function localProvider() {
    const generator = ud?.generator;
    if (!generator || ud.submitting || ud.uploading) return;
    ud.selectedCloud = false;
    ud.form = normalizeUpdreamForm({version:1,type:ud.form.type});
    Object.assign(ud,{preview:null,error:'',notice:''});
    if (generator.updreamSettings) {
      checkpoint('provider:' + generator.id);
      delete generator.updreamSettings;
      persist();
      renderBar();
    }
    settleUpdreamProject(ud);
    renderUpdream();
  }

  // ---- 本机 CLI 的登录状态、项目和模型目录：打开画布时检查一次，之后开窗口直接用这份缓存 ----
  // 只保存已登录时读到的清单，不含凭证；检查失败（例如断网）就沿用上次的，报价和提交始终实时查询。
  const udCacheKey = 'canvas-updream-cache';
  const udCache = {status:null,projects:{},models:{},warm:null};
  try {
    const saved = JSON.parse(localStorage.getItem(udCacheKey) || 'null');
    if (saved?.version===2 && saved.status?.installed && saved.status.authenticated && saved.projects && saved.models) {
      Object.assign(udCache,{status:saved.status,projects:saved.projects,models:saved.models});
    }
  } catch { /* 缓存可有可无 */ }
  function saveUpdreamCache() {
    const {status,projects,models} = udCache;
    try { if (status) localStorage.setItem(udCacheKey,JSON.stringify({version:2,status,projects,models})); else localStorage.removeItem(udCacheKey); } catch { /* 缓存可有可无 */ }
  }
  function forgetUpdreamCache() {
    Object.assign(udCache,{status:null,projects:{},models:{}});
    saveUpdreamCache();
  }
  // 从没用过 UPdream 的画布不去启动 CLI；第一次打开窗口时才检查。
  function warmUpdream() {
    if (!updreamLocal() || !udCache.status || udCache.warm) return;
    udCache.warm = (async () => {
      try {
        const status = await R.updream.status({});
        if (!status.installed || !status.authenticated) {
          forgetUpdreamCache();
          if (udLive(ud) && !ud.submitting) loadUpdreamStatus(true);
          return;
        }
        const old = udCache.projects;
        const fresh = {};
        const projects = async (team) => {
          let list = [], page = 0, total = 0;
          do {
            const value = await R.updream.projects({team,page:++page,size:updreamProjectPage});
            list = udMergeProjects(list,value.projects);
            total = value.total;
          } while (page<old[team].page && page*updreamProjectPage<total);
          fresh[team] = {list,page,total};
        };
        const models = async (type) => { const value = await R.updream.catalogue(type,{}); udCache.models[type] = {list:value.models,voices:value.voices}; };
        await Promise.allSettled([...Object.keys(old).map(projects),...Object.keys(udCache.models).map(models)]);
        Object.assign(udCache.projects,fresh);
        saveUpdreamCache();
      } catch { /* 连不上就沿用上次的缓存 */ }
      finally { udCache.warm = null; }
    })();
  }

  function selectCloudModel(id) {
    if (!ud?.generator || ud.submitting || !ud.models.list.some((model) => model.value===id)) return;
    ud.selectedCloud = true;
    if (ud.form.model!==id) {
      ud.form.model = id;
      ud.form.params = {};
      ud.preview = null;
      ud.error = '';
    }
    rememberProvider(ud);
    renderUpdream();
  }

  // 同一槽位的新请求会中止旧请求（换团队、换类型时旧的项目 / 模型读取不再占着 CLI），旧结果也会因 token 不符被丢弃。
  async function udLoad(panel,slot,run) {
    const token = ++panel.tokens[slot];
    const controller = new AbortController();
    panel.latest[slot]?.abort();
    panel.latest[slot] = controller;
    panel.controllers.add(controller);
    try {
      return {ok:true,value:await run(controller.signal),token};
    } catch (error) {
      return {ok:false,error,token};
    } finally {
      panel.controllers.delete(controller);
      if (panel.latest[slot]===controller) panel.latest[slot] = null;
    }
  }

  async function loadUpdreamStatus(force=false) {
    const panel = ud;
    if (!panel) return;
    if (force) forgetUpdreamCache();
    if (udCache.status) panel.status = {loading:false,data:udCache.status,error:''};
    else {
      panel.status = {loading:true,data:null,error:''};
      renderUpdream();
      const result = await udLoad(panel,'status',(signal) => R.updream.status({signal}));
      if (!udLive(panel) || result.token!==panel.tokens.status) return;
      panel.status = result.ok ? {loading:false,data:result.value,error:''} : {loading:false,data:null,error:result.error.message};
      if (updreamReady(panel)) { udCache.status = result.value; saveUpdreamCache(); }
    }
    renderUpdream();
    if (!updreamReady(panel)) return;
    await Promise.all([loadUpdreamProjects(),loadUpdreamModels()]);
    if (!udLive(panel) || !panel.generator) return;
    // A previously selected project can be on a later page.
    while (panel.form.projectId && !panel.projects.list.some((item) => item.id===panel.form.projectId) &&
           udMoreProjects(panel.projects) && !panel.projects.moreLoading && !panel.projects.moreError) {
      await loadMoreUpdreamProjects();
      if (!udLive(panel)) return;
    }
    settleUpdreamProject(panel);
    renderUpdream();
    if (panel.requestQuote) {
      panel.requestQuote = false;
      if (!updreamDraft(panel).error) await prepareUpdream();
    }
  }

  const updreamReady = (panel) => Boolean(panel?.status.data?.installed && panel.status.data.authenticated);

  // 项目分页读取（本机服务每页最多 100 条）：第一页之后由用户点「加载更多项目」追加，已选项目保持不变。
  const updreamProjectPage = 50;
  function udProjectsState(team,loading) {
    return {loading,list:[],error:'',team,page:0,total:0,moreLoading:false,moreError:'',stale:''};
  }
  const udMoreProjects = (projects) => projects.page > 0 && projects.page*updreamProjectPage < projects.total;
  function udMergeProjects(list,rows) {
    const seen = new Set(list.map((item) => item.id));
    return list.concat(rows.filter((item) => !seen.has(item.id) && seen.add(item.id)));
  }

  // 从不替用户挑项目：已保存的项目可能在后续页，就先保留；全部页都载完仍找不到才清空，并提示重新选择。
  // 提示词栏的窗口不让用户选项目：沿用这个节点或上次用过的项目，都没有就用清单里第一个能写入的；确认提交前会显示项目名。
  const udProjectKey = 'canvas-updream-project';
  const udLastProject = () => { try { return localStorage.getItem(udProjectKey) || ''; } catch { return ''; } };
  function rememberUpdreamProject(project) {
    if (!project || project.teamId) return;
    try { localStorage.setItem(udProjectKey,project.id); } catch { /* 记不住就用默认的 */ }
  }
  function settleUpdreamProject(panel) {
    const {projects,form} = panel;
    if (panel.generator && projects.page) {
      if (projects.list.some((item) => item.id===form.projectId) || (form.projectId && udMoreProjects(projects) && !projects.moreError)) return;
      const last = udLastProject();
      form.projectId = (projects.list.find((item) => item.id===last) || projects.list.find((item) => !/view|read/i.test(item.permission || '')))?.id || '';
      return rememberProvider(panel);
    }
    const id = ud.form.projectId;
    if (!id || panel.projects.list.some((item) => item.id===id) || udMoreProjects(panel.projects)) return;
    panel.projects.stale = id;
    ud.form.projectId = '';
    persist();
  }

  function cacheUpdreamProjects({team,list,page,total}) {
    udCache.projects[team] = {list,page,total};
    saveUpdreamCache();
  }

  async function loadUpdreamProjects() {
    const panel = ud;
    if (!updreamReady(panel)) return;
    const team = ud.form.teamId;
    const cached = udCache.projects[team];
    if (cached) {
      panel.projects = {...udProjectsState(team,false),...cached};
      settleUpdreamProject(panel);
      return renderUpdream();
    }
    panel.projects = udProjectsState(team,true);
    renderUpdream();
    const result = await udLoad(panel,'projects',(signal) => R.updream.projects({team,page:1,size:updreamProjectPage,signal}));
    if (!udLive(panel) || result.token!==panel.tokens.projects || ud.form.teamId!==team) return;
    if (result.ok) {
      Object.assign(panel.projects,{loading:false,list:udMergeProjects([],result.value.projects),page:1,total:result.value.total});
      cacheUpdreamProjects(panel.projects);
      settleUpdreamProject(panel);
    } else Object.assign(panel.projects,{loading:false,error:result.error.message || '读取项目失败。'});
    renderUpdream();
  }

  async function loadMoreUpdreamProjects() {
    const panel = ud;
    const projects = panel?.projects;
    if (!udLive(panel) || !updreamReady(panel) || panel.submitting || projects.loading || projects.moreLoading
      || !udMoreProjects(projects) || projects.team!==ud.form.teamId) return;
    const team = projects.team;
    const page = projects.page + 1;
    projects.moreLoading = true;
    projects.moreError = '';
    renderUpdream();
    const result = await udLoad(panel,'projects',(signal) => R.updream.projects({team,page,size:updreamProjectPage,signal}));
    // 换了团队、重新读取第一页或关掉面板后，这一页一律丢弃。
    if (!udLive(panel) || result.token!==panel.tokens.projects || panel.projects!==projects || ud.form.teamId!==team) return;
    projects.moreLoading = false;
    if (result.ok) {
      Object.assign(projects,{list:udMergeProjects(projects.list,result.value.projects),page,total:result.value.total});
      cacheUpdreamProjects(projects);
      settleUpdreamProject(panel);
    } else projects.moreError = result.error.message || '读取更多项目失败。';
    renderUpdream();
  }

  async function loadUpdreamModels() {
    const panel = ud;
    if (!updreamReady(panel)) return;
    const type = ud.form.type;
    const cached = udCache.models[type];
    let result = {ok:true,value:cached && {models:cached.list,voices:cached.voices}};
    if (cached) panel.latest.models?.abort();
    else {
      panel.models = {loading:true,list:[],error:'',type,stale:''};
      renderUpdream();
      result = await udLoad(panel,'models',(signal) => R.updream.catalogue(type,{signal}));
      if (!udLive(panel) || result.token!==panel.tokens.models || ud.form.type!==type) return;
      if (result.ok) { udCache.models[type] = {list:result.value.models,voices:result.value.voices}; saveUpdreamCache(); }
    }
    panel.models = result.ok ? {loading:false,list:result.value.models,voices:result.value.voices,error:'',type,stale:''} : {loading:false,list:[],error:result.error.message,type,stale:''};
    // 从不替用户挑模型：保存的模型已下线就清空，等用户自己选。
    if (result.ok && ud.form.model && !panel.models.list.some((item) => item.value===ud.form.model)) {
      panel.models.stale = ud.form.model;
      ud.form.model = '';
      ud.form.params = {};
      persist();
    }
    renderUpdream();
  }

  const updreamModelOf = (panel) => panel?.models.type===ud.form.type ? panel.models.list.find((item) => item.value===ud.form.model) || null : null;

  // 模型支持的参数：[字段, 标签, 选项, 默认值]；值必须原样出自模型给出的选项。
  function updreamParamFields(model) {
    if (!model) return [];
    if (!['image','video'].includes(ud.form.type)) return [];
    const fields = ud.form.type==='image' ? [
      ['ratio','比例',model.ratios,model.defaultRatio],
      ['resolution','分辨率',model.resolutions,model.defaultResolution],
      ['quality','质量',model.qualities,model.defaultQuality],
      ['outputFormat','输出格式',model.outputFormats || [],''],
    ] : [
      ['generateType','生成方式',udModeOptions(model),'auto'],
      ['duration','时长',model.durations.map((item) => ({...item,label:item.label===String(item.value) ? item.value + ' 秒' : item.label})),model.defaultDuration],
      ['resolution','分辨率',model.resolutions,model.defaultResolution],
      ['ratio','比例',model.aspectRatios,model.defaultAspectRatio],
      ['mode','模式',model.modes,model.defaultMode],
    ];
    return fields.filter(([,,options]) => options.length);
  }

  function updreamParamValue(key,options,fallback) {
    const saved = ud.form.params[key];
    if (options.some((item) => item.value===saved)) return saved;
    if (options.some((item) => item.value===fallback)) return fallback;
    return options[0].value;
  }

  const updreamRefs = () => ud.form.refs.split(/\n+/).map((line) => line.trim()).filter(Boolean);

  // 把面板内容变成 prepare 请求；任何问题都给出第一条中文原因，并禁用「预估」。
  function updreamDraft(panel) {
    if (!updreamLocal()) return {error:'请在本机预览中使用 UPdream。'};
    if (!updreamReady(panel)) return {error:panel?.status.loading ? '正在检查本机 UPdream CLI…' : 'UPdream CLI 未就绪。'};
    if (panel.projects.loading) return {error:'正在读取项目…'};
    const project = panel.projects.list.find((item) => item.id===ud.form.projectId);
    if (!project && panel.generator) return {error:panel.projects.error ? '读取 UPdream 失败，请点右上角「重新读取」。' : 'UPdream 账号里还没有可用的项目，请先在 UPdream 网页新建一个。'};
    if (!project) return {error:panel.projects.error ? '项目读取失败，请点「重新检查」后再选择项目。' : ud.form.projectId ? '请选择项目：之前选的项目 ' + ud.form.projectId + ' 不在已载入的 ' + panel.projects.list.length + ' 个项目里，可点「加载更多项目」找到它。' :
      panel.projects.stale ? '之前选的项目 ' + panel.projects.stale + ' 已不可用，请选择项目。' : '请选择项目。'};
    if (panel.models.loading || panel.models.type!==ud.form.type) return {error:'正在读取模型…'};
    const model = updreamModelOf(panel);
    if (!model) return {error:panel.models.stale ? '之前选的模型 ' + panel.models.stale + ' 已不可用，请选择模型。' : '请选择模型。'};
    const prompt = panel.generator ? G.updreamPrompt(state,panel.generator) : ud.form.prompt.trim();
    if (panel.uploading) return {error:'正在上传素材…'};
    const limit = udPromptLimit(ud.form.type,model);
    if (!prompt && !udPromptOptional(panel,model)) return {error:ud.form.type==='audio' && model.supportsVoice ? '请输入要合成的文字。' : '请输入提示词。'};
    if (prompt.length > limit) return {error:'提示词超过该模型上限 ' + limit + ' 字。'};
    // 提示词栏的参考图就是连到节点上的图；还没传过的先留空，点「预估」时上传。
    const connected = panel.generator ? udConnected(panel) : null;
    if (connected?.missing) return {error:'有 ' + connected.missing + ' 张已连接的参考图还没有图片。'};
    const refs = connected ? connected.nodes.map((node) => udUploadCache.get(node.dataUrl)?.get(project.id) || '') : updreamRefs();
    const pending = refs.includes('');
    if (panel.generator) {
      for (const [key,,options] of updreamParamFields(model)) {
        const saved = ud.form.params[key];
        if (saved!==undefined && !options.some((item) => item.value===saved)) return {error:'已保存的规格已不可用，请重新选择。'};
      }
    }
    // 换类型后留下的地址只有对应输入框还在时才算数，不会悄悄丢掉或悄悄带上。
    const audios = panel.generator || ud.form.type==='image' || ud.form.type==='text' ? [] : udLines(ud.form.extra.audioRefs);
    const bad = [...refs.filter(Boolean),...audios].find((url) => !G.publicHttpsUrl(url));
    if (bad) return {error:'参考地址必须是公网 HTTPS：' + bad.slice(0,80)};
    if ((!connected && new Set(refs).size!==refs.length) || new Set(audios).size!==audios.length) return {error:'参考地址有重复。'};
    const refError = udRefError(panel,model,refs,audios);
    if (refError) return {error:refError};
    const extra = udExtraDraft(panel,model,audios);
    if (extra.error) return extra;
    const draft = {type:ud.form.type,projectId:project.id,model:model.value,prompt,...(ud.form.type==='music' ? {} : {referenceUrls:refs}),...extra.fields};
    const teamId = project.teamId || ud.form.teamId;
    if (teamId) draft.teamId = teamId;
    for (const [key,,options,fallback] of updreamParamFields(model)) draft[key] = updreamParamValue(key,options,fallback);
    if (draft.generateType==='auto') delete draft.generateType;
    if (!draft.outputFormat) delete draft.outputFormat;
    // 精细透明：先出白底图，本机服务只会看到普通的图片请求。
    const fine = draft.outputFormat==='fine';
    if (fine) {
      if (draft.ratio==='auto') return {error:'精细透明要两张图尺寸一致，请先选定画面比例，不要用自动。'};
      delete draft.outputFormat;
      draft.prompt += '\n\n' + CanvasFineMatte.whiteNote;
      if (Math.max(draft.prompt.length,CanvasFineMatte.blackPrompt.length) > limit) return {error:'加上精细透明的说明后，提示词超过该模型上限 ' + limit + ' 字。'};
    }
    if (ud.form.type==='video') draft.audio = model.supportsAudio ? (typeof ud.form.params.audio==='boolean' ? ud.form.params.audio : model.defaultAudio) : false;
    return {draft,key:JSON.stringify(draft) + (fine ? '#fine' : ''),model,project,pending,fine};
  }

  function updreamTick(panel) {
    if (!udLive(panel)) { if (ud!==panel) clearInterval(panel.timer); return; }
    const preview = panel.preview;
    if (!preview || preview.used) return;
    const left = Math.max(0,Math.ceil((preview.expiresAt - Date.now())/1000));
    const label = $('#ud-expiry',panel.generator ? popover : dialog);
    if (label) label.textContent = left ? '确认凭证 ' + left + ' 秒后失效' : '确认凭证已失效，请重新预估';
    if (!left) {
      panel.preview = null;
      panel.error = '确认凭证已过期，请重新预估。';
      renderUpdream();
    }
  }

  const udOption = (value,label,current) => '<option value="' + esc(String(value)) + '"' + (String(value)===String(current) ? ' selected' : '') + '>' + esc(label) + '</option>';

  function updreamStatusHtml(panel) {
    if (!updreamLocal()) return '<p class="ud-state is-error">请在本机预览（127.0.0.1）中使用 UPdream；当前页面无法读取本机 CLI 登录。</p>';
    const {loading,data,error} = panel.status;
    const recheck = '<button type="button" class="button subtle" data-action="ud-recheck"' + (loading ? ' disabled' : '') + '>' + icon('retry') + '重新检查</button>';
    if (loading) return '<p class="ud-state" aria-busy="true">正在检查本机 UPdream CLI…</p>';
    if (error) return '<div class="ud-state is-error"><span>' + esc(error) + '</span>' + recheck + '</div>';
    if (!data) return '<div class="ud-state"><span>尚未检查本机 UPdream CLI。</span>' + recheck + '</div>';
    if (!data.installed) return '<div class="ud-state is-error"><span>未找到本机 UPdream CLI。安装后点「重新检查」。</span>' + recheck + '</div>';
    if (!data.authenticated) return '<div class="ud-state is-error"><span>UPdream CLI 未登录，请先在本机终端登录，再点「重新检查」。</span>' + recheck + '</div>';
    return '<div class="ud-state is-ok"><span>' + icon('check') + '已连接本机 UPdream CLI（凭证不离开本机）</span>' + recheck + '</div>';
  }

  // 一个窗口：左边选模型，右边是该模型支持的比例、分辨率等；选本机生图时右边就是画布自己的规格。
  const udChoiceLabels = {auto:'自动',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高'};
  const udChoiceLabel = (item) => udChoiceLabels[item.label] || (/^[\d.]+k$/.test(item.label) ? item.label.toUpperCase() : item.label);
  function udRatioBox(value) {
    const [w,h] = String(value).split(':').map(Number);
    if (!(w>0 && h>0)) return '<span class="ratio-box is-auto" style="width:15px;height:15px"></span>';
    const scale = Math.min(20/w,16/h);
    return '<span class="ratio-box" style="width:' + Math.max(4,Math.round(w*scale)) + 'px;height:' + Math.max(4,Math.round(h*scale)) + 'px"></span>';
  }
  function udParamCards(model,off) {
    const card = (key,item,on) => '<button type="button" class="pv-card" data-action="ud-param" data-key="' + key + '" data-value="' + esc(String(item.value)) + '" aria-pressed="' + on + '"' + off + '>' +
      (key==='ratio' ? udRatioBox(item.value) : '') + '<span>' + esc(udChoiceLabel(item)) + '</span></button>';
    const group = (key,label,cards) => '<section class="pv-field" data-param="' + key + '"><div class="menu-title">' + label + '</div><div class="pv-cards' + (key==='ratio' ? ' is-ratio' : '') + '" role="group" aria-label="' + label + '">' + cards + '</div></section>';
    const fields = updreamParamFields(model).map(([key,label,options,fallback]) => {
      const current = updreamParamValue(key,options,fallback);
      return group(key,label,options.map((item) => card(key,item,item.value===current)).join(''));
    });
    if (ud.form.type==='video' && model.supportsAudio) {
      const audio = typeof ud.form.params.audio==='boolean' ? ud.form.params.audio : model.defaultAudio;
      fields.push(group('audio','声音',[[true,'生成声音'],[false,'无声']].map(([value,label]) => card('audio',{value,label},audio===value)).join('')));
    }
    return fields.join('');
  }

  function pickUpdreamParam(key,value) {
    const model = ud?.generator && !ud.submitting && !ud.uploading ? updreamModelOf(ud) : null;
    if (!model) return;
    const options = key==='audio' ? [{value:true},{value:false}] : updreamParamFields(model).find(([name]) => name===key)?.[2] || [];
    const picked = options.find((item) => String(item.value)===value);
    if (!picked) return;
    ud.form.params[key] = picked.value;
    Object.assign(ud,{error:'',notice:''});
    rememberProvider(ud);
    syncUpdreamActions();
    renderUpdream();
  }

  // 连到生成节点上的参考图，按连线顺序，同一张只算一次。
  function udConnected(panel) {
    const all = G.refBindings(state,panel.generator.id).map((item) => lookup(item.id));
    const ready = all.filter(canSeeImage);
    const seen = new Set();
    return {missing:all.length-ready.length,nodes:ready.filter((node) => !seen.has(node.dataUrl) && seen.add(node.dataUrl))};
  }

  function providerWindow(panel,model,off) {
    const {models,form} = panel;
    const busy = panel.submitting || panel.uploading ? ' disabled' : '';
    const localLabel = endpoint ? '自定义端点' : localGenerationEndpoint ? '本机生图' : '离线编排';
    const ready = updreamReady(panel);
    const left = '<div class="provider-local"><button type="button" data-action="provider-local" aria-pressed="' + !panel.selectedCloud + '"' +
      busy + '>' + icon('bolt') + esc(localLabel) + (!panel.selectedCloud ? icon('check') : '') + '</button>' +
      '<button type="button" class="icon-button" data-action="settings" title="端点设置" aria-label="端点设置">' + icon('route') + '</button></div>' +
      '<div class="provider-title"><strong>UPdream</strong>' + (ready ? '<button type="button" class="icon-button" data-action="ud-recheck" title="重新读取模型清单" aria-label="重新读取模型清单"' + busy + '>' + icon('retry') + '</button>' : '') +
      '<div class="seg" role="group" aria-label="生成类型">' + ['image','video'].map((type) => '<button type="button" data-action="ud-type" data-value="' + type +
        '" aria-pressed="' + (form.type===type) + '"' + (busy || off) + '>' + (type==='video'?'视频':'图片') + '</button>').join('') + '</div></div>';
    const rows = models.list.map((item) => {
      const on = panel.selectedCloud && item.value===form.model;
      return '<button type="button" class="provider-model" aria-pressed="' + on + '" data-action="provider-model" data-value="' +
        esc(item.value) + '" title="' + esc(item.value) + '"' + (busy || off) + '><span>' + esc(item.label) + '</span>' + (item.outputFormats || []).filter(({value}) => value && value!=='fine').map(({value}) => '<em>' + (value==='svg' ? 'SVG' : '透明') + '</em>').join('') + '<small>' + esc(item.resolutions.length>2 ? udChoiceLabel(item.resolutions[0]) + '–' + udChoiceLabel(item.resolutions.at(-1)) : item.resolutions.map(udChoiceLabel).join(' · ')) + '</small></button>';
    }).join('');
    const list = !ready ? updreamStatusHtml(panel) : '<div class="provider-models" role="group" aria-label="UPdream 模型">' +
      (rows || '<div class="ud-state">' + esc(models.loading ? '正在读取模型…' : models.error || '没有可用模型') +
        (models.loading ? '' : '<button type="button" class="button" data-action="ud-recheck">重试</button>') + '</div>') + '</div>';
    let right = '';
    if (!panel.selectedCloud) right = paramsHtml(panel.generator);
    else if (model) {
      const count = udConnected(panel).nodes.length;
      right = (udParamCards(model,busy || off) || '<p class="ac-hint">这个模型没有可选的规格。</p>') +
        (panel.uploading ? '<p class="ud-notice" role="status">正在上传参考图 ' + panel.uploading.done + ' / ' + panel.uploading.total + '…</p>' :
          count ? '<p class="ac-hint">已连接 ' + count + ' 张参考图，预估时会自动传到 UPdream，不扣积分。</p>' : '');
    } else if (ready && !models.loading) right = '<p class="ud-check">' + (models.stale ? '上次的模型已不可用，请重新选择。' : '请在左边选一个模型。') + '</p>';
    return '<div class="pv-window"><div class="pv-side">' + left + list + '</div>' + (right ? '<div class="pv-main">' + right + '</div>' : '') + '</div>';
  }

  function updreamFormHtml(panel) {
    const ready = updreamReady(panel);
    const off = ready && !panel.submitting ? '' : ' disabled';
    const type = ud.form.type;
    const projects = panel.projects;
    // 没有有效选择时首项是不可选的「请选择…」，不会默认落到列表第一项。
    const pick = (text) => '<option value="" disabled selected>' + esc(text) + '</option>';
    const projectChosen = projects.list.some((item) => item.id===ud.form.projectId);
    const projectSelect = projects.loading ? '<select id="ud-project" class="form-input" disabled><option>正在读取项目…</option></select>' :
      projects.list.length ? '<select id="ud-project" class="form-input" data-ud="projectId"' + off + '>' +
        (projectChosen ? '' : pick(ud.form.projectId ? '请选择项目（已保存的 ' + ud.form.projectId + ' 在后续页）' : '请选择项目')) +
        projects.list.map((item) => udOption(item.id,item.name + ' · ' + item.id,ud.form.projectId)).join('') + '</select>' :
      '<select id="ud-project" class="form-input" disabled><option>' + (projects.error ? '读取失败' : ready ? '没有可用项目' : '—') + '</option></select>';
    const moreBusy = projects.moreLoading;
    const projectMore = !projects.loading && projects.page && (udMoreProjects(projects) || projects.moreError) ?
      '<div class="ud-state ud-wide"><span>已载入 ' + projects.list.length + ' / ' + projects.total + ' 个项目' +
        (projects.moreError ? ' · <em class="ud-inline-error">' + esc(projects.moreError) + '</em>' : '') + '</span>' +
        '<button type="button" class="button subtle" data-action="ud-more-projects"' + off + (moreBusy ? ' aria-disabled="true" aria-busy="true"' : '') + '>' +
        icon(projects.moreError ? 'retry' : 'search') + (moreBusy ? '正在加载…' : projects.moreError ? '重试加载' : '加载更多项目') + '</button></div>' : '';
    const models = panel.models;
    const modelChosen = models.list.some((item) => item.value===ud.form.model);
    const modelSelect = models.loading ? '<select id="ud-model" class="form-input" disabled><option>正在读取模型…</option></select>' :
      models.list.length ? '<select id="ud-model" class="form-input" data-ud="model"' + off + '>' + (modelChosen ? '' : pick('请选择模型')) +
        models.list.map((item) => udOption(item.value,(item.label===item.value ? item.value : item.label + ' （' + item.value + '）') + (udBlockedModels.has(item.value) ? ' · 暂不支持' : ''),ud.form.model)).join('') + '</select>' :
      '<select id="ud-model" class="form-input" disabled><option>' + (models.error ? '读取失败' : ready ? '没有可用模型' : '—') + '</option></select>';
    const model = updreamModelOf(panel);
    if (panel.generator) return providerWindow(panel,model,off);
    const params = updreamParamFields(model).map(([key,label,options,fallback]) => {
      const current = updreamParamValue(key,options,fallback);
      return '<label class="field ud-param"><span>' + label + '</span><select id="ud-p-' + key + '" class="form-input" data-ud-param="' + key + '"' + off + '>' +
        options.map((item) => udOption(item.value,item.label,current)).join('') + '</select></label>';
    }).join('') + (type==='video' && model?.supportsAudio ? '<label class="processing-toggle ud-param ud-audio"><input type="checkbox" id="ud-p-audio" data-ud-param="audio"' +
      ((typeof ud.form.params.audio==='boolean' ? ud.form.params.audio : model.defaultAudio) ? ' checked' : '') + off + '><span>生成声音</span></label>' : '');
    return '<div class="seg ud-type" role="group" aria-label="生成类型">' +
      udKinds.map(([value,label]) => '<button type="button" data-action="ud-type" data-value="' + value + '" aria-pressed="' + (type===value) + '"' + off + '>' + label + '</button>').join('') + '</div>' +
      '<div class="ud-grid"><label class="field"><span>团队 ID（可选）</span><input id="ud-team" class="form-input" data-ud="teamId" inputmode="numeric" maxlength="24" placeholder="个人项目留空" value="' + esc(ud.form.teamId) + '"' + off + '></label>' +
      '<label class="field"><span>项目' + (projects.error ? ' · <em class="ud-inline-error">' + esc(projects.error) + '</em>' : '') + '</span>' + projectSelect + '</label>' + projectMore +
      '<label class="field ud-wide"><span>模型' + (models.error ? ' · <em class="ud-inline-error">' + esc(models.error) + '</em>' : '') + '</span>' + modelSelect + '</label>' + params + '</div>' +
      (model?.description ? '<p class="ac-hint">' + esc(model.description) + '</p>' : '') +
      '<label class="field"><span>' + (type==='audio' && model?.supportsVoice ? '要合成的文字' : type==='music' ? '音乐描述' : '提示词') + (model ? '（上限 ' + udPromptLimit(type,model) + ' 字）' : '') + '</span><textarea id="ud-prompt" class="note-editor" data-ud="prompt" rows="4" maxlength="12000" placeholder="' + ({audio:'输入台词或声音描述',music:'例如：轻快的城市流行，女声，钢琴和贝斯',text:'写下要模型完成的事'}[type] || '描述要生成的画面') + '"' + off + '>' + esc(ud.form.prompt) + '</textarea></label>' +
      udExtraHtml(panel,model,off) + udMaterialsHtml(panel,model,off);
  }

  function updreamActionsHtml(panel) {
    if (panel.generator && (!panel.selectedCloud || !updreamModelOf(panel))) return '';
    const check = updreamDraft(panel);
    const preview = panel.preview && !panel.preview.used && check.key===panel.preview.key ? panel.preview : null;
    const busy = panel.preparing || panel.submitting;
    let html = (panel.notice ? '<p class="ud-notice" role="status">' + esc(panel.notice) + '</p>' : '') +
      (panel.error ? '<p class="ud-error" role="alert">' + esc(panel.error) + '</p>' : '') +
      (check.error && !busy ? '<p class="ud-check">' + esc(check.error) + '</p>' : '');
    if (preview) {
      const request = preview.request || {};
      const params = request.params && typeof request.params==='object' ? Object.entries(request.params).filter(([key,value]) => !['reference_images','image','last_image','reference_image','lyrics','title'].includes(key) && ['string','number','boolean'].includes(typeof value))
        .map(([key,value]) => key + ' ' + (typeof value==='boolean' ? (value ? '是' : '否') : value)).join(' · ') : '';
      const refs = (check.draft.referenceUrls || []).length + (check.draft.audioUrls || check.draft.audioRefs || []).length;
      const kind = G.updreamKinds[check.draft.type];
      const price = preview.estimatedCredits!==null ? '预估 ' + preview.estimatedCredits + ' 积分' : check.draft.type==='video' ? 'UPdream 没有返回视频报价' :
        check.draft.type==='image' ? '这次没有查到图片报价，按 UPdream 实际扣费' : kind + '不提供预估，按 UPdream 实际扣费';
      html += '<div class="ud-preview" aria-label="预估结果"><strong>' + esc(price) + '</strong>' +
        '<span>' + esc(check.project.name + ' · ' + check.model.value + (params ? ' · ' + params : '') + (refs ? ' · ' + refs + ' 个参考素材' : '')) + '</span>' +
        (preview.fine ? '<span>精细透明会依次出白底图（' + preview.fine.first + '）和黑底图（' + preview.fine.limit + '），再在本机合成。' + (check.model.value==='seedream-5.5' ? '' : '这个模型还没实测过，黑底图可能对不准。') + '</span>' : '') +
        '<span id="ud-expiry" class="ac-hint">确认凭证 ' + Math.max(0,Math.ceil((preview.expiresAt - Date.now())/1000)) + ' 秒后失效</span></div>';
    } else if (panel.preview && !panel.preview.used) {
      html += '<p class="ud-check">参数已改动，请重新预估。</p>';
    }
    const confirmLabel = panel.submitting ? '正在提交…' : preview && preview.estimatedCredits!==null ? '确认提交 · ' + preview.estimatedCredits + ' 积分' : '确认提交';
    html += '<div class="inline-actions ud-buttons">' +
      (panel.generator ? '<button type="button" class="button subtle" data-action="provider-done">完成</button>' : '') +
      '<button type="button" class="button" data-action="ud-prepare"' + (check.error || busy ? ' disabled' : '') + '>' + icon('search') + (panel.preparing ? '正在预估…' : preview ? '重新预估' : '预估') + '</button>' +
      (panel.generator && !preview && !panel.submitting ? '' : '<button type="button" class="button generate-button" data-action="ud-submit"' + (preview && !busy ? '' : ' disabled') + '>' + icon('spark') + esc(confirmLabel) + '</button>') + '</div>';
    return html;
  }

  function updreamTasksHtml() {
    const nodes = state.nodes.filter((node) => node.updream).sort((a,b) => (b.updream.submittedAt || 0) - (a.updream.submittedAt || 0)).slice(0,6);
    if (!nodes.length) return '';
    return '<div class="ud-tasks"><div class="menu-title">画布上的 UPdream 任务</div>' + nodes.map((node) =>
      '<div class="ud-task"><button type="button" class="ud-task-name" data-action="ud-goto" data-id="' + esc(node.id) + '">' + esc(node.name) + '</button>' +
      '<span>' + esc(node.status==='ready' ? '已回填' : updreamMeta(node)) + '</span>' +
      (node.status!=='ready' && !fineHeld(node) && !updreamPolls.has(node.id) && updreamLocal() ? '<button type="button" class="button subtle" data-action="updream-refresh" data-id="' + esc(node.id) + '">' + icon('retry') + '查询</button>' : '') +
      '</div>').join('') + '</div>';
  }

  // 整块重画时保留输入焦点和光标，避免加载完成打断输入。
  function renderUpdream() {
    const panel = ud;
    const root = panel && udLive(panel) ? (panel.generator ? $('#ud-inline',popover) : $('#ud-panel',dialog)) : null;
    if (!root) return;
    const active = document.activeElement;
    const focusId = active && root.contains(active) ? active.id || (active.dataset.action ? '[data-action="' + active.dataset.action + '"]' + (active.dataset.key ? '[data-key="' + active.dataset.key + '"]' : '') + (active.dataset.value ? '[data-value="' + active.dataset.value + '"]' : '') : '') : '';
    const selection = active && 'selectionStart' in active && typeof active.selectionStart==='number' ? [active.selectionStart,active.selectionEnd] : null;
    const modelList = $('.provider-models',root);
    const scroll = modelList?.scrollTop || 0;
    panel.lyricMode = '';
    root.innerHTML = panel.generator ? updreamFormHtml(panel) + '<section id="ud-actions">' + updreamActionsHtml(panel) + '</section>' :
      '<p class="ac-hint">通过本机 UPdream CLI 生成图片、视频、语音、音乐或文本。先「预估」生成一次性确认凭证，再「确认提交」；提交后不会自动重发。</p>' +
      '<section id="ud-status">' + updreamStatusHtml(panel) + '</section>' +
      '<section id="ud-form" class="ud-form">' + updreamFormHtml(panel) + '</section>' +
      '<section id="ud-actions">' + updreamActionsHtml(panel) + '</section>' +
      '<section id="ud-task-list">' + updreamTasksHtml() + '</section>';
    loadCardImages(root,true);
    if (panel.generator) {
      placeProvider();
      const list = $('.provider-models',root);
      if (list) {
        list.scrollTop = scroll;
        const activeModel = $('.provider-model[aria-pressed=true]',list);
        if (activeModel && !modelList?.querySelector('.provider-model')) {
          list.scrollTop = activeModel.offsetTop - list.clientHeight / 2;
        }
      }
      if (panel.preview && !panel.preview.used) popover.scrollTop = popover.scrollHeight;
    }
    if (focusId) {
      const target = focusId.startsWith('[') ? $(focusId,root) : root.querySelector('#' + CSS.escape(focusId));
      if (target && !target.disabled) {
        target.focus({preventScroll:true});
        if (selection && 'setSelectionRange' in target) { try { target.setSelectionRange(...selection); } catch { /* 不是文本框 */ } }
      }
    }
  }

  // 文字输入只刷新按钮区，不重画表单，保证输入法与光标不受打扰。
  function syncUpdreamActions() {
    const root = ud && udLive(ud) ? $('#ud-actions',ud.generator ? popover : dialog) : null;
    if (!root) return;
    if (ud.preview && !ud.preview.used && updreamDraft(ud).key!==ud.preview.key) {
      ud.preview = null;
      ud.notice = '';
      ud.error = '参数已改动，请重新预估。';
    }
    root.innerHTML = updreamActionsHtml(ud);
    for (const kind of ['images','audios']) {
      const list = $('#ud-mats-' + kind,ud.generator ? popover : dialog);
      const rows = list && udMaterialRows(ud,updreamModelOf(ud),kind);
      if (list && ud.matRows?.[kind]!==rows) { list.innerHTML = rows; loadCardImages(list,true); }
      if (list) (ud.matRows ||= {})[kind] = rows;
    }
    if (ud.generator) placeProvider();
  }

  function updreamInput(event,commit) {
    const control = event.target;
    if (!(control instanceof Element) || !ud || !control.closest('#ud-panel,#ud-inline')) return;
    if (udExtraInput(control,commit)) return;
    const field = control.dataset.ud;
    const param = control.dataset.udParam;
    if (field) {
      if (field==='teamId') {
        const value = control.value.replace(/[^0-9]/g,'').slice(0,24);
        if (control.value!==value) control.value = value;
        if (!commit) return;
        if (value===ud.form.teamId) return;
        ud.form.teamId = value;
        ud.form.projectId = '';
        rememberProvider(ud);
        return loadUpdreamProjects();
      }
      if (!['projectId','model','prompt','refs'].includes(field)) return;
      if (ud.form[field]===control.value) return;
      ud.form[field] = control.value;
      if (field==='projectId') rememberUpdreamProject(ud.projects.list.find((item) => item.id===control.value));
      if (field==='model') ud.form.params = {};
    } else if (param && updreamParamKeys.includes(param)) {
      const model = updreamModelOf(ud);
      if (param==='audio') ud.form.params.audio = control.checked;
      else {
        const options = updreamParamFields(model).find(([key]) => key===param)?.[2] || [];
        const picked = options.find((item) => String(item.value)===control.value);
        if (!picked) return;
        ud.form.params[param] = picked.value;
      }
    } else return;
    rememberProvider(ud);
    if (['prompt','refs'].includes(field)) syncUpdreamActions();
    else { ud.error = ''; ud.notice = ''; syncUpdreamActions(); renderUpdream(); }
  }

  async function prepareUpdream() {
    const panel = ud;
    if (!udLive(panel) || panel.preparing || panel.submitting || panel.uploading) return;
    let check = updreamDraft(panel);
    if (check.pending) {
      await udUpload('images',udConnected(panel).nodes.map((node) => udNodeSource(node,'images')),true);
      if (!udLive(panel) || panel.error) return;
      check = updreamDraft(panel);
      if (check.pending) check = {error:'上传期间参考图有改动，请重新预估。'};
    }
    if (check.error) { panel.error = check.error; return renderUpdream(); }
    panel.preparing = true;
    panel.preview = null;
    panel.error = '';
    panel.notice = '';
    renderUpdream();
    const result = await udLoad(panel,'prepare',(signal) => check.fine ? fineQuote(check.draft,signal) : R.updream.prepare(check.draft,{signal}));
    if (!udLive(panel) || result.token!==panel.tokens.prepare) return;
    panel.preparing = false;
    if (!result.ok) {
      panel.error = result.error.message || 'UPdream 预估失败。';
      if (result.error.status===401) forgetUpdreamCache();
    } else if (updreamDraft(panel).key!==check.key) {
      panel.error = '预估期间参数有改动，请重新预估。';
    } else {
      // 留 5 秒余量，避免凭证在请求路上过期。
      panel.preview = {...result.value,key:check.key,draft:check.draft,expiresAt:(result.value.startedAt || Date.now()) + result.value.expiresIn*1000 - 5000,used:false};
    }
    renderUpdream();
    $('[data-action="ud-submit"]:not(:disabled)',panel.generator ? popover : dialog)?.focus({preventScroll:true});
  }

  async function submitUpdream() {
    const panel = ud;
    const preview = panel?.preview;
    if (!udLive(panel) || !preview || preview.used || panel.submitting || panel.preparing || updreamUsedTickets.has(preview.ticket)) return;
    if (Date.now() >= preview.expiresAt) {
      panel.preview = null;
      panel.error = '确认凭证已过期，请重新预估。';
      return renderUpdream();
    }
    if (updreamDraft(panel).key!==preview.key) {
      panel.preview = null;
      panel.error = '参数已改动，请重新预估。';
      return renderUpdream();
    }
    // 先作废凭证再发请求：连点、回车、重画都不会第二次提交。
    preview.used = true;
    updreamUsedTickets.add(preview.ticket);
    panel.submitting = true;
    panel.error = '';
    renderUpdream();
    let task = null;
    let failure = null;
    try {
      // 不挂面板的中止信号：关掉面板也不会丢掉已经发出的提交。
      task = await R.updream.submit(preview.ticket);
    } catch (error) {
      failure = error;
    }
    if (task && state && state===panel.board) {
      const draft = preview.draft;
      const request = preview.request?.params && typeof preview.request.params==='object' ? preview.request.params : {};
      let node = null;
      try {
        checkpoint();
        node = G.makeUpdreamResult(state,{taskId:task.taskId,projectId:/^[0-9]{1,24}$/.test(task.projectId) ? task.projectId : draft.projectId,
          teamId:/^[0-9]{1,24}$/.test(task.teamId) ? task.teamId : draft.teamId || '',type:draft.type,model:draft.model,prompt:draft.prompt,
          params:Object.fromEntries(Object.entries(request).filter(([key]) => !['reference_images','image','last_image','reference_image'].includes(key))),references:draft.referenceUrls || [],
          audios:draft.audioUrls || (draft.audioRefs || []).map((item) => item.url),
          ...(preview.fine ? {fine:{step:'white',limit:preview.fine.limit}} : {}),
          estimatedCredits:preview.estimatedCredits,idempotencyKey:task.idempotencyKey,taskStatus:'submitted',submittedAt:Date.now()},freeSpot(),
          panel.generator && lookup(panel.generator.id)===panel.generator ? panel.generator : null);
      } catch (error) {
        report(error);
      }
      if (node) {
        renderGraph();
        persistNow();
        setSelection('node',node.id);
        reveal(node);
        pollUpdream(node,{delayMs:3000});
      }
      toast('已提交 UPdream 任务 ' + task.taskId + (node ? '，完成后自动回填到画布' : ''));
      if (udLive(panel)) {
        panel.submitting = false;
        panel.preview = null;
        panel.notice = '已提交任务 ' + task.taskId + '。如需再生成一次，请重新预估。';
        renderUpdream();
      }
      return;
    }
    if (task) return toast('UPdream 任务已提交，画布已切换。任务 ID：' + task.taskId);
    const message = failure?.unconfirmed && !/核对/.test(failure.message || '') ?
      (failure.message || 'UPdream 提交失败。') + ' 提交状态未确认，请先到 UPdream 项目核对是否已生成，再决定是否重新预估。' : failure?.message || 'UPdream 提交失败。';
    if (udLive(panel)) {
      panel.submitting = false;
      panel.preview = null;
      panel.error = message;
      renderUpdream();
    } else toast(message);
  }

  // ================= 放大到 8K / 16K（本机 Real-ESRGAN 超分，0 次调用） =================
  const canUpscale = (node) => ['reference','result'].includes(node?.type) && canRepaint(node) && hasFn(R,'upscaleImage') && Boolean(localGenerationEndpoint)
    && G.upscaleResolutions.some((resolution) => G.upscaleTarget(node,resolution));
  const formatBytes = (bytes) => bytes >= 1024**3 ? (bytes/1024**3).toFixed(1) + ' GB' : Math.max(1,Math.round(bytes/1024**2)) + ' MB';
  // 生成节点的放大源是自己的预览图；右键放大冻结了源图快照。放大成功后不再需要源。
  const upscaleSource = (node) => node.upscale?.source?.dataUrl || (!node.original && canSeeImage(node) && !node.svgSource ? node.dataUrl : '');

  function upscaleText(node) {
    const progress = upscaleProgressById.get(node.id);
    const label = node.upscale?.resolution || '';
    if (!progress || progress.queued) return '排队放大' + (label ? '到 ' + label : '') + '…';
    return '放大' + (label ? '到 ' + label : '') + ' ' + Math.round(progress.progress*100) + '%' + (progress.elapsed ? ' · ' + Math.round(progress.elapsed) + ' 秒' : '');
  }

  async function openUpscale(node) {
    if (!canUpscale(node)) return toast('请先选中一张可以放大的位图（参考图或生成结果）');
    const status = await R.upscaleStatus();
    if (lookup(node.id)!==node) return;
    const anchor = document.querySelector('article[data-node="' + CSS.escape(node.id) + '"]') || canvas;
    const head = '';
    const options = {kind:'upscale',id:node.id,side:'right',className:'artcoach-card upscale-card',title:'放大',note:'本机超分 · 0 次调用',back:node.id};
    if (!status.ready) {
      return placeMenu(anchor,head + '<div class="ac-body"><p>' + esc(status.reason || '本机放大环境还没有就绪。') + '</p>' +
        '<p class="ac-hint">安装只需一次，装好后重启本机预览即可使用。</p></div>',options);
    }
    const choice = (resolution) => {
      const target = G.upscaleTarget(node,resolution);
      if (!target) return '';
      const factor = Math.max(target.width/node.width,target.height/node.height);
      return '<button type="button" class="menu-item up-choice" data-action="upscale-run" data-id="' + esc(node.id) + '" data-value="' + resolution + '">' +
        '<span><b>' + resolution + '</b> ' + esc(shownSize(target.width,target.height)) + '</span><small>' + factor.toFixed(1) + ' 倍 · PNG 约 ' +
        formatBytes(target.width*target.height*(node.transparency ? 0.8 : 0.55)) + '</small></button>';
    };
    placeMenu(anchor,head + '<div class="ac-body">' +
      '<p class="ac-hint">用二次元超分模型补清线条和色块，不会画出新内容。原图存在本机，画布里显示预览，下载时取原图。结果新建在右侧，原图不变。</p>' +
      '<div class="up-choices">' + choice('8K') + choice('16K') + '</div>' +
      '<p class="ac-hint">当前 ' + esc(shownSize(node.width,node.height)) + (status.device ? ' · 用 ' + esc(status.device.toUpperCase()) + ' 计算' : '') + '。' + (status.device==='cpu' ? '本机没有可用 GPU，用 CPU 计算，8K 约 10 分钟，16K 约 25 分钟。' : '8K 约 1–2 分钟，16K 约 2–3 分钟。') + '</p></div>',options);
  }

  function startUpscale(source, resolution) {
    closePopover();
    if (!canUpscale(source)) return toast('源图已不可用，请重新选择');
    checkpoint();
    let result;
    try {
      result = G.makeUpscaleResult(state,source.id,resolution);
    } catch (error) {
      return report(error);
    }
    renderGraph();
    runUpscale(result);
  }

  function runUpscale(result) {
    if (!result?.upscale || upscaleRuns.has(result.id) || lookup(result.id)!==result) return;
    const source = upscaleSource(result);
    if (!source) return;
    const controller = new AbortController();
    upscaleRuns.set(result.id,controller);
    upscaleProgressById.set(result.id,{queued:true});
    result.status = 'running';
    result.error = '';
    renderGraph();
    persist();
    const task = upscaleChain.then(() => doUpscale(result,source,controller));
    upscaleChain = task.catch(() => {});
    return task;
  }

  async function doUpscale(result, source, controller) {
    let finished = false;
    let timer = 0;
    try {
      controller.signal.throwIfAborted();
      if (lookup(result.id)!==result) return;
      upscaleProgressById.set(result.id,{progress:0,elapsed:0});
      renderGraph();
      timer = setInterval(async () => {
        const progress = await R.upscaleProgress();
        if (!progress?.running || !upscaleRuns.has(result.id)) return;
        upscaleProgressById.set(result.id,{progress:progress.progress,elapsed:progress.elapsedSeconds});
        renderGraph();
      },1500);
      const {width,height,resolution} = result.upscale;
      const image = await R.upscaleImage({source:{dataUrl:source},width,height},{signal:controller.signal});
      if (lookup(result.id)!==result || controller.signal.aborted) return;
      const original = G.normalizeOriginal(image.original);
      if (!original) throw new Error('放大接口返回了无效的原图信息。');
      Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,status:'ready',error:'',svgSource:'',media:null,
        transparency:image.transparency || result.transparency || '',original,
        upscale:{...result.upscale,...(Number.isFinite(image.seconds) ? {seconds:image.seconds} : {}),...(image.device ? {device:image.device} : {})}});
      finished = true;
      toast('已放大到 ' + (resolution || '') + ' ' + original.width + '×' + original.height + (Number.isFinite(image.seconds) ? '，用时 ' + Math.round(image.seconds) + ' 秒' : '') + '。原图在本机，下载时取原图');
    } catch (error) {
      if (lookup(result.id)!==result) return;
      if (controller.signal.aborted) {
        if (controller.signal.reason!==userCancel) return;
        result.status = 'error';
        result.error = '已取消放大，可以重试。';
        return;
      }
      result.status = 'error';
      result.error = error.message || '放大失败，请重试';
      report(error);
    } finally {
      clearInterval(timer);
      upscaleProgressById.delete(result.id);
      if (upscaleRuns.get(result.id)===controller) upscaleRuns.delete(result.id);
      renderGraph();
      if (selected?.id===result.id) renderDetails();
      if (finished) persistNow();
      else persist();
    }
  }

  async function downloadResult(node, quiet = false) {
    if (!['result','reference'].includes(node?.type) || !canSeeImage(node)) return;
    if (node.original && hasFn(R,'originalUrl')) {
      const name = node.name.replace(/[\\/:*?"<>|\x00-\x1f]/gu,'-').trim() || '结果';
      if (await R.originalExists(node.original.id)) {
        const link = document.createElement('a');
        link.href = R.originalUrl(node.original.id,name + '.png');
        link.download = name + '.png';
        document.body.append(link);
        try { link.click(); } finally { link.remove(); }
        if (!quiet) toast('正在下载原图 ' + node.original.width + '×' + node.original.height + (node.original.bytes ? '（' + formatBytes(node.original.bytes) + '）' : ''));
        return;
      }
      toast('本机原图已不在，改为下载预览图（' + node.width + '×' + node.height + '）');
    }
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
      answerConfirm(false);
      closeVideoPreview();
      repaintEditor = null;
      if ([...jobsInFlight.values()].some((job) => job.offline)) releaseOfflineJobs();
    }
  });

  dialog.addEventListener('input',(event) => {
    if (event.target.hasAttribute('data-repaint-size')) repaintEditor?.editor.setSize(Number(event.target.value));
    updreamInput(event,false);
  });
  dialog.addEventListener('change',(event) => updreamInput(event,true));
  dialog.addEventListener('close',() => { if (!dialog.open && !ud?.generator) dropUpdreamPanel(); });
  popover.addEventListener('input',(event) => {
    if (event.target.matches('#ud-refs,#ud-team')) updreamInput(event,false);
  });
  popover.addEventListener('change',(event) => updreamInput(event,true));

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
    if (always || left < 84 || top < 76 || left+w*scale>canvas.clientWidth-20 || top+h*scale>visibleHeight()-90) {
      centerAt({x:node.x+w/2,y:node.y+h/2});
      persist();
    }
  }

  function fileForNode(node) {
    if (!node || node.status==='running') return;
    if (node.type==='result' && node.flow) return openFlowEditor(node);
    if (dialog.open) dialog.close();
    fileTarget = {id:node.id};
    fileInput.accept = referenceFileTypes;
    fileInput.multiple = false;
    fileInput.click();
  }

  // `connect` wires every imported picture into an existing node as it arrives.
  function chooseImage(point = center(),connect = null) {
    fileTarget = {point,connect};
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
      const anchor = target.connect && lookup(target.connect.id);
      // Pictures that feed a node are stacked to its left.
      let x = anchor ? anchor.x - cardSize - 110 : target.point.x;
      let y = anchor ? anchor.y : target.point.y;
      if (anchor) {
        const taken = state.edges.filter((edge) => edge.target===anchor.id).length;
        y += taken * (cardSize + 40);
      }
      let connected = 0;
      images.forEach((image) => {
        const data = {...image,name:image.name.replace(/\.[^.]+$/,'').trim() || '参考素材',x,y};
        chosen = image.document ? G.addNode(state,'text',{...data,text:image.document.text}) : G.addNode(state,'reference',data);
        if (anchor) {
          try { G.connect(state,chosen.id,anchor.id,target.connect.role); connected++; }
          catch (error) { report(error); }
        }
        y += cardSize + 40;
      });
      if (anchor && connected) toast('已导入并连接 ' + connected + ' 个参考');
    }
    if (chosen) {
      setSelection('node',target.connect && lookup(target.connect.id) ? target.connect.id : chosen.id);
      persistNow();
      if (!(target.connect && lookup(target.connect.id))) toast(target.id?'素材已载入':'已导入 ' + images.length + ' 个参考素材');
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
    refreshVisionDialog(node);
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
      checkpoint();
      node.text = descriptions.map((description,index) => descriptions.length===1 ? description :
        '@' + lookup(sources[index].id).name + '\n' + description).join('\n\n');
      node.status = 'ready';
      // The result lives in this card. A text node the user already connected follows node.text through
      // G.textContent; none is created here — 「输出为文本节点」 does that on request.
      toast(visionOutput(node) ? '识别完成，已显示在卡片并同步到文本节点' : '识别完成，已显示在卡片中');
    } catch (error) {
      if (signal.aborted || lookup(node.id)!==node) return;
      node.status = 'error';
      node.error = error.message || '图像识别失败，请重试。';
      report(error);
    } finally {
      visionRuns.delete(node.id);
      if (lookup(node.id)===node) {
        renderGraph();
        if (selected?.id===node.id) renderDetails();
        else refreshSelectedAnchors();
        refreshVisionDialog(node);
        if (node.status==='ready') persistNow();
        else persist();
      }
    }
  }

  // Double click on a recognition card: the full text in the shared dialog.
  function visionDialogBody(node) {
    const busy = visionRuns.has(node.id);
    return (busy ? '<p>识别中…</p>' : node.status==='error' ? '<p>' + esc(node.error) + '</p>' : '') +
      '<pre class="vision-full" data-vision-id="' + esc(node.id) + '" tabindex="0" aria-label="识别全文">' + esc(node.text) + '</pre>' +
      '<div class="inline-actions">' + button('copy','vision-copy','复制',node.id) +
      '<button type="button" class="button subtle" data-action="describe-image" data-id="' + esc(node.id) + '"' + (busy?' disabled':'') + '>' +
        icon('scan') + (busy?'正在识别…':'重新识别') + '</button>' + button(null,'close-dialog','关闭','','subtle') + '</div>';
  }

  function openVisionDialog(node) {
    if (!node?.text) return;
    showDialog(node.name + ' · 识别结果',visionDialogBody(node),'note');
  }

  function refreshVisionDialog(node) {
    if (!dialog.open || $('[data-vision-id]',dialog)?.dataset.visionId!==node.id) return;
    const scroll = $('.vision-full',dialog)?.scrollTop || 0;
    $('.dialog-body',dialog).innerHTML = visionDialogBody(node);
    $('.vision-full',dialog).scrollTop = scroll;
  }

  function outputVisionText(node) {
    const existing = visionOutput(node);
    const target = existing || step(() => G.ensureVisionText(state,node.id));
    setSelection('node',target.id);
    reveal(target,true);
    toast(existing ? '已定位到文本节点' : '已输出为文本节点');
  }

  // Anchors from connected recognition / Agent outputs refresh inside an open text editor.
  function refreshSelectedAnchors() {
    const node = lookup($('[data-note-id]',dialog)?.dataset.noteId);
    const anchors = $('#vision-anchors',dialog);
    if (dialog.open && node?.type==='text' && anchors) anchors.innerHTML = visionAnchors(node);
  }

  // Agent 不再用全屏弹窗：编辑改在卡片下方的填空栏里。
  function openAgentDialog(node) {
    return focusAgentBar(node);
  }

  function legacyAgentDialog(node) {
    showDialog('Agent · ' + node.name,'<label class="field"><span>Agent 指令</span><textarea class="note-editor" data-agent-id="' + esc(node.id) +
      '" placeholder="输入要 Agent 处理的任务">\n' + esc(node.instruction) + '</textarea></label>' +
      '<div class="agent-picker" id="agent-picker">' + agentPicker(node) + '</div>' +
      (node.error ? '<p class="item-note">' + esc(node.error) + '</p>' : '') +
      (node.text ? '<label class="field"><span>Agent 输出</span><textarea aria-label="Agent 输出" class="note-editor" readonly>\n' + esc(node.text) + '</textarea></label>' : '') +
      '<div class="inline-actions">' + agentButton(node) + '</div>');
    loadAgentCatalog();
  }

  // Full-screen editing of a text node.
  function openNoteDialog(node) {
    const doc = node.document;
    showDialog(node.name,'<label class="field"><span>文本内容</span><textarea class="note-editor big" data-note-id="' + esc(node.id) +
      '" placeholder="可编辑文字或整理识别结果">\n' + esc(node.text) + '</textarea></label>' +
      '<div id="vision-anchors">' + visionAnchors(node) + '</div>' +
      (doc ? '<div class="note-attachment" title="' + esc(doc.name) + '">' + icon('document') + '<span>' + esc(doc.name) + '</span></div>' : '') +
      '<div class="inline-actions note-actions">' + recognizeButton(node) + button('link','anchor-document',doc?'更换文档':'导入文档',node.id,'subtle') +
        (doc?.text && node.text !== doc.text ? button('plus','insert-document','插入正文',node.id,'subtle') : '') + '</div>','note');
  }

  function startNoteEdit(node) {
    if (!node || node.type!=='text' || editingNote===node.id) return;
    selected = {kind:'node',id:node.id};
    editingNote = node.id;
    closePopover();
    renderGraph();
    renderBar();
  }

  function endNoteEdit() {
    if (!editingNote) return;
    editingNote = null;
    history.seal();
    renderGraph();
  }

  // 画布节点的精简描述，发给 Agent 当上下文（不含图片本身）。
  function agentNodeSummary(item,extra=false) {
    const summary = {id:item.id,type:item.type,name:item.name};
    if (item.type==='generate' && item.fields?.subject) summary.prompt = item.fields.subject.slice(0,400);
    if (item.type==='agent' && item.instruction) summary.prompt = item.instruction.slice(0,400);
    const text = item.type==='text' ? G.textContent(state,item.id) : item.type==='relight' && relightMath() ? CanvasRelightMath.caption(item.relight) : item.text;
    if (typeof text==='string' && text.trim()) summary.text = text.trim().slice(0,400);
    if (extra) {
      const {w,h} = dimensionsOf(item);
      Object.assign(summary,{x:Math.round(item.x),y:Math.round(item.y),w:Math.round(w),h:Math.round(h),status:String(item.status || '')});
      if (item.type==='generate') Object.assign(summary,{ratio:String(item.ratio || ''),resolution:String(item.resolution || ''),count:variantsOf(item)});
    }
    return summary;
  }

  async function shrinkImage(dataUrl,max=512) {
    // 用 <img> 解码：页面的 CSP 不一定允许 fetch(data:)。
    const bitmap = new Image();
    bitmap.src = dataUrl;
    await bitmap.decode();
    const scale = Math.min(1,max/Math.max(bitmap.width,bitmap.height));
    const surface = Object.assign(document.createElement('canvas'),{width:Math.max(1,Math.round(bitmap.width*scale)),height:Math.max(1,Math.round(bitmap.height*scale))});
    const context = surface.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0,0,surface.width,surface.height);
    context.drawImage(bitmap,0,0,surface.width,surface.height);
    return surface.toDataURL('image/jpeg',0.85);
  }

  // 读整张画布：节点概览 + 没连线的图片缩略图（连线的输入排在前面，合计不超过 16 张）。
  async function agentCanvasContext(node,inputs) {
    const linked = new Set(state.edges.filter((edge) => edge.target===node.id).map((edge) => edge.source));
    const canvasInfo = {
      self:node.id,
      nodes:state.nodes.slice(0,120).map((item) => ({...agentNodeSummary(item),...(linked.has(item.id) ? {linked:true} : {})})),
      edges:state.edges.slice(0,400).map(({source,target,role}) => ({source,target,role:String(role || '')})),
    };
    const taken = new Set(inputs.references.map((item) => item.id));
    const room = Math.max(0,Math.min(8,16-inputs.references.length));
    const thumbs = [];
    for (const item of state.nodes) {
      if (thumbs.length>=room) break;
      if (item.id===node.id || taken.has(item.id) || !canSeeImage(item)) continue;
      try { thumbs.push({name:'画布：' + item.name,role:'Agent 参考图',dataUrl:await shrinkImage(item.dataUrl)}); }
      catch { /* 读不出的图跳过 */ }
    }
    return {canvasInfo,thumbs};
  }

  // 输出到文本：确保 Agent 右侧连着一个文本节点（文本节点自动显示 Agent 输出）。
  function ensureAgentText(node) {
    const existing = state.edges.filter((edge) => edge.source===node.id && edge.role==='Agent 输出').map((edge) => lookup(edge.target)).find((item) => item?.type==='text');
    if (existing) return existing;
    const {w} = dimensionsOf(node);
    const {node:text} = step(() => G.createAtWireEnd(state,node.id,'out',{x:node.x+w+110,y:node.y+cardSize/2},'text'));
    text.y = node.y;
    text.name = node.name + ' · 输出';
    return text;
  }

  async function runCanvasAgent(node) {
    if (node?.type!=='agent' || agentRuns.has(node.id)) return;
    if (!node.instruction.trim()) {
      focusAgentBar(node);
      return toast('请先输入 Agent 指令');
    }
    const controller = new AbortController();
    const {signal} = controller;
    agentRuns.set(node.id,controller);
    node.status = 'running';
    node.error = '';
    refreshNote(node);
    if (lookup(selected?.id)===node) renderBar();
    try {
      const inputs = G.agentInputs(state,node.id);
      const job = {instruction:node.instruction,model:node.agentModel,effort:node.agentEffort,texts:inputs.texts,references:inputs.references};
      if (node.agentCanvas!==false) {
        const {canvasInfo,thumbs} = await agentCanvasContext(node,inputs);
        job.canvas = canvasInfo;
        job.references = [...inputs.references,...thumbs];
      }
      if (signal.aborted) return;
      const text = await R.runAgent(job,{signal});
      if (signal.aborted || lookup(node.id)!==node) return;
      node.text = text;
      node.status = 'ready';
      if (node.agentOutput!==false) {
        const output = ensureAgentText(node);
        renderGraph();
        toast('Agent 已返回，结果写进了「' + output.name + '」');
      } else toast('Agent 已返回文本');
    } catch (error) {
      if (signal.aborted || lookup(node.id)!==node) return;
      node.status = 'error';
      node.error = error.message || 'Agent 运行失败，请重试。';
      report(error);
    } finally {
      if (agentRuns.get(node.id)===controller) agentRuns.delete(node.id);
      if (lookup(node.id)===node) {
        refreshNote(node);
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

  // 失败自动重试：只对模型偶发失败（HTTP 500/502：生成失败、没返回有效图片）重试 1 次；额度、参数、超时、取消都不重试。
  // 开关存在本机（默认打开），在「生成方式与端点」里改。
  const autoRetryKey = 'canvas-auto-retry';
  const autoRetryDelayMs = 3000;
  const autoRetryOn = () => { try { return localStorage.getItem(autoRetryKey)!=='0'; } catch { return true; } };
  const retryableFailure = (error) => error?.name!=='AbortError' && (error?.status===500 || error?.status===502);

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

  // More than one picture per send is always confirmed once; a single one only on the first local run of the session.
  function confirmGeneration(count=1,kind='image') {
    if (generationConfirm) return Promise.resolve(false);
    return new Promise((resolve) => {
      if (kind==='relight') {
        // 重新打光：每次真实调用前都确认，写明调用次数（每张 1 次、依次进行），不提供「不再提示」。
        showDialog(count>1 ? '确认批量重新打光' : '确认重新打光','<p>将依次调用 <strong>' + count + '</strong> 次本机生图模型（每张 1 次，共 ' + count + ' 张），每次单独计费，可能消耗积分。</p>' +
          '<p>生成方式：' + (localGenerationEndpoint ? '本机生图（' + esc(location.host) + ' /relight）' : '离线') + '。光照参考图、对齐检查与光影迁移都在本机完成，不额外调用；失败不会自动重试。</p>' +
          '<div class="inline-actions"><button type="button" class="button generate-button" data-action="confirm-generate">' + icon('relight') + '调用 ' + count + ' 次并生成</button>' +
          button(null,'close-dialog','取消') + '</div>');
        generationConfirm = resolve;
        return;
      }
      const retry = autoRetryOn() ? '<p class="ep-hint">' + (count>1 ? '某张' : '') + '失败时自动重试 1 次（仅模型偶发失败），最多 ' + count*2 + ' 次调用。</p>' : '';
      const text = kind==='mask' ? '<p>将调用 <strong>1</strong> 次本机生图来识别蒙版，可能消耗积分。</p>' : kind==='layer' ? '<p>将依次请求 <strong>' + count + '</strong> 次，补画 ' + count + ' 个图层，每次单独计费。</p>' : count>1 ?
        '<p>将依次请求 <strong>' + count + '</strong> 次，生成 ' + count + ' 张图片，每张单独计费。</p>' + retry :
        '<p>将调用本机生图模型，可能消耗积分。</p>' + retry + '<label class="processing-toggle"><input type="checkbox" id="confirm-remember"><span>本次会话不再提示</span></label>';
      showDialog(count>1 ? '确认批量生成' : '确认生成',text +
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

  // 应用内确认（替代 window.confirm：桌面应用等宿主可能屏蔽原生对话框并直接返回 false）。
  // 「取消」、关闭按钮、Esc 都算否。
  let pendingConfirm = null;
  function askConfirm(title,text,okLabel,mark='trash') {
    answerConfirm(false);
    return new Promise((resolve) => {
      showDialog(title,'<p>' + esc(text) + '</p><div class="inline-actions"><button type="button" class="button generate-button" data-action="confirm-ok">' +
        icon(mark) + esc(okLabel) + '</button>' + button(null,'close-dialog','取消') + '</div>');
      pendingConfirm = resolve;
      $('#dialog [data-action="confirm-ok"]')?.focus();
    });
  }

  function answerConfirm(accepted) {
    const resolve = pendingConfirm;
    if (!resolve) return;
    pendingConfirm = null;
    if (accepted && dialog.open) dialog.close();
    resolve(accepted);
  }

  function recordHistory(result,job) {
    if (!hasFn(R.history,'add') || !canSeeImage(result)) return;
    try {
      Promise.resolve(R.history.add({nodeId:result.id,name:result.name,dataUrl:result.dataUrl,prompt:String(job?.prompt || '').slice(0,600),createdAt:Date.now()})).then(() => {
        if (panelKind==='history') loadPanelData();
      }).catch(() => {});
    } catch { /* history is best effort */ }
  }

  // agreed：调用方的按钮已经写明会调用 1 次，不再问第二遍。
  async function generate(node, retryResult, prepared, agreed=false) {
    if (node?.type==='generate' && node.flow) return openFlowEditor(node);
    if (!node || jobsInFlight.has(node.id)) return;
    if (!retryResult && !prepared && node.type==='generate' && node.updreamSettings) {
      if (selected?.id!==node.id) setSelection('node',node.id);
      return openUpdream(node,$('.provider-pill',details),true);
    }
    const job = retryResult?.job ?? prepared ?? G.buildJob(state,node.id);
    if (!job.references.length && !job.textReferences?.length && !Object.values(job.fields).some((value) => value.trim())) throw new Error('请先填写提示词或连接参考素材');
    const count = retryResult || prepared ? 1 : variantsOf(node);
    // 画风重绘每次都确认。
    const confirmed = prepared || node.type==='restyle' ? await askConfirm('画风重绘',(job.output?.format==='svg' ? '将调用 1 次本机 Codex 直接画' + (job.output.background==='transparent' ? '透明 ' : '') + 'SVG（' + job.references.length + ' 张参考图，不做本地比例变形）。'
      : '将调用 1 次本机生图模型（' + job.references.length + ' 张参考图' + (job.output?.background==='transparent' ? '，透明 PNG' : '') + '），可能消耗积分。') + (autoRetryOn() ? '失败时自动重试 1 次（仅模型偶发失败），最多 2 次调用。' : ''),'调用 1 次','spark') : count>1 || (needsGenerationConfirm() && !agreed) ? await confirmGeneration(count) : true;
    if (!confirmed || lookup(node.id)!==node || jobsInFlight.has(node.id)) return;
    const results = retryResult ? [retryResult] : step(() => Array.from({length:count},() => prepared ? G.makeRestyleResult(state,node.id,null,job) : G.makeResult(state,node.id,job)));
    const target = generationTarget();
    const controller = new AbortController();
    const resultIds = results.map((item) => item.id);
    for (const item of results) { item.job = job; item.error = ''; }
    if (!target) {
      // K6: the hand-off dialog holds the in-flight slot, so a double click creates one set of results.
      jobsInFlight.set(node.id,{controller,resultId:results[0].id,resultIds,offline:true});
      for (const item of results) item.status = 'waiting';
      setSelection('node',results[0].id);
      reveal(results[0]);
      persist();
      showJob(job,results[0]);
      if (!dialog.open) releaseOfflineJobs();
      return;
    }
    jobsInFlight.set(node.id,{controller,resultId:results[0].id,resultIds});
    for (const item of results) item.status = 'running';
    setSelection('node',results[0].id);
    reveal(results[0]);
    persist();
    let done = 0;
    let lastError = null;
    const errors = new Map();
    const finishImage = async (image) => job.restyleWarp && !image.svgSource ? RestyleEditor.finish(job.restyleWarp,image) : image;
    const apply = (result,image) => {
      if (lookup(result.id)!==result) return;
      Object.assign(result,{dataUrl:image.dataUrl,width:image.width,height:image.height,svgSource:G.normalizeSvgSource(image.svgSource),
        transparency:image.transparency || '',media:null,status:'ready',error:''});
      if (image.rawDataUrl) result.rawDataUrl = image.rawDataUrl;
      delete result.original;
      if (job.upscale && !image.svgSource) result.upscale = {width:job.upscale.width,height:job.upscale.height,resolution:job.upscale.resolution};
      else delete result.upscale;
      done++;
      recordHistory(result,job);
      if (result.upscale) queueMicrotask(() => runUpscale(result));
      renderGraph();
      persistNow();
    };
    const fail = (result,error) => {
      if (lookup(result.id)!==result || controller.signal.aborted) return;
      result.status = 'error';
      result.error = error?.message || String(error || '生成失败');
      lastError = error;
      errors.set(result,error);
      renderGraph();
    };
    // 偶发失败自动再生成一次（每张最多 1 次），等待期间可以取消。
    const autoRetry = async () => {
      if (!autoRetryOn()) return;
      for (const result of results) {
        if (controller.signal.aborted) return;
        if (lookup(result.id)!==result || result.status!=='error' || !retryableFailure(errors.get(result))) continue;
        Object.assign(result,{status:'running',error:''});
        retryingIds.add(result.id);
        renderGraph();
        try {
          await new Promise((done) => {
            const timer = setTimeout(done,autoRetryDelayMs);
            controller.signal.addEventListener('abort',() => { clearTimeout(timer); done(); },{once:true});
          });
          if (controller.signal.aborted) return;
          const image = await finishImage(await R.execute(target,job,{signal:controller.signal}));
          autoRetriedIds.add(result.id);
          apply(result,image);
        } catch (error) { fail(result,error); }
        finally { retryingIds.delete(result.id); }
      }
    };
    try {
      if (results.length>1 && hasFn(R,'generateVariants')) {
        await R.generateVariants(target,{...job,variants:results.length},{count:results.length,signal:controller.signal,onEach:(index,outcome) => {
          const result = results[index];
          if (!result) return;
          if (outcome instanceof Error || (outcome && outcome.error && !outcome.dataUrl)) fail(result,outcome instanceof Error ? outcome : new Error(outcome.error));
          else apply(result,outcome);
        }});
      } else {
        for (const result of results) {
          if (controller.signal.aborted) break;
          try {
            // 画风迁移：模型只换画法，比例在本地变形（0 次调用）。
            apply(result,await finishImage(await R.execute(target,job,{signal:controller.signal})));
          }
          catch (error) { fail(result,error); }
        }
      }
      await autoRetry();
      const failed = results.length - done;
      if (!controller.signal.aborted) {
        if (results.length===1 && done) {
          const first = results[0];
          toast(first.svgSource?(first.transparency ? '透明 SVG' : 'SVG') + ' 已生成并连接':first.transparency ? transparencyTitles[first.transparency] + ' 已生成' : '生成完成，结果图已连接');
        } else if (results.length>1) toast('已生成 ' + done + '/' + results.length + ' 张' + (failed ? '，' + failed + ' 张失败' : ''));
        else if (lastError) report(lastError);
      }
    } catch (error) {
      for (const result of results) fail(result,error);
      if (!controller.signal.aborted) report(error);
    } finally {
      for (const result of results) {
        if (lookup(result.id)===result && result.status==='running' && controller.signal.aborted && controller.signal.reason===userCancel) {
          result.status = 'error';
          result.error = '已取消生成，可以重试。';
        }
      }
      if (jobsInFlight.get(node.id)?.controller===controller) jobsInFlight.delete(node.id);
      renderGraph();
      renderBar();
      if (done) persistNow();
      else persist();
    }
  }

  function releaseOfflineJobs() {
    for (const [source,job] of jobsInFlight) if (job.offline) jobsInFlight.delete(source);
    renderGraph();
    renderBar();
  }

  // Cancels the whole batch a result belongs to (or a single repaint).
  function cancelRun(node) {
    if (!node) return;
    let cancelled = false;
    for (const job of jobsInFlight.values()) {
      if (!jobCovers(job,node.id) || job.offline) continue;
      job.controller.abort(userCancel);
      cancelled = true;
    }
    const repaint = repaintRuns.get(node.id) || artCoachRuns.get(node.id) || upscaleRuns.get(node.id);
    if (repaint) { repaint.abort(userCancel); cancelled = true; }
    if (updreamPolls.has(node.id)) {
      stopUpdreamPoll(node,'已停止查询；UPdream 任务仍在云端进行，可随时重新查询。');
      return toast('已停止查询 UPdream 任务（云端任务不受影响）');
    }
    const layerRun = layerRuns.get(node.id);
    if (layerRun) { layerRun.controller.abort(userCancel); cancelled = true; }
    for (const [cardId,run] of relightRuns) {
      if (cardId!==node.id && !run.resultIds.includes(node.id)) continue;
      run.controller.abort(userCancel);
      cancelled = true;
    }
    if (cancelled) toast('已取消生成');
  }

  function cancelGeneration(node) {
    const job = jobsInFlight.get(node?.id);
    if (!job || job.offline) return;
    job.controller.abort(userCancel);
    toast('已取消生成');
  }

  function removeNode(node,batch=false) {
    closePopover();
    if (!node || !lookup(node.id)) return;
    if (drag?.id===node.id) endPointer({pointerId:drag.pointer},true);
    if (!batch) checkpoint();
    visionRuns.get(node.id)?.abort();
    agentRuns.get(node.id)?.abort();
    repaintRuns.get(node.id)?.abort();
    artCoachRuns.get(node.id)?.abort();
    upscaleRuns.get(node.id)?.abort();
    updreamPolls.get(node.id)?.controller.abort();
    updreamPolls.delete(node.id);
    layerRuns.get(node.id)?.controller.abort();
    layerRuns.delete(node.id);
    relightRuns.get(node.id)?.controller.abort();
    if (layerSplit?.id===node.id) layerSplit = null;
    for (const [source,job] of jobsInFlight) {
      if (source!==node.id && !jobCovers(job,node.id)) continue;
      job.controller.abort();
      for (const id of job.resultIds || [job.resultId]) {
        const result = lookup(id);
        if (result && result.id!==node.id) { result.status = 'waiting'; result.error = ''; }
      }
    }
    G.removeNode(state,node.id);
    if (selected?.id===node.id) selected = null;
    if (editingNote===node.id) editingNote = null;
    if (refPick?.gen===node.id) exitMode();
    if (batch) return;
    renderGraph();
    renderBar();
    updateBanner();
    persist();
  }

  function putMention(node,binding,field,range) {
    if (!field) {
      setSelection('node',node.id);
      field = $('textarea[data-field="subject"]',details) || $('textarea',details);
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
    if (!node || node.type!=='generate' || optimizingPrompts.has(node.id)) return;
    const source = node.fields.subject;
    if (source.trim()) optimizingPrompts.add(node.id);
    setSelection('node',node.id);
    $('textarea[data-field="subject"]',details)?.focus({preventScroll:true});
    if (!source.trim()) return toast('请先输入要优化的提示词');

    try {
      const revised = await R.optimizePrompt(source,chatSettings.agentModel);
      if (lookup(node.id)!==node) return;
      const bindings = promptBindings(node);
      const mentions = (text) => G.mentionRanges(text,bindings).map((ref) => ref.id).sort().join('\n');
      if (mentions(revised.prompt) !== mentions(source)) throw new Error('参考图引用校验未通过，请重试');
      const applyRevised = () => {
        if (lookup(node.id)!==node) return;
        checkpoint();
        node.fields.subject = revised.prompt;
        if (selected?.id===node.id) {
          const editor = $('textarea[data-field="subject"]',details);
          if (editor) editor.value = revised.prompt;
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
      toast(revised.error ? revised.error + ' 已改用本地文字润色' : revised.mode==='model'?'提示词已优化':(revised.prompt===source?'当前提示词已简洁':'已完成本地文字润色'));
    } finally {
      optimizingPrompts.delete(node.id);
      const selector = '[data-action="optimize-prompt"][data-id="' + CSS.escape(node.id) + '"]';
      for (const control of document.querySelectorAll(selector)) {
        control.disabled = false;
        const label = $('.optimize-label',control);
        if (label) label.textContent = label.dataset.idleLabel;
      }
    }
  }

  // ---- copy / paste / marks ----
  function copyNode(node) {
    if (!hasFn(G,'copyNodes')) {
      toast('当前内核不支持复制粘贴，已创建副本');
      const copy = step(() => G.duplicateNode(state,node.id));
      setSelection('node',copy.id);
      return reveal(copy);
    }
    nodeClip = G.copyNodes(state,[node.id]);
    writeClipToken();
    toast('已复制「' + node.name + '」，按 ⌘V 粘贴');
  }

  // 覆盖系统剪贴板里之前的图片 / 文字，否则 ⌘V 会先粘贴那些旧内容。
  function writeClipToken() {
    const token = 'frameflow-nodes:' + Date.now().toString(36) + Math.random().toString(36).slice(2,8);
    nodeClipToken = navigator.clipboard?.writeText ? token : null;
    navigator.clipboard?.writeText?.(token).catch(() => { if (nodeClipToken===token) nodeClipToken = null; });
  }

  function copyGroup(ids) {
    if (!hasFn(G,'copyNodes')) return toast('需要更新内核后才能复制多个节点');
    nodeClip = G.copyNodes(state,ids);
    writeClipToken();
    toast('已复制 ' + ids.length + ' 个节点，按 ⌘V 粘贴');
  }

  // ---- 多选：框选、整组移动 / 复制 / 删除 / 对齐 ----
  function currentIds() {
    if (groupSel.size) return [...groupSel];
    return selected?.kind==='node' ? [selected.id] : [];
  }

  function setGroup(ids) {
    const list = [...new Set(ids)].filter((id) => lookup(id));
    if (list.length<2) return setSelection(list.length ? 'node' : null,list[0] || null);
    setSelection(null,null);
    for (const id of list) groupSel.add(id);
    renderGraph();
  }

  function groupBounds() {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const id of groupSel) {
      const node = lookup(id);
      if (!node) continue;
      const {w,h} = dimensionsOf(node);
      left = Math.min(left,node.x); top = Math.min(top,node.y);
      right = Math.max(right,node.x+w); bottom = Math.max(bottom,node.y+h);
    }
    return left===Infinity ? null : {left,top,right,bottom};
  }

  function positionGroupBar() {
    if (!state || groupSel.size<2) { if (groupBar) groupBar.hidden = true; return; }
    if (!groupBar) {
      groupBar = document.createElement('div');
      groupBar.className = 'group-bar';
      groupBar.setAttribute('role','toolbar');
      groupBar.setAttribute('aria-label','多选操作');
      groupBar.addEventListener('click',(event) => {
        const button = event.target.closest('button[data-group]');
        if (!button) return;
        const ids = [...groupSel];
        if (button.dataset.group==='copy') copyGroup(ids);
        else if (button.dataset.group==='collage') openCollage(ids);
        else if (button.dataset.group==='delete') deleteGroup();
        else alignGroup(button.dataset.group);
      });
      canvas.append(groupBar);
    }
    if (groupBar.dataset.count!==String(groupSel.size)) {
      groupBar.dataset.count = String(groupSel.size);
      groupBar.innerHTML = '<span class="group-count">已选 ' + groupSel.size + ' 个</span>' +
        '<button type="button" data-group="copy">复制</button>' +
        '<button type="button" data-group="collage" title="把选中的图片拼成一张">拼图</button>' +
        '<button type="button" data-group="left" title="左边缘对齐">左对齐</button>' +
        '<button type="button" data-group="top" title="上边缘对齐">顶对齐</button>' +
        '<button type="button" data-group="row" title="按左右顺序等间距排开">横向等距</button>' +
        '<button type="button" data-group="column" title="按上下顺序等间距排开">纵向等距</button>' +
        '<button type="button" data-group="delete" class="danger">删除</button>';
    }
    groupBar.hidden = false;
    const box = groupBounds();
    if (!box) return;
    const {x,y,scale} = state.view;
    const half = groupBar.offsetWidth/2;
    const center = Math.max(half+8,Math.min(canvas.clientWidth-half-8,(box.left+box.right)/2*scale+x));
    // 优先放在整组上方；上方放不下就放下方；整组比画面还高时固定在顶部，不压住底部的小地图和缩放条。
    const barH = groupBar.offsetHeight;
    const above = box.top*scale+y-barH-14, below = box.bottom*scale+y+14;
    const top = above>=64 ? above : below+barH<=visibleHeight()-72 ? below : 64;
    groupBar.style.left = center + 'px';
    groupBar.style.top = top + 'px';
  }

  function deleteGroup() {
    const doomed = [...groupSel].map((id) => lookup(id)).filter(Boolean);
    if (!doomed.length) return;
    askConfirm('删除 ' + doomed.length + ' 个节点','选中的 ' + doomed.length + ' 个节点和它们的连线会一起删除，可以用 ⌘Z 撤销。','删除')
      .then((accepted) => {
        if (!accepted) return;
        checkpoint();
        for (const node of doomed) if (lookup(node.id)) removeNode(node,true);
        groupSel.clear();
        renderGraph();
        renderBar();
        updateBanner();
        persist();
        toast('已删除 ' + doomed.length + ' 个节点');
      });
  }

  function alignGroup(mode) {
    const nodes = [...groupSel].map((id) => lookup(id)).filter(Boolean);
    if (nodes.length<2) return;
    step(() => alignNodes(nodes,mode));
    renderGraph();
  }

  function alignNodes(nodes,mode) {
    {
      if (mode==='left' || mode==='top') {
        const key = mode==='left' ? 'x' : 'y';
        const edge = Math.min(...nodes.map((node) => node[key]));
        for (const node of nodes) node[key] = edge;
        return;
      }
      const horizontal = mode==='row';
      const key = horizontal ? 'x' : 'y';
      const size = (node) => horizontal ? dimensionsOf(node).w : dimensionsOf(node).h;
      const sorted = [...nodes].sort((a,b) => a[key]-b[key]);
      const start = sorted[0][key];
      const end = Math.max(...sorted.map((node) => node[key]+size(node)));
      const total = sorted.reduce((sum,node) => sum+size(node),0);
      const gap = Math.max(24,(end-start-total)/(sorted.length-1));
      let at = start;
      for (const node of sorted) { node[key] = at; at += size(node)+gap; }
    }
  }

  function drawMarquee(box) {
    if (!marqueeEl) {
      marqueeEl = document.createElement('div');
      marqueeEl.className = 'marquee';
      canvas.append(marqueeEl);
    }
    const left = Math.min(box.start.x,box.point.x), top = Math.min(box.start.y,box.point.y);
    const right = Math.max(box.start.x,box.point.x), bottom = Math.max(box.start.y,box.point.y);
    Object.assign(marqueeEl.style,{left:left+'px',top:top+'px',width:(right-left)+'px',height:(bottom-top)+'px'});
    const a = worldPoint({x:left,y:top}), b = worldPoint({x:right,y:bottom});
    box.hits = state.nodes.filter((node) => {
      const {w,h} = dimensionsOf(node);
      return node.x<b.x && node.x+w>a.x && node.y<b.y && node.y+h>a.y;
    }).map((node) => node.id);
    const lit = new Set([...box.base,...box.hits]);
    for (const [id,view] of renderedCards) view.element.classList.toggle('group-selected',lit.has(id));
  }

  function pasteClip(at) {
    if (!nodeClip) return toast('还没有复制的节点');
    if (!hasFn(G,'pasteNodes')) return toast('需要更新内核后才能粘贴');
    const spot = at ? {x:at.x - cardSize/2,y:at.y - cardSize/2} : freeSpot();
    let ids;
    try { ids = step(() => G.pasteNodes(state,nodeClip,spot)); }
    catch (error) { return report(error); }
    const first = lookup(ids?.[0]);
    if (first && ids.length>1) { reveal(first); setGroup(ids); }
    else if (first) { setSelection('node',first.id); reveal(first); }
    else renderGraph();
    toast('已粘贴 ' + (ids?.length || 0) + ' 个节点');
  }

  async function copyImageToClipboard(node) {
    if (!canSeeImage(node)) return;
    if (!navigator.clipboard?.write || typeof ClipboardItem==='undefined') return toast('当前浏览器不支持复制图片');
    let blob = await (await fetch(node.dataUrl)).blob();
    if (blob.type!=='image/png') {
      const bitmap = await createImageBitmap(blob);
      const surface = Object.assign(document.createElement('canvas'),{width:bitmap.width,height:bitmap.height});
      surface.getContext('2d').drawImage(bitmap,0,0);
      blob = await new Promise((done) => surface.toBlob(done,'image/png'));
    }
    await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
    toast('图片已复制到剪贴板');
  }

  // Image nodes read their text through a downstream text node (created on demand).
  async function recognizeImageNode(node) {
    if (!canSeeImage(node)) return toast('请先载入图片');
    let text = state.edges.filter((edge) => edge.source===node.id && edge.role==='图片转文字').map((edge) => lookup(edge.target)).find((item) => item?.type==='text');
    if (!text) {
      const {w} = dimensionsOf(node);
      ({node:text} = step(() => G.createAtWireEnd(state,node.id,'out',{x:node.x+w+110,y:node.y+cardSize/2},'text')));
      text.y = node.y;
      renderGraph();
    }
    await recognizeNote(text);
  }

  function clearCanvas() {
    checkpoint();
    for (const job of jobsInFlight.values()) job.controller.abort();
    jobsInFlight.clear();
    for (const runs of [repaintRuns,artCoachRuns,upscaleRuns,visionRuns,agentRuns]) { for (const controller of runs.values()) controller.abort(); runs.clear(); }
    for (const run of updreamPolls.values()) run.controller.abort();
    updreamPolls.clear();
    for (const node of [...state.nodes]) G.removeNode(state,node.id);
    selected = null;
    editingNote = null;
    exitMode();
    renderGraph();
    renderBar();
    persist();
  }

  function exportDraft() {
    const data = {kind:'canvas-draft',title:state.title,graph:G.snapshotGraph(state)};
    const blob = new Blob([JSON.stringify(data,(name,value) => value instanceof Blob ? undefined : value)],{type:'application/json'});
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'),{href:url,download:'帧流-' + (state.title || '画布').replace(/[\\/:*?"<>|]/g,'-') + '.json'});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),30_000);
    toast('已导出草稿（视频、音频和文档原文件不含在内）');
  }

  async function importDraft(file) {
    const data = JSON.parse(await file.text());
    const graph = data?.graph;
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new Error('这不是有效的画布草稿文件');
    step(() => { G.restoreGraph(state,graph); if (typeof data.title==='string' && data.title.trim()) state.title = data.title.trim(); });
    $('#project-name').textContent = state.title;
    selected = null;
    settleRuns();
    renderGraph();
    renderBar();
    fit();
    toast('已导入草稿');
  }

  function handoffJobs() {
    return state.nodes.filter((node) => node.type==='result' && node.job && node.job.type!=='relight').map((node) => node.job);
  }

  // 语音输入失败时讲明原因和做法；主动停止不算失败
  function voiceProblem(code) {
    if (code==='aborted') return '';
    if (code==='not-allowed' || code==='service-not-allowed') return / Claude\//.test(navigator.userAgent)
      ? 'Claude 内置浏览器不允许网页使用麦克风。可以点进提示词输入框，用 Mac 自带的听写。'
      : '麦克风或语音识别没有获得允许。请在浏览器的网站设置和系统的隐私设置里允许后再试。';
    if (code==='audio-capture') return '没有找到可用的麦克风。请检查麦克风是否接好，以及系统选用的输入设备。';
    if (code==='network') return '连不上浏览器的语音识别服务。请检查网络后再试。';
    if (code==='no-speech') return '没有听到说话。请靠近麦克风再试一次。';
    if (code==='language-not-supported') return '这个浏览器不支持普通话语音识别。可以换一个浏览器，或用系统自带的听写。';
    return '语音输入中断了，请再试一次。';
  }

  function toggleVoice(node) {
    const Recognizer = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognizer) return;
    if (recognition) { recognition.stop(); return; }
    const session = new Recognizer();
    session.lang = 'zh-CN';
    session.continuous = true;
    session.interimResults = false;
    voiceTarget = node.id;
    session.onresult = (event) => {
      let spoken = '';
      for (let index = event.resultIndex; index < event.results.length; index++) if (event.results[index].isFinal) spoken += event.results[index][0].transcript;
      const target = lookup(voiceTarget);
      if (!spoken || !target) return;
      checkpoint('field:' + target.id + ':subject');
      target.fields.subject = (target.fields.subject ? target.fields.subject.trimEnd() + ' ' : '') + spoken;
      renderGraph();
      renderBar();
      persist();
    };
    session.onerror = (event) => { const text = voiceProblem(event.error); if (text) actionToast(text,[['知道了',() => {}]]); };
    session.onend = () => { recognition = null; renderBar(); };
    recognition = session;
    try { session.start(); } catch (error) { recognition = null; report(error); }
    renderBar();
  }

  // ================= 图层拆分（人物立绘） =================
  // 内核接口按 work/layer-split-plan.md 第六～九节；缺失时入口隐藏，旧内核下其余功能不受影响。
  const layerKernel = () => ['planLayers','addLayerGroup','updateLayer','moveLayer','layerToReference'].every((name) => hasFn(G,name)) &&
    ['splitLayers','compositeLayers'].every((name) => hasFn(R,name));
  // 三步流程（蒙版 → 填补区 → 拆分）需要第二轮内核接口。
  const maskKernel = () => layerKernel() && ['requestPartMap','decodePartMap','superpixels','suggestFillMask','splitByMasks','paintLabel','remapLabels','emptyLabelMap','encodeLabelMap','decodeLabelMap','encodeFillMask','decodeFillMask'].every((name) => hasFn(R,name)) &&
    ['setPartLabel','addPart','renamePart','mergeParts','removePart'].every((name) => hasFn(G,name));
  const otherId = () => G.otherLayerId || 'other';
  const canSplitNode = (node) => layerKernel() && canRepaint(node);
  const layerPresetList = [['portrait','人物立绘（Live2D）'],['subject-bg','主体 + 背景'],['custom','自定义']];
  const layerPresetCount = {portrait:8,'subject-bg':2,custom:4};
  const layerStatusText = {waiting:'等待中',running:'生成中…',ready:'完成',error:'失败'};
  const clampCount = (value) => Math.max(2,Math.min(12,Math.round(Number(value)) || 2));
  const layerVisible = (layer) => layer.visible!==false;
  const layerList = (node) => Array.isArray(node?.layers) ? node.layers : [];
  const layerIssue = (layer) => layer.metrics?.deltaE ?? layer.deltaE;

  // ---- 拆分模式（选中原图后，提示词栏换成拆分面板） ----
  function splitNames(split) {
    try {
      const plan = G.planLayers({preset:split.preset,count:split.count,instruction:split.instruction,ocr:split.ocr});
      return Array.isArray(plan) ? plan : [];
    } catch { return []; }
  }

  function refillSplit(split) {
    if (split.preset==='custom' || split.edited) return;
    try {
      split.instruction = G.planLayers({preset:split.preset,count:split.count,instruction:'',ocr:false}).map((item) => item.name).join('、');
    } catch { /* keep what is there */ }
  }

  function enterSplit(node) {
    if (!canSplitNode(node)) return toast(layerKernel() ? '请先载入一张可用的图片' : '当前内核不支持图层拆分');
    closePopover();
    exitMode();
    setSelection('node',node.id);
    layerSplit = {id:node.id,preset:'portrait',count:layerPresetCount.portrait,instruction:'',ocr:false,edited:false};
    refillSplit(layerSplit);
    renderGraph();
    renderBar();
  }

  function exitSplit() {
    if (!layerSplit) return;
    layerSplit = null;
    renderGraph();
    renderBar();
  }

  const splitRunFor = (sourceId) => state.nodes.find((item) => item.type==='layers' && item.sourceId===sourceId && layerRuns.has(item.id));

  function splitHtml(node) {
    const split = layerSplit;
    const names = splitNames(split);
    const busy = splitRunFor(node.id);
    const three = maskKernel();
    const calls = three ? '第 1 步生成蒙版：预计 1 次调用' : '预计调用 ' + names.length + ' 次';
    const chips = layerPresetList.map(([key,label]) => '<button type="button" data-action="split-preset" data-value="' + key + '" aria-pressed="' + (split.preset===key) + '">' + esc(label) + '</button>').join('');
    return '<div class="split-panel">' +
      '<div class="split-head"><strong>图层拆分</strong><span class="split-sub">' + esc(node.name) + '</span><span class="bar-spacer"></span>' +
        iconButton('close','split-exit','退出图层拆分（Esc）') + '</div>' +
      '<div class="seg split-presets" role="group" aria-label="拆分预设">' + chips + '</div>' +
      '<label class="field"><span>说明（可选）：用顿号或换行分隔每一层</span><textarea data-split="instruction" maxlength="600" placeholder="请输入需要拆分的内容，例如：后发、身体、衣服、脸、前发">' +
        '\n' + esc(split.instruction) + '</textarea></label>' +
      '<div class="split-options"><label class="split-count"><span>层数</span><input type="number" min="2" max="12" step="1" inputmode="numeric" data-split="count" aria-label="分层层数（2 到 12）" value="' + split.count + '"></label>' +
        '<label class="processing-toggle"><input type="checkbox" data-split="ocr"' + (split.ocr ? ' checked' : '') + '><span>识别文字单独成层</span></label></div>' +
      '<div class="bar-bottom"><button type="button" class="bar-pill" data-action="settings" title="只使用本机生图">' + icon('bolt') + '<span>' + (endpoint ? '自定义端点' : localGenerationEndpoint ? '本机生图' : '离线编排') + '</span></button>' +
        '<span class="split-calls" aria-live="polite">' + calls + '</span><span class="bar-spacer"></span>' +
        (busy ? '<button type="button" class="send-pill running" data-action="cancel-run" data-id="' + esc(busy.id) + '" aria-label="取消拆分">' + icon('stop') + '<span>取消</span></button>' :
          '<button type="button" class="send-round" data-action="split-submit" data-id="' + esc(node.id) + '" aria-label="提交图层拆分" title="提交">' + icon('arrowup') + '</button>') +
      '</div></div>';
  }

  const splitInstructionItems = (text) => String(text || '').split(/[、,，\r\n]+/u).map((item) => item.trim().replace(/^[\s@＠]+/u,'').replace(/\s+/gu,' ')).filter(Boolean);

  function onSplitInput(control) {
    const split = layerSplit;
    if (!split) return;
    const key = control.dataset.split;
    if (key==='instruction') {
      split.edited = true;
      split.instruction = control.value;
      split.preset = 'custom';
      const items = splitInstructionItems(control.value);
      if (items.length>=2) split.count = clampCount(items.length);
    }
    else if (key==='count') { split.count = clampCount(control.value); refillSplit(split); }
    else if (key==='ocr') split.ocr = control.checked;
    renderBar();
  }

  async function submitSplit(source) {
    const split = layerSplit;
    if (!split || !source || !canSplitNode(source)) return;
    const target = generationTarget();
    if (!target) return toast('图层拆分只使用本机生图，请在本机预览中使用');
    if (splitRunFor(source.id)) return;
    if (split.edited) split.preset = 'custom';
    split.count = clampCount(split.count);
    const names = splitNames(split);
    if (names.length<2) return toast('请至少写出两个图层');
    const three = maskKernel();
    // 三步流程第 1 步只有 1 次调用；旧流程逐层调用，超过 4 层先确认。
    const confirmed = three ? (needsGenerationConfirm() ? await confirmGeneration(1,'mask') : true) :
      (names.length>4 || needsGenerationConfirm() ? await confirmGeneration(names.length,'layer') : true);
    if (!confirmed || lookup(source.id)!==source || !layerSplit) return;
    const group = step(() => {
      return G.addLayerGroup(state,source.id,{layers:names,preset:split.preset,instruction:split.instruction,ocr:split.ocr});
    });
    layerSplit = null;
    setSelection('node',group.id);
    reveal(group);
    renderGraph();
    renderBar();
    if (three) return runMask(group);
    return runLayerJob(group,layerList(group).map((layer) => layer.id));
  }

  // ---- 运行：蒙版识别 / 逐层拆分，统一登记在 layerRuns ----
  function layerRunBusy(node) { return layerRuns.has(node.id); }

  function settleLayers(node) {
    if (layerRunBusy(node)) return false;
    // 蒙版、填补区阶段的 waiting 是正常状态；其余阶段还在 running / waiting 说明请求被中断。
    if (node.stage==='mask' || node.stage==='fill') return false;
    let changed = false;
    for (const layer of layerList(node)) {
      if (layer.status==='running' || layer.status==='waiting') {
        G.updateLayer(state,node.id,layer.id,{status:'error',error:'上次请求中断，可以重试。'});
        changed = true;
      }
    }
    return changed;
  }

  async function runMask(node,manual=false) {
    if (!node || layerRunBusy(node)) return;
    const source = lookup(node.sourceId);
    if (!canSeeImage(source)) return toast('找不到原图，无法生成蒙版');
    const controller = new AbortController();
    layerRuns.set(node.id,{controller,kind:'mask'});
    renderGraph();
    renderBar();
    const picture = {dataUrl:source.dataUrl,width:source.width,height:source.height,name:source.name};
    let ok = false;
    try {
      let map;
      if (manual) map = R.emptyLabelMap(source.width,source.height);
      else {
        const target = generationTarget();
        if (!target) throw new Error('识别蒙版只使用本机生图，请在本机预览中使用，或选择「手动标注」');
        const partMap = await R.requestPartMap(target,{source:picture,parts:node.parts},{signal:controller.signal});
        if (controller.signal.aborted) return;
        map = await R.decodePartMap(partMap,picture,node.parts);
      }
      if (lookup(node.id)!==node || controller.signal.aborted) return;
      G.setPartLabel(state,node.id,await R.encodeLabelMap(map));
      ok = true;
    } catch (error) {
      if (controller.signal.aborted) { if (controller.signal.reason===userCancel) toast('已取消识别蒙版'); }
      else report(error);
    } finally {
      if (layerRuns.get(node.id)?.controller===controller) layerRuns.delete(node.id);
      renderGraph();
      renderBar();
      if (ok) persistNow();
    }
    if (ok && lookup(node.id)===node) openLayerEditor(node,1).catch(report);
  }

  // 逐层结果写回图层：每层完成立即保存；失败只影响这一层。
  function layerOutcome(node,controller,ids) {
    return (layerId,outcome) => {
      if (lookup(node.id)!==node || controller.signal.aborted || !ids.includes(layerId)) return;
      layerAttempts.delete(node.id + ':' + layerId);
      if (outcome instanceof Error || !outcome?.dataUrl) {
        G.updateLayer(state,node.id,layerId,{status:'error',error:outcome?.message || String(outcome?.error || '图层生成失败')});
      } else {
        const {dataUrl,rawDataUrl,metrics,attempts,alignmentWarning} = outcome;
        G.updateLayer(state,node.id,layerId,{dataUrl,rawDataUrl,metrics,attempts,alignmentWarning,status:'ready',error:''});
        adjustMemory.delete(node.id + ':' + layerId);
      }
      const next = layerList(node).find((item) => ids.includes(item.id) && item.status==='waiting');
      if (next && !layerList(node).some((item) => item.status==='running')) G.updateLayer(state,node.id,next.id,{status:'running',error:''});
      renderGraph();
      renderBar();
      persistNow();
    };
  }

  async function invokeSplit(node,ids,controller,onEach) {
    const source = lookup(node.sourceId);
    if (!canSeeImage(source)) throw new Error('找不到原图，无法拆分');
    const picture = {dataUrl:source.dataUrl,width:source.width,height:source.height,name:source.name};
    if (node.labelMap && maskKernel()) {
      // 蒙版与填补区以 PNG 存在图层组里，内核直接接受；「其他」层总会重算并在最底层交付。
      return R.splitByMasks({source:picture,labelMap:node.labelMap,parts:node.parts,fillMasks:node.fillMasks || {},noFill:node.noFill || [],
        only:ids.filter((id) => id!==otherId())},{signal:controller.signal,onEach,
        onAttempt:(layerId,attempt) => { layerAttempts.set(node.id + ':' + layerId,{attempt,retry:false}); renderBar(); },
        onRetry:(layerId) => { const key = node.id + ':' + layerId; layerAttempts.set(key,{attempt:2,retry:true}); renderBar(); }});
    }
    const target = generationTarget();
    if (!target) throw new Error('图层拆分只使用本机生图，请在本机预览中使用');
    return R.splitLayers(target,{source:picture,layers:layerList(node).filter((layer) => ids.includes(layer.id)).map(({id,name}) => ({id,name})),
      instruction:node.instruction,ocr:node.ocr},{signal:controller.signal,onEach});
  }

  async function runLayerJob(node,ids) {
    if (!node || layerRunBusy(node) || !ids.length) return;
    if (node.labelMap && maskKernel() && layerList(node).some((layer) => layer.id===otherId())) ids = [otherId(),...ids.filter((id) => id!==otherId())];
    const controller = new AbortController();
    layerRuns.set(node.id,{controller,kind:'split'});
    ids.forEach((layerId,index) => G.updateLayer(state,node.id,layerId,{status:index===0 ? 'running' : 'waiting',error:''}));
    if (node.labelMap && node.stage) G.setPartLabel(state,node.id,{stage:'split'});
    renderGraph();
    renderBar();
    persist();
    let failure = null;
    try {
      await invokeSplit(node,ids,controller,layerOutcome(node,controller,ids));
    } catch (error) {
      if (!controller.signal.aborted) failure = error;
    } finally {
      if (layerRuns.get(node.id)?.controller===controller) layerRuns.delete(node.id);
      if (lookup(node.id)===node) {
        const cancelled = controller.signal.aborted && controller.signal.reason===userCancel;
        for (const layer of layerList(node)) {
          if (!ids.includes(layer.id) || !['running','waiting'].includes(layer.status)) continue;
          if (controller.signal.aborted && !cancelled) continue;
          G.updateLayer(state,node.id,layer.id,{status:'error',error:cancelled ? '已取消，可以重试。' : (failure?.message || '图层生成失败，请重试')});
        }
        const total = layerList(node).length;
        const ready = layerList(node).filter((layer) => layer.status==='ready').length;
        if (node.labelMap && node.stage && ready===total) G.setPartLabel(state,node.id,{stage:'done'});
        for (const key of [...layerAttempts.keys()]) if (key.startsWith(node.id + ':')) layerAttempts.delete(key);
        if (cancelled) toast('已取消，剩余图层已停止');
        else if (failure) report(failure);
        else if (!controller.signal.aborted) toast(ready===total ? '图层拆分完成，共 ' + total + ' 层' : (total-ready) + ' 层失败，可在图层面板里单独重试');
      }
      renderGraph();
      renderBar();
      persistNow();
    }
  }

  function retryLayers(node,ids) {
    if (!node || !ids.length) return;
    if (layerRunBusy(node)) return toast('正在运行，请先等待或取消');
    return runLayerJob(node,ids);
  }

  // ---- 图层组卡片：合成图 / 数量角标 / 差异提示 ----
  function layerKey(node) {
    const layers = layerList(node);
    return (layerCompare?.id===node.id && layerCompare.before ? 'b|' : 'a|') + layers.map((layer) => layer.id + ':' + (layerVisible(layer) ? 1 : 0) + ':' + (layer.dataUrl ? layer.dataUrl.length : 0) + ':' + (layer.rawDataUrl ? layer.rawDataUrl.length : 0)).join(',');
  }

  function paintComposite(node) {
    const view = renderedCards.get(node.id);
    if (!view || !hasFn(R,'compositeLayers')) return;
    const apply = (entry) => {
      const element = renderedCards.get(node.id)?.element;
      if (!element) return;
      const picture = $('img[data-composite]',element);
      if (picture) {
        if (entry.url && picture.getAttribute('src')!==entry.url) picture.src = entry.url;
        picture.hidden = !entry.url;
      }
      const empty = $('.layer-empty',element);
      if (empty) empty.hidden = Boolean(entry.url);
      const warn = $('.layer-warn',element);
      if (warn) warn.hidden = !(entry.diff>0.15);
    };
    const key = layerKey(node);
    const cached = compositeCache.get(node.id);
    if (cached?.key===key) return apply(cached);
    const useBefore = layerCompare?.id===node.id && layerCompare.before;
    const layers = layerList(node).map((layer) => useBefore && layer.rawDataUrl ? {...layer,dataUrl:layer.rawDataUrl} : layer);
    const entry = {key,url:'',diff:0};
    compositeCache.set(node.id,entry);
    if (!layers.some((layer) => layer.dataUrl)) return apply(entry);
    R.compositeLayers(layers,node.width,node.height).then(async (url) => {
      if (compositeCache.get(node.id)!==entry) return;
      entry.url = url;
      apply(entry);
      const source = lookup(node.sourceId);
      const complete = layers.length && layers.every((layer) => layer.status==='ready' && layer.dataUrl && layerVisible(layer));
      if (complete && !useBefore && hasFn(R,'layerDiff') && canSeeImage(source)) {
        try { entry.diff = Number(await R.layerDiff(url,source.dataUrl)) || 0; } catch { entry.diff = 0; }
        if (compositeCache.get(node.id)===entry) apply(entry);
      }
    }).catch(() => {});
  }

  function layersCard(node) {
    const layers = layerList(node);
    const running = layerRunBusy(node);
    const ready = layers.filter((layer) => layer.status==='ready').length;
    const failed = layers.filter((layer) => layer.status==='error').length;
    const stageText = {mask:'待确认蒙版',fill:'待确认填补区'}[node.stage];
    const meta = running ? (layerRuns.get(node.id).kind==='mask' ? '识别蒙版中…' : '生成中 ' + ready + '/' + layers.length) :
      stageText || (failed ? failed + ' 层失败' : ready===layers.length ? '全部完成' : ready + '/' + layers.length + ' 层');
    const badge = running && layerRuns.get(node.id).kind==='split' ? ready + '/' + layers.length : layers.length + ' 层';
    return '<div class="node-media layer-media"><img data-composite alt="' + esc(node.name) + '" draggable="false" hidden>' +
        '<span class="layer-empty">' + icon('layers') + '<span>' + (running ? '处理中…' : '暂无图层') + '</span></span></div>' +
      '<span class="layer-badge' + (running ? ' running' : '') + '" title="图层数量">' + esc(badge) + '</span>' +
      '<span class="layer-warn" hidden>叠回去与原图差异较大</span>' +
      '<footer class="node-foot persist"><span' + (failed && !running ? ' class="node-error"' : '') + '>' + esc(meta) + '</span>' +
      (running ? '<button type="button" data-action="cancel-run" data-id="' + esc(node.id) + '">' + icon('close') + '取消</button>' : '') + '</footer>';
  }

  // ---- 图层组：行状态与对齐徽标 ----
  // ================= 编辑舞台：图层视图与蒙版编辑器共用 #editor-stage / #editor-panel =================
  // 进入后画布被舞台盖住，右侧栏（≥721 停靠右侧，≤720 停靠底部）承载全部选项；Agent 面板和提示词栏在此期间收起。
  const editorStage = $('#editor-stage');
  const editorPanel = $('#editor-panel');
  const esBoard = $('#le-board');
  const esViewEl = $('#es-view');
  const esFrame = $('#le-stage');
  const esOverlay = $('#le-overlay');
  const esComp = $('#es-comp');
  const esAnts = $('#le-ants');
  const esToolbar = $('#es-toolbar');
  const esHelp = $('#es-help');
  const esBrush = $('#es-brush');
  const esHead = $('#ep-head');
  const esSide = $('#le-side');
  const esFoot = $('#le-foot');
  const esSource = $('img[data-le-source]',editorStage);
  const es = {s:1,x:0,y:0,fit:1,w:0,h:0,user:false,space:false,pointers:new Map(),pan:null,pinch:null,observer:null,frame:0,antTimer:0};
  let layerView = null;
  const hasWand = () => typeof CanvasSelection==='object' && CanvasSelection && ['wandSelect','combine','invert','grow','shrink','isEmpty','count','outlineSegments'].every((name) => hasFn(CanvasSelection,name));
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const editorOpen = () => Boolean(layerEditor || layerView);
  const editorShortcuts = [
    ['V','选块'],['W','魔棒'],['B','画笔（增加到当前部位）'],['E','橡皮（从当前部位擦掉）'],['X','画笔 / 橡皮互换'],
    ['[ / ]','笔刷变小 / 变大（Shift 加速）；魔棒时调容差'],['1 – 9','切换当前部位（按列表顺序）'],
    ['Shift + 点击','加入选区'],['Alt + 点击','从选区减去'],['Shift + Alt + 点击','与选区取交集'],
    ['Enter','把选区归入当前部位；无选区时进入下一步'],['⌘/Ctrl + D','取消选区'],['⌘/Ctrl + Shift + I','反选'],
    ['⌘/Ctrl + Z','撤销'],['⌘/Ctrl + Shift + Z','重做'],['空格（按住）','临时平移'],['+ / − / 0 · F','缩放 / 适应窗口'],
    ['\\（按住）','临时查看原图（隐藏蒙版）'],['Tab / Shift + Tab','下一步 / 上一步'],['Esc','先取消选区；再按退出编辑'],['?','显示或收起本列表'],
  ];
  const toolDefs = [['segment','选块','V','segment'],['wand','魔棒','W','wand'],['brush','画笔','B','brush'],['erase','橡皮','E','eraser']];

  function stagePads() {
    const phone = innerWidth<=720;
    const rail = layerEditor && layerEditor.step<3 ? (phone ? 84 : innerWidth<1100 ? 112 : 150) : 0;
    return {l:rail ? rail+10 : 16,r:rail ? rail+10 : 16,t:phone ? 92 : 56,b:16};
  }

  function fitStage() {
    const bw = esBoard.clientWidth, bh = esBoard.clientHeight;
    if (!bw || !bh || !es.w) return;
    const pad = stagePads();
    const s = Math.max(0.02,Math.min((bw-pad.l-pad.r)/es.w,(bh-pad.t-pad.b)/es.h));
    es.fit = s;
    es.s = s;
    es.x = pad.l + (bw-pad.l-pad.r-es.w*s)/2;
    es.y = pad.t + (bh-pad.t-pad.b-es.h*s)/2;
    es.user = false;
    applyStageView();
  }

  function applyStageView() {
    esViewEl.style.transform = 'translate(' + es.x.toFixed(2) + 'px,' + es.y.toFixed(2) + 'px) scale(' + es.s + ')';
    const label = $('.es-zoom',esToolbar);
    if (label) label.textContent = Math.round(es.s*100) + '%';
    scheduleOverlays();
  }

  function scheduleOverlays() {
    if (es.frame) return;
    es.frame = requestAnimationFrame(() => {
      es.frame = 0;
      if (!editorOpen()) return;
      paintAnts();
      const ed = layerEditor;
      if (ed) layoutCallouts(ed,lookup(ed.nodeId));
    });
  }

  function zoomStage(next,cx,cy) {
    const bw = esBoard.clientWidth, bh = esBoard.clientHeight;
    if (cx===undefined) { cx = bw/2; cy = bh/2; }
    next = Math.max(es.fit*0.2,Math.min(48,next));
    const k = next/es.s;
    es.x = cx - (cx-es.x)*k;
    es.y = cy - (cy-es.y)*k;
    es.s = next;
    es.user = true;
    applyStageView();
  }

  function showEditorStage(w,h,mode) {
    es.w = w;
    es.h = h;
    es.user = false;
    es.pointers.clear();
    es.pan = es.pinch = null;
    esFrame.style.width = w + 'px';
    esFrame.style.height = h + 'px';
    esFrame.dataset.mode = mode;
    esComp.hidden = mode!=='layers';
    esOverlay.hidden = mode!=='edit';
    esSource.hidden = mode!=='edit';
    editorStage.hidden = false;
    editorPanel.hidden = false;
    editorStage.dataset.mode = editorPanel.dataset.mode = mode;
    $('#app').classList.add('editor-open');
    document.body.classList.add('editor-open');
    esHelp.hidden = true;
    closePopover();
    if (!es.observer && typeof ResizeObserver==='function') {
      es.observer = new ResizeObserver(() => {
        if (!editorOpen()) return;
        if (!es.user) fitStage(); else applyStageView();
      });
      es.observer.observe(esBoard);
    }
    fitStage();
  }

  function hideEditorStage() {
    es.observer?.disconnect();
    es.observer = null;
    stopAnts();
    editorStage.hidden = true;
    editorPanel.hidden = true;
    esHelp.hidden = true;
    esBrush.hidden = true;
    $('#app').classList.remove('editor-open');
    document.body.classList.remove('editor-open');
    document.body.classList.remove('es-pan');
    es.space = false;
    esAnts.getContext('2d')?.clearRect(0,0,esAnts.width,esAnts.height);
    $('#le-leaders').innerHTML = '';
    $('#le-rail-left').innerHTML = '';
    $('#le-rail-right').innerHTML = '';
    for (const extra of esFrame.querySelectorAll('.es-repaint,.es-repaint-rect')) extra.remove();
  }

  function setPanel(head,body,foot) {
    const top = esSide.scrollTop;
    esHead.innerHTML = head;
    esSide.innerHTML = body;
    esFoot.innerHTML = foot || '';
    esFoot.hidden = !foot;
    esSide.scrollTop = top;
  }

  const stepsHtml = (current,mode,node) => '<div class="le-steps" id="le-steps" role="list" aria-label="拆分步骤">' + [['1','蒙版'],['2','填补区'],['3','拆分']].map(([n,label]) => {
    const number = Number(n);
    const body = '<b>' + n + '</b>' + label;
    const cls = 'le-step' + (number===current ? ' on' : '') + (number<current ? ' done' : '');
    if (number<current && mode==='edit') return '<button type="button" class="' + cls + '" role="listitem" data-action="le-goto" data-value="' + n + '">' + body + '</button>';
    if (number<current && mode==='layers' && node) return '<button type="button" class="' + cls + '" role="listitem" data-action="' + (number===1 ? 'layer-edit-mask' : 'layer-edit-fill') + '" data-id="' + esc(node.id) + '">' + body + '</button>';
    return '<span class="' + cls + '" role="listitem"' + (number===current ? ' aria-current="step"' : '') + '>' + body + '</span>';
  }).join('<i></i>') + '</div>';

  function toolbarHtml() {
    const ed = layerEditor;
    const sep = '<i class="es-sep"></i>';
    const zoom = '<button type="button" class="icon-button" data-action="es-zoom-out" aria-label="缩小（−）" title="缩小（−）">' + icon('minus') + '</button>' +
      '<output class="es-zoom" aria-label="缩放比例">' + Math.round(es.s*100) + '%</output>' +
      '<button type="button" class="icon-button" data-action="es-zoom-in" aria-label="放大（+）" title="放大（+）">' + icon('plus') + '</button>' +
      '<button type="button" class="icon-button" data-action="es-fit" aria-label="适应窗口（0 / F）" title="适应窗口（0 / F）">' + icon('fit') + '</button>';
    const help = '<button type="button" class="icon-button" data-action="es-help-toggle" aria-label="快捷键（?）" title="快捷键（?）" aria-pressed="' + !esHelp.hidden + '">' + icon('help') + '</button>';
    const back = '<button type="button" class="button es-back" data-action="es-exit" title="返回画布（Esc）">' + icon('chevron') + '返回画布</button>';
    if (!ed) return back + sep + zoom + sep + help;
    const tools = toolDefs.filter(([key]) => (key!=='wand' || hasWand()) && (key!=='segment' || ed.step===1)).map(([key,label,hotkey,mark]) =>
      '<button type="button" class="icon-button es-tool" data-action="le-tool" data-value="' + key + '" aria-pressed="' + (ed.tool===key) + '" aria-label="' + label + ' (' + hotkey + ')" title="' + label + ' (' + hotkey + ')" aria-keyshortcuts="' + hotkey + '"' +
      (ed.step>2 ? ' disabled' : '') + '>' + icon(mark) + '</button>').join('');
    return back + sep + tools + sep +
      '<button type="button" class="icon-button" data-action="le-undo" aria-label="撤销（⌘Z）" title="撤销（⌘Z）"' + (ed.undo.length ? '' : ' disabled') + '>' + icon('undo') + '</button>' +
      '<button type="button" class="icon-button" data-action="le-redo" aria-label="重做（⇧⌘Z）" title="重做（⇧⌘Z）"' + (ed.redo.length ? '' : ' disabled') + '>' + icon('redo') + '</button>' + sep +
      '<button type="button" class="icon-button" data-action="le-mask-toggle" aria-pressed="' + ed.maskVisible + '" aria-label="显示或隐藏蒙版（按住 \\ 临时看原图）" title="显示或隐藏蒙版（按住 \\ 临时看原图）">' + icon(ed.maskVisible ? 'preview' : 'eyeoff') + '</button>' + sep + zoom + sep + help;
  }

  function renderStageToolbar() {
    esToolbar.innerHTML = toolbarHtml();
  }

  function helpHtml() {
    return '<div class="es-help-head"><strong>快捷键</strong>' + iconButton('close','es-help-toggle','关闭') + '</div><dl class="es-keys">' +
      editorShortcuts.map(([keys,text]) => '<dt>' + esc(keys) + '</dt><dd>' + esc(text) + '</dd>').join('') + '</dl>';
  }

  function toggleHelp(force) {
    const open = force===undefined ? esHelp.hidden : force;
    if (open) esHelp.innerHTML = helpHtml();
    esHelp.hidden = !open;
    const toggle = $('[data-action="es-help-toggle"]',esToolbar);
    if (toggle) toggle.setAttribute('aria-pressed',String(open));
  }

  // ---- 舞台手势：滚轮缩放、空格 / 中键平移、双指缩放 ----
  esBoard.addEventListener('wheel',(event) => {
    if (!editorOpen()) return;
    event.preventDefault();
    const factor = event.deltaMode===1 ? 16 : event.deltaMode===2 ? 240 : 1;
    const box = esBoard.getBoundingClientRect();
    zoomStage(es.s*Math.exp(-Math.max(-180,Math.min(180,event.deltaY*factor))*.0027),event.clientX-box.left,event.clientY-box.top);
  },{passive:false});

  function stagePixel(event,clamp=false) {
    const box = esFrame.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const fx = (event.clientX-box.left)/box.width*es.w, fy = (event.clientY-box.top)/box.height*es.h;
    if (!clamp && (fx<0 || fy<0 || fx>=es.w || fy>=es.h)) return null;
    return {x:Math.max(0,Math.min(es.w-1,Math.floor(fx))),y:Math.max(0,Math.min(es.h-1,Math.floor(fy)))};
  }

  function beginStagePan(event) {
    es.pan = {id:event.pointerId,sx:event.clientX,sy:event.clientY,x:es.x,y:es.y};
    esBoard.setPointerCapture(event.pointerId);
    document.body.classList.add('es-pan');
    event.preventDefault();
    event.stopPropagation();
  }

  function pinchMetrics() {
    const [a,b] = [...es.pointers.values()];
    return {dist:Math.hypot(a.x-b.x,a.y-b.y) || 1,x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  }

  esBoard.addEventListener('pointerdown',(event) => {
    if (!editorOpen() || event.target.closest('.le-callout')) return;
    if (event.pointerType==='touch') {
      es.pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if (es.pointers.size===2) {
        cancelStroke();
        es.pinch = {...pinchMetrics(),s:es.s,ox:es.x,oy:es.y};
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if (event.button===1 || (event.button===0 && es.space)) return beginStagePan(event);
    if (event.button!==0) return;
    if (layerEditor) editorPointerDown(event);
  },true);

  esBoard.addEventListener('pointermove',(event) => {
    if (!editorOpen()) return;
    if (es.pointers.has(event.pointerId)) es.pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if (es.pinch && es.pointers.size>=2) {
      const now = pinchMetrics();
      const box = esBoard.getBoundingClientRect();
      const next = Math.max(es.fit*0.2,Math.min(48,es.pinch.s*now.dist/es.pinch.dist));
      const k = next/es.pinch.s;
      const cx = es.pinch.x-box.left, cy = es.pinch.y-box.top;
      es.s = next;
      es.x = cx - (cx-es.pinch.ox)*k + (now.x-es.pinch.x);
      es.y = cy - (cy-es.pinch.oy)*k + (now.y-es.pinch.y);
      es.user = true;
      applyStageView();
      return;
    }
    if (es.pan?.id===event.pointerId) {
      es.x = es.pan.x + event.clientX-es.pan.sx;
      es.y = es.pan.y + event.clientY-es.pan.sy;
      es.user = true;
      applyStageView();
      return;
    }
    if (layerEditor) editorPointerMove(event);
  });

  function endStagePointer(event,cancelled) {
    es.pointers.delete(event.pointerId);
    if (es.pointers.size<2) es.pinch = null;
    if (es.pan?.id===event.pointerId) {
      es.pan = null;
      document.body.classList.remove('es-pan');
      if (esBoard.hasPointerCapture?.(event.pointerId)) esBoard.releasePointerCapture(event.pointerId);
    }
    if (layerEditor) editorPointerUp(event,cancelled);
  }
  esBoard.addEventListener('pointerup',(event) => endStagePointer(event,false));
  esBoard.addEventListener('pointercancel',(event) => endStagePointer(event,true));
  esBoard.addEventListener('pointerleave',() => { esBrush.hidden = true; });

  // ---- 蚂蚁线：选区描边画在屏幕坐标的叠加画布上 ----
  function mergeOutline(segments) {
    const horizontal = new Map(), vertical = new Map();
    for (let i = 0; i<segments.length; i += 4) {
      if (segments[i+1]===segments[i+3]) { const line = horizontal.get(segments[i+1]); if (line) line.push(segments[i]); else horizontal.set(segments[i+1],[segments[i]]); }
      else { const line = vertical.get(segments[i]); if (line) line.push(segments[i+1]); else vertical.set(segments[i],[segments[i+1]]); }
    }
    const out = [];
    const walk = (lines,emit) => {
      for (const [at,values] of lines) {
        values.sort((a,b) => a-b);
        let start = values[0], previous = values[0];
        for (let k = 1; k<values.length; k++) {
          if (values[k]!==previous+1) { emit(at,start,previous+1); start = values[k]; }
          previous = values[k];
        }
        emit(at,start,previous+1);
      }
    };
    walk(horizontal,(y,from,to) => out.push(from,y,to,y));
    walk(vertical,(x,from,to) => out.push(x,from,x,to));
    return Int32Array.from(out);
  }

  function paintAnts() {
    const bw = esBoard.clientWidth, bh = esBoard.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    if (esAnts.width!==Math.round(bw*ratio) || esAnts.height!==Math.round(bh*ratio)) {
      esAnts.width = Math.round(bw*ratio);
      esAnts.height = Math.round(bh*ratio);
    }
    const context = esAnts.getContext('2d');
    context.setTransform(ratio,0,0,ratio,0,0);
    context.clearRect(0,0,bw,bh);
    const ed = layerEditor;
    if (!ed?.selRuns || ed.peek) return;
    const runs = ed.selRuns;
    context.beginPath();
    for (let i = 0; i<runs.length; i += 4) {
      context.moveTo(runs[i]*es.s+es.x,runs[i+1]*es.s+es.y);
      context.lineTo(runs[i+2]*es.s+es.x,runs[i+3]*es.s+es.y);
    }
    context.lineWidth = 1;
    context.setLineDash([]);
    context.strokeStyle = '#fff';
    context.stroke();
    context.setLineDash([4,4]);
    context.lineDashOffset = -ed.antPhase;
    context.strokeStyle = '#000';
    context.stroke();
  }

  function startAnts() {
    if (es.antTimer || reducedMotion()) return;
    es.antTimer = setInterval(() => {
      const ed = layerEditor;
      if (!ed?.selRuns) return stopAnts();
      ed.antPhase = (ed.antPhase+1) % 8;
      paintAnts();
    },110);
  }

  function stopAnts() {
    clearInterval(es.antTimer);
    es.antTimer = 0;
  }

  function loadPicture(url) {
    return new Promise((resolve,reject) => {
      const picture = new Image();
      picture.onload = () => resolve(picture);
      picture.onerror = () => reject(new Error('图片载入失败'));
      picture.src = url;
    });
  }

  // 一份带尺寸信息的标签 / 填补区副本（运行时的 encode* 需要 width / height）
  function labelCopy(ed,source) {
    const copy = R.emptyLabelMap(ed.w,ed.h);
    if (source) copy.set(source);
    return copy;
  }

  // Display only: the warning and the badge number still follow the scored deltaE.
  function trustedNote(layer) {
    const trusted = layer.metrics?.deltaETrusted, scored = layer.metrics?.deltaE;
    if (!Number.isFinite(trusted) || !Number.isFinite(scored) || Math.abs(scored-trusted)<2) return '';
    return '接缝参考含前景边缘，可信背景口径 ΔE ' + trusted.toFixed(1) + '（仅供参考，告警仍按评分判定）';
  }

  function deltaBadge(layer) {
    const value = layerIssue(layer), note = trustedNote(layer);
    if (layer.alignmentWarning && !(value>5)) return '<span class="layer-delta bad" title="' + esc('补画颜色没有对齐，可手动微调或重试' + (note ? '\n' + note : '')) + '">颜色未对齐</span>';
    if (!Number.isFinite(value)) return '';
    const level = value<=3 ? 'ok' : value<=5 ? 'warn' : 'bad';
    return '<span class="layer-delta ' + level + '" title="' + esc('接缝色差 ΔE（≤3 良好，3–5 注意，>5 颜色未对齐）' + (note ? '\n' + note : '')) + '">' + (level==='bad' ? '颜色未对齐 ' : 'ΔE ') + value.toFixed(1) + '</span>';
  }

  function layerStateText(node,layer) {
    const live = layerAttempts.get(node.id + ':' + layer.id);
    if (layer.status==='running' && live) return live.retry ? '颜色未对齐，第 2 次尝试…' : '生成中… 第 ' + live.attempt + ' 次尝试';
    if (layer.status==='ready' && layer.attempts>1) return '完成 · 第 ' + layer.attempts + ' 次尝试';
    return layerStatusText[layer.status];
  }

  // ================= 图层视图（双击图层组节点进入） =================
  const layerBitmaps = new Map();
  const layerRepaintReady = () => Boolean(localGenerationEndpoint) && hasFn(R,'repaintImage') && typeof CanvasRepaint==='object' && Boolean(CanvasRepaint);
  const selectedLayerOf = (node) => layerSel?.id===node?.id ? layerList(node).find((item) => item.id===layerSel.layer) : null;

  function layerSummary(node) {
    const layers = layerList(node);
    const run = layerRuns.get(node.id);
    const ready = layers.filter((layer) => layer.status==='ready').length;
    const failed = layers.filter((layer) => layer.status==='error').length;
    if (run) return run.kind==='mask' ? '识别蒙版中…' : run.kind==='repaint' ? '局部重绘中…' : '生成中 ' + ready + '/' + layers.length;
    return {mask:'第 1 步 · 蒙版待确认',fill:'第 2 步 · 填补区待确认'}[node.stage] || (failed ? failed + ' 层失败' : ready + '/' + layers.length + ' 层完成');
  }

  function openLayerView(node) {
    if (node?.flow) return openFlowLayers(node);
    if (!node || node.type!=='layers' || layerEditor) return;
    layerView = {nodeId:node.id,solo:false,token:0,paintKey:'',repaint:null,confirmDelete:null,stale:false};
    layerBitmaps.clear();
    setSelection('node',node.id);
    showEditorStage(node.width || 512,node.height || 512,'layers');
    renderLayerView(true);
  }

  function closeLayerView() {
    if (!layerView) return;
    layerView = null;
    layerBitmaps.clear();
    hideEditorStage();
    renderGraph();
    renderBar();
  }

  function layerBitmap(node,layer,raw) {
    const url = raw ? layer.rawDataUrl : layer.dataUrl;
    const key = node.id + ':' + layer.id + ':' + (raw ? 'raw' : 'main');
    const hit = layerBitmaps.get(key);
    if (hit && hit.url===url) return hit.promise;
    const promise = loadPicture(url);
    layerBitmaps.set(key,{url,promise});
    return promise;
  }

  async function paintLayerStage(node) {
    const view = layerView;
    if (!view) return;
    const layers = layerList(node);
    const selectedId = layerSel?.id===node.id ? layerSel.layer : null;
    const before = layerCompare?.id===node.id && layerCompare.before;
    const key = [selectedId,view.solo,before,view.repaint?.layerId].concat(layers.map((layer) => layer.id + ':' + (layerVisible(layer) ? 1 : 0) + ':' + (layer.dataUrl ? layer.dataUrl.length : 0) + ':' + (layer.rawDataUrl ? layer.rawDataUrl.length : 0))).join('|');
    if (view.paintKey===key) return;
    view.paintKey = key;
    const token = ++view.token;
    const drawn = [];
    for (const layer of layers) {
      if (!layerVisible(layer) || !layer.dataUrl) continue;
      try { drawn.push([layer,await layerBitmap(node,layer,before && layer.rawDataUrl ? true : false)]); } catch { /* 解码失败的层跳过 */ }
      if (layerView!==view || view.token!==token) return;
    }
    esComp.width = node.width || es.w;
    esComp.height = node.height || es.h;
    const context = esComp.getContext('2d');
    for (const [layer,picture] of drawn) {
      const dim = selectedId && layer.id!==selectedId;
      context.globalAlpha = dim ? (view.solo ? 0 : 0.28) : 1;
      if (context.globalAlpha>0) context.drawImage(picture,0,0,esComp.width,esComp.height);
    }
    context.globalAlpha = 1;
  }

  function layerRowHtml(node,layer) {
    const id = esc(node.id), lid = esc(layer.id);
    const raw = layerCompare?.id===node.id && layerCompare.before && layer.rawDataUrl;
    const thumb = layer.dataUrl ? '<img data-layer-img="' + lid + '"' + (raw ? ' data-raw="1"' : '') + ' alt="" draggable="false">' :
      (layer.status==='running' ? '<span class="layer-spin"></span>' : icon('image'));
    const failure = layer.status==='error' && layer.error ? '<small class="layer-err" title="' + esc(layer.error) + '">' + esc(layer.error.split('\n')[0]) + '</small>' : '';
    const on = layerSel?.id===node.id && layerSel.layer===layer.id;
    return '<div class="layer-row' + (on ? ' on' : '') + '" role="listitem" data-layer="' + lid + '" data-status="' + layer.status + '" data-hidden="' + !layerVisible(layer) + '">' +
      '<span class="layer-grip" data-layer-grip="' + lid + '" title="拖动排序">' + icon('grip') + '</span>' +
      '<span class="layer-thumb">' + thumb + '</span>' +
      '<div class="layer-main" data-action="layer-select" data-id="' + id + '" data-layer="' + lid + '"><span class="layer-name" data-layer-name="' + lid + '" title="双击重命名">' + esc(layer.name) + '</span>' +
        '<small class="layer-state">' + esc(layerStateText(node,layer)) + '</small>' + deltaBadge(layer) + failure + '</div>' +
      '<button type="button" class="icon-button layer-eye" data-action="layer-eye" data-id="' + id + '" data-layer="' + lid + '" aria-pressed="' + layerVisible(layer) + '" aria-label="' + (layerVisible(layer) ? '隐藏' : '显示') + '图层" title="显示 / 隐藏">' + icon(layerVisible(layer) ? 'preview' : 'eyeoff') + '</button></div>';
  }

  function adjustHtml(node,layer) {
    if (!hasFn(R,'adjustLayer') || !layer?.dataUrl) return '';
    const key = node.id + ':' + layer.id;
    const memory = adjustMemory.get(key);
    const values = memory?.result===layer.dataUrl ? memory.values : adjustZero();
    const sliders = [['brightness','明度',-100,100],['contrast','对比度',-100,100],['hue','色相',-180,180],['saturation','饱和度',-100,100],['feather','边缘羽化',0,20]];
    const part = partById(node,layer.id);
    const realign = hasFn(R,'realignLayer') && part && node.labelMap && layer.rawDataUrl ?
      '<button type="button" class="lc-btn" data-action="layer-realign" data-id="' + esc(node.id) + '" data-layer="' + esc(layer.id) + '"' + (layerRunBusy(node) ? ' disabled' : '') + '>' + icon('retry') + '<span>自动重新对齐</span><small>本地计算 · 0 次调用</small></button>' : '';
    return layerMoveHtml(node,layer,values,layerRunBusy(node)) + '<div class="lc-sec" aria-label="微调「' + esc(layer.name) + '」"><div class="lc-sec-head"><strong>颜色与边缘</strong>' +
      '<button type="button" class="button" data-action="layer-adjust-reset" data-id="' + esc(node.id) + '" title="位置、变形和颜色都回到调整前">全部还原</button></div>' +
      sliders.map(([name,label,min,max]) => '<label class="ctl-row"><span>' + label + '</span><input type="range" min="' + min + '" max="' + max + '" step="1" value="' + values[name] +
        '" data-adjust="' + name + '" data-id="' + esc(node.id) + '" data-layer="' + esc(layer.id) + '" aria-label="' + label + '"><output>' + values[name] + '</output></label>').join('') + realign + '</div>';
  }

  function repaintFormHtml(node,layer) {
    const rp = layerView.repaint;
    return '<div class="lc-sec" data-layer-repaint><div class="lc-sec-head"><strong>局部重绘 · ' + esc(layer.name) + '</strong></div>' +
      '<p class="item-note">在左侧画面里涂抹或框选要修改的范围，写一句提示词。只会改这一层，调用 1 次。</p>' +
      '<div class="seg" role="group" aria-label="选区方式"><button type="button" data-action="layer-repaint-mode" data-value="brush" aria-pressed="' + (rp.mode!=='rectangle') + '">画笔</button>' +
      '<button type="button" data-action="layer-repaint-mode" data-value="rectangle" aria-pressed="' + (rp.mode==='rectangle') + '">框选</button></div>' +
      '<label class="ctl-row"><span>笔刷</span><input type="range" min="8" max="160" value="' + rp.size + '" data-lrp="size" aria-label="笔刷大小"' + (rp.mode==='rectangle' ? ' disabled' : '') + '><output>' + rp.size + '</output></label>' +
      '<label class="field"><span>重绘指令</span><textarea data-lrp="prompt" maxlength="4000" rows="3" placeholder="例如：把发梢改成浅蓝色">' + '\n' + esc(rp.prompt) + '</textarea></label>' +
      '<div class="inline-actions"><button type="button" class="button generate-button" data-action="layer-repaint-submit" data-id="' + esc(node.id) + '" data-layer="' + esc(layer.id) + '"' + (rp.has ? '' : ' disabled') + '>' + icon('spark') + '重绘选区 · 1 次调用</button>' +
      '<button type="button" class="button" data-action="layer-repaint-clear">清空选区</button>' +
      '<button type="button" class="button" data-action="layer-repaint-cancel">取消</button></div></div>';
  }

  function layerCardHtml(node,layer,busy) {
    const id = esc(node.id), lid = esc(layer.id);
    const part = partById(node,layer.id);
    const view = layerView;
    const item = (mark,actionName,label,hint,extra = '',disabled = false) => '<button type="button" class="lc-btn ' + extra + '" data-action="' + actionName + '" data-id="' + id + '" data-layer="' + lid + '"' + (disabled ? ' disabled' : '') + '>' + icon(mark) + '<span>' + label + '</span>' + (hint ? '<small>' + hint + '</small>' : '') + '</button>';
    const editable = Boolean(part && node.labelMap && maskKernel());
    const deleting = view.confirmDelete===layer.id;
    const repainting = view.repaint?.layerId===layer.id;
    return '<section class="layer-card" aria-label="单层翻修：' + esc(layer.name) + '"><header class="lc-head"><strong>' + esc(layer.name) + '</strong><small>' + esc(layerStateText(node,layer)) + '</small></header>' +
      (trustedNote(layer) ? '<p class="lc-note">' + esc(trustedNote(layer)) + '</p>' : '') +
      '<div class="lc-list">' +
        item('retry','layer-retry','重新生成此层','1 次调用 · 保留蒙版与填补区','',busy) +
        (layerRepaintReady() && layer.dataUrl && layer.status==='ready' ? item('edit','layer-repaint','局部重绘此层','1 次调用','',busy || Boolean(view.repaint)) : '') +
        (editable && layer.id!==otherId() ? item('scan','layer-edit-fill-one','修改此层补画区','确认后只重跑这一层','',busy) : '') +
        (editable && layer.id!==otherId() ? item('segment','layer-edit-mask-one','修改此层蒙版范围','改完只重跑受影响的层','',busy) : '') +
      '</div>' + (repainting ? repaintFormHtml(node,layer) : '') + adjustHtml(node,layer) +
      '<div class="lc-list">' +
        item('edit','layer-rename','重命名','') +
        item('output','layer-extract','拖出为画布节点','',layer.dataUrl && layer.status==='ready' ? '' : 'is-disabled',!(layer.dataUrl && layer.status==='ready')) +
        (editable && layer.id!==otherId() ? item('trash','layer-delete',deleting ? '再点一次确认删除' : '删除此层',deleting ? '像素会并入「其他」，⌘Z 可撤销' : '','danger',busy) : '') +
      '</div></section>';
  }

  function renderLayerView(force = false) {
    const view = layerView;
    if (!view) return;
    const node = lookup(view.nodeId);
    if (!node || node.type!=='layers') return closeLayerView();
    if (layerDrag?.active) return;
    const active = document.activeElement;
    if (!force && active instanceof Element && esSide.contains(active) && active.matches('input,textarea')) { view.stale = true; paintLayerStage(node); return; }
    view.stale = false;
    const layers = layerList(node);
    const run = layerRuns.get(node.id);
    const busy = Boolean(run);
    const id = esc(node.id);
    const failed = layers.filter((layer) => layer.status==='error').length;
    const hasRaw = layers.some((layer) => layer.rawDataUrl);
    const before = Boolean(layerCompare?.id===node.id && layerCompare.before);
    const selectedLayer = selectedLayerOf(node);
    if (view.confirmDelete && view.confirmDelete!==selectedLayer?.id) view.confirmDelete = null;
    if (view.repaint && view.repaint.layerId!==selectedLayer?.id) cancelLayerRepaint(false);
    const head = '<div class="ep-title"><strong>图层</strong><span class="ep-sub" aria-live="polite">' + esc(layerSummary(node)) + '</span></div>' + (node.labelMap ? stepsHtml(3,'layers',node) : '');
    const seg = '<div class="ep-tools">' +
      '<div class="seg" role="group" aria-label="画面显示"><button type="button" data-action="layer-solo" data-id="' + id + '" data-value="comp" aria-pressed="' + !view.solo + '">合成图</button>' +
        '<button type="button" data-action="layer-solo" data-id="' + id + '" data-value="solo" aria-pressed="' + view.solo + '" title="只显示选中的那一层">单层独显</button></div>' +
      (hasRaw ? '<div class="seg" role="group" aria-label="对齐前后对比"><button type="button" data-action="layer-compare" data-id="' + id + '" data-value="before" aria-pressed="' + before + '">对齐前</button>' +
        '<button type="button" data-action="layer-compare" data-id="' + id + '" data-value="after" aria-pressed="' + !before + '">对齐后</button></div>' : '') + '</div>';
    const runRow = busy ? '<div class="ep-run"><span class="ep-sub">' + esc(layerSummary(node)) + '</span><button type="button" class="button" data-action="cancel-run" data-id="' + id + '" aria-label="取消拆分">' + icon('stop') + '取消</button></div>' :
      failed ? '<div class="ep-run"><span class="ep-sub">' + failed + ' 层失败</span><button type="button" class="button" data-action="layer-retry-failed" data-id="' + id + '">' + icon('retry') + '重试失败的层</button></div>' : '';
    const stageRow = node.labelMap && maskKernel() && !busy ?
      '<div class="inline-actions">' + button('edit','layer-edit-mask','返回修改蒙版',node.id) + button('scan','layer-edit-fill','返回修改填补区',node.id) + '</div>' :
      !node.labelMap && maskKernel() && !busy ? '<div class="inline-actions">' + button('spark','layer-mask-ai','识别蒙版（1 次调用）',node.id,'generate-button') + button('edit','layer-mask-manual','手动标注',node.id) + '</div>' : '';
    const outRow = !busy && layers.some((layer) => layer.dataUrl) ? '<div class="inline-actions">' + button('image','layer-flatten','合成为图片',node.id) + button('output','layer-extract-all','全部拖出',node.id) + '</div>' : '';
    const body = seg + runRow + stageRow + outRow +
      '<div class="layer-list" role="list" aria-label="图层列表（由上到下）">' + layers.map((layer,index) => layerRowHtml(node,layers[layers.length-1-index])).join('') + '</div>' +
      (selectedLayer ? layerCardHtml(node,selectedLayer,busy) : '<p class="item-note ep-hint">点一行选中该层：画面只高亮它，下面出现单层翻修选项。拖动 ⠿ 排序，👁 显示或隐藏。</p>');
    setPanel(head,body,'');
    if (selectedLayer && view.lastScrolled!==selectedLayer.id) {
      view.lastScrolled = selectedLayer.id;
      requestAnimationFrame(() => $('.layer-card',esSide)?.scrollIntoView({block:'nearest'}));
    } else if (!selectedLayer) view.lastScrolled = null;
    loadLayerThumbs(esSide,node);
    renderStageToolbar();
    paintLayerStage(node);
  }

  // ---- 单层局部重绘 ----
  function startLayerRepaint(node,layer) {
    const view = layerView;
    if (!view || view.repaint || !layerRepaintReady()) return;
    const canvasEl = document.createElement('canvas');
    canvasEl.className = 'es-repaint';
    const rectangle = document.createElement('span');
    rectangle.className = 'es-repaint-rect';
    rectangle.hidden = true;
    esFrame.append(canvasEl,rectangle);
    const rp = view.repaint = {layerId:layer.id,mode:'brush',size:48,prompt:'',has:false,editor:null,controller:null};
    rp.editor = CanvasRepaint.mount(canvasEl,rectangle,node.width,node.height,(has) => {
      rp.has = has;
      const submit = $('[data-action="layer-repaint-submit"]',esSide);
      if (submit) submit.disabled = !has;
    });
    rp.editor.setSize(rp.size);
    view.paintKey = '';
    renderLayerView(true);
  }

  function cancelLayerRepaint(render = true) {
    const view = layerView;
    if (!view?.repaint) return;
    view.repaint = null;
    for (const extra of esFrame.querySelectorAll('.es-repaint,.es-repaint-rect')) extra.remove();
    view.paintKey = '';
    if (render) renderLayerView(true);
  }

  async function submitLayerRepaint(node,layerId) {
    const view = layerView;
    const rp = view?.repaint;
    const layer = layerList(node).find((item) => item.id===layerId);
    if (!rp || !layer?.dataUrl || layerRunBusy(node)) return;
    const prompt = ($('[data-lrp="prompt"]',esSide)?.value || rp.prompt).trim();
    if (!prompt) return toast('请输入重绘指令');
    const mask = rp.editor.dataUrl();
    if (!mask) return toast('请先涂抹或框选需要重绘的区域');
    if (!localGenerationEndpoint) return toast('请在本机预览中使用局部重绘');
    if (needsGenerationConfirm() && !(await confirmGeneration(1,'image'))) return;
    if (lookup(node.id)!==node || layerView!==view) return;
    const controller = new AbortController();
    layerRuns.set(node.id,{controller,kind:'repaint'});
    cancelLayerRepaint(false);
    G.updateLayer(state,node.id,layerId,{status:'running',error:''});
    renderGraph();
    renderBar();
    try {
      const image = await R.repaintImage({prompt,source:{dataUrl:layer.dataUrl},mask:{dataUrl:mask},processing:{denoise:true}},{signal:controller.signal});
      if (lookup(node.id)!==node || controller.signal.aborted) throw controller.signal.reason || userCancel;
      step(() => G.updateLayer(state,node.id,layerId,{dataUrl:image.dataUrl,status:'ready',error:''}));
      adjustMemory.delete(node.id + ':' + layerId);
      toast('「' + layer.name + '」局部重绘完成，⌘Z 可撤销');
    } catch (error) {
      G.updateLayer(state,node.id,layerId,{status:'ready',error:''});
      if (controller.signal.aborted) { if (controller.signal.reason===userCancel) toast('已取消重绘'); }
      else report(error);
    } finally {
      if (layerRuns.get(node.id)?.controller===controller) layerRuns.delete(node.id);
      renderGraph();
      renderBar();
      persistNow();
    }
  }

  // ---- 单层：删除、自动重新对齐 ----
  async function deleteLayerPart(node,layerId) {
    const part = partById(node,layerId);
    if (!part || !node.labelMap || layerRunBusy(node)) return;
    layerView.confirmDelete = null;
    try {
      const size = {width:node.width,height:node.height};
      const map = await R.decodeLabelMap(node.labelMap,size);
      const png = await R.encodeLabelMap(R.remapLabels(map,{[part.index]:0}));
      if (lookup(node.id)!==node) return;
      step(() => G.removePart(state,node.id,layerId,png));
      layerSel = null;
      adjustMemory.delete(node.id + ':' + layerId);
      renderGraph();
      renderBar();
      persistNow();
      toast('已删除「' + part.name + '」，像素并入「其他」，⌘Z 可撤销');
      if (layerList(node).some((layer) => layer.id===otherId() && layer.status!=='ready')) runLayerJob(node,[otherId()]);
    } catch (error) { report(error); }
  }

  const realigned = new Set();
  async function realignOne(node,layerId) {
    const layer = layerList(node).find((item) => item.id===layerId);
    const source = lookup(node.sourceId);
    if (!hasFn(R,'realignLayer') || !layer?.rawDataUrl || !canSeeImage(source) || layerRunBusy(node)) return;
    const key = node.id + ':' + layerId;
    const strength = realigned.has(key) ? 'strong' : 'normal';
    const picture = {dataUrl:source.dataUrl,width:source.width,height:source.height,name:source.name};
    try {
      const out = await R.realignLayer({original:picture,source:picture,labelMap:node.labelMap,parts:node.parts,partId:layerId,fillMask:node.fillMasks?.[layerId],rawDataUrl:layer.rawDataUrl,strength});
      if (lookup(node.id)!==node || !out?.dataUrl) return;
      const was = layerIssue(layer);
      step(() => G.updateLayer(state,node.id,layerId,{dataUrl:out.dataUrl,metrics:out.metrics ?? layer.metrics,alignmentWarning:out.alignmentWarning ?? null,status:'ready',error:''}));
      adjustMemory.delete(key);
      realigned.add(key);
      const now = out.metrics?.deltaE, trusted = out.metrics?.deltaETrusted;
      toast('已重新对齐' + (Number.isFinite(was) && Number.isFinite(now) ? '：ΔE ' + was.toFixed(1) + ' → ' + now.toFixed(1) + (Number.isFinite(trusted) ? '（可信口径 ' + trusted.toFixed(1) + '）' : '') : '') + '（0 次模型调用）');
      renderGraph();
      renderBar();
      persistNow();
    } catch (error) { report(error); }
  }

  function loadLayerThumbs(scope,node) {
    if (!node || node.type!=='layers') return;
    for (const picture of scope.querySelectorAll('img[data-layer-img]:not([src]):not([data-loading])')) {
      const layer = layerList(node).find((item) => item.id===picture.dataset.layerImg);
      const url = picture.dataset.raw && layer?.rawDataUrl ? layer.rawDataUrl : layer?.dataUrl;
      if (!url) continue;
      picture.dataset.loading = '';
      const apply = (source) => { delete picture.dataset.loading; if (picture.isConnected) picture.src = source || url; };
      R.previewImage(url,node.width,node.height).then(apply,() => apply(url));
    }
  }

  const liveImages = () => state.nodes.flatMap((node) => node.type==='layers' ? layerList(node).flatMap((layer) => [layer.dataUrl,layer.rawDataUrl]) : [node.dataUrl]);

  function renameInline(element,commit) {
    if (!element || element.querySelector('input')) return;
    const previous = element.textContent;
    const field = document.createElement('input');
    field.className = 'layer-name-input';
    field.maxLength = 40;
    field.value = previous;
    field.setAttribute('aria-label','图层名称');
    element.replaceChildren(field);
    field.focus();
    field.select();
    let settled = false;
    const finish = (save) => {
      if (settled) return;
      settled = true;
      const value = field.value.trim();
      if (save && value && value!==previous) commit(value);
      else { element.textContent = previous; }
    };
    field.addEventListener('keydown',(event) => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key==='Enter') { event.preventDefault(); finish(true); }
      else if (event.key==='Escape') { event.preventDefault(); finish(false); }
    });
    field.addEventListener('blur',() => finish(true));
  }

  function extractLayer(node,layerId,point) {
    const layer = layerList(node).find((item) => item.id===layerId);
    if (!layer?.dataUrl || layer.status!=='ready') return toast('这一层还没有生成好');
    let created;
    try { created = step(() => G.layerToReference(state,node.id,layerId,point)); }
    catch (error) { return report(error); }
    setSelection('node',created.id);
    renderGraph();
    persistNow();
    toast('已拖出「' + layer.name + '」为参考节点，⌘Z 可撤销');
  }

  function spotRightOf(node) {
    const {w} = dimensionsOf(node);
    const x = node.x + w + 110;
    let y = node.y;
    const busy = () => state.nodes.some((item) => Math.abs(item.x-x)<cardSize && Math.abs(item.y-y)<cardSize);
    for (let attempt = 0; attempt<30 && busy(); attempt++) y += cardSize + 40;
    return {x,y};
  }

  // 面板里的行操作 --------------------------------------------------------
  function setLayerField(node,layerId,patch) {
    step(() => G.updateLayer(state,node.id,layerId,patch));
    renderGraph();
    renderBar();
  }

  function startLayerRename(node,layerId) {
    const element = esSide.querySelector('[data-layer-name="' + CSS.escape(layerId) + '"]');
    renameInline(element,(value) => setLayerField(node,layerId,{name:value}));
  }

  // 拖动排序：列表内上下拖动缩略图左侧的把手
  esSide.addEventListener('pointerdown',(event) => {
    const grip = event.target.closest('[data-layer-grip]');
    if (!grip || event.button!==0 || layerDrag || !state || !layerView) return;
    const node = lookup(layerView.nodeId);
    if (!node) return;
    layerDrag = {nodeId:node.id,layerId:grip.dataset.layerGrip,pointer:event.pointerId,start:{x:event.clientX,y:event.clientY},active:false,to:null,grip};
    grip.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  function layerDragMove(event) {
    const drag = layerDrag;
    if (!drag || event.pointerId!==drag.pointer) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX-drag.start.x,event.clientY-drag.start.y)<5) return;
      drag.active = true;
      drag.row = drag.grip.closest('.layer-row');
      drag.row?.classList.add('dragging');
      const node = lookup(drag.nodeId);
      const layer = layerList(node).find((item) => item.id===drag.layerId);
      drag.ghost = document.createElement('div');
      drag.ghost.className = 'layer-ghost';
      drag.ghost.innerHTML = '<span class="layer-thumb">' + (layer?.dataUrl ? '<img alt="" draggable="false">' : '') + '</span><span>' + esc(layer?.name || '') + '</span>';
      const picture = $('img',drag.ghost);
      if (picture) picture.src = drag.row?.querySelector('img')?.src || layer.dataUrl;
      document.body.append(drag.ghost);
    }
    drag.ghost.style.left = event.clientX + 12 + 'px';
    drag.ghost.style.top = event.clientY + 12 + 'px';
    const rows = [...esSide.querySelectorAll('.layer-row')].filter((row) => row!==drag.row);
    rows.forEach((row) => row.classList.remove('drop-before','drop-after'));
    let index = 0;
    for (const row of rows) { const box = row.getBoundingClientRect(); if (event.clientY>box.top+box.height/2) index++; }
    drag.to = index;
    const mark = rows[index] ? [rows[index],'drop-before'] : rows.length ? [rows[rows.length-1],'drop-after'] : null;
    mark?.[0].classList.add(mark[1]);
  }

  function layerDragEnd(event,cancelled=false) {
    const drag = layerDrag;
    if (!drag || event.pointerId!==drag.pointer) return;
    layerDrag = null;
    drag.ghost?.remove();
    drag.row?.classList.remove('dragging');
    if (drag.grip.hasPointerCapture?.(drag.pointer)) drag.grip.releasePointerCapture(drag.pointer);
    const node = lookup(drag.nodeId);
    if (drag.active && node && !cancelled && drag.to!==null && !layerRunBusy(node)) {
      const layers = layerList(node);
      const toIndex = layers.length-1-drag.to;
      if (layers.findIndex((layer) => layer.id===drag.layerId)!==toIndex) {
        step(() => G.moveLayer(state,node.id,drag.layerId,toIndex));
        renderGraph();
      }
    }
    renderBar();
    renderLayerView(true);
  }

  esSide.addEventListener('pointermove',layerDragMove);
  esSide.addEventListener('pointerup',(event) => layerDragEnd(event));
  esSide.addEventListener('pointercancel',(event) => layerDragEnd(event,true));
  esSide.addEventListener('dblclick',(event) => {
    const partName = event.target.closest('[data-le-name]');
    if (partName && layerEditor) {
      const node = lookup(layerEditor.nodeId);
      if (node) renameInline(partName,(value) => renamePart(node,partName.dataset.leName,value));
      return;
    }
    const name = event.target.closest('[data-layer-name]');
    const node = lookup(layerView?.nodeId);
    if (name && node?.type==='layers') startLayerRename(node,name.dataset.layerName);
  });

  // 手动微调：本地像素运算，结果写回图层并可撤销
  esSide.addEventListener('input',(event) => {
    const slider = event.target.closest?.('input[data-adjust]');
    if (slider) {
      const output = slider.parentElement.querySelector('output');
      if (output) output.textContent = slider.value;
      return;
    }
    const repaintField = event.target.closest?.('[data-lrp]');
    const rp = layerView?.repaint;
    if (repaintField && rp) {
      if (repaintField.dataset.lrp==='prompt') rp.prompt = repaintField.value;
      else if (repaintField.dataset.lrp==='size') {
        rp.size = Number(repaintField.value);
        rp.editor.setSize(rp.size);
        const output = repaintField.parentElement.querySelector('output');
        if (output) output.textContent = repaintField.value;
      }
    }
  });
  esSide.addEventListener('change',async (event) => {
    const slider = event.target.closest?.('input[data-adjust]');
    if (!slider || !hasFn(R,'adjustLayer')) return;
    const node = lookup(slider.dataset.id);
    const layer = layerList(node).find((item) => item.id===slider.dataset.layer);
    if (!layer?.dataUrl) return;
    const values = {};
    for (const input of esSide.querySelectorAll('input[data-adjust]')) values[input.dataset.adjust] = Number(input.value);
    await applyLayerAdjust(node,layer,values);
  });

  function resetAdjust(node) {
    const layer = layerList(node).find((item) => item.id===layerSel?.layer);
    const memory = layer && adjustMemory.get(node.id + ':' + layer.id);
    if (!memory || memory.result!==layer.dataUrl) return;
    adjustMemory.delete(node.id + ':' + layer.id);
    setLayerField(node,layer.id,{dataUrl:memory.base});
    renderLayerView(true);
    persistNow();
  }

  // ================= 第 1/2/3 步：蒙版、填补区、拆分（画布内编辑模式） =================
  // 像素运算全部走 R.*，部位数据全部走 G.*；侧栏与舞台由上面的 es* 共用。

  const partByIndex = (node,index) => (node.parts || []).find((part) => part.index===index);
  const partById = (node,id) => (node.parts || []).find((part) => part.id===id);
  const fillCount = (array) => { let n = 0; for (let i = 0; i<array.length; i++) if (array[i]) n++; return n; };
  const smallPartFallbackRe = /眼|瞳|眉|嘴|前发|配饰|饰品|耳饰|发饰/;

  // 当旧内核没有提供 R.partAnchors 时，用最大四连通域的内部距离变换最大值计算部位锚点。
  function fallbackPartAnchors(map,w,h,parts) {
    const total = w*h;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    const byIndex = new Map();
    for (const part of parts) byIndex.set(part.index,{part,area:0,bestCount:0,bestSeed:-1,minX:w,minY:h,maxX:-1,maxY:-1});
    for (let i = 0; i<total; i++) {
      const label = map[i];
      const info = label ? byIndex.get(label) : null;
      if (!info) continue;
      const x = i % w, y = (i - x) / w;
      info.area++;
      if (x < info.minX) info.minX = x;
      if (x > info.maxX) info.maxX = x;
      if (y < info.minY) info.minY = y;
      if (y > info.maxY) info.maxY = y;
      if (visited[i]) continue;
      let head = 0, tail = 0;
      visited[i] = 1;
      queue[tail++] = i;
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w, cy = (cur - cx) / w;
        if (cx > 0 && !visited[cur-1] && map[cur-1]===label) { visited[cur-1] = 1; queue[tail++] = cur-1; }
        if (cx + 1 < w && !visited[cur+1] && map[cur+1]===label) { visited[cur+1] = 1; queue[tail++] = cur+1; }
        if (cy > 0 && !visited[cur-w] && map[cur-w]===label) { visited[cur-w] = 1; queue[tail++] = cur-w; }
        if (cy + 1 < h && !visited[cur+w] && map[cur+w]===label) { visited[cur+w] = 1; queue[tail++] = cur+w; }
      }
      if (tail > info.bestCount) { info.bestCount = tail; info.bestSeed = i; }
    }
    return parts.map((part) => {
      const info = byIndex.get(part.index);
      if (!info || !info.area || info.bestSeed < 0) return null;
      const bx = info.minX, by = info.minY, bw = info.maxX - bx + 1, bh = info.maxY - by + 1;
      const comp = new Uint8Array(bw*bh);
      const q = new Int32Array(info.bestCount);
      let head = 0, tail = 0;
      const sx = info.bestSeed % w, sy = (info.bestSeed - sx) / w;
      comp[(sy - by)*bw + (sx - bx)] = 1;
      q[tail++] = (sy - by)*bw + (sx - bx);
      while (head < tail) {
        const idx = q[head++];
        const lx = idx % bw, ly = (idx - lx) / bw;
        const gx = lx + bx, gy = ly + by;
        const tryPush = (nx,ny) => {
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) return;
          const ni = ny*bw + nx;
          if (!comp[ni] && map[(ny + by)*w + (nx + bx)]===part.index) { comp[ni] = 1; q[tail++] = ni; }
        };
        tryPush(lx-1,ly); tryPush(lx+1,ly); tryPush(lx,ly-1); tryPush(lx,ly+1);
      }
      const dist = new Int32Array(bw*bh);
      const inf = bw + bh + 4;
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const idx = y*bw + x;
          if (!comp[idx]) continue;
          const border = x===0 || y===0 || x===bw-1 || y===bh-1;
          let d = border ? 1 : inf;
          if (x > 0) d = Math.min(d,dist[idx-1] + 1);
          if (y > 0) d = Math.min(d,dist[idx-bw] + 1);
          dist[idx] = d;
        }
      }
      let bestD = -1, bestIdx = q[0];
      for (let y = bh - 1; y >= 0; y--) {
        for (let x = bw - 1; x >= 0; x--) {
          const idx = y*bw + x;
          if (!comp[idx]) continue;
          let d = dist[idx];
          if (x + 1 < bw) d = Math.min(d,dist[idx+1] + 1);
          if (y + 1 < bh) d = Math.min(d,dist[idx+bw] + 1);
          dist[idx] = d;
          if (d > bestD) { bestD = d; bestIdx = idx; }
        }
      }
      const ax = (bestIdx % bw) + bx, ay = Math.floor(bestIdx / bw) + by;
      return {partId:part.id,index:part.index,x:ax,y:ay,area:info.area,bbox:{x:bx,y:by,width:bw,height:bh}};
    });
  }

  function editorAnchors(ed,parts) {
    const key = parts.map((part) => part.id + ':' + part.index).join(',');
    if (ed.anchorCache?.map===ed.map && ed.anchorCache.key===key) return ed.anchorCache.list;
    let list;
    if (hasFn(R,'partAnchors')) {
      try { list = R.partAnchors(ed.map,parts); } catch { list = null; }
    }
    if (!Array.isArray(list)) list = fallbackPartAnchors(ed.map,ed.w,ed.h,parts);
    ed.anchorCache = {map:ed.map,key,list};
    return list;
  }

  function editorCounts(ed) {
    const counts = new Map();
    for (let i = 0; i<ed.map.length; i++) counts.set(ed.map[i],(counts.get(ed.map[i]) || 0)+1);
    return counts;
  }

  const fillSummary = (ed,node) => (node.parts || []).filter((part) => !ed.noFill.has(part.id) && ed.fill[part.id] && fillCount(ed.fill[part.id])>0);

  function hexRgb(hex) {
    const value = /^#[\da-f]{6}$/i.test(hex) ? parseInt(hex.slice(1),16) : 0x9aa8b8;
    return [value>>16 & 255,value>>8 & 255,value & 255];
  }

  // 一维避让布局：按目标 y 排开，保证同列标签之间严格留出间距，绝不重叠。
  function solveCalloutColumn(items,tagH,gap,maxH) {
    const n = items.length;
    if (!n) return [];
    const step = tagH + gap;
    const minY = tagH / 2 + 2;
    const pos = items.map((item) => item.ay);
    pos[0] = Math.max(minY,pos[0]);
    for (let i = 1; i < n; i++) pos[i] = Math.max(pos[i],pos[i-1] + step);
    const limit = Math.max(maxH - tagH / 2 - 2,minY + (n - 1)*step);
    if (pos[n-1] > limit) {
      pos[n-1] = limit;
      for (let i = n - 2; i >= 0; i--) pos[i] = Math.min(pos[i],pos[i+1] - step);
    }
    if (pos[0] < minY) {
      pos[0] = minY;
      for (let i = 1; i < n; i++) pos[i] = Math.max(pos[i],pos[i-1] + step);
    }
    return pos;
  }


  let editorOpening = false;
  async function openLayerEditor(node,stepNumber=1,options = {}) {
    if (node?.flow) return openFlowLayers(node);
    if (!node || node.type!=='layers' || !maskKernel() || layerEditor || editorOpening) return;
    const source = lookup(node.sourceId);
    if (!canSeeImage(source)) return toast('找不到原图，无法编辑蒙版');
    if (layerRunBusy(node)) return toast('正在运行，请先等待或取消');
    editorOpening = true;
    try {
      const w = source.width, h = source.height;
      const size = {width:w,height:h};
      const map = node.labelMap ? await R.decodeLabelMap(node.labelMap,size) : R.emptyLabelMap(w,h);
      const fill = {};
      for (const part of node.parts || []) {
        const stored = node.fillMasks?.[part.id];
        if (stored) fill[part.id] = await R.decodeFillMask(stored,size);
      }
      const returnTo = layerView ? 'layers' : null;
      if (layerView) { cancelLayerRepaint(false); layerView = null; layerBitmaps.clear(); }
      const wanted = options.partId ? partById(node,options.partId) : null;
      const ed = layerEditor = {nodeId:node.id,step:1,w,h,map,fill,noFill:new Set(node.noFill || []),tool:'segment',touched:false,radius:30,
        picture:{dataUrl:source.dataUrl,width:w,height:h},active:wanted?.index ?? (node.parts || [])[0]?.index ?? 0,fillPart:wanted?.id ?? (node.parts || [])[0]?.id,
        visitedFill:Boolean(node.noFill?.length || Object.keys(node.fillMasks || {}).length),hoverPart:null,confirmFace:false,faceBusy:false,faceController:null,
        anchorCache:null,undo:[],redo:[],segs:null,painting:null,last:null,
        sel:null,selRuns:null,antPhase:0,wand:{tol:32,contiguous:true,instant:false},pixels:null,maskVisible:true,peek:false,dirty:false,exitAsk:false,
        prevStage:node.stage,returnTo,initialGraph:G.snapshotGraph(state),
        initial:{map,fill:{...fill},noFill:new Set(node.noFill || []),partIds:(node.parts || []).map((part) => part.id)}};
      showEditorStage(w,h,'edit');
      esSource.src = source.dataUrl;
      await setEditorStep(stepNumber);
    } finally { editorOpening = false; }
  }

  function setEditSel(ed,mask) {
    const has = mask && hasWand() && !CanvasSelection.isEmpty(mask);
    ed.sel = has ? mask : null;
    ed.selRuns = has ? mergeOutline(CanvasSelection.outlineSegments(mask,ed.w,ed.h)) : null;
    if (has) startAnts();
    paintAnts();
    refreshSelUi(ed);
  }

  function refreshSelUi(ed) {
    const info = $('[data-sel-info]',esSide);
    if (info) info.textContent = ed.sel ? '选区 ' + CanvasSelection.count(ed.sel).toLocaleString('zh-CN') + ' 像素' : '当前没有选区';
    const commit = $('[data-action="le-commit-sel"]',esSide);
    if (commit) commit.disabled = !ed.sel;
  }

  async function setEditorStep(next) {
    const ed = layerEditor;
    const node = lookup(ed?.nodeId);
    if (!node) return;
    if (next===2) {
      const radius = Math.round(Math.min(ed.w,ed.h)*0.06);
      for (const part of node.parts || []) {
        if (ed.fill[part.id]) continue;
        try { ed.fill[part.id] = R.suggestFillMask(ed.map,node.parts,part.index,{radius}); }
        catch { ed.fill[part.id] = new Uint8Array(ed.w*ed.h); }
      }
      if (!ed.visitedFill) {
        ed.visitedFill = true;
        let suggested = [];
        if (hasFn(R,'suggestNoFill')) {
          try { suggested = R.suggestNoFill(ed.map,node.parts || [],ed.fill) || []; }
          catch { suggested = []; }
        } else {
          suggested = (node.parts || []).filter((part) => !fillCount(ed.fill[part.id] || []) || smallPartFallbackRe.test(part.name)).map((part) => part.id);
        }
        for (const id of suggested) ed.noFill.add(id);
      }
    }
    if (!partById(node,ed.fillPart)) ed.fillPart = (node.parts || [])[0]?.id;
    if (!ed.touched) ed.tool = next===1 ? 'segment' : 'brush';
    else if (next>1 && ed.tool==='segment') ed.tool = 'brush';
    ed.step = next;
    ed.hoverPart = null;
    ed.confirmFace = false;
    ed.exitAsk = false;
    ed.undo = [];
    ed.redo = [];
    setEditSel(ed,null);
    G.setPartLabel(state,node.id,{stage:next===1 ? 'mask' : 'fill'});
    fitStage();
    renderEditor();
  }

  async function runFaceRefine(node) {
    const ed = layerEditor;
    if (!ed || !node || ed.faceBusy || !hasFn(R,'requestFacePartMap')) return;
    const target = generationTarget();
    if (!target) return toast('放大识别脸部只使用本机生图，请在本机预览中使用');
    const controller = new AbortController();
    ed.faceBusy = true;
    ed.confirmFace = false;
    ed.faceController = controller;
    renderEditor();
    try {
      const refined = await R.requestFacePartMap(target,{source:ed.picture,parts:node.parts,labelMap:ed.map,confirmed:true},{signal:controller.signal});
      if (layerEditor!==ed || controller.signal.aborted || lookup(node.id)!==node) return;
      pushEditorUndo(ed);
      ed.map = refined;
      ed.fill = {};
      ed.visitedFill = false;
      ed.anchorCache = null;
      toast('已完成脸部放大识别');
    } catch (error) {
      if (!controller.signal.aborted) report(error);
    } finally {
      if (ed.faceController===controller) ed.faceController = null;
      ed.faceBusy = false;
      if (layerEditor===ed) renderEditor();
    }
  }

  const checkHtml = (label,attrs,checked) => '<label class="check"><input type="checkbox" ' + attrs + (checked ? ' checked' : '') + '><span>' + label + '</span></label>';
  const rangeHtml = (label,attrs,value,min,max,suffix = '') => '<label class="ctl-row"><span>' + label + '</span><input type="range" min="' + min + '" max="' + max + '" value="' + value + '" ' + attrs + ' aria-label="' + label + '"><output>' + value + suffix + '</output></label>';
  const displayedParts = (node) => (node.parts || []).slice().reverse();

  function toolOptionsHtml(ed,node) {
    const parts = [];
    if (ed.tool==='wand') {
      parts.push(rangeHtml('容差','data-le="tol"',ed.wand.tol,0,100));
      parts.push('<div class="ep-checks">' + checkHtml('连续','data-le="contiguous"',ed.wand.contiguous) + checkHtml('点击即归属','data-le="instant"',ed.wand.instant) + '</div>');
    } else if (ed.tool==='segment') {
      parts.push('<p class="item-note">点一块直接归入当前部位；Shift / Alt + 点击改为加入 / 减去选区。</p>');
    } else parts.push(rangeHtml('笔刷','data-le="radius"',ed.radius,1,100));
    if (hasWand() && ed.step<3 && (ed.tool==='wand' || ed.sel || ed.tool==='segment')) {
      const target = ed.step===1 ? partByIndex(node,ed.active) : partById(node,ed.fillPart);
      parts.push('<div class="ep-selbar"><small data-sel-info>' + (ed.sel ? '选区 ' + CanvasSelection.count(ed.sel).toLocaleString('zh-CN') + ' 像素' : '当前没有选区') + '</small>' +
        '<div class="seg" role="group" aria-label="选区操作">' + [['all','全选'],['none','取消选择'],['invert','反选'],['grow','扩大 1px'],['shrink','收缩 1px']].map(([key,label]) =>
          '<button type="button" data-action="le-sel" data-value="' + key + '">' + label + '</button>').join('') + '</div>' +
        '<button type="button" class="button generate-button" data-action="le-commit-sel"' + (ed.sel ? '' : ' disabled') + '>' + icon('check') + (ed.step===1 ? '归入「' + esc(target?.name || '部位') + '」' : '加入「' + esc(target?.name || '部位') + '」的填补区') + '</button></div>');
    }
    return '<section class="ep-sec"><h4>工具选项</h4>' + parts.join('') + '</section>';
  }

  function renderEditor() {
    const ed = layerEditor;
    const node = lookup(ed?.nodeId);
    if (!ed || !node) return;
    const parts = node.parts || [];
    const shown = displayedParts(node);
    const total = ed.w*ed.h;
    const counts = editorCounts(ed);
    let body;
    if (ed.step===1) {
      const legend = shown.map((part,index) => {
        const count = counts.get(part.index) || 0;
        const empty = count===0;
        return '<button type="button" class="le-part' + (empty ? ' is-empty' : '') + '" data-action="le-part" data-value="' + part.index + '" aria-current="' + (ed.active===part.index) + '">' +
          '<kbd>' + (index<9 ? index+1 : '') + '</kbd><i style="background:' + esc(part.color) + '"></i><span class="le-name" data-le-name="' + esc(part.id) + '">' + esc(part.name) + '</span><small>' + (empty ? '未识别' : (count/total*100).toFixed(1) + '%') + '</small></button>';
      }).join('') +
        '<div class="le-part static"><kbd></kbd><i class="none"></i><span class="le-name">未认领（归入「其他」）</span><small>' + ((counts.get(0) || 0)/total*100).toFixed(1) + '%</small></div>';
      const active = partByIndex(node,ed.active);
      const others = parts.filter((part) => part.index!==ed.active);
      const faceBtn = hasFn(R,'requestFacePartMap') ?
        '<button type="button" class="lc-btn" data-action="le-face"' + (ed.faceBusy ? ' disabled' : '') + '>' + icon('scan') + '<span>' + (ed.faceBusy ? '识别脸部中…' : '放大识别脸部') + '</span><small>1 次调用</small></button>' : '';
      const faceConfirm = ed.confirmFace && !ed.faceBusy ?
        '<div class="le-face-confirm" role="alertdialog" aria-label="确认放大识别脸部"><p>将裁出脸部放大并额外调用 <strong>1</strong> 次生图细化五官，可能消耗积分。</p>' +
        '<div class="inline-actions"><button type="button" class="button generate-button" data-action="le-face-confirm">' + icon('spark') + '确认调用</button>' +
        '<button type="button" class="button" data-action="le-face-cancel">取消</button></div></div>' : '';
      body = toolOptionsHtml(ed,node) +
        '<section class="ep-sec"><h4>部位</h4><div class="le-legend" aria-label="图例">' + legend + '</div>' +
        '<div class="inline-actions"><button type="button" class="button" data-action="le-add-part"' + (parts.length<12 ? '' : ' disabled') + '>' + icon('plus') + '新增</button>' +
        '<button type="button" class="button" data-action="le-del-part"' + (active && parts.length>2 ? '' : ' disabled') + '>' + icon('trash') + '删除</button>' +
        '<select class="form-input le-merge" data-le="merge" aria-label="合并到"' + (others.length ? '' : ' disabled') + '><option value="">合并到…</option>' +
        others.map((part) => '<option value="' + esc(part.id) + '">' + esc(part.name) + '</option>').join('') + '</select></div>' +
        faceBtn + faceConfirm +
        '<p class="item-note">选中部位后点分区或涂抹即可改归属；双击部位名改名；第 1 步之后不再有额外调用。</p></section>';
    } else if (ed.step===2) {
      const need = fillSummary(ed,node);
      const rows = shown.map((part,index) => {
        const empty = (counts.get(part.index) || 0)===0;
        return '<div class="le-part' + (empty ? ' is-empty' : '') + '" data-action="le-fill-part" data-value="' + esc(part.id) + '" role="button" tabindex="0" aria-current="' + (ed.fillPart===part.id) + '">' +
          '<kbd>' + (index<9 ? index+1 : '') + '</kbd><i style="background:' + esc(part.color) + '"></i><span class="le-name">' + esc(part.name) + '</span>' +
          (empty ? '<small>未识别</small>' : '') +
          '<label class="check le-nofill"><input type="checkbox" data-le-nofill="' + esc(part.id) + '"' + (ed.noFill.has(part.id) ? ' checked' : '') + '><span>此层不需要补画</span></label></div>';
      }).join('');
      body = toolOptionsHtml(ed,node) + '<section class="ep-sec"><h4>逐层补画区</h4><div class="le-legend" aria-label="图层">' + rows + '</div>' +
        '<p class="le-summary" aria-live="polite">需补画 <b>' + need.length + '</b> 层 · 预计调用 <b>' + need.length + '</b> 次（其余层直接用原图像素，0 次调用）</p>' +
        '<p class="item-note">红色斜线 = 建议填补区（被上层盖住、紧邻可见部分的一圈）。</p></section>';
    } else {
      const ids = affectedLayers(ed,node);
      const need = fillSummary(ed,node).filter((part) => ids.includes(part.id));
      body = '<section class="ep-sec"><h4>确认拆分</h4>' + (ids.length ?
        '<p class="le-summary" aria-live="polite">本次重跑 <b>' + ids.length + '</b> 层 · 需补画 <b>' + need.length + '</b> 层 · 预计调用 <b>' + need.length + '</b> 次</p>' +
        '<div class="le-legend">' + shown.filter((part) => ids.includes(part.id)).map((part) => '<div class="le-part static"><kbd></kbd><i style="background:' + esc(part.color) + '"></i><span class="le-name">' + esc(part.name) + '</span><small>' +
          (need.includes(part) ? '补画' : '用原图像素') + '</small></div>').join('') + '</div>' :
        '<p class="le-summary">蒙版和填补区没有改动，图层保持不变。</p>') +
        '<p class="item-note">开始后会回到图层视图查看进度；可随时取消，也可只重试某一层。</p></section>';
    }
    const ask = ed.exitAsk ? '<div class="le-exit-ask" role="alertdialog" aria-label="有未保存的改动"><p>有改动还没有确认拆分。保存后可随时回来继续。</p>' +
      '<div class="inline-actions"><button type="button" class="button generate-button" data-action="le-exit-save">保存并退出</button>' +
      '<button type="button" class="button" data-action="le-exit-discard">放弃改动</button>' +
      '<button type="button" class="button" data-action="le-exit-cancel">继续编辑</button></div></div>' : '';
    const foot = ed.step===1 ? '<button type="button" class="button generate-button" data-action="le-next">下一步：填补区</button>' :
      ed.step===2 ? '<button type="button" class="button" data-action="le-back">上一步</button><button type="button" class="button generate-button" data-action="le-next">下一步：确认</button>' :
      '<button type="button" class="button" data-action="le-back">上一步</button><button type="button" class="button generate-button" data-action="le-confirm">' + icon('spark') + '开始拆分</button>';
    setPanel('<div class="ep-title"><strong>图层拆分</strong><span class="ep-sub">' + esc(node.name) + '</span></div>' + stepsHtml(ed.step,'edit',node),ask + body,foot);
    renderStageToolbar();
    paintEditor();
  }

  function updateCalloutHighlight(ed) {
    if (!ed) return;
    const hover = ed.hoverPart;
    for (const btn of editorStage.querySelectorAll('.le-callout')) {
      const idx = Number(btn.dataset.index);
      btn.classList.toggle('is-hot',hover!==null && idx===hover);
      btn.classList.toggle('is-dim',hover!==null && idx!==hover);
    }
    for (const grp of editorStage.querySelectorAll('.le-leader')) {
      const idx = Number(grp.dataset.index);
      grp.classList.toggle('is-hot',hover!==null && idx===hover);
      grp.classList.toggle('is-dim',hover!==null && idx!==hover);
    }
  }

  function layoutCallouts(ed,node) {
    const leftRail = $('#le-rail-left');
    const rightRail = $('#le-rail-right');
    const svg = $('#le-leaders');
    if (!ed || !node || layerEditor!==ed) return;
    if (ed.step>2) {
      leftRail.innerHTML = '';
      rightRail.innerHTML = '';
      svg.innerHTML = '';
      return;
    }
    const parts = node.parts || [];
    const anchors = editorAnchors(ed,parts);
    const total = ed.w*ed.h;
    const leftItems = [], rightItems = [], centerItems = [];
    parts.forEach((part,idx) => {
      const anchor = anchors[idx];
      if (!anchor || !(anchor.area > 0)) return;
      const entry = {part,anchor,pct:(anchor.area/total*100).toFixed(1) + '%'};
      const ratioX = (anchor.x + 0.5)/ed.w;
      if (ratioX < 0.45) leftItems.push(entry);
      else if (ratioX > 0.55) rightItems.push(entry);
      else centerItems.push(entry);
    });
    const byY = (a,b) => a.anchor.y - b.anchor.y || a.anchor.x - b.anchor.x || a.part.index - b.part.index;
    centerItems.sort(byY);
    for (const entry of centerItems) {
      if (leftItems.length < rightItems.length) leftItems.push(entry);
      else if (rightItems.length < leftItems.length) rightItems.push(entry);
      else if (entry.anchor.x < ed.w / 2) leftItems.push(entry);
      else rightItems.push(entry);
    }
    leftItems.sort(byY);
    rightItems.sort(byY);

    const compact = window.innerWidth <= 760;
    const tagH = compact ? 21 : 24;
    const gap = compact ? 4 : 5;
    const renderBtn = (entry) => {
      const {part,pct} = entry;
      const current = ed.step===1 ? ed.active===part.index : ed.fillPart===part.id;
      const noFillCls = ed.step===2 && ed.noFill.has(part.id) ? ' is-nofill' : '';
      return '<button type="button" class="le-callout' + noFillCls + '" data-action="le-callout" data-index="' + part.index + '" data-part-id="' + esc(part.id) + '" aria-current="' + current + '" style="--c:' + esc(part.color) + '" title="' + esc(part.name + ' · ' + pct) + '">' +
        '<i style="background:' + esc(part.color) + '"></i><span class="le-cname">' + esc(part.name) + '</span><small>' + pct + '</small></button>';
    };
    leftRail.innerHTML = leftItems.map(renderBtn).join('');
    rightRail.innerHTML = rightItems.map(renderBtn).join('');

    const bRect = esBoard.getBoundingClientRect();
    const sRect = esFrame.getBoundingClientRect();
    if (bRect.width < 8 || bRect.height < 8) return;
    const toBoard = (entry) => {
      entry.ax = sRect.left - bRect.left + (entry.anchor.x + 0.5)/ed.w*sRect.width;
      entry.ay = sRect.top - bRect.top + (entry.anchor.y + 0.5)/ed.h*sRect.height;
    };
    leftItems.forEach(toBoard);
    rightItems.forEach(toBoard);
    const boardH = bRect.height;
    const placeColumn = (rail,items) => {
      // 锚点在视野外时先夹回舞台范围，避免标签堆到边缘外
      for (const entry of items) entry.ay = Math.max(tagH,Math.min(boardH-tagH,entry.ay));
      const ys = solveCalloutColumn(items,tagH,gap,boardH);
      const buttons = [...rail.querySelectorAll('.le-callout')];
      const railTop = rail.getBoundingClientRect().top - bRect.top;
      items.forEach((entry,i) => {
        entry.cy = ys[i];
        if (buttons[i]) buttons[i].style.top = (ys[i] - tagH/2 - railTop).toFixed(1) + 'px';
      });
    };
    placeColumn(leftRail,leftItems);
    placeColumn(rightRail,rightItems);

    const lines = [];
    const drawSide = (rail,items,side) => {
      const buttons = [...rail.querySelectorAll('.le-callout')];
      items.forEach((entry,i) => {
        const btn = buttons[i];
        if (!btn) return;
        const r = btn.getBoundingClientRect();
        const sx = side==='left' ? (r.right - bRect.left) : (r.left - bRect.left);
        const sy = r.top - bRect.top + r.height/2;
        const ax = sRect.left - bRect.left + (entry.anchor.x + 0.5)/ed.w*sRect.width;
        const ay = sRect.top - bRect.top + (entry.anchor.y + 0.5)/ed.h*sRect.height;
        const sLeft = sRect.left - bRect.left, sRight = sRect.right - bRect.left;
        const elbow = side==='left' ? Math.max(sx + 4,Math.min(sLeft - 5,ax)) : Math.min(sx - 4,Math.max(sRight + 5,ax));
        const pts = sx.toFixed(1) + ',' + sy.toFixed(1) + ' ' + elbow.toFixed(1) + ',' + sy.toFixed(1) + ' ' + ax.toFixed(1) + ',' + ay.toFixed(1);
        const color = esc(entry.part.color);
        lines.push('<g class="le-leader" data-index="' + entry.part.index + '">' +
          '<polyline points="' + pts + '" fill="none" stroke="rgba(10,10,14,0.92)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>' +
          '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
          '<circle cx="' + ax.toFixed(1) + '" cy="' + ay.toFixed(1) + '" r="4.8" fill="rgba(10,10,14,0.94)"/>' +
          '<circle cx="' + ax.toFixed(1) + '" cy="' + ay.toFixed(1) + '" r="3.2" fill="' + color + '"/></g>');
      });
    };
    drawSide(leftRail,leftItems,'left');
    drawSide(rightRail,rightItems,'right');
    svg.setAttribute('viewBox','0 0 ' + Math.round(bRect.width) + ' ' + Math.round(bRect.height));
    svg.innerHTML = lines.join('');
    updateCalloutHighlight(ed);
  }

  function paintEditorPixels() {
    const ed = layerEditor;
    const node = lookup(ed?.nodeId);
    if (!ed || !node) return;
    esOverlay.style.visibility = ed.maskVisible && !ed.peek ? '' : 'hidden';
    esOverlay.width = ed.w;
    esOverlay.height = ed.h;
    const context = esOverlay.getContext('2d');
    const image = context.createImageData(ed.w,ed.h);
    const colors = new Map((node.parts || []).map((part) => [part.index,hexRgb(part.color)]));
    const hover = ed.hoverPart;
    const put = (i,rgb,alpha) => { image.data[i*4] = rgb[0]; image.data[i*4+1] = rgb[1]; image.data[i*4+2] = rgb[2]; image.data[i*4+3] = alpha; };
    if (ed.step===1) {
      for (let i = 0; i<ed.map.length; i++) {
        const value = ed.map[i];
        const rgb = value && colors.get(value);
        if (!rgb) continue;
        const alpha = hover===null ? 118 : value===hover ? 185 : 28;
        put(i,rgb,alpha);
      }
    } else {
      const focused = hover!==null ? partByIndex(node,hover) : partById(node,ed.fillPart);
      const fill = (focused && ed.fill[focused.id]) || new Uint8Array(ed.map.length);
      for (let i = 0; i<ed.map.length; i++) {
        if (fill[i]) {
          const x = i % ed.w, y = Math.floor(i/ed.w);
          put(i,[240,60,70],((x+y)>>3 & 1) ? 205 : 75);
        } else {
          const value = ed.map[i];
          const rgb = value && colors.get(value);
          if (!rgb) continue;
          if (focused && value===focused.index) put(i,rgb,hover!==null ? 155 : 95);
          else put(i,rgb,hover!==null ? 20 : 32);
        }
      }
    }
    context.putImageData(image,0,0);
  }

  function paintEditor() {
    const ed = layerEditor;
    const node = lookup(ed?.nodeId);
    if (!ed || !node) return;
    paintEditorPixels();
    layoutCallouts(ed,node);
    paintAnts();
  }

  // 标签悬停：高亮对应部位并压暗其余部位
  editorStage.addEventListener('pointerover',(event) => {
    const ed = layerEditor;
    const btn = event.target.closest?.('.le-callout');
    if (ed && btn && ed.hoverPart!==Number(btn.dataset.index)) {
      ed.hoverPart = Number(btn.dataset.index);
      updateCalloutHighlight(ed);
      paintEditorPixels();
    }
  });
  editorStage.addEventListener('pointerout',(event) => {
    const ed = layerEditor;
    const btn = event.target.closest?.('.le-callout');
    if (!ed || !btn || event.relatedTarget?.closest?.('.le-callout')) return;
    ed.hoverPart = null;
    updateCalloutHighlight(ed);
    paintEditorPixels();
  });

  // 编辑器内撤销：像素数组是不可变的（paintLabel 返回新数组），图层组数据用整图快照恢复。
  const editorSnapshot = (ed) => ({map:ed.map,fill:{...ed.fill},noFill:new Set(ed.noFill),graph:G.snapshotGraph(state)});

  function restoreEditorSnapshot(ed,snapshot) {
    ed.map = snapshot.map;
    ed.fill = {...snapshot.fill};
    ed.noFill = new Set(snapshot.noFill);
    ed.anchorCache = null;
    G.restoreGraph(state,snapshot.graph);
  }

  function pushEditorUndo(ed) {
    ed.undo.push(editorSnapshot(ed));
    if (ed.undo.length>30) ed.undo.shift();
    ed.redo = [];
    ed.dirty = true;
  }

  function editorHistory(kind) {
    const ed = layerEditor;
    if (!ed) return;
    const from = kind==='undo' ? ed.undo : ed.redo;
    const to = kind==='undo' ? ed.redo : ed.undo;
    const snapshot = from.pop();
    if (!snapshot) return;
    to.push(editorSnapshot(ed));
    restoreEditorSnapshot(ed,snapshot);
    renderEditor();
  }

  const brushRadiusPx = (ed) => Math.max(1,Math.round(ed.radius/100*0.2*Math.max(ed.w,ed.h)));

  async function strokeApply(ed,point) {
    const node = lookup(ed.nodeId);
    if (!node) return;
    const radius = brushRadiusPx(ed);
    const points = ed.last ? [ed.last,point] : [point];
    const mode = ed.tool==='erase' ? 'erase' : 'brush';
    if (ed.step===1) {
      if (ed.tool==='segment') {
        if (!ed.segs) ed.segs = await R.superpixels(ed.picture);
        ed.map = R.paintLabel(ed.map,{mode:'segment',segmentId:ed.segs.segments[point.y*ed.w+point.x],index:ed.active,segments:ed.segs.segments});
      } else ed.map = R.paintLabel(ed.map,{mode,points,radius,index:ed.active});
      ed.anchorCache = null;
    } else if (ed.fillPart) {
      ed.fill[ed.fillPart] = R.paintLabel(ed.fill[ed.fillPart] || new Uint8Array(ed.w*ed.h),{mode,points,radius,index:255,width:ed.w,height:ed.h});
      ed.noFill.delete(ed.fillPart);
    }
    ed.last = point;
    if (!ed.paintFrame) ed.paintFrame = requestAnimationFrame(() => { ed.paintFrame = 0; if (layerEditor===ed) paintEditorPixels(); });
  }

  async function editorPixels(ed) {
    if (ed.pixels) return ed.pixels;
    const picture = await loadPicture(ed.picture.dataUrl);
    const surface = document.createElement('canvas');
    surface.width = ed.w;
    surface.height = ed.h;
    const context = surface.getContext('2d',{willReadFrequently:true});
    context.drawImage(picture,0,0,ed.w,ed.h);
    ed.pixels = {data:context.getImageData(0,0,ed.w,ed.h).data,width:ed.w,height:ed.h};
    return ed.pixels;
  }

  function applySelection(ed,add,event) {
    const mode = event.shiftKey && event.altKey ? 'intersect' : event.shiftKey ? 'add' : event.altKey ? 'subtract' : 'replace';
    setEditSel(ed,CanvasSelection.combine(ed.sel,add,mode));
    if (ed.wand.instant && ed.tool==='wand' && ed.sel) commitSelection(ed);
  }

  async function wandClick(ed,point,event) {
    const pixels = await editorPixels(ed);
    if (layerEditor!==ed) return;
    applySelection(ed,CanvasSelection.wandSelect(pixels,point.x,point.y,{tolerance:ed.wand.tol,contiguous:ed.wand.contiguous}),event);
  }

  async function segmentSelect(ed,point,event) {
    if (!ed.segs) ed.segs = await R.superpixels(ed.picture);
    if (layerEditor!==ed) return;
    const segments = ed.segs.segments;
    const id = segments[point.y*ed.w+point.x];
    const add = new Uint8Array(ed.w*ed.h);
    for (let i = 0; i<add.length; i++) if (segments[i]===id) add[i] = 255;
    applySelection(ed,add,event);
  }

  // Enter / 归入按钮：把当前选区写入当前部位（第 1 步）或当前层的填补区（第 2 步），算一个编辑器撤销步骤
  function commitSelection(ed) {
    const node = lookup(ed.nodeId);
    if (!node || !ed.sel) return;
    if (ed.step===1) {
      if (!partByIndex(node,ed.active)) return toast('请先选中一个部位');
      pushEditorUndo(ed);
      const next = labelCopy(ed,ed.map);
      for (let i = 0; i<next.length; i++) if (ed.sel[i]) next[i] = ed.active;
      ed.map = next;
      ed.anchorCache = null;
    } else if (ed.step===2 && ed.fillPart) {
      pushEditorUndo(ed);
      const next = labelCopy(ed,ed.fill[ed.fillPart]);
      for (let i = 0; i<next.length; i++) if (ed.sel[i]) next[i] = 255;
      ed.fill[ed.fillPart] = next;
      ed.noFill.delete(ed.fillPart);
    } else return;
    setEditSel(ed,null);
    renderEditor();
  }

  function selectionOp(ed,kind) {
    if (!hasWand()) return;
    const n = ed.w*ed.h;
    if (kind==='all') setEditSel(ed,new Uint8Array(n).fill(255));
    else if (kind==='none') setEditSel(ed,null);
    else if (kind==='invert') setEditSel(ed,CanvasSelection.invert(ed.sel || new Uint8Array(n)));
    else if (ed.sel && kind==='grow') setEditSel(ed,CanvasSelection.grow(ed.sel,ed.w,ed.h,1));
    else if (ed.sel && kind==='shrink') setEditSel(ed,CanvasSelection.shrink(ed.sel,ed.w,ed.h,1));
  }

  function editorPointerDown(event) {
    const ed = layerEditor;
    if (!ed || ed.step>2 || ed.painting!==null) return;
    const point = stagePixel(event);
    if (!point) return;
    if (ed.tool==='wand') {
      if (!hasWand()) return;
      event.preventDefault();
      wandClick(ed,point,event).catch(report);
      return;
    }
    if (ed.tool==='segment' && (event.shiftKey || event.altKey) && hasWand()) {
      event.preventDefault();
      segmentSelect(ed,point,event).catch(report);
      return;
    }
    if (ed.tool==='segment' && ed.step!==1) return;
    event.preventDefault();
    esBoard.setPointerCapture(event.pointerId);
    pushEditorUndo(ed);
    ed.last = null;
    ed.painting = event.pointerId;
    strokeApply(ed,point).catch(report);
  }

  function editorPointerMove(event) {
    const ed = layerEditor;
    if (!ed) return;
    if (ed.painting===event.pointerId) {
      const point = stagePixel(event,true);
      if (point) strokeApply(ed,point).catch(report);
    }
    const brushy = ['brush','erase'].includes(ed.tool) && ed.step<3 && !es.space && !es.pan && event.pointerType!=='touch' && !event.target.closest?.('.le-callout');
    if (brushy) {
      const box = esBoard.getBoundingClientRect();
      const diameter = Math.max(4,brushRadiusPx(ed)*2*es.s);
      esBrush.hidden = false;
      esBrush.style.width = esBrush.style.height = diameter + 'px';
      esBrush.style.left = event.clientX-box.left + 'px';
      esBrush.style.top = event.clientY-box.top + 'px';
    } else esBrush.hidden = true;
  }

  function editorPointerUp(event,cancelled) {
    const ed = layerEditor;
    if (!ed || ed.painting!==event.pointerId) return;
    ed.painting = null;
    ed.last = null;
    if (esBoard.hasPointerCapture?.(event.pointerId)) esBoard.releasePointerCapture(event.pointerId);
    renderEditor();
  }

  function cancelStroke() {
    const ed = layerEditor;
    if (!ed || ed.painting===null) return;
    ed.painting = null;
    ed.last = null;
    const snapshot = ed.undo.pop();
    if (snapshot) { restoreEditorSnapshot(ed,snapshot); renderEditor(); }
  }

  // 部位增删改合并：G.addPart / renamePart / mergeParts / removePart；合并、删除前先用 R.remapLabels 重新分配像素
  function addPart(node) {
    const ed = layerEditor;
    pushEditorUndo(ed);
    try {
      const part = G.addPart(state,node.id,{name:'新部位 ' + ((node.parts || []).length+1)});
      ed.active = part.index;
    } catch (error) { ed.undo.pop(); report(error); }
    renderEditor();
  }

  async function removePart(node,partId,mergeIntoId=null) {
    const ed = layerEditor;
    const part = partById(node,partId);
    const target = mergeIntoId ? partById(node,mergeIntoId) : null;
    if (!part) return;
    pushEditorUndo(ed);
    try {
      const map = R.remapLabels(ed.map,{[part.index]:target ? target.index : 0});
      const png = await R.encodeLabelMap(map);
      if (target) G.mergeParts(state,node.id,[partId],target.id,png); else G.removePart(state,node.id,partId,png);
      ed.map = map;
      ed.anchorCache = null;
      delete ed.fill[partId];
      ed.noFill.delete(partId);
      ed.active = target ? target.index : (node.parts || [])[0]?.index ?? 0;
    } catch (error) { ed.undo.pop(); report(error); }
    renderEditor();
  }

  function renamePart(node,partId,name) {
    pushEditorUndo(layerEditor);
    try { G.renamePart(state,node.id,partId,name); } catch (error) { layerEditor.undo.pop(); report(error); }
    renderEditor();
  }

  // 编辑器提交：蒙版 PNG、填补区 PNG、不补画清单与阶段都经 G.setPartLabel 写回
  async function commitEditor(ed,node,extra = {}) {
    const fillMasks = {};
    for (const part of node.parts || []) {
      const array = ed.fill[part.id];
      if (array && fillCount(array)) fillMasks[part.id] = await R.encodeFillMask(array);
    }
    G.setPartLabel(state,node.id,{labelMap:await R.encodeLabelMap(ed.map),fillMasks,noFill:[...ed.noFill].filter((id) => partById(node,id)),...extra});
  }

  // 返回修改后，只重跑受影响的层：像素变化的部位、填补区或“不补画”改变的层，以及还没出图的层（「其他」层由内核总是重算）
  function affectedLayers(ed,node) {
    const changed = new Set();
    for (let i = 0; i<ed.map.length; i++) {
      const before = ed.initial.map[i], after = ed.map[i];
      if (before!==after) { changed.add(before); changed.add(after); }
    }
    const ids = [];
    for (const part of node.parts || []) {
      const layer = layerList(node).find((item) => item.id===part.id);
      const was = ed.initial.fill[part.id], now = ed.fill[part.id];
      const fillChanged = (was ? fillCount(was) : 0)!==(now ? fillCount(now) : 0) || (was && now && was.some((value,i) => Boolean(value)!==Boolean(now[i])));
      if (changed.has(part.index) || fillChanged || ed.initial.noFill.has(part.id)!==ed.noFill.has(part.id) || !ed.initial.partIds.includes(part.id) || layer?.status!=='ready') ids.push(part.id);
    }
    return ids;
  }

  function requestExitEditor() {
    const ed = layerEditor;
    if (!ed) return;
    if (ed.dirty && !ed.exitAsk) { ed.exitAsk = true; renderEditor(); return; }
    return leaveEditor('save');
  }

  // 退出编辑：保存 = 写回蒙版 / 填补区 / 不补画清单；放弃 = 恢复到进入时的图层组快照
  async function leaveEditor(mode = 'save') {
    const ed = layerEditor;
    if (!ed) return;
    ed.faceController?.abort();
    layerEditor = null;
    stopAnts();
    let node = lookup(ed.nodeId);
    try {
      if (node && mode==='discard') { G.restoreGraph(state,ed.initialGraph); node = lookup(ed.nodeId); }
      else if (node) {
        await commitEditor(ed,node);
        if (!ed.dirty && ed.prevStage==='done') G.setPartLabel(state,node.id,{stage:'done'});
      }
    } catch (error) { report(error); }
    hideEditorStage();
    renderGraph();
    renderBar();
    persist();
    if (ed.returnTo==='layers' && node && lookup(node.id)) openLayerView(lookup(node.id));
  }

  async function confirmEditor() {
    const ed = layerEditor;
    const node = lookup(ed?.nodeId);
    if (!node) return;
    const ids = affectedLayers(ed,node);
    const calls = fillSummary(ed,node).filter((part) => ids.includes(part.id)).length;
    ed.faceController?.abort();
    layerEditor = null;
    stopAnts();
    try { await commitEditor(ed,node,{stage:ids.length ? 'split' : 'done',affectedIds:ids}); }
    catch (error) { report(error); }
    hideEditorStage();
    persist();
    openLayerView(lookup(node.id));
    if (!ids.length) { renderGraph(); renderBar(); persistNow(); return toast('蒙版和填补区没有改动，图层保持不变'); }
    if (calls>0 && (calls>4 || needsGenerationConfirm())) {
      const accepted = await confirmGeneration(calls,'layer');
      if (!accepted || lookup(node.id)!==node) { G.setPartLabel(state,node.id,{stage:'fill'}); renderGraph(); renderBar(); return; }
    }
    return runLayerJob(lookup(node.id),ids);
  }

  // ---- 键盘：只在编辑舞台打开、焦点不在输入框时生效 ----
  function setEditorTool(ed,tool) {
    if (tool==='wand' && !hasWand()) return;
    if (tool==='segment' && ed.step!==1) return;
    if (ed.step>2) return;
    ed.tool = tool;
    ed.touched = true;
    renderEditor();
  }

  function editorKeydown(event) {
    if (dialog.open) return;
    const ed = layerEditor;
    const key = event.key;
    const lower = key.length===1 ? key.toLowerCase() : key;
    const mod = event.metaKey || event.ctrlKey;
    if (key==='Escape') {
      if (typing(event.target) && event.target.closest('#editor-panel')) return;
      event.preventDefault();
      if (!esHelp.hidden) return toggleHelp(false);
      if (ed) {
        if (ed.exitAsk) { ed.exitAsk = false; return renderEditor(); }
        if (ed.sel) return setEditSel(ed,null);
        return requestExitEditor();
      }
      if (layerView?.repaint) return cancelLayerRepaint();
      return closeLayerView();
    }
    if (typing(event.target)) return;
    if (mod && !event.altKey && (lower==='z' || (event.ctrlKey && !event.metaKey && lower==='y'))) {
      event.preventDefault();
      const redo = lower==='y' || event.shiftKey;
      if (ed) return editorHistory(redo ? 'redo' : 'undo');
      applyHistory(redo ? 1 : -1);
      return;
    }
    if (event.code==='Space') {
      if (event.target instanceof Element && event.target.closest('button,[role="button"]')) return;
      event.preventDefault();
      es.space = true;
      document.body.classList.add('es-pan-ready');
      return;
    }
    if (key==='?') { event.preventDefault(); return toggleHelp(); }
    if (mod) {
      if (ed && ed.step<3 && lower==='d') { event.preventDefault(); setEditSel(ed,null); }
      else if (ed && ed.step<3 && lower==='i' && event.shiftKey) { event.preventDefault(); selectionOp(ed,'invert'); }
      return;
    }
    if (event.altKey) return;
    if (key==='0' || lower==='f') { event.preventDefault(); return fitStage(); }
    if (key==='+' || key==='=') { event.preventDefault(); return zoomStage(es.s*1.25); }
    if (key==='-' || key==='_') { event.preventDefault(); return zoomStage(es.s/1.25); }
    if (!ed) return;
    if (key==='\\') {
      if (!ed.peek) { ed.peek = true; paintEditorPixels(); paintAnts(); }
      event.preventDefault();
      return;
    }
    if (key==='Tab') {
      event.preventDefault();
      if (event.shiftKey) { if (ed.step>1) setEditorStep(ed.step-1).catch(report); }
      else if (ed.step<3) setEditorStep(ed.step+1).catch(report);
      return;
    }
    if (key==='Enter') {
      if (event.target instanceof Element && event.target.closest('button,[role="button"],a')) return;
      event.preventDefault();
      if (ed.sel) commitSelection(ed);
      else if (ed.step<3) setEditorStep(ed.step+1).catch(report);
      return;
    }
    if (ed.step>2) return;
    if (lower==='v') return setEditorTool(ed,'segment');
    if (lower==='w') return setEditorTool(ed,'wand');
    if (lower==='b') return setEditorTool(ed,'brush');
    if (lower==='e') return setEditorTool(ed,'erase');
    if (lower==='x') return setEditorTool(ed,ed.tool==='brush' ? 'erase' : 'brush');
    if (key==='[' || key==='{' || key===']' || key==='}') {
      const sign = key==='[' || key==='{' ? -1 : 1;
      if (ed.tool==='wand') ed.wand.tol = Math.max(0,Math.min(100,ed.wand.tol + sign*(event.shiftKey ? 10 : 2)));
      else ed.radius = Math.max(1,Math.min(100,ed.radius + sign*(event.shiftKey ? 10 : 3)));
      event.preventDefault();
      return renderEditor();
    }
    if (/^[1-9]$/.test(key)) {
      const node = lookup(ed.nodeId);
      const part = node && displayedParts(node)[Number(key)-1];
      if (!part) return;
      if (ed.step===1) ed.active = part.index; else ed.fillPart = part.id;
      renderEditor();
    }
  }

  window.addEventListener('keyup',(event) => {
    if (!editorOpen()) return;
    if (event.code==='Space') { es.space = false; document.body.classList.remove('es-pan-ready'); }
    if (event.key==='\\' && layerEditor?.peek) { layerEditor.peek = false; paintEditorPixels(); paintAnts(); }
  });
  window.addEventListener('blur',() => {
    es.space = false;
    document.body.classList.remove('es-pan-ready');
    if (layerEditor?.peek) { layerEditor.peek = false; paintEditorPixels(); paintAnts(); }
  });

  const nodeActions = new Set(['node-card','new-vision-from','fill','set-color','color-menu','set-output-format','set-ratio','set-resolution','set-variants','count-menu',
    'style-menu','style-canvas','style-library','style-upload','camera-menu','camera-clear','delete','rename','duplicate','derive','preview','repaint-open','image-edit','image-tool','layer-flip','layer-shift','layer-merge','layer-flatten','layer-extract-all',
    'download-result','edit-note','edit-note-full','ocr','ocr-image','describe-image','vision-output','vision-copy','run-agent','edit-agent','agent-model-menu','agent-effort-menu','agent-flag','cancel-agent','anchor-document','download-document','detach-document',
    'insert-document','capture-video','optimize-prompt','handoff','generate','cancel-gen','retry','cancel-run','artcoach-open','artcoach-tab','artcoach-run','artcoach-lock-draw','artcoach-lock-upload','artcoach-lock-clear','artcoach-lock-apply',
    'spill-mask-toggle','spill-mask-node','updream-refresh','updream-link','updream-play','updream-text','updream-save','upscale-open','upscale-run','focus-ref','mention','edit-prompt','upload-node',
    'node-copy','node-mark','save-lib-cat','copy-image','voice','pick-refs','focus-edit',
    'layer-split','split-submit','layer-select','layer-eye','layer-retry','layer-retry-failed','layer-extract','layer-rename','layer-compare','layer-adjust-reset',
    'layer-mask-ai','layer-mask-manual','layer-edit-mask','layer-edit-fill','layer-view','layer-solo','layer-realign','layer-delete','layer-repaint','layer-repaint-submit',
    'layer-edit-mask-one','layer-edit-fill-one','camera-clear-all']);
  // Openers toggle themselves and in-place updaters keep their popover on screen, so these do not close it first.
  const keepMenuOpen = new Set(['image-edit','menu-close','choose-chat-mention','agent-model-menu','agent-effort-menu','chat-model-menu','chat-effort-menu','artcoach-run','artcoach-tab','artcoach-lock-upload','artcoach-lock-clear','edge','choose-mention','new-menu','style-menu','count-menu','camera-menu','color-menu','canvas-menu','more-menu',
    'share-menu','search-open','ref-role','set-ratio','set-resolution','set-output-format','camera-clear-all']);

  function focusPrompt() {
    const field = $('textarea[data-field="subject"]',details);
    field?.focus({preventScroll:true});
    return field;
  }

  function refreshParams(node) {
    if (currentMenu?.kind==='provider' && currentMenu.id===node.id) renderUpdream();
  }

  async function action(event,control) {
    const {action:command,id,value,key,gen} = control.dataset;
    if (!state) return;
    const node = lookup(id);
    const menu = currentMenu;
    const wireMenu = command.startsWith('wire-') && ['wire-new','port-menu'].includes(menu?.kind) ? menu : null;
    const at = menu?.kind==='canvas-menu' ? menu.world : null;
    const insideProvider = menu?.kind==='provider' && popover.contains(control) &&
      (command.startsWith('ud-') || command.startsWith('provider-'));
    if (!keepMenuOpen.has(command) && command!=='provider-menu' && !insideProvider) closePopover();
    // K4: a menu can outlive its node (deleted, undone); node actions then do nothing.
    if (nodeActions.has(command) && !node) { closePopover(); return; }
    if (command.startsWith('ud-') && udCoreAction(command,control)) return;
    if (command.startsWith('it-')) return imageToolAction(command,control);
    if (command.startsWith('flow-')) return flowAction(command,node,value,control);
    switch (command) {
      case 'new-menu': return openNewMenu(control);
      case 'new':
      case 'new-text':
      case 'new-vision':
      case 'new-agent': {
        const type = command==='new' ? 'generate' : command.slice(4);
        const spot = at ? {x:at.x-cardSize/2,y:at.y-cardSize/2} : freeSpot();
        const created = step(() => G.addNode(state,type,spot));
        setSelection('node',created.id);
        if (type==='text') startNoteEdit(created);
        else if (type==='generate') focusPrompt();
        else if (type==='agent') openAgentDialog(created);
        return reveal(created);
      }
      case 'wire-create': {
        if (!wireMenu) return;
        const {wire,point} = wireMenu;
        const {node:created} = step(() => G.createAtWireEnd(state,wire.id,wire.direction,point,value));
        // Cards are 248 square: line the new card up with the one it was created from.
        created.x = wire.direction==='out' ? point.x : point.x - cardSize;
        created.y = wireMenu.kind==='port-menu' ? lookup(wire.id).y : point.y - cardSize/2;
        setSelection('node',created.id);
        if (created.type==='text') startNoteEdit(created);
        else if (created.type==='generate') focusPrompt();
        persist();
        toast('已新建并连接' + typeInfo[created.type][0] + '节点');
        return reveal(created);
      }
      case 'wire-upload': {
        if (!wireMenu) return;
        return chooseImage(center(),{id:wireMenu.wire.id});
      }
      case 'new-vision-from': {
        const point = {x:node.x+dimensionsOf(node).w+110,y:node.y+cardSize/2};
        const {node:vision} = step(() => G.createAtWireEnd(state,node.id,'out',point,'vision'));
        vision.y = node.y;
        setSelection('node',vision.id);
        return reveal(vision);
      }
      case 'upload': return chooseImage(at || center());
      case 'upload-node': return chooseImage(center(),{id:node.id});
      case 'fill': return fileForNode(node);
      case 'layer-split': return enterSplit(node);
      case 'split-exit': return exitSplit();
      case 'split-preset': {
        const split = layerSplit;
        if (!split) return;
        split.preset = value;
        split.edited = false;
        split.count = layerPresetCount[value] ?? split.count;
        refillSplit(split);
        return renderBar();
      }
      case 'split-submit': return submitSplit(node);
      case 'layer-select': {
        const lid = control.dataset.layer;
        if (layerSel?.id===node.id && layerSel.layer===lid) return;
        layerSel = {id:node.id,layer:lid};
        return renderLayerView(true);
      }
      case 'layer-eye': {
        const layer = layerList(node).find((item) => item.id===control.dataset.layer);
        return layer && setLayerField(node,layer.id,{visible:!layerVisible(layer)});
      }
      case 'layer-retry': return retryLayers(node,[control.dataset.layer || value]);
      case 'layer-retry-failed': return retryLayers(node,layerList(node).filter((layer) => layer.status==='error').map((layer) => layer.id));
      case 'layer-extract': return extractLayer(node,control.dataset.layer || value,spotRightOf(node));
      case 'layer-rename': return startLayerRename(node,control.dataset.layer || value);
      case 'layer-compare':
        layerCompare = {id:node.id,before:value==='before'};
        renderGraph();
        renderBar();
        return renderLayerView(true);
      case 'layer-solo':
        if (layerView) { layerView.solo = value==='solo'; layerView.paintKey = ''; renderLayerView(true); }
        return;
      case 'layer-adjust-reset': return resetAdjust(node);
      case 'layer-realign': return realignOne(node,control.dataset.layer);
      case 'layer-flip': {
        const layer = layerList(node).find((item) => item.id===control.dataset.layer);
        return layer && flipLayer(node,layer,value);
      }
      case 'layer-shift': return shiftLayer(node,control.dataset.layer,Number(value));
      case 'layer-merge': return mergeLayerDown(node,control.dataset.layer);
      case 'layer-flatten': return flattenLayers(node);
      case 'layer-extract-all': return extractAllLayers(node);
      case 'layer-delete': {
        const lid = control.dataset.layer;
        if (!layerView) return;
        if (layerView.confirmDelete!==lid) { layerView.confirmDelete = lid; return renderLayerView(true); }
        return deleteLayerPart(node,lid);
      }
      case 'layer-repaint': {
        const layer = layerList(node).find((item) => item.id===control.dataset.layer);
        return layer && startLayerRepaint(node,layer);
      }
      case 'layer-repaint-mode': {
        const rp = layerView?.repaint;
        if (!rp) return;
        rp.mode = value==='rectangle' ? 'rectangle' : 'brush';
        rp.editor.setMode(rp.mode);
        return renderLayerView(true);
      }
      case 'layer-repaint-clear': return layerView?.repaint?.editor.clear();
      case 'layer-repaint-cancel': return cancelLayerRepaint();
      case 'layer-repaint-submit': return submitLayerRepaint(node,control.dataset.layer);
      case 'layer-view': return openLayerView(node);
      case 'layer-mask-ai': return runMask(node);
      case 'layer-mask-manual': return runMask(node,true);
      case 'layer-edit-mask': return openLayerEditor(node,1);
      case 'layer-edit-fill': return openLayerEditor(node,2);
      case 'layer-edit-mask-one': return openLayerEditor(node,1,{partId:control.dataset.layer});
      case 'layer-edit-fill-one': return openLayerEditor(node,2,{partId:control.dataset.layer});
      case 'es-exit': return layerEditor ? requestExitEditor() : closeLayerView();
      case 'es-zoom-in': return zoomStage(es.s*1.25);
      case 'es-zoom-out': return zoomStage(es.s/1.25);
      case 'es-fit': return fitStage();
      case 'es-help-toggle': return toggleHelp();
      case 'le-tool': return layerEditor && setEditorTool(layerEditor,value);
      case 'le-part': if (layerEditor) { layerEditor.active = Number(value); renderEditor(); } return;
      case 'le-callout':
        if (layerEditor) {
          if (layerEditor.step===1) layerEditor.active = Number(control.dataset.index);
          else layerEditor.fillPart = control.dataset.partId;
          renderEditor();
        }
        return;
      case 'le-fill-part':
        if (layerEditor && !event.target.closest('label')) { layerEditor.fillPart = value; renderEditor(); }
        return;
      case 'le-face': if (layerEditor && !layerEditor.faceBusy) { layerEditor.confirmFace = !layerEditor.confirmFace; renderEditor(); } return;
      case 'le-face-cancel': if (layerEditor) { layerEditor.confirmFace = false; renderEditor(); } return;
      case 'le-face-confirm': return layerEditor && runFaceRefine(lookup(layerEditor.nodeId));
      case 'le-add-part': return layerEditor && addPart(lookup(layerEditor.nodeId));
      case 'le-del-part': { const ed = layerEditor; const node = lookup(ed?.nodeId); const part = node && partByIndex(node,ed.active); return part && removePart(node,part.id); }
      case 'le-undo': return editorHistory('undo');
      case 'le-redo': return editorHistory('redo');
      case 'le-mask-toggle': if (layerEditor) { layerEditor.maskVisible = !layerEditor.maskVisible; renderEditor(); } return;
      case 'le-sel': return layerEditor && selectionOp(layerEditor,value);
      case 'le-commit-sel': return layerEditor && commitSelection(layerEditor);
      case 'le-goto': return layerEditor && Number(value)<layerEditor.step && setEditorStep(Number(value));
      case 'le-exit-save': return leaveEditor('save');
      case 'le-exit-discard': return leaveEditor('discard');
      case 'le-exit-cancel': if (layerEditor) { layerEditor.exitAsk = false; renderEditor(); } return;
      case 'le-next': return layerEditor && layerEditor.step<3 && setEditorStep(layerEditor.step+1);
      case 'le-back': return layerEditor && layerEditor.step>1 && setEditorStep(layerEditor.step-1);
      case 'le-confirm': return confirmEditor();
      // ---- 画风迁移 ----
      case 'restyle-new': return newRestyle(node || lookup(selected?.id));
      case 'restyle-open': return openRestyle(node);
      // ---- 重新打光 ----
      case 'relight-open': return openRelight(node || lookup(selected?.id),event.altKey);
      case 'relight-generate': return relightGenerate(node?.type==='relight' ? node : relightCard());
      case 'relight-cancel': {
        const card = node?.type==='relight' ? node : relightCard();
        const run = card && relightRuns.get(card.id);
        if (run) { run.controller.abort(userCancel); toast('已取消重新打光'); }
        return;
      }
      case 'relight-compose': return recomposeResult(node);
      case 'relight-close': return closeRelightPanel(true);
      case 'relight-set': return relightSet(control);
      case 'relight-preset': return relightPreset(value);
      case 'relight-flip': {
        const card = relightCard();
        return card && relightStep(card,{light:{azimuth:CanvasRelightMath.wrap(180-rlParams(card).light.azimuth)}});
      }
      case 'relight-reset': return relightReset();
      case 'relight-view-reset': return rlView?.ctl.resetView();
      case 'relight-guides':
        rlGuides = !rlGuides;
        rlView?.ctl.setGuides(rlGuides);
        return renderRelightStageTools();
      case 'settings': return openSettings();
      case 'help': return openHelp();
      case 'retry-save':
        if (saveButton.dataset.state==='failed') saveDraft();
        return;
      case 'confirm-generate': return answerGeneration(true);
      case 'confirm-ok': return answerConfirm(true);
      case 'toggle-fields':
        fieldsOpen = !fieldsOpen;
        renderBar();
        return;
      case 'focus-edit':
        if (focusEdit) return exitMode();
        return enterMode('focus',id);
      case 'focus-edit-any': {
        const target = lookup(selected?.id);
        if (canRepaint(target)) return openRepaint(target);
        toast('点选一张已生成的图片，进入局部重绘');
        return enterMode('focus',null);
      }
      case 'pick-refs':
        if (refPick && !refPick.role) return exitMode();
        return enterMode('refs',id);
      case 'exit-mode': return exitMode();
      case 'unref':
        if (!state.edges.some((edge) => edge.id===id)) return;
        step(() => G.removeEdge(state,id));
        renderGraph();
        renderBar();
        updateBanner();
        return;
      case 'ref-role': return openRoleMenu(control,id);
      case 'minimap':
        $('#mini').hidden = !$('#mini').hidden;
        control.setAttribute('aria-pressed',String(!$('#mini').hidden));
        positionBar();
        return drawMini();
      case 'hide-edges':
        hideEdges = !hideEdges;
        document.body.classList.toggle('edges-hidden',hideEdges);
        control.setAttribute('aria-pressed',String(hideEdges));
        return;
      case 'snap-grid':
        snapGrid = !snapGrid;
        control.setAttribute('aria-pressed',String(snapGrid));
        return toast(snapGrid ? '已开启网格吸附（24px）' : '已关闭网格吸附');
      case 'fit': return fit();
      case 'edge':
        return openEdgeMenu(id, control instanceof SVGElement ? {left:event.clientX,top:event.clientY,bottom:event.clientY} : control);
      case 'set-role':
        if (!state.edges.some((edge) => edge.id===id)) return;
        step(() => { if (hasFn(G,'setReferenceRole')) G.setReferenceRole(state,id,value); else G.setRole(state,id,value); });
        renderGraph();
        renderBar();
        return;
      case 'disconnect':
        if (!state.edges.some((edge) => edge.id===id)) return;
        step(() => G.removeEdge(state,id));
        setSelection(null,null);
        return;
      case 'set-output-format':
        if (value && !G.outputFormats.includes(value)) return;
        if ((node.outputFormat || '')===value) return;
        checkpoint();
        node.outputFormat = value;
        renderGraph();
        renderBar();
        refreshParams(node);
        return persist();
      case 'set-ratio':
      case 'set-resolution':
        if (node[command.slice(4)]===value) return;
        checkpoint();
        node[command.slice(4)] = value;
        renderGraph();
        renderBar();
        refreshParams(node);
        return persist();
      case 'count-menu': return openCountMenu(control,node);
      case 'set-variants':
        checkpoint();
        node.variants = Math.max(1,Math.min(4,Number(value) || 1));
        renderGraph();
        renderBar();
        return persist();
      case 'style-menu': return openStyleMenu(control,node);
      case 'style-canvas': return enterMode('refs',id,'画风参考');
      case 'style-library':
        libraryPickFor = id;
        panelKind = 'library';
        renderPanel();
        loadPanelData();
        return toast('在素材库点选一张图作为风格参考');
      case 'style-upload': return chooseImage(center(),{id,role:'画风参考'});
      case 'camera-menu': return openCameraMenu(control,node);
      case 'camera-clear':
        setCamera(node,null);
        renderBar();
        return;
      case 'camera-clear-all':
        setCamera(node,null);
        for (const wheel of cameraWheels.values()) wheel.set('');
        renderBar();
        updateCameraPreview(null);
        return;
      case 'voice': return toggleVoice(node);
      case 'color-menu': return openColorMenu(control,node);
      case 'menu-close': return dismissMenu();
      case 'node-card': {
        const box = document.querySelector('article[data-node="' + CSS.escape(node.id) + '"]')?.getBoundingClientRect();
        return openNodeMenu(node,box ? {x:box.left+box.width/2,y:box.top+box.height/2} : {x:innerWidth/2,y:innerHeight/2});
      }
      case 'set-color':
        if ((node.color || '')===value) return;
        checkpoint();
        node.color = value || null;
        renderGraph();
        return persist();
      case 'node-mark':
        checkpoint();
        node.mark = value || null;
        renderGraph();
        return persist();
      case 'node-copy': return copyNode(node);
      case 'node-paste': return pasteClip(menu?.kind==='canvas-menu' ? menu.world : menu?.kind==='node-menu' ? null : null);
      case 'copy-image': return copyImageToClipboard(node);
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
      case 'image-edit': return openEditMenu(node);
      case 'image-tool': return openImageTool(node,value);
      case 'repaint-mode': return setRepaintMode(value);
      case 'repaint-clear': return repaintEditor?.editor.clear();
      case 'repaint-submit': return submitRepaint();
      case 'download-result': return downloadResult(node);
      case 'edit-note': return startNoteEdit(node);
      case 'edit-note-full': return openNoteDialog(node);
      case 'ocr': return recognizeNote(node);
      case 'ocr-image': return recognizeImageNode(node);
      case 'describe-image': return describeNode(node);
      case 'vision-output': return outputVisionText(node);
      case 'vision-copy':
        await R.copyText(node.text);
        return toast('识别文本已复制');
      case 'run-agent':
        if (dialog.open) dialog.close();
        return runCanvasAgent(node);
      case 'reload-agent-models': return loadAgentCatalog(true);
      case 'edit-agent': return focusAgentBar(node);
      case 'agent-model-menu': return openAgentMenu(control,node.id,'model');
      case 'agent-effort-menu': return openAgentMenu(control,node.id,'effort');
      case 'agent-flag': {
        if (!['agentCanvas','agentOutput'].includes(value)) return;
        checkpoint();
        node[value] = node[value]===false;
        renderBar();
        return persist();
      }
      case 'cancel-agent': {
        agentRuns.get(node.id)?.abort();
        agentRuns.delete(node.id);
        node.status = node.text ? 'ready' : 'waiting';
        refreshNote(node);
        renderBar();
        return toast('已取消 Agent');
      }
      case 'anchor-document': return chooseDocument(node);
      case 'download-document': return downloadDocument(node);
      case 'detach-document':
        checkpoint();
        node.document = null;
        refreshNote(node);
        if (dialog.open) dialog.close();
        return persist();
      case 'insert-document':
        if (!node.document) return;
        checkpoint();
        appendNoteText(node,node.document.text);
        refreshNote(node);
        if (dialog.open) dialog.close();
        return persist();
      case 'capture-video': return applyVideoFrame(node);
      case 'optimize-prompt': return optimizeNodePrompt(node);
      case 'handoff': return node.job ? showJob(node.job,node) : undefined;
      case 'generate': return generate(node);
      case 'provider-menu': return node?.type==='generate' && openUpdream(node,control);
      case 'provider-local': return localProvider();
      case 'provider-model': return selectCloudModel(value);
      case 'provider-done': return dismissMenu();
      case 'cancel-gen': return cancelGeneration(node);
      case 'cancel-run': return cancelRun(node);
      case 'artcoach-open': return openArtCoach(node);
      case 'artcoach-tab': return value==='tools' ? openArtCoachTools(node) : openArtCoach(node,value);
      case 'artcoach-run': return startArtCoach(node,value);
      case 'artcoach-lock-draw': return openSpillLockEditor(node);
      case 'artcoach-lock-upload': return chooseSpillLock(node);
      case 'artcoach-lock-clear':
        if (spillLockFor(node)) spillLock = null;
        return openArtCoach(node,'spills');
      case 'artcoach-lock-apply': return applySpillLockEditor();
      case 'spill-mask-toggle': return toggleSpillMask(control,node);
      case 'spill-mask-node': return spillMaskNode(node);
      case 'updream-open': return openUpdream();
      case 'ud-recheck': return ud && !ud.submitting && !ud.uploading ? loadUpdreamStatus(true) : undefined;
      case 'ud-param': return pickUpdreamParam(key,value);
      case 'ud-more-projects': return loadMoreUpdreamProjects();
      case 'ud-prepare': return prepareUpdream();
      case 'ud-submit': return submitUpdream();
      case 'ud-goto':
        if (!lookup(id)) return;
        dialog.close();
        setSelection('node',id);
        return reveal(lookup(id),true);
      case 'ud-type':
        if (!ud || ud.submitting || ud.uploading || !(ud.generator ? ['image','video'] : Object.keys(G.updreamKinds)).includes(value) || ud.form.type===value) return;
        udStopAudio();
        ud.picker = '';
        Object.assign(ud.form,{type:value,model:'',params:{}});
        ud.preview = null;
        ud.error = '';
        ud.notice = '';
        rememberProvider(ud);
        renderUpdream();
        springIn($('.provider-models',ud.generator ? popover : dialog) || $('#ud-form',dialog),{x:value==='video' ? 28 : -28});
        return loadUpdreamModels();
      case 'updream-refresh': return refreshUpdream(node);
      case 'updream-link': return openUpdreamLink(node);
      case 'updream-play': return toggleUpdreamAudio(node);
      case 'updream-text': return updreamTextNode(node);
      case 'updream-save': return downloadUpdreamFile(node);
      case 'upscale-open': return openUpscale(node);
      case 'upscale-run': return startUpscale(node,value);
      case 'retry': return node?.updream ? refreshUpdream(node,fineHeld(node)) : node?.upscale && upscaleSource(node) ? runUpscale(node) : node?.repaint ? runRepaint(node) : node?.artCoach ? runArtCoach(node) : isRelightResult(node) ? retryRelight(node) : generate(resultSource(node),node);
      case 'update-open': return openUpdateDialog();
      case 'update-check': return checkUpdate(true);
      case 'update-apply': return applyUpdate(false);
      case 'update-apply-force': return applyUpdate(true);
      case 'update-back': return setUpdatePhase('idle');
      case 'update-later': return laterUpdate();
      case 'update-reload': return location.reload();
      case 'close-dialog': return dialog.close();
      case 'copy-job':
        await R.copyText(dialogJob.prompt);
        return toast('结构化指令已复制');
      case 'export-job':
        R.downloadJson(dialogJob,'帧流-生图交接.json');
        return toast('已导出指令与参考图');
      case 'edit-prompt':
        setSelection('node',id);
        focusPrompt();
        return;
      case 'focus-ref':
        highlight(id);
        return reveal(node);
      case 'mention':
        if (!lookup(gen)) return;
        return putMention(lookup(gen),node);
      case 'choose-mention': {
        if (menu?.kind==='mention' && lookup(menu.id)) putMention(lookup(menu.id),lookup(id),menu.field,menu);
        return;
      }
      // ---- panels ----
      case 'panel-library':
      case 'panel-templates':
      case 'panel-history': return togglePanel(command.slice(6));
      case 'panel-close':
        panelKind = null;
        libraryPickFor = null;
        return renderPanel();
      case 'library-tab':
        libraryCategory = value;
        renderPanel();
        springIn($('#panel-grid'),{x:28});
        return loadPanelData();
      case 'library-upload':
        fileTarget = {library:true};
        fileInput.accept = 'image/*';
        fileInput.multiple = true;
        return fileInput.click();
      case 'library-add': {
        const asset = libraryItems?.[Number(control.dataset.index)];
        if (!asset) return;
        const generator = libraryPickFor && lookup(libraryPickFor);
        const options = generator ? {connect:{id:generator.id,role:'画风参考'},point:{x:generator.x - cardSize - 110,y:generator.y + state.edges.filter((edge) => edge.target===generator.id).length * (cardSize + 40)}} : {};
        await nodeFromAsset(asset,options);
        if (generator) { libraryPickFor = null; renderPanel(); loadPanelData(); setSelection('node',generator.id); toast('已添加风格参考'); }
        return;
      }
      case 'library-delete': {
        if (!hasFn(R.library,'remove')) return;
        await R.library.remove(id);
        return loadPanelData();
      }
      case 'save-lib-cat': return saveToLibrary(node,value);
      case 'history-item': {
        const item = historyItems?.[Number(control.dataset.index)];
        if (!item) return;
        const target = item.nodeId && lookup(item.nodeId);
        if (target) { setSelection('node',target.id); return reveal(target,true); }
        return nodeFromAsset(item);
      }
      case 'template-load': return loadTemplate();
      // ---- Agent panel ----
      case 'agent-toggle': return setAgent(!agentOpen);
      case 'agent-close': return setAgent(false);
      case 'agent-new':
        agentChatRun?.controller.abort();
        agentChatRun = null;
        agentMessages = [];
        return renderAgent();
      case 'agent-full':
        agentFull = !agentFull;
        return renderAgent();
      case 'agent-suggest': return agentSend(value);
      case 'agent-apply': return applyAgentAction(Number(control.dataset.msg),Number(control.dataset.index));
      case 'agent-confirm': return confirmAgentAction(Number(control.dataset.msg),Number(control.dataset.index));
      case 'agent-undo': return undoAgentMessage(Number(control.dataset.msg));
      case 'agent-auto':
        chatSettings.auto = !chatSettings.auto;
        saveChatSettings();
        return renderAgent();
      case 'set-agent-model': return setAgentSetting(id,'agentModel',value);
      case 'set-agent-effort': return setAgentSetting(id,'agentEffort',value);
      case 'chat-model-menu': return openAgentMenu(control,'__chat','model');
      case 'chat-effort-menu': return openAgentMenu(control,'__chat','effort');
      case 'agent-context':
        if (agentContextOff.has(id)) agentContextOff.delete(id);
        else agentContextOff.add(id);
        return renderAgentContext();
      case 'agent-mention-chip': return insertChatMention(lookup(id));
      case 'choose-chat-mention': {
        if (menu?.kind==='chat-mention') insertChatMention(lookup(id),menu);
        return;
      }
      // ---- top bar ----
      case 'canvas-menu': return openCanvasNameMenu(control);
      case 'more-menu': return openMoreMenu(control);
      case 'share-menu': return openShareMenu(control);
      case 'search-open': return openSearch(control);
      case 'goto-node': {
        setSelection('node',id);
        return reveal(lookup(id),true);
      }
      case 'canvas-rename':
        showDialog('重命名画布','<form id="canvas-form" class="field"><span>画布名称</span><input id="canvas-title" class="form-input" maxlength="48" required value="' + esc(state.title) +
          '"><button type="submit" class="button generate-button">保存名称</button></form>');
        return $('#canvas-title').select();
      case 'canvas-new':
        if (!state.nodes.length) return clearCanvas();
        return askConfirm('新建画布','清空当前画布上的全部节点？可以用 ⌘Z 撤销。','清空').then((accepted) => { if (accepted) clearCanvas(); });
      case 'draft-import': return draftInput.click();
      case 'draft-export': return exportDraft();
      case 'export-handoff': {
        const jobs = handoffJobs();
        if (!jobs.length) return toast('还没有可交接的生成指令');
        R.downloadJson({version:1,title:state.title,jobs},'帧流-画布交接.json');
        return toast('已导出 ' + jobs.length + ' 条交接指令');
      }
      case 'copy-handoff': {
        const jobs = handoffJobs();
        if (!jobs.length) return toast('还没有可交接的生成指令');
        await R.copyText(jobs.map((job) => job.prompt).join('\n\n---\n\n'));
        return toast('交接指令已复制');
      }
      case 'download-all': {
        const results = state.nodes.filter((item) => item.type==='result' && canSeeImage(item));
        if (!results.length) return toast('还没有可下载的结果');
        for (const result of results) { await downloadResult(result,true); await delay(180); }
        return toast('已下载 ' + results.length + ' 个结果');
      }
      case 'undo': return applyHistory(-1);
      case 'redo': return applyHistory(1);
    }
  }

  // ================= 画风迁移 · 比例（design-style-transfer.md，M1：0 次调用） =================
  const canRestyle = (node) => ['reference','result'].includes(node?.type) && canRepaint(node);
  let restyleEditor = null;

  function restyleInputs(card) {
    const {target,style,styles} = G.restyleSources(state,card.id);
    const usable = (node) => node && canSeeImage(node) ? {name:node.name,dataUrl:node.dataUrl} : null;
    return {target:usable(target),style:usable(style),styles:styles.filter((node) => canSeeImage(node)).map((node) => ({id:node.id,name:node.name,dataUrl:node.dataUrl}))};
  }

  function restyleCardHtml(node) {
    const id = esc(node.id);
    const sources = G.restyleSources(state,node.id);
    const slot = (source,label) => '<div class="rs-slot">' + (source && canSeeImage(source) ? '<img alt="" data-image-node="' + esc(source.id) + '">' : '<span>连接' + label + '</span>') + '<small>' + label + '</small></div>';
    const params = G.normalizeRestyle(node.restyle);
    const styleLabel = sources.styles.length > 1 ? '风格图 ×' + sources.styles.length : '风格图';
    return '<div class="rl-card"><div class="rs-slots">' + slot(sources.target,'目标图') + slot(sources.style,styleLabel) + '</div>' +
      '<footer class="rl-cardfoot"><span>比例强度 ' + Math.round(params.strength*100) + '% · 0 次调用</span>' +
      '<button type="button" data-action="restyle-open" data-id="' + id + '">打开</button></footer></div>';
  }

  // 选中两张图时，先选中的是目标图。
  function newRestyle(node) {
    if (node?.type==='restyle') return openRestyle(node);
    if (!canRestyle(node)) return toast('请先选中一张已就绪的图片作为目标图，再点「画风迁移」');
    let card;
    try { card = step(() => G.addRestyle(state,node.id)); }
    catch (error) { return report(error); }
    setSelection('node',card.id);
    toast('把风格图连到这张卡片，再点「打开」调比例（⌘Z 可撤销）');
  }

  function openRestyle(card) {
    if (restyleEditor || card?.type!=='restyle') return;
    const inputs = restyleInputs(card);
    if (!inputs.target) return toast('请先把目标图连到这张卡片');
    const id = card.id;
    const key = 'restyle:' + id;
    let written = false;
    history.seal();
    restyleEditor = RestyleEditor.open({
      name:card.name, params:G.normalizeRestyle(card.restyle), ...inputs,
      onDescribe:localGenerationEndpoint ? async (dataUrl) => {
        if (!await askConfirm('识别画风','将调用 1 次图像识别模型，只描述画法，不描述画面内容。','识别','scan')) return '';
        return R.describeImage(dataUrl,{mode:'style'});
      } : null,
      onKeypoints:localGenerationEndpoint ? (dataUrl) => R.bodyKeypoints(dataUrl) : null,
      onDetectAI:localGenerationEndpoint ? async (dataUrl) => {
        if (!await askConfirm('AI 识别关键点','将调用 1 次图像识别模型，找出头顶、五官和身体关键点的位置，并判断姿势与是否斜脸。手动调过的点会保留。','识别','scan')) return null;
        return R.detectPoints(dataUrl);
      } : null,
      onGenerate:({prompt,references,width,height,warp,format = 'png'}) => {
        const node = lookup(id);
        if (!node) return;
        const scale = Math.min(1,2048/Math.max(width,height));
        const output = {width:Math.round(width*scale),height:Math.round(height*scale),format:/^svg/.test(format) ? 'svg' : 'png',
          background:/transparent$/.test(format) ? 'transparent' : 'opaque'};
        const job = {version:1,id:'restyle_' + Date.now().toString(36),nodeId:id,nodeName:node.name,variants:1,fields:{subject:''},
          output,references,prompt,...(warp ? {restyleWarp:warp} : {})};
        generate(node,null,job).catch(report);
      },
      onChange(params) {
        const node = lookup(id);
        const next = G.normalizeRestyle(params);
        if (!node || JSON.stringify(next)===JSON.stringify(node.restyle)) return;
        history.record(state,key);
        written = true;
        node.restyle = next;
        persist();
      },
      onSwap() {
        const node = lookup(id);
        if (!node) return null;
        history.record(state,key);
        if (!G.swapRestyleSources(state,id)) return null;
        written = true;
        persist();
        return {params:G.normalizeRestyle(node.restyle),...restyleInputs(node)};
      },
      onOutput(image) {
        let result;
        try { result = step(() => G.makeRestyleResult(state,id,image)); }
        catch (error) { return report(error); }
        setSelection('node',result.id);
        toast('已输出比例图（0 次调用）');
      },
      onClose() {
        restyleEditor = null;
        history.seal();
        if (written) renderGraph();
      },
    });
  }

  // ================= 重新打光（design-relight.md §1、§3；F4 打光卡片与检查器、F6 生成流程） =================
  // 打光卡片是画布节点（参数随草稿保存、可撤销）；选中后右侧检查器给出完整参数：
  // ≥1100 停靠右侧（画布让出 --ep-w），721–1099 右侧抽屉，≤720 底部抽屉，打光卡片自动挪到可见区。
  // 整页只有一个 WebGL 上下文（CanvasRelightRender 共享）：检查器视窗用 mountView，画布卡片和预设格只用 renderThumbnail。
  const relightPanel = $('#relight-panel');
  const rlHead = $('#rl-head');
  const rlStage = $('#rl-stage');
  const rlStageTools = $('#rl-stage-tools');
  const rlSummary = $('#rl-summary');
  const rlLive = $('#rl-live');
  const rlControls = $('#rl-controls');
  const rlFoot = $('#rl-foot');
  const relightMath = () => typeof CanvasRelightMath==='object' && CanvasRelightMath ? CanvasRelightMath : null;
  const relightRender = () => typeof CanvasRelightRender==='object' && CanvasRelightRender ? CanvasRelightRender : null;
  const relightKernel = () => Boolean(relightMath() && relightRender()) &&
    ['addRelight','relightOf','relightSource','updateRelight','makeRelightResult','normalizeRelight','relightCheckpointKey'].every((name) => hasFn(G,name));
  // 生成只走本机 /relight（与局部重绘一致，不走自定义端点）；离线 / file:// 打开时可以调光，但不发请求。
  const relightReady = () => Boolean(localGenerationEndpoint) && relightKernel() && hasFn(R,'relightImage');
  const relightOfflineText = '离线打开时可以调光和保存；生成需要在本机预览中打开（python3 outputs/preview-canvas.py）。';
  const canRelight = (node) => relightKernel() && ['reference','result'].includes(node?.type) && canRepaint(node);
  const isRelightResult = (node) => node?.type==='result' && (node.job?.type==='relight' || resultSource(node)?.type==='relight');
  const canRecompose = (node) => isRelightResult(node) && node.status==='ready' && canSeeImage(node) && Boolean(node.rawDataUrl) &&
    Boolean(node.relightCheck) && node.relightCheck.mode!=='drift' && node.job?.type==='relight' && hasFn(R,'recomposeRelight');
  const composeToggleLabel = (node) => node.relightCheck?.mode==='raw' ? '切换：光影迁移（当前为模型原图）' : '切换：模型原图（当前为光影迁移）';
  const lightTypeTitles = {sun:'太阳',moon:'月光',lamp:'灯光'};
  const facingTitles = [[-90,'左侧','角色朝画面左侧（侧脸）'],[-45,'左¾','角色朝画面左前方'],[0,'正面','角色正对观者'],[45,'右¾','角色朝画面右前方'],[90,'右侧','角色朝画面右侧（侧脸）']];
  const relightStrength = new Map();   // 卡片 id → 光影迁移强度（界面状态，不入草稿）
  const relightViews = new Map();      // 卡片 id → 3D 视角（界面状态，不入草稿、不入撤销）
  const relightRecomposing = new Set();
  const rlOpen = new Set();
  let rlOpenInit = false;
  let rlView = null;
  let rlGuides = true;
  let rlGesture = null;
  let rlKeyTimer = 0;
  let rlFrame = 0;
  let rlThumbFrame = 0;
  let rlCardTimer = 0;
  let rlPresetTimer = 0;
  let rlLowfiTimer = 0;
  let rlMannequinAsked = false;

  // 用户的体积人偶（outputs/mannequin/relight-mannequin.bin，经本机预览 /relight-mannequin.bin 提供）：
  // 打光功能第一次用到渲染器时请求一次；成功后视窗由渲染器自动重画，这里补画卡片与预设缩略图；失败静默保留程序化人偶。
  function loadRelightMannequin() {
    if (rlMannequinAsked || !/^https?:$/.test(location.protocol) || !hasFn(relightRender(),'loadMannequin')) return;
    rlMannequinAsked = true;
    CanvasRelightRender.loadMannequin().then((ok) => { if (ok) { queueRelightThumbs(); if (relightCard()) queuePresetThumbs(); } },() => {});
  }

  // 读参数一律经 normalizeRelight：导入的旧草稿里打光卡片可能缺字段。
  const rlParams = (card) => G.normalizeRelight(card.relight);

  function relightCard() {
    const node = selected?.kind==='node' ? lookup(selected.id) : null;
    return node?.type==='relight' ? node : null;
  }

  function relightRunText(card) {
    const run = relightRuns.get(card.id);
    if (!run) return '';
    if (run.phase==='prepare') return '正在准备光照参考…';
    return '生成中 ' + Math.min(run.total,run.index+1) + '/' + run.total;
  }

  function relightResults(card) {
    return state.edges.filter((edge) => edge.source===card.id).map((edge) => lookup(edge.target)).filter((node) => node?.type==='result');
  }

  // ---- 画布上的打光卡片 ----
  function relightCardHtml(node) {
    const id = esc(node.id);
    const source = G.relightSource(state,node.id);
    const running = relightRuns.has(node.id);
    const chip = running ? '<span class="rl-chip running">' + esc(relightRunText(node)) + '</span>' :
      !source ? '<span class="rl-chip empty">连接一张立绘</span>' : '';
    const caption = relightMath() ? CanvasRelightMath.caption(node.relight) : '打光';
    const ready = relightReady();
    return '<div class="rl-card"><div class="rl-thumb"><canvas data-relight-thumb="' + id + '" width="524" height="416" aria-hidden="true"></canvas>' + chip + '</div>' +
      '<footer class="rl-cardfoot"><span class="rl-caption" title="' + esc(caption) + '">' + esc(caption) + '</span>' +
      (running ? '<button type="button" class="stop" data-action="relight-cancel" data-id="' + id + '">' + icon('close') + '取消</button>' :
        '<button type="button" data-action="relight-generate" data-id="' + id + '" title="' + esc(ready ? '生成（每张 1 次调用，生成前确认）' : relightOfflineText) + '">' + icon('spark') + '生成</button>') +
      '</footer></div>';
  }

  // 结果节点上的打光徽标：判漂移时黄色「角色可能有改动」（悬停看分数与说明），模型原图时给出当前合成方式。
  function relightBadge(node) {
    const check = node.type==='result' ? node.relightCheck : null;
    if (!check || !canSeeImage(node)) return '';
    const score = (Number(check.drift) || 0).toFixed(2);
    if (check.mode==='drift') {
      return '<span class="rl-badge warn" title="' + esc('漂移分数 ' + score + '（超过 0.40 判定为模型改动了构图或角色）。已直接使用模型原图：没有做光影迁移，也没有套用原图透明轮廓。可以重试，或在检查器里开「仅文字」再试。') + '">角色可能有改动</span>';
    }
    if (check.mode==='raw') return '<span class="rl-badge info" title="当前显示模型原图（未做光影迁移）；工具条或右键菜单可切换回光影迁移，0 次调用">模型原图</span>';
    return '';
  }

  function paintRelightThumb(node) {
    const element = renderedCards.get(node.id)?.element;
    const thumb = element && $('canvas[data-relight-thumb]',element);
    if (!thumb || !relightRender()) return false;
    try { return CanvasRelightRender.renderThumbnail(thumb,node.relight); }
    catch (error) { console.warn('relight thumbnail',error); return false; }
  }

  // 参数没变的卡片不重绘（renderThumbnail 按参数键缓存）；一帧最多画约 30ms，其余下一帧继续。
  function queueRelightThumbs() {
    if (rlThumbFrame || !state || !relightRender()) return;
    rlThumbFrame = requestAnimationFrame(() => {
      rlThumbFrame = 0;
      const started = performance.now();
      for (const node of state.nodes) {
        if (node.type!=='relight') continue;
        loadRelightMannequin();
        if (paintRelightThumb(node) && performance.now()-started>30) { queueRelightThumbs(); return; }
      }
    });
  }

  function refreshRelightCard(node,settled = true) {
    const element = renderedCards.get(node.id)?.element;
    if (!element || !relightMath()) return;
    const caption = $('.rl-caption',element);
    const text = CanvasRelightMath.caption(node.relight);
    if (caption && caption.textContent!==text) { caption.textContent = text; caption.title = text; }
    if (settled) { clearTimeout(rlCardTimer); rlCardTimer = 0; queueRelightThumbs(); return; }
    // 拖光球时卡片缩略图节流更新，视窗本身逐帧更新。
    if (!rlCardTimer) rlCardTimer = setTimeout(() => { rlCardTimer = 0; queueRelightThumbs(); },160);
  }

  // ---- 入口：工具条 / 右键 / 新增菜单 ----
  function openRelight(node,forceNew = false) {
    if (!relightKernel()) return toast('当前版本缺少重新打光模块，请更新后再试');
    if (node?.type==='relight') { setSelection('node',node.id); return; }
    if (!canRelight(node)) return toast('请先选中一张已就绪的图片（立绘或生成结果），再点「重新打光」');
    const existing = G.relightOf(state,node.id);
    if (existing.length===1 && !forceNew) {
      setSelection('node',existing[0].id);
      return toast('已选中「' + node.name + '」的打光卡片（按住 ⌥ 点击可再建一张做对比）');
    }
    let card;
    try { card = step(() => G.addRelight(state,node.id)); }
    catch (error) { return report(error); }
    setSelection('node',card.id);
    toast('已为「' + node.name + '」建立打光卡片，在右侧调光后点「生成」（⌘Z 可撤销）');
  }

  // ---- 检查器 ----
  function renderRelightPanel() {
    const card = editorOpen() ? null : relightCard();
    if (!card || !relightKernel()) {
      if (!relightPanel.hidden || rlView) hideRelightPanel();
      return;
    }
    const opening = relightPanel.hidden;
    if (opening) {
      if (!rlOpenInit) {
        rlOpenInit = true;
        for (const key of narrow() ? ['preset','position'] : ['preset','light','position','tone','result']) rlOpen.add(key);
      }
      relightPanel.hidden = false;
      $('#app').classList.add('relight-open');
      document.body.classList.add('relight-open');
    }
    if (rlView?.id!==card.id) { mountRelightView(card); $('#rl-body').scrollTop = 0; }
    else rlView.ctl.setParams(card.relight);
    paintRelightPanel(card);
    if (opening) syncRelightLayout();
    if (rlView.docked!==card.id) dockRelightCard(card);
  }

  function hideRelightPanel() {
    rlGesture = null;
    clearTimeout(rlPresetTimer);
    clearTimeout(rlLowfiTimer);
    cancelAnimationFrame(rlFrame);
    rlFrame = 0;
    if (rlView) {
      rlView.ctl.destroy();
      rlView.canvas.remove();
      rlView = null;
    }
    relightPanel.hidden = true;
    rlHead.innerHTML = rlControls.innerHTML = rlFoot.innerHTML = rlStageTools.innerHTML = '';
    rlSummary.textContent = '';
    $('#app').classList.remove('relight-open');
    document.body.classList.remove('relight-open');
    syncRelightLayout();
  }

  function closeRelightPanel(focusCard = false) {
    const card = relightCard();
    if (rlView?.ctl.dragging) rlView.ctl.cancelDrag();
    setSelection(null,null);
    if (focusCard && card) renderedCards.get(card.id)?.element.focus({preventScroll:true});
  }

  // 宽屏停靠时画布变窄：保持视图中心不动（与 Agent 面板一致）。
  function syncRelightLayout() {
    if (!state) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || (w===lastSize.w && h===lastSize.h)) return;
    state.view.x += (w-lastSize.w)/2;
    state.view.y += (h-lastSize.h)/2;
    lastSize = {w,h};
    showView();
  }

  // 画布里没被检查器盖住的区域（画布坐标）。
  function relightVisibleArea() {
    const w = canvas.clientWidth, h = visibleHeight();
    const box = canvas.getBoundingClientRect();
    const panel = relightPanel.hidden ? null : relightPanel.getBoundingClientRect();
    let right = w, bottom = h;
    if (panel && narrow()) bottom = Math.min(h,panel.top-box.top);
    else if (panel && panel.left<box.right-1) right = Math.min(w,panel.left-box.left);
    return {left:narrow() ? 12 : 84,top:narrow() ? 60 : 72,right:right-16,bottom:bottom-16};
  }

  // 打开检查器后打光卡片若被盖住或在屏幕外，平移（必要时缩小）画布让它落在可见区中间。
  function dockRelightCard(card) {
    if (!rlView) return;
    if (drag) { rlView.docked = ''; setTimeout(() => { if (rlView && relightCard()===card && !drag && rlView.docked!==card.id) dockRelightCard(card); },150); return; }
    rlView.docked = card.id;
    const area = relightVisibleArea();
    const availW = area.right-area.left, availH = area.bottom-area.top;
    if (availW<60 || availH<60) return;
    const {w,h} = dimensionsOf(card);
    const {x,y,scale} = state.view;
    const top = (card.y-64)*scale+y, left = card.x*scale+x;
    if (left>=area.left && top>=area.top && left+w*scale<=area.right && (card.y+h)*scale+y<=area.bottom) return;
    const s = Math.max(.2,Math.min(scale,availW/(w+48),availH/(h+96)));
    state.view = {scale:s,x:(area.left+area.right)/2-(card.x+w/2)*s,y:(area.top+area.bottom)/2-(card.y+h/2-32)*s};
    showView();
    persist();
  }

  function mountRelightView(card) {
    if (rlView) { rlView.ctl.destroy(); rlView.canvas.remove(); }
    rlGesture = null;
    const view = document.createElement('canvas');
    view.className = 'rl-view';
    view.tabIndex = 0;
    view.setAttribute('role','application');
    view.setAttribute('aria-label','3D 打光预览，方向键移动光源');
    view.setAttribute('aria-describedby','rl-keys');
    rlStage.prepend(view);
    const id = card.id;
    loadRelightMannequin();
    const ctl = CanvasRelightRender.mountView(view,{
      params:card.relight,view:relightViews.get(id),guides:rlGuides,
      onChange:(params,info) => onRelightViewChange(id,params,info),
      onView:(next) => relightViews.set(id,next),
    });
    rlView = {id,ctl,canvas:view,docked:''};
    renderRelightStageTools();
    clearTimeout(rlLowfiTimer);
    rlLowfiTimer = setTimeout(updateRelightLowfi,400);
  }

  function renderRelightStageTools() {
    rlStageTools.innerHTML = iconButton('flip','relight-flip','前后翻面（F）') +
      '<button type="button" class="icon-button" data-action="relight-guides" aria-pressed="' + rlGuides + '" aria-label="辅助线" title="辅助线：方位环、仰角弧与坐标轴">' + icon('grid') + '</button>' +
      iconButton('focus','relight-view-reset','视角复位（0 或双击空白处）');
  }

  // 没有 WebGL（或太慢）时渲染器降级为软件渲染：视窗右上角标「低配预览」。
  function updateRelightLowfi() {
    if (!rlView || !relightRender()) return;
    let badge = $('.rl-lowfi',rlStage);
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'rl-lowfi';
      badge.textContent = '低配预览';
      badge.title = '此设备没有可用的 WebGL（或渲染太慢），预览已降级为软件渲染：画质较低，不影响生成。';
      rlStage.append(badge);
    }
    const stats = CanvasRelightRender.stats();
    badge.hidden = !(stats.path==='cpu' || stats.cpuFallback || stats.broken);
  }

  // 视窗回调：一次拖动 = 一步撤销（每次写入前 record、松手 seal、Esc 丢弃）；方向键连按合并为一步。
  function onRelightViewChange(id,params,{phase} = {}) {
    const card = lookup(id);
    if (card?.type!=='relight') return;
    const fresh = () => ({id,pushed:false,before:JSON.stringify(card.relight)});
    if (phase==='start') {
      history.seal();
      rlGesture = fresh();
      return;
    }
    if (phase==='move') {
      if (rlGesture?.id!==id) rlGesture = fresh();
      if (history.record(state,G.relightCheckpointKey(id,'drag'))) rlGesture.pushed = true;
      G.updateRelight(state,id,{light:{...params.light}});
      return refreshRelight(card,false);
    }
    if (phase==='cancel') {
      G.updateRelight(state,id,params);
      if (rlGesture?.pushed) history.discard();
      else history.seal();
      rlGesture = null;
      return refreshRelight(card,true);
    }
    if (phase==='end') {
      const gesture = rlGesture;
      rlGesture = null;
      history.seal();
      if (gesture?.pushed && JSON.stringify(card.relight)===gesture.before) history.discard();
      persist();
      return refreshRelight(card,true);
    }
    if (phase==='key') {
      clearTimeout(rlKeyTimer);
      const pushed = history.record(state,G.relightCheckpointKey(id,'key'));
      if (!G.updateRelight(state,id,{light:{...params.light}}) && pushed) history.discard();
      rlKeyTimer = setTimeout(() => history.seal(),900);
      persist();
      return refreshRelight(card,true);
    }
  }

  function refreshRelight(card,settled = true) {
    refreshRelightCard(card,settled);
    if (rlView?.id!==card.id) return;
    rlView.ctl.setParams(card.relight);
    if (settled) {
      cancelAnimationFrame(rlFrame);
      rlFrame = 0;
      paintRelightPanel(card);
      rlLive.textContent = CanvasRelightMath.summary(card.relight);
      clearTimeout(rlLowfiTimer);
      rlLowfiTimer = setTimeout(updateRelightLowfi,300);
      return;
    }
    rlSummary.textContent = CanvasRelightMath.summary(card.relight);
    if (rlFrame) return;
    rlFrame = requestAnimationFrame(() => {
      rlFrame = 0;
      const live = lookup(card.id);
      if (live?.type==='relight' && rlView?.id===live.id) paintRelightPanel(live);
    });
  }

  const rlPct = (value) => Math.round(value*100);
  const rlClock = (hours) => { const total = Math.round(hours*60); return String(Math.floor(total/60)).padStart(2,'0') + ':' + String(total%60).padStart(2,'0'); };
  const rlFixed = (value,digits) => String(Math.round(value*10**digits)/10**digits);
  const moonWord = (phase) => phase<0.08 ? '新月' : phase<0.35 ? '蛾眉月' : phase<0.65 ? '上弦月' : phase<0.92 ? '盈凸月' : '满月';
  const softWord = (value) => value<0.2 ? '硬' : value<0.6 ? '中' : '软';

  function rlRange(field,label,value,min,max,step,{shown,number = false,disabled = false,valuetext = '',title = ''} = {}) {
    const attrs = 'data-rl="' + field + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '"' + (disabled ? ' disabled' : '');
    return '<label class="rl-row"' + (title ? ' title="' + esc(title) + '"' : '') + '><span>' + label + '</span><input type="range" ' + attrs + ' aria-label="' + label + '"' +
      (valuetext ? ' aria-valuetext="' + esc(valuetext) + '"' : '') + '>' +
      (number ? '<input type="number" class="rl-num" inputmode="decimal" ' + attrs + ' aria-label="' + label + '（数值）">' : '<output>' + esc(shown ?? value) + '</output>') + '</label>';
  }

  // 体型：同一个动漫素体人偶截到头颈 / 腰 / 全身（全身时 3D 预览拉远，光照描述多一行全身走向）
  const rlBuilds = [['head','头像','人偶截到头颈'],['bust','半身','人偶截到腰'],['full','全身','整个人偶，3D 预览拉远取全身']];

  function rlSeg(key,label,options,current) {
    return '<div class="rl-line"><span class="rl-label">' + label + '</span><div class="seg" role="group" aria-label="' + label + '">' +
      options.map(([value,text,title]) => '<button type="button" data-action="relight-set" data-key="' + key + '" data-value="' + esc(value) + '" aria-pressed="' + (String(value)===String(current)) + '"' +
        (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(text) + '</button>').join('') + '</div></div>';
  }

  function rlCheck(field,label,checked,title = '') {
    return '<label class="check"' + (title ? ' title="' + esc(title) + '"' : '') + '><input type="checkbox" data-rl="' + field + '"' + (checked ? ' checked' : '') + '><span>' + label + '</span></label>';
  }

  function rlSection(key,title,hint,body) {
    return '<details class="rl-sec" data-rl-sec="' + key + '"' + (rlOpen.has(key) ? ' open' : '') + '><summary>' + icon('chevron') + '<span>' + title + '</span>' +
      (hint ? '<small>' + esc(hint) + '</small>' : '') + '</summary><div class="rl-sec-body">' + body + '</div></details>';
  }

  function relightControlsHtml(card) {
    const M = CanvasRelightMath;
    const r = rlParams(card), L = r.light;
    const source = G.relightSource(state,card.id);
    const kelvin = M.effectiveTemperature(L);
    const xyz = M.toXYZ(L.azimuth,L.elevation,L.distance);
    const presetName = M.PRESETS[r.preset]?.name || '自定义';
    const strength = relightStrength.get(card.id) ?? 1;
    const notice = !source ? '<p class="rl-notice">还没有连接图片：把一张立绘或结果连到卡片左侧端口后才能生成；现在可以先调光。</p>' :
      !canRepaint(source) ? '<p class="rl-notice">「' + esc(source.name) + '」还没有可用的位图，结果就绪后才能生成。</p>' : '';
    const presets = '<div class="rl-presets" role="group" aria-label="打光预设">' + M.PRESET_KEYS.map((key) => {
      const preset = M.PRESETS[key];
      return '<button type="button" class="rl-preset" data-action="relight-preset" data-value="' + key + '" aria-pressed="' + (r.preset===key) + '" title="' + esc(preset.name + ' · ' + lightTypeTitles[preset.type]) + '">' +
        '<canvas data-rl-preset="' + key + '" width="120" height="90" aria-hidden="true"></canvas><span>' + esc(preset.name) + '</span></button>';
    }).join('') + '</div>';
    const typeExtra = L.type==='sun' ? rlRange('time','时间',L.time,5,19,0.25,{shown:rlClock(L.time),valuetext:'太阳时间 ' + rlClock(L.time),title:'时间决定太阳高度与自动色温；方位仍由你决定'}) :
      L.type==='moon' ? rlRange('moonPhase','月相',rlPct(L.moonPhase),0,100,1,{shown:moonWord(L.moonPhase),valuetext:moonWord(L.moonPhase) + '，亮度 ' + rlPct(M.moonBrightness(L.moonPhase)) + '%'}) : '';
    const lightHint = lightTypeTitles[L.type] + (L.type==='sun' ? ' · ' + rlClock(L.time) : L.type==='moon' ? ' · ' + moonWord(L.moonPhase) : '');
    const auto = L.temperature===null;
    const facing = facingTitles.find(([value]) => value===r.proxy.facing)?.[1] || '正面';
    const scaled = r.proxy.build!=='head';
    const resultHint = r.variants + ' 张 · ' + (r.output.compose==='raw' ? '模型原图' : '光影迁移') + (r.output.withReference ? '' : ' · 仅文字');
    return notice +
      rlSection('preset','预设',presetName,presets) +
      rlSection('light','光源',lightHint,rlSeg('type','类型',[['sun','太阳'],['moon','月光'],['lamp','灯光']],L.type) + typeExtra) +
      rlSection('position','位置',M.place(L.azimuth,L.elevation),
        rlRange('azimuth','方位',Math.round(L.azimuth),-180,180,1,{number:true,valuetext:'方位 ' + Math.round(L.azimuth) + ' 度，' + M.azimuthZone(L.azimuth).label}) +
        rlRange('elevation','仰角',Math.round(L.elevation),-85,85,1,{number:true,valuetext:'仰角 ' + Math.round(L.elevation) + ' 度，' + M.elevationZone(L.elevation).label}) +
        rlRange('distance','距离',rlFixed(L.distance,2),0.8,4,0.05,{number:true,title:scaled ? '半身 / 全身时光球轨道和灯位按人偶高度等比放大；只有灯光会按距离衰减' : '以头高为单位；只有灯光会按距离衰减',valuetext:'距离 ' + rlFixed(L.distance,2) + (scaled ? '（按人偶高度放大）' : ' 个头高')}) +
        '<div class="rl-line rl-xyz" aria-label="光源坐标"><span class="rl-label">坐标</span><span>X ' + rlFixed(xyz.x,2) + ' · Y ' + rlFixed(xyz.y,2) + ' · Z ' + rlFixed(xyz.z,2) + '</span></div>') +
      rlSection('tone','光线',rlPct(L.intensity) + '% · ' + Math.round(kelvin/100)*100 + 'K',
        rlRange('intensity','强度',rlPct(L.intensity),0,200,1,{shown:rlPct(L.intensity) + '%',valuetext:'强度 ' + rlPct(L.intensity) + '%，' + M.intensityWord(L.intensity)}) +
        rlRange('softness','柔和度',rlPct(L.softness),0,100,1,{shown:softWord(L.softness) + ' ' + rlPct(L.softness),valuetext:M.softnessWord(L.softness),title:'0 = 硬光（投影清晰），100 = 柔光'}) +
        '<div class="rl-line">' + rlCheck('tempAuto','自动色温',auto,L.type==='sun' ? '太阳按高度自动取色温' : L.type==='moon' ? '月光默认冷色 8000K' : '灯光默认 4500K') +
          '<span class="rl-swatch" style="background:' + M.kelvinHex(kelvin) + '"></span><span class="rl-xyz">' + Math.round(kelvin/100)*100 + 'K · ' + esc(M.colorWord(kelvin)) + '</span></div>' +
        rlRange('temperature','色温',Math.round(kelvin/50)*50,1800,12000,50,{shown:Math.round(kelvin/100)*100,disabled:auto,valuetext:'色温 ' + Math.round(kelvin) + 'K，' + M.colorWord(kelvin)})) +
      rlSection('ambient','环境','环境 ' + rlPct(r.ambient) + '% · 补光 ' + rlPct(r.fill) + '% · 轮廓 ' + rlPct(r.rim) + '%',
        rlRange('ambient','环境光',rlPct(r.ambient),0,100,1,{shown:rlPct(r.ambient) + '%'}) +
        rlRange('fill','补光',rlPct(r.fill),0,100,1,{shown:rlPct(r.fill) + '%',title:'主光对面的无阴影补光'}) +
        rlRange('rim','轮廓光',rlPct(r.rim),0,100,1,{shown:rlPct(r.rim) + '%',title:'背后勾出头发与肩部亮边'})) +
      rlSection('proxy','人物',facing + ' · ' + rlBuilds.find(([value]) => value===r.proxy.build)[1],
        rlSeg('facing','朝向',facingTitles,r.proxy.facing) +
        rlSeg('build','体型',rlBuilds,r.proxy.build) +
        rlSeg('shading','预览',[['study','研究图','亮部 / 半调 / 暗部三档，方向最清楚'],['soft','柔和','柔和写实着色（只影响预览）']],r.shading)) +
      rlSection('result','结果',resultHint,
        rlSeg('variants','张数',[1,2,3,4].map((n) => [n,n + ' 张','每张 1 次调用']),r.variants) +
        rlSeg('compose','合成',[['transfer','只搬光影','线稿、五官与固有色来自原图，明暗与光色来自模型'],['raw','模型原图','直接用模型画的图（角色可能有变化）']],r.output.compose) +
        rlRange('strength','迁移强度',Math.round(strength*100),0,200,5,{shown:Math.round(strength*100) + '%',disabled:r.output.compose==='raw',title:'光影迁移的强度（本次会话有效）'}) +
        '<div class="rl-line">' + rlCheck('textOnly','仅文字（不附光照参考图）',!r.output.withReference,'模型不配合参考图时可以对照试试') + '</div>' +
        '<div class="rl-line">' + rlCheck('keepAlpha','保留原透明轮廓',r.output.keepAlpha,'只对透明背景的立绘有效') + '</div>' +
        '<label class="field"><span>补充说明（可选，最多 500 字）</span><textarea data-rl="note" maxlength="500" rows="2" placeholder="例如：保留雨夜的蓝色反光">' + '\n' + esc(r.output.note) + '</textarea></label>' +
        '<details class="rl-describe" data-rl-sec="describe"' + (rlOpen.has('describe') ? ' open' : '') + '><summary>查看将发送的光照描述</summary><pre>' + esc(M.describe(r)) + '</pre></details>');
  }

  function lastRelightError(card) {
    const failed = relightResults(card).filter((node) => node.status==='error' && node.error);
    return failed.length ? failed[failed.length-1].error : '';
  }

  function relightFootHtml(card) {
    const id = esc(card.id);
    const run = relightRuns.get(card.id);
    const source = G.relightSource(state,card.id);
    const count = rlParams(card).variants;
    const ready = relightReady();
    let status, tone = '';
    if (run) status = relightRunText(card) + (run.phase==='request' ? ' · 现在的改动将用于下次生成' : '');
    else if (!ready) { status = localGenerationEndpoint ? '当前版本缺少打光生成内核' : '离线：可以调光和保存，生成需在本机预览中打开'; tone = ' offline'; }
    else if (!source || !canRepaint(source)) { status = '先把一张已就绪的立绘连到卡片左侧'; tone = ' offline'; }
    else status = '本机生图 · 预计 ' + count + ' 次调用';
    const disabled = !ready || !source || !canRepaint(source);
    const action = run ? '<button type="button" class="button" data-action="relight-cancel" data-id="' + id + '">' + icon('stop') + '取消</button>' :
      '<button type="button" class="button generate-button" data-action="relight-generate" data-id="' + id + '"' + (disabled ? ' disabled' : '') +
        ' title="' + esc(ready ? '每张 1 次调用，生成前会确认' : relightOfflineText) + '">' + icon('spark') + (count>1 ? '生成 ' + count + ' 张' : '生成') + '</button>';
    const failure = run ? '' : lastRelightError(card);
    return '<div class="rl-run"><span class="rl-calls' + tone + '" title="' + esc(tone ? relightOfflineText : status) + '">' + esc(status) + '</span>' + action + '</div>' +
      (failure ? '<p class="rl-error" title="' + esc(failure) + '">最近一次失败：' + esc(failure.split('\n')[0]) + '</p>' : '');
  }

  function morphInto(element,html) {
    const next = document.createElement('div');
    next.innerHTML = html;
    const active = document.activeElement;
    morph(element,next);
    // morph 不动聚焦中的输入框；滑条和勾选框没有文字光标，撤销 / 重做后仍要跟上参数。
    if (active instanceof HTMLInputElement && element.contains(active) && (active.type==='range' || active.type==='checkbox')) {
      const fresh = [...next.querySelectorAll('input[data-rl]')].find((input) => input.dataset.rl===active.dataset.rl && input.type===active.type);
      if (fresh) { active.value = fresh.value; active.checked = fresh.checked; }
    }
  }

  function paintRelightPanel(card) {
    if (!relightMath()) return;
    // 折叠状态是界面状态：先从 DOM 读回用户刚点开 / 收起的分区。
    for (const item of rlControls.querySelectorAll('details[data-rl-sec]')) {
      if (item.open) rlOpen.add(item.dataset.rlSec); else rlOpen.delete(item.dataset.rlSec);
    }
    const source = G.relightSource(state,card.id);
    morphInto(rlHead,'<div class="ep-title"><strong>重新打光</strong><span class="ep-sub" title="' + esc(card.name + (source ? ' · 源图「' + source.name + '」' : '')) + '">' +
      esc(card.name + ' · ' + (source ? source.name : '未连接图片')) + '</span><span class="rl-spacer"></span>' +
      iconButton('retry','relight-reset','重置光照参数（⌘Z 可撤销）') + iconButton('close','relight-close','关闭（Esc）') + '</div>');
    rlSummary.textContent = CanvasRelightMath.summary(rlParams(card));
    morphInto(rlControls,relightControlsHtml(card));
    morphInto(rlFoot,relightFootHtml(card));
    queuePresetThumbs();
  }

  function queuePresetThumbs() {
    clearTimeout(rlPresetTimer);
    rlPresetTimer = setTimeout(function paintNext() {
      rlPresetTimer = 0;
      const card = relightCard();
      if (!card || !relightRender()) return;
      const started = performance.now();
      for (const thumb of rlControls.querySelectorAll('canvas[data-rl-preset]')) {
        let painted = false;
        try { painted = CanvasRelightRender.renderThumbnail(thumb,CanvasRelightMath.applyPreset(rlParams(card),thumb.dataset.rlPreset)); }
        catch (error) { console.warn('relight preset thumbnail',error); }
        if (painted && performance.now()-started>24) { rlPresetTimer = setTimeout(paintNext,16); return; }
      }
    },rlGesture ? 240 : 40);
  }

  // ---- 参数编辑：滑条 / 数字框按字段合并为一步，点选类操作各 1 步 ----
  function relightStep(card,patch) {
    const pushed = history.record(state,null);
    if (!G.updateRelight(state,card.id,patch)) { if (pushed) history.discard(); return false; }
    persist();
    refreshRelight(card,true);
    return true;
  }

  function relightPatch(card,field,control) {
    const M = CanvasRelightMath;
    const L = rlParams(card).light;
    const value = Number(control.value);
    const numeric = control.type==='range' || control.type==='number';
    if (numeric && !Number.isFinite(value)) return null;
    switch (field) {
      case 'azimuth': return {light:{azimuth:value}};
      case 'elevation': return {light:{elevation:value,...(L.type==='sun' ? {time:M.sunTimeFromElevation(value,M.sunHalf(L.time))} : {})}};
      case 'distance': return {light:{distance:value}};
      case 'intensity': return {light:{intensity:value/100}};
      case 'softness': return {light:{softness:value/100}};
      case 'temperature': return {light:{temperature:value}};
      case 'tempAuto': return {light:{temperature:control.checked ? null : Math.round(M.effectiveTemperature(L)/50)*50}};
      case 'time': return {light:{time:value,elevation:M.sunElevation(value)}};
      case 'moonPhase': return {light:{moonPhase:value/100}};
      case 'ambient': case 'fill': case 'rim': return {[field]:value/100};
      case 'keepAlpha': return {output:{keepAlpha:control.checked}};
      case 'textOnly': return {output:{withReference:!control.checked}};
      case 'note': return {output:{note:control.value}};
      default: return null;
    }
  }

  function onRelightInput(control) {
    const card = relightCard();
    if (!card || !relightMath()) return;
    const field = control.dataset.rl;
    if (field==='strength') {
      relightStrength.set(card.id,Math.max(0,Math.min(2,Number(control.value)/100)));
      return paintRelightPanel(card);
    }
    if (control.type==='number' && !control.value.trim()) return;
    const patch = relightPatch(card,field,control);
    if (!patch) return;
    const merged = control.type==='range' || control.type==='number' || control.tagName==='TEXTAREA';
    const pushed = history.record(state,merged ? G.relightCheckpointKey(card.id,field) : null);
    if (!G.updateRelight(state,card.id,patch)) { if (pushed) history.discard(); return; }
    persist();
    refreshRelight(card,control.type!=='range');
  }

  function relightSet(control) {
    const card = relightCard();
    if (!card || !relightMath()) return;
    const M = CanvasRelightMath;
    const {key,value} = control.dataset;
    const r = rlParams(card);
    let patch = null;
    if (key==='type') {
      if (r.light.type===value || !Object.hasOwn(lightTypeTitles,value)) return;
      // 切换光源类型时同时写入该类型的默认软硬（G.relightDefaultSoftness）。
      patch = {light:{type:value,softness:G.relightDefaultSoftness[value],...(value==='sun' ? {time:M.sunTimeFromElevation(r.light.elevation,M.sunHalf(r.light.time))} : {})}};
    } else if (key==='facing') {
      const next = M.setFacing(r,Number(value));
      patch = {preset:next.preset,proxy:{facing:next.proxy.facing},light:{azimuth:next.light.azimuth}};
    } else if (key==='build') patch = {proxy:{build:value}};
    else if (key==='shading') patch = {shading:value};
    else if (key==='variants') patch = {variants:Number(value)};
    else if (key==='compose') patch = {output:{compose:value}};
    if (patch) relightStep(card,patch);
  }

  function relightPreset(key) {
    const card = relightCard();
    if (!card || !relightMath() || !Object.hasOwn(CanvasRelightMath.PRESETS,key)) return;
    relightStep(card,CanvasRelightMath.applyPreset(card.relight,key));
  }

  function relightReset() {
    const card = relightCard();
    if (!card) return;
    const r = rlParams(card);
    const fresh = G.normalizeRelight({proxy:r.proxy,output:r.output,variants:r.variants,shading:r.shading});
    if (relightStep(card,fresh)) toast('已重置光照参数（⌘Z 可撤销）');
  }

  // ---- F6 生成：确认（写明次数）→ 渲染光照参考图 → 建结果节点 → 逐张 POST /relight → 写回 → 立即落盘 ----
  function relightJob(card,source,params,lighting) {
    return {
      version:1,type:'relight',id:'relight-' + Date.now().toString(36) + Math.random().toString(36).slice(2,8),
      nodeId:card.id,nodeName:card.name,sourceId:source.id,
      output:{width:source.width,height:source.height,format:'png',background:/^data:image\/(?:png|webp|gif|avif)/i.test(source.dataUrl) ? 'transparent' : 'opaque'},
      source:{dataUrl:source.dataUrl},lighting:lighting ? {dataUrl:lighting.dataUrl} : null,
      prep:{},prompt:CanvasRelightMath.describe(params),relight:params,references:[],variants:1,
    };
  }

  function renderRelightRun(card) {
    renderGraph();
    if (rlView?.id===card.id) morphInto(rlFoot,relightFootHtml(card));
  }

  async function relightGenerate(card,retryResult = null) {
    if (card?.type!=='relight') return toast('请先选中一张打光卡片');
    if (relightRuns.has(card.id)) return toast('这张打光卡片正在生成，可在检查器底部或结果节点上取消');
    if (!relightReady()) return toast(relightOfflineText);
    const retryJob = retryResult?.job?.type==='relight' ? retryResult.job : null;
    if (retryResult && !retryJob) return toast('这个结果没有可重试的打光任务');
    const sourceOk = () => { const source = G.relightSource(state,card.id); return source && canRepaint(source) ? source : null; };
    if (!retryJob && !sourceOk()) return toast('请先把一张已就绪的立绘或结果连到打光卡片左侧端口');
    const count = retryJob ? 1 : rlParams(card).variants;
    if (!await confirmGeneration(count,'relight')) return;
    if (lookup(card.id)!==card || relightRuns.has(card.id)) return;
    if (retryResult && (lookup(retryResult.id)!==retryResult || retryResult.status==='running')) return;
    const source = retryJob ? null : sourceOk();
    if (!retryJob && !source) return toast('请先把一张已就绪的立绘或结果连到打光卡片左侧端口');
    const controller = new AbortController();
    const run = {controller,resultIds:[],done:0,index:0,total:count,phase:'prepare'};
    relightRuns.set(card.id,run);
    renderRelightRun(card);
    let results = [], failed = 0, drifted = 0, lastError = null;
    try {
      let job = retryJob;
      if (!job) {
        const params = G.normalizeRelight(card.relight);
        // 光照参考图（0 次调用）：同一渲染器离屏渲染，不画光球、辅助线和文字。
        const lighting = params.output.withReference ? await CanvasRelightRender.exportReference(params) : null;
        if (controller.signal.aborted || lookup(card.id)!==card) return;
        job = relightJob(card,source,params,lighting);
      }
      results = retryResult ? [retryResult] : step(() => Array.from({length:count},() => G.makeRelightResult(state,card.id,job)));
      run.resultIds = results.map((item) => item.id);
      run.phase = 'request';
      for (const item of results) { item.status = 'running'; item.error = ''; }
      persist();
      const strength = relightStrength.get(card.id) ?? 1;
      for (const [index,result] of results.entries()) {
        if (controller.signal.aborted) break;
        if (lookup(result.id)!==result) continue;
        run.index = index;
        renderRelightRun(card);
        try {
          const out = await R.relightImage({
            source:{dataUrl:job.source.dataUrl,width:job.output.width,height:job.output.height},
            lighting:job.lighting || null,prompt:job.prompt,processing:{denoise:false},
            // softness：硬光时光影迁移保留模型画出的硬明暗交界（不再被低通磨成渐变）。
            output:{keepAlpha:job.relight?.output?.keepAlpha!==false,compose:job.relight?.output?.compose==='raw' ? 'raw' : 'transfer',strength,softness:job.relight?.light?.softness},
          },{signal:controller.signal});
          if (controller.signal.aborted) break;
          if (lookup(result.id)!==result) continue;
          const flagged = Boolean(out.drift?.flagged);
          Object.assign(result,{dataUrl:out.dataUrl,rawDataUrl:out.modelDataUrl || out.dataUrl,width:out.width,height:out.height,svgSource:'',media:null,transparency:'',
            status:'ready',error:'',relightCheck:{drift:Number(out.drift?.score) || 0,mode:flagged ? 'drift' : out.mode==='raw' ? 'raw' : 'transfer'}});
          run.done++;
          if (flagged) drifted++;
          recordHistory(result,job);
          renderGraph();
          persistNow();
        } catch (error) {
          if (controller.signal.aborted) break;
          failed++;
          lastError = error;
          if (lookup(result.id)===result) {
            result.status = 'error';
            result.error = error?.message || '重新打光失败，请重试';
          }
          renderGraph();
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) { lastError = error; failed = Math.max(failed,1); }
    } finally {
      const cancelled = controller.signal.aborted;
      // 取消或中断：不留 running，结果节点变为可重试的失败状态。
      // 按 id 找当前画布上的节点：运行中撤销 / 重做会换成快照副本，它同样不能留在「生成中」。
      if (relightRuns.get(card.id)===run) relightRuns.delete(card.id);
      for (const result of results) {
        const live = lookup(result.id);
        if (live?.status==='running' && !runIsActive(live.id)) {
          live.status = 'error';
          live.error = cancelled && controller.signal.reason===userCancel ? '已取消重新打光，可以重试。' : '重新打光已中断，可以重试。';
        }
      }
      renderGraph();
      renderBar();
      if (run.done) persistNow();
      else persist();
      if (!cancelled) {
        if (count===1 && run.done) toast(drifted ? '重新打光完成，但角色可能有改动：已保留模型原图（没有做光影迁移）' : '重新打光完成，结果已连到打光卡片');
        else if (count>1) toast('重新打光完成 ' + run.done + '/' + count + (failed ? '，' + failed + ' 张失败' : '') + (drifted ? '，' + drifted + ' 张可能改动了角色' : ''));
        else if (lastError) report(lastError);
      }
    }
  }

  function retryRelight(result) {
    const card = resultSource(result);
    if (card?.type!=='relight') return toast('找不到这个结果的打光卡片，无法重试');
    return relightGenerate(card,result);
  }

  // 结果上在「光影迁移 / 模型原图」间切换：用保存的模型原图本地重算，0 次调用，可撤销。
  async function recomposeResult(node) {
    if (!node) return;
    if (!canRecompose(node)) return toast(node.relightCheck?.mode==='drift' ? '这张结果判定为角色可能有改动，只保留了模型原图' : '这个结果不能切换合成方式');
    if (relightRecomposing.has(node.id)) return;
    const next = node.relightCheck.mode==='raw' ? 'transfer' : 'raw';
    const card = resultSource(node);
    relightRecomposing.add(node.id);
    try {
      const out = await R.recomposeRelight({source:node.job.source.dataUrl,model:node.rawDataUrl,
        output:{compose:next,keepAlpha:node.job.relight?.output?.keepAlpha!==false,strength:relightStrength.get(card?.id) ?? 1,softness:node.job.relight?.light?.softness}});
      if (lookup(node.id)!==node) return;
      checkpoint();
      node.dataUrl = out.dataUrl;
      node.relightCheck = {drift:node.relightCheck.drift,mode:out.mode==='raw' ? 'raw' : 'transfer'};
      renderGraph();
      persistNow();
      toast(next==='raw' ? '已切换为模型原图（0 次调用，⌘Z 可撤销）' : '已切换为光影迁移（0 次调用，⌘Z 可撤销）');
    } catch (error) {
      report(error);
    } finally {
      relightRecomposing.delete(node.id);
    }
  }

  // 窗口尺寸变化（含跨档：停靠 ↔ 抽屉）后，等画布自己的重排 / 适配做完，再把打光卡片挪回可见区。
  let rlResizeTimer = 0;
  window.addEventListener('resize',() => {
    clearTimeout(rlResizeTimer);
    rlResizeTimer = setTimeout(() => {
      const card = relightCard();
      if (!card || !rlView || relightPanel.hidden) return;
      rlView.docked = '';
      dockRelightCard(card);
    },160);
  });
  relightPanel.addEventListener('focusout',() => history.seal());
  document.addEventListener('change',(event) => { if (event.target instanceof Element && event.target.closest('#relight-panel [data-rl]')) history.seal(); });


  // ---- left panels: 素材库 / 模板 / 历史 ----
  const panelTitles = {library:'素材库',templates:'模板',history:'历史生成'};
  let libraryPickFor = null;

  function assetSource(asset) {
    if (!asset) return '';
    if (assetUrls.has(asset.id)) return assetUrls.get(asset.id);
    const direct = asset.dataUrl || asset.thumbnail || asset.thumb || asset.url || '';
    if (direct) return direct;
    const blob = asset.blob || asset.thumbBlob;
    if (blob instanceof Blob) {
      const url = URL.createObjectURL(blob);
      assetUrls.set(asset.id,url);
      return url;
    }
    return '';
  }

  async function assetDataUrl(asset) {
    let full = asset;
    if (!asset.dataUrl && !(asset.blob instanceof Blob) && hasFn(R.library,'get') && asset.id && !asset.nodeId) full = await R.library.get(asset.id) || asset;
    if (full.dataUrl) return full.dataUrl;
    if (full.blob instanceof Blob) {
      return new Promise((done,fail) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result));
        reader.onerror = () => fail(new Error('素材读取失败'));
        reader.readAsDataURL(full.blob);
      });
    }
    throw new Error('素材读取失败');
  }

  function assetCard(asset,index,kind) {
    const src = assetSource(asset);
    const name = asset.name || '未命名';
    const remove = kind==='library' ? '<button type="button" class="asset-del" data-action="library-delete" data-id="' + esc(asset.id) + '" aria-label="删除素材" title="删除">' + icon('trash') + '</button>' : '';
    return '<div class="asset" draggable="true" data-kind="' + kind + '" data-index="' + index + '" title="' + esc(name + (asset.prompt ? ' · ' + asset.prompt : '')) + '">' +
      '<button type="button" class="asset-img" data-action="' + (kind==='library' ? 'library-add' : 'history-item') + '" data-index="' + index + '" aria-label="' + esc(name) + '">' +
      (src ? '<img alt="" src="' + esc(src) + '" data-asset="' + index + '" draggable="false">' : '<span class="asset-wait" data-asset-wait="' + index + '">' + icon('image') + '</span>') + '</button>' +
      '<span class="asset-name">' + esc(name) + '</span>' + remove + '</div>';
  }

  function filteredAssets(kind) {
    const items = (kind==='library' ? libraryItems : historyItems) || [];
    const needle = (kind==='library' ? librarySearch : historySearch).trim().toLowerCase();
    return items.map((asset,index) => ({asset,index})).filter(({asset}) => !needle || [asset.name,asset.prompt].some((value) => String(value || '').toLowerCase().includes(needle)));
  }

  function renderAssetGrid() {
    const grid = $('#panel-grid',sidePanel);
    if (!grid || !['library','history'].includes(panelKind)) return;
    const loaded = panelKind==='library' ? libraryItems : historyItems;
    if (panelError) { grid.innerHTML = '<p class="item-note panel-note">' + esc(panelError) + '</p>'; return; }
    if (!loaded) { grid.innerHTML = '<p class="item-note panel-note">正在读取…</p>'; return; }
    const shown = filteredAssets(panelKind);
    grid.innerHTML = shown.length ? shown.map(({asset,index}) => assetCard(asset,index,panelKind)).join('') :
      '<p class="item-note panel-note">' + (panelKind==='library' ? '还没有素材。上传图片，或在节点右键菜单选「存到素材库」。' : '还没有生成记录。生成完成的图片会出现在这里。') + '</p>';
    resolveAssetImages();
  }

  // Assets that only carry an id get their picture lazily.
  function resolveAssetImages() {
    const items = panelKind==='library' ? libraryItems : historyItems;
    for (const wait of sidePanel.querySelectorAll('[data-asset-wait]')) {
      const index = Number(wait.dataset.assetWait);
      const asset = items?.[index];
      if (!asset || wait.dataset.requested) continue;
      wait.dataset.requested = '1';
      assetDataUrl(asset).then((url) => {
        if (!wait.isConnected) return;
        wait.replaceWith(Object.assign(document.createElement('img'),{src:url,alt:'',draggable:false}));
      }).catch(() => {});
    }
  }

  async function loadPanelData() {
    panelError = '';
    const kind = panelKind;
    if (kind==='library') {
      if (!hasFn(R.library,'list')) { panelError = '需要更新内核后才能使用素材库。'; libraryItems = []; return renderAssetGrid(); }
      libraryItems = null;
      renderAssetGrid();
      try {
        const items = await R.library.list(libraryCategory==='全部' ? {} : {category:libraryCategory});
        if (panelKind===kind) libraryItems = items;
      } catch (error) { panelError = error.message || '素材库读取失败'; }
    } else if (kind==='history') {
      if (!hasFn(R.history,'list')) { panelError = '需要更新内核后才能使用生成历史。'; historyItems = []; return renderAssetGrid(); }
      historyItems = null;
      renderAssetGrid();
      try {
        const items = await R.history.list({limit:50});
        if (panelKind===kind) historyItems = items;
      } catch (error) { panelError = error.message || '生成历史读取失败'; }
    }
    if (panelKind===kind) renderAssetGrid();
  }

  function renderPanel() {
    for (const control of document.querySelectorAll('.dock-btn[data-panel]')) control.setAttribute('aria-pressed',String(control.dataset.panel===panelKind));
    sidePanel.hidden = !panelKind;
    document.body.classList.toggle('panel-open',Boolean(panelKind));
    if (!panelKind) return;
    const head = '<header class="panel-head"><strong>' + panelTitles[panelKind] + '</strong>' + iconButton('close','panel-close','关闭面板','','plain') + '</header>';
    let body = '';
    if (panelKind==='library') {
      body = (libraryPickFor ? '<p class="panel-banner">点选一张图，作为「风格」参考。</p>' : '') +
        '<div class="panel-tabs" role="tablist">' + ['全部',...libraryCategories].map((name) =>
          '<button type="button" role="tab" class="panel-tab" data-action="library-tab" data-value="' + name + '" aria-selected="' + (name===libraryCategory) + '">' + name + '</button>').join('') + '</div>' +
        '<div class="panel-tools"><input id="panel-search" class="form-input" placeholder="搜索素材" value="' + esc(librarySearch) + '" aria-label="搜索素材">' +
        '<button type="button" class="button" data-action="library-upload" title="上传到素材库">' + icon('upload') + '上传</button></div><div class="asset-grid" id="panel-grid"></div>';
    } else if (panelKind==='history') {
      body = '<div class="panel-tools"><input id="panel-search" class="form-input" placeholder="搜索提示词或名称" value="' + esc(historySearch) + '" aria-label="搜索历史"></div>' +
        '<p class="item-note panel-hint">点击定位到画布上的结果，拖出来会变成新的参考节点。</p><div class="asset-grid" id="panel-grid"></div>';
    } else {
      body = '<div class="template-list"><div class="template-card"><div class="template-art" aria-hidden="true">' + icon('network') + '</div><div><strong>雨夜信使</strong>' +
        '<p class="item-note">角色参考 + 场景参考 → 图片生成 → 结果预览。载入后接在当前内容下方，可撤销。</p>' +
        '<button type="button" class="button" data-action="template-load" data-value="demo">' + icon('plus') + '载入画布</button></div></div>' +
        '<div class="template-card"><div class="template-art" aria-hidden="true">' + icon('layers') + '</div><div><strong>画风迁移流程</strong>' +
        '<p class="item-note">角色原图 → 图层组 → 比例调整 → 平涂设计图 → 生图 → 定稿</p>' +
        '<button type="button" class="button" data-action="flow-new">' + icon('plus') + '创建空流程</button></div></div></div>';
    }
    sidePanel.innerHTML = head + '<div class="panel-body">' + body + '</div>';
    renderAssetGrid();
  }

  function togglePanel(kind) {
    closePopover();
    const switching = panelKind && panelKind!==kind;
    panelKind = panelKind===kind ? null : kind;
    libraryPickFor = null;
    renderPanel();
    if (switching) springIn($('.panel-body',sidePanel),{y:24});
    if (panelKind) springTiles(sidePanel);
    if (panelKind==='library' || panelKind==='history') loadPanelData();
  }

  async function nodeFromAsset(asset,{point,connect,select=true} = {}) {
    const dataUrl = await assetDataUrl(asset);
    const image = await R.resolveReference({dataUrl,name:asset.name || '素材'});
    checkpoint();
    const spot = point || freeSpot();
    const node = G.addNode(state,'reference',{...image,name:(asset.name || image.name || '素材').replace(/\.[^.]+$/,'') || '素材',x:spot.x,y:spot.y});
    if (connect && lookup(connect.id)) {
      try { G.connect(state,node.id,connect.id,connect.role); } catch (error) { report(error); }
    }
    if (select) setSelection('node',node.id);
    else renderGraph();
    persistNow();
    return node;
  }

  async function saveToLibrary(node,category) {
    if (!hasFn(R.library,'add')) return toast('需要更新内核后才能使用素材库');
    await R.library.add({name:node.name,category,dataUrl:node.dataUrl});
    toast('已存到素材库 · ' + category);
    if (panelKind==='library') loadPanelData();
  }

  async function addLibraryFiles(files) {
    if (!hasFn(R.library,'add')) return toast('需要更新内核后才能使用素材库');
    const category = libraryCategory==='全部' ? '其他' : libraryCategory;
    let count = 0;
    for (const file of files) {
      try {
        const image = await R.readReference(file);
        await R.library.add({name:image.name.replace(/\.[^.]+$/,'') || '素材',category,dataUrl:image.dataUrl});
        count++;
      } catch (error) { report(error); }
    }
    if (count) toast('已上传 ' + count + ' 个素材到「' + category + '」');
    loadPanelData();
  }

  async function loadTemplate() {
    const config = JSON.parse($('#canvas-demo').textContent);
    const bounds = graphBounds();
    const origin = bounds ? {x:bounds.x,y:bounds.y + bounds.h + 140} : {x:0,y:0};
    checkpoint();
    const target = await imageSeed(config,{origin,flag:true});
    setSelection(target.kind,target.id);
    fit();
    persistNow();
    toast('已载入「' + config.title + '」');
  }

  /* IMAGE_TOOLS_UI */

  /* RESTYLE_FLOW_UI */

  // ---- right-hand Agent panel: the agent only proposes, "应用" does the editing ----
  const agentSuggestions = [
    ['看看下一步做什么','spark','请看一下当前画布内容，帮我判断最清晰的下一步创作方向。'],
    ['找点视觉灵感','style','请基于这个项目，帮我发散几个有潜力的视觉方向。'],
  ];
  const actionTitles = {'create-text':'新建文本节点','create-generate':'新建图片生成节点','create-agent':'新建 Agent 节点','create-restyle':'新建画风迁移节点',
    connect:'连线',disconnect:'断开连线','set-prompt':'修改提示词','set-params':'修改参数','set-text':'修改文字',move:'移动节点',arrange:'排版',focus:'定位节点',
    delete:'删除节点','run-generate':'生成图片','run-vision':'识别图像','run-agent':'运行 Agent 节点'};
  const actionIcons = {'create-text':'document','create-generate':'image','create-agent':'network','create-restyle':'swap',connect:'link',disconnect:'link',
    'set-prompt':'edit','set-params':'fit','set-text':'edit',move:'fit',arrange:'fit',focus:'fit',delete:'trash','run-generate':'spark','run-vision':'scan','run-agent':'spark'};
  const arrangeNames = {left:'左对齐',top:'顶对齐',row:'横向等距',column:'纵向等距'};

  function agentContextNodes() {
    if (groupSel.size>1) return [...groupSel].map((id) => lookup(id)).filter(Boolean);
    const node = selected?.kind==='node' ? lookup(selected.id) : null;
    return node ? [node] : [];
  }

  function agentContextNode() {
    return agentContextNodes()[0] || null;
  }

  // 消息里 @ 到的节点（名字长的先匹配，避免「生图」吞掉「生图 5」）。
  function mentionedNodes(text) {
    const found = [];
    let rest = String(text || '');
    for (const node of [...state.nodes].sort((a,b) => b.name.length-a.name.length)) {
      const tag = '@' + node.name;
      if (!rest.includes(tag)) continue;
      found.push(node);
      rest = rest.split(tag).join(' ');
    }
    return found;
  }

  // 有图的节点用缩略图，没图的用类型图标。
  function nodeMark(node,className='node-thumb') {
    return canSeeImage(node) ? '<img class="' + className + '" alt="" data-image-node="' + esc(node.id) + '" draggable="false">' : icon(nodeIcon(node));
  }

  function nodeIcon(node) {
    return node.type==='text' ? 'document' : node.type==='agent' ? 'network' : node.type==='vision' ? 'scan' : node.type==='generate' ? 'spark' : 'image';
  }

  function renderAgentContext() {
    const box = $('#agent-context');
    if (!box || !agentOpen || !state) return;
    const nodes = agentContextNodes();
    const shown = nodes.slice(0,8);
    box.innerHTML = shown.map((node) => {
      const off = agentContextOff.has(node.id);
      return '<span class="ctx-chip' + (off ? ' off' : '') + '"><button type="button" class="ctx-main" data-action="agent-mention-chip" data-id="' + esc(node.id) +
        '" title="在输入框里 @' + esc(node.name) + '">' + nodeMark(node,'ctx-thumb') + '<span>' + esc(node.name) + '</span></button>' +
        '<button type="button" class="ctx-x" data-action="agent-context" data-id="' + esc(node.id) + '" aria-pressed="' + (!off) + '" aria-label="' + (off ? '重新附上' : '不附上') + '「' + esc(node.name) + '」" title="' +
        (off ? '重新发给 Agent' : '这次不发给 Agent') + '">' + icon(off ? 'plus' : 'close') + '</button></span>';
    }).join('') + (nodes.length>shown.length ? '<span class="ctx-more">+' + (nodes.length-shown.length) + '</span>' : '');
    loadCardImages(box);
  }

  function insertChatMention(node,range) {
    const field = $('#agent-input');
    if (!field || !node) return;
    const start = range?.start ?? field.selectionStart ?? field.value.length;
    const end = range?.end ?? field.selectionEnd ?? field.value.length;
    const before = field.value.slice(0,start);
    const prefix = before && !/[\s\p{P}]$/u.test(before) ? ' ' : '';
    field.setRangeText(prefix + '@' + node.name + ' ',start,end,'end');
    if (currentMenu?.kind==='chat-mention') closePopover();
    field.focus();
  }

  // 侧栏输入 @：选中的节点排前面，其余画布节点按名字筛。
  function chatMentionOptions(field) {
    const end = field.selectionStart;
    const text = field.value.slice(0,end);
    const start = text.lastIndexOf('@');
    if (start<0 || /[\n,，。:：]/.test(text.slice(start+1)) || /[A-Za-z0-9_.+%@-]/.test(text[start-1] || '')) {
      if (currentMenu?.kind==='chat-mention') closePopover();
      return;
    }
    const term = text.slice(start+1).trim().toLowerCase();
    // 画布上有选中（含多选）时只列选中的节点；什么都没选时才列整张画布。
    const context = agentContextNodes();
    const pool = context.length ? context : state.nodes;
    const possible = pool.filter((node) => node.name.toLowerCase().includes(term)).slice(0,12);
    if (!possible.length) { if (currentMenu?.kind==='chat-mention') closePopover(); return; }
    placeMenu(field,'<div class="menu-title">' + (context.length ? '提及选中的节点（' + context.length + '）' : '提及画布节点') + '</div>' +
      possible.map((node) => '<button type="button" role="menuitem" class="menu-item mention-item" data-action="choose-chat-mention" data-id="' + esc(node.id) +
        '" data-value="" aria-current="false">' + nodeMark(node,'mention-thumb') + '<span class="mention-name">@' + esc(node.name) + '</span>' +
        '<small class="menu-hint">' + esc(typeInfo[node.type]?.[0] || '') + '</small></button>').join(''),
      {kind:'chat-mention',field,start,end,up:true});
    loadCardImages(popover);
  }

  function actionCard(action,messageIndex,index) {
    const message = agentMessages[messageIndex];
    const nameOf = (value) => { const node = lookup(agentRefId(message,value)); return node ? node.name : String(value || ''); };
    const target = action.name || (action.nodeId ? nameOf(action.nodeId) : action.sourceId ? nameOf(action.sourceId) + ' → ' + nameOf(action.targetId) : '');
    const detail = action.type==='arrange' ? (arrangeNames[action.mode] || action.mode) + ' · ' + (action.nodeIds || []).map(nameOf).join('、') :
      action.type==='set-params' ? [action.ratio,action.resolution,action.count && action.count + ' 张'].filter(Boolean).join(' · ') :
      action.type==='connect' && action.role ? '角色：' + action.role :
      action.text || action.prompt || action.instruction || '';
    const ids = ' data-msg="' + messageIndex + '" data-index="' + index + '"';
    let control;
    if (action.state==='done') control = '<span class="aa-state">已执行</span>';
    else if (action.state==='undone') control = '<span class="aa-state">已撤销</span>';
    else if (action.state==='failed') control = '<span class="aa-state failed" title="' + esc(action.error || '') + '">失败</span>';
    else if (costlyAgentActions.has(action.type)) {
      const node = lookup(agentRefId(message,action.nodeId));
      const label = action.type==='delete' ? '确认删除' : action.type==='run-generate' ? '调用 ' + (node?.type==='generate' ? variantsOf(node) : 1) + ' 次' :
        action.type==='run-vision' ? '调用 1 次' : '运行（' + agentProviderName(node || {}) + '）';
      control = '<button type="button" class="aa-apply' + (action.type==='delete' ? ' danger' : ' costly') + '" data-action="agent-confirm"' + ids + '>' + label + '</button>';
    } else control = '<button type="button" class="aa-apply" data-action="agent-apply"' + ids + '>应用</button>';
    return '<div class="agent-action' + (action.state==='failed' ? ' is-failed' : '') + '"><span class="aa-icon">' + icon(actionIcons[action.type] || 'edit') + '</span>' +
      '<div class="aa-text"><strong>' + esc(actionTitles[action.type] || '动作') + (target ? ' · ' + esc(target) : '') + '</strong><small>' +
        esc(action.state==='failed' ? action.error || '' : String(detail).slice(0,90)) + '</small></div>' + control + '</div>';
  }

  function agentSummary(message,index) {
    const done = message.actions.filter((action) => action.state==='done' && !costlyAgentActions.has(action.type)).length;
    const waiting = message.actions.filter((action) => action.state==='pending' && costlyAgentActions.has(action.type)).length;
    if (!done && !waiting) return '';
    return '<div class="agent-summary">' + (done ? '已执行 ' + done + ' 步' : '') + (done && waiting ? '，' : '') + (waiting ? waiting + ' 项等你确认' : '') +
      (message.undo ? '<button type="button" class="aa-undo" data-action="agent-undo" data-msg="' + index + '">撤销</button>' : '') + '</div>';
  }

  function renderAgentTools() {
    const tools = $('#agent-tools');
    if (!tools) return;
    tools.innerHTML = '<button type="button" class="agent-pill" data-action="chat-model-menu" aria-haspopup="menu" title="Agent 模型">' + esc(agentModelLabel(chatSettings)) + icon('chevron') + '</button>' +
      '<button type="button" class="agent-pill" data-action="chat-effort-menu" aria-haspopup="menu" title="推理强度">' + esc(agentEffortLabel(chatSettings)) + icon('chevron') + '</button>' +
      '<button type="button" class="agent-pill toggle-pill' + (chatSettings.auto ? ' on' : '') + '" data-action="agent-auto" aria-pressed="' + chatSettings.auto + '" title="打开后，建节点、连线、改参数、排版直接执行；删除和生成仍要你确认"><i class="dot"></i>自动执行</button>';
    const hint = $('.agent-hint');
    if (hint) hint.textContent = chatSettings.auto ? '编辑直接执行，生图和删除先确认' : '每条建议点「应用」才执行';
  }

  // 回复里只认 **加粗**，先转义再替换，其他标记按原文显示。
  function agentReplyHtml(text) {
    return esc(text).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
  }

  function renderAgent() {
    const app = $('#app');
    agentPanel.hidden = !agentOpen;
    app.classList.toggle('agent-open',agentOpen);
    agentPanel.classList.toggle('is-full',agentFull);
    $('#agent-toggle').setAttribute('aria-pressed',String(agentOpen));
    const fullButton = $('[data-action="agent-full"]');
    fullButton.setAttribute('aria-pressed',String(agentFull));
    if (!agentOpen) return;
    renderAgentTools();
    loadAgentCatalog();
    const body = $('#agent-body');
    if (!agentMessages.length && !agentChatRun) {
      body.innerHTML = '<div class="agent-welcome"><h2>今天一起创作点什么？</h2><p class="item-note">Agent 能读懂画布，直接替你建节点、连线、改提示词和排版；生图、识别和删除会先让你确认。</p>' +
        agentSuggestions.map(([title,mark,text]) => '<button type="button" class="suggest-card" data-action="agent-suggest" data-value="' + esc(text) + '">' + icon(mark) +
          '<span><strong>' + title + '</strong><small>' + esc(text) + '</small></span>' + icon('arrow') + '</button>').join('') + '</div>';
    } else {
      body.innerHTML = agentMessages.map((message,index) => message.role==='user' ?
        '<div class="msg user"><p>' + esc(message.text) + '</p></div>' :
        '<div class="msg bot' + (message.error ? ' error' : '') + '"><p>' + agentReplyHtml(message.text || (message.actions?.length ? '我准备了这些建议：' : '（没有内容）')) + '</p>' +
          (message.actions?.length ? agentSummary(message,index) : '') +
          (message.actions || []).map((action,actionIndex) => actionCard(action,index,actionIndex)).join('') + '</div>').join('') +
        (agentChatRun ? '<div class="msg bot pending"><p>正在思考…</p></div>' : '');
      body.scrollTop = body.scrollHeight;
    }
    renderAgentContext();
    const send = $('#agent-send');
    send.innerHTML = icon(agentChatRun ? 'stop' : 'arrowup');
    send.setAttribute('aria-label',agentChatRun ? '取消' : '发送');
    send.dataset.running = String(Boolean(agentChatRun));
    $('#agent-title').textContent = agentMessages.length ? (agentMessages.find((message) => message.role==='user')?.text.slice(0,14) || '对话') : '新对话';
  }

  function setAgent(open) {
    agentOpen = open;
    try { localStorage.setItem('canvas-agent-open',open ? '1' : '0'); } catch { /* storage may be unavailable */ }
    renderAgent();
    relayout();
  }

  // 发给侧栏 Agent 的画布上下文：选中（多选）且没关掉的节点 + 这条消息里 @ 到的节点，都算「重点节点」并附图。
  async function canvasContext(text='') {
    const focus = [...agentContextNodes().filter((node) => !agentContextOff.has(node.id)),...mentionedNodes(text)];
    const ids = [...new Set(focus.map((node) => node.id))];
    const references = [];
    for (const id of ids) {
      const node = lookup(id);
      if (references.length>=8 || !canSeeImage(node)) continue;
      try { references.push({name:node.name,dataUrl:await shrinkImage(node.dataUrl,768)}); }
      catch { /* 读不出的图跳过 */ }
    }
    return {
      canvas:{
        selected:ids,
        nodes:state.nodes.slice(0,120).map((item) => agentNodeSummary(item,true)),
        edges:state.edges.slice(0,400).map(({source,target,role}) => ({source,target,role:String(role || '')})),
      },
      references,
    };
  }

  // Prefers the kernel's R.agentChat; until it exists the same request goes straight to /agent-chat.
  async function callAgentChat(payload,options) {
    if (hasFn(R,'agentChat')) return R.agentChat(payload,options);
    if (!localGenerationEndpoint) throw new Error('请在本机预览中使用 Agent（需要更新内核后才能连接其他端点）。');
    const response = await fetch(new URL('/agent-chat',location.origin),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:options.signal});
    let data = {};
    try { data = await response.json(); } catch { /* handled below */ }
    if (!response.ok) throw new Error(data.error || 'Agent 暂时无法回答（' + response.status + '）');
    return data;
  }

  async function agentSend(text) {
    const content = String(text || '').trim();
    if (!content || agentChatRun || !state) return;
    agentMessages.push({role:'user',text:content});
    const controller = new AbortController();
    agentChatRun = {controller};
    $('#agent-input').value = '';
    renderAgent();
    try {
      const payload = {
        messages:agentMessages.slice(-40).map(({role,text:value}) => ({role,text:String(value || '').slice(0,4000)})).filter((message) => message.text),
        ...await canvasContext(content),
        model:chatSettings.agentModel || '',effort:chatSettings.agentEffort || '',
      };
      const result = await callAgentChat(payload,{signal:controller.signal});
      if (controller.signal.aborted) return;
      const message = {role:'assistant',text:String(result?.text || ''),refs:{},actions:(Array.isArray(result?.actions) ? result.actions : []).map((item) => ({...item,state:'pending'}))};
      agentMessages.push(message);
      // 自动执行：不花调用次数的动作直接执行（合成一步撤销）；删除和运行留给用户确认。
      if (chatSettings.auto && message.actions.length) runAgentActions(message,message.actions.map((_item,index) => index));
    } catch (error) {
      agentMessages.push({role:'assistant',text:controller.signal.aborted ? '已取消。' : (error.message || 'Agent 出错，请重试。'),error:!controller.signal.aborted});
    } finally {
      agentChatRun = null;
      renderAgent();
    }
  }

  // ---- 侧栏 Agent 动作执行器 ----
  const costlyAgentActions = new Set(['delete','run-generate','run-vision','run-agent']);

  // Agent 常把连线用途写成一句说明（如「角色：动作与表情说明」）。参考图连生图只认四种用途（只用于连到生图节点）：
  // 原样合法就用原样；否则取说明里最先出现的「角色 / 画风 / 构图 / 动作」（或近义词）；都没有就用默认的角色参考。
  function agentRole(role) {
    const text = String(role || '').trim();
    if (!text) return undefined;
    if (G.roles.includes(text)) return text;
    const hits = G.roles.map((name) => ({name,at:text.indexOf(name.slice(0,2))})).filter((hit) => hit.at>=0).sort((a,b) => a.at-b.at);
    return hits[0]?.name ?? (/风格|画师|笔触|上色|光影/.test(text) ? '画风参考' : /姿势|姿态|手势|表情/.test(text) ? '动作参考' : /构图|镜头|景别|布局/.test(text) ? '构图参考' : undefined);
  }

  function agentRefId(message,value) {
    return typeof value==='string' && Object.hasOwn(message.refs || {},value) ? message.refs[value] : value;
  }

  // 只改画布数据，不发起任何调用；失败抛出中文原因。
  function mutateByAgent(message,action) {
    const need = (value,types,label='节点') => {
      const node = lookup(agentRefId(message,value));
      if (!node) throw new Error('找不到' + label + (typeof value==='string' && value.startsWith('$') ? '（' + value + ' 还没建出来）' : ''));
      if (types && !types.includes(node.type)) throw new Error('「' + node.name + '」不是' + types.map((type) => typeInfo[type]?.[0] || type).join('或') + '节点');
      return node;
    };
    const spot = () => Number.isFinite(action.x) && Number.isFinite(action.y) ? {x:action.x,y:action.y} : freeSpot();
    const created = (node) => { if (action.ref) message.refs[action.ref] = node.id; return node; };
    switch (action.type) {
      case 'create-text': { const at = spot(); return created(G.addNode(state,'text',{name:action.name,text:action.text,x:at.x,y:at.y})); }
      case 'create-agent': { const at = spot(); return created(G.addNode(state,'agent',{name:action.name,instruction:action.instruction,x:at.x,y:at.y})); }
      case 'create-restyle': { const at = spot(); return created(G.addNode(state,'restyle',{name:action.name,x:at.x,y:at.y})); }
      case 'create-generate': {
        const at = spot();
        const node = created(G.addNode(state,'generate',{name:action.name,fields:{subject:action.prompt},...(action.ratio ? {ratio:action.ratio} : {}),...(action.resolution ? {resolution:action.resolution} : {}),x:at.x,y:at.y}));
        for (const ref of action.referenceIds || []) {
          const source = lookup(agentRefId(message,ref));
          if (source && G.canConnect(state,source.id,node.id)) G.connect(state,source.id,node.id);
        }
        return node;
      }
      case 'connect': {
        const source = need(action.sourceId), target = need(action.targetId);
        // 图像识别不能直接连生图：和手动操作一样，先「输出为文本节点」（已有就复用），再由文本连过去。
        if (source.type==='vision' && !G.canConnect(state,source.id,target.id)) {
          const text = G.ensureVisionText(state,source.id);
          if (text.id!==target.id && G.canConnect(state,text.id,target.id)) {
            G.connect(state,text.id,target.id);
            return target;
          }
        }
        try { G.connect(state,source.id,target.id,target.type==='generate' ? agentRole(action.role) : action.role || undefined); }
        catch (error) { throw new Error('「' + source.name + '」不能连到「' + target.name + '」：' + error.message); }
        return target;
      }
      case 'disconnect': {
        const source = need(action.sourceId), target = need(action.targetId);
        const edges = state.edges.filter((edge) => edge.source===source.id && edge.target===target.id);
        if (!edges.length) throw new Error('这两个节点之间没有连线');
        for (const edge of edges) G.removeEdge(state,edge.id);
        return target;
      }
      case 'set-prompt': {
        const node = need(action.nodeId,['generate','agent','text']);
        if (node.type==='generate') node.fields.subject = action.prompt;
        else if (node.type==='agent') node.instruction = action.prompt;
        else node.text = action.prompt;
        return node;
      }
      case 'set-text': { const node = need(action.nodeId,['text']); node.text = action.text; return node; }
      case 'set-params': {
        const node = need(action.nodeId,['generate']);
        if (action.ratio && action.ratio!=='custom') node.ratio = action.ratio;
        if (action.resolution) node.resolution = action.resolution;
        if (Number.isInteger(action.count)) node.variants = Math.max(1,Math.min(4,action.count));
        return node;
      }
      case 'move': { const node = need(action.nodeId); node.x = action.x; node.y = action.y; return node; }
      case 'arrange': {
        const nodes = [...new Set((action.nodeIds || []).map((value) => need(value)))];
        alignNodes(nodes,action.mode);
        return nodes[0];
      }
      case 'focus': return need(action.nodeId);
      default: throw new Error('暂不支持这种动作');
    }
  }

  function runAgentActions(message,indexes) {
    const free = indexes.filter((index) => message.actions[index]?.state==='pending' && !costlyAgentActions.has(message.actions[index].type));
    if (!free.length) return renderAgent();
    let last = null, done = 0;
    step(() => {
      for (const index of free) {
        const action = message.actions[index];
        try {
          last = mutateByAgent(message,action) || last;
          action.state = 'done';
          done++;
        } catch (error) {
          action.state = 'failed';
          action.error = error.message || '执行失败';
        }
      }
    });
    message.undo = done ? JSON.stringify(G.snapshotGraph(state)) : '';
    renderGraph();
    if (last && lookup(last.id)) { setSelection('node',last.id); reveal(last); }
    else renderBar();
    renderAgent();
  }

  function applyAgentAction(messageIndex,index) {
    const message = agentMessages[messageIndex];
    if (!message?.actions?.[index] || !state) return;
    message.refs ||= {};
    runAgentActions(message,[index]);
    const action = message.actions[index];
    if (action.state==='done') toast('已应用：' + (actionTitles[action.type] || '动作') + '（⌘Z 可撤销）');
    else if (action.state==='failed') toast('没能执行：' + action.error);
  }

  // 删除和运行：用户在卡片上点确认后才执行。
  async function confirmAgentAction(messageIndex,index) {
    const message = agentMessages[messageIndex];
    const action = message?.actions?.[index];
    if (!action || action.state!=='pending' || !costlyAgentActions.has(action.type)) return;
    const node = lookup(agentRefId(message,action.nodeId));
    const fail = (text) => { action.state = 'failed'; action.error = text; renderAgent(); };
    if (!node) return fail('找不到节点');
    action.state = 'done';
    renderAgent();
    if (action.type==='delete') return removeNode(node);
    setSelection('node',node.id);
    reveal(node);
    if (action.type==='run-generate') { if (node.type!=='generate') return fail('不是图片生成节点'); return generate(node); }
    if (action.type==='run-vision') { if (node.type!=='vision') return fail('不是图像识别节点'); return describeNode(node); }
    if (action.type==='run-agent') { if (node.type!=='agent') return fail('不是 Agent 节点'); return runCanvasAgent(node); }
  }

  function undoAgentMessage(messageIndex) {
    const message = agentMessages[messageIndex];
    if (!message?.undo) return;
    if (JSON.stringify(G.snapshotGraph(state))!==message.undo) return toast('画布在这之后又改过，请用 ⌘Z 逐步撤销');
    applyHistory(-1);
    message.undo = '';
    for (const action of message.actions) if (action.state==='done' && !costlyAgentActions.has(action.type)) action.state = 'undone';
    renderAgent();
  }

  // The panel column changes the canvas width: keep the view centre where it was.
  function relayout() {
    if (!state) return;
    closePopover();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w && h && (w!==lastSize.w || h!==lastSize.h)) {
      state.view.x += (w-lastSize.w)/2;
      state.view.y += (h-lastSize.h)/2;
      lastSize = {w,h};
    }
    showView();
    renderBar();
  }

  document.addEventListener('click',(event) => {
    const drop = ['wire-new','port-menu'].includes(currentMenu?.kind) ? currentMenu.drop : null;
    if (drop && event.detail && !popover.contains(event.target) && event.timeStamp-drop.time < 300 &&
        Math.hypot(event.clientX-drop.x,event.clientY-drop.y)<2) return;
    const control = event.target.closest('[data-action]');
    if (!control) { if (!popover.contains(event.target) && !event.target.closest('#camera-preview')) closePopover(); return; }
    action(event,control).catch(report);
  });

  document.addEventListener('change',(event) => {
    if (event.target?.id!=='auto-retry') return;
    try { localStorage.setItem(autoRetryKey,event.target.checked ? '1' : '0'); } catch { /* storage is optional */ }
    toast(event.target.checked ? '已打开失败自动重试' : '已关闭失败自动重试');
  });

  document.addEventListener('submit',(event) => {
    const form = event.target;
    if (!['name-form','endpoint-form','canvas-form','agent-form'].includes(form.id)) return;
    event.preventDefault();
    if (form.id==='agent-form') {
      if (agentChatRun) { agentChatRun.controller.abort(); return; }
      agentSend($('#agent-input').value);
      return;
    }
    if (form.id==='name-form') {
      if (!lookup(form.dataset.id)) { dialog.close(); return; }
      step(() => G.renameNode(state,form.dataset.id,$('#node-name').value));
      renderGraph();
      renderBar();
    } else if (form.id==='canvas-form') {
      const title = $('#canvas-title').value.trim();
      if (!title) return;
      step(() => { state.title = title; });
      $('#project-name').textContent = title;
    } else {
      const value = $('#endpoint').value.trim();
      if (value && !/^https?:\/\//i.test(value)) { toast('请输入 HTTP 或 HTTPS 端点'); return; }
      endpoint = value;
      updateMode();
      renderGraph();
      renderBar();
    }
    dialog.close();
    persist();
  });

  function updateMode() {
    $('#mode-label').textContent = endpoint ? '自定义端点' : localGenerationEndpoint ? '本机生图' : '离线编排';
    if (state) renderBar();
  }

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
      for (const edited of editingCards) {
        if (lookup(edited.id)!==edited) continue;
        const view = renderedCards.get(edited.id);
        if (!view) continue;
        if (edited.type==='text') {
          const preview = $('.note-preview',view.element);
          if (preview) { preview.innerHTML = notePreview(edited); syncFade(preview); }
        } else if (edited.type==='agent') {
          $('.agent-instruction',view.element).innerHTML = agentInstruction(edited);
        } else if (edited.type==='generate') {
        }
        view.key = nodeVisualKey(edited);
      }
      editingCards.clear();
    });
  }

  document.addEventListener('input',(event) => {
    const control = event.target;
    if (!(control instanceof Element) || !state) return;
    if (control.id==='node-search') { $('#search-results').innerHTML = searchResults(control.value); return; }
    if (control.id==='panel-search') {
      if (panelKind==='library') librarySearch = control.value; else historySearch = control.value;
      renderAssetGrid();
      return;
    }
    if (control.dataset.rl) return onRelightInput(control);
    if (control.dataset.split) return onSplitInput(control);
    if (control.dataset.adjust) return;
    if (control.dataset.le) {
      const ed = layerEditor;
      const node = lookup(ed?.nodeId);
      if (!ed || !node) return;
      const output = control.parentElement?.querySelector?.('output');
      if (control.dataset.le==='radius') { ed.radius = Number(control.value); if (output) output.textContent = control.value; }
      else if (control.dataset.le==='tol') { ed.wand.tol = Number(control.value); if (output) output.textContent = control.value; }
      else if (control.dataset.le==='contiguous') ed.wand.contiguous = control.checked;
      else if (control.dataset.le==='instant') ed.wand.instant = control.checked;
      else if (control.dataset.le==='merge' && control.value) { const part = partByIndex(node,ed.active); if (part) removePart(node,part.id,control.value).catch(report); }
      return;
    }
    if (control.dataset.leNofill) {
      const ed = layerEditor;
      if (!ed) return;
      pushEditorUndo(ed);
      if (control.checked) ed.noFill.add(control.dataset.leNofill); else ed.noFill.delete(control.dataset.leNofill);
      renderEditor();
      return;
    }
    if (control.dataset.processing) {
      const target = lookup(currentMenu?.id);
      if (!['processing','provider'].includes(currentMenu?.kind) || target?.type!=='generate') return;
      const key = control.dataset.processing;
      checkpoint('processing:' + target.id + ':' + key);
      const next = control.type==='checkbox' ? control.checked : Number(control.value);
      target.processing[key] = next;
      if (key==='colorCorrection') for (const slider of popover.querySelectorAll('input[type="range"]')) slider.disabled = !next;
      const display = popover.querySelector('[data-correction-value="' + key + '"]');
      if (display) display.value = correctionValue(next);
      persist();
      return;
    }
    if (control.dataset.agentId) {
      const target = lookup(control.dataset.agentId);
      if (target?.type==='agent') {
        checkpoint('agent:' + target.id);
        target.instruction = control.value;
        queueInputPreview(target);
        persist();
      }
      return;
    }
    if (control.dataset.noteId) {
      const target = lookup(control.dataset.noteId);
      if (target?.type==='text') {
        checkpoint('note:' + target.id);
        target.text = control.value;
        queueInputPreview(target);
        persist();
      }
      return;
    }
    if (!control.dataset.id) return;
    const target = lookup(control.dataset.id);
    if (!target) return;
    if (control.dataset.field) {
      checkpoint('field:' + target.id + ':' + control.dataset.field);
      target.fields[control.dataset.field] = control.value;
      if (control.dataset.field==='subject') mentionOptions(control,target);
      queueInputPreview(target);
    } else if (control.dataset.setting) {
      checkpoint('setting:' + target.id + ':' + control.dataset.setting);
      target[control.dataset.setting] = control.value;
      const out = $('.inspector-size',popover);
      if (out) out.textContent = sizeText(target);
    } else return;
    persist();
  });

  dialog.addEventListener('change',(event) => {
    const setting = event.target.dataset.agentSetting;
    if (!['agentModel','agentEffort'].includes(setting)) return;
    const node = lookup($('[data-agent-id]',dialog)?.dataset.agentId);
    if (node?.type!=='agent') return;
    checkpoint();
    node[setting] = event.target.value;
    if (setting==='agentModel' && !effectiveAgentModel(node)?.efforts.includes(node.agentEffort)) node.agentEffort = '';
    if (setting==='agentModel') refreshAgentPicker();
    renderGraph();
    persist();
  });

  dialog.addEventListener('close',() => {
    if (state) renderGraph();
  });

  // Leaving a field ends its typing step; the next edit there is a new undo step.
  details.addEventListener('focusout',() => history.seal());
  dialog.addEventListener('focusout',() => history.seal());
  // A text node edited on the card stops editing when it loses focus.
  nodesLayer.addEventListener('focusout',(event) => {
    const target = event.target;
    if (!(target instanceof Element) || !target.matches('textarea[data-note-id]')) return;
    setTimeout(() => {
      if (editingNote && !(document.activeElement instanceof Element && document.activeElement.matches('textarea[data-note-id]'))) endNoteEdit();
    },0);
  });

  $('#agent-input').addEventListener('input',(event) => { if (state) chatMentionOptions(event.target); });
  $('#agent-input').addEventListener('keydown',(event) => {
    if (currentMenu?.kind==='chat-mention' && ['Enter','Tab'].includes(event.key) && !event.isComposing && event.keyCode!==229) {
      event.preventDefault();
      $('[data-action="choose-chat-mention"]',popover)?.click();
      return;
    }
    if (event.key==='Enter' && !event.shiftKey && !event.isComposing && event.keyCode!==229) {
      event.preventDefault();
      if (!agentChatRun) agentSend($('#agent-input').value);
    }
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

  // F4: Esc while dragging a node or panning puts everything back where it was.
  function cancelDrag() {
    const current = drag;
    if (!current) return;
    if (current.kind==='move') {
      const node = lookup(current.id);
      if (node && current.moved) {
        for (const item of current.group || [{id:node.id,...current.initial}]) {
          const member = lookup(item.id);
          if (member) { member.x = item.x; member.y = item.y; }
        }
        history.discard();
        if (current.group) { current.moved = false; endPointer({pointerId:current.pointer},true); renderGraph(); return; }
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

  // Agent 填空栏：⌘↩ / Ctrl↩ 运行。
  document.addEventListener('keydown',(event) => {
    if (event.key!=='Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
    const field = event.target instanceof Element ? event.target.closest('textarea[data-agent-id]') : null;
    if (!field || !details.contains(field)) return;
    event.preventDefault();
    runCanvasAgent(lookup(field.dataset.agentId)).catch(report);
  });

  document.addEventListener('keydown',(event) => {
    // F3: keys that belong to an IME composition (confirming or cancelling a candidate) are not shortcuts.
    if (event.isComposing || event.keyCode===229) return;
    if (!state) return;
    // 编辑舞台打开时，键盘全部交给它（图层视图 / 蒙版编辑器），画布快捷键暂停。
    if (editorOpen()) { editorKeydown(event); return; }
    if (event.key==='Escape') {
      // F4: an open dialog owns Esc.
      if (dialog.open) return;
      if (drag) cancelDrag();
      else if (!popover.hidden) dismissMenu();
      else if (layerSplit) exitSplit();
      else if (refPick || focusEdit) exitMode();
      else if (editingNote) endNoteEdit();
      else if (groupSel.size) setSelection(null,null);
      else if (relightCard()) closeRelightPanel(true);
      else if (libraryPickFor) { libraryPickFor = null; renderPanel(); }
      else if (agentFull) { agentFull = false; renderAgent(); }
      return;
    }
    if (currentMenu?.kind==='mention' && event.key==='Enter' && event.target===currentMenu.field && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $('[data-action="choose-mention"]',popover)?.click();
      return;
    }
    if (currentMenu?.kind==='search' && event.key==='Enter' && event.target.id==='node-search') {
      event.preventDefault();
      $('#search-results [data-action="goto-node"]',popover)?.click();
      return;
    }
    const undoKey = (event.metaKey || event.ctrlKey) && !event.altKey && !event.isComposing &&
      (event.key.toLowerCase()==='z' || (event.ctrlKey && !event.metaKey && event.key.toLowerCase()==='y'));
    // Text fields keep the browser's own undo history.
    // 打光检查器里的滑条 / 勾选没有自己的撤销历史：⌘Z 照样撤销画布（拖动合并为一步）。
    const relightControl = event.target instanceof Element && event.target.matches('#relight-panel input[type="range"], #relight-panel input[type="checkbox"]');
    if (undoKey && (!typing(event.target) || relightControl) && !dialog.open) {
      event.preventDefault();
      applyHistory(event.key.toLowerCase()==='y' || event.shiftKey ? 1 : -1);
      return;
    }
    // ⌘C copies the selected node (unless the user is selecting text somewhere).
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase()==='c' && !typing(event.target) && !dialog.open &&
        (selected?.kind==='node' || groupSel.size>1) && !String(getSelection())) {
      event.preventDefault();
      if (groupSel.size>1) return copyGroup([...groupSel]);
      const target = lookup(selected.id);
      if (target) copyNode(target);
      return;
    }
    if (typing(event.target) || dialog.open || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code==='Space' && !(event.target instanceof Element && event.target.closest('button'))) {
      event.preventDefault();
      spaceHeld = true;
      document.body.classList.add('pan-ready');
    } else if ((event.key==='Delete' || event.key==='Backspace') && (selected || groupSel.size>1)) {
      // F2: only when focus is on the canvas, the page body or a node card (not a button or menu).
      const focus = event.target;
      // 没有图片的卡面本身是按钮：点它选中卡片后焦点留在按钮上，也算在卡片上。
      if (!(focus===document.body || focus===document.documentElement || focus===canvas ||
          (focus instanceof Element && (focus.matches(nodeSelector) || (focus.matches(emptyMediaSelector) && focus.closest(nodeSelector)?.dataset.node===selected?.id))))) return;
      event.preventDefault();
      if (groupSel.size>1) { deleteGroup(); return; }
      if (selected.kind==='node') {
        const doomed = lookup(selected.id);
        // 打光结果在打光任务里是逐张请求的：删掉一张已失败 / 已完成的结果不会取消任务，不用确认。
        const relightMember = doomed && [...relightRuns.values()].some((run) => run.resultIds.includes(doomed.id));
        const running = doomed && (relightMember ? doomed.status==='running' :
          runIsActive(doomed.id) || (jobsInFlight.has(doomed.id) && !jobsInFlight.get(doomed.id).offline));
        if (!running) return removeNode(doomed);
        // 应用内确认：宿主（如桌面应用的内置浏览器）可能屏蔽 window.confirm 并直接返回 false。
        askConfirm('删除正在运行的节点','「' + doomed.name + '」正在运行，删除会取消当前任务。确定删除吗？','删除')
          .then((accepted) => { if (accepted) removeNode(lookup(doomed.id)); });
      } else {
        if (state.edges.some((edge) => edge.id===selected.id)) step(() => G.removeEdge(state,selected.id));
        setSelection(null,null);
        persist();
      }
    } else if (event.key==='Enter' && event.target.matches?.('.port[data-port]')) {
      // U5: keyboard users open the port menu from a focused port.
      event.preventDefault();
      openPortMenu(event.target);
    } else if (event.key==='Enter' && event.target.matches?.(nodeSelector)) {
      const target = lookup(event.target.dataset.node);
      setSelection('node',event.target.dataset.node);
      if (target?.type==='text') startNoteEdit(target);
      else if (target?.type==='layers') openLayerView(target);
      else if (target?.type==='restyle') openRestyle(target);
      else if (target?.type==='generate') focusPrompt();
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
    // 结果 / 参考节点没有图片时（等待、生成中、生成失败），整块卡面是「载入」按钮（.node-media.is-empty）：
    // 它也要能选中、拖动（拣选模式除外，保持原来的点击行为）。
    const emptyMedia = Boolean(node && !refPick && !focusEdit && event.target.closest(emptyMediaSelector));
    const touchPan = event.pointerType==='touch' && !node && !event.target.closest('[data-action],button');
    const canPan = event.button===1 || (event.button===0 && (spaceHeld || panTool || touchPan));
    if (canPan) {
      closePopover();
      const pan = {kind:'pan',point,initial:{...state.view},pointer:event.pointerId,touch:event.pointerType==='touch',travel:0};
      drag = pan;
      document.body.classList.add('is-panning');
      // 触屏：在空白处按住约 0.4 秒不动，转为框选。
      if (touchPan) setTimeout(() => {
        if (drag!==pan || pan.travel>=6 || pinch) return;
        state.view = {...pan.initial};
        showView();
        document.body.classList.remove('is-panning');
        drag = {kind:'marquee',start:pan.point,point:pan.point,pointer:pan.pointer,additive:false,base:[],hits:[],travel:0};
        navigator.vibrate?.(12);
        drawMarquee(drag);
      },400);
    } else if (portEl && node) {
      closePopover();
      const direction = portEl.dataset.port;
      drag = {kind:'wire',id:node.id,direction,start:point,point:worldPoint(point),fixed:portPoint(node,direction),pointer:event.pointerId};
      portEl.classList.add('is-source');
      drawPendingEdge();
    } else if (node && (emptyMedia || !event.target.closest('[data-action],button,textarea'))) {
      // Picking modes: the click is consumed and the selection stays on the generator.
      if (refPick && event.button===0) { event.preventDefault(); pickReference(node); return; }
      if (focusEdit && event.button===0) {
        event.preventDefault();
        if (canRepaint(node)) { exitMode(); openRepaint(node); }
        else toast('请点选一张已生成的图片');
        return;
      }
      // ⇧ / ⌘ 点卡片：加入或移出多选。
      if (event.button===0 && (event.shiftKey || event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        const ids = new Set(currentIds());
        if (ids.has(node.id)) ids.delete(node.id);
        else ids.add(node.id);
        setGroup([...ids]);
        return;
      }
      const inGroup = groupSel.has(node.id);
      if (!inGroup) setSelection('node',node.id);
      // 按下卡片会阻止浏览器默认行为，旧的文字选区不会自动清掉，之后 ⌘C 会误以为在复制文字。
      if (!typing(document.activeElement)) getSelection()?.removeAllRanges();
      // 按下即选中；原地松开仍是原来的点击（预览 / 载入），拖出 4px 才移动卡片。
      const previewClick = !inGroup && event.button===0 && (emptyMedia || Boolean(event.target.closest('[data-preview]')));
      const group = inGroup ? [...groupSel].map((id) => lookup(id)).filter(Boolean).map((item) => ({id:item.id,x:item.x,y:item.y})) : null;
      drag = {kind:'move',id:node.id,point,initial:{x:node.x,y:node.y},pointer:event.pointerId,previewClick,group};
      // 触屏在可滚动的文字区上下滑动：滚文字，不拖动卡片或画布。
      const scroller = event.pointerType==='touch' ? event.target.closest('.note-scroll') : null;
      if (scroller && scroller.scrollHeight>scroller.clientHeight+1) { drag.scroller = scroller; drag.top = scroller.scrollTop; }
      if (previewClick) return;
    } else if (!node && !event.target.closest('[data-action],button')) {
      if (refPick || focusEdit) return;
      if (event.button!==0) { setSelection(null,null); return; }
      // 鼠标在空白处按下拖动：框选。原地松开仍是清空选择。
      closePopover();
      if (typing(document.activeElement)) document.activeElement.blur();
      const additive = event.shiftKey || event.metaKey || event.ctrlKey;
      drag = {kind:'marquee',start:point,point,pointer:event.pointerId,additive,base:additive ? currentIds() : [],hits:[],travel:0};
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
    } else if (drag.kind==='marquee') {
      drag.point = point;
      drag.travel = Math.max(drag.travel,Math.hypot(point.x-drag.start.x,point.y-drag.start.y));
      if (drag.travel>=4) drawMarquee(drag);
    } else {
      const dx = point.x-drag.point.x, dy = point.y-drag.point.y;
      if (drag.kind==='pan') {
        state.view.x = drag.initial.x+dx;
        state.view.y = drag.initial.y+dy;
        drag.travel = Math.max(drag.travel,Math.hypot(dx,dy));
        showView(true);
      } else if (drag.scroller) {
        drag.scroller.scrollTop = drag.top - dy/state.view.scale;
      } else if (Math.abs(dx)+Math.abs(dy)>2 || drag.moved) {
        const node = lookup(drag.id);
        const element = node && renderedCards.get(node.id)?.element;
        // K3: the node was deleted (or undone) mid-drag.
        if (!element) return endPointer({pointerId:drag.pointer},true);
        if (!drag.moved) checkpoint();
        drag.moved = true;
        for (const item of drag.group || [{id:node.id,...drag.initial}]) {
          const member = lookup(item.id);
          const card = member && renderedCards.get(member.id)?.element;
          if (!card) continue;
          member.x = item.x+dx/state.view.scale;
          member.y = item.y+dy/state.view.scale;
          if (snapGrid) {
            member.x = Math.round(member.x/gridStep)*gridStep;
            member.y = Math.round(member.y/gridStep)*gridStep;
          }
          card.style.left = member.x+'px';
          card.style.top = member.y+'px';
          for (const edge of incidentEdges.get(member.id) || []) positionEdge(edge);
          moveMiniMark(member);
        }
        if (selected?.id===node.id) positionBar();
        if (drag.group) positionGroupBar();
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
    const point = localPoint(event.clientX,event.clientY);
    // A click (not a drag) on a ⊕ port opens its menu.
    if (Math.hypot(point.x-wire.start.x,point.y-wire.start.y) < 6) {
      const portEl = hit?.closest('.port[data-port]');
      if (portEl) openPortMenu(portEl,event);
      return;
    }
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
        } else if (finished.kind==='marquee') {
          marqueeEl?.remove();
          marqueeEl = null;
          if (cancelled) renderGraph();
          else if (finished.travel<4) { if (finished.additive) renderGraph(); else setSelection(null,null); }
          else setGroup(finished.additive ? [...finished.base,...finished.hits] : finished.hits);
        } else if (finished.kind==='move' && finished.group && !finished.moved && !cancelled) {
          // 点了多选里的某一张而没拖动：只选这一张。
          setSelection('node',finished.id);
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
    // 没有图片的卡面（.node-media.is-empty）虽是按钮，右键仍打开节点菜单（可删除）。
    if (!state || event.target.closest('.edge-label,[data-action]:not(' + emptyMediaSelector + ')') ) return;
    event.preventDefault();
    const card = event.target.closest(nodeSelector);
    if (!card) return openCanvasMenu({x:event.clientX,y:event.clientY});
    const node = lookup(card.dataset.node);
    if (!node) return;
    setSelection('node',node.id);
    openNodeMenu(node,{x:event.clientX,y:event.clientY});
  });

  canvas.addEventListener('dblclick',(event) => {
    if (!state) return;
    // 第一次点击触发选中重绘时卡片 DOM 会被替换，dblclick 可能落在画布上：按坐标再找一次卡片
    const card = event.target.closest(nodeSelector) || document.elementFromPoint(event.clientX,event.clientY)?.closest(nodeSelector);
    if (card) {
      const node = lookup(card.dataset.node);
      if (event.target.closest('[data-preview]') && canSeeImage(node)) {
        event.preventDefault();
        openImage(node);
      } else if (node?.type==='layers' && !event.target.closest('.node-header,button,[data-action]')) {
        event.preventDefault();
        openLayerView(node);
      } else if (event.target.closest('.node-header')) rename(node);
      else if (node?.type==='restyle' && !event.target.closest('button,[data-action]')) openRestyle(node);
      else if (node?.type==='vision') {
        const hit = event.target.closest(nodeSelector) ? event.target : document.elementFromPoint(event.clientX,event.clientY);
        if (hit?.closest('.node-card') && !hit.closest('button,[data-action]')) openVisionDialog(node);
      }
      else if (node?.type==='text' && event.target.closest('.node-card') && !event.target.closest('textarea')) startNoteEdit(node);
      return;
    }
    if (event.target.closest('button,[data-action]') || refPick || focusEdit) return;
    const point = worldPoint(localPoint(event.clientX,event.clientY));
    const node = step(() => G.addNode(state,'generate',{x:point.x-cardSize/2,y:point.y-cardSize/2}));
    setSelection('node',node.id);
    focusPrompt();
    persist();
  });

  let wheelZoom, wheelPoint, wheelFrame;
  canvas.addEventListener('wheel',(event) => {
    if (!state || drag) return;
    // 文字区域内的滚轮只滚文字：能滚时让浏览器原生滚动，到头也不冒泡成画布缩放（避免滚到末尾后突然缩放）。
    // Ctrl/⌘ + 滚轮（含触控板捏合）仍然缩放画布；文字没有溢出时照常缩放。
    const scroller = !event.ctrlKey && !event.metaKey && event.target instanceof Element ? event.target.closest('.note-scroll,textarea.in-card') : null;
    if (scroller && scroller.scrollHeight>scroller.clientHeight+1) return;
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
  const assetMime = 'application/x-canvas-asset';
  const assetDrag = (event) => event.dataTransfer.types.includes(assetMime);
  canvas.addEventListener('dragenter',(event) => {
    if (!fileDrag(event)) return;
    dragDepth++;
    $('#drop-overlay').hidden = false;
  });
  canvas.addEventListener('dragover',(event) => {
    if (!fileDrag(event) && !assetDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  canvas.addEventListener('dragleave',(event) => {
    if (!fileDrag(event)) return;
    dragDepth = Math.max(0,dragDepth-1);
    if (!dragDepth) $('#drop-overlay').hidden = true;
  });
  canvas.addEventListener('drop',(event) => {
    if (!state) return;
    if (assetDrag(event)) {
      event.preventDefault();
      try {
        const {kind,index} = JSON.parse(event.dataTransfer.getData(assetMime));
        const asset = (kind==='library' ? libraryItems : historyItems)?.[index];
        const world = worldPoint(localPoint(event.clientX,event.clientY));
        if (asset) nodeFromAsset(asset,{point:{x:world.x-cardSize/2,y:world.y-cardSize/2}}).catch(report);
      } catch (error) { report(error); }
      return;
    }
    if (!fileDrag(event)) return;
    event.preventDefault();
    dragDepth=0;
    $('#drop-overlay').hidden = true;
    const files = event.dataTransfer.files;
    const node = lookup(event.target.closest(nodeSelector)?.dataset.node);
    if (node?.flow && files.length === 1 && ['reference','generate'].includes(node.type)) {
      flowDrop(node,files[0],event.target.closest('[data-flow-slot]')?.dataset.flowSlot).catch(report);
    } else if (node?.type === 'text' && files.length === 1 && isTextDocument(files[0])) {
      anchorDocument(node,files[0]).catch(report);
    } else {
      importReferences(files,{point:worldPoint(localPoint(event.clientX,event.clientY))}).catch(report);
    }
  });
  sidePanel.addEventListener('dragstart',(event) => {
    const item = event.target.closest?.('.asset');
    if (!item) return;
    event.dataTransfer.setData(assetMime,JSON.stringify({kind:item.dataset.kind,index:Number(item.dataset.index)}));
    event.dataTransfer.effectAllowed = 'copy';
  });
  window.addEventListener('dragover',(event) => { if (fileDrag(event) || assetDrag(event)) event.preventDefault(); });
  window.addEventListener('drop',(event) => { if (fileDrag(event) || assetDrag(event)) event.preventDefault(); });
  window.addEventListener('paste',(event) => {
    if (!state || dialog.open) return;
    const clipText = event.clipboardData?.getData('text/plain') || '';
    if (nodeClipToken && clipText===nodeClipToken) {
      // 剪贴板里是画布上复制的节点：在输入框里不粘贴这串标记。
      event.preventDefault();
      if (nodeClip && !typing(document.activeElement)) pasteClip();
      return;
    }
    // F7: pasting text into a field is the field's business, never an asset import.
    if (typing(document.activeElement) && event.clipboardData?.types.includes('text/plain')) return;
    const files = [...(event.clipboardData?.items ?? [])].filter((item) => item.kind==='file').map((item) => item.getAsFile()).filter(Boolean);
    if (!files.length) {
      // 系统剪贴板写不进标记时（浏览器拒绝）才退回粘贴画布上复制的节点；
      // 写进过标记而剪贴板已换成别的内容，说明用户之后在别处复制过，不再粘贴旧节点。
      if (nodeClip && !nodeClipToken && !typing(document.activeElement)) { event.preventDefault(); pasteClip(); }
      return;
    }
    event.preventDefault();
    importReferences(files).catch(report);
  });

  fileInput.addEventListener('change',() => {
    if (!fileInput.files.length) return;
    const target = fileTarget;
    const files = [...fileInput.files];
    fileTarget = undefined;
    fileInput.value = '';
    if (target?.library) { addLibraryFiles(files).catch(report); return; }
    importReferences(files,target).catch(report);
  });

  documentInput.addEventListener('change',() => {
    const file = documentInput.files[0];
    const node = lookup(documentTarget);
    documentInput.value = '';
    documentTarget = undefined;
    if (file && node?.type === 'text') anchorDocument(node,file).catch(report);
  });

  draftInput.addEventListener('change',() => {
    const file = draftInput.files[0];
    draftInput.value = '';
    if (file) importDraft(file).catch(report);
  });

  maskInput.addEventListener('change',() => {
    const file = maskInput.files[0];
    const node = lookup(spillLockTarget);
    maskInput.value = '';
    spillLockTarget = null;
    if (!file) return;
    if (!node || !canArtCoach(node)) return toast('源图已不可用，请重新选择');
    setSpillLock(node,file,'upload');
  });

  const layoutMode = () => wide() ? 'side' : narrow() ? 'sheet' : 'drawer';
  let lastMode = layoutMode();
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
    }
    if (restoreFit) { requestAnimationFrame(() => fit()); lastSize = {w:canvas.clientWidth,h:canvas.clientHeight}; return; }
    // F1: crossing a layout tier refits; within a tier the centre point stays fixed.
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

  async function imageSeed(seed,{origin = {x:0,y:0},flag = example} = {}) {
    const refs = seed.references ?? [];
    const hydrated = await Promise.all(refs.map(async (ref) => {
      if (!ref.dataUrl && !ref.url) return {};
      try { return await R.resolveReference(ref); }
      catch (error) { report(error); return {}; }
    }));
    let nextY = origin.y;
    const sources = refs.map((ref,index) => {
      const image = hydrated[index];
      const node = G.addNode(state,'reference',{...image,name:ref.name || image.name,x:origin.x,y:nextY,example:flag});
      nextY += cardSize + 52;
      return node;
    });
    const generator = G.addNode(state,'generate',{
      name:'图像生成',x:origin.x + 420,y:origin.y + (sources.length>1 ? (nextY-origin.y-52-cardSize)/2 : 0),
      fields:seed.fields,ratio:seed.ratio,resolution:seed.resolution,customWidth:seed.customWidth,customHeight:seed.customHeight,example:flag,
    });
    sources.forEach((source,index) => G.connect(state,source.id,generator.id,
      G.roles.includes(refs[index].role)?refs[index].role:G.roles[0]));
    if (seed.result) {
      let resultImage;
      try { resultImage = await R.resolveReference(seed.result); } catch (error) { report(error); }
      const output = G.makeResult(state,generator.id);
      if (seed.result.name) G.renameNode(state,output.id,seed.result.name);
      const {dataUrl = '',width = 0,height = 0,media = null} = resultImage ?? {};
      Object.assign(output,{dataUrl,width,height,media,example:flag,status:resultImage?'ready':'waiting',y:generator.y});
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

  // ---- 版本更新（GitHub）：只在由本机预览服务提供时工作，其余情况全部静默 ----
  const updateInfo = {current:'',latest:'',notes:'',url:'',phase:'idle',error:'',version:'',shown:false,checking:false};
  const appVersion = () => document.querySelector('meta[name="app-version"]')?.content || '';
  const servedByHttp = location.protocol==='http:' || location.protocol==='https:';
  const versionLabel = () => 'v' + String(updateInfo.version || appVersion() || '未知').replace(/^v/i,'');
  const dismissKey = (version) => 'update-dismissed:' + version;
  const dayMs = 24*60*60*1000;
  const cleanVersion = (value) => String(value ?? '').replace(/^v/i,'').slice(0,32);
  const githubUrl = (value) => {
    try { const url = new URL(String(value)); return url.protocol==='https:' && url.hostname==='github.com' && String(value).startsWith('https://github.com/') ? url.href : ''; }
    catch { return ''; }
  };
  const updateDialogOpen = () => dialog.open && dialog.classList.contains('update');
  function updateDismissed(version) {
    try { const at = Number(localStorage.getItem(dismissKey(version))); return at>0 && Date.now()-at<dayMs; } catch { return false; }
  }

  function renderUpdateButton() {
    const item = $('#update-button');
    if (!item) return;
    const visible = updateInfo.shown && Boolean(updateInfo.latest) && updateInfo.phase!=='done';
    item.hidden = !visible;
    if (!visible) return;
    const applying = updateInfo.phase==='applying';
    const label = applying ? '更新中…' : '更新 v' + updateInfo.latest;
    $('.update-text',item).textContent = label;
    item.setAttribute('aria-label',label);
    item.title = applying ? '正在更新' : '发现新版本 v' + updateInfo.latest;
    item.disabled = applying;
  }

  function makeUpdateButton(label,action,primary) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'button' + (primary ? ' generate-button' : '');
    item.dataset.action = action;
    item.textContent = label;
    return item;
  }

  function setUpdatePhase(phase,error='') {
    updateInfo.phase = phase;
    updateInfo.error = error;
    renderUpdateButton();
    if (!updateDialogOpen()) return;
    const title = $('.dialog-head strong',dialog);
    const message = $('#update-message');
    const notes = $('#update-notes');
    const actions = $('#update-actions');
    $('#update-progress').hidden = phase!=='applying';
    $('[data-action="close-dialog"]',dialog).disabled = phase==='applying';
    notes.hidden = phase==='done' || !updateInfo.notes;
    message.hidden = phase==='idle';
    message.textContent = phase==='warn' ? '有任务进行中，更新会在刷新后中断，仍要继续？' : phase==='applying' ? '正在下载并安装更新，请不要关闭页面…' :
      phase==='error' ? error : phase==='done' ? '草稿已保存，刷新页面后新版本生效。' : '';
    title.textContent = phase==='done' ? '已更新到 v' + updateInfo.latest + '，刷新页面后生效' : '发现新版本 v' + updateInfo.latest + '（当前 v' + cleanVersion(updateInfo.current || updateInfo.version || appVersion() || '未知') + '）';
    actions.replaceChildren();
    if (phase==='idle') actions.append(makeUpdateButton('更新','update-apply',true),makeUpdateButton('稍后','update-later',false));
    else if (phase==='warn') actions.append(makeUpdateButton('仍要继续','update-apply-force',true),makeUpdateButton('取消','update-back',false));
    else if (phase==='error') actions.append(makeUpdateButton('重试','update-apply',true),makeUpdateButton('稍后','update-later',false));
    else if (phase==='done') actions.append(makeUpdateButton('立即刷新','update-reload',true),makeUpdateButton('稍后刷新','close-dialog',false));
    const link = githubUrl(updateInfo.url);
    if (link && phase!=='done' && phase!=='applying') {
      const anchor = document.createElement('a');
      anchor.className = 'update-link';
      anchor.href = link;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = '在 GitHub 查看';
      actions.append(anchor);
    }
    $('[data-action]',actions)?.focus({preventScroll:true});
  }

  function openUpdateDialog() {
    if (!updateInfo.latest) return;
    showDialog('发现新版本','<div class="update-notes" id="update-notes" tabindex="0"></div><div class="update-progress" id="update-progress" role="progressbar" aria-label="更新中" hidden><i></i></div>' +
      '<p id="update-message" role="status" hidden></p><div class="inline-actions" id="update-actions"></div>','update');
    $('#update-notes').textContent = updateInfo.notes;
    setUpdatePhase(updateInfo.phase==='applying' || updateInfo.phase==='done' || updateInfo.phase==='error' ? updateInfo.phase : 'idle',updateInfo.error);
  }

  function laterUpdate() {
    if (updateInfo.phase==='applying') return;
    try { localStorage.setItem(dismissKey(updateInfo.latest),String(Date.now())); } catch { /* storage is optional */ }
    updateInfo.shown = false;
    renderUpdateButton();
    if (dialog.open) dialog.close();
  }

  const updateBusy = () => jobsInFlight.size>0 || Boolean(state?.nodes.some((node) => node.status==='running')) || Boolean(layerSplit);

  async function waitForSaved() {
    persistNow();
    const end = Date.now()+4000;
    while (saveButton.dataset.state==='pending' && Date.now()<end) await new Promise((done) => setTimeout(done,40));
    return saveButton.dataset.state!=='failed';
  }

  async function applyUpdate(force) {
    if (updateInfo.phase==='applying') return;
    if (!force && updateBusy()) return setUpdatePhase('warn');
    setUpdatePhase('applying');
    try {
      if (!await waitForSaved()) throw new Error('草稿保存失败，已取消更新，旧版本不受影响。');
      const response = await fetch('/api/update/apply',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      let data = null;
      try { data = await response.json(); } catch { /* not JSON */ }
      if (!response.ok || !data?.ok) throw new Error(String(data?.error || (response.status===409 ? '已有更新正在进行中。' : '更新失败，旧版本不受影响，请重试。')));
      if (data.version) updateInfo.latest = cleanVersion(data.version);
      updateInfo.version = updateInfo.latest;
      setUpdatePhase('done');
    } catch (error) {
      const text = error instanceof TypeError ? '无法连接本机服务，旧版本不受影响，请重试。' : String(error?.message || '更新失败，旧版本不受影响，请重试。');
      setUpdatePhase('error',text);
    }
  }

  async function checkUpdate(manual=false) {
    if (!servedByHttp || updateInfo.checking || updateInfo.phase==='applying' || updateInfo.phase==='done') return;
    if (!manual && document.visibilityState==='hidden') return;
    updateInfo.checking = true;
    let data = null;
    try {
      const response = await fetch('/api/update/check' + (manual ? '?force=1' : ''),{cache:'no-store'});
      if (response.ok) data = await response.json();
    } catch { data = null; }
    updateInfo.checking = false;
    if (!data || typeof data!=='object' || !['ok','unavailable','disabled'].includes(data.status)) {
      if (manual) toast('无法连接 GitHub，请稍后再试');
      return;
    }
    if (data.current) updateInfo.current = cleanVersion(data.current);
    if (data.status==='disabled') { if (manual) toast('此版本未启用在线更新'); return; }
    if (data.status==='unavailable') {
      if (manual) toast(data.reason==='rate_limited' ? 'GitHub 请求过于频繁，请稍后再试' : '无法连接 GitHub，请稍后再试');
      return;
    }
    if (!data.available || !data.latest) {
      updateInfo.shown = false;
      renderUpdateButton();
      if (manual) toast('已是最新版本 ' + versionLabel());
      return;
    }
    updateInfo.latest = cleanVersion(data.latest);
    updateInfo.notes = String(data.notes ?? '').slice(0,6000);
    updateInfo.url = String(data.url ?? '');
    if (!manual && updateDismissed(updateInfo.latest)) return;
    updateInfo.shown = true;
    if (updateInfo.phase==='error') updateInfo.phase = 'idle';
    renderUpdateButton();
    if (manual) toast('发现新版本 v' + updateInfo.latest);
  }

  document.addEventListener('keydown',(event) => { if (event.key==='Escape' && updateDialogOpen() && updateInfo.phase==='applying') event.preventDefault(); },true);
  dialog.addEventListener('cancel',(event) => { if (updateDialogOpen() && updateInfo.phase==='applying') event.preventDefault(); });

  function initUpdates() {
    if (!servedByHttp) return;
    fetch('/api/version',{cache:'no-store'}).then((response) => response.ok ? response.json() : null).then((data) => {
      if (data?.version) updateInfo.version = cleanVersion(data.version);
    }).catch(() => {});
    setTimeout(() => checkUpdate(false),3000);
    setInterval(() => checkUpdate(false),6*60*60*1000);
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
    try { agentOpen = localStorage.getItem('canvas-agent-open')==='1'; } catch { agentOpen = false; }
    lastNarrow = narrow();
    if (lastNarrow) {
      $('#mini').hidden = true;
      $('[data-action="minimap"]').setAttribute('aria-pressed','false');
    }
    if (saved?.state) {
      state = G.create(saved.state);
      selected = saved.selected && (lookup(saved.selected.id) || state.edges.some((edge) => edge.id===saved.selected.id)) ? saved.selected : null;
      endpoint = typeof saved.endpoint==='string'?saved.endpoint:'';
      example = Boolean(saved.example);
      restoreFit = false;
      updreamForm = normalizeUpdreamForm(saved.updreamForm);
      for (const item of state.nodes) if (item.type==='layers' && settleLayers(item)) interrupted = true;
      // 已提交的 UPdream 任务在云端继续，刷新后接着查询（不重新提交）。
      for (const item of state.nodes) if (item.status==='running' && !(item.updream && updreamLocal())) {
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
    $('#project-name').textContent = state.title;
    $('#demo-badge').hidden = !example;
    updateMode();
    renderAgent();
    renderPanel();
    renderGraph();
    renderBar();
    lastSize = {w:canvas.clientWidth,h:canvas.clientHeight};
    if (restoreFit) fit();
    else {
      restoreView(saved?.viewport);
      setSaveState('saved','已载入本机草稿');
      if (interrupted) persist();
    }
    lastSize = {w:canvas.clientWidth,h:canvas.clientHeight};
    window.setTimeout(() => { restoreFit = false; },250);
    const resumed = state.nodes.filter((node) => node.updream && node.status==='running');
    for (const node of resumed) pollUpdream(node);
    if (resumed.length) renderGraph();
    initUpdates();
    warmUpdream();
  }

  start().catch((error) => {
    setSaveState('failed','打开失败');
    report(error);
  });
})();
