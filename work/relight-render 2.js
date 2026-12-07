// 重新打光 3D 预览（design-relight.md §2）：SDF 动漫素体人偶光线步进，整页 1 个 WebGL 上下文，CPU 兜底共用几何。
(() => {
'use strict';
const R = Math.PI / 180, ALB = 0.62, PIV = [0, -0.5, -0.04];
const M = () => globalThis.CanvasRelightMath;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const add = (...v) => v.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
const norm = (a) => mul(a, 1 / Math.hypot(...a));
const tick = () => new Promise((done) => setTimeout(done));

// 人偶（头高 1，约 7.5 头身，日系女性素体、A 字站姿、无五官）：[0 起始/1 并, 0 头（随俯仰）/1 颈/2 到腰/3 腰以下与手, 平滑 k, 0 椭球 中心·半径 / 2 锥形胶囊 端点·端点·半径·半径]
// 顺序：颅、颌、尖下巴、耳｜颈｜肩、胸廓、胸、腰、上臂、前臂｜手掌、手指、拇指、骨盆、大腿、小腿肚、小腿、脚；x≠0 的部件左右镜像
const PARTS = [
  [0, 0, 0, 0, 0, .12, -.03, .365, .38, .39], [1, 0, .16, 0, 0, -.15, .04, .26, .31, .29], [1, 0, .12, 0, 0, -.43, .1, .06, .06, .06],
  [1, 0, .03, 0, .36, -.1, -.02, .045, .1, .06],
  [1, 1, .1, 2, 0, -.3, -.05, 0, -1, -.05, .13, .15],
  [1, 2, .12, 2, -.4, -.93, -.05, .4, -.93, -.05, .1, .1], [1, 2, .15, 0, 0, -1.28, -.03, .42, .45, .28], [1, 2, .1, 0, .18, -1.36, .16, .14, .12, .12],
  [1, 2, .25, 0, 0, -1.92, -.02, .32, .52, .23], [1, 2, .07, 2, .5, -1, -.05, .88, -1.72, -.07, .1, .072], [1, 2, .04, 2, .88, -1.72, -.07, 1.22, -2.38, -.03, .07, .048],
  [1, 3, .04, 2, 1.24, -2.42, -.02, 1.38, -2.66, .02, .052, .045], [1, 3, .03, 2, 1.38, -2.66, .02, 1.43, -2.84, .07, .04, .025], [1, 3, .02, 2, 1.25, -2.48, .02, 1.29, -2.62, .08, .028, .022],
  [1, 3, .3, 0, 0, -2.85, -.02, .6, .55, .33], [1, 3, .15, 0, .2, -3, -.14, .24, .3, .22], [1, 3, .1, 2, .33, -3.2, -.01, .21, -4.7, -.01, .33, .13],
  [1, 3, .1, 0, .23, -5.15, -.07, .16, .55, .17], [1, 3, .06, 2, .21, -4.7, -.01, .17, -6.55, -.05, .13, .08], [1, 3, .08, 2, .17, -6.72, -.06, .19, -6.9, .3, .1, .07],
].flatMap((q) => (q[4] > 0 ? [q, q.map((v, i) => (i === 4 || (i === 7 && q[3]) ? -v : v))] : [q]));
// 体型：[部件到第几组, 水平截断高度, 网格包围盒, 格距, 取景 / 光球轨道中心, 轨道倍数, gizmo 距离, portrait 距离]；头像截到颈、半身截到腰
const BUILD = {
  head: [1, -0.8, [-0.6, -0.86, -0.6, 0.6, 0.62, 0.6], 0.04, [0, -0.15, 0], 1, 4.8, 2.9],
  bust: [2, -2.2, [-1.32, -2.26, -1.32, 1.32, 0.62, 1.32], 0.06, [0, -0.8, 0], 1.6, 7.6, 5.4],
  full: [3, -99, [-1.6, -7.05, -1.6, 1.6, 0.62, 1.6], 0.08, [0, -3.25, 0], 4.2, 19.5, 15.5],
};
// 体积人偶（design-mannequin-sdf.md）：烘焙 SDF 下移 7（头顶 y=0.5），与程序化人偶同尺度
// 取景同 BUILD 下标；头像=头颈、半身=到腰、全身=整体
const VB = {
  head: [0, -1.4, 0, 0, [0, -0.48, 0], 1.4, 6.8, 4.1],
  bust: [0, -2.35, 0, 0, [0, -0.95, 0], 1.7, 8.2, 5.8],
  full: [0, -99, 0, 0, [0, -3.25, 0], 4.2, 19.5, 15.5],
};
let vol = null, gen = 0, texMax = 0;
const loads = {}, BT = (b) => (vol ? VB : BUILD)[b] || (vol ? VB : BUILD).bust;
const mk = (n, d, v, sc, m) => ({ n, d, v, iv: 1 / v, sc, m, ne: 0.6 * v, z: n[0] * n[1] });
function parseVol(buf) {
  const u = ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf), dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (u.length < 34 || String.fromCharCode(...u.subarray(0, 4)) !== 'MSDF' || dv.getUint16(4, true) !== 1) return null;
  const n = [6, 8, 10].map((o) => dv.getUint16(o, true)), [v, dmax, ...m] = [14, 18, 22, 26, 30].map((o) => dv.getFloat32(o, true)), N = n[0] * n[1] * n[2];
  if (Math.min(...n) < 2 || ![v, dmax].every((x) => x > 0 && x < 1e4) || !m.every(Number.isFinite) || u.length < 34 + N) return null;
  m[1] -= 7;
  return mk(n, u.slice(34, 34 + N), v, dmax / 127, m);
}
// 世界→体积：转 facing、绕取景中心前后倾 pitch/2；体积外加到包围盒的距离
function vd(x, y, z, P) {
  const V = P.V, n = V.n, D = V.d, bx = x * P.c - z * P.s, bz = x * P.s + z * P.c, h = y - P.py;
  let fx = (bx - V.m[0]) * V.iv, fy = (h * P.pc - bz * P.ps + P.py - V.m[1]) * V.iv, fz = (h * P.ps + bz * P.pc - V.m[2]) * V.iv;
  const ox = Math.max(-fx, 0, fx - n[0] + 1), oy = Math.max(-fy, 0, fy - n[1] + 1), oz = Math.max(-fz, 0, fz - n[2] + 1);
  fx = clamp(fx, 0, n[0] - 1); fy = clamp(fy, 0, n[1] - 1); fz = clamp(fz, 0, n[2] - 1);
  const i = Math.min(fx | 0, n[0] - 2), j = Math.min(fy | 0, n[1] - 2), k = Math.min(fz | 0, n[2] - 2), u = fx - i, v = fy - j, X = n[0], Z = V.z, o = i + X * j + Z * k;
  const a = D[o] + (D[o + 1] - D[o]) * u, b = D[o + X] + (D[o + X + 1] - D[o + X]) * u, c = D[o + Z] + (D[o + Z + 1] - D[o + Z]) * u, d = D[o + Z + X] + (D[o + Z + X + 1] - D[o + Z + X]) * u, e = a + (b - a) * v;
  return Math.max((e + (c + (d - c) * v - e) * (fz - k) - 128) * V.sc + Math.sqrt(ox * ox + oy * oy + oz * oz) * V.v, P.cut - y);
}
// 体积 8 角反变换回世界 = 光线裁剪 AABB
function vbox(P) {
  const V = P.V, B = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
  for (let i = 0; i < 8; i++) {
    const q = [0, 1, 2].map((a) => V.m[a] + ((i >> a) & 1) * (V.n[a] - 1) * V.v), h = q[1] - P.py, z = q[2] * P.pc - h * P.ps;
    [q[0] * P.c + z * P.s, h * P.pc + q[2] * P.ps + P.py, z * P.c - q[0] * P.s].forEach((w, a) => { B[a] = Math.min(B[a], w); B[a + 3] = Math.max(B[a + 3], w); });
  }
  B[1] = Math.max(B[1], P.cut);
  return { B, thr: 1.5 * V.v, m: 0 };
}
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
function exact(x, y, z, P) {
  if (P.ball) return Math.sqrt(x * x + y * y + z * z) - 0.5;
  if (P.V) return vd(x, y, z, P);
  const bx = x * P.c - z * P.s, bz = x * P.s + z * P.c, h0 = y - PIV[1], h1 = bz - PIV[2];
  const hy = h0 * P.pc - h1 * P.ps + PIV[1], hz = h0 * P.ps + h1 * P.pc + PIV[2];
  let d = 0;
  for (const q of PARTS) {
    if (q[1] > P.lv) continue;
    const py = q[1] ? y : hy, pz = q[1] ? bz : hz;
    let e;
    if (q[3] === 0) {
      const X = (bx - q[4]) / q[7], Y = (py - q[5]) / q[8], Z = (pz - q[6]) / q[9], k0 = Math.sqrt(X * X + Y * Y + Z * Z);
      e = k0 * (k0 - 1) / Math.max(Math.sqrt((X / q[7]) ** 2 + (Y / q[8]) ** 2 + (Z / q[9]) ** 2), 1e-6);
    } else {
      const ax = bx - q[4], ay = py - q[5], az = pz - q[6], ux = q[7] - q[4], uy = q[8] - q[5], uz = q[9] - q[6];
      const t = clamp((ax * ux + ay * uy + az * uz) / (ux * ux + uy * uy + uz * uz), 0, 1);
      e = Math.sqrt((ax - ux * t) ** 2 + (ay - uy * t) ** 2 + (az - uz * t) ** 2) - q[10] - (q[11] - q[10]) * t;
    }
    d = q[0] ? smin(d, e, q[2]) : e;
  }
  return Math.max(d, P.cut - y);
}
const f = (n) => (+n).toFixed(4), v3 = (a) => `vec3(${a.map(f)})`;
const MAP = PARTS.map(([op, g, k, kind, ...n]) => {
  const q = g ? 'b' : 'h', c = v3(n.slice(0, 3));
  const e = kind ? `C(${q},${c},${v3(n.slice(3, 6))},${f(n[6])},${f(n[7])})` : `E(${q}-${c},${v3(n.slice(3))})`;
  return (g > 1 ? `if(uLv>${g - .5})` : '') + (op ? `d=U(d,${e},${f(k)});` : `d=${e};`);
}).join('');
const FS = `precision highp float;uniform vec2 uRes,uYaw,uPit;uniform vec3 uCam,uF,uR,uU,uL,uLP,uLC,uSky,uGnd,uFC,uFD,uRC;uniform float uTan,uPoint,uK,uTier,uStudy,uAO,uLv,uCut,uScene,uAtt;uniform int uSS;
const vec3 PIV=${v3(PIV)};
float E(vec3 p,vec3 r){float k0=length(p/r),k1=length(p/(r*r));return k0*(k0-1.)/max(k1,1e-6);}
float C(vec3 p,vec3 a,vec3 b,float r,float s){vec3 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h)-mix(r,s,h);}
float U(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float map(vec3 p){if(uScene>.5)return length(p)-.5;vec3 b=vec3(p.x*uYaw.x-p.z*uYaw.y,p.y,p.x*uYaw.y+p.z*uYaw.x),h=b-PIV;h=vec3(b.x,h.y*uPit.x-h.z*uPit.y+PIV.y,h.y*uPit.y+h.z*uPit.x+PIV.z);float d;${MAP}return max(d,uCut-p.y);}
vec3 nor(vec3 p){vec2 e=vec2(1.,-1.)*.0015;return normalize(e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx));}
float ao(vec3 p,vec3 n){float o=0.,s=1.;for(int i=1;i<6;i++){float h=.03+.06*float(i);o+=(h-map(p+n*h))*s;s*=.7;}return clamp(1.-1.8*o,0.,1.);}
float sh(vec3 p,vec3 l,float m){float r=1.,t=.04;for(int i=0;i<32;i++){if(i>=uSS)break;float h=map(p+l*t);r=min(r,uK*h/t);t+=clamp(h,.02,.2);if(r<.002||t>m)break;}return clamp(r,0.,1.);}
vec3 shade(vec3 p,vec3 n,vec3 rd){vec3 L=uL;float att=1.,m=6.;if(uPoint>.5){vec3 v=uLP-p;float d=length(v);L=v/d;att=min(4.,uAtt/(d*d));m=d;}
float nl=max(dot(n,L),0.),s=nl>0.?sh(p+n*.004,L,m):0.,a=uAO>.5?ao(p,n):1.,t=nl*s;
float v=uStudy>.5?.45*smoothstep(.1-uTier,.1+uTier,t)+.55*smoothstep(.35-uTier,.35+uTier,t):t;
vec3 am=mix(uGnd,uSky,.5+.5*n.y)*a;if(uStudy>.5)am=mix(vec3(dot(am,vec3(.2126,.7152,.0722))),am,.4);
vec3 c=${f(ALB)}*(uLC*att*v+am+uFC*max(dot(n,uFD),0.)*a)+uLC*att*.04*pow(max(dot(n,normalize(L-rd)),0.),24.)*s;
c+=uRC*pow(1.-max(dot(n,-rd),0.),2.)*smoothstep(-.5,.3,dot(n,L));
c=clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
void main(){vec2 n=gl_FragCoord.xy/uRes*2.-1.;vec3 rd=normalize(uF+uR*n.x*uTan*uRes.x/uRes.y+uU*n.y*uTan);float t=0.;bool hit=false;
for(int i=0;i<140;i++){float h=map(uCam+rd*t);if(h<.0007*t){hit=true;break;}t+=h*.9;if(t>40.)break;}
if(!hit){gl_FragColor=vec4(0.);return;}vec3 p=uCam+rd*t;gl_FragColor=vec4(shade(p,nor(p),rd),1.);}`;

const BALL = [[0, 0, 0], 2.1, 32];
// 取景：以体型的中心为目标，头像到颈、半身到腰、全身整体居中
function camera(view = {}, framing = 'gizmo', w = 16, h = 11, build) {
  const B = BT(build), [t, base, fov] = framing === 'ball' ? BALL : [B[4], framing === 'portrait' ? B[7] : B[6], framing === 'portrait' ? 30 : 32];
  const y = (view.yaw || 0) * R, p = clamp(view.pitch || 0, -60, 60) * R, d = base / clamp(view.zoom || 1, 0.6, 1.8);
  const pos = add(t, [d * Math.cos(p) * Math.sin(y), d * Math.sin(p), d * Math.cos(p) * Math.cos(y)]), F = norm(sub(t, pos));
  const Rt = norm([-F[2], 0, F[0]]), U = [Rt[1] * F[2] - Rt[2] * F[1], Rt[2] * F[0] - Rt[0] * F[2], Rt[0] * F[1] - Rt[1] * F[0]], tan = Math.tan(fov * R / 2), asp = w / h;
  return {
    pos, F, R: Rt, U, tan, w, h,
    ray: (x, yy) => norm(add(F, mul(Rt, (2 * x / w - 1) * tan * asp), mul(U, (1 - 2 * yy / h) * tan))),
    project(q) { const v = sub(q, pos), z = dot(v, F); return [(dot(v, Rt) / (z * tan * asp) + 1) * w / 2, (1 - dot(v, U) / (z * tan)) * h / 2, z]; },
  };
}
// 距离网格（包围盒、格距、格数、转精确 SDF 阈值、阴影余量），按体型缓存
const specs = {};
const spec = (build) => {
  const [, , B, c] = BUILD[build];
  return (specs[build] ||= { B, c, n: [0, 1, 2].map((a) => Math.ceil((B[a + 3] - B[a]) / c - 1e-9) + 1), thr: 1.5 * c, m: 0.3 * c });
};
// lv 部件组；cut 截断高度；oc / ok 光球轨道中心与倍数；a4 点光衰减分子
const pose = ({ proxy: { facing, pitch, build } }, ball) => {
  const V = !ball && vol, [lv, cut, , , oc, ok] = BT(build), a = (V ? pitch / 2 : pitch) * R;
  const P = { c: Math.cos(facing * R), s: Math.sin(facing * R), pc: Math.cos(a), ps: Math.sin(a), lv, cut, oc, ok, G: spec(BUILD[build] ? build : 'bust'), a4: ball ? 4 : 4 * ok * ok, ball: !!ball, key: ball ? 'ball' : `${facing},${pitch},${build}`, ne: 0.0015 };
  if (V) Object.assign(P, { V, py: oc[1], ne: V.ne, key: `${P.key}|v${gen}` }).G = vbox(P);
  return P;
};
// 光球轨道 [中心, 倍数]、点光位置（灰球场景不缩放）
const orbit = (p) => BT(p.proxy.build).slice(4, 6);
const lpos = (L, P) => (P.ball ? L.pos : add(P.oc, mul(L.pos, P.ok)));
// 光球所在球半径：距离 0.8–4 → 0.9–1.15
const gizmoRadius = (d) => 0.9 + 0.25 * (clamp(d, 0.8, 4) - 0.8) / 3.2;

// CPU：SDF 网格 + G-buffer 缓存（相机 / 姿态变才重建）
const grids = new Map(), gbufs = new Map();
const cache = (map, key, make, max) => { let v = map.get(key); if (!v) { if (map.size > max) map.delete(map.keys().next().value); map.set(key, v = make()); } return v; };
const grid = (P) => P.V ? null : cache(grids, P.key, () => {
  const { B, c, n: [NX, NY, NZ] } = P.G, G = new Float32Array(NX * NY * NZ);
  for (let k = 0, i = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let x = 0; x < NX; x++) G[i++] = exact(B[0] + x * c, B[1] + j * c, B[2] + k * c, P);
  return G;
}, 4);
function gd(G, P, x, y, z) {
  if (P.ball) return Math.sqrt(x * x + y * y + z * z) - 0.5;
  if (P.V) return vd(x, y, z, P);
  const { B, c: CELL, n: [NX, NY, NZ] } = P.G, fx = (x - B[0]) / CELL, fy = (y - B[1]) / CELL, fz = (z - B[2]) / CELL;
  if (fx < 0 || fy < 0 || fz < 0 || fx >= NX - 1 || fy >= NY - 1 || fz >= NZ - 1) {
    const dx = Math.max(B[0] - x, 0, x - B[3]), dy = Math.max(B[1] - y, 0, y - B[4]), dz = Math.max(B[2] - z, 0, z - B[5]);
    return Math.sqrt(dx * dx + dy * dy + dz * dz) + CELL;
  }
  const i = fx | 0, j = fy | 0, k = fz | 0, u = fx - i, v = fy - j, o = i + NX * (j + NY * k), Y = NX, Z = NX * NY;
  const a = G[o] + (G[o + 1] - G[o]) * u, b = G[o + Y] + (G[o + Y + 1] - G[o + Y]) * u;
  const c = G[o + Z] + (G[o + Z + 1] - G[o + Z]) * u, d = G[o + Z + Y] + (G[o + Z + Y + 1] - G[o + Z + Y]) * u, e = a + (b - a) * v;
  return e + (c + (d - c) * v - e) * (fz - k);
}
const gbuffer = (cam, P, w, h) => cache(gbufs, `${P.key}|${w}x${h}|${cam.pos.map(f)}|${cam.F.map(f)}|${f(cam.tan)}`, () => {
  const t0 = performance.now(), G = grid(P), n = w * h, o = cam.pos, { B, thr } = P.G;
  const g = { hit: new Uint8Array(n), p: new Float32Array(n * 3), n: new Float32Array(n * 3), ao: new Float32Array(n), w, h };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = cam.ray(x + 0.5, y + 0.5);
    let t = 0, end = 40, hit = false;
    for (let a = 0; a < 3; a++) {
      const ta = (B[a] - o[a]) / d[a], tb = (B[a + 3] - o[a]) / d[a];
      t = Math.max(t, Math.min(ta, tb)); end = Math.min(end, Math.max(ta, tb));
    }
    for (let s = 0; s < 220 && t <= end; s++) {
      const px = o[0] + d[0] * t, py = o[1] + d[1] * t, pz = o[2] + d[2] * t;
      let hd = gd(G, P, px, py, pz);
      if (hd < thr && (hd = exact(px, py, pz, P)) < 0.0007 * t) { hit = true; break; }
      t += hd * 0.9;
    }
    if (!hit) continue;
    const i = y * w + x, px = o[0] + d[0] * t, py = o[1] + d[1] * t, pz = o[2] + d[2] * t, e = P.ne;
    const a = exact(px + e, py - e, pz - e, P), b = exact(px - e, py - e, pz + e, P), c = exact(px - e, py + e, pz - e, P), dd = exact(px + e, py + e, pz + e, P);
    let nx = a - b - c + dd, ny = -a - b + c + dd, nz = -a + b - c + dd, oc = 0, sc = 1;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (let k = 1; k < 6; k++) { const s = 0.03 + 0.06 * k; oc += (s - exact(px + nx * s, py + ny * s, pz + nz * s, P)) * sc; sc *= 0.7; }
    g.hit[i] = 1; g.p.set([px, py, pz], i * 3); g.n.set([nx, ny, nz], i * 3); g.ao[i] = clamp(1 - 1.8 * oc, 0, 1);
  }
  g.ms = performance.now() - t0;
  return g;
}, 8);
const tone = (c) => { c = clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0, 1); return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)); };
// 与 shade() 同公式；阴影 16 步，近处精确 SDF、远处查网格
function cpuShade(L, P, cam, g, study, out) {
  const G = grid(P), T = L.tier, K = L.shadowK, LC = L.color, [sx, sy, sz] = L.sky, [gx, gy, gz] = L.ground, LP = lpos(L, P), mg = P.G.m;
  for (let y = 0, i = 0; y < g.h; y++) for (let x = 0; x < g.w; x++, i++) {
    if (!g.hit[i]) { out[i * 4 + 3] = 0; continue; }
    const [px, py, pz] = g.p.subarray(i * 3, i * 3 + 3), [nx, ny, nz] = g.n.subarray(i * 3, i * 3 + 3);
    let [lx, ly, lz] = L.dir, att = 1, mt = 6, s = 0;
    if (L.point) {
      lx = LP[0] - px; ly = LP[1] - py; lz = LP[2] - pz;
      const d = Math.sqrt(lx * lx + ly * ly + lz * lz); lx /= d; ly /= d; lz /= d; att = Math.min(4, P.a4 / (d * d)); mt = d;
    }
    const nl = Math.max(nx * lx + ny * ly + nz * lz, 0);
    if (nl > 0) {
      s = 1;
      const qx = px + nx * 0.004, qy = py + ny * 0.004, qz = pz + nz * 0.004;
      for (let k = 0, t = 0.04; k < 16 && s >= 0.002 && t <= mt; k++) {
        const ax = qx + lx * t, ay = qy + ly * t, az = qz + lz * t, hd = t < 0.16 ? exact(ax, ay, az, P) : gd(G, P, ax, ay, az) + mg;
        s = Math.min(s, K * hd / t); t += clamp(hd, 0.02, 0.2);
      }
      s = clamp(s, 0, 1);
    }
    const t = nl * s, a = g.ao[i], v = study ? 0.45 * ss(0.1 - T, 0.1 + T, t) + 0.55 * ss(0.35 - T, 0.35 + T, t) : t, m = 0.5 + 0.5 * ny;
    let am = [(gx + (sx - gx) * m) * a, (gy + (sy - gy) * m) * a, (gz + (sz - gz) * m) * a];
    if (study) { const lu = 0.2126 * am[0] + 0.7152 * am[1] + 0.0722 * am[2]; am = am.map((c) => lu + (c - lu) * 0.4); }
    const fl = Math.max(nx * L.fillDir[0] + ny * L.fillDir[1] + nz * L.fillDir[2], 0) * a, rd = cam.ray(x + 0.5, y + 0.5);
    const hx = lx - rd[0], hy = ly - rd[1], hz = lz - rd[2], hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    const sp = 0.04 * Math.max((nx * hx + ny * hy + nz * hz) / hl, 0) ** 24 * s * att;
    const rim = (1 - Math.max(-(nx * rd[0] + ny * rd[1] + nz * rd[2]), 0)) ** 2 * ss(-0.5, 0.3, nx * lx + ny * ly + nz * lz);
    for (let c = 0; c < 3; c++) out[i * 4 + c] = tone(ALB * (LC[c] * att * v + am[c] + L.fill[c] * fl) + LC[c] * sp + L.rim[c] * rim);
    out[i * 4 + 3] = 255;
  }
}

// GPU：唯一上下文；视窗全卸载 30 秒后释放；丢失时 CPU 顶上
const st = { mode: 'auto', adaptive: true, frames: 0, gpuFrames: 0, cpuFrames: 0, created: 0, live: 0, level: 0, cpuFallback: false, broken: false, lost: false, lastMs: 0, shadeMs: 0, gbufferMs: 0, path: '' };
const LEVELS = [[1, 32, 1], [0.75, 32, 1], [0.5, 32, 1], [0.5, 16, 0]];
const views = new Set();
let gl = null, glc = null, prog = null, samples = [], settled = false, releaseTimer = 0, raf = 0, lastCpu = 0, cpuCanvas = null;
// 体积→2D 图集（z 切片平铺，硬件双线性 + 着色器插 z）；超纹理上限隔点降采样
const half = (V) => {
  const n = V.n.map((k) => ((k - 1) >> 1) + 1), d = new Uint8Array(n[0] * n[1] * n[2]);
  for (let k = 0, i = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let x = 0; x < n[0]; x++) d[i++] = V.d[2 * (x + V.n[0] * j + V.z * k)];
  return mk(n, d, V.v * 2, V.sc, V.m);
};
function atlas(V, max) {
  for (;;) {
    const [X, Y, Z] = V.n, c = Math.min(Z, Math.floor(max / X)), W = c * X, H = Math.ceil(Z / c) * Y;
    if (c > 0 && H <= max) {
      const a = new Uint8Array(W * H);
      for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) a.set(V.d.subarray(k * V.z + j * X, k * V.z + j * X + X), (((k / c) | 0) * Y + j) * W + (k % c) * X);
      return { V, c, W, H, a };
    }
    V = half(V);
  }
}
const g7 = (n) => (+n).toFixed(7), vfs = ({ V, c, W, H }) => FS.replace('uniform int uSS;', `uniform int uSS;uniform sampler2D uV;uniform float uPY;const vec3 VN=vec3(${V.n.map(g7)});`)
  .replace(/float map\(.*\n/, `float T(float z,vec2 q){float r=floor((z+.5)/${c}.);return texture2D(uV,(vec2(z-r*${c}.,r)*VN.xy+q+.5)/vec2(${W}.,${H}.)).r;}
float map(vec3 p){if(uScene>.5)return length(p)-.5;vec3 b=vec3(p.x*uYaw.x-p.z*uYaw.y,p.y-uPY,p.x*uYaw.y+p.z*uYaw.x);b=vec3(b.x,b.y*uPit.x-b.z*uPit.y+uPY,b.y*uPit.y+b.z*uPit.x);
vec3 q=(b-vec3(${V.m.map(g7)}))/${g7(V.v)},c=clamp(q,vec3(0.),VN-1.);float z=min(floor(c.z),VN.z-2.);
return max((mix(T(z,c.xy),T(z+1.,c.xy),c.z-z)*255.-128.)*${g7(V.sc)}+length(q-c)*${g7(V.v)},uCut-p.y);}\n`).replace('*.0015;', `*${g7(V.ne)};`);
function compile() {
  const p = gl.createProgram(), A = vol && atlas(vol, Math.min(texMax || 1e5, gl.getParameter(gl.MAX_TEXTURE_SIZE)));
  [[gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'], [gl.FRAGMENT_SHADER, A ? vfs(A) : FS]].forEach(([type, src]) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  });
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (!gl.isContextLost()) { st.broken = true; console.warn('relight shader', gl.getProgramInfoLog(p)); } return null; }
  gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  prog = { p, loc: {} };
  if (A) {
    const T = gl.TEXTURE_2D;
    gl.bindTexture(T, prog.t = gl.createTexture()); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(T, 0, gl.LUMINANCE, A.W, A.H, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, A.a);
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER, gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k, i) => gl.texParameteri(T, k, i < 2 ? gl.LINEAR : gl.CLAMP_TO_EDGE));
    vol.tex = { w: A.W, h: A.H, n: A.V.n };
  }
  return prog;
}
function ensureGL() {
  if (st.mode === 'cpu' || st.broken || (st.cpuFallback && st.mode === 'auto')) return null;
  if (!gl) {
    const c = document.createElement('canvas');
    if (!(gl = c.getContext('webgl', { antialias: false, depth: false, stencil: false, powerPreference: 'low-power' }))) { st.broken = true; return null; }
    glc = c; st.created++; st.live = 1;
    c.addEventListener('webglcontextlost', (e) => { if (c === glc) { e.preventDefault(); st.lost = true; prog = null; dirtyAll(); } });
    c.addEventListener('webglcontextrestored', () => { if (c === glc) { st.lost = false; dirtyAll(); } });
  }
  return st.lost || gl.isContextLost() || !(prog || compile()) ? null : gl;
}
function release() {
  clearTimeout(releaseTimer);
  if (!gl) return;
  const ext = gl.getExtension('WEBGL_lose_context');
  gl = glc = prog = null; st.live = 0; st.lost = false;
  ext?.loseContext();
}
const armRelease = () => { clearTimeout(releaseTimer); if (!views.size && gl) releaseTimer = setTimeout(release, 30000); };
function gpuDraw(L, P, cam, w, h, study, q) {
  const g = ensureGL();
  if (!g) return null;
  if (glc.width !== w || glc.height !== h) { glc.width = w; glc.height = h; }
  g.viewport(0, 0, w, h);
  const u = (n) => prog.loc[n] ??= g.getUniformLocation(prog.p, n);
  Object.entries({ uCam: cam.pos, uF: cam.F, uR: cam.R, uU: cam.U, uL: L.dir, uLP: lpos(L, P), uLC: L.color, uSky: L.sky, uGnd: L.ground, uFC: L.fill, uFD: L.fillDir, uRC: L.rim,
    uRes: [w, h], uYaw: [P.c, P.s], uPit: [P.pc, P.ps], uTan: [cam.tan], uPoint: [+L.point], uK: [q[1] < 32 ? 64 : L.shadowK], uTier: [L.tier], uStudy: [+study], uAO: [q[2]], uLv: [P.lv], uCut: [P.cut], uScene: [+P.ball], uAtt: [P.a4], uPY: [P.py || 0],
  }).forEach(([k, v]) => g[`uniform${v.length}fv`](u(k), v));
  g.uniform1i(u('uSS'), q[1]);
  g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
  g.drawArrays(g.TRIANGLES, 0, 3);
  armRelease();
  return glc;
}
function render3D(p, L, o) {
  const P = pose(p, o.scene === 'ball'), study = o.study ?? p.shading === 'study', q = LEVELS[o.adaptive ? st.level : 0];
  if (o.mode !== 'cpu') {
    const w = Math.max(1, Math.round(o.w * q[0])), h = Math.max(1, Math.round(o.h * q[0])), img = gpuDraw(L, P, camera(o.view, o.framing, w, h, p.proxy.build), w, h, study, q);
    if (img) { st.frames++; st.gpuFrames++; st.path = 'gpu'; return { img, w, h, path: 'gpu' }; }
  }
  const w = o.cpuW || Math.min(o.w, 192), h = o.cpuW ? o.h : Math.max(1, Math.round(w * o.h / o.w)), data = cpuPixels(p, L, { ...o, w, h, study });
  cpuCanvas ||= document.createElement('canvas');
  cpuCanvas.width = w; cpuCanvas.height = h;
  cpuCanvas.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  st.frames++; st.cpuFrames++; st.path = 'cpu';
  return { img: cpuCanvas, w, h, path: 'cpu' };
}
function cpuPixels(p, L, o) {
  const P = pose(p, o.scene === 'ball'), cam = camera(o.view, o.framing, o.w, o.h, p.proxy.build), g = gbuffer(cam, P, o.w, o.h), out = new Uint8ClampedArray(o.w * o.h * 4), t0 = performance.now();
  cpuShade(L, P, cam, g, o.study ?? p.shading === 'study', out);
  st.shadeMs = performance.now() - t0; st.gbufferMs = g.ms;
  return out;
}
function background(ctx, W, H, L) {
  const r = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.hypot(W, H) * 0.6);
  r.addColorStop(0, L.background[0]); r.addColorStop(1, L.background[1]);
  ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
}

// 辅助线：方位环、仰角弧、光球（月相）、虚线、三脚架
function occluded(cam, P, q) {
  const G = grid(P), v = sub(q, cam.pos), len = Math.hypot(...v), d = mul(v, 1 / len);
  for (let t = 0.05, i = 0; i < 80 && t < len - 0.03; i++) {
    const h = gd(G, P, cam.pos[0] + d[0] * t, cam.pos[1] + d[1] * t, cam.pos[2] + d[2] * t);
    if (h < 0.004) return true;
    t += Math.max(h, 0.01);
  }
  return false;
}
function guides(ctx, p, view, L, W, H, k) {
  const cam = camera(view, 'gizmo', W, H, p.proxy.build), P = pose(p), { azimuth: az, elevation: el, distance, type, moonPhase } = p.light, [oc, ok] = orbit(p);
  const pt = (a, e) => { const s = M().toXYZ(a, e, gizmoRadius(distance) * ok); return add(oc, [s.x, s.y, s.z]); };
  const line = (a, b, style, w, alpha) => {
    const [ax, ay] = cam.project(a), [bx, by] = cam.project(b);
    Object.assign(ctx, { globalAlpha: alpha, strokeStyle: style, lineWidth: w * k });
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  };
  const disc = (x, y, r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); };
  ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < 96; i++) { const a = pt(i * 3.75, 0), b = pt(i * 3.75 + 3.75, 0); line(a, b, '#fff', 1.25, occluded(cam, P, mul(add(a, b), 0.5)) ? 0.12 : 0.5); }
  for (let i = 0; i < 16; i++) { const a = pt(az, el * i / 16); line(a, pt(az, el * (i + 1) / 16), L.ballHex, 1.5, occluded(cam, P, a) ? 0.25 : 0.85); }
  const ball = pt(az, el), [bx, by] = cam.project(ball), foot = cam.project(pt(az, 0)), r = 9 * k;
  ctx.setLineDash([4 * k, 4 * k]); line(ball, oc, '#fff', 1, 0.35); ctx.setLineDash([]);
  ctx.globalAlpha = 0.8; disc(foot[0], foot[1], 2.5 * k, '#fff');
  ctx.globalAlpha = occluded(cam, P, ball) ? 0.45 : 1;
  const glow = ctx.createRadialGradient(bx, by, r * 0.4, bx, by, r * 2.8);
  glow.addColorStop(0, L.ballHex + 'aa'); glow.addColorStop(1, L.ballHex + '00');
  disc(bx, by, r * 2.8, glow);
  if (type === 'moon') {
    disc(bx, by, r, '#2a3140');
    ctx.fillStyle = '#e8eefc'; ctx.beginPath(); ctx.arc(bx, by, r, -Math.PI / 2, Math.PI / 2);
    ctx.ellipse(bx, by, r * Math.abs(1 - 2 * moonPhase), r, 0, Math.PI / 2, -Math.PI / 2, moonPhase < 0.5); ctx.fill();
  } else { disc(bx, by, r, L.ballHex); disc(bx, by, r * 0.45, '#fff'); }
  const ox = 22 * k, oy = 22 * k;
  Object.assign(ctx, { globalAlpha: 0.9, font: `${10 * k}px sans-serif`, textAlign: 'center', textBaseline: 'middle', lineWidth: 1.5 * k });
  for (const [axis, label, color] of [[[1, 0, 0], 'X', '#ef6b6b'], [[0, 1, 0], 'Y', '#7fd37f'], [[0, 0, 1], 'Z', '#6fa2ff']]) {
    const ex = dot(axis, cam.R) * 13 * k, ey = -dot(axis, cam.U) * 13 * k;
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + ex, oy + ey); ctx.stroke();
    ctx.fillText(label, ox + ex * 1.5, oy + ey * 1.5);
  }
  ctx.restore();
}

const dirtyAll = () => { views.forEach((v) => { v.dirty = true; }); schedule(); };
function schedule() { if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(flush); }
function flush() {
  raf = 0;
  if (document.hidden) return;
  const cpu = st.mode === 'cpu' || st.cpuFallback || st.broken || st.lost, now = performance.now();
  if (cpu && now - lastCpu < 45) { setTimeout(schedule, 45 - (now - lastCpu)); return; }
  for (const v of views) if (v.dirty && v.canvas.isConnected && v.canvas.getClientRects().length) { v.dirty = false; drawView(v); if (cpu) lastCpu = now; }
}
function drawView(v) {
  const c = v.canvas, k = Math.min(2, globalThis.devicePixelRatio || 1), W = Math.round((c.clientWidth || c.width) * k), H = Math.round((c.clientHeight || c.height) * k);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const auto = st.adaptive && st.mode === 'auto', t0 = performance.now();
  if (renderImage(v.params, { canvas: c, view: v.view, guides: v.guides, scale: k, adaptive: auto }).__relightPath === 'gpu' && auto && !settled) {
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    if (samples.push(performance.now() - t0) >= 10) {
      if (samples.reduce((a, b) => a + b) / samples.length <= 24) settled = true;
      else if (++st.level >= LEVELS.length) { st.level = LEVELS.length - 1; st.cpuFallback = true; }
      samples = [];
    }
  }
  st.lastMs = performance.now() - t0;
}
const paramKey = (p) => JSON.stringify([p.light, p.ambient, p.fill, p.rim, p.shading, p.proxy]);

// opts: { params, view, guides, onChange(params, {source, phase}), onView(view) }
function mountView(canvas, opts = {}) {
  const v = { canvas, params: M().withDefaults(opts.params), view: { yaw: 0, pitch: 0, zoom: 1, ...opts.view }, guides: opts.guides !== false, dirty: true, drag: null };
  const pointers = new Map(), redraw = () => { v.dirty = true; schedule(); };
  const emit = (info) => opts.onChange?.(structuredClone(v.params), info);
  const emitView = () => { redraw(); opts.onView?.({ ...v.view }); };
  const rect = () => canvas.getBoundingClientRect();
  const cam = () => { const r = rect(); return camera(v.view, 'gizmo', r.width || canvas.width, r.height || canvas.height, v.params.proxy.build); };
  const rad = () => gizmoRadius(v.params.light.distance) * orbit(v.params)[1];
  const rel = () => { const l = v.params.light, s = M().toXYZ(l.azimuth, l.elevation, rad()); return [s.x, s.y, s.z]; };
  const ballPos = () => add(orbit(v.params)[0], rel());
  const hitTest = (x, y) => { const b = cam().project(ballPos()); return b[2] > 0 && Math.hypot(b[0] - x, b[1] - y) <= 22; };
  const at = (e) => { const r = rect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function setLight(patch) {
    const l = Object.assign(v.params.light, patch);
    Object.assign(l, { azimuth: M().wrap(l.azimuth), elevation: clamp(l.elevation, -85, 85), distance: clamp(l.distance, 0.8, 4), intensity: clamp(l.intensity, 0, 2) });
    if (l.type === 'sun') l.time = M().sunTimeFromElevation(l.elevation, v.drag?.half || M().sunHalf(l.time));
    v.params.preset = '';
    redraw();
  }
  // §2.4 拾取与拖动：近 / 远交点、剪影大圆、出剪影再回来翻面
  function moveLight(x, y) {
    const D = v.drag, c = cam();
    if (D.kind === 'distance') return setLight({ distance: D.start.light.distance * Math.exp((D.y - y) * 0.01) });
    const g = rad(), o = sub(c.pos, orbit(v.params)[0]), d = c.ray(x, y), b = dot(o, d), disc = b * b - dot(o, o) + g * g;
    let q;
    if (disc >= 0) {
      if (D.outside) { D.near = !D.near; D.outside = false; }
      q = add(o, mul(d, -b + (D.near ? -1 : 1) * Math.sqrt(disc)));
    } else {
      D.outside = true;
      const len = Math.hypot(...o), w = mul(o, 1 / len), p = add(o, mul(d, -b));
      q = add(mul(w, g * g / len), mul(norm(sub(p, mul(w, dot(p, w)))), g * Math.sqrt(1 - (g * g) / (len * len))));
    }
    const s = M().fromXYZ(...q);
    setLight(D.alt ? { azimuth: s.azimuth } : { azimuth: s.azimuth, elevation: s.elevation });
  }
  const on = (type, fn, o) => canvas.addEventListener(type, fn, o);
  on('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const [x, y] = at(e);
    pointers.set(e.pointerId, [x, y]);
    canvas.setPointerCapture?.(e.pointerId);
    e.preventDefault(); canvas.focus?.({ preventScroll: true });
    if (pointers.size === 2 && v.drag?.kind === 'orbit') { const [a, b] = pointers.values(); v.drag = { kind: 'pinch', d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: v.view.zoom }; return; }
    if (v.drag) return;
    if (!hitTest(x, y)) { v.drag = { kind: 'orbit', x, y, view: { ...v.view } }; return; }
    const o = sub(cam().pos, orbit(v.params)[0]), len = Math.hypot(...o), g = rad();
    v.drag = { kind: e.shiftKey ? 'distance' : 'light', alt: e.altKey, y, start: structuredClone(v.params), half: M().sunHalf(v.params.light.time), near: dot(rel(), o) / len >= g * g / len, outside: false };
    emit({ source: 'drag', phase: 'start' });
  });
  on('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const [x, y] = at(e), D = v.drag;
    pointers.set(e.pointerId, [x, y]);
    if (!D) return;
    if (D.kind === 'pinch') { const [a, b] = pointers.values(); v.view.zoom = clamp(D.zoom * Math.hypot(a[0] - b[0], a[1] - b[1]) / D.d, 0.6, 1.8); return emitView(); }
    if (D.kind === 'orbit') { Object.assign(v.view, { yaw: D.view.yaw - (x - D.x) * 0.4, pitch: clamp(D.view.pitch + (y - D.y) * 0.3, -60, 60) }); return emitView(); }
    moveLight(x, y);
    emit({ source: 'drag', phase: 'move' });
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    const D = v.drag;
    if (!D || pointers.size) return;
    v.drag = null;
    if (D.start) emit({ source: 'drag', phase: 'end' });
  };
  on('pointerup', up); on('pointercancel', up);
  on('wheel', (e) => { e.preventDefault(); e.stopPropagation(); v.view.zoom = clamp(v.view.zoom * Math.exp(-e.deltaY * 0.0015), 0.6, 1.8); emitView(); }, { passive: false });
  on('dblclick', (e) => { if (!hitTest(...at(e))) ctl.resetView(); });
  on('keydown', (e) => {
    if (e.isComposing || e.metaKey || e.ctrlKey) return;
    const l = v.params.light, a = e.shiftKey ? 15 : 5, flip = { azimuth: 180 - l.azimuth };
    const patch = { ArrowLeft: { azimuth: l.azimuth - a }, ArrowRight: { azimuth: l.azimuth + a }, ArrowUp: { elevation: l.elevation + 5 }, ArrowDown: { elevation: l.elevation - 5 },
      PageUp: { distance: l.distance + 0.2 }, PageDown: { distance: l.distance - 0.2 }, '[': { intensity: l.intensity - 0.1 }, ']': { intensity: l.intensity + 0.1 }, f: flip, F: flip }[e.key];
    if (e.key === 'Escape') { if (!ctl.cancelDrag()) return; } else if (e.key === '0') ctl.resetView();
    else if (patch) { setLight(patch); emit({ source: 'key', phase: 'key', key: e.key }); } else return;
    e.preventDefault(); e.stopPropagation();
  });
  const ro = globalThis.ResizeObserver ? new ResizeObserver(redraw) : null;
  ro?.observe(canvas);
  const ctl = {
    setParams(p) { const n = M().withDefaults(p); if (paramKey(n) !== paramKey(v.params)) redraw(); v.params = n; },
    getParams: () => structuredClone(v.params),
    setView(view) { Object.assign(v.view, view); emitView(); },
    getView: () => ({ ...v.view }),
    resetView() { v.view = { yaw: 0, pitch: 0, zoom: 1 }; emitView(); },
    setGuides(b) { v.guides = !!b; redraw(); },
    invalidate: redraw,
    cancelDrag() {
      const D = v.drag;
      if (!D?.start) return false;
      v.drag = null; v.params = D.start; redraw();
      emit({ source: 'drag', phase: 'cancel' });
      return true;
    },
    hitTest,
    lightScreenPosition: () => cam().project(ballPos()).slice(0, 2),
    get dragging() { return !!v.drag; },
    destroy() { views.delete(v); ro?.disconnect(); armRelease(); },
  };
  views.add(v); clearTimeout(releaseTimer); schedule();
  return ctl;
}

function renderImage(params, o = {}) {
  const p = M().withDefaults(params), L = M().lightingModel(p), c = o.canvas || Object.assign(document.createElement('canvas'), { width: o.width || 360, height: o.height || 248 });
  const ctx = c.getContext('2d'), r = render3D(p, L, { framing: o.framing || 'gizmo', view: o.view, w: c.width, h: c.height, mode: o.mode || st.mode, cpuW: o.cpuW, study: o.study, adaptive: o.adaptive });
  background(ctx, c.width, c.height, L);
  ctx.drawImage(r.img, 0, 0, r.w, r.h, 0, 0, c.width, c.height);
  if (o.guides) guides(ctx, p, o.view || {}, L, c.width, c.height, o.scale || 1);
  c.__relightPath = r.path;
  return c;
}
function renderThumbnail(canvas, params, o = {}) {
  const p = M().withDefaults(params), key = paramKey(p) + canvas.width + 'x' + canvas.height + (o.framing || 'portrait') + gen;
  if (canvas.__relightKey === key) return false;
  renderImage(p, { framing: 'portrait', ...o, canvas });
  canvas.__relightKey = key;
  return true;
}
// §2.8 光照参考图：左侧人物 + 右上灰球，研究图着色，无辅助线
async function exportReference(params, { width = 1024, height = 768 } = {}) {
  const p = M().withDefaults(params), L = M().lightingModel(p), c = Object.assign(document.createElement('canvas'), { width, height }), ctx = c.getContext('2d');
  const part = async (o, x, y, w, h) => { await tick(); const r = render3D(p, L, { ...o, w, h, study: true, mode: st.mode, cpuW: w }); ctx.drawImage(r.img, 0, 0, r.w, r.h, x, y, w, h); return r.path; };
  const bs = Math.round(height * 0.34);
  background(ctx, width, height, L);
  const path = await part({ framing: 'portrait' }, 0, 0, Math.round(width * 0.66), height);
  await part({ framing: 'ball', scene: 'ball' }, Math.round(width * 0.74), Math.round(height * 0.07), bs, bs);
  return { dataUrl: c.toDataURL('image/png'), width, height, path };
}

// 换人偶（null=程序化）；非法数据返回 false。成功后缓存全部失效并重画
function setMannequin(buf) {
  const V = buf ? parseVol(buf) : null;
  if (buf && !V) return false;
  vol = V; gen++; gbufs.clear(); drop();
  return true;
}
function drop() { if (prog) { gl.deleteProgram(prog.p); if (prog.t) gl.deleteTexture(prog.t); prog = null; } dirtyAll(); }
// 仅 http(s) 页面、每地址请求一次；失败返回 false
const loadMannequin = (url = '/relight-mannequin.bin') => (loads[url] ||= (async () => {
  try { return /^https?:$/.test(location.protocol) && (await fetch(url, { cache: 'no-cache' }).then((r) => r.ok && r.arrayBuffer().then(setMannequin))) === true; } catch { return false; }
})());

globalThis.CanvasRelightRender = Object.freeze({
  configure(o = {}) {
    if (o.texMax !== undefined) { texMax = o.texMax; drop(); }
    if (o.mode) st.mode = ['cpu', 'gpu'].includes(o.mode) ? o.mode : 'auto';
    if (o.adaptive !== undefined) st.adaptive = !!o.adaptive;
    if (o.reset) Object.assign(st, { level: 0, cpuFallback: false }), settled = false, samples = [];
    dirtyAll();
  },
  mountView, renderThumbnail, renderImage, exportReference, release, camera, gizmoRadius, orbit, loadMannequin, setMannequin,
  stats: () => ({ ...st, views: views.size, mannequin: vol && { n: vol.n, voxel: vol.v, tex: vol.tex || null } }),
  cpuPixels(params, o = {}) {
    const p = M().withDefaults(params), w = o.width || 192, h = o.height || 132;
    const data = cpuPixels(p, M().lightingModel(p), { framing: o.framing || 'gizmo', view: o.view, w, h, study: o.study, scene: o.scene });
    return { data, width: w, height: h, shadeMs: st.shadeMs, gbufferMs: st.gbufferMs };
  },
  gl: () => gl,
});
})();
