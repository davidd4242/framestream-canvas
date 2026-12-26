// 摄影机控制的示意预览：本机有角色与街景文件时用它们入镜，否则用内置的黄昏街道 3D 场景；按机身 / 镜头 / 焦段 / 光圈实时重画。只在本机用 WebGL2 计算，不调用生图。
// 视角、机位与虚化按画幅、焦距、光圈和距离计算；机身色彩与镜头性格是近似风格，不是厂商实测数据。
(() => {
'use strict';
const BASE_FOCAL = 40, FULL_FRAME = 36;
// 小图上虚化不易看清，统一放大显示；各档之间的比例不变。
const BLUR_GAIN = 1.6;

const neutral = { width: FULL_FRAME, exposure: 1, contrast: 1, saturation: 1, warm: 0, tint: 0, lift: 0, rolloff: 0, split: 0, grain: 0, sharp: 0 };
const bodies = {
  'ARRI Alexa 35': { width: 27.99, contrast: 0.95, saturation: 0.97, warm: 0.04, lift: 0.008, rolloff: 0.75, split: 0.25, grain: 0.022, note: '高光过渡柔和，肤色偏暖' },
  'ARRI Alexa Mini LF': { width: 36.7, contrast: 0.95, saturation: 0.96, warm: 0.035, lift: 0.01, rolloff: 0.65, split: 0.2, grain: 0.014, note: '大画幅，柔和细腻，肤色自然' },
  'ARRI Alexa 65': { width: 54.12, exposure: 1.02, contrast: 0.93, saturation: 0.95, warm: 0.03, lift: 0.008, rolloff: 0.8, split: 0.15, grain: 0.005, sharp: 0.1, note: '65mm 画幅，视野开阔，过渡极细' },
  'Sony Venice': { width: 36.2, exposure: 1.04, saturation: 1.04, warm: -0.06, lift: 0.006, rolloff: 0.35, grain: 0.01, sharp: 0.15, note: '全画幅，中性偏冷，暗部干净' },
  'Sony Venice 2': { width: 35.9, exposure: 1.05, contrast: 1.02, saturation: 1.06, warm: -0.035, lift: 0.004, rolloff: 0.45, grain: 0.006, sharp: 0.22, note: '全画幅，色彩更饱满，细节清楚' },
  'Sony FX3': { width: 35.6, exposure: 1.12, contrast: 1.06, saturation: 1.05, warm: -0.08, tint: -0.012, lift: 0.01, rolloff: 0.1, grain: 0.008, sharp: 0.35, note: '小型全画幅，夜景明亮，偏冷偏锐' },
  'RED V-Raptor': { width: 40.96, contrast: 1.2, saturation: 1.2, tint: 0.012, grain: 0.012, sharp: 0.55, note: '画幅最大，反差强、颜色浓、锐利' },
  'RED Komodo 6K': { width: 27.03, contrast: 1.16, saturation: 1.12, warm: 0.02, tint: 0.015, grain: 0.026, sharp: 0.4, note: 'S35 画幅，反差较强，颗粒略多' },
  'Canon C500 Mark II': { width: 38.1, exposure: 1.06, contrast: 1.02, saturation: 1.08, warm: 0.07, tint: 0.022, rolloff: 0.25, grain: 0.014, note: '全画幅，肤色红润，过渡平顺' },
  'Canon C70': { width: 26.2, exposure: 1.1, contrast: 1.03, saturation: 1.1, warm: 0.09, tint: 0.03, rolloff: 0.15, grain: 0.03, note: '明亮，红色与肤色偏暖' },
  'Blackmagic URSA': { width: 27.03, exposure: 0.95, contrast: 1.1, saturation: 0.86, warm: 0.04, tint: -0.03, lift: 0.004, rolloff: 0.3, split: 0.8, grain: 0.055, note: '胶片感，青影暖光，颗粒较明显' },
  'Panavision DXL2': { width: 40.96, contrast: 1.06, saturation: 1.02, warm: 0.055, lift: 0.004, rolloff: 0.6, split: 0.35, grain: 0.012, sharp: 0.1, note: '大画幅，暖调电影色，高光厚实' },
  'Fujifilm GFX100 II': { width: 43.8, exposure: 1.02, contrast: 1.07, saturation: 0.92, warm: -0.02, tint: -0.02, rolloff: 0.3, split: 0.45, grain: 0.012, sharp: 0.3, note: '中画幅，青绿暗部，颜色克制' },
  'Hasselblad X2D': { width: 43.8, exposure: 1.03, contrast: 1.01, saturation: 1.0, warm: 0.025, rolloff: 0.4, grain: 0.003, sharp: 0.32, note: '中画幅，颜色自然，画面干净' },
  'Leica M11': { width: 36, exposure: 0.95, contrast: 1.16, saturation: 0.94, warm: 0.015, tint: 0.008, grain: 0.012, sharp: 0.4, note: '全画幅，暗部深，反差扎实' },
  'Arriflex 435 35mm 胶片': { width: 24.89, contrast: 1.08, saturation: 1.04, warm: 0.075, lift: 0.014, rolloff: 0.85, split: 0.6, grain: 0.06, note: '35mm 胶片，暖高光、青暗部，颗粒自然' },
  'Arriflex 416 16mm 胶片': { width: 12.52, exposure: 0.98, contrast: 1.05, saturation: 0.9, warm: 0.09, tint: -0.012, lift: 0.028, rolloff: 0.7, split: 0.5, grain: 0.12, note: '超 16mm 胶片，视角明显收窄，粗颗粒' },
  'IMAX 65mm 胶片': { width: 70.41, exposure: 1.02, contrast: 1.09, saturation: 1.07, warm: 0.04, rolloff: 0.9, split: 0.3, grain: 0.01, sharp: 0.2, note: '最大画幅，视野最开阔，通透厚实' },
};
const plain = { blades: 0, squeeze: 1, rim: 0, streak: 0, streakLength: 0, glow: 0.2, vignette: 0, distort: 0, fringe: 0, soft: 0, warm: 0, contrast: 1 };
const lenses = {
  'Cooke S4': { blades: 8, rim: 0.1, glow: 0.42, vignette: 0.28, distort: 0.015, fringe: 0.0009, soft: 0.2, warm: 0.05, contrast: 0.98, note: '暖调柔和，八角光斑' },
  'Cooke S7/i': { blades: 0, rim: 0.05, glow: 0.34, vignette: 0.16, distort: 0.006, fringe: 0.0005, soft: 0.12, warm: 0.04, contrast: 1, note: '全画幅暖调，圆形光斑，轻微柔化' },
  'Cooke Anamorphic/i': { squeeze: 0.5, rim: 0.15, streak: 0.45, streakLength: 0.3, glow: 0.44, vignette: 0.36, distort: 0.07, fringe: 0.0016, soft: 0.24, warm: 0.05, contrast: 0.95, note: '变形宽银幕，椭圆光斑，暖调、拉丝含蓄' },
  'Zeiss Supreme Prime': { rim: 0.3, glow: 0.16, vignette: 0.12, fringe: 0.0002, warm: -0.045, contrast: 1.08, note: '干净通透，圆形光斑' },
  'Zeiss Master Prime': { rim: 0.12, glow: 0.12, vignette: 0.08, fringe: 0.0001, warm: -0.02, contrast: 1.14, note: '高反差，边缘清楚，几乎没有色散' },
  'Zeiss Super Speed': { blades: 8, rim: 0.45, glow: 0.52, vignette: 0.32, distort: 0.01, fringe: 0.0014, soft: 0.26, warm: -0.015, contrast: 0.94, note: '七八十年代老镜，光晕明显，光斑有棱角' },
  'ARRI Signature Prime': { rim: -0.45, glow: 0.24, vignette: 0.1, fringe: 0.0002, soft: 0.1, warm: 0.03, contrast: 0.98, note: '现代柔和，光斑平滑，肤色好看' },
  'Panavision Primo': { rim: 0.2, glow: 0.22, vignette: 0.15, fringe: 0.0004, soft: 0.04, warm: 0.035, contrast: 1.1, note: '经典好莱坞质感，微暖，反差饱满' },
  'Panavision C 系列': { squeeze: 0.5, rim: 0.55, streak: 0.8, streakLength: 0.52, glow: 0.5, vignette: 0.5, distort: 0.1, fringe: 0.0028, soft: 0.35, warm: 0.02, contrast: 0.9, note: '变形宽银幕，椭圆光斑、蓝色拉丝、边缘弯曲' },
  'Leica Summilux-C': { rim: -0.75, glow: 0.3, vignette: 0.2, fringe: 0.0004, soft: 0.08, warm: 0.02, contrast: 1.03, note: '细腻通透，光斑边缘柔化' },
  'Leica Noctilux': { rim: -0.3, glow: 0.48, vignette: 0.52, distort: 0.004, fringe: 0.0018, soft: 0.2, warm: 0.03, contrast: 0.97, note: '梦幻光晕，四角变暗，适合大光圈' },
  'Atlas Orion 变形宽银幕': { squeeze: 0.5, rim: 0.2, streak: 1.25, streakLength: 0.34, glow: 0.26, vignette: 0.3, distort: 0.055, fringe: 0.0014, warm: -0.025, contrast: 1.07, note: '变形宽银幕，椭圆光斑，拉丝更亮更短' },
  'Hawk V-Lite 变形宽银幕': { squeeze: 0.5, rim: 0.4, streak: 0.6, streakLength: 0.44, glow: 0.36, vignette: 0.42, distort: 0.08, fringe: 0.002, soft: 0.16, warm: -0.05, contrast: 1, note: '变形宽银幕，偏冷，蓝色拉丝较长' },
  'Angénieux Optimo': { blades: 0, rim: 0.25, glow: 0.3, vignette: 0.24, distort: 0.022, fringe: 0.0007, soft: 0.1, warm: 0.03, contrast: 1.02, note: '电影变焦镜头，温润均匀' },
  'Canon K35': { rim: 0.35, glow: 0.62, vignette: 0.3, distort: 0.012, fringe: 0.0012, soft: 0.32, warm: 0.075, contrast: 0.9, note: '七十年代老镜，暖色光晕，低反差' },
  'Canon CN-E': { rim: 0.1, glow: 0.2, vignette: 0.14, fringe: 0.0003, soft: 0.03, warm: 0.045, contrast: 1.05, note: '干净偏暖，光斑圆润' },
  'Sigma Cine FF': { rim: 0.35, glow: 0.12, vignette: 0.18, fringe: 0.0003, warm: -0.01, contrast: 1.12, note: '锐利直接，反差高，光斑边缘清楚' },
  'Helios 44-2': { blades: 8, rim: 0.7, glow: 0.58, vignette: 0.48, distort: 0.018, fringe: 0.0022, soft: 0.34, warm: 0.06, contrast: 0.88, note: '苏联老镜，光斑亮边，边缘偏软偏暗' },
};

// 前景灯笼的位置（x 右、y 上、z 向里），用来看前景虚化。
const LANTERN = [-0.47, 1.73, -0.25];
const number = (text) => Number(/[\d.]+/.exec(text || '')?.[0]) || 0;
// 焦段越长机位越远：人物逐渐变大，同时背景被压缩。
const distanceFor = (focal) => 1.45 * Math.pow(focal / BASE_FOCAL, 0.62);
// 街景渲染图所用的机位高度，与焦段对应。
const eyeFor = (focal, distance) => 1.87 - 0.48 * (FULL_FRAME / focal * distance * 0.66);

function settings(camera) {
  const body = { ...neutral, ...bodies[camera?.body] }, lens = { ...plain, ...lenses[camera?.lens] };
  const focal = number(camera?.focal) || BASE_FOCAL, stop = number(camera?.aperture), distance = distanceFor(focal);
  // 光圈口径（mm）→ 无穷远处弥散圆直径占画面宽度的比例；未指定光圈时全部清晰。
  const blur = stop ? BLUR_GAIN * (focal * focal / stop) / (distance * 1000 - focal) / body.width : 0;
  return {
    focal, distance, blur, view: body.width / focal,
    exposure: body.exposure, contrast: body.contrast * lens.contrast, saturation: body.saturation, warm: body.warm + lens.warm, tint: body.tint,
    lift: body.lift, rolloff: body.rolloff, split: body.split, grain: body.grain, sharp: body.sharp,
    blades: lens.blades, squeeze: lens.squeeze, rim: lens.rim, streak: lens.streak, streakLength: lens.streakLength, glow: lens.glow,
    vignette: lens.vignette, distort: lens.distort, fringe: lens.fringe, soft: lens.soft,
  };
}

// 说明文字：最后改动的那一项说了什么。
function describe(camera, key) {
  const set = settings(camera), chosen = ['body', 'lens', 'focal', 'aperture'].filter((name) => camera?.[name]);
  if (!chosen.length) return { title: '基本预览', detail: '还没有指定，画面不加任何摄影机效果。' };
  const name = chosen.includes(key) ? key : chosen[0];
  const degrees = Math.round(2 * Math.atan(set.view / 2) * 180 / Math.PI);
  const detail = name === 'body' ? bodies[camera.body]?.note
    : name === 'lens' ? (lenses[camera.lens]?.note || '') + (lenses[camera.lens] && !camera.aperture ? '；选光圈后可看光斑' : '')
    : name === 'focal' ? (set.focal < 30 ? '视野宽，背景显得小而远' : set.focal < 70 ? '透视自然' : '背景压缩，显得大而近')
    : number(camera.aperture) < 2 ? '景深很浅，前后景明显虚化' : number(camera.aperture) < 4 ? '景深较浅，背景柔和' : number(camera.aperture) < 8 ? '景深适中，背景可辨' : '景深大，前后都清楚';
  return { title: camera[name], detail: (detail || '没有这一项的预设效果') + '。', degrees, distance: set.distance };
}

const VERT = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;

const SCENE = `#version 300 es
precision highp float; precision highp int;
uniform vec2 uRes; uniform vec3 uCam; uniform float uView; uniform int uAA,uChar; uniform sampler2D uCharTex;
out vec4 o;
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y);}
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float ell(vec3 p,vec3 r){float a=length(p/r),b=length(p/(r*r));return a*(a-1.)/b;}
float cap(vec3 p,vec3 a,vec3 b,float ra,float rb){vec3 q=p-a,d=b-a;float t=clamp(dot(q,d)/dot(d,d),0.,1.);return length(q-d*t)-mix(ra,rb,t);}
float box(vec3 p,vec3 b,float r){vec3 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;}
vec2 join(vec2 a,float d,float m){return d<a.x?vec2(d,m):a;}
// 人物约 1.72 m，站在原点。材质：1 皮肤 2 头发 3 雨衣 4 裤 5 靴 6 围巾 7 眼 8 灯笼 9 金属 10 扣子 11 包带
vec2 person(vec3 p){
  if(uChar==1) return vec2(1e3,0.);
  float bound=length((p-vec3(0,.86,0))*vec3(1.6,.95,1.6))-.95; if(bound>.4) return vec2(bound*.6+.1,0.);
  float c=.94,s=-.34; vec3 q=vec3(c*p.x+s*p.z,p.y,-s*p.x+c*p.z);
  float hc=.985,hs=.17; vec3 h=vec3(hc*q.x+hs*q.z,q.y,-hs*q.x+hc*q.z)-vec3(0,1.555,0);
  float face=smin(ell(h,vec3(.092,.118,.102)),ell(h-vec3(0,-.062,-.028),vec3(.058,.06,.066)),.06);
  face=smin(face,ell(h-vec3(0,-.022,-.104),vec3(.011,.02,.016)),.022);
  vec3 ax=vec3(abs(h.x),h.yz);
  face=min(face,ell(ax-vec3(.094,-.012,.01),vec3(.014,.028,.018)));
  vec2 r=vec2(smin(face,cap(q,vec3(0,1.36,.012),vec3(0,1.48,.01),.05,.046),.03),1.);
  float hair=ell(h-vec3(0,.028,.026),vec3(.112,.124,.116));
  hair=max(hair,-ell(h-vec3(.012,-.055,-.115),vec3(.082,.108,.085)));
  hair=smin(hair,ell(h-vec3(-.034,.072,-.072),vec3(.07,.036,.042)),.03);
  hair=smin(hair,ell(ax-vec3(.082,-.04,.03),vec3(.03,.1,.055)),.03);
  hair+=.0035*sin(h.x*150.+h.y*36.)*smoothstep(.12,.0,abs(h.y));
  r=join(r,hair*.8,2.);
  r=join(r,ell(ax-vec3(.034,.002,-.0965),vec3(.0105,.0125,.009)),7.);
  float y=q.y, flare=mix(.265,.165,smoothstep(.62,1.12,y));
  float fold=.008*sin(atan(q.x,q.z)*9.+y*3.)*smoothstep(1.15,.7,y);
  float coat=(length(vec2(q.x,q.z*1.32))-flare-fold)*.72; coat=max(coat,max(.6-y,y-1.2));
  coat=smin(coat,ell(q-vec3(0,1.19,0),vec3(.2,.17,.135)),.1);
  coat=smin(coat,cap(vec3(abs(q.x),q.yz),vec3(.175,1.27,0),vec3(.245,.98,.015),.062,.055),.035);
  coat=smin(coat,cap(vec3(abs(q.x),q.yz),vec3(.245,.98,.015),vec3(.225,.76,-.05),.055,.052),.03);
  r=join(r,coat,3.);
  r=join(r,ell(vec3(abs(q.x),q.yz)-vec3(.222,.7,-.058),vec3(.034,.05,.036)),1.);
  vec3 t=q-vec3(0,1.385+.02*q.x,-.004); r=join(r,(length(vec2(length(t.xz*vec2(1.,1.1))-.082,t.y*.9))-.041+.004*sin(atan(t.x,t.z)*14.+t.y*60.))*.85,6.);
  r=join(r,box(q-vec3(.055,1.24,-.13),vec3(.036,.12,.02),.018),6.);
  r=join(r,cap(vec3(abs(q.x),q.yz),vec3(.085,.68,0),vec3(.09,.2,0),.066,.05),4.);
  float boot=min(cap(vec3(abs(q.x),q.yz),vec3(.09,.3,0),vec3(.09,.07,0),.068,.06),cap(vec3(abs(q.x),q.yz),vec3(.09,.055,.0),vec3(.1,.05,-.1),.06,.05));
  r=join(r,boot,5.);
  float band=abs(dot(q,normalize(vec3(.62,.78,0)))-.915)-.017; r=join(r,max(coat-.008,max(band,abs(q.y-1.)-.34)),11.);
  vec3 b=q-vec3(-.012,0,0); b.y=mod(b.y-.72,.13)-.065; r=join(r,max(length(vec2(length(b.xy)-.0,max(coat-.006,0.)))-.012,max(q.z,max(.7-q.y,q.y-1.2))),10.);
  return r;
}
const vec3 LAN=vec3(${LANTERN.map((v) => v.toFixed(3))});
vec2 map(vec3 p){
  vec2 r=person(p);
  vec3 l=p-LAN; float lan=ell(l,vec3(.085,.105,.085))+.003*sin(l.y*130.); r=join(r,lan*.8,8.);
  r=join(r,min(cap(l,vec3(0,.12,0),vec3(0,2.,0),.004,.004),min(box(l-vec3(0,.103,0),vec3(.045,.012,.045),.008),box(l+vec3(0,.103,0),vec3(.045,.012,.045),.008))),9.);
  // 两侧路灯，每 5.5 m 一对
  vec3 k=p; k.x=abs(k.x)-2.55; float id=clamp(round((k.z-3.2)/5.5),0.,7.); k.z-=3.2+id*5.5;
  float post=min(cap(k,vec3(0),vec3(0,3.1,0),.055,.035),cap(k,vec3(0,3.1,0),vec3(-.42,3.25,0),.025,.02)); post=min(post,box(k-vec3(-.46,3.2,0),vec3(.12,.035,.06),.02)); post=min(post,box(k-vec3(0,.16,0),vec3(.1,.16,.1),.03));
  r=join(r,post,9.);
  // 右侧长椅与左侧花箱
  vec3 n=p-vec3(1.55,0,1.9); float bench=min(box(n-vec3(0,.45,0),vec3(.2,.025,.7),.01),box(n-vec3(.2,.72,0),vec3(.02,.2,.7),.01)); bench=min(bench,box(vec3(n.x,n.y-.22,abs(n.z)-.55),vec3(.17,.22,.025),.01)); r=join(r,bench,12.);
  vec3 g=p-vec3(-1.75,0,1.5); r=join(r,box(g-vec3(0,.24,0),vec3(.24,.24,.55),.03),13.);
  vec3 f=g-vec3(0,.68,0); if(length(f)<1.2){float bush=ell(f,vec3(.33,.33,.6))+.07*(noise(f.xy*9.+f.z*7.)-.5)+.05*(noise(f.zy*17.)-.5); r=join(r,bush*.6,14.);} else r=join(r,length(f)-.9,14.);
  return r;
}
vec3 sky(vec3 d){float y=max(d.y,0.);vec3 c=mix(vec3(.95,.42,.2),vec3(.3,.27,.42),smoothstep(0.,.16,y));c=mix(c,vec3(.055,.1,.2),smoothstep(.1,.5,y));return c*.62;}
float height(float b,float s){return 4.4+floor(h1(b*3.7+s*17.)*4.)*1.45;}
vec3 facade(vec2 u,float blk,float s,float t){
  vec3 base=mix(vec3(.16,.12,.12),vec3(.1,.13,.17),h1(blk+s*9.)); base=mix(base,vec3(.2,.13,.09),step(.66,h1(blk*5.+s)));
  vec3 c=base*.55; float lod=smoothstep(14.,45.,t);
  if(u.y<2.75){
    float x=fract(u.x/3.5),shop=step(.07,x)*step(x,.93)*step(.45,u.y)*step(u.y,2.25);
    float on=step(.25,h1(floor(u.x/3.5)*2.3+s*5.)); vec3 lit=mix(vec3(1.5,.72,.3),vec3(.45,.95,1.),step(.72,h1(floor(u.x/3.5)*7.1+s)));
    float mull=1.-.75*(1.-step(.025,abs(fract(x*3.)-.5)));
    c=mix(c,lit*(.35+.75*on)*(.45+.55*noise(u*vec2(4.,3.)))*mull,shop*(1.-.35*lod));
    float sign=step(2.35,u.y)*step(u.y,2.68)*step(.1,x)*step(x,.9); c=mix(c,mix(vec3(.5,.1,.07),vec3(.06,.2,.24),h1(floor(u.x/3.5)+s)),sign);
  } else {
    vec2 w=vec2(u.x/1.4,(u.y-2.75)/1.45),i=floor(w),f=fract(w);
    float pane=smoothstep(.2,.22,f.x)*smoothstep(.8,.78,f.x)*smoothstep(.22,.24,f.y)*smoothstep(.86,.84,f.y), k=h2(i+vec2(blk*3.,s*7.));
    vec3 lit=k>.58?mix(vec3(1.25,.66,.28),vec3(.9,.82,.62),h2(i+9.))*(.35+.6*k):vec3(.05,.08,.12);
    lit*=1.-.7*(1.-smoothstep(.02,.04,abs(f.x-.5)));
    c=mix(c,lit,pane*(1.-.3*lod)); c*=1.-.3*smoothstep(.96,1.,f.y);
  }
  return c;
}
vec3 far(vec3 ro,vec3 rd,out float t){
  t=200.; vec3 c=sky(rd);
  if(rd.z>.0){float tz=(62.-ro.z)/rd.z;vec3 p=ro+rd*tz;for(int i=0;i<2;i++){float w=i==0?5.:3.4,b=floor(p.x/w+float(i)*.4),hh=(i==0?11.:6.5)+h1(b+float(i)*31.)*9.;if(p.y<hh){vec2 g=vec2(p.x*1.3,p.y*1.05);float on=step(.72,h2(floor(g)+float(i)*50.))*step(.25,fract(g.x))*step(.35,fract(g.y));c=mix(vec3(.12,.12,.19),vec3(.07,.08,.13),float(i))+vec3(.75,.42,.2)*on*.7;t=tz;}}}
  for(int k=0;k<2;k++){float s=k==0?-1.:1.,tx=(4.3*s-ro.x)/rd.x;if(tx>0.&&tx<t){vec3 p=ro+rd*tx;float blk=floor(p.z/7.);if(p.z<46.&&p.y<height(blk,s)){c=facade(vec2(p.z,p.y),blk,s,tx);t=tx;}}}
  float fog=1.-exp(-max(t-6.,0.)*.018); if(t<199.) c=mix(c,vec3(.33,.2,.2),fog*.75); return c;
}
float march(vec3 ro,vec3 rd,float mx,int steps,out float m){float t=.02;m=-1.;for(int i=0;i<steps;i++){vec2 d=map(ro+rd*t);if(d.x<.0006*t+.0004){m=d.y;return t;}t+=d.x*.9;if(t>mx)break;}return mx;}
float shadow(vec3 ro,vec3 rd){float t=.02,k=1.;for(int i=0;i<24;i++){float d=person(ro+rd*t).x;k=min(k,14.*d/t);if(k<.01||t>1.1)break;t+=clamp(d,.01,.12);}return smoothstep(0.,1.,clamp(k,0.,1.));}
vec3 normal(vec3 p,float e){vec2 k=vec2(1,-1);return normalize(k.xyy*map(p+k.xyy*e).x+k.yyx*map(p+k.yyx*e).x+k.yxy*map(p+k.yxy*e).x+k.xxx*map(p+k.xxx*e).x);}
vec3 shade(vec3 p,vec3 rd,float m,float t){
  if(m>7.5&&m<8.5){vec3 l=p-LAN;float v=smoothstep(.13,-.1,abs(l.y));return mix(vec3(1.5,.42,.12),vec3(2.4,1.15,.45),v)*(.8+.2*sin(l.y*130.));}
  vec3 n=normal(p,.0012+.0004*t), a=vec3(.3); float gl=0.,sp=30.;
  if(m<1.5)a=vec3(.74,.4,.27); else if(m<2.5){a=vec3(.045,.03,.03);gl=.35;} else if(m<3.5){a=vec3(.86,.5,.07);gl=.3;sp=45.;} else if(m<4.5)a=vec3(.06,.08,.13); else if(m<5.5){a=vec3(.07,.05,.045);gl=.4;} else if(m<6.5)a=vec3(.62,.1,.08); else if(m<7.5){a=vec3(.015);gl=1.5;sp=120.;}
  else if(m<9.5){a=vec3(.05,.055,.065);gl=.4;} else if(m<10.5){a=vec3(.3,.2,.1);gl=.5;} else if(m<11.5){a=vec3(.14,.08,.05);gl=.2;} else if(m<12.5)a=vec3(.24,.13,.07); else if(m<13.5)a=vec3(.16,.13,.12); else a=vec3(.07,.15,.06)*(.6+.8*noise(p.xy*40.+p.z*30.));
  float ao=clamp(.35+.65*map(p+n*.09).x/.09,0.,1.)*clamp(.45+.55*map(p+n*.03).x/.03,0.,1.);
  vec3 c=a*mix(vec3(.16,.11,.1),vec3(.26,.32,.46),n.y*.5+.5)*ao*1.15;
  vec3 kd=normalize(vec3(-1.6,2.5,-2.4)-p); float kn=dot(n,kd),sh=kn>0.?shadow(p+n*.012,kd):0.; c+=a*vec3(1.5,1.12,.82)*(max(kn,0.)*.95*mix(.25,1.,sh)+(m<1.5?.12*smoothstep(-.35,.2,kn):0.));
  vec3 ld=LAN-p; float ll=dot(ld,ld); ld/=sqrt(ll); c+=a*vec3(1.5,.55,.18)*max(dot(n,ld),0.)*.34/(ll+.25);
  float rim=pow(1.-max(dot(n,-rd),0.),3.); c+=(a*.6+.12)*vec3(1.5,.72,.36)*rim*smoothstep(-.2,.9,n.z*.6+abs(n.x)*.5)*ao*1.2;
  c+=vec3(1.,.8,.6)*gl*pow(max(dot(n,normalize(kd-rd)),0.),sp)*max(sh,.3);
  return c;
}
vec4 trace(vec3 ro,vec3 rd){
  float tf; vec3 c=far(ro,rd,tf); float tg=rd.y<0.?-ro.y/rd.y:1e5; float m,t=march(ro,rd,min(min(tf,tg),48.),110,m);
  if(m>=0.){c=shade(ro+rd*t,rd,m,t);c=mix(c,vec3(.33,.2,.2),(1.-exp(-max(t-6.,0.)*.018))*.75);return vec4(c,t);}
  if(tg<tf){
    vec3 p=ro+rd*tg; vec2 u=p.xz; float road=1.-smoothstep(1.98,2.02,abs(u.x)); vec2 g=abs(fract(u/vec2(.8,.8))-.5); float lod=1.-smoothstep(5.,16.,tg);
    float gap=smoothstep(.485,.497,max(g.x,g.y))*lod; vec3 a=mix(vec3(.12,.115,.125),vec3(.085,.085,.1),road)*(.75+.5*mix(.5,noise(u*7.),lod))*(1.-.5*gap*(1.-road)-.35*gap*road);
    float wet=smoothstep(.3,.72,noise(u*vec2(.9,.55)+3.))*.75+.25; vec3 n=normalize(vec3((noise(u*18.)-.5)*.05*lod,1.,(noise(u*18.+40.)-.5)*.05*lod));
    float occ=1.-.62*exp(-dot(u,u)*9.)-.25*exp(-dot(u-vec2(.12,.2),u-vec2(.12,.2))*3.5);
    c=a*(vec3(.36,.36,.46)+vec3(.8,.42,.2)*(.35+.65*smoothstep(3.6,1.,abs(abs(u.x)-3.4))))*occ; 
    vec3 r=reflect(rd,n); float t2; vec3 q=far(p,r,t2); float m2,ts=march(p+vec3(0,.01,0),r,min(t2,14.),48,m2); if(m2>=0.)q=shade(p+r*ts,r,m2,ts);
    float fr=.05+.95*pow(1.-max(dot(n,-rd),0.),4.); c+=q*fr*wet*(1.-.6*gap);
    float fog=1.-exp(-max(tg-6.,0.)*.018); return vec4(mix(c,vec3(.33,.2,.2),fog*.75),tg);
  }
  return vec4(c,tf);
}
void main(){
  vec3 c=vec3(0);float z=0.,w=0.;
  for(int j=0;j<uAA;j++)for(int i=0;i<uAA;i++){
    vec2 q=(gl_FragCoord.xy+(vec2(i,j)+.5)/float(uAA)-.5)/uRes*2.-1.; vec3 d=vec3(q.x*uView*.5,q.y*uView*.5*uRes.y/uRes.x,1.); float l=length(d);
    vec4 s=trace(uCam,d/l); if(uChar==1){vec4 h=texelFetch(uCharTex,ivec2(gl_FragCoord.xy)*uAA+ivec2(i,j),0);if(h.a>0.&&h.a<s.a/l)s=vec4(h.rgb,h.a*l);} float k=1./(1.+dot(s.rgb,vec3(.33))); c+=s.rgb*k;w+=k; z=i+j==0?s.a/l:min(z,s.a/l);
  }
  o=vec4(c/w,z);
}`;

const BLUR = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uTex; uniform vec2 uRes; uniform float uBlur,uDist,uMax,uSqueeze; uniform int uCount; out vec4 o;
float coc(float z){return clamp(uBlur*.5*uRes.x*(z-uDist)/z,-uMax,uMax);}
void main(){
  vec2 uv=gl_FragCoord.xy/uRes; vec4 c=texture(uTex,uv); if(uMax<.4){o=c;return;}
  float cc=coc(c.a),cs=abs(cc); vec3 col=c.rgb; float tot=1.; float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2832;
  for(int i=1;i<=uCount;i++){float r=sqrt(float(i)/float(uCount))*uMax,a=float(i)*2.39996323+j;vec4 s=texture(uTex,uv+vec2(cos(a)*uSqueeze,sin(a))*r/uRes);float ss=abs(coc(s.a));if(s.a>c.a+.05)ss=min(ss,cs*1.6);float m=smoothstep(r-1.,r+1.,ss);col+=mix(col/tot,s.rgb,m);tot+=1.;}
  o=vec4(col/tot,c.a);
}`;

// 本机角色模型（姿势、表情、遮蔽与主光阴影已烘焙在顶点里）：按同一机位光栅化成颜色 + 深度，再与场景按深度合成。
const CHAR_V = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aNormal; layout(location=2) in vec2 aUv; layout(location=3) in vec2 aBake; layout(location=4) in float aMat;
uniform vec2 uRes; uniform vec3 uCam; uniform float uView; out vec3 vPos,vN; out vec2 vUv,vBake; flat out int vMat;
void main(){vec3 p=aPos-uCam;vPos=aPos;vN=aNormal.xyz;vUv=aUv;vBake=aBake;vMat=int(aMat+.5);gl_Position=vec4(p.x/(uView*.5),p.y/(uView*.5)*uRes.x/uRes.y,p.z*1.01-.1,p.z);}`;
const CHAR_F = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
in vec3 vPos,vN; in vec2 vUv,vBake; flat in int vMat; uniform vec3 uCam; uniform sampler2DArray uSkin; uniform int uStreet; out vec4 o;
const vec3 LAN=vec3(${LANTERN.map((v) => v.toFixed(3))});
void main(){
  int layer=vMat<3?0:vMat-2; vec3 a=texture(uSkin,vec3(vUv,float(layer))).rgb, v=normalize(uCam-vPos), n=normalize(vN); if(dot(n,v)<0.)n=-n;
  bool face=vMat==0||vMat==1, hair=vMat==3; float warm=a.r-a.b, skin=vMat==0?1.:vMat>=4?smoothstep(.12,.25,warm)*smoothstep(.45,.65,a.r):0.;
  a=mix(a,mix(vec3(dot(a,vec3(.3,.6,.1))),a,1.45)*vec3(1.1,.98,.92),skin);
  vec3 kd=normalize((uStreet==1?vec3(.39,2.88,-2.67):vec3(-1.6,2.5,-2.4))-vPos); float kn=dot(n,kd), lit=smoothstep(-.02,.22,kn)*smoothstep(.2,.75,vBake.y); if(face)lit=mix(1.,smoothstep(-.35,.1,kn),.55)*mix(.72,1.,vBake.y); if(vMat==2)lit=1.;
  float ao=vMat==2?1.:mix(face?.72:.42,1.,smoothstep(.1,.95,vBake.x));
  vec3 shade=mix(vec3(.3,.33,.46),vec3(.5,.29,.27),skin), c=a*mix(shade,vec3(1.12,.95,.84),lit)*ao*mix(.86,1.05,skin);
  vec3 ld=LAN-vPos; float ll=dot(ld,ld); c+=a*vec3(1.5,.6,.22)*max(dot(n,ld/sqrt(ll)),0.)*.05/(ll+.12)*ao;
  float edge=pow(1.-max(dot(n,v),0.),3.); if(vMat!=2)c+=(a*.7+.05)*vec3(1.35,.7,.4)*edge*smoothstep(-.1,.8,n.z*.6+abs(n.x)*.6)*ao*(face?.35:.8);
  if(uStreet==1){
    // 夜凪商店：正面柔光偏暖，左后是售货机的冷白光，右后是河面的蓝色轮廓光，顶上是檐灯的橘色发缘光
    vec3 amb=mix(vec3(.17,.21,.33),vec3(.3,.23,.27),skin); c=a*mix(amb,vec3(.98,.87,.78),lit)*ao*mix(.9,1.05,skin);
    if(vMat!=2){float f=face?.25:1.; c+=a*vec3(.5,.68,.95)*pow(max(dot(n,normalize(vec3(-1.2,.15,.55)))*.8+.2,0.),1.5)*.75*ao*f;
      vec3 cool=normalize(vec3(2.2,1.2,.8)),warmRim=normalize(vec3(-.4,1.1,1.4)); float g=pow(1.-max(dot(n,v),0.),2.2);
      c+=(a*.8+.06)*vec3(.35,.68,1.25)*g*smoothstep(0.,.8,dot(n,cool))*1.5*ao*f; c+=(a*.8+.05)*vec3(1.5,.68,.26)*g*smoothstep(0.,.8,dot(n,warmRim))*1.6*ao*f;}
  }
  if(hair){float h=dot(n,normalize(kd+v));c+=vec3(.32,.3,.34)*pow(max(h,0.),28.)*lit;}
  o=vec4(c,vPos.z-uCam.z);
}`;

// 用户的 3D 街景：每个焦段按真实机位预先渲染好的高动态画面 + 深度（1/z），相邻两张之间过渡，再叠上角色。
const PLATE = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
uniform sampler2DArray uPlate,uDepth; uniform sampler2D uCharTex; uniform vec2 uRes,uLayer,uSpan,uFar; uniform float uView,uBlend,uTall; uniform int uAA; uniform vec4 uMove; out vec4 o;
vec3 decode(vec3 e){return (exp2(e*log2(241.))-1.)/24.;}
// 机位在两张渲染图之间时，按深度把图重新投影到当前机位，避免两张直接叠化出现重影。返回 uv、深度、可信度。
vec4 view(vec2 q,float layer,float span,float far,vec2 move){
  float z=8.,last=8.;vec2 uv;
  for(int i=0;i<7;i++){
    float p=max(z+move.x,.05);uv=.5+.5*vec2(q.x*z,-(q.y*z+move.y)/uTall)/p/span;
    last=z;z=clamp(1./max(texture(uDepth,vec3(uv,layer)).r*far,.002)-move.x,.05,500.);
  }
  vec2 edge=min(uv,1.-uv);float hit=exp(-abs(1./z-1./last)*60.);
  return vec4(uv,z,smoothstep(-.001,.02,min(edge.x,edge.y))*max(hit,.02));
}
void main(){
  vec3 c=vec3(0);float z=0.,w=0.;
  for(int j=0;j<uAA;j++)for(int i=0;i<uAA;i++){
    vec2 q=(gl_FragCoord.xy+(vec2(i,j)+.5)/float(uAA)-.5)/uRes*2.-1.; q*=uView*vec2(1.,uRes.y/uRes.x);
    vec4 a=view(q,uLayer.x,uSpan.x,uFar.x,uMove.xy),b=view(q,uLayer.y,uSpan.y,uFar.y,uMove.zw);
    float wa=(1.-uBlend)*a.w+1e-5,wb=uBlend*b.w;
    vec3 k=(decode(texture(uPlate,vec3(a.xy,uLayer.x)).rgb)*wa+decode(texture(uPlate,vec3(b.xy,uLayer.y)).rgb)*wb)/(wa+wb);
    float d=(wa+wb)/(wa/a.z+wb/b.z);
    vec4 h=texelFetch(uCharTex,ivec2(gl_FragCoord.xy)*uAA+ivec2(i,j),0); if(h.a>0.&&h.a<d){k=h.rgb;d=h.a;} else k*=1.5;
    float m=1./(1.+dot(k,vec3(.33)));c+=k*m;w+=m;z=i+j==0?d:min(z,d);
  }
  o=vec4(c/w,z);
}`;

// 点光源单独画成光斑：未虚化时是小亮点，虚化后显出光圈形状；变形镜头再加横向拉丝。
const LIGHT_V = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec4 aPos; layout(location=1) in vec4 aColor;
uniform vec2 uRes; uniform vec3 uCam; uniform float uView,uBlur,uDist,uSqueeze,uStreakLen; uniform int uMode;
out vec2 vP; out vec3 vC; out float vR; flat out float vZ;
void main(){
  vec2 q=vec2((gl_VertexID&1)*2-1,(gl_VertexID&2)-1); vec3 p=aPos.xyz-uCam; bool mirror=aPos.w<0.; float z=p.z;
  vec2 s=p.xy/z/(uView*.5); s.y*=uRes.x/uRes.y;
  float expect=z; if(mirror){expect=z*uCam.y/(uCam.y-aPos.y);}
  vZ=expect-(mirror?.25:.35);
  float coc=abs(uBlur*.5*uRes.x*(z-uDist)/z), size=abs(aPos.w), core=max(uRes.x*size/z/uView*.5,1.1), r=max(coc,core); vR=r;
  vec2 px=vec2(max(r*uSqueeze,core),r); float e=aColor.a*pow(core/r,1.15);
  if(uMode==1){px=vec2(uStreakLen*uRes.x*.5,max(1.6,r*.16));e=aColor.a>10.?aColor.a*.13*clamp(core/2.2,.35,1.6):0.;}
  if(uMode==2){px=vec2(r+uRes.x*.028);e=aColor.a*.07;}
  if(mirror){px.y*=uMode==0?3.2:1.;e*=uMode==0?.2:0.;}
  px+=1.5; vP=q*px; vC=aColor.rgb*e; if(uMode==0)vR=r; else vR=px.x;
  gl_Position=(z<.1||e<=0.)?vec4(3,3,3,1):vec4(s+q*px/uRes*2.,0,1); if(uMode==0)vP=q*px/(px-1.5)*r;
}`;
const LIGHT_F = `#version 300 es
precision highp float; precision highp int;
in vec2 vP; in vec3 vC; in float vR; flat in float vZ; uniform int uMode; uniform sampler2D uTex; uniform vec2 uRes; uniform float uBlades,uRim,uStreak,uGlow,uBlur,uDist; out vec4 o;
void main(){
  float a,z=texelFetch(uTex,ivec2(gl_FragCoord.xy),0).a,open=z>vZ?1.:smoothstep(.35,1.1,abs(uBlur*.5*uRes.x*(z-uDist)/z)/max(vR,3.));
  if(uMode==2)open=max(open,.3);
  if(uMode==1)open=max(open,.65-.5*step(z,uDist+.4));
  if(open<=0.)discard;
  if(uMode==0){float d=length(vP);if(uBlades>0.){float k=6.28318/uBlades,t=mod(atan(vP.y,vP.x)+.2,k)-k*.5;d=mix(d,d*cos(t)/cos(k*.5)*.97,.95);}
    float big=smoothstep(2.5,7.,vR),e=d/vR; a=1.-smoothstep(vR-.8,vR+.8,d); a*=mix(1.,uRim>=0.?1.+uRim*1.3*(smoothstep(.72,.96,e)-.35):1.+uRim*smoothstep(.25,1.,e),big);
  } else if(uMode==1){float x=abs(vP.x)/vR;a=pow(max(1.-x,0.),2.2)*exp(-vP.y*vP.y*.5)*uStreak;o=vec4(mix(vC,vec3(.16,.42,1.)*dot(vC,vec3(.5)),.85)*a*open,0);return;}
  else {float d=length(vP)/vR;a=pow(max(1.-d,0.),2.6)*uGlow;}
  o=vec4(vC*max(a,0.)*open,0);
}`;

const GRADE = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uTex; uniform vec2 uRes;
uniform float uExposure,uContrast,uSat,uWarm,uTint,uLift,uRoll,uSplit,uGrain,uSharp,uVig,uDistort,uFringe,uSoft; out vec4 o;
vec3 at(vec2 u){return texture(uTex,u).rgb;}
void main(){
  vec2 uv=gl_FragCoord.xy/uRes,d=uv-.5; vec2 a=vec2(1.,uRes.y/uRes.x); float r2=dot(d*a,d*a)*4.,mx=dot(a,a);
  float k=(1.+uDistort*r2)/(1.+uDistort*mx); vec2 u=.5+d*k; float f=uFringe*r2*2.; vec2 px=1./uRes;
  vec3 c=vec3(at(u+d*f).r,at(u).g,at(u-d*f).b);
  vec3 n=(at(u+vec2(px.x,0))+at(u-vec2(px.x,0))+at(u+vec2(0,px.y))+at(u-vec2(0,px.y)))*.25;
  c=max(c+(c-n)*uSharp*1.6,0.); if(uSoft>0.){vec3 w=vec3(0);for(int i=0;i<12;i++){float t=float(i)*2.4,r=1.5+float(i)*.55;w+=at(u+vec2(cos(t),sin(t))*r*px);}c=mix(c,max(c*.55,w/12.),uSoft*(.55+.45*smoothstep(.2,1.2,r2)));}
  c*=uExposure*vec3(1.+uWarm*1.5,1.-uTint*2.,1.-uWarm*1.9); c*=1.-uVig*smoothstep(.12,1.5,r2);
  c=c*.6; vec3 std=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14), soft=1.-exp(-c*1.5); c=mix(std,soft*1.02,uRoll*.55); c=pow(clamp(c,0.,1.),vec3(1./2.2));
  c=(c-.42)*uContrast+.42+uLift*2.; float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,uSat);
  c+=uSplit*(vec3(-.028,.012,.032)*(1.-smoothstep(.0,.5,l))+vec3(.04,.012,-.035)*smoothstep(.4,.9,l));
  vec2 g=floor(gl_FragCoord.xy/1.5); float z=fract(sin(dot(g,vec2(12.9898,78.233)))*43758.5453)+fract(sin(dot(g,vec2(39.346,11.135)))*24634.6345)-1.; c+=z*uGrain*.9*(1.-.6*l);
  o=vec4(clamp(c,0.,1.),1);
}`;

// 灯：xyz、半径（负数 = 地面倒影）、rgb、亮度
function lightList() {
  const list = [], warm = [1, 0.6, 0.26], add = (x, y, z, size, color, power) => { list.push([x, y, z, size, ...color, power], [x, -y, z, -size, ...color, power]); };
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 8; i++) for (const side of [-1, 1]) add(side * 2.09, 3.14, 3.2 + i * 5.5, 0.06, [1, 0.72, 0.4], 11);
  // 横跨街道的灯串
  for (const [z, high, sag] of [[2.4, 2.95, 0.55], [5.4, 2.9, 0.65], [9.5, 2.85, 0.75], [15, 2.8, 0.8], [23, 3, 0.9]]) for (let i = 0; i <= 14; i++) { const x = -3.9 + i * 7.8 / 14, k = x / 3.9; add(x, high - sag * (1 - k * k), z + 0.12 * Math.sin(i * 2), 0.026, warm, 8); }
  // 远处的车灯、店招与窗灯
  const colors = [warm, [1, 0.38, 0.14], [1, 0.8, 0.55], [0.3, 0.8, 1], [1, 0.2, 0.16]];
  for (let i = 0; i < 30; i++) { const z = 17 + random() * 40, x = (random() - 0.5) * 7.6; add(x, 0.45 + Math.pow(random(), 1.4) * 3.6, z, 0.05 + random() * 0.05, colors[Math.floor(random() * colors.length)], 4 + random() * 5); }
  return list;
}

// 角色文件只由本机预览提供（outputs/character/camera-character.bin），每页最多读一次；没有时沿用内置人物。
let character = null, loading = null;
function loadCharacter(url = '/camera-character.bin') {
  return loading ||= (async () => {
    try {
      if (!/^https?:$/.test(location.protocol)) return false;
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) return false;
      const data = await response.arrayBuffer(), view = new DataView(data);
      if (view.getUint32(0, true) !== 0x31484343) return false;
      const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, view.getUint32(4, true))));
      let at = 8 + view.getUint32(4, true);
      const take = (length) => { if (!(length > 0) || at + length > data.byteLength) throw new Error('角色文件不完整'); at += length; return new Uint8Array(data, at - length, length); };
      if (head.version !== 1 || head.stride !== 24 || head.textures.length !== 4) return false;
      const vertices = take(head.vertices * 24), indices = take(head.indices * 4);
      const images = await Promise.all(head.textures.map((length) => createImageBitmap(new Blob([take(length)], { type: 'image/webp' }), { colorSpaceConversion: 'none' })));
      if (images.some((image) => image.width !== 1024 || image.height !== 1024)) return false;
      let street = null;
      if (Array.isArray(head.plates) && head.plates.length > 1) {
        const pairs = head.plates.map((plate) => plate.bytes.map((length) => new Blob([take(length)], { type: 'image/webp' })));
        const decoded = await Promise.all(pairs.flat().map((blob) => createImageBitmap(blob, { colorSpaceConversion: 'none' })));
        if (decoded.some((image) => image.width !== head.plateSize[0] || image.height !== head.plateSize[1])) return false;
        street = { plates: head.plates, size: head.plateSize, width: head.plateWidth, lights: head.lights, images: decoded };
      }
      character = { vertices, indices, count: head.indices, images, street };
      return true;
    } catch { return false; }
  })();
}

function renderer(canvas) {
  let gl = null, programs = null, targets = [], size = '', lights = null, model = null, slow = false, lost = false;
  const compile = (vertex, fragment) => {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader); gl.deleteShader(shader); }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (gl.isContextLost()) return null;
      throw new Error('摄影机预览着色器：' + gl.getAttachedShaders(program).map((shader) => gl.getShaderInfoLog(shader)).join('') + gl.getProgramInfoLog(program));
    }
    const at = {};
    for (let i = 0, count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i < count; i++) { const { name, type } = gl.getActiveUniform(program, i); at[name] = { type, where: gl.getUniformLocation(program, name) }; }
    return { program, at };
  };
  function setup() {
    gl ||= canvas.getContext('webgl2', { antialias: false, depth: false, alpha: false, powerPreference: 'low-power' });
    if (!gl || gl.isContextLost()) return false;
    if (programs) return true;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return false;
    programs = { scene: compile(VERT, SCENE), blur: compile(VERT, BLUR), light: compile(LIGHT_V, LIGHT_F), grade: compile(VERT, GRADE) }; model = null;
    lights = lightBuffer(lightList()); targets = []; size = '';
    return true;
  }
  function lightBuffer(data) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data.flat()), gl.STATIC_DRAW);
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
    return { count: data.length, vao };
  }
  function setupStreet() {
    const { street } = character, [w, h] = street.size, layers = street.plates.length;
    const upload = (unit, format, layout, offset) => {
      gl.activeTexture(unit); gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture()); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, format, w, h, layers);
      for (let i = 0; i < layers; i++) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, layout, gl.UNSIGNED_BYTE, street.images[i * 2 + offset]);
      for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, key, value);
    };
    upload(gl.TEXTURE3, gl.RGBA8, gl.RGBA, 0); upload(gl.TEXTURE4, gl.R8, gl.RED, 1);
    return { program: compile(VERT, PLATE), lights: lightBuffer(street.lights) };
  }
  // 当前视角落在哪两张街景之间。大画幅机身视野更宽，要取更广的渲染图；小画幅可以取稍长的，画面更清楚。
  function platesFor(set) {
    const { plates, width, size: [w, h] } = character.street, focal = Math.min(width / set.view, set.focal * 1.3);
    let i = 0; while (i < plates.length - 2 && focal > plates[i + 1].focal) i++;
    const a = plates[i], b = plates[i + 1], t = Math.min(1, Math.max(0, Math.log(focal / a.focal) / Math.log(b.focal / a.focal)));
    return { uLayer: [i, i + 1], uSpan: [(a.width || width) / a.focal, (b.width || width) / b.focal],
      uMove: [a, b].flatMap((plate) => [distanceFor(plate.focal) - set.distance, eyeFor(set.focal, set.distance) - eyeFor(plate.focal, distanceFor(plate.focal))]), uFar: [a.depth, b.depth], uBlend: t, uTall: h / w, uPlate: 3, uDepth: 4 };
  }
  function setupModel() {
    if (model || !character) return !!model;
    const program = compile(CHAR_V, CHAR_F);
    if (!program) return false;
    const vao = gl.createVertexArray(), texture = gl.createTexture();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, character.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, character.indices, gl.STATIC_DRAW);
    for (const [i, count, type, normalized, offset] of [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.BYTE, true, 12], [2, 2, gl.UNSIGNED_SHORT, true, 16], [3, 2, gl.UNSIGNED_BYTE, true, 20], [4, 1, gl.UNSIGNED_BYTE, false, 15]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, count, type, normalized, 24, offset); }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 11, gl.SRGB8_ALPHA8, 1024, 1024, character.images.length);
    character.images.forEach((image, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 1024, 1024, 1, gl.RGBA, gl.UNSIGNED_BYTE, image));
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    model = { program, vao, frame: gl.createFramebuffer(), color: gl.createTexture(), depth: gl.createRenderbuffer(), size: '', street: character.street ? setupStreet() : null };
    return true;
  }
  // 角色按采样倍数画一张颜色 + 深度图，场景着色时逐采样点比较远近。
  function drawModel(common, w, h, times) {
    const W = w * times, H = h * times;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, model.frame);
    if (model.size !== W + 'x' + H) {
      gl.bindTexture(gl.TEXTURE_2D, model.color); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, W, H, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, model.color, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, model.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, model.depth);
      gl.bindTexture(gl.TEXTURE_2D, null); model.size = W + 'x' + H;
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { model.size = ''; return false; }
    }
    gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    use(model.program, { uRes: common.uRes, uCam: common.uCam, uView: common.uView, uSkin: 2, uStreet: model.street ? 1 : 0 });
    gl.bindVertexArray(model.vao); gl.drawElements(gl.TRIANGLES, character.count, gl.UNSIGNED_INT, 0); gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST); gl.viewport(0, 0, w, h); gl.bindTexture(gl.TEXTURE_2D, model.color); gl.activeTexture(gl.TEXTURE0);
    return true;
  }
  canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); lost = true; programs = null; });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; canvas.dispatchEvent(new Event('preview-restored')); });
  const use = (item, values) => {
    gl.useProgram(item.program);
    for (const [name, value] of Object.entries(values)) { const slot = item.at[name]; if (!slot) continue; if (slot.type === gl.INT || slot.type === gl.SAMPLER_2D || slot.type === gl.SAMPLER_2D_ARRAY) gl.uniform1i(slot.where, value); else if (Array.isArray(value)) gl['uniform' + value.length + 'f'](slot.where, ...value); else gl.uniform1f(slot.where, value); }
  };
  function draw(set, width, height, quick = false) {
    if (lost || !setup()) return false;
    const scale = slow ? 0.5 : 1, w = Math.max(16, Math.round(width * scale)), h = Math.max(16, Math.round(height * scale));
    if (size !== w + 'x' + h) {
      for (const item of targets) { gl.deleteTexture(item.texture); gl.deleteFramebuffer(item.frame); }
      canvas.width = w; canvas.height = h; size = w + 'x' + h;
      targets = [0, 1].map(() => {
        const texture = gl.createTexture(), frame = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
        for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0); return { texture, frame };
      });
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { size = ''; return false; }
    }
    const started = performance.now(), street = setupModel() && !!model.street;
    // 半身构图：角饰顶端靠近画面上缘，长焦时自然收到脸部，广角时带出全身。
    const across = set.view * set.distance, tall = across * h / w, uCam = [0.01, street ? eyeFor(set.focal, set.distance) : 1.87 - 0.48 * tall, -set.distance], uRes = [w, h];
    const near = Math.abs(set.blur * 0.5 * w * (set.distance + LANTERN[2] - set.distance) / Math.max(0.2, set.distance + LANTERN[2]));
    const common = { uRes, uCam, uView: set.view, uBlur: set.blur, uDist: set.distance, uSqueeze: set.squeeze, uTex: 0, uMax: Math.min(w * 0.09, Math.max(set.blur * 0.5 * w, near)) };
    gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.activeTexture(gl.TEXTURE0);
    const uAA = quick || slow ? 1 : 2, uChar = model && drawModel(common, w, h, uAA) ? 1 : 0;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0].frame); if (street && uChar) use(model.street.program, { ...common, ...platesFor(set), uAA, uCharTex: 1 }); else use(programs.scene, { ...common, uAA, uChar, uCharTex: 1 }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, targets[0].texture); gl.bindFramebuffer(gl.FRAMEBUFFER, targets[1].frame); use(programs.blur, { ...common, uCount: slow ? 48 : quick ? 90 : 220 }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); const lamps = street ? model.street.lights : lights; gl.bindVertexArray(lamps.vao);
    for (const uMode of set.streak > 0.01 ? [2, 1, 0] : [2, 0]) { use(programs.light, { ...common, uMode, uBlades: Math.round(set.blades) === 8 ? 8 : 0, uRim: set.rim, uStreak: set.streak, uStreakLen: set.streakLength, uGlow: set.glow }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lamps.count); }
    gl.bindVertexArray(null); gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, targets[1].texture); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    use(programs.grade, { uTex: 0, uRes, uExposure: set.exposure, uContrast: set.contrast, uSat: set.saturation, uWarm: set.warm, uTint: set.tint, uLift: set.lift, uRoll: set.rolloff, uSplit: set.split, uGrain: set.grain, uSharp: set.sharp, uVig: set.vignette, uDistort: set.distort, uFringe: set.fringe, uSoft: set.soft }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!slow && !quick) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); const cost = performance.now() - started; if (draw.timed && cost > 160) slow = true; draw.timed = true; }
    return true;
  }
  return { draw, get slow() { return slow; } };
}

// 数值在两组设定之间平滑过渡；光斑叶片数这类离散值直接取新值。
function mix(from, to, t) {
  const out = {};
  for (const key of Object.keys(to)) out[key] = key === 'blades' ? to[key] : from[key] + (to[key] - from[key]) * t;
  return out;
}

globalThis.CanvasCameraPreview = Object.freeze({ settings, describe, mix, renderer, loadCharacter, bodies, lenses });
})();
