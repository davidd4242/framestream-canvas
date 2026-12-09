/* 画风迁移流程的可见像素和分区处理。部位左右按画面方向命名。 */
var RestyleFlow = (() => {
  'use strict';
  const phase2Parts = [
    ['back_hair','hair','后发'], ['leg_L','sock','画面左腿足'], ['leg_R','sock','画面右腿足'],
    ['arm_L','sleeve','画面左袖臂'], ['arm_R','sleeve','画面右袖臂'], ['skirt','cloth','裙子'],
    ['torso','cloth','躯干衣料'], ['front_hair','hair','前发'], ['face','face','脸'],
    ['headwear','accessory','发饰'], ['tail_L','tail','画面左马尾'], ['tail_R','tail','画面右马尾'],
  ].map(([id,kind,name],i) => ({id,index:i+1,kind,name,file:id+'.png'}));

  function validateParts(parts) {
    if (!Array.isArray(parts) || !parts.length || parts.length > 254) throw new Error('清单须包含 1 到 254 个部位。');
    const ids = new Set(), indices = new Set(), filenames = new Set();
    return parts.map(({id,index,kind,name,file},i) => {
      if (typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || id==='other' || ids.has(id) ||
          !Number.isInteger(index) || index<1 || index>254 || indices.has(index) ||
          typeof name!=='string' || !name.trim() || (file && (typeof file!=='string' || filenames.has(file)))) {
        throw new Error('部位 ID、灰度编号、名称或文件重复或无效。');
      }
      ids.add(id);
      indices.add(index);
      if (file) filenames.add(file);
      const color = (CanvasGraph.partColors[i] || '#' + ((0x987701 + 0x51e8d5 * i) & 0xffffff).toString(16).padStart(6,'0'));
      return {id,index,kind:typeof kind==='string' ? kind : 'custom',name:name.trim(),file:file || '',color};
    });
  }

  function foreground({width,height,pixels},labels) {
    const solid = new Uint8Array(width*height);
    const corners = [0,width-1,(height-1)*width,width*height-1].map((i) => pixels.subarray(i*4,i*4+4));
    if (corners.filter((pixel) => pixel[3]<16).length>=2) {
      for (let i=0;i<solid.length;i++) solid[i] = labels?.[i] || pixels[i*4+3] ? 255 : 0;
      return solid;
    }
    const channels = [0,1,2].map((channel) => corners.map((pixel) => pixel[channel]).sort((a,b) => a-b)[1]);
    solid.fill(255);
    const queue = new Uint32Array(solid.length);
    let read=0, write=0;
    const add = (i) => {
      if (!solid[i] || labels?.[i]) return;
      const offset = i*4;
      if (pixels[offset+3] && channels.some((color,channel) => Math.abs(color-pixels[offset+channel])>18)) return;
      solid[i]=0;
      queue[write++]=i;
    };
    for (let x=0;x<width;x++) { add(x); add((height-1)*width+x); }
    for (let y=0;y<height;y++) { add(y*width); add(y*width+width-1); }
    while (read<write) {
      const i=queue[read++];
      if (i%width) add(i-1);
      if (i%width<width-1) add(i+1);
      if (i>=width) add(i-width);
      if (i+width<solid.length) add(i+width);
    }
    for (let i=0;i<solid.length;i++) if (!pixels[i*4+3] && !labels?.[i]) solid[i]=0;
    return solid;
  }

  // 阶段三的 RGB 阈值，先用透明度／连边背景排除画布背景。
  function reviewForeground(grid) {
    const {pixels}=grid;
    const mask=foreground(grid);
    let hasForeground=false, hasBackground=false;
    for (let i=0;i<mask.length;i++) {
      if (!mask[i]) { hasBackground=true; continue; }
      const r=pixels[4*i], g=pixels[4*i+1], b=pixels[4*i+2];
      const low=Math.min(r,g,b);
      mask[i]=low<210 || Math.max(r,g,b)-low>35 ? 1 : 0;
      hasForeground ||= Boolean(mask[i]);
    }
    if (!hasBackground || !hasForeground) return null;
    return mask;
  }

  function tailGuide({width,height,labels,parts}) {
    const tails=parts.filter(({kind}) => kind==='tail');
    if (!labels || tails.length!==2) return null;
    const boxes=new Map(tails.map(({index}) => [index,[width,height,-1,-1]]));
    for (let i=0;i<labels.length;i++) {
      const box=boxes.get(labels[i]);
      if (!box) continue;
      const x=i%width,y=Math.floor(i/width);
      box[0]=Math.min(box[0],x); box[1]=Math.min(box[1],y);
      box[2]=Math.max(box[2],x); box[3]=Math.max(box[3],y);
    }
    const [left,right]=[...boxes.values()].sort((a,b) => a[0]+a[2]-b[0]-b[2]);
    if ([left,right].some(([x0,y0,x1,y1]) => x0>x1 || y0>y1) || left[0]>=right[0] || left[2]>=right[2]) return null;
    return [left,right].map(([x0,y0,x1,y1]) => [x0/width,y0/height,(x1+1)/width,(y1+1)/height]);
  }

  function reviewTailSpan({width,height},mask,guide) {
    if (!guide) return {reason:'缺少可用的双马尾分区，请手标两端。'};
    if (!mask) return {reason:'无法区分着色前景与背景，请手标两端。'};
    const edges=guide.map(([x0,y0,x1,y1],side) => {
      // 仅在各自分区的外侧搜索，给重绘的尾缘留四个百分点的移动空间。
      const middle=(x0+x1)/2;
      const left=Math.max(0,Math.floor((side?middle:x0-0.04)*width));
      const right=Math.min(width-1,Math.ceil((side?x1+0.04:middle)*width)-1);
      const top=Math.max(0,Math.floor((y0-0.04)*height));
      const bottom=Math.min(height-1,Math.ceil((y1+0.04)*height)-1);
      let edge=null;
      for (let y=top;y<=bottom;y++) for (let x=left;x<=right;x++) {
        if (!mask[y*width+x]) continue;
        edge=edge===null?x:(side?Math.max(edge,x):Math.min(edge,x));
      }
      return edge;
    });
    if (edges.some((edge) => edge===null) || edges[0]>=edges[1]) return {reason:'两侧马尾外缘未同时达到颜色阈值，请手标两端。'};
    return {span:edges[1]-edges[0]+1};
  }

  function reviewFootClearance({width,height},mask,points) {
    if (!mask) return {reason:'无法区分着色前景与背景，请手标两只足底。'};
    const {footL,footR}=points;
    if (!footL || !footR || Math.abs(footL[0]-footR[0])<=0.002) return {reason:'缺少两只可分辨的脚底点，请校准脚底或手标足底。'};
    const radius=Math.max(1,Math.floor(Math.abs(footL[0]-footR[0])*(width-1)*0.45));
    const rows=Math.max(1,Math.ceil(height*0.04));
    const soles=[footL,footR].map(([nx,ny]) => {
      const x=Math.round(nx*(width-1)), y=Math.round(ny*(height-1));
      const left=Math.max(0,x-radius), right=Math.min(width-1,x+radius);
      for (let row=Math.min(height-1,y+rows);row>=Math.max(0,y-rows);row--) {
        for (let col=left;col<=right;col++) if (mask[row*width+col]) return row;
      }
      return null;
    });
    if (soles.some((row) => row===null)) return {reason:'至少一只脚附近没有找到着色的鞋袜边缘，请校准脚底或手标足底。'};
    return {clearance:height-1-Math.max(...soles)};
  }

  function partition(size, parts, labels, transparentLayers, topWins=false) {
    const {width,height} = size;
    const count = width*height;
    const valid = new Set(parts.map((part) => part.index));
    if (labels && (labels.length!==count || labels.some((value) => value && !valid.has(value)))) {
      throw new Error('标签尺寸不符或包含清单未声明的灰度索引。');
    }
    const generated = new Uint8Array(count);
    const overlaps = new Uint8Array(count);
    let mismatches = 0;
    for (const part of parts) {
      const alpha = transparentLayers.get(part.id);
      if (!alpha) continue;
      if (alpha.length!==count) throw new Error(part.name + ' 的尺寸与原图不符。');
      for (let i=0;i<count;i++) {
        if (labels && Boolean(alpha[i])!==(labels[i]===part.index)) mismatches++;
        if (!alpha[i]) continue;
        if (generated[i]) overlaps[i]=1;
        generated[i]=part.index;
      }
    }
    const overlap = overlaps.reduce((sum, value) => sum+value,0);
    return { labels:labels || ((!overlap || topWins) ? generated : null),overlap,mismatches };
  }

  function labelPreview(labels, parts, solid, source, opaque = false) {
    const colors = new Map(parts.map(({index,color}) => [index,
      [1,3,5].map((channel) => parseInt(color.slice(channel,channel+2),16))]));
    const frame = new Uint8ClampedArray(source);
    for (let i=0;i<labels.length;i++) {
      const color=colors.get(labels[i]);
      if (!color && !solid?.[i]) continue;
      const alpha = opaque ? 1 : color ? 0.56 : 0.16;
      const rgb=color || [245,188,90], offset=i*4;
      for (let k=0;k<3;k++) frame[offset+k] = rgb[k]*alpha+frame[offset+k]*(1-alpha);
      frame[offset+3]=255;
    }
    return frame;
  }

  return {phase2Parts,validateParts,foreground,partition,labelPreview,reviewForeground,tailGuide,reviewTailSpan,reviewFootClearance};
})();
