  // ================= 更多编辑：擦除、扩图、多宫格、全景、切分、拼图、调色板 =================
  // 像素与排版计算在 image-tools.js；生图走原有的 /repaint 与 /generate。结果一律新建节点，原图不变。
  const IT = globalThis.CanvasImageTools;
  const canEditImage = (node) => ['reference','result'].includes(node?.type) && canRepaint(node);
  let imageTool = null;

  const toolSeg = (label,key,items,current) => '<div class="it-row"><span>' + label + '</span><div class="seg" role="group" aria-label="' + label + '">' + items.map(([value,text]) =>
    '<button type="button" data-action="it-set" data-key="' + key + '" data-value="' + esc(value) + '" aria-pressed="' + (String(value)===String(current)) + '">' + esc(text) + '</button>').join('') + '</div></div>';
  const toolRange = (label,key,min,max,value,unit='') => '<label class="it-row"><span>' + label + '</span><input type="range" data-it="' + key + '" min="' + min + '" max="' + max + '" value="' + value + '" aria-label="' + label + '" data-unit="' + unit + '"><output>' + value + unit + '</output></label>';
  const toolText = (label,key,value,placeholder) => '<label class="field"><span>' + label + '</span><textarea class="note-editor it-text" data-it="' + key + '" maxlength="2000" rows="2" placeholder="' + esc(placeholder) + '">\n' + esc(value) + '</textarea></label>';
  const paidButton = (label,disabled=false) => '<button type="button" class="button generate-button" data-action="it-run"' + (disabled ? ' disabled' : '') + '>' + icon('spark') + label + ' · 1 次调用</button>';
  const paidHint = '<p class="it-hint">会调用 1 次本机生图模型，可能消耗积分。结果放在新节点，原图不变。</p>';
  const freeHint = '<p class="it-hint">在本机完成，0 次调用。</p>';

  // 右键菜单的「编辑图片」和工具条的「更多编辑」用同一组。
  function imageEditGroups(node) {
    const item = (value,label,note,mark) => menuRow('image-tool',label,{id:node.id,value,note,mark});
    return [
      canEditImage(node) ? [menuTitle('改画面 · 每次 1 次调用'),item('erase','智能擦除','涂掉不想要的东西','eraser'),item('outpaint','扩图','向外补画画面','expand'),
        item('grid','多宫格','三视图 / 多机位 / 故事板','grid'),item('panorama','全景','生成 360 度场景','map')] : [],
      canEditImage(node) ? [menuTitle('整理图片 · 0 次调用'),item('split','切分','按行列裁成多张','segment'),item('collage','拼图','多张合成一张','template'),
        item('palette','调色板','提取主要颜色','palette'),IT.isPanorama(node) && item('pano-view','查看全景','拖动转动视角','preview')] : [],
      [canSplitNode(node) && menuRow('layer-split','图层拆分',{id:node.id,mark:'layers',note:'拆开后可移动、翻转、合并'})],
    ];
  }

  function openEditMenu(node) {
    if (!canEditImage(node)) return toast('请先选中一张已就绪的图片');
    if (currentMenu?.kind==='edit-image' && currentMenu.id===node.id) return closePopover();
    const anchor = document.querySelector('article[data-node="' + CSS.escape(node.id) + '"]') || canvas;
    openListMenu(anchor,imageEditGroups(node),{kind:'edit-image',id:node.id,side:'right',title:'更多编辑'});
  }

  function openImageTool(node,kind) {
    if (!canEditImage(node)) return toast('请先选中一张已就绪的图片');
    if (['erase','outpaint'].includes(kind) && !localGenerationEndpoint) return toast('请在本机预览中使用这个功能');
    if (kind==='erase') return openErase(node);
    if (kind==='collage') return openCollage([node.id]);
    const starts = {
      split:() => ({rows:3,cols:3,gap:0,margin:0,...IT.gridFromPrompt(node.job?.prompt),off:new Set()}),
      outpaint:() => ({ratio:'16:9',zoom:100,ax:0.5,ay:0.5,text:''}),
      grid:() => ({preset:'turnaround',rows:1,cols:3,story:''}),
      panorama:() => ({text:''}),
      palette:() => ({count:6,colors:[]}),
      'pano-view':() => ({}),
    };
    if (!starts[kind]) return;
    return showImageTool({kind,node,...starts[kind]()});
  }

  const imageToolTitles = {split:'切分',outpaint:'扩图',grid:'多宫格',panorama:'全景',palette:'调色板',collage:'拼图','pano-view':'查看全景'};
  function showImageTool(tool) {
    showDialog(imageToolTitles[tool.kind] + (tool.node ? ' · ' + tool.node.name : ''),'<div class="it-body"></div>','image-tool');
    imageTool = tool;
    renderImageTool();
    if (tool.node) loadPicture(tool.node.dataUrl).then((picture) => {
      if (imageTool!==tool) return;
      tool.picture = picture;
      if (tool.kind==='palette') { tool.colors = IT.imagePalette(picture,tool.count); renderImageTool(); }
      if (tool.kind==='pano-view') {
        try { tool.viewer = IT.mountPanorama($('.it-pano',dialog),picture); } catch (error) { dialog.close(); report(error); }
      }
    }).catch(report);
  }

  function closeImageTool() {
    imageTool?.viewer?.dispose();
    imageTool = null;
  }
  dialog.addEventListener('close',() => { if (!dialog.open) closeImageTool(); });

  const toolImage = (node) => '<img data-image-node="' + esc(node.id) + '" alt="' + esc(node.name) + '" draggable="false">';
  function outpaintOf(tool) {
    const ratio = tool.ratio==='same' ? null : tool.ratio.split(':').reduce((w,h) => w/h);
    return IT.outpaintLayout(tool.node.width,tool.node.height,{ratio,zoom:tool.zoom/100,ax:tool.ax,ay:tool.ay});
  }
  function splitOf(tool) {
    try { return {cells:IT.gridCells(tool.node.width,tool.node.height,tool)}; } catch (error) { return {cells:[],reason:error.message}; }
  }

  const imageToolViews = {
    split(tool) {
      const {node} = tool, {cells,reason} = splitOf(tool);
      const picked = cells.filter((cell) => !tool.off.has(cell.row + '-' + cell.col)).length;
      const pct = (value,total) => 100*value/total + '%';
      return '<div class="it-stage" style="--ratio:' + node.width/node.height + '">' + toolImage(node) + cells.map((cell) => {
        const key = cell.row + '-' + cell.col;
        return '<button type="button" class="it-cell" data-action="it-cell" data-value="' + key + '" aria-pressed="' + !tool.off.has(key) + '" aria-label="第 ' + (cell.row+1) + ' 行第 ' + (cell.col+1) + ' 列" style="left:' +
          pct(cell.x,node.width) + ';top:' + pct(cell.y,node.height) + ';width:' + pct(cell.width,node.width) + ';height:' + pct(cell.height,node.height) + '"></button>';
      }).join('') + '</div>' +
        toolSeg('常用','grid',[['1x3','1×3'],['2x2','2×2'],['2x3','2×3'],['3x3','3×3'],['4x4','4×4']],tool.rows + 'x' + tool.cols) +
        toolRange('行','rows',1,8,tool.rows) + toolRange('列','cols',1,8,tool.cols) +
        toolRange('分隔线','gap',0,60,tool.gap,' px') + toolRange('外边框','margin',0,60,tool.margin,' px') +
        '<p class="it-hint">' + esc(reason || '点格子可以取消或选回；每格约 ' + shownSize(cells[0].width,cells[0].height) + '。在本机完成，0 次调用。') + '</p>' +
        '<div class="inline-actions"><button type="button" class="button generate-button" data-action="it-run"' + (picked ? '' : ' disabled') + '>' + icon('segment') + '切成 ' + picked + ' 张</button></div>';
    },
    outpaint(tool) {
      const layout = outpaintOf(tool), {node} = tool;
      const pct = (value,total) => 100*value/total + '%';
      return '<div class="it-stage it-frame" data-it-drag style="--ratio:' + layout.width/layout.height + '"><span class="it-source" style="left:' + pct(layout.x,layout.width) + ';top:' + pct(layout.y,layout.height) +
        ';width:' + pct(node.width,layout.width) + ';height:' + pct(node.height,layout.height) + '">' + toolImage(node) + '</span></div>' +
        toolSeg('比例','ratio',[['same','原比例'],['1:1','1:1'],['16:9','16:9'],['9:16','9:16'],['4:3','4:3'],['3:4','3:4'],['21:9','21:9']],tool.ratio) +
        toolRange('画框','zoom',100,200,tool.zoom,'%') +
        '<p class="it-hint">拖动原图决定往哪边扩。' + esc(shownSize(node.width,node.height)) + ' → <strong>' + esc(shownSize(layout.width,layout.height)) + '</strong>' + (layout.reason ? ' · ' + esc(layout.reason) : '') + '</p>' +
        toolText('延伸部分画什么（可不填）','text',tool.text,'例如：右侧是海边的栏杆和远处的灯塔') + paidHint +
        '<div class="inline-actions">' + paidButton('开始扩图',Boolean(layout.reason)) + '</div>';
    },
    grid(tool) {
      const preset = IT.grids[tool.preset];
      return '<div class="it-presets">' + Object.entries(IT.grids).map(([key,item]) => '<button type="button" class="it-preset" data-action="it-set" data-key="preset" data-value="' + key + '" aria-pressed="' + (key===tool.preset) + '">' +
          '<span class="it-mini" style="--cols:' + item.cols + '">' + '<i></i>'.repeat(item.rows*item.cols) + '</span><b>' + item.label + '</b><small>' + item.note + '</small></button>').join('') + '</div>' +
        (preset.sizes.length>1 ? toolSeg('格数','grid',preset.sizes.map(([rows,cols]) => [rows + 'x' + cols,rows*cols + ' 格']),tool.rows + 'x' + tool.cols) : '') +
        (preset.story ? toolText('剧情（可不填）','story',tool.story,'例如：她推开门，发现桌上的信，追到车站') : '') +
        '<p class="it-hint">出一张整图，之后可以用「切分」裁成单张。会新建一个已写好提示词的生图节点并连上这张图；想先改提示词就选「只放到画布」。</p>' + paidHint +
        '<div class="inline-actions">' + paidButton('生成' + preset.label) + button('plus','it-place','只放到画布') + '</div>';
    },
    panorama(tool) {
      return '<div class="it-stage" style="--ratio:' + tool.node.width/tool.node.height + '">' + toolImage(tool.node) + '</div>' +
        toolText('周围环境（可不填）','text',tool.text,'例如：身后是一条窄巷，左边有面馆') +
        '<p class="it-hint">输出 2:1 的全景图（3072 × 1536），完成后在「更多编辑」里点「查看全景」可以转动视角。</p>' + paidHint +
        '<div class="inline-actions">' + paidButton('生成全景') + button('plus','it-place','只放到画布') + '</div>';
    },
    palette(tool) {
      return '<div class="it-palette">' + (tool.colors.length ? tool.colors.map((color) => '<button type="button" data-action="it-copy" data-value="' + color.hex + '" title="点击复制 ' + color.hex + '"><i style="background:' + color.hex + '"></i><b>' +
          color.hex.toUpperCase() + '</b><small>' + Math.max(1,Math.round(color.share*100)) + '%</small></button>').join('') : '<p>正在读取颜色…</p>') + '</div>' +
        toolRange('颜色数','count',3,10,tool.count) + freeHint +
        '<div class="inline-actions"><button type="button" class="button generate-button" data-action="it-run"' + (tool.colors.length ? '' : ' disabled') + '>' + icon('palette') + '存为色卡节点</button>' +
        button('copy','it-copy-all','复制全部色值') + '</div>';
    },
    collage(tool) {
      const images = state.nodes.filter((node) => canEditImage(node));
      return '<div class="it-preview"><canvas aria-label="拼图预览"></canvas></div>' +
        '<div class="it-picks" role="group" aria-label="选择图片，按点击顺序排列">' + images.map((node) => {
          const order = tool.ids.indexOf(node.id);
          return '<button type="button" data-action="it-pick" data-value="' + esc(node.id) + '" aria-pressed="' + (order>=0) + '" title="' + esc(node.name) + '">' + toolImage(node) + (order>=0 ? '<b>' + (order+1) + '</b>' : '') + '</button>';
        }).join('') + '</div>' +
        toolSeg('格子','ratio',[['first','跟第一张'],['1:1','1:1'],['16:9','16:9'],['9:16','9:16'],['4:3','4:3'],['3:4','3:4']],tool.ratio) +
        toolSeg('填充','fit',[['cover','铺满裁边'],['contain','完整显示']],tool.fit) +
        toolSeg('底色','background',[['#ffffff','白'],['#000000','黑'],['transparent','透明']],tool.background) +
        toolRange('列','columns',1,Math.max(1,Math.min(8,tool.ids.length)),Math.min(tool.columns,Math.max(1,tool.ids.length))) + toolRange('间距','gap',0,80,tool.gap,' px') +
        '<p class="it-hint">点图片加入或移出，按点击顺序排列。在本机完成，0 次调用。</p>' +
        '<div class="inline-actions"><button type="button" class="button generate-button" data-action="it-run"' + (tool.ids.length>1 ? '' : ' disabled') + '>' + icon('template') + '拼成一张（' + tool.ids.length + ' 张图）</button></div>';
    },
    'pano-view':() => '<canvas class="it-pano" width="1280" height="720" aria-label="全景画面，拖动转动视角，滚轮缩放"></canvas><p class="it-hint">拖动转动视角，滚轮缩放。</p>' +
      '<div class="inline-actions"><button type="button" class="button generate-button" data-action="it-run">' + icon('camera') + '把当前视角存为节点</button></div>',
  };

  function renderImageTool() {
    const tool = imageTool, body = $('.it-body',dialog);
    if (!tool || !body) return;
    // 滑动中的滑条和输入框要留住焦点，重画后还原。
    const active = document.activeElement?.dataset?.it || (document.activeElement?.dataset?.action==='it-set' && '=' + document.activeElement.dataset.key + document.activeElement.dataset.value);
    const scroll = $('.it-picks',body)?.scrollTop || 0;
    body.innerHTML = imageToolViews[tool.kind](tool);
    loadCardImages(body);
    if ($('.it-picks',body)) $('.it-picks',body).scrollTop = scroll;
    if (active) [...body.querySelectorAll('[data-it],[data-action="it-set"]')].find((item) => (item.dataset.it || '=' + item.dataset.key + item.dataset.value)===active)?.focus({preventScroll:true});
    if (tool.kind==='collage') paintCollage(tool,640).then((painted) => {
      if (imageTool!==tool || !painted) return;
      const preview = $('.it-preview canvas',dialog);
      preview.width = painted.width; preview.height = painted.height;
      preview.getContext('2d').drawImage(painted,0,0);
    }).catch(report);
  }

  // 拖动滑条时只更新会变的部分，保住正在拖的那个控件。
  function refreshImageTool(control) {
    const body = $('.it-body',dialog);
    const fresh = document.createElement('div');
    fresh.innerHTML = imageToolViews[imageTool.kind](imageTool);
    const old = [...body.children], next = [...fresh.children];
    if (old.length!==next.length) return renderImageTool();
    old.forEach((item,index) => {
      if (item===control || item.contains(control) || item.matches('.it-preview,.it-picks,.field')) return;
      if (item.outerHTML!==next[index].outerHTML) item.replaceWith(next[index]);
    });
    loadCardImages(body);
    if (imageTool.kind==='collage') {
      const tool = imageTool, turn = tool.turn = (tool.turn || 0) + 1;
      paintCollage(tool,640).then((painted) => {
        const preview = $('.it-preview canvas',dialog);
        if (imageTool!==tool || tool.turn!==turn || !painted || !preview) return;
        preview.width = painted.width; preview.height = painted.height;
        preview.getContext('2d').drawImage(painted,0,0);
      }).catch(report);
    }
  }

  dialog.addEventListener('input',(event) => {
    const key = event.target.dataset?.it;
    if (!key || !imageTool) return;
    const range = event.target.type==='range';
    imageTool[key] = range ? Number(event.target.value) : event.target.value;
    if (!range) return;
    const output = event.target.parentElement.querySelector('output');
    if (output) output.textContent = event.target.value + (event.target.dataset.unit || '');
    if (key==='count' && imageTool.picture) imageTool.colors = IT.imagePalette(imageTool.picture,imageTool.count);
    if (key==='rows' || key==='cols') imageTool.off?.clear();
    refreshImageTool(event.target);
  });

  // 扩图：直接拖动原图在画框里的位置
  dialog.addEventListener('pointerdown',(event) => {
    const frame = event.target.closest?.('[data-it-drag]'), tool = imageTool;
    if (!frame || event.button!==0 || tool?.kind!=='outpaint') return;
    event.preventDefault();
    const layout = outpaintOf(tool), box = frame.getBoundingClientRect(), source = $('.it-source',frame);
    const from = {x:event.clientX,y:event.clientY,ax:tool.ax,ay:tool.ay};
    const freeX = (layout.width-tool.node.width)/layout.width*box.width, freeY = (layout.height-tool.node.height)/layout.height*box.height;
    frame.setPointerCapture(event.pointerId);
    const move = (next) => {
      const axis = (start,delta,free) => free<1 ? start : Math.max(0,Math.min(1,start + delta/free));
      tool.ax = axis(from.ax,next.clientX-from.x,freeX);
      tool.ay = axis(from.ay,next.clientY-from.y,freeY);
      source.style.left = 100*tool.ax*freeX/box.width + '%';
      source.style.top = 100*tool.ay*freeY/box.height + '%';
    };
    const stop = () => { frame.removeEventListener('pointermove',move); for (const name of ['pointerup','pointercancel']) frame.removeEventListener(name,stop); };
    frame.addEventListener('pointermove',move);
    for (const name of ['pointerup','pointercancel']) frame.addEventListener(name,stop);
  });

  function imageToolAction(command,control) {
    const tool = imageTool, {key,value} = control.dataset;
    if (!tool) return;
    if (command==='it-set') {
      if (key==='grid') { [tool.rows,tool.cols] = value.split('x').map(Number); tool.off?.clear(); }
      else tool[key] = value;
      if (key==='preset') { tool.rows = IT.grids[value].rows; tool.cols = IT.grids[value].cols; }
      return renderImageTool();
    }
    if (command==='it-cell') { if (!tool.off.delete(value)) tool.off.add(value); return renderImageTool(); }
    if (command==='it-pick') {
      const at = tool.ids.indexOf(value);
      const auto = tool.columns===collageColumns(tool.ids.length);
      if (at>=0) tool.ids.splice(at,1);
      else if (tool.ids.length>=36) return toast('一张拼图最多 36 张图片');
      else tool.ids.push(value);
      if (auto) tool.columns = collageColumns(tool.ids.length);
      return renderImageTool();
    }
    if (command==='it-copy') return R.copyText(value).then(() => toast('已复制 ' + value));
    if (command==='it-copy-all') return R.copyText(tool.colors.map((color) => color.hex).join('\n')).then(() => toast('已复制 ' + tool.colors.length + ' 个色值'));
    if (tool.node && lookup(tool.node.id)!==tool.node) { dialog.close(); return toast('原图已经不在画布上了'); }
    if (command==='it-place') return placeGridNode(tool);
    if (command==='it-run') return runImageTool(tool);
  }

  async function runImageTool(tool) {
    const {node,kind} = tool;
    if (tool.busy) return;
    if (kind==='grid' || kind==='panorama') return generate(placeGridNode(tool),undefined,undefined,true);
    tool.busy = true;
    try {
      const picture = node && (tool.picture || await loadPicture(node.dataUrl));
      if (imageTool!==tool) return;
      if (kind==='outpaint') {
        const layout = outpaintOf(tool);
        if (layout.reason) return toast(layout.reason);
        const images = IT.outpaintImages(picture,layout);
        const result = step(() => {
          const made = G.makeRepaintResult(state,node.id,{prompt:IT.outpaintPrompt(tool.text),source:{dataUrl:images.source},mask:{dataUrl:images.mask}});
          return Object.assign(made,{name:node.name + '扩图',width:layout.width,height:layout.height});
        });
        dialog.close();
        return await runRepaint(result,'扩图');
      }
      if (kind==='split') {
        const cells = splitOf(tool).cells.filter((cell) => !tool.off.has(cell.row + '-' + cell.col));
        const images = cells.map((cell) => ({name:node.name + ' ' + (cell.row+1) + '-' + (cell.col+1),dataUrl:IT.crop(picture,cell),width:cell.width,height:cell.height,col:cell.col,row:cell.row}));
        dialog.close();
        return placeImages(node,images,'已切成 ' + images.length + ' 张，⌘Z 可撤销');
      }
      if (kind==='palette') {
        const card = IT.paletteCard(tool.colors);
        dialog.close();
        return placeImages(node,[{...card,name:node.name + '色卡'}],'色卡已放到画布，可当作风格参考');
      }
      if (kind==='pano-view') {
        const {canvas:view} = {canvas:$('.it-pano',dialog)};
        const shot = {dataUrl:tool.viewer.capture(),width:view.width,height:view.height,name:node.name + '视角'};
        dialog.close();
        return placeImages(node,[shot],'已把当前视角存为节点');
      }
      if (kind==='collage') {
        const painted = await paintCollage(tool,2048);
        if (imageTool!==tool || !painted) return;
        const first = lookup(tool.ids[0]);
        dialog.close();
        return placeImages(first,[{dataUrl:painted.toDataURL('image/png'),width:painted.width,height:painted.height,name:'拼图'}],'拼图已放到画布，⌘Z 可撤销');
      }
    } catch (error) { report(error); }
    finally { tool.busy = false; }
  }

  // 新图片作为参考节点放在来源右侧的空地；切分按原来的行列排。
  function placeImages(source,images,message) {
    const size = images.map((image) => G.mediaCardSize({type:'reference',...image}));
    const stepX = Math.max(...size.map((item) => item.width)) + 40, stepY = Math.max(...size.map((item) => item.height)) + 72;
    const columns = Math.max(...images.map((image) => image.col ?? 0)) + 1, rows = Math.max(...images.map((image) => image.row ?? 0)) + 1;
    const x = source.x + dimensionsOf(source).w + 110;
    let y = source.y;
    const area = {w:columns*stepX,h:rows*stepY};
    for (let turn = 0; turn<60; turn++) {
      const hit = state.nodes.find((node) => { const {w,h} = dimensionsOf(node); return node.x<x+area.w && node.x+w+40>x && node.y<y+area.h && node.y+h+40>y; });
      if (!hit) break;
      y = hit.y + dimensionsOf(hit).h + 72;
    }
    const made = step(() => images.map(({name,dataUrl,width,height,col=0,row=0}) => G.addNode(state,'reference',{name,dataUrl,width,height,x:x+col*stepX,y:y+row*stepY})));
    if (made.length>1) setGroup(made.map((node) => node.id));
    else setSelection('node',made[0].id);
    renderGraph();
    reveal(made[0]);
    persistNow();
    toast(message);
    return made;
  }

  // 多宫格和全景：新建一个写好提示词的生图节点，和手动新建的节点完全一样，可以再改。
  function placeGridNode(tool) {
    const {node} = tool;
    const generator = step(() => {
      const made = G.derive(state,node.id);
      const edge = state.edges.find((item) => item.target===made.id && item.source===node.id);
      if (tool.kind==='panorama') {
        Object.assign(made,{name:'全景',ratio:'custom',resolution:'2K',customWidth:3072,customHeight:1536});
        made.fields.subject = IT.panoramaPrompt(tool.text);
        G.setRole(state,edge.id,'构图参考');
      } else {
        const preset = IT.grids[tool.preset], {rows,cols} = tool;
        const cell = preset.ratio && tool.preset!=='turnaround' ? 16/9 : node.width/node.height;
        Object.assign(made,{name:preset.label,resolution:'4K',ratio:tool.preset==='turnaround' ? preset.ratio : IT.gridRatio(cell,rows,cols,G.ratios)});
        made.fields.subject = IT.gridPrompt(tool.preset,tool);
        G.setRole(state,edge.id,preset.role);
      }
      return made;
    });
    dialog.close();
    setSelection('node',generator.id);
    renderGraph();
    reveal(generator);
    return generator;
  }

  // ---- 拼图 ----
  const collageColumns = (count) => count<=3 ? Math.max(1,count) : Math.ceil(Math.sqrt(count));
  function openCollage(ids) {
    const chosen = ids.filter((id) => canEditImage(lookup(id))).slice(0,36);
    showImageTool({kind:'collage',ids:chosen,columns:collageColumns(chosen.length),gap:16,ratio:'first',fit:'cover',background:'#ffffff'});
  }
  async function paintCollage(tool,edge) {
    const nodes = tool.ids.map(lookup).filter(Boolean);
    if (!nodes.length) return null;
    const pictures = await Promise.all(nodes.map((node) => loadPicture(node.dataUrl)));
    const ratio = tool.ratio==='first' ? nodes[0].width/nodes[0].height : tool.ratio.split(':').reduce((w,h) => w/h);
    const layout = IT.collageLayout(nodes,{columns:tool.columns,gap:Math.round(tool.gap*edge/2048),ratio,fit:tool.fit,edge});
    return IT.drawCollage(pictures,layout,tool.background);
  }

  // ================= 图层：变形、合并、上下移、输出 =================
  const adjustZero = () => ({brightness:0,contrast:0,hue:0,saturation:0,feather:0,...IT.layerMoves});

  // 微调和变形都从同一份底图重算，反复拖动不会越来越糊。
  async function applyLayerAdjust(node,layer,patch) {
    if (!layer?.dataUrl || layerRunBusy(node)) return;
    const key = node.id + ':' + layer.id;
    let memory = adjustMemory.get(key);
    if (!memory || memory.result!==layer.dataUrl) memory = {base:layer.dataUrl,result:layer.dataUrl,values:adjustZero(),turn:0};
    memory.values = {...memory.values,...patch};
    const turn = memory.turn = (memory.turn || 0) + 1;
    adjustMemory.set(key,memory);
    try {
      const values = {...memory.values};
      let url = await R.adjustLayer(memory.base,values);
      if (IT.layerMoved(values)) url = IT.transformLayer(await loadPicture(url),node.width,node.height,values);
      if (memory.turn!==turn || adjustMemory.get(key)!==memory || lookup(node.id)!==node || !layerList(node).includes(layer) || !url) return;
      memory.result = url;
      step(() => G.updateLayer(state,node.id,layer.id,{dataUrl:url}));
      refreshLayers(node);
    } catch (error) { report(error); }
  }

  function refreshLayers(node) {
    compositeCache.delete(node.id);
    if (layerView) layerView.paintKey = '';
    renderGraph();
    renderBar();
    renderLayerView();
    persistNow();
  }

  function flipLayer(node,layer,axis) {
    const memory = adjustMemory.get(node.id + ':' + layer.id);
    const current = memory?.result===layer.dataUrl ? memory.values : adjustZero();
    if (axis==='turn') return applyLayerAdjust(node,layer,{rotate:current.rotate>=180 ? current.rotate-270 : current.rotate+90});
    return applyLayerAdjust(node,layer,{[axis]:current[axis] ? 0 : 1});
  }

  function shiftLayer(node,layerId,offset) {
    const from = layerList(node).findIndex((layer) => layer.id===layerId);
    const to = from + offset;
    if (from<0 || to<0 || to>=layerList(node).length || layerList(node)[to].id===otherId() || layerId===otherId()) return;
    step(() => G.moveLayer(state,node.id,layerId,to));
    refreshLayers(node);
  }

  async function mergeLayerDown(node,layerId) {
    const layers = layerList(node), at = layers.findIndex((layer) => layer.id===layerId);
    const upper = layers[at], lower = layers[at-1];
    if (!upper?.dataUrl || !lower?.dataUrl || layerRunBusy(node)) return;
    try {
      const part = partById(node,upper.id), target = partById(node,lower.id);
      const [merged,labels] = await Promise.all([
        R.compositeLayers([{...lower,visible:true},{...upper,visible:true}],node.width,node.height),
        node.labelMap && part ? R.decodeLabelMap(node.labelMap,{width:node.width,height:node.height}).then((map) => R.encodeLabelMap(R.remapLabels(map,{[part.index]:target ? target.index : 0}))) : null,
      ]);
      if (lookup(node.id)!==node || layerRunBusy(node) || layerList(node)[at]!==upper || layerList(node)[at-1]!==lower) return;
      step(() => G.mergeLayerDown(state,node.id,upper.id,merged,labels));
      for (const id of [upper.id,lower.id]) adjustMemory.delete(node.id + ':' + id);
      layerSel = {id:node.id,layer:lower.id};
      refreshLayers(node);
      toast('「' + upper.name + '」已并入「' + lower.name + '」，⌘Z 可撤销');
    } catch (error) { report(error); }
  }

  async function flattenLayers(node) {
    const shown = layerList(node).filter((layer) => layerVisible(layer) && layer.dataUrl);
    if (!shown.length) return toast('没有可见的图层');
    try {
      const dataUrl = await R.compositeLayers(shown,node.width,node.height);
      if (lookup(node.id)!==node) return;
      closeLayerView();
      placeImages(node,[{dataUrl,width:node.width,height:node.height,name:node.name + '合成'}],'已合成 ' + shown.length + ' 个图层，⌘Z 可撤销');
    } catch (error) { report(error); }
  }

  function extractAllLayers(node) {
    const shown = layerList(node).filter((layer) => layerVisible(layer) && layer.dataUrl && layer.status==='ready');
    if (!shown.length) return toast('没有可见的图层');
    closeLayerView();
    placeImages(node,shown.map((layer,index) => ({dataUrl:layer.dataUrl,width:node.width,height:node.height,name:layer.name,col:index%4,row:Math.floor(index/4)})),'已拖出 ' + shown.length + ' 个图层，⌘Z 可撤销');
  }

  function layerMoveHtml(node,layer,values,busy) {
    const attrs = ' data-id="' + esc(node.id) + '" data-layer="' + esc(layer.id) + '"';
    const small = (action,label,value,mark,off=false) => '<button type="button" class="button" data-action="' + action + '" data-value="' + value + '"' + attrs + (busy || off ? ' disabled' : '') + '>' + (mark ? icon(mark) : '') + label + '</button>';
    const layers = layerList(node), at = layers.indexOf(layer), fixed = layer.id===otherId();
    const below = layers[at-1];
    const sliders = [['dx','左右',-100,100],['dy','上下',-100,100],['scale','缩放',10,300],['rotate','旋转',-180,180],['opacity','不透明',0,100]];
    return '<div class="lc-sec" aria-label="变形「' + esc(layer.name) + '」"><div class="lc-sec-head"><strong>位置与变形</strong></div>' +
      '<div class="lc-tools">' + small('layer-flip','左右翻转','flipX','flip') + small('layer-flip','上下翻转','flipY','') + small('layer-flip','转 90°','turn','redo') + '</div>' +
      sliders.map(([name,label,min,max]) => '<label class="ctl-row"><span>' + label + '</span><input type="range" min="' + min + '" max="' + max + '" step="1" value="' + values[name] + '" data-adjust="' + name + '"' + attrs + ' aria-label="' + label + '"' + (busy ? ' disabled' : '') + '><output>' + values[name] + '</output></label>').join('') +
      '<div class="lc-tools">' + small('layer-shift','上移',1,'arrowup',fixed || at===layers.length-1) + small('layer-shift','下移',-1,'',fixed || at<=0 || below?.id===otherId()) +
        small('layer-merge','向下合并','','layers',!below?.dataUrl || !layer.dataUrl) + '</div></div>';
  }
