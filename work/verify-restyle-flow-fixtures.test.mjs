import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import './graph.js';
import './runtime.js';
import './repaint.js';

const runtime=globalThis.CanvasRuntime;
const Warp=new Function(readFileSync(new URL('./restyle-warp.js',import.meta.url),'utf8')+'\nreturn RestyleWarp;')();
const Flow=new Function(readFileSync(new URL('./restyle-flow.js',import.meta.url),'utf8')+'\nreturn RestyleFlow;')();
const root=process.env.RESTYLE_PHASE2_IMAGES || '/Volumes/A/anime-deai-project/restyle-v6-loop';
const python=fileURLToPath(new URL('../outputs/.art-coach-venv/bin/python',import.meta.url));
const phase2Paths=['in/char.png','phase2-work/labels-source.png','phase2-work/warp-metrics.json'];
const phase3Paths=['phase3/best.png','phase3/review-best.json','phase3b/warp-metrics.json','phase3c/repaint-01.png','phase3c/mask-01.png','phase3c/mask-02.png'];
const skip=(paths) => !existsSync(python) ? '当前机器缺少图像测试所用的本机环境' :
  paths.some((path) => !existsSync(join(root,path))) ? '缺少阶段二或阶段三本地夹具' : false;

function picture(path,mode='RGBA') {
  const script='import sys, struct; from PIL import Image\nim=Image.open(sys.argv[1]).convert(sys.argv[2]); sys.stdout.buffer.write(struct.pack(">II",*im.size)+im.tobytes())';
  const bytes=execFileSync(python,['-B','-c',script,join(root,path),mode],{maxBuffer:40_000_000});
  const width=bytes.readUInt32BE(0),height=bytes.readUInt32BE(4);
  return {width,height,pixels:new Uint8ClampedArray(bytes.buffer,bytes.byteOffset+8,bytes.length-8)};
}

test('阶段二的 12 张透明层逐像素对应标签，比例图共享一张映射', {skip:skip(phase2Paths)}, async () => {
  const source=picture('in/char.png');
  const {width,height}=source;
  const labels=await runtime.decodeLabelMap('data:image/png;base64,' + readFileSync(join(root,phase2Paths[1])).toString('base64'),source);
  const parts=Flow.validateParts(Flow.phase2Parts);
  const layerFiles=parts.map(({file}) => join(root,'phase2-work/layers-source',file));
  assert.ok(layerFiles.every((file) => existsSync(file)));
  let rebuilt=0;
  for (const part of parts) {
    const item=picture('phase2-work/layers-source/'+part.file);
    assert.deepEqual([item.width,item.height],[width,height]);
    let matching=0;
    for (let i=0;i<labels.length;i++) {
      const alpha=item.pixels[4*i+3];
      assert.equal(alpha>0,labels[i]===part.index);
      if (!alpha) continue;
      const at=4*i;
      assert.equal(item.pixels[at],source.pixels[at]);
      assert.equal(item.pixels[at+1],source.pixels[at+1]);
      assert.equal(item.pixels[at+2],source.pixels[at+2]);
      matching++;
    }
    assert.ok(matching>0);
    rebuilt+=matching;
  }
  assert.equal(rebuilt,labels.reduce((sum,label) => sum+Boolean(label),0));
  const metrics=JSON.parse(readFileSync(join(root,phase2Paths[2])));
  const points=Object.fromEntries(Object.entries(metrics.inputPoints).map(([key,[x,y]]) => [key,[x/(width-1),y/(height-1)]]));
  const grid={...source,labels,silhouette:labels.map((value) => value?255:0),parts};
  const sourceMetrics=Warp.flowMeasure(points,grid);
  const plan=Warp.flowPlan(points,{heads:6.8,legRatio:0.7088,anchor:'both'});
  const mapped=Warp.flowRender(grid,plan);
  const measurements=Warp.flowMeasure(plan.points,{...mapped,parts});
  assert.equal(mapped.cropped,false);
  assert.ok(Math.abs(measurements.heads-6.8)<1e-10);
  assert.ok(Math.abs(measurements.legRatio-0.7088)<1e-10);
  assert.equal(sourceMetrics.span,1035);
  assert.ok(measurements.span<=sourceMetrics.span);
  assert.ok(measurements.clearance>=1);
  for (let i=0;i<labels.length;i++) assert.equal(Boolean(mapped.labels[i]),Boolean(mapped.silhouette[i]));
});

function boxFromMask(path,side='all') {
  const {width,height,pixels}=picture(path,'L');
  let left=width,right=0,top=height,bottom=0;
  for (let i=0;i<pixels.length;i++) {
    const x=i%width,y=Math.floor(i/width);
    if (!pixels[i] || (side==='left' && x>=width/2)) continue;
    left=Math.min(left,x); right=Math.max(right,x+1); top=Math.min(top,y); bottom=Math.max(bottom,y+1);
  }
  assert.ok(left<right && top<bottom);
  return [left/width,top/height,right/width,bottom/height];
}

test('阶段 B/C 本地图验证裙下比例、尾缘范围、指段缩放和簪尖旋转复制', {skip:skip(phase3Paths)}, () => {
  const source=picture(phase3Paths[0]);
  const {width,height}=source;
  const review=JSON.parse(readFileSync(join(root,phase3Paths[1])));
  const fixture=JSON.parse(readFileSync(join(root,phase3Paths[2])));
  const points=Object.fromEntries(Object.entries(review.points).map(([key,[x,y]]) => [key,[x/(width-1),y/(height-1)]]));
  points.neck[1]=fixture.manual_neck_y/(height-1);
  points.hipL[1]=points.hipR[1]=fixture.manual_hip_y_both/(height-1);
  points.hem=[0.5,fixture.protected_through_y/(height-1)];
  const plan=Warp.flowPlan(points,{legRatio:0.709,skirtOnly:true});
  assert.ok(Math.abs(Warp.flowMeasure(plan.points).legRatio-0.709)<1e-9);
  const warped=Warp.flowRender(source,plan);
  const protectedEnd=(fixture.protected_through_y+1)*width*4;
  assert.equal(Buffer.compare(Buffer.from(warped.pixels.buffer,0,protectedEnd),Buffer.from(source.pixels.buffer,source.pixels.byteOffset,protectedEnd)),0);
  const cuff=picture(phase3Paths[3]);
  const cuffRect=boxFromMask(phase3Paths[4],'left');
  const pinRect=boxFromMask(phase3Paths[5]);
  const tail=[0.01,0.24,0.34,0.54];
  const examples=[
    [source,{mode:'edge',region:tail,side:'left',dx:8,feather:8}],
    [cuff,{mode:'transform',region:cuffRect,scaleX:0.55,scaleY:0.57,axis:-15,feather:4}],
    [source,{mode:'copy',region:pinRect,destination:[0.30,0.19],scaleX:0.8,scaleY:0.8,angle:26,feather:3}],
  ];
  for (const [frame,settings] of examples) {
    const out=Warp.flowPatch(frame,settings);
    const before=Buffer.from(frame.pixels.buffer,frame.pixels.byteOffset,frame.pixels.byteLength);
    assert.deepEqual([out.width,out.height],[width,height]);
    assert.notEqual(Buffer.compare(Buffer.from(out.pixels.buffer),before),0);
    const protectedRow=Math.floor(height*0.85)*width*4;
    assert.equal(Buffer.compare(Buffer.from(out.pixels.buffer,protectedRow),before.subarray(protectedRow)),0);
  }
});

test('采纳候选时零权重或未涂到的区域保持原像素', () => {
  const original=Uint8ClampedArray.of(11,22,33,0,12,32,50,255,80,88,96,255,4,5,6,255);
  const edited=Uint8ClampedArray.of(99,99,99,99,50,0,0,255,99,0,0,255,10,15,20,255);
  const selected=Uint8Array.of(255,255,0,128);
  const valid=Uint8Array.of(0,90,255,255);
  assert.deepEqual([...CanvasRepaint.adoptPixels(original,edited,valid,selected)],
    [11,22,33,0,50,0,0,255,80,88,96,255,7,10,13,255]);
});

test('成图用双侧颜色阈值和双足前景测原尺寸，缺少证据时说明原因', () => {
  const width=100,height=120;
  const pixels=new Uint8ClampedArray(width*height*4).fill(255);
  const labels=new Uint8Array(width*height);
  const parts=[{index:1,kind:'tail'},{index:2,kind:'tail'}];
  const rect=(x0,y0,x1,y1,color,label=0) => {
    for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) {
      const index=y*width+x;
      pixels.set([...color,255],index*4);
      labels[index]=label;
    }
  };
  rect(10,24,34,58,[180,174,200],1);
  rect(66,24,88,58,[217,247,255],2); // min(RGB)>=210 but the color range is greater than 35.
  rect(33,17,67,88,[60,45,52]);
  rect(40,89,47,108,[192,197,199]);
  rect(53,89,60,113,[197,193,200]);
  rect(1,97,2,99,[55,45,50]); // unrelated foreground, outside the tail and foot regions.
  rect(41,114,46,115,[233,234,235]); // pale pixels below the actual sole fail the RGB threshold.
  const grid={width,height,pixels,labels,parts};
  const guide=Flow.tailGuide(grid);
  const points={footL:[43/99,106/119],footR:[57/99,111/119]};
  const mask=Flow.reviewForeground(grid);
  assert.deepEqual(Flow.reviewTailSpan(grid,mask,guide),{span:79});
  assert.deepEqual(Flow.reviewFootClearance(grid,mask,points),{clearance:6});
  assert.match(Flow.reviewFootClearance(grid,mask,{footL:points.footL}).reason,/两只/);
  assert.match(Flow.reviewTailSpan(grid,mask,null).reason,/分区/);
  rect(66,24,88,58,[255,255,255]);
  assert.match(Flow.reviewTailSpan(grid,Flow.reviewForeground(grid),guide).reason,/两侧/);
  rect(53,89,60,119,[197,193,200]);
  assert.deepEqual(Flow.reviewFootClearance(grid,Flow.reviewForeground(grid),{...points,footR:[57/99,1]}),{clearance:0});
  pixels.fill(255);
  assert.equal(Flow.reviewForeground(grid),null);
  assert.match(Flow.reviewFootClearance(grid,null,points).reason,/前景/);
});

function ledgerHarness() {
  const records=new Map();
  const openLocks=new Set();
  let transactionTail=Promise.resolve();
  const db={
    objectStoreNames:{contains:() => true},
    transaction() {
      const transaction={};
      let release,abort=false;
      const previous=transactionTail;
      transactionTail=new Promise((resolve) => { release=resolve; });
      const queue=[];
      const store={
        getAll({lower,upper}) {
          const request={};
          previous.then(() => {
            request.result=structuredClone([...records.values()].filter(
              (value) => value.workflowId===lower[0] && value.attemptId>=lower[1] && value.attemptId<=upper[1]));
            request.onsuccess?.();
            if (!abort) for (const item of queue) records.set(item.attemptId,item);
            release();
            if (abort) transaction.onabort?.(); else transaction.oncomplete?.();
          });
          return request;
        },
        put(item) { queue.push(structuredClone(item)); },
      };
      transaction.objectStore=() => store;
      transaction.abort=() => { abort=true; };
      return transaction;
    },
  };
  const indexedDB={open() {
    const request={result:db};
    queueMicrotask(() => request.onsuccess());
    return request;
  }};
  const globalScope={crypto:globalThis.crypto,navigator:{locks:{async request(id,options,callback) {
    if (openLocks.has(id)) return callback(null);
    openLocks.add(id);
    try { return await callback({name:id}); } finally { openLocks.delete(id); }
  }}}};
  const make=() => new Function('globalThis','indexedDB','IDBKeyRange',
    readFileSync(new URL('./runtime.js',import.meta.url),'utf8')+'\nreturn globalThis.CanvasRuntime;')(
    {...globalScope},indexedDB,{bound:(lower,upper) => ({lower,upper})});
  return {make,records};
}

test('调用账本保留跨会话计数，拒绝并发并恢复已发送的记录', async () => {
  const {make,records}=ledgerHarness();
  const first=make(),second=make();
  const id='workflow-1';
  const wait=Promise.withResolvers(), started=Promise.withResolvers();
  const details={stage:'generate',endpoint:'/generate',inputRevision:'1',local:true};
  let calls=0;
  const run=first.runFlowAttempt(id,details,async () => { calls++; started.resolve(); await wait.promise; return 'ok'; });
  await started.promise;
  assert.equal((await second.flowUsage(id)).counts.pending,1);
  await assert.rejects(second.runFlowAttempt(id,details,async () => { calls++; }),/已有请求/);
  wait.resolve();
  assert.equal((await run).attempt.sequence,1);
  const cancel=new AbortController();
  cancel.abort();
  assert.equal(await first.runFlowAttempt(id,details,async () => { calls++; },{signal:cancel.signal}),null);
  await assert.rejects(first.runFlowAttempt(id,details,async () => {
    throw Object.assign(new Error('本机忙'),{status:429,modelDispatched:'0'});
  }),/本机忙/);
  records.set('lost',{workflowId:id,attemptId:'lost',outcome:'sent',stage:'partition',time:Date.now(),leaseUntil:Date.now()+10_000,sequence:2});
  const recovered=await make().flowUsage(id);
  assert.equal(recovered.counts.unknown,1);
  assert.equal(recovered.counts.pending,0);
  const retry=await second.runFlowAttempt(id,{...details,stage:'repaint',endpoint:'/repaint'},async () => { calls++; return 'retry'; });
  assert.equal(retry.attempt.sequence,3);
  assert.equal(calls,2);
  assert.deepEqual((await first.flowUsage(id)).counts,{partition:1,generate:1,repaint:1,total:3,unknown:1,pending:0});
  assert.equal((await first.flowUsage('copied-board')).counts.total,0);
});

test('冻结参考顺序和尺寸后，运行时只向替身提交一张生图请求', async () => {
  const graph=globalThis.CanvasGraph;
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=';
  const styleImage='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwCzgBAAI+AV8aDVfDAAAAAElFTkSuQmCC';
  const designText='保留方形衣扣，双脚完整。';
  const styleText='使用冷灰紫细描线，重绘面部光影。';
  const file={dataUrl:image,width:1,height:1};
  const state=graph.create();
  const layers=graph.makeRestyleFlow(state);
  const ofType=(type) => state.nodes.find((node) => node.type===type);
  const proportions=ofType('restyle-proportions'),flat=ofType('restyle-flat'),gen=ofType('generate');
  Object.assign(state.nodes.find((node) => node.flow?.step==='character'),file);
  Object.assign(state.nodes.find((node) => node.flow?.step==='style'),{...file,name:'S1',dataUrl:styleImage});
  for (const node of [layers,proportions,flat]) graph.publishFlow(state,node,graph.flowSourceRevision(state,node),file);
  Object.assign(gen,{customWidth:1,customHeight:1});
  gen.flow.draft={checklist:designText};
  gen.fields.style=styleText;
  const face=graph.addNode(state,'reference',{...file,name:'脸部裁片'});
  graph.connect(state,face.id,gen.id,'画风参考');
  const job=graph.buildJob(state,gen.id);
  const calls=[];
  const fetchOriginal=globalThis.fetch;
  const {FileReader:oldReader,Image:oldImage}=globalThis;
  try {
    globalThis.FileReader=class {
      async readAsArrayBuffer(blob) { this.result=await blob.arrayBuffer(); this.onload(); }
      async readAsDataURL(blob) {
        this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
        this.onload();
      }
    };
    globalThis.Image=class {
      set src(url) {
        const bytes=Buffer.from(url.split(',')[1],'base64');
        this.naturalWidth=bytes.readUInt32BE(16);
        this.naturalHeight=bytes.readUInt32BE(20);
        queueMicrotask(() => this.onload());
      }
    };
    globalThis.fetch=async (target,options) => {
      assert.equal(target,'http://127.0.0.1:12345/generate');
      calls.push(JSON.parse(options.body));
      return new Response(Buffer.from(image.split(',')[1],'base64'),{headers:{'Content-Type':'image/png',
        'X-Canvas-Generation-Warning':'flat-reference-too-similar'}});
    };
    const result=await runtime.execute('http://127.0.0.1:12345/generate',job);
    assert.equal(result.width,1);
    assert.equal(calls.length,1);
    const inputRevision=graph.flowSourceRevision(state,gen);
    const candidate=graph.saveFlowGeneration(state,gen,job,result,{attemptId:'synthetic',inputRevision});
    assert.equal(candidate.status,'ready');
    assert.equal(candidate.flow.generationWarning,'flat-reference-too-similar');
    assert.equal(graph.create(JSON.parse(JSON.stringify(state))).nodes.find(({id}) => id===candidate.id).flow.generationWarning,
      'flat-reference-too-similar');
    assert.equal(calls[0].variants,1);
    assert.ok(calls[0].prompt.includes(designText));
    assert.ok(calls[0].prompt.includes(styleText));
    assert.deepEqual(calls[0].references.map(({role,name,dataUrl}) => [role,name,dataUrl]),[
      ['构图参考','平涂设计图',image],['画风参考','S1',styleImage],['画风参考','脸部裁片',image],
    ]);
  } finally {
    globalThis.fetch=fetchOriginal;
    if (oldReader) globalThis.FileReader=oldReader; else delete globalThis.FileReader;
    if (oldImage) globalThis.Image=oldImage; else delete globalThis.Image;
  }
});
