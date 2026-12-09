  const flowLabels = {character:'角色原图',layers:'图层组',proportions:'比例调整',flat:'平涂设计图',
    generate:'生图',result:'候选与定稿',reshape:'成稿比例修型',style:'主风格图',face:'脸部裁片'};
  const flowPrimary = {layers:'编辑分区',proportions:'编辑比例',flat:'制作平涂',generate:'准备生成',result:'复核结果',reshape:'编辑比例'};
  const flowButton = (action,label,id,value='') => '<button type="button" class="button" data-action="flow-' + action +
    '" data-id="' + esc(id || '') + '" data-value="' + esc(value) + '">' + esc(label) + '</button>';

  function flowGenerationWarning(node) {
    return node.flow.generationWarning==='flat-reference-too-similar'
      ? '<p class="flow-generation-warning"><strong>结果与平涂参考过于相似</strong>。可回到生图卡重新生成。</p>' : '';
  }

  function flowOwner(node) {
    return state.nodes.find((item) => item.type==='generate' && item.flow?.id===node.flow?.id);
  }

  function flowNav(node) {
    const direct = node.flow || state.edges.filter((edge) => edge.source===node.id)
      .map((edge) => lookup(edge.target)?.flow).find((flow) => flow?.step==='layers');
    if (!direct) return '';
    const index = G.flowSteps.indexOf(node.flow?.step || 'character');
    const owner = state.nodes.find((item) => item.type==='generate' && item.flow?.id===direct.id);
    const nodes = state.nodes.filter((item) => item.flow?.id===direct.id);
    const sequential = G.flowSteps.map((step) => step==='character'
      ? G.flowInputs(state,nodes.find((item) => item.flow.step==='layers') || {id:''})[0]?.node
      : step==='result' ? lookup(owner?.flow.accepted) || nodes.find((item) => item.flow.step===step)
        : nodes.find((item) => item.flow.step===step));
    const current = index<0 ? node.flow.step==='reshape' ? 5 : 4 : index;
    const before = sequential[current-1], after = sequential[current+1];
    return '<div class="flow-nav">' + (before ? flowButton('goto','上一步',before.id) : '<span></span>') +
      '<strong>' + esc(flowLabels[node.flow?.step || 'character']) + '</strong>' +
      (after ? flowButton('goto','下一步',after.id) : '<span></span>') + '</div>';
  }

  function flowVisualKey(node) {
    const owner = flowOwner(node);
    assureFlowUsage(node.flow.id);
    return [flowRunControllers.get(node.flow.id)?.phase,node.flow.step,node.dataUrl,node.width,node.height,node.status,node.error,node.flow.published?.revision,
      node.flow.published && Boolean(G.flowPublished(state,node)),node.flow.attempt?.id,node.flow.generationWarning,node.flow.review?.metrics && flowMetricText(node.flow.review.metrics),owner?.flow.accepted,owner?.flow.final,
      node.type==='generate' ? G.flowSourceRevision(state,node) : '',flowUsesLabel(node.flow.id)];
  }

  function flowCard(node) {
    const owner = flowOwner(node);
    const publication = node.flow.published;
    const status = node.type==='result' ? owner?.flow.final===node.id ? '定稿' : owner?.flow.accepted===node.id ? '当前底稿'
      : node.flow.archived ? '旧版本候选' : node.error || (node.dataUrl ? '待复核' : node.status==='running' ? '正在生成…' : '等待生成')
      : publication ? G.flowPublished(state,node) ? '已确认' : '输入已变化 · 需重新确认' : '待准备';
    const image = publication?.dataUrl;
    const preview = image ? '<img class="flow-card-image" src="' + esc(image) + '" alt="已保存的预览">' : '';
    const controls = node.type==='generate'
      ? '<div class="flow-slots"><span data-flow-slot="main">' + esc(G.flowStyleInputs(state,node).main?.dataUrl ? G.flowStyleInputs(state,node).main.name : '拖入主风格图') +
        '</span><span data-flow-slot="face">' + esc(G.flowStyleInputs(state,node).face?.dataUrl ? G.flowStyleInputs(state,node).face.name : '拖入脸部裁片（可选）') + '</span></div>' : '';
    return '<div class="flow-card">' + (node.type==='result' && node.dataUrl ? media(node) : preview) +
      '<div class="flow-card-status"><span>' + esc(status) + '</span><span>' +
      esc(node.flow.attempt?.sequence ? '第 ' + node.flow.attempt.sequence + ' 次' : flowUsesLabel(node.flow.id)) + '</span></div>' +
      flowGenerationWarning(node) +
      (node.flow.published?.metrics || node.flow.review?.metrics ? '<p class="item-note">' + esc(flowMetricText(node.flow.published?.metrics || node.flow.review?.metrics)) + '</p>' : '') +
      (node.flow.published?.unassigned!==undefined ? '<p class="item-note">' + node.flow.published.parts.length + ' 部位 · 未分区 ' + node.flow.published.unassigned + ' 像素</p>' : '') +
      (node.type==='restyle-flat' && image ? '<p class="item-note">' + shownSize(publication.width,publication.height) + ' · ' + (publication.palette?.length || 0) + ' 材质 · ' + (publication.warnings?.length || 0) + ' 项待查</p>' : '') +
      controls + flowButton('open',flowPrimary[node.flow.step] || '打开',node.id) +
      '<div class="flow-card-actions">' + flowButton('usage','查看用量',node.id) +
      (flowRunControllers.get(node.flow.id)?.phase==='dispatch' ? flowButton('cancel','取消请求',node.id) : '') + '</div></div>';
  }

  async function flowDrop(node,file,slot='main') {
    if (node.type==='reference') return importReferences([file],{id:node.id});
    const image = await R.readReference(file);
    if (!image.dataUrl || image.media?.kind==='video') throw new Error('请选择位图参考');
    if (lookup(node.id)!==node) return;
    step(() => {
      const inputs = G.flowStyleInputs(state,node);
      let reference = slot==='face' ? inputs.face : inputs.main;
      if (reference && reference.flow?.id===node.flow.id) {
        const {dataUrl,width,height,media}=image;
        Object.assign(reference,{dataUrl,width,height,media,status:'ready'});
      }
      else {
        if (reference) G.removeEdge(state,G.flowInputs(state,node).find((entry) => entry.node===reference).edge.id);
        reference = G.addNode(state,'reference',{...image,name:slot==='face'?'脸部裁片':'主风格图',x:node.x+(slot==='face'?310:0),y:node.y-354,
          flow:{id:node.flow.id,step:slot==='face'?'face':'style'}});
        G.connect(state,reference.id,node.id,'画风参考');
      }
      node.flow[slot==='face'?'faceStyle':'mainStyle'] = reference.id;
    });
    renderGraph();
    renderBar();
    persistNow();
  }

  const flowUsageCache=new Map();
  const flowRunControllers=new Map();
  const flowUsageLoading=new Map();
  const flowUsageBroadcast=typeof BroadcastChannel==='function' ? new BroadcastChannel('canvas-restyle-flow-usage') : null;
  const flowStageNames={partition:'自动分区',generate:'整图生图',repaint:'局部重绘'};
  const flowOutcomes={reserved:'待发送',sent:'处理中',success:'成功',failed:'失败',unknown:'状态待确认',skipped:'未执行'};
  flowUsageBroadcast?.addEventListener('message',({data}) => {
    if (typeof data==='string' && state?.nodes.some((node) => node.flow?.id===data)) refreshFlowUsage(data).catch(() => {});
  });
  addEventListener('pagehide',() => {
    for (const entry of flowRunControllers.values()) entry.controller.abort();
  });

  function flowUsesLabel(id) {
    const figures=flowUsageCache.get(id)?.counts;
    if (!figures) return '已用 0 次';
    return '已用 ' + figures.total + ' 次 · 整图 ' + figures.generate + ' / 重绘 ' + figures.repaint + ' / 自动分区 ' +
      figures.partition + (figures.unknown?' · '+figures.unknown+' 次状态待确认':'') + (figures.pending?' · 请求处理中':'');
  }

  function setFlowUsage(id,usage) {
    flowUsageCache.set(id,usage);
    if (state?.nodes.some((node) => node.flow?.id===id)) {
      renderGraph();
      const text=$('#dialog [data-flow-usage]');
      if (text && lookup(selected?.id)?.flow?.id===id) text.textContent=flowUsesLabel(id);
    }
  }

  function refreshFlowUsage(id) {
    if (flowUsageLoading.has(id)) return flowUsageLoading.get(id);
    const request=R.flowUsage(id).then((usage) => { setFlowUsage(id,usage); return usage; })
      .finally(() => flowUsageLoading.delete(id));
    flowUsageLoading.set(id,request);
    return request;
  }

  function assureFlowUsage(id) {
    if (!flowUsageCache.has(id) && !flowUsageLoading.has(id)) {
      // Set a sentinel on unavailable storage so painting cards does not start a retry loop.
      refreshFlowUsage(id).catch(() => { if (!flowUsageCache.has(id)) flowUsageCache.set(id,null); });
    }
  }

  async function runFlowModel(node,stage,summary,work) {
    const id=node.flow.id;
    if (flowRunControllers.has(id)) return null;
    const controller=new AbortController();
    flowRunControllers.set(id,{controller,phase:'confirm'});
    const revision=stage==='repaint'?G.flowImageRevision(node):G.flowSourceRevision(state,node);
    const endpoint=stage==='repaint'?new URL('/repaint',location.href).href:generationTarget();
    const local=Boolean(localGenerationEndpoint && endpoint===new URL(stage==='repaint'?'/repaint':'/generate',location.href).href);
    try {
      await refreshFlowUsage(id);
      const details=flowUsesLabel(id) + '。' + (summary?'本次：'+summary+'。':'') + '将提交 1 次' + flowStageNames[stage] + '。';
      const confirmed=await askConfirm(flowStageNames[stage]+' · 1 次',details,'调用 1 次','spark');
      if (!confirmed || controller.signal.aborted) return null;
      const current=stage==='repaint'?G.flowImageRevision(node):G.flowSourceRevision(state,node);
      if (lookup(node.id)!==node || !revision || revision!==current) throw new Error('输入版本已变化，请重新确认。');
      flowRunControllers.get(id).phase='dispatch';
      renderGraph();
      const result=await R.runFlowAttempt(id,{stage,endpoint,inputRevision:revision,local},(attempt) => work({signal:controller.signal,attempt}),{
        signal:controller.signal,onUsage:(usage) => { setFlowUsage(id,usage); flowUsageBroadcast?.postMessage(id); },
      });
      if (controller.signal.aborted) return null;
      return result;
    } finally {
      flowRunControllers.delete(id);
      renderGraph();
      refreshFlowUsage(id).catch(() => {});
    }
  }

  async function openFlowUsage(node) {
    const usage=await refreshFlowUsage(node.flow.id);
    showDialog('流程用量','<p>' + esc(flowUsesLabel(node.flow.id)) + '</p>' +
      (usage.records.length?'<ul class="flow-use-records">' + usage.records.map((record) => '<li>' +
        esc(flowStageNames[record.stage] || '请求') + ' · ' + esc(flowOutcomes[record.outcome]) + ' · ' +
        esc(new Date(record.time).toLocaleString('zh-CN')) + (record.detail?' · '+esc(record.detail):'')+'</li>').join('') + '</ul>':
        '<p>还没有模型调用记录。</p>'));
  }

  function openFlowEditor(node) {
    if (!node?.flow) return;
    if (node.type==='layers') return openFlowLayers(node);
    if (node.type==='restyle-proportions') return openFlowProportions(node);
    if (node.type==='restyle-flat') return openFlowFlat(node);
    if (node.type==='generate') return openFlowGenerate(node);
    if (node.type==='result') return openFlowResult(node);
  }

  function flowAction(command,node,value,control) {
    if (command==='flow-new') {
      const layers = step(() => G.makeRestyleFlow(state,node,freeSpot()));
      panelKind = null;
      renderPanel();
      setSelection('node',layers.id);
      reveal(layers,true);
      persistNow();
      return;
    }
    if (!node) return;
    if (command==='flow-goto') {
      setSelection('node',node.id);
      reveal(node,true);
    } else if (command==='flow-open') return openFlowEditor(node);
    else if (command==='flow-usage') return openFlowUsage(node);
    else if (command==='flow-cancel') {
      flowRunControllers.get(node.flow?.id)?.controller.abort();
      toast('请求已取消。已发送的模型调用可能仍在执行。');
    }
  }

  function flowWorkspace(title,body,tools,footer) {
    showDialog(title,'<fieldset class="flow-editor" aria-label="' + esc(title) + '" disabled>' +
      '<div class="flow-workspace"><section class="flow-stage">' + body + '</section>' +
      '<section class="flow-tools">' + tools + '<p class="flow-message" role="status">正在准备编辑器…</p></section></div>' +
      '<footer class="flow-save">' + footer + '</footer></fieldset>','flow-dialog');
    dialog.scrollTop=0;
    const editor = $('.flow-editor',dialog);
    const root = editor.querySelector('.flow-workspace');
    const show = (message='') => { root.querySelector('.flow-message').textContent=message; };
    const active = () => dialog.open && root.isConnected;
    const listen = (selector,type,handler) => {
      editor.querySelector(selector)?.addEventListener(type,async (event) => {
        if (!active() || event.currentTarget.matches(':disabled')) return;
        try { await handler(event); } catch (error) { if (active()) show(error.message); else report(error); }
      });
    };
    const ready = () => { show(); editor.disabled=false; };
    return {root,show,listen,ready,active};
  }

  const flowControl = (key,label) => '<button type="button" class="button" data-flow-control="' + key + '">' + label + '</button>';
  const flowField = (key) => '[data-flow-control="' + key + '"]';

  function flowPaintSurface(element,{begin,move,end,click}) {
    const point = (event) => {
      const box = element.getBoundingClientRect();
      return [(event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height].map((v) => Math.max(0,Math.min(1,v)));
    };
    let pointer = null;
    element.addEventListener('pointerdown',(event) => {
      if (event.button!==0 || pointer!==null) return;
      event.preventDefault();
      pointer=event.pointerId;
      element.setPointerCapture?.(pointer);
      begin?.(point(event));
    });
    element.addEventListener('pointermove',(event) => { if (event.pointerId===pointer) move?.(point(event)); });
    const stop = (event) => {
      if (event.pointerId!==pointer) return;
      pointer=null;
      if (event.type==='pointerup') click?.(point(event));
      end?.(event.type==='pointerup' ? point(event) : null);
    };
    for (const type of ['pointerup','pointercancel','lostpointercapture']) element.addEventListener(type,stop);
  }

  function flowCanvas(canvas,{width,height,pixels}) {
    canvas.width=width;
    canvas.height=height;
    canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
  }

  const flowIsCurrent = (node,revision) => lookup(node.id)===node && G.flowSourceRevision(state,node)===revision;

  function flowDraft(node,revision,defaults) {
    const saved = node.flow.draft;
    return saved?.sourceRevision===revision ? {...defaults,...saved} : {...defaults,sourceRevision:revision};
  }

  function storeFlowDraft(node,draft) {
    node.flow.draft={...draft};
    persist();
  }

  function commitFlow(node,revision,value) {
    const publication = step(() => G.publishFlow(state,node,revision,value));
    renderGraph();
    renderBar();
    persistNow();
    return publication;
  }

  async function flowGrid(source) {
    return R.imagePixels(source.dataUrl,{maxSide:4096,maxPixels:8_294_400});
  }

  async function openFlowLayers(node) {
    const source = G.flowInputs(state,node)[0]?.node;
    const revision=G.flowSourceRevision(state,node);
    if (!revision) throw new Error('请先载入角色原图。');
    const {root,show,listen,ready} = flowWorkspace('编辑分区',
      '<canvas class="flow-canvas" aria-label="角色原图与标签叠层"></canvas>',
      '<label class="flow-file">导入分区<input type="file" data-flow-control="import" accept="image/png,application/json,.json" multiple></label>' +
      '<label><input type="checkbox" data-flow-control="overlay" checked> 显示标签</label>' +
      '<div class="flow-inline">' + flowControl('recompose','重组对照') + flowControl('auto','自动标注（1 次）') + '</div>' +
      '<p class="item-note">可一次选择标签图、轮廓图、清单及透明图层。阶段二文件名自动识别。列表顺序从底到顶。</p>' +
      '<div class="flow-inline">' + flowControl('add','新增部位') +
      '<label><input type="checkbox" data-flow-control="erase"> 橡皮</label><label><input type="checkbox" data-flow-control="silhouette"> 编辑轮廓</label><label><input type="checkbox" data-flow-control="snap"> 边界吸附</label>' +
      '<label>笔径 <input type="range" min="1" max="80" value="14" data-flow-control="brush"></label></div><div class="flow-parts"></div>',
      flowControl('accept','确认可见层'));
    const grid = await flowGrid(source);
    if (!root.isConnected || !flowIsCurrent(node,revision)) return;
    const {width,height,pixels}=grid;
    const draft=flowDraft(node,revision,{parts:RestyleFlow.validateParts(RestyleFlow.phase2Parts),selected:1,view:'labels'});
    let labels = draft.labels ? await R.decodeLabelMap(draft.labels,grid) : R.emptyLabelMap(width,height);
    let solid = draft.silhouette ? await R.decodeLabelMap(draft.silhouette,grid) : RestyleFlow.foreground(grid,labels);
    let imported = null, paint = null, pending = false;
    if (draft.view==='recomposed' && draft.importedLayers) imported={recomposed:await flowRecomposeLayers(source,draft.parts,draft.importedLayers)};
    const surface = root.querySelector('canvas');
    const controls = (key) => root.querySelector(flowField(key));
    const accept = root.parentElement.querySelector(flowField('accept'));
    const setPending = (value) => {
      pending=value;
      accept.disabled=controls('import').disabled=controls('auto').disabled=value;
    };
    controls('overlay').checked = draft.view!=='source';
    const display = () => {
      const frame = draft.view==='recomposed' && imported?.recomposed ? imported.recomposed :
        controls('overlay').checked ? RestyleFlow.labelPreview(labels,draft.parts,solid,pixels) : pixels;
      flowCanvas(surface,{...grid,pixels:frame});
    };
    const save = async () => {
      draft.labels = await R.encodeLabelMap(labels,grid);
      if (flowIsCurrent(node,revision)) storeFlowDraft(node,draft);
    };
    function list() {
      const items = root.querySelector('.flow-parts');
      items.innerHTML=draft.parts.map((part,i) => '<div class="flow-part-row">' +
        '<label style="--part:' + esc(part.color) + '"><input type="radio" name="flow-part" value="' + part.index + '"' +
        (part.index===draft.selected?' checked':'') + '><span></span></label>' +
        '<input type="text" maxlength="64" data-part-name="' + i + '" value="' + esc(part.name) + '" aria-label="部位名称">' +
        '<button type="button" data-part-move="' + i + '" data-dir="-1"' + (!i?' disabled':'') + ' aria-label="移到底层方向">↑</button>' +
        '<button type="button" data-part-move="' + i + '" data-dir="1"' + (i===draft.parts.length-1?' disabled':'') + ' aria-label="移到顶层方向">↓</button></div>').join('');
    }
    const update = async () => {
      if (!draft.silhouette) solid=RestyleFlow.foreground(grid,labels);
      else for (let i=0;i<labels.length;i++) if (!solid[i]) labels[i]=0;
      display();
      await save();
    };
    root.querySelector('.flow-parts').addEventListener('change',(event) => {
      const {target}=event;
      if (target.name==='flow-part') draft.selected=Number(target.value);
      else if (target.dataset.partName!==undefined) {
        const part = draft.parts[Number(target.dataset.partName)];
        part.name=target.value.trim() || part.name;
        target.value=part.name;
      }
      storeFlowDraft(node,draft);
    });
    root.querySelector('.flow-parts').addEventListener('click',(event) => {
      const button=event.target.closest('[data-part-move]');
      if (!button) return;
      const i=Number(button.dataset.partMove), next=i+Number(button.dataset.dir);
      [draft.parts[i],draft.parts[next]]=[draft.parts[next],draft.parts[i]];
      storeFlowDraft(node,draft);
      list();
    });
    controls('overlay').addEventListener('change',() => {
      draft.view=controls('overlay').checked?'labels':'source';
      display();
      storeFlowDraft(node,draft);
    });
    listen(flowField('recompose'),'click',async () => {
      if (!Object.values(draft.importedLayers || {}).length) throw new Error('请先导入透明图层查看重组。');
      if (draft.view==='recomposed') draft.view='source';
      else {
        imported={...imported,recomposed:await flowRecomposeLayers(source,draft.parts,draft.importedLayers)};
        draft.view='recomposed';
      }
      controls('overlay').checked=false;
      storeFlowDraft(node,draft);
      display();
    });
    listen(flowField('add'),'click',() => {
      const used=new Set(draft.parts.map((part) => part.index));
      const index=Array.from({length:254},(_,i) => i+1).find((value) => !used.has(value));
      if (!index) throw new Error('已达部位数量上限。');
      draft.parts=RestyleFlow.validateParts([...draft.parts,{id:'part_'+index,index,kind:'custom',name:'部位 '+index}]);
      draft.selected=index;
      storeFlowDraft(node,draft);
      list();
    });
    flowPaintSurface(surface,{
      begin: (point) => { if (!pending && !imported?.unresolved) paint=[point]; },
      move: (point) => { if (paint) paint.push(point); },
      end: async (point) => {
        if (!paint || !point) { paint=null; return; }
        const points=[...paint,point].map(([x,y]) => [x*(width-1),y*(height-1)]);
        paint=null;
        setPending(true);
        try {
          const index=controls('erase').checked ? 0 : draft.selected;
          if (controls('silhouette').checked) {
            const editable=R.emptyLabelMap(width,height);
            editable.set(solid);
            solid=R.paintLabel(editable,{mode:'brush',points,index:controls('erase').checked?0:255,radius:Number(controls('brush').value)});
            draft.silhouette=await R.encodeLabelMap(solid,grid);
          } else if (controls('snap').checked) {
            const {segments}=await R.superpixels(source);
            const segmentId=segments[Math.round(points[0][1])*width+Math.round(points[0][0])];
            labels=R.paintLabel(labels,{mode:'segment',segments,segmentId,index});
          } else {
            labels=R.paintLabel(labels,{mode:'brush',points,index,radius:Number(controls('brush').value)});
          }
          if (!controls('erase').checked && !controls('overlay').checked) controls('overlay').click();
          await update();
        } catch (error) { show(error.message); } finally { setPending(false); }
      },
    });
    listen(flowField('import'),'change',async (event) => {
      const files=[...event.target.files];
      event.target.value='';
      if (pending || !files.length) return;
      setPending(true);
      try {
        show('正在导入分区…');
        const manifest=files.find((file) => /\.json$/i.test(file.name));
        const silhouetteFile=files.find((file) => /^silhouette(?:-source)?\.png$/i.test(file.name));
        const labelFile=files.find((file) => /^labels(?:-source)?\.png$/i.test(file.name)) ||
          (files.length===1 && !silhouetteFile && !RestyleFlow.phase2Parts.some(({file}) => file===files[0].name) ? files[0] : null);
        let listParts=draft.parts;
        if (manifest) {
          const data=JSON.parse(await manifest.text());
          if (data.version!==1 || data.width!==width || data.height!==height) throw new Error('清单版本或图像尺寸不符。');
          listParts=RestyleFlow.validateParts(data.parts);
        }
        const labelsFileUrl=labelFile && labelFile!==manifest ? await flowFileUrl(labelFile) : '';
        const incoming=labelsFileUrl && await R.decodeLabelMap(labelsFileUrl,grid);
        const silhouetteUrl=silhouetteFile && await flowFileUrl(silhouetteFile);
        const contour=silhouetteUrl && await R.decodeLabelMap(silhouetteUrl,grid);
        if (contour && contour.some((value) => value!==0 && value!==255)) throw new Error('角色轮廓只接受灰度 0 和 255。');
        const bitmaps=new Map();
        for (const file of files.filter((item) => item!==manifest && item!==labelFile && item!==silhouetteFile)) {
          const url=await flowFileUrl(file);
          const bitmap=await R.imagePixels(url);
          if (bitmap.width!==width || bitmap.height!==height) throw new Error(file.name + ' 尺寸与原图不符。');
          const alpha=Uint8Array.from({length:width*height},(_,i) => bitmap.pixels[4*i+3]);
          if (!alpha.some((a) => a===0) || !alpha.some(Boolean)) throw new Error(file.name + ' 必须是包含透明区的非空图层。');
          bitmaps.set(file.name,{url,alpha,bitmap});
        }
        const selected = new Map();
        for (const [name,bitmap] of bitmaps) {
          let part=listParts.find((item) => item.file===name);
          if (!part) {
            const choices=listParts.filter((item) => !selected.has(item.id));
            const id=await flowChoosePart(root,name,choices);
            if (!id || !root.isConnected) return;
            part=listParts.find((item) => item.id===id);
          }
          if (selected.has(part.id)) throw new Error('同一部位只能绑定一张透明层。');
          selected.set(part.id,bitmap);
        }
        const alpha=new Map([...selected].map(([id,{alpha}]) => [id,alpha]));
        if (!incoming && !alpha.size && !contour) throw new Error('请选择标签、轮廓或透明层 PNG。');
        if (contour && !incoming && !alpha.size) {
          if (labels.some((value,i) => value && !contour[i])) throw new Error('现有部位标签超出导入的角色轮廓。');
          solid=contour;
          draft.silhouette=silhouetteUrl;
          await update();
          show('已导入角色轮廓。');
          return;
        }
        const proposed=RestyleFlow.partition(grid,listParts,incoming,alpha);
        if (proposed.mismatches) throw new Error('透明层与标签覆盖不一致（' + proposed.mismatches + ' 像素归属冲突）。');
        draft.parts=listParts;
        list();
        const applyImport=async (resolved) => {
          if (contour && resolved.some((value,i) => value && !contour[i])) throw new Error('导入标签超出角色轮廓。');
          labels=resolved;
          if (contour) { solid=contour; draft.silhouette=silhouetteUrl; }
          else draft.silhouette='';
          draft.importedLayers=Object.fromEntries([...selected].map(([id,{url}]) => [id,url]));
          imported={recomposed:await flowRecomposeLayers(source,draft.parts,draft.importedLayers),unresolved:false};
          await update();
          show('已导入分区。' + (selected.size ? '可切换查看透明层重组。' : ''));
        };
        if (proposed.labels) await applyImport(proposed.labels);
        else {
          imported={unresolved:true};
          show('透明层重叠 ' + proposed.overlap + ' 像素。请调整顺序，然后确认顶层优先。');
          const priority=document.createElement('button');
          priority.type='button';
          priority.className='button';
          priority.textContent='采用顶层覆盖';
          root.querySelector('.flow-message').append(' ',priority);
          priority.onclick=async () => {
            if (pending) return;
            setPending(true);
            try { await applyImport(RestyleFlow.partition(grid,draft.parts,null,alpha,true).labels); }
            catch (error) { show(error.message); }
            finally { setPending(false); }
          };
        }
        if (selected.size && !imported.unresolved) {
          const compare=document.createElement('button');
          compare.type='button';
          compare.className='button';
          compare.textContent='切换重组对照';
          root.querySelector('.flow-message').append(' ',compare);
          compare.onclick=() => { draft.view=draft.view==='recomposed'?'source':'recomposed'; controls('overlay').checked=false; display(); };
        }
      } finally { setPending(false); }
    });
    listen(flowField('auto'),'click',async () => {
      if (pending) return;
      setPending(true);
      try {
        const endpoint=generationTarget();
        if (!endpoint) throw new Error('本机生图服务不可用。');
        const result=await runFlowModel(node,'partition',draft.parts.map((part) => part.name).join('、'),async ({signal}) => {
          const map=await R.requestPartMap(endpoint,{source,parts:draft.parts},{signal,execute:flowExecute});
          return R.decodePartMap(map,source,draft.parts);
        });
        if (!result) return openFlowLayers(node);
        if (!flowIsCurrent(node,revision)) {
          if (lookup(node.id)===node) {
            const candidate=await R.encodeLabelMap(result.image);
            node.flow.previousPartitions=[...(node.flow.previousPartitions || []),{sourceRevision:revision,attempt:result.attempt,labels:candidate,parts:draft.parts}];
            persistNow();
          }
          return;
        }
        labels=result.image;
        draft.importedLayers={};
        await update();
        await openFlowLayers(node);
      } finally { setPending(false); }
    });
    listen(flowField('accept'),'click',async () => {
      if (pending) return;
      if (imported?.unresolved) throw new Error('请先确认重叠透明层的优先级。');
      setPending(true);
      try {
        const layers=[];
        const parts=structuredClone(draft.parts);
        let unassigned=0;
        show('正在保存可见层与对齐标签…');
        for (let i=0;i<labels.length;i++) if (solid[i] && !labels[i]) unassigned++;
        for (const part of [{id:'other',name:'其他',index:0},...parts]) {
          if (part.index ? !labels.includes(part.index) : !unassigned) continue;
          const supplied=draft.importedLayers?.[part.id];
          const imported=supplied && await R.imagePixels(supplied);
          const image=flowCutPixels(pixels,labels,solid,part.index,imported?.pixels);
          layers.push({id:part.id,name:part.name,status:'ready',visible:true,dataUrl:await R.pixelPng(width,height,image)});
        }
        const labelUrl=await R.encodeLabelMap(labels,grid);
        const silhouette=await R.encodeLabelMap(solid,grid);
        const dataUrl=await R.pixelPng(width,height,pixels);
        if (!flowIsCurrent(node,revision)) throw new Error('原图已变化，请重开分区编辑器。');
        step(() => {
          G.publishFlow(state,node,revision,{dataUrl,width,height,partLabels:labelUrl,silhouette,parts,layers,unassigned});
          Object.assign(node,{width,height,parts,stage:'done',labelMap:labelUrl,layers});
        });
        if (dialog.open && root.isConnected) dialog.close();
        renderGraph(); renderBar(); persistNow();
      } finally { setPending(false); }
    });
    list();
    display();
    ready();
  }

  function flowCutPixels(pixels,labels,solid,index,imported) {
    const layer=new Uint8ClampedArray(pixels.length);
    for (let i=0;i<labels.length;i++) if (solid[i] && labels[i]===index) {
      const at=i*4;
      const input=imported?.[at+3] ? imported : pixels;
      layer[at]=input[at]; layer[at+1]=input[at+1]; layer[at+2]=input[at+2]; layer[at+3]=input[at+3];
    }
    return layer;
  }

  function flowFileUrl(file) {
    return new Promise((resolve,reject) => {
      const reader=new FileReader();
      reader.onload=() => resolve(reader.result);
      reader.onerror=() => reject(new Error('无法读取所选文件。'));
      reader.readAsDataURL(file);
    });
  }

  async function flowRecomposeLayers(source,parts,layers) {
    const {width,height}=source;
    const canvas=document.createElement('canvas');
    canvas.width=width; canvas.height=height;
    const context=canvas.getContext('2d');
    for (const {id} of parts) if (layers[id]) {
      const bitmap=await createImageBitmap(await (await fetch(layers[id])).blob());
      try { context.drawImage(bitmap,0,0); } finally { bitmap.close(); }
    }
    return context.getImageData(0,0,width,height).data;
  }

  function flowChoosePart(root,name,choices) {
    return new Promise((resolve) => {
      const message=root.querySelector('.flow-message');
      message.textContent='为 ' + name + ' 选择部位 ';
      const select=document.createElement('select');
      for (const part of choices) select.add(new Option(part.index + ' · ' + part.name,part.id));
      const confirm=document.createElement('button');
      confirm.type='button';
      confirm.textContent='绑定';
      const cancel=document.createElement('button');
      cancel.type='button';
      cancel.textContent='取消导入';
      message.append(select,confirm,cancel);
      const close=() => resolve(null);
      dialog.addEventListener('close',close,{once:true});
      const finish=(value) => {
        dialog.removeEventListener('close',close);
        resolve(value);
      };
      confirm.onclick=() => finish(select.value);
      cancel.onclick=() => finish(null);
    });
  }

  const flowPointLabels = {headTop:'头冠',chin:'下巴',neck:'颈根',hipL:'画面左髋',hipR:'画面右髋',hipLine:'整条髋线',
    kneeL:'画面左膝',kneeR:'画面右膝',ankleL:'画面左踝',ankleR:'画面右踝',footL:'画面左脚底',footR:'画面右脚底',
    hem:'裙摆下缘',tailL:'画面左马尾外缘',tailR:'画面右马尾外缘',soleL:'画面左足最低像素',soleR:'画面右足最低像素'};
  const proportionWorker = /* WARP_WORKER */ null;
  function flowWarp(grid,plan) {
    if (typeof Worker!=='function' || !proportionWorker) return Promise.resolve(RestyleWarp.flowRender(grid,plan));
    const script=proportionWorker + '\nself.onmessage = ({data:[grid,plan]}) => {const result=RestyleWarp.flowRender(grid,plan);self.postMessage(result,[result.pixels.buffer, result.labels?.buffer, result.silhouette?.buffer].filter(Boolean));};';
    const url=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
    return new Promise((resolve,reject) => {
      let worker;
      const finish=() => { worker?.terminate(); URL.revokeObjectURL(url); };
      try {
        worker=new Worker(url);
        worker.onmessage=({data}) => { finish(); resolve(data); };
        worker.onerror=() => { finish(); reject(new Error('比例变形工作器未能完成预览。')); };
        worker.postMessage([grid,plan]);
      } catch (error) { finish(); reject(error); }
    });
  }

  function flowSmallGrid(grid) {
    const ratio=Math.min(1,560/Math.max(grid.width,grid.height));
    if (ratio===1) return grid;
    const width=Math.round(grid.width*ratio),height=Math.round(grid.height*ratio);
    const pixels=new Uint8ClampedArray(width*height*4);
    const labels=grid.labels && new Uint8Array(width*height);
    const silhouette=grid.silhouette && new Uint8Array(width*height);
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      const at=Math.floor((y+0.5)*grid.height/height)*grid.width+Math.floor((x+0.5)*grid.width/width);
      const i=y*width+x;
      pixels.set(grid.pixels.subarray(at*4,at*4+4),i*4);
      if (labels) labels[i]=grid.labels[at];
      if (silhouette) silhouette[i]=grid.silhouette[at];
    }
    return {width,height,pixels,labels,silhouette,parts:grid.parts};
  }

  function flowMetricText(metrics) {
    const number=(value,digits) => value==null?'不可测':value.toFixed(digits);
    return '头身 ' + number(metrics.heads,2) + ' · 腿长 ' + (metrics.legRatio==null?'不可测':number(metrics.legRatio*100,2)+'%') +
      ' · 双马尾 ' + (metrics.span==null?'不可测':metrics.span+' 像素（'+number(metrics.spanRatio*100,1)+'%，'+metrics.spanMethod+'）') +
      ' · 脚底留白 ' + (metrics.clearance==null?'不可测':metrics.clearance+' 像素（'+metrics.clearanceMethod+'）');
  }

  async function openFlowProportions(node) {
    const upstream=G.flowInputs(state,node)[0]?.node;
    const reshape=node.flow.step==='reshape';
    const source=reshape ? upstream : G.flowPublished(state,upstream);
    const revision=G.flowSourceRevision(state,node);
    if (!source?.dataUrl || !revision) throw new Error(reshape?'当前底稿不可用。':'请先确认可见层。');
    const {root,show,listen,ready,active}=flowWorkspace(reshape?'成稿比例修型':'编辑比例',
      '<div class="flow-inline">' + flowControl('source','原图') + flowControl('compare','原图与变形') + flowControl('warped','变形图') +
      '<label><input type="checkbox" data-flow-control="labels"> 标签边界</label><label>缩放 <input type="range" min="1" max="3" step="0.1" value="1" data-flow-control="zoom"></label></div>' +
      '<div class="flow-proportion-images"><canvas class="flow-canvas" data-flow-source tabindex="0" aria-label="比例关键点，方向键微调"></canvas>' +
      '<canvas class="flow-canvas" data-flow-warped aria-label="变形预览" hidden></canvas></div>',
      '<div class="flow-inline">' + flowControl('detect','本机识别（0 次）') + flowControl('preset','实验比例') + '</div>' +
      '<div class="flow-inline"><label>目标头身 <input type="number" data-flow-control="heads" min="2" max="12" step="0.01" placeholder="保留原值"></label>' +
      '<label>腿长 % <input type="number" data-flow-control="leg" min="10" max="95" step="0.01" placeholder="保留原值"></label></div>' +
      '<label>锚点 <select data-flow-control="anchor"><option value="both">锁定脚底与头冠</option><option value="feet">锁定脚底</option><option value="crown">锁定头冠</option></select></label>' +
      (reshape?'<label><input type="checkbox" data-flow-control="skirt"> 仅调裙下</label>':'') +
      '<label>关键点 <select data-flow-control="point">' + Object.entries(flowPointLabels).map(([key,label]) => '<option value="' + key + '">' + label + '</option>').join('') + '</select></label>' +
      '<div class="flow-inline">' + flowControl('lock','锁定此点') + flowControl('unmark','清除此点') + '<span data-flow-point-status></span></div><label><input type="checkbox" data-flow-control="tails"> 手标马尾跨度</label>' +
      '<div data-flow-measures class="flow-measures" role="status">识别中…</div>',
      flowControl('preview','预览变形') + flowControl('apply',reshape?'保存修型候选':'应用比例'));
    const frame=await flowGrid(source);
    if (!active() || !flowIsCurrent(node,revision)) return;
    const labels=source.partLabels ? await R.decodeLabelMap(source.partLabels,frame) : null;
    const silhouette=source.silhouette ? await R.decodeLabelMap(source.silhouette,frame) : RestyleFlow.foreground(frame);
    if (!active() || !flowIsCurrent(node,revision)) return;
    const grid={...frame,labels,silhouette,parts:source.parts || []};
    const small=flowSmallGrid(grid);
    const draft=flowDraft(node,revision,{points:{},auto:{},manual:[],confidence:{},anchor:'both',view:'source',point:'headTop',heads:'',leg:'',zoom:1,tail:false,skirt:false});
    const ui=(key) => root.querySelector(flowField(key));
    const measures=root.querySelector('[data-flow-measures]');
    const transformButtons=['preview','apply'].map((key) => root.parentElement.querySelector(flowField(key)));
    const original=root.querySelector('[data-flow-source]');
    const preview=root.querySelector('[data-flow-warped]');
    let plan, warped, rendering=false, drag=false, latestView=0, detecting=true;
    for (const name of ['anchor','point','heads','leg','zoom']) ui(name).value=draft[name];
    ui('tails').checked=draft.tail;
    if (reshape) ui('skirt').checked=draft.skirt;
    const option=() => ({heads:draft.heads===''?null:Number(draft.heads),legRatio:draft.leg===''?null:Number(draft.leg)/100,anchor:draft.anchor,skirtOnly:draft.skirt});
    const measurements=(points,input) => RestyleWarp.flowMeasure(points,{...input,parts:grid.parts,tail:draft.tail});
    const draw=(surface,input,points,editable) => {
      let pixels=input.pixels;
      if (ui('labels').checked && input.labels) {
        const edges=input.labels.map((label,i,array) => label && (
          i%input.width===0 || array[i-1]!==label || array[i+1]!==label || array[i-input.width]!==label || array[i+input.width]!==label) ? label : 0);
        pixels=RestyleFlow.labelPreview(edges,grid.parts,null,pixels);
      }
      flowCanvas(surface,{...input,pixels});
      const context=surface.getContext('2d');
      const {width,height}=input;
      context.lineWidth=Math.max(1,width/360);
      const fixedFeet=[points.footL,points.footR].filter(Boolean);
      if (fixedFeet.length===2) {
        context.strokeStyle='#6bd3c2';
        context.setLineDash([5,4]);
        const row=Math.max(...fixedFeet.map((p) => p[1]))*(height-1);
        context.beginPath(); context.moveTo(0,row); context.lineTo(width,row); context.stroke();
        context.setLineDash([]);
      }
      for (const [key,point] of Object.entries(points)) {
        if (!flowPointLabels[key]) continue;
        context.fillStyle=draft.manual.includes(key)?'#f3c27e':'#6bd3c2';
        context.strokeStyle=key===draft.point && editable?'#ffffff':'#24252d';
        context.beginPath();
        context.arc(point[0]*(width-1),point[1]*(height-1),Math.max(2.5,width/125),0,Math.PI*2);
        context.fill(); context.stroke();
      }
    };
    const status=() => {
      if (detecting) { measures.textContent='识别中…'; return; }
      const key=draft.point;
      root.querySelector('[data-flow-point-status]').textContent=draft.manual.includes(key)?'已手校并锁定':
        Number.isFinite(draft.confidence[key])?'估测 · 置信度 '+draft.confidence[key].toFixed(2):'尚未标点';
      const auto=measurements(draft.auto,grid), now=measurements(draft.points,grid);
      const mapped=plan && measurements(plan.points,{...grid,labels:null,silhouette:null});
      measures.textContent='原图'+(draft.manual.length?'手校':'估测')+' · '+flowMetricText(now)+
        (draft.manual.length && (auto.heads!=null || auto.legRatio!=null)?'\n原图估测 · '+flowMetricText(auto):'')+
        (mapped?'\n变形映射 · '+flowMetricText({...mapped,span:null,clearance:null}):'');
    };
    const visiblePoints=() => detecting
      ? Object.fromEntries(draft.manual.filter((key) => draft.points[key]).map((key) => [key,draft.points[key]]))
      : draft.points;
    const redraw=() => {
      original.hidden=draft.view==='warped' && Boolean(warped);
      preview.hidden=draft.view==='source' || !warped;
      const percentage=(100*draft.zoom)+'%';
      original.style.setProperty('--flow-image-zoom',percentage);
      preview.style.setProperty('--flow-image-zoom',percentage);
      original.classList.toggle('flow-zoomed',draft.zoom>1);
      preview.classList.toggle('flow-zoomed',draft.zoom>1);
      draw(original,small,visiblePoints(),true);
      if (warped) draw(preview,warped,plan.points,false);
      status();
    };
    const save=() => storeFlowDraft(node,draft);
    const invalidate=() => { latestView++; warped=null; plan=null; save(); redraw(); };
    const selectPoint=(key) => { draft.point=key; ui('point').value=key; save(); redraw(); };
    const movePoint=(point) => {
      if (draft.point==='hipLine') {
        const hipKeys=['hipL','hipR'];
        if (hipKeys.every((key) => draft.points[key])) {
          const mean=(draft.points.hipL[1]+draft.points.hipR[1])/2;
          for (const key of hipKeys) {
            const [x,y]=draft.points[key];
            draft.points[key]=[x,Math.max(0,Math.min(1,y+point[1]-mean))];
          }
        } else for (const [i,key] of hipKeys.entries()) draft.points[key]=[Math.max(0,Math.min(1,point[0]+(i?0.055:-0.055))),point[1]];
        draft.manual=[...new Set([...draft.manual,...hipKeys])];
      } else {
        draft.points[draft.point]=point;
        if (!draft.manual.includes(draft.point)) draft.manual=[...draft.manual,draft.point];
      }
    };
    flowPaintSurface(original,{
      begin: (point) => {
        const nearby=Object.entries(visiblePoints()).filter(([key]) => flowPointLabels[key])
          .sort(([,a],[,b]) => Math.hypot(point[0]-a[0],point[1]-a[1])-Math.hypot(point[0]-b[0],point[1]-b[1]))[0];
        if (draft.point!=='hipLine' && nearby && Math.hypot(point[0]-nearby[1][0],point[1]-nearby[1][1])<0.018) selectPoint(nearby[0]);
        drag=true; movePoint(point); redraw();
      },
      move: (point) => { if (drag) { movePoint(point); redraw(); } },
      end: (point) => { if (drag && point) movePoint(point); drag=false; invalidate(); },
    });
    original.addEventListener('keydown',(event) => {
      const offsets={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
      const shift=offsets[event.key], point=visiblePoints()[draft.point];
      if (!shift || !point) return;
      event.stopPropagation(); event.preventDefault();
      const n=event.shiftKey?10:1;
      movePoint(point.map((value,i) => Math.max(0,Math.min(1,value+n*shift[i]/(i?grid.height:grid.width)))));
      invalidate();
    });
    for (const view of ['source','compare','warped']) listen(flowField(view),'click',() => { draft.view=view; save(); redraw(); });
    for (const key of ['heads','leg','anchor','point','zoom','tails','skirt','labels']) listen(flowField(key),'change',(event) => {
      if (key==='labels') { redraw(); return; }
      if (key==='tails') draft.tail=event.target.checked;
      else if (key==='skirt') draft.skirt=event.target.checked;
      else draft[key]=key==='zoom'?Number(event.target.value):event.target.value;
      if (['point','zoom','tails'].includes(key)) { save(); redraw(); } else invalidate();
    });
    listen(flowField('preset'),'click',() => { draft.heads='6.80'; draft.leg='70.88'; ui('heads').value=draft.heads; ui('leg').value=draft.leg; invalidate(); });
    listen(flowField('lock'),'click',() => {
      const key=draft.point;
      if (!draft.points[key]) throw new Error('请先在图片上标出该点。');
      draft.manual=draft.manual.includes(key)?draft.manual.filter((name) => name!==key):[...draft.manual,key];
      save(); redraw();
    });
    listen(flowField('unmark'),'click',() => {
      delete draft.points[draft.point];
      draft.manual=draft.manual.filter((name) => name!==draft.point);
      invalidate();
    });
    const detect=async () => {
      detecting=true;
      latestView++; warped=null; plan=null;
      ui('detect').disabled=true;
      transformButtons.forEach((button) => { button.disabled=true; });
      root.querySelector('[data-flow-point-status]').textContent='';
      redraw();
      try {
        const vision=await R.bodyKeypoints(source.dataUrl);
        if (!active() || !flowIsCurrent(node,revision)) return;
        const found=RestyleDetect.detect({width:grid.width,height:grid.height,data:grid.pixels},{vision});
        draft.auto=found.points;
        draft.points=RestyleDetect.mergeKeep(draft.points,found,draft.manual);
        draft.confidence=found.confidence;
        save();
        show(!vision?'本机关键点服务未返回结果，已尝试像素估测。可在原图手动标点。':
          found.found?'已识别。遮挡部位请手校或清除。':'识别置信度不足，可在原图手动标点。');
      } finally {
        detecting=false;
        if (active() && flowIsCurrent(node,revision)) {
          ui('detect').disabled=false;
          transformButtons.forEach((button) => { button.disabled=false; });
          redraw();
        }
      }
    };
    listen(flowField('detect'),'click',() => detect());
    listen(flowField('preview'),'click',async () => {
      const version=++latestView;
      const mapping=RestyleWarp.flowPlan(draft.points,option());
      const result=await flowWarp(small,mapping);
      if (!root.isConnected || version!==latestView) return;
      warped=result; plan=mapping; draft.view='compare'; save(); redraw();
      show(warped.cropped?'目标超出画布，角色会裁边。':'变形准备就绪。');
    });
    listen(flowField('apply'),'click',async () => {
      if (rendering) return;
      rendering=true;
      try {
        const version=latestView;
        const mapping=RestyleWarp.flowPlan(draft.points,option());
        const out=await flowWarp(grid,mapping);
        if (out.cropped) throw new Error('角色会被裁边，请减小变化或调整锚点。');
        const metrics=measurements(mapping.points,out);
        const [dataUrl,partLabels,mask]=await Promise.all([R.pixelPng(out.width,out.height,out.pixels),
          out.labels ? R.encodeLabelMap(out.labels,out) : '',R.encodeLabelMap(out.silhouette,out)]);
        if (version!==latestView || !flowIsCurrent(node,revision)) throw new Error('点位或输入已变化，请重新应用。');
        const product={dataUrl,width:out.width,height:out.height,partLabels,silhouette:mask,parts:grid.parts,
          points:mapping.points,sourcePoints:structuredClone(draft.points),metrics,sourceMetrics:measurements(draft.points,grid),
          mapping:{source:mapping.source,target:mapping.target,rows:mapping.rows,scales:mapping.scales,center:mapping.center},manual:[...draft.manual]};
        const saved=commitFlow(node,revision,product);
        if (dialog.open) dialog.close();
        if (reshape) return flowSaveReshape(node,upstream,saved);
        toast('比例图和对齐标签已保存。');
      } finally { rendering=false; }
    });
    ready();
    detect().catch((error) => { if (active()) show(error.message); });
  }

  async function openFlowFlat(node) {
    const source=G.flowPublished(state,G.flowInputs(state,node)[0]?.node);
    const revision=G.flowSourceRevision(state,node);
    if (!source?.partLabels || !revision) throw new Error('请先应用比例并保存对齐标签。');
    const {root,show,listen,ready}=flowWorkspace('制作平涂',
      '<div class="flow-inline">' + flowControl('source','比例图') + flowControl('flat','平涂图') + flowControl('labels','材质标签') + '</div>' +
      '<canvas class="flow-canvas" aria-label="比例图、平涂或材质标签"></canvas>',
      '<div class="flow-inline">' + flowControl('render','制作建议（0 次）') + '</div>' +
      '<label class="flow-file">导入平涂 PNG<input type="file" accept="image/png" data-flow-control="import"></label>' +
      '<label>部位 <select data-flow-control="part">' + source.parts.map(({id,name}) => '<option value="' + esc(id) + '">' + esc(name) + '</option>').join('') + '</select></label>' +
      '<div class="flow-inline"><label>材质 <select data-flow-control="material"></select></label>' +
      '<label>颜色 <input type="color" data-flow-control="color"></label><label><input type="checkbox" data-flow-control="lock"> 锁定色块</label></div>' +
      '<div class="flow-inline">' + flowControl('new','拆分新材质') + flowControl('merge','合并到所选材质') + flowControl('gradient','设三档方向') + '</div>' +
      '<label>工具 <select data-flow-control="tool"><option value="pick">吸管</option><option value="brush">保护区画笔</option><option value="path">保护区多边形</option><option value="erase">橡皮</option></select></label>' +
      '<div class="flow-inline"><label>笔径 <input type="range" min="1" max="80" value="12" data-flow-control="brush"></label>' + flowControl('path','闭合保护路径') + '</div>' +
      '<label>角色设计清单<textarea data-flow-control="checklist" placeholder="瞳色、眼饰、开窗、白褶边、袖口、袜扣、发饰及其他应保留结构"></textarea></label>',
      flowControl('accept','确认为设计参考'));
    const grid=await flowGrid(source);
    const [partLabels,silhouette]=await Promise.all([R.decodeLabelMap(source.partLabels,grid),R.decodeLabelMap(source.silhouette,grid)]);
    if (!root.isConnected || !flowIsCurrent(node,revision)) return;
    const draft=flowDraft(node,revision,{view:'source',part:source.parts[0]?.id,palette:[],gradients:[],checklist:'',tool:'pick'});
    let result=draft.result, materialLabels=result?.materialLabels && await R.decodeLabelMap(result.materialLabels,grid);
    let pixels=result?.image?.dataUrl && (await R.imagePixels(result.image.dataUrl)).pixels;
    let overrides=draft.overrides ? await R.decodeLabelMap(draft.overrides,grid) : R.emptyLabelMap(grid.width,grid.height);
    const ui=(key) => root.querySelector(flowField(key));
    const surface=root.querySelector('canvas');
    const selected=() => draft.palette.find((entry) => entry.index===Number(ui('material').value));
    let pending=false, paint=null, path=[], gradient=null, mergeSource=null;
    const position=([x,y]) => [Math.round(x*(grid.width-1)),Math.round(y*(grid.height-1))];
    const offset=(point) => { const [x,y]=position(point); return y*grid.width+x; };
    const repaint=() => {
      const labels=draft.view==='labels' && materialLabels;
      const rendered=labels ? RestyleFlow.labelPreview(labels,draft.palette,silhouette,pixels || grid.pixels,true)
        : draft.view==='flat' && pixels || grid.pixels;
      const over=overrides.some(Boolean) ? RestyleFlow.labelPreview(overrides,draft.palette,null,rendered) : rendered;
      flowCanvas(surface,{...grid,pixels:over});
      if (path.length) {
        const context=surface.getContext('2d');
        context.strokeStyle='#79e5d2';
        context.lineWidth=Math.max(1,grid.width/280);
        context.beginPath();
        for (const [i,point] of path.entries()) {
          const [x,y]=position(point);
          if (i) context.lineTo(x,y); else context.moveTo(x,y);
        }
        context.stroke();
      }
    };
    const updateList=() => {
      ui('part').value=draft.part || '';
      ui('material').replaceChildren(...draft.palette.filter(({partId}) => partId===draft.part)
        .map((entry) => new Option((entry.locked?'锁定 · ':'') + entry.index + ' · ' + entry.color,String(entry.index))));
      if (draft.material) ui('material').value=String(draft.material);
      const entry=selected() || draft.palette.find(({partId}) => partId===draft.part);
      if (entry) {
        ui('material').value=String(entry.index);
        ui('color').value=entry.color;
        ui('lock').checked=entry.locked;
        draft.material=entry.index;
      }
    };
    const save=() => storeFlowDraft(node,draft);
    const markDirty=() => { draft.dirty=true; save(); };
    const syncOverrides=async () => { draft.overrides=await R.encodeLabelMap(overrides,grid); markDirty(); repaint(); };
    const createMaterial=(partId,color) => {
      const used=new Set(draft.palette.map((entry) => entry.index));
      const index=Array.from({length:254},(_,i) => i+1).find((n) => !used.has(n));
      if (!index) throw new Error('材质编号已用完。');
      const entry={id:'custom-'+index,index,partId,color,locked:true};
      draft.palette=[...draft.palette,entry];
      return entry;
    };
    const render=async () => {
      if (pending) return;
      if (!flowIsCurrent(node,revision)) throw new Error('比例图已变化，请重开编辑器。');
      pending=true;
      ui('render').disabled=true;
      try {
        const response=await R.restyleFlat({version:1,source:{dataUrl:source.dataUrl,width:grid.width,height:grid.height},
          partLabels:source.partLabels,silhouette:source.silhouette,parts:source.parts,options:{background:'white',strokePx:2},
          materials:draft.palette,gradients:draft.gradients,...(draft.overrides?{regionOverrides:draft.overrides}:{})});
        if (!root.isConnected || !flowIsCurrent(node,revision)) return;
        materialLabels=await R.decodeLabelMap(response.materialLabels,grid);
        pixels=(await R.imagePixels(response.image.dataUrl)).pixels;
        draft.result=result=response; draft.palette=response.palette; draft.view='flat'; draft.dirty=false;
        updateList(); save(); repaint();
        show(result.warnings.map(({code,partId,pixels}) => {
          const name=source.parts.find(({id}) => id===partId)?.name;
          return code==='unassigned-foreground'?'未分区 ' + pixels + ' 像素':code==='material-limit'?'材质数已达上限':(name || '部位') + '待检查';
        }).join(' · ') || '已完成平涂预览。');
      } finally { pending=false; ui('render').disabled=false; }
    };
    ui('checklist').value=draft.checklist;
    ui('tool').value=draft.tool;
    for (const view of ['source','flat','labels']) listen(flowField(view),'click',() => { draft.view=view; save(); repaint(); });
    for (const key of ['part','material','color','lock','checklist','tool']) listen(flowField(key),'change',() => {
      if (key==='part') { draft.part=ui(key).value; draft.material=null; updateList(); }
      if (key==='material') { draft.material=Number(ui(key).value); updateList(); }
      if (key==='checklist' || key==='tool') draft[key]=ui(key).value;
      if (key==='color' || key==='lock') {
        const entry=selected();
        if (!entry) throw new Error('请先选择一个材质。');
        if (key==='color') entry.color=ui(key).value;
        else {
          entry.locked=ui(key).checked;
          if (materialLabels) for (let i=0;i<materialLabels.length;i++) if (materialLabels[i]===entry.index) {
            if (entry.locked) overrides[i]=entry.index;
            else if (overrides[i]===entry.index) overrides[i]=0;
          }
          return syncOverrides();
        }
        markDirty();
        updateList();
      }
      save();
    });
    ui('checklist').addEventListener('input',() => { draft.checklist=ui('checklist').value; save(); });
    listen(flowField('render'),'click',render);
    listen(flowField('import'),'change',async (event) => {
      const file=event.target.files[0];
      if (pending || !file) return;
      pending=true;
      try {
        const dataUrl=await flowFileUrl(file);
        if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('请导入 PNG 平涂图。');
        const imported=await flowGrid({dataUrl});
        if (imported.width!==grid.width || imported.height!==grid.height) throw new Error('导入平涂须与比例图同尺寸。');
        materialLabels=null; pixels=imported.pixels;
        draft.result=result={image:{dataUrl,width:grid.width,height:grid.height},palette:[],warnings:[]};
        draft.view='flat'; draft.dirty=false;
        save(); repaint(); show('已载入同尺寸平涂图，确认后才会提供给生图节点。');
      } finally { pending=false; event.target.value=''; }
    });
    listen(flowField('new'),'click',() => {
      if (!draft.part) throw new Error('请先选择部位。');
      draft.material=createMaterial(draft.part,ui('color').value).index;
      draft.tool='brush'; ui('tool').value='brush';
      markDirty(); updateList(); show('用画笔圈出新材质。');
    });
    listen(flowField('merge'),'click',() => {
      const entry=selected();
      if (!entry || !materialLabels) throw new Error('请先建立材质图并选择合并目标。');
      mergeSource=entry;
      show('在图片上点选同一部位中要并入的材质。');
    });
    listen(flowField('gradient'),'click',() => {
      if (!draft.part) throw new Error('请先选择部位。');
      gradient=[];
      show('在图上依次点选色阶起点与终点。');
    });
    listen(flowField('path'),'click',async () => {
      if (path.length<3) throw new Error('请至少点出三个路径顶点。');
      const entry=selected();
      if (!entry) throw new Error('请先选择要保护的材质。');
      const colorIndex=source.parts.find(({id}) => id===entry.partId).index;
      entry.locked=true;
      const canvas=document.createElement('canvas'); canvas.width=grid.width; canvas.height=grid.height;
      const context=canvas.getContext('2d');
      context.beginPath();
      for (const [i,point] of path.entries()) { const [x,y]=position(point); if (i) context.lineTo(x,y); else context.moveTo(x,y); }
      context.closePath(); context.fill();
      const selection=context.getImageData(0,0,grid.width,grid.height).data;
      for (let i=0;i<overrides.length;i++) if (selection[4*i+3] && partLabels[i]===colorIndex) overrides[i]=entry.index;
      path=[];
      await syncOverrides();
    });
    flowPaintSurface(surface,{
      begin: (point) => { if (!pending && !gradient && !mergeSource && ['brush','erase'].includes(draft.tool)) paint=[point]; },
      move: (point) => { if (paint) paint.push(point); },
      end: async (point) => {
        const stroke=paint;
        paint=null;
        if (!point || pending) return;
        try {
          if (gradient) {
            gradient.push(point);
            if (gradient.length===1) { show('请选择色阶终点。'); return; }
            const [from,to]=gradient;
            gradient=null;
            if (Math.hypot(from[0]-to[0],from[1]-to[1])<0.006) throw new Error('两点距离太近，请重新指定。');
            const hex=ui('color').value;
            const stages=[0.4,0,-0.38].map((tone) => {
              const rgb=[1,3,5].map((i) => parseInt(hex.slice(i,i+2),16));
              const color='#'+rgb.map((v) => Math.round(tone>0?v+(255-v)*tone:v*(1+tone)).toString(16).padStart(2,'0')).join('');
              return createMaterial(draft.part,color).id;
            });
            draft.gradients=[...draft.gradients.filter((item) => item.partId!==draft.part),{partId:draft.part,from,to,materialIds:stages}];
            markDirty(); updateList(); show('已保存三档方向，各档颜色可以继续调整。');
          } else if (mergeSource) {
            const target=mergeSource;
            mergeSource=null;
            const other=materialLabels[offset(point)];
            if (!other || other===target.index || !draft.palette.some((entry) => entry.index===other && entry.partId===target.partId)) throw new Error('请选择同部位的另一材质。');
            for (let i=0;i<materialLabels.length;i++) if (materialLabels[i]===other || overrides[i]===other) overrides[i]=target.index;
            await syncOverrides();
            show('已合并，重新制作后预览。');
          } else if (stroke) {
            const entry=selected(), erase=draft.tool==='erase';
            if (!entry && !erase) throw new Error('请先选择材质。');
            const painted=R.paintLabel(overrides,{mode:erase?'erase':'brush',points:[...stroke,point].map(position),index:entry?.index,
              radius:Number(ui('brush').value)});
            if (erase) overrides=painted;
            else {
              entry.locked=true;
              const part=source.parts.find(({id}) => id===entry.partId);
              for (let i=0;i<overrides.length;i++) if (partLabels[i]===part.index) overrides[i]=painted[i];
            }
            await syncOverrides();
          } else if (draft.tool==='path') { path.push(point); repaint(); }
          else {
            const i=offset(point), part=source.parts.find(({index}) => index===partLabels[i]);
            if (part) {
              draft.part=part.id;
              draft.material=materialLabels?.[i] || null;
              updateList();
              const color=pixels || grid.pixels;
              ui('color').value='#'+[0,1,2].map((n) => color[i*4+n].toString(16).padStart(2,'0')).join('');
              save();
            }
          }
        } catch (error) { show(error.message); }
      },
    });
    listen(flowField('accept'),'click',() => {
      if (pending) return;
      if (!result?.image || draft.dirty) throw new Error('请先制作平涂或重新渲染改过的材质。');
      commitFlow(node,revision,{...result.image,materialLabels:result.materialLabels || '',palette:result.palette,
        warnings:result.warnings,protectedRegions:draft.overrides || '',checklist:draft.checklist});
      dialog.close();
      toast('已确认平涂设计参考。');
    });
    updateList(); repaint();
    ready();
  }

  async function openFlowGenerate(node) {
    const sources=G.flowInputs(state,node);
    const flat=G.flowPublished(state,sources.find(({node}) => node.type==='restyle-flat')?.node);
    const {main,face}=G.flowStyleInputs(state,node);
    const {root,show,listen,ready}=flowWorkspace('生成底稿',
      (flat ? '<img src="' + esc(flat.dataUrl) + '" alt="已确认的平涂设计图">' : '<p>请先确认平涂设计图。</p>') +
      '<p class="item-note">参考顺序为平涂设计图、主风格图、可选脸部裁片。</p>',
      '<div class="flow-inline"><label>输出宽 <input type="number" min="1" max="8192" data-flow-control="width" value="' + esc(node.customWidth) +
      '"></label><label>输出高 <input type="number" min="1" max="8192" data-flow-control="height" value="' + esc(node.customHeight) + '"></label></div>' +
      '<label class="flow-file">主风格图 ' + esc(main?.dataUrl?main.name:'待载入') + '<input type="file" accept="image/*" data-flow-control="main"></label>' +
      '<label class="flow-file">脸部裁片（可选）' + esc(face?.dataUrl?face.name:'') + '<input type="file" accept="image/*" data-flow-control="face"></label>' +
      (face?flowControl('remove','移除脸部裁片'):'') +
      '<label>角色设计要求<textarea data-flow-control="checklist">' + esc(node.flow.draft?.checklist ?? flat?.checklist ?? '') + '</textarea></label>' +
      '<label>画法提示<textarea data-flow-control="prompt">' + esc(node.fields.style) + '</textarea></label>' +
      '<p data-flow-usage>' + esc(flowUsesLabel(node.flow.id)) + '</p>',
      flowControl('generate','生成 1 张'));
    const ui=(key) => root.querySelector(flowField(key));
    for (const key of ['width','height','checklist','prompt']) listen(flowField(key),'input',() => {
      if (key==='width') node.customWidth=ui(key).value;
      if (key==='height') node.customHeight=ui(key).value;
      if (key==='prompt') node.fields.style=ui(key).value;
      if (key==='checklist') node.flow.draft={...node.flow.draft,checklist:ui(key).value};
      persist();
    });
    for (const slot of ['main','face']) listen(flowField(slot),'change',async (event) => {
      const file=event.target.files[0];
      if (file) { await flowDrop(node,file,slot); return openFlowGenerate(node); }
    });
    listen(flowField('remove'),'click',() => {
      const edge=G.flowInputs(state,node).find((entry) => entry.node===face)?.edge;
      if (edge) step(() => { G.removeEdge(state,edge.id); delete node.flow.faceStyle; });
      renderGraph(); persistNow();
      return openFlowGenerate(node);
    });
    listen(flowField('generate'),'click',async () => {
      if (flowRunControllers.has(node.flow.id)) return;
      const endpoint=generationTarget();
      if (!endpoint) throw new Error('本机生图服务不可用。');
      const job=G.buildJob(state,node.id);
      const result=await runFlowModel(node,'generate',job.references.map((ref) => ref.name).join('、') +
        ' · ' + job.output.width + ' × ' + job.output.height,async ({signal}) => {
        const image=await flowExecute(endpoint,job,{signal});
        if (image.width!==job.output.width || image.height!==job.output.height) throw new Error('生图返回尺寸与任务不符。');
        return image;
      });
      if (lookup(node.id)!==node) return;
      if (!result) return openFlowGenerate(node);
      const candidate=step(() => G.saveFlowGeneration(state,node,job,result.image,result.attempt));
      setSelection('node',candidate.id); reveal(candidate,true); persistNow(); recordHistory(candidate,job);
      if (candidate.flow.archived) toast('已将旧输入的结果保存为独立候选。');
    });
    ready();
    refreshFlowUsage(node.flow.id).then(() => { if (root.isConnected) root.querySelector('[data-flow-usage]').textContent=flowUsesLabel(node.flow.id); }).catch((error) => show(error.message));
  }

  function flowExecute(endpoint,job,{signal}={}) {
    return R.execute(endpoint,job,{signal:signal?AbortSignal.any([signal,AbortSignal.timeout(425_000)]):AbortSignal.timeout(425_000)});
  }

  function focusFlowCandidate(candidate) {
    setSelection('node',candidate.id);
    reveal(candidate,true);
    persistNow();
  }

  function flowSaveReshape(node,base,product) {
    const candidate=step(() => G.flowDerivedResult(state,node,product,{name:'比例修型候选',baseId:base.id,effect:'proportions',
      review:{points:product.points,metrics:product.metrics,manual:product.manual,method:'变形映射'}}));
    focusFlowCandidate(candidate);
    return openFlowResult(candidate);
  }

  function flowRect(from,to) {
    return [Math.min(from[0],to[0]),Math.min(from[1],to[1]),Math.max(from[0],to[0]),Math.max(from[1],to[1])];
  }

  function flowPaintRect(frame,rects,color='#f5c388') {
    const context=frame.getContext('2d');
    context.lineWidth=Math.max(1,frame.width/220);
    context.strokeStyle=color;
    for (const [x0,y0,x1,y1] of rects) context.strokeRect(x0*frame.width,y0*frame.height,(x1-x0)*frame.width,(y1-y0)*frame.height);
  }

  function flowMaskFrame(grid,weights,regions=[]) {
    const pixels=grid.pixels.slice();
    const selected=(x,y) => regions.some(([x0,y0,x1,y1]) => x>=x0 && y>=y0 && x<=x1 && y<=y1);
    for (let i=0;i<grid.width*grid.height;i++) {
      const x=(i%grid.width+0.5)/grid.width,y=(Math.floor(i/grid.width)+0.5)/grid.height;
      const amount=(weights ? weights[i]/255 : selected(x,y)?1:0)*0.64;
      if (!amount) continue;
      const offset=i*4;
      for (const [c,color] of [95,227,189].entries()) pixels[offset+c]=pixels[offset+c]*(1-amount)+color*amount;
      pixels[offset+3]=255;
    }
    return {...grid,pixels};
  }

  async function openFlowRepaint(node) {
    const revision=G.flowImageRevision(node);
    if (!revision) throw new Error('请先载入可重绘的底稿。');
    const {root,show,listen,ready}=flowWorkspace('局部重绘',
      '<div class="flow-inline">' + flowControl('marked','标注范围') + flowControl('effective','实际影响范围') + '</div>' +
      '<canvas class="flow-canvas" aria-label="在底稿上标注重绘区域"></canvas>',
      '<label class="flow-file">导入蒙版 PNG<input type="file" accept="image/png" data-flow-control="load"></label>' +
      '<label>方式 <select data-flow-control="tool"><option value="brush">画笔</option><option value="rectangle">框选</option><option value="erase">橡皮</option></select></label>' +
      '<label>笔径 <input type="range" min="2" max="100" value="20" data-flow-control="size"></label>' +
      '<label><input type="checkbox" data-flow-control="multiple"> 明确选择两块区域</label>' +
      '<label>蒙版方式 <select data-flow-control="mode"><option value="auto">自动扩张与羽化</option><option value="as-is">原尺寸灰度权重</option></select></label>' +
      '<label>重绘提示词<textarea data-flow-control="prompt" maxlength="12000" placeholder="只描述当前部位及所需修改"></textarea></label>' +
      '<div class="flow-inline">' + flowControl('clear','清空选区') + flowControl('preview','预览实际影响') + '</div>',
      flowControl('submit','重绘 1 次'));
    const grid=await R.imagePixels(node.dataUrl);
    if (!root.isConnected || lookup(node.id)!==node) return;
    node.flow.repaintDraft ||= {};
    const saved=node.flow.repaintDraft;
    const draft=saved.sourceRevision===revision ? {...saved} : {sourceRevision:revision,mode:'auto',tool:'brush',regions:[],prompt:'',view:'marked',size:20};
    draft.regions ||= [];
    const ui=(key) => root.querySelector(flowField(key));
    for (const key of ['mode','tool','prompt','size']) ui(key).value=draft[key];
    ui('multiple').checked=Boolean(draft.multiple);
    const surface=root.querySelector('canvas');
    let mask=draft.mask ? await R.decodeLabelMap(draft.mask) : null;
    let effective=draft.effective ? await R.decodeLabelMap(draft.effective,grid) : null;
    let gesture=null, busy=false, maskEdit=0;
    const submit=root.parentElement.querySelector(flowField('submit'));
    const setBusy=(value) => {
      busy=value;
      for (const key of ['load','clear','preview','mode']) ui(key).disabled=value;
      submit.disabled=value;
    };
    const store=() => {
      if (lookup(node.id)!==node || G.flowImageRevision(node)!==revision) return;
      node.flow.repaintDraft={...draft};
      persist();
    };
    const mat=(mode) => {
      const scale=mode==='as-is'?1:Math.min(1,1536/Math.max(grid.width,grid.height));
      return {width:Math.max(1,Math.round(grid.width*scale)),height:Math.max(1,Math.round(grid.height*scale))};
    };
    const weightsFor=(map,width,height) => {
      if (!map) return null;
      if (map.width===width && map.height===height) return map;
      return Uint8Array.from({length:width*height},(_,i) => map[
        Math.floor((Math.floor(i/width)+0.5)*map.height/height)*map.width + Math.floor((i%width+0.5)*map.width/width)]);
    };
    const basePreview=flowSmallGrid(grid);
    const draw=() => {
      const display=draft.view==='effective' && effective ? effective : mask;
      flowCanvas(surface,flowMaskFrame(basePreview,weightsFor(display,basePreview.width,basePreview.height)));
      if (gesture && draft.tool==='rectangle') flowPaintRect(surface,[flowRect(gesture[0],gesture.at(-1))]);
      if (draft.multiple && draft.regions.length===2 && draft.view!=='effective') {
        const [a,b]=draft.regions;
        flowPaintRect(surface,[[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]],'#ef987e');
      }
    };
    const invalidate=() => { maskEdit++; effective=null; draft.effective=''; draft.view='marked'; };
    const saveMask=async () => {
      invalidate();
      draft.mask=mask?.some(Boolean)?await R.encodeLabelMap(mask):'';
      store(); draw();
    };
    for (const key of ['tool','size','multiple','prompt']) listen(flowField(key),key==='prompt'?'input':'change',() => {
      draft[key]=key==='multiple'?ui(key).checked:key==='size'?Number(ui(key).value):ui(key).value;
      if (key==='multiple' && !draft.multiple && draft.regions.length>1) show('清空选区后可以重新改为一个部位。');
      store(); draw();
    });
    listen(flowField('mode'),'change',async () => {
      if (busy) { ui('mode').value=draft.mode; return; }
      setBusy(true);
      try {
        draft.mode=ui('mode').value;
        if (mask) {
          const {width,height}=mat(draft.mode);
          const next=R.emptyLabelMap(width,height);
          next.set(weightsFor(mask,width,height));
          mask=next;
        }
        await saveMask();
      } finally { setBusy(false); }
    });
    listen(flowField('clear'),'click',async () => {
      if (busy) return;
      setBusy(true);
      try { mask=null; draft.regions=[]; await saveMask(); } finally { setBusy(false); }
    });
    listen(flowField('marked'),'click',() => { draft.view='marked'; store(); draw(); });
    listen(flowField('effective'),'click',() => {
      if (!effective) throw new Error('请先预览实际影响范围。');
      draft.view='effective'; store(); draw();
    });
    listen(flowField('load'),'change',async (event) => {
      const file=event.target.files[0];
      if (busy || !file) return;
      setBusy(true);
      try {
        show('正在导入蒙版…');
        if (file.size>8*1024*1024) throw new Error('重绘蒙版超过 8 MiB。');
        const signature=new Uint8Array(await file.slice(0,26).arrayBuffer());
        const dataUrl=await flowFileUrl(file);
        const incoming=await R.decodeLabelMap(dataUrl);
        const full=incoming.width===grid.width && incoming.height===grid.height;
        const side=Math.max(incoming.width,incoming.height);
        if (!incoming.some(Boolean) || incoming.width>grid.width || incoming.height>grid.height ||
            Math.abs((grid.width>grid.height?incoming.height:incoming.width) - side*Math.min(grid.width,grid.height)/Math.max(grid.width,grid.height))>0.51) {
          throw new Error('蒙版为空，或尺寸比例与底稿不符。');
        }
        if (full && signature[24]===8 && signature[25]===0) draft.mode='as-is';
        else if (side<=2048) draft.mode='auto';
        else throw new Error('自动蒙版长边最多 2048 像素，请导入原尺寸 8 位灰度软蒙版或使用画笔。');
        mask=incoming; draft.regions=[];
        await saveMask();
        ui('mode').value=draft.mode;
        show('已导入蒙版。');
      } finally { event.target.value=''; setBusy(false); }
    });
    flowPaintSurface(surface,{
      begin:(point) => {
        if (!busy) {
          gesture=[point];
          if (draft.tool==='rectangle') draw();
        }
      },
      move:(point) => { if (gesture) { gesture.push(point); if (draft.tool==='rectangle') draw(); } },
      end:async (point) => {
        const points=gesture;
        gesture=null;
        if (!point || !points) return;
        points.push(point);
        setBusy(true);
        try {
          mask ||= R.emptyLabelMap(...Object.values(mat(draft.mode)));
          if (draft.tool==='rectangle') {
            const area=flowRect(points[0],point);
            if ((area[2]-area[0])*mask.width<1 || (area[3]-area[1])*mask.height<1) { draw(); return; }
            if (!draft.multiple) mask.fill(0);
            if (draft.multiple && draft.regions.length>=2) throw new Error('已选择两块区域。请清空后重新框选。');
            draft.regions=draft.multiple?[...draft.regions,area]:[area];
            const [x0,y0,x1,y1]=area;
            for (let y=Math.floor(y0*mask.height);y<Math.ceil(y1*mask.height);y++) {
              mask.fill(255,y*mask.width+Math.floor(x0*mask.width),y*mask.width+Math.ceil(x1*mask.width));
            }
          } else {
            const stroke=points.map(([x,y]) => [x*(mask.width-1),y*(mask.height-1)]);
            const radius=draft.size*mask.width/Math.max(1,surface.clientWidth)/2;
            if (draft.tool==='brush' && !draft.multiple) {
              const painted=R.paintLabel(R.emptyLabelMap(mask.width,mask.height),{mode:'brush',points:stroke,radius,index:255});
              if (painted.some((value,i) => value && mask[i])) {
                for (let i=0;i<mask.length;i++) if (painted[i]) mask[i]=255;
              } else mask=painted;
            } else mask=R.paintLabel(mask,{mode:draft.tool,points:stroke,radius,index:255});
          }
          await saveMask();
        } catch (error) { show(error.message); } finally { setBusy(false); }
      },
    });
    const payload=() => {
      if (!draft.mask) throw new Error('请先标出重绘选区。');
      return {source:{dataUrl:node.dataUrl},mask:{dataUrl:draft.mask},maskMode:draft.mode};
    };
    const prepare=async () => {
      const request=payload();
      const edit=maskEdit;
      const image=await R.repaintImage(request,{preview:true});
      if (edit!==maskEdit || G.flowImageRevision(node)!==revision) throw new Error('底稿或蒙版已变化。');
      effective=await R.decodeLabelMap(image.dataUrl,grid);
      draft.effective=image.dataUrl;
      draft.view='effective'; store(); draw();
      show('实际影响范围已更新。');
      return draft.effective;
    };
    listen(flowField('preview'),'click',async () => {
      if (busy) return;
      setBusy(true);
      try { await prepare(); } finally { setBusy(false); }
    });
    listen(flowField('submit'),'click',async () => {
      if (busy) return;
      const prompt=draft.prompt.trim();
      if (!prompt) throw new Error('请填写重绘提示词。');
      if (!draft.multiple && draft.regions.length>1) throw new Error('保留一块选区或启用双区域模式。');
      setBusy(true);
      try {
        const prepared=payload();
        const weights=draft.effective || await prepare();
        const result=await runFlowModel(node,'repaint',(draft.regions.length===2?'两块区域 · ':'')+prompt,
          async ({signal}) => {
            const image=await R.repaintImage({...prepared,prompt,processing:{denoise:false}},{signal});
            if (image.width!==grid.width || image.height!==grid.height) throw new Error('重绘结果与底稿的尺寸不同。');
            return image;
          });
        if (lookup(node.id)!==node) return;
        if (!result) return openFlowRepaint(node);
        const candidate=step(() => G.flowDerivedResult(state,node,result.image,{name:'局部重绘候选',effect:'repaint',
          attempt:result.attempt,baseUrl:prepared.source.dataUrl,weights,mask:prepared.mask.dataUrl,maskMode:prepared.maskMode,repaintPrompt:prompt,
          sourceRevision:revision,archived:G.flowImageRevision(node)!==revision}));
        focusFlowCandidate(candidate); recordHistory(candidate,{prompt});
        return openFlowResult(candidate);
      } finally { setBusy(false); }
    });
    draw();
    ready();
  }

  async function flowReviewTailGuide(upstream,flat,reference) {
    const proportions=G.flowInputs(state,upstream || {id:''})[0]?.node;
    const aligned=G.flowPublished(state,proportions);
    if (!aligned?.partLabels || !flat || flat.dataUrl!==reference || flat.sourceRevision!==G.flowSourceRevision(state,upstream) ||
        aligned.parts?.filter(({kind}) => kind==='tail').length!==2) return {};
    const labels=await R.decodeLabelMap(aligned.partLabels,aligned);
    const guide=RestyleFlow.tailGuide({...aligned,labels});
    const source=G.flowPublished(state,G.flowInputs(state,proportions)[0]?.node);
    if (!guide || !source?.partLabels) return {guide};
    try {
      const [grid,sourceLabels]=await Promise.all([flowGrid(source),R.decodeLabelMap(source.partLabels,source)]);
      const sourceGuide=RestyleFlow.tailGuide({...grid,labels:sourceLabels,parts:source.parts});
      const {span}=RestyleFlow.reviewTailSpan(grid,RestyleFlow.reviewForeground(grid),sourceGuide);
      return {guide,sourceSpan:span==null?null:span/grid.width};
    } catch { return {guide}; }
  }

  async function openFlowResult(node) {
    if (!node.dataUrl) throw new Error('请先从生图卡生成底稿。');
    const owner=flowOwner(node);
    const revision=G.flowImageRevision(node);
    const upstream=owner && G.flowInputs(state,owner).find(({node}) => node.type==='restyle-flat')?.node;
    const flat=G.flowPublished(state,upstream) || upstream?.flow.published;
    const oldBase=node.flow.baseUrl || lookup(node.flow.baseId)?.dataUrl;
    const reference=node.job?.references?.find((image) => image.role==='构图参考')?.dataUrl || flat?.dataUrl;
    const checklist=(node.job?.flowChecklist ?? owner?.flow.draft?.checklist ?? flat?.checklist ?? '').split(/[\n、；]+/).map((item) => item.trim()).filter(Boolean);
    const accepted=owner?.flow.accepted===node.id;
    const {root,show,listen,ready,active}=flowWorkspace('复核候选与定稿',
      '<div class="flow-inline">' + flowControl('candidate','候选') + (oldBase || reference ? flowControl('compare','并排对照') : '') +
      (oldBase?flowControl('difference','局部差异'):'') + '</div>' +
      '<div class="flow-proportion-images"><canvas class="flow-canvas" data-flow-original tabindex="0" aria-label="候选复测关键点"></canvas>' +
      '<img data-flow-compare src="' + esc(oldBase || reference || node.dataUrl) + '" alt="' + (oldBase?'原底稿':'设计参考') + '" hidden></div>',
      flowGenerationWarning(node) + '<div class="flow-inline">' + flowControl('detect','本机复测（0 次）') +
      '<label>手校关键点 <select data-flow-control="point">' + Object.entries(flowPointLabels).filter(([id]) => id!=='hipLine')
        .map(([id,name]) => '<option value="' + id + '">' + name + '</option>').join('') + '</select></label>' +
      flowControl('clear-point','清除此点') + '</div>' +
      '<div class="flow-measures" data-flow-measures role="status">复测中…</div>' +
      '<label><input type="checkbox" data-flow-control="tail"> 手标双马尾两端（覆盖自动复测）</label>' +
      (checklist.length?'<details open><summary>角色设计清单</summary><div class="flow-checklist"></div></details>':'') +
      '<label>定稿备注<textarea data-flow-control="notes" placeholder="记录未测项、偏差和取舍"></textarea></label>' +
      '<div class="flow-inline">' + flowControl('repaint','局部重绘') + flowControl('local','局部修整') + flowControl('reshape','比例修型') +
      (node.flow.weights && oldBase?flowControl('adopt','局部采纳'):'') + (owner?.flow.accepted && !accepted?flowControl('keep','保留当前底稿'):'') + '</div>',
      flowControl('accept',accepted?'已是当前底稿':'选为底稿') + (accepted?flowControl('final','标为定稿'):'') +
      (owner?.flow.final===node.id?flowControl('download','保存定稿'):''));
    const sameImage=() => lookup(node.id)===node && G.flowImageRevision(node)===revision;
    const current=() => active() && sameImage();
    const [grid,tailGuide]=await Promise.all([R.imagePixels(node.dataUrl),flowReviewTailGuide(upstream,flat,reference)
      .catch(() => ({reason:'无法读取双马尾分区，请手标两端。'}))]);
    if (!current()) return;
    const thumb=flowSmallGrid(grid);
    const foreground=RestyleFlow.reviewForeground(grid);
    const autoTail=RestyleFlow.reviewTailSpan(grid,foreground,tailGuide.guide);
    const saved=node.flow.review;
    const review=saved?.sourceRevision===revision || (saved?.method==='变形映射' && !saved.sourceRevision) ? structuredClone(saved)
      : {points:{},manual:[],auto:{},checks:{},notes:'',tail:false,sourceRevision:revision};
    review.sourceRevision=revision;
    review.checks ||= {};
    review.points ||= {};
    review.manual ||= [];
    const surface=root.querySelector('[data-flow-original]');
    const compare=root.querySelector('[data-flow-compare]');
    const ui=(key) => root.querySelector(flowField(key));
    const measures=root.querySelector('[data-flow-measures]');
    const finalize=root.parentElement.querySelector(flowField('final'));
    ui('tail').checked=Boolean(review.tail);
    ui('notes').value=review.notes || '';
    const store=() => {
      if (!sameImage()) return;
      node.flow.review=structuredClone(review);
      renderGraph(); persist();
    };
    let view='candidate', difference=null, dragging=false, detecting=true;
    let footL,footR,autoFoot;
    const measure=() => {
      if (!autoFoot || footL!==review.points.footL || footR!==review.points.footR) {
        ({footL,footR}=review.points);
        autoFoot=RestyleFlow.reviewFootClearance(grid,foreground,review.points);
      }
      const metrics=RestyleWarp.flowMeasure(review.points,{width:grid.width,height:grid.height,tail:review.tail});
      if (!review.tail && autoTail.span!=null) {
        Object.assign(metrics,{span:autoTail.span,spanRatio:autoTail.span/grid.width,spanMethod:'颜色阈值'});
      }
      if (metrics.clearance==null && autoFoot.clearance!=null) {
        Object.assign(metrics,{clearance:autoFoot.clearance,clearanceMethod:'前景像素'});
      }
      review.metrics=metrics;
      const details=[
        metrics.heads==null && '头身缺少可用的头冠、下巴或双脚底点。',
        metrics.legRatio==null && '腿长缺少可用的颈根、双髋或双脚底点。',
        metrics.span==null && '双马尾：'+(review.tail?'请手标两侧马尾外缘。':tailGuide.reason || autoTail.reason),
        metrics.clearance==null && '脚底留白：'+autoFoot.reason,
        metrics.clearance===0 && '着色足底贴住画布底边，请检查是否裁切。',
        metrics.spanMethod==='颜色阈值' && tailGuide.sourceSpan!=null && '源图双马尾跨度 '+(tailGuide.sourceSpan*100).toFixed(1)+'%（同一颜色阈值）',
      ].filter(Boolean);
      return [flowMetricText(metrics),...details].join('\n');
    };
    const draw=() => {
      compare.hidden=view!=='compare';
      flowCanvas(surface,view==='difference' && difference?difference:thumb);
      if (view!=='difference') {
        const context=surface.getContext('2d'), chosen=ui('point').value;
        for (const [key,[x,y]] of Object.entries(review.points)) if (flowPointLabels[key]) {
          if (detecting && !review.manual.includes(key)) continue;
          context.fillStyle=review.manual.includes(key)?'#f5be79':'#76e9cb';
          context.strokeStyle=key===chosen?'white':'#353443';
          context.beginPath(); context.arc(x*(thumb.width-1),y*(thumb.height-1),4,0,Math.PI*2); context.fill(); context.stroke();
        }
      }
      measures.textContent=detecting?'复测中…':(review.manual.length?'手校':'复测')+' · '+measure();
    };
    const mark=(point) => {
      const name=ui('point').value;
      review.points[name]=point;
      if (!review.manual.includes(name)) review.manual.push(name);
      review.method='手校';
      view='candidate'; draw();
    };
    flowPaintSurface(surface,{
      begin:(point) => { dragging=true; mark(point); },
      move:(point) => { if (dragging) mark(point); },
      end:(point) => { if (dragging && point) mark(point); dragging=false; store(); },
    });
    surface.addEventListener('keydown',(event) => {
      const movement={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[event.key];
      const point=review.points[ui('point').value];
      if (!movement || !point) return;
      event.preventDefault(); event.stopPropagation();
      mark(point.map((value,index) => Math.max(0,Math.min(1,value+movement[index]*(event.shiftKey?10:1)/(index?grid.height:grid.width)))));
      store();
    });
    for (const key of ['candidate','compare','difference']) listen(flowField(key),'click',async () => {
      if (key==='difference' && !difference) {
        const left=flowSmallGrid(await R.imagePixels(oldBase));
        if (left.width!==thumb.width || left.height!==thumb.height) throw new Error('对照底稿的尺寸不同。');
        const weights=Uint8Array.from({length:thumb.width*thumb.height},(_,i) => {
          const at=i*4;
          return Math.min(255,2*Math.max(...[0,1,2,3].map((k) => Math.abs(thumb.pixels[at+k]-left.pixels[at+k]))));
        });
        difference=flowMaskFrame(thumb,weights);
      }
      view=key; draw();
    });
    listen(flowField('point'),'change',draw);
    listen(flowField('tail'),'change',() => { review.tail=ui('tail').checked; draw(); store(); });
    listen(flowField('notes'),'input',() => { review.notes=ui('notes').value; store(); });
    listen(flowField('clear-point'),'click',() => {
      delete review.points[ui('point').value];
      review.manual=review.manual.filter((key) => key!==ui('point').value);
      draw(); store();
    });
    const detect=async () => {
      detecting=true;
      ui('detect').disabled=true;
      if (finalize) finalize.disabled=true;
      draw();
      try {
        const vision=await R.bodyKeypoints(node.dataUrl);
        if (!current()) return;
        const detected=RestyleDetect.detect({width:grid.width,height:grid.height,data:grid.pixels},{vision});
        review.auto=detected.points;
        review.confidence=detected.confidence;
        review.points=RestyleDetect.mergeKeep(review.points,detected,review.manual);
        review.method=review.manual.length?'手校':'估测';
        show(vision?'复测已更新，手校点已保留。':'本机关键点服务未返回结果，已尝试像素估测。可手校缺少的点。');
      } finally {
        detecting=false;
        if (current()) {
          ui('detect').disabled=false;
          if (finalize) finalize.disabled=false;
          draw(); store();
        }
      }
    };
    listen(flowField('detect'),'click',detect);
    const checkContainer=root.querySelector('.flow-checklist');
    if (checkContainer) {
      for (const item of checklist) {
        const label=document.createElement('label');
        label.textContent=item + ' ';
        const select=document.createElement('select');
        for (const value of ['待查','通过','偏差']) select.add(new Option(value,value));
        select.value=Object.hasOwn(review.checks,item)?review.checks[item]:'待查';
        select.onchange=() => { review.checks[item]=select.value; store(); };
        label.append(select); checkContainer.append(label);
      }
    }
    listen(flowField('accept'),'click',() => {
      store();
      step(() => G.flowPick(state,node,'accept'));
      focusFlowCandidate(node);
      return openFlowResult(node);
    });
    listen(flowField('final'),'click',async () => {
      const outstanding=checklist.filter((item) => review.checks[item]!=='通过');
      const accepted=await askConfirm('标为定稿',measure() +
        (outstanding.length?'。待核对：'+outstanding.join('、'):'') + (review.notes?'。取舍：'+review.notes:''),'标为定稿','check');
      if (!accepted || !sameImage()) return;
      store(); step(() => G.flowPick(state,node,'final')); focusFlowCandidate(node);
      return openFlowResult(node);
    });
    listen(flowField('download'),'click',() => downloadResult(node));
    listen(flowField('keep'),'click',() => {
      const current=lookup(owner?.flow.accepted);
      if (current) { focusFlowCandidate(current); return openFlowResult(current); }
    });
    listen(flowField('repaint'),'click',() => openFlowRepaint(node));
    listen(flowField('local'),'click',() => openFlowLocal(node));
    listen(flowField('adopt'),'click',() => openFlowAdopt(node));
    listen(flowField('reshape'),'click',() => {
      const reshape=step(() => {
        const created=G.addNode(state,'restyle-proportions',{name:'成稿比例修型',x:node.x+386,y:node.y+260,flow:{id:node.flow.id,step:'reshape'}});
        G.connect(state,node.id,created.id,G.flowLocalRole);
        return created;
      });
      focusFlowCandidate(reshape);
      return openFlowProportions(reshape);
    });
    ready();
    detect().catch((error) => { if (current()) show(error.message); });
  }

  async function openFlowAdopt(node) {
    const old=node.flow.baseUrl || lookup(node.flow.baseId)?.dataUrl;
    if (!old || !node.flow.weights) throw new Error('底稿或有效蒙版不可用。');
    const revision=G.flowImageRevision(node);
    const {root,show,listen,ready}=flowWorkspace('局部采纳',
      '<canvas class="flow-canvas" aria-label="刷出需要采纳的候选区域"></canvas>',
      '<p>在实际影响范围内刷出要采纳的区域。</p><label>笔径 <input type="range" min="2" max="100" value="25" data-flow-control="size"></label>' +
      '<label>羽化 <input type="range" min="0" max="35" value="4" data-flow-control="feather"></label>' +
      '<label><input type="checkbox" data-flow-control="erase"> 橡皮</label>' + flowControl('clear','清空采纳区域'),
      flowControl('apply','保存并采纳'));
    const [base,result]=await Promise.all([R.imagePixels(old),R.imagePixels(node.dataUrl)]);
    const weights=await R.decodeLabelMap(node.flow.weights,base);
    const saved=node.flow.adoptDraft;
    const ui=(name) => root.querySelector(flowField(name));
    const surface=root.querySelector('canvas');
    let selection=saved?.revision===revision ? await R.decodeLabelMap(saved.selection,base) : R.emptyLabelMap(base.width,base.height);
    let stroke=null, busy=false;
    const render=() => {
      const merged=CanvasRepaint.adoptPixels(base.pixels,result.pixels,weights,selection);
      flowCanvas(surface,flowSmallGrid({...base,pixels:merged}));
    };
    const save=async () => {
      node.flow.adoptDraft={revision,selection:await R.encodeLabelMap(selection,base)};
      persist(); render();
    };
    flowPaintSurface(surface,{
      begin:(point) => { if (!busy) stroke=[point]; },
      move:(point) => { if (stroke) stroke.push(point); },
      end:async (point) => {
        const points=stroke;
        stroke=null;
        if (!points || !point) return;
        busy=true;
        try {
          const erasing=ui('erase').checked;
          const radius=Number(ui('size').value)*base.width/Math.max(1,surface.clientWidth)/2;
          const feather=Number(ui('feather').value)*base.width/Math.max(1,surface.clientWidth);
          const centers=[...points,point].map(([x,y]) => [x*(base.width-1),y*(base.height-1)]);
          const steps=feather>0?Math.min(12,Math.ceil(feather)):1;
          const incoming=R.emptyLabelMap(base.width,base.height);
          let brush=incoming;
          for (let i=1;i<=steps;i++) {
            brush=R.paintLabel(brush,{mode:'brush',index:Math.round(i*255/steps),points:centers,radius:Math.max(0.5,radius+feather*(1-i/steps))});
          }
          for (let i=0;i<selection.length;i++) if (weights[i] && brush[i]) {
            selection[i]=erasing?Math.min(selection[i],255-brush[i]):Math.max(selection[i],brush[i]);
          }
          await save();
        } catch (error) { show(error.message); } finally { busy=false; }
      },
    });
    listen(flowField('clear'),'click',async () => { if (!busy) { selection.fill(0); await save(); } });
    listen(flowField('apply'),'click',async () => {
      if (busy) return;
      if (!selection.some((value,i) => value && weights[i])) throw new Error('请先标记要采纳的区域。');
      busy=true;
      try {
        const merged=CanvasRepaint.adoptPixels(base.pixels,result.pixels,weights,selection);
        const dataUrl=await R.pixelPng(base.width,base.height,merged);
        if (lookup(node.id)!==node || G.flowImageRevision(node)!==revision) return;
        const candidate=step(() => {
          const child=G.flowDerivedResult(state,node,{dataUrl,width:base.width,height:base.height},
            {name:'局部采纳结果',baseId:node.flow.baseId,baseUrl:old,effect:'adopt'});
          G.flowPick(state,child,'accept');
          return child;
        });
        focusFlowCandidate(candidate);
        return openFlowResult(candidate);
      } finally { busy=false; }
    });
    render();
    ready();
  }

  async function openFlowLocal(node) {
    const revision=G.flowImageRevision(node);
    const {root,show,listen,ready}=flowWorkspace('局部修整',
      '<div class="flow-inline">' + flowControl('source','底稿') + flowControl('preview','预览') + '</div>' +
      '<canvas class="flow-canvas" aria-label="框选局部修整范围"></canvas>',
      '<label>操作 <select data-flow-control="mode"><option value="edge">边缘位移</option><option value="transform">选区变换</option><option value="copy">复制选区</option></select></label>' +
      '<label>标注 <select data-flow-control="pick"><option value="region">源选区</option><option value="destination">目标中心</option><option value="restore">刷回底稿的区域</option></select></label>' +
      '<label>外缘 <select data-flow-control="side"><option value="left">画面左</option><option value="right">画面右</option></select></label>' +
      '<div class="flow-inline"><label>水平位移 <input type="number" data-flow-control="dx"></label><label>纵向位移 <input type="number" data-flow-control="dy"></label>' +
      '<label>横向缩放 % <input type="number" min="5" max="600" data-flow-control="scaleX"></label>' +
      '<label>纵向缩放 % <input type="number" min="5" max="600" data-flow-control="scaleY"></label>' +
      '<label>指向 ° <input type="number" data-flow-control="axis"></label><label>旋转 ° <input type="number" data-flow-control="angle"></label>' +
      '<label>羽化像素 <input type="number" min="0" max="128" data-flow-control="feather"></label>' +
      '<label>外缘到固定边 % <input type="number" min="1" max="99" data-flow-control="fixed"></label></div>' +
      '<p class="item-note">向内收窄时，画面左侧填正水平位移，右侧填负值。指段可沿指向按两轴缩放。复制时框选源饰件，再点目标中心。</p>',
      flowControl('apply','保存为新候选'));
    const grid=await R.imagePixels(node.dataUrl);
    if (!root.isConnected || lookup(node.id)!==node) return;
    const baseUrl=node.flow.baseUrl || lookup(node.flow.baseId)?.dataUrl;
    const base=baseUrl ? await R.imagePixels(baseUrl) : null;
    const ui=(key) => root.querySelector(flowField(key));
    const saved=node.flow.localDraft;
    const draft=saved?.sourceRevision===revision ? {...saved} : {sourceRevision:revision,mode:'edge',pick:'region',side:'left',dx:4,dy:0,
      scaleX:100,scaleY:100,axis:0,angle:0,feather:8,fixed:80};
    const surface=root.querySelector('canvas');
    let drag=null,last=null,preview=false,busy=false;
    const keys=['mode','pick','side','dx','dy','scaleX','scaleY','axis','angle','feather','fixed'];
    for (const key of keys) ui(key).value=draft[key];
    const store=() => { node.flow.localDraft={...draft}; persist(); };
    const draw=() => {
      flowCanvas(surface,flowSmallGrid(preview && last?last:grid));
      if (draft.region && !preview) flowPaintRect(surface,[draft.region]);
      if (draft.restore && !preview) flowPaintRect(surface,[draft.restore],'#80d3c4');
      if (drag && draft.pick!=='destination') flowPaintRect(surface,[flowRect(drag[0],drag.at(-1))]);
      if (draft.destination && !preview) {
        const context=surface.getContext('2d'); context.fillStyle='#74e3a2';
        context.beginPath(); context.arc(draft.destination[0]*surface.width,draft.destination[1]*surface.height,4,0,Math.PI*2); context.fill();
      }
    };
    const compute=() => {
      if (draft.mode==='copy' && !draft.destination) throw new Error('请标出复制的目标中心。');
      return RestyleWarp.flowPatch(grid,{...draft,scaleX:draft.scaleX/100,scaleY:draft.scaleY/100,fixed:draft.fixed/100},
        base?.width===grid.width && base?.height===grid.height ? base.pixels : null);
    };
    for (const key of keys) listen(flowField(key),'change',() => {
      draft[key]=['mode','pick','side'].includes(key)?ui(key).value:Number(ui(key).value);
      preview=false; store(); draw();
    });
    flowPaintSurface(surface,{
      begin:(point) => { if (!busy) { drag=[point]; preview=false; draw(); } },
      move:(point) => { if (drag) { drag.push(point); draw(); } },
      end:(point) => {
        if (!drag || !point) { drag=null; return; }
        if (draft.pick==='destination') draft.destination=point;
        else draft[draft.pick]=flowRect(drag[0],point);
        drag=null; store(); draw();
      },
    });
    listen(flowField('source'),'click',() => { preview=false; draw(); });
    listen(flowField('preview'),'click',() => { last=compute(); preview=true; draw(); show('已更新局部变换。'); });
    listen(flowField('apply'),'click',async () => {
      if (busy) return;
      busy=true;
      try {
        const image=compute();
        const dataUrl=await R.pixelPng(image.width,image.height,image.pixels);
        if (lookup(node.id)!==node || G.flowImageRevision(node)!==revision) return;
        const candidate=step(() => G.flowDerivedResult(state,node,{dataUrl,width:image.width,height:image.height},{effect:draft.mode,
          name:{edge:'边缘位移候选',transform:'选区变换候选',copy:'复制选区候选'}[draft.mode],sourceRevision:revision}));
        focusFlowCandidate(candidate);
        return openFlowResult(candidate);
      } finally { busy=false; }
    });
    draw();
    ready();
  }
