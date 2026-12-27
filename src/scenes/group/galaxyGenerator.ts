/** 银河系粒子与视觉元素生成器（写实风格：亮核泛光 / 蓝白旋臂 / 尘埃带 / 盘面辉光）。
 *  旋臂按 Reid et al. 2019 近似轨迹（见 regions.ts）采样，1 场景单位 = 1 光年。 */

import {
  AdditiveBlending, BufferGeometry, CanvasTexture, CircleGeometry, Color, DoubleSide,
  Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Points, SRGBColorSpace,
  ShaderMaterial, Sprite, SpriteMaterial, Texture, Vector3,
} from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { MW_ARMS, ARM_AID, armRadiusAt, armThetaSpan, type MWArm } from '../galaxy/regions';

// ---------- 基础 ----------

const STAR_VERT = /* glsl */ `
attribute float size;
attribute float aid;
uniform float uHover;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float dist = max(-mv.z, 1.0);
  float grow = size * (GROW_SCALE / dist);
  gl_PointSize = clamp(grow, 0.8, MAX_POINT_SIZE);
  float subpix = mix(0.4, 1.0, clamp(grow / 0.8, 0.0, 1.0)); // 亚像素能量软化：0.8px 地板点降亮，减少旋转时的闪烁感
  // 近景淡出：全景粒子在 12 万光年成像尺度下贴到镜头前会变成百万像素的巨点，整屏过曝。
  // 以相机距离做平滑淡出，飞近太阳邻域/真实恒星层时让位给 HYG 星表与亮星光晕。
  float nearFade = smoothstep(NEAR_FADE_START, NEAR_FADE_END, dist);
  float dim = clamp(14.0 / max(grow, 1.0), 0.04, 1.0);
  float boost = (uHover > -0.5 && abs(aid - uHover) < 0.5) ? 1.9 : 1.0;
  vColor = color * boost * dim * sqrt(dim) * subpix * nearFade;
  gl_PointSize *= mix(0.0, 1.0, nearFade);
  gl_Position = projectionMatrix * mv;
}`;

const STAR_FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  float a = smoothstep(0.5, 0.0, d);
  a *= a;
  gl_FragColor = vec4(vColor * a, a);
}`;

/** growScale：粒子成像尺度。默认 900 = 近景取向（粒子在数百光年内才长成盘面）；
 *  银河系全景传大值（如 120000），让星点在远景即可分辨成颗粒而非 0.8px 实心线。 */
export function makePointsMaterial(
  maxPointSize: string,
  growScale = '900.0',
  nearFadeStart = '1200.0',
  nearFadeEnd = '9000.0',
): ShaderMaterial {
  return new ShaderMaterial({
    defines: {
      MAX_POINT_SIZE: maxPointSize, GROW_SCALE: growScale,
      NEAR_FADE_START: nearFadeStart, NEAR_FADE_END: nearFadeEnd,
    }, // 字符串：保证 GLSL 浮点字面量
    uniforms: { uHover: { value: -1 } },
    vertexColors: true,
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
}

function gaussian(rnd: () => number): number {
  let u = 0, v = 0;
  while (u === 0) u = rnd();
  while (v === 0) v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 颜色体系（参考视频：金色核球 / 蓝白旋臂 / 青色标注线） ----------

const C_CORE = new Color(1.0, 0.88, 0.66);   // 核球暖金
const C_ARM = new Color(0.62, 0.72, 1.0);    // 旋臂蓝白
const C_HII = new Color(1.0, 0.5, 0.58);     // HII 区粉
const C_TRACE = 0x7fe0ea;                    // 旋臂标注线青色

/** 臂心轨迹 θ 范围（有序 [θ(内端), θ(外端)]，r 随 θ 增大而增大） */
function armThetaSpanSafe(arm: MWArm): [number, number] {
  return armThetaSpan(arm);
}

// ---------- 银河系全景粒子 ----------

/** 五条旋臂（含星团团块）+ 核球棒 + 薄盘场星 + 银晕老年星 */
export function buildMilkyWayPoints(): Points {
  // 预分配总量（臂约 30 万 + 棒/核球 9.4 万 + 薄盘 5.2 万 + 厚盘 4 万 + 银晕 1.6 万 ≈ 50 万），避免 number[] 反复扩容
  const ARM_TOTAL = 270000;
  const BAR_N = 46000;
  const BULGE_N = 38000;
  const DISK_N = 48000;
  const THICK_N = 32000;
  const HALO_N = 16000;
  const weightSum = MW_ARMS.reduce((a, w) => a + w.weight, 0);
  const armCounts = MW_ARMS.map((w) => Math.round(ARM_TOTAL * (w.weight / weightSum)));
  const TOTAL = armCounts.reduce((a, b) => a + b, 0) + BAR_N + BULGE_N + DISK_N + THICK_N + HALO_N;
  const pos = new Float32Array(TOTAL * 3);
  const col = new Float32Array(TOTAL * 3);
  const size = new Float32Array(TOTAL);
  const aid = new Float32Array(TOTAL);
  let ptr = 0;

  // 颜色常量直接内联，避免每个粒子 Color.clone().lerp
  const coreR = C_CORE.r, coreG = C_CORE.g, coreB = C_CORE.b;
  const hiiR = C_HII.r, hiiG = C_HII.g, hiiB = C_HII.b;

  const randGauss = (rnd: () => number): number => {
    let u = 0, v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  // 真实旋臂是断续的星团链与旋臂段，而不是一条均匀亮线：
  // 每臂沿方位角生成若干「星云段（段心较密较亮）」和「间隙（段间偏暗偏疏）」，
  // 再叠加沿臂的星团结点与垂直于臂的细羽。两者都用同一 [0,1) 哈希函数，避免浮点不稳定。
  const hash01 = (n: number): number => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  MW_ARMS.forEach((arm, k) => {
    const rnd = mulberry32(20260902 + k * 977);
    const n = armCounts[k];
    const [thMin, thMax] = armThetaSpanSafe(arm);
    const isMajor = arm.weight >= 1;
    const isMinor = arm.weight < 0.4; // 本地臂/外臂：更暗更窄的次级结构
    // 星团结点：成簇分布，形成旋臂上的亮结
    const nKnots = Math.max(30, Math.round(n / 900));
    const knots: [number, number, number][] = [];
    for (let j = 0; j < nKnots; j++) {
      const theta = thMin + rnd() * (thMax - thMin);
      const r = armRadiusAt(arm, theta);
      knots.push([r * Math.cos(theta), 0, r * Math.sin(theta)]);
    }
    // 臂段（clumps）划分：每条臂 5~9 段，段间留出较暗的间隙
    const nClumps = 5 + Math.floor(hash01(k + 1) * 4);
    const clumpCenters: number[] = [];
    const clumpWidths: number[] = [];
    const phase0 = rnd();
    for (let c = 0; c < nClumps; c++) {
      clumpCenters.push((phase0 + (c + 0.15 + rnd() * 0.7) / nClumps) % 1); // 归一化方位角位置
      clumpWidths.push(0.035 + rnd() * 0.05);
    }
    const clumpDensity = (u: number): number => {
      // 返回 0.35~1 的密度系数：靠近任一段心则更密（段内），远离则稀疏（臂间）
      let best = 0;
      for (let c = 0; c < nClumps; c++) {
        let dd = Math.abs(u - clumpCenters[c]);
        if (dd > 0.5) dd = 1 - dd;
        const g = Math.exp(-(dd * dd) / (2 * clumpWidths[c] * clumpWidths[c]));
        if (g > best) best = g;
      }
      return 0.22 + 0.78 * best;
    };
    // 每个粒子随机选一个 u 并按密度拒绝采样（段内多、间隙少）
    const pickU = (): number => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const u = rnd();
        if (rnd() < clumpDensity(u)) return u;
      }
      return rnd();
    };
    const sigma = arm.sigmaLy;
    const armAid = ARM_AID[arm.key];
    // 主臂更蓝白，次级臂与本地臂偏黄白、整体更暗
    const armTintR = isMajor ? 0.58 : 0.80, armTintG = isMajor ? 0.70 : 0.78, armTintB = isMajor ? 1.0 : 0.96;
    const brightBoost = isMajor ? 1.08 : arm.key === 'local' ? 0.25 : isMinor ? 0.52 : 0.72;

    for (let j = 0; j < n; j++) {
      const u = pickU();
      const theta = thMin + (thMax - thMin) * u;
      const r = armRadiusAt(arm, theta);
      let px: number, pz: number;
      const roll = rnd();
      if (roll < 0.14) {
        // 星团结点：更紧凑明亮的团块
        const ki = (rnd() * knots.length) | 0;
        px = knots[ki][0] + randGauss(rnd) * 85;
        pz = knots[ki][2] + randGauss(rnd) * 85;
      } else if (roll < 0.22) {
        // 羽状支叉（feather）：从臂脊向外或内甩出的一条淡弧
        const side = rnd() < 0.5 ? 1 : -1;
        const spread = sigma * (1.8 + rnd() * 1.8) * side;
        const rr = r + spread;
        const thJ = theta + side * 0.018 * (0.5 + rnd() * 0.8); // 略向后弯
        px = Math.cos(thJ) * rr;
        pz = Math.sin(thJ) * rr;
      } else {
        // 臂体：径向 + 方位角散布（方位扩散使臂在切向上更自然，避免等宽细线）
        const rr = r + randGauss(rnd) * sigma;
        const thJ = theta + (randGauss(rnd) * sigma) / Math.max(r, 1) * 0.65;
        px = Math.cos(thJ) * rr;
        pz = Math.sin(thJ) * rr;
      }
      const o = ptr * 3;
      pos[o] = px;
      pos[o + 1] = randGauss(rnd) * (900 + 1800 * Math.pow(Math.min(1, r / 52000), 1.6)) * 0.5;
      pos[o + 2] = pz;
      const f = Math.min(1, r / 52000);
      const isHII = rnd() < (isMajor ? 0.022 : 0.012);
      // 间隙内稍暖（古老星多），段内更蓝（年轻星多）
      const cw = clumpDensity(u);
      const warmShift = (1 - cw) * 0.35;
      let cr = coreR + (armTintR - coreR) * f;
      let cg = coreG + (armTintG - coreG) * f;
      let cb = coreB + (armTintB - coreB) * f;
      cr = cr * (1 - warmShift) + 1.0 * warmShift;
      cg = cg * (1 - warmShift) + 0.82 * warmShift;
      cb = cb * (1 - warmShift) + 0.62 * warmShift;
      if (isHII) { cr = hiiR; cg = hiiG; cb = hiiB; }
      const radDim = (1.15 - 0.5 * f) * (0.62 + 0.38 * cw) * brightBoost;
      const bright = !isHII && rnd() < 0.055;
      const b = bright ? (0.30 + rnd() * 0.28) * radDim : ((isHII ? 0.24 : 0.036) + rnd() * (isHII ? 0.16 : 0.065)) * radDim;
      col[o] = cr * b; col[o + 1] = cg * b; col[o + 2] = cb * b;
      size[ptr] = bright ? 1.7 + rnd() * 1.9 : (isHII ? 1.25 : 0.5) + rnd() * 0.9;
      aid[ptr] = armAid;
      ptr++;
    }
  });

  // 中央棒（斜置长条，约 ±2.2 kpc 半长，略偏黄红老年星）：棒端连接主臂，读出棒旋而非圆核
  const BAR_ANG = (-65 * Math.PI) / 180; // 棒主轴方位（示意，与主臂起点相接）
  const BAR_C = Math.cos(BAR_ANG), BAR_S = Math.sin(BAR_ANG);
  const rndBar = mulberry32(20260902 + 5000);
  for (let j = 0; j < BAR_N; j++) {
    // 沿棒长轴的分布：中心密两端疏（近似 sech²）
    let u = 0, v = 0;
    while (u === 0) u = rndBar();
    while (v === 0) v = rndBar();
    const along = randGauss(rndBar) * 1500; // 高斯棒长（截断于两端），中心密两端疏
    // 垂直棒方向：棒端更厚（盒状/花生状核球特征）
    const endBulge = 1 + 1.4 * Math.min(1, Math.pow(Math.abs(along) / 3200, 2));
    const across = randGauss(rndBar) * 620 * endBulge;
    const bx = along * BAR_C - across * BAR_S;
    const bz = along * BAR_S + across * BAR_C;
    const o = ptr * 3;
    pos[o] = bx; pos[o + 1] = randGauss(rndBar) * 460 * endBulge; pos[o + 2] = bz;
    const b = 0.08 + Math.pow(rndBar(), 1.9) * 0.11;
    col[o] = 1.0 * b; col[o + 1] = 0.80 * b; col[o + 2] = 0.55 * b;
    size[ptr] = 0.6 + rndBar() * 1.3;
    aid[ptr] = 8;
    ptr++;
  }

  // 核球：中心更密、偏扁的椭圆（沿棒方向略长），形成花生状中央隆起，而不是圆球
  const rndB = mulberry32(20260902 + 5100);
  for (let j = 0; j < BULGE_N; j++) {
    const along = randGauss(rndB) * 2100;
    const across = randGauss(rndB) * 1500;
    const bx = along * BAR_C - across * BAR_S;
    const bz = along * BAR_S + across * BAR_C;
    const o = ptr * 3;
    pos[o] = bx; pos[o + 1] = randGauss(rndB) * 780; pos[o + 2] = bz;
    const b = 0.05 + Math.pow(rndB(), 2.0) * 0.08;
    col[o] = 1.0 * b; col[o + 1] = 0.76 * b; col[o + 2] = 0.50 * b;
    size[ptr] = 0.6 + rndB() * 1.2;
    aid[ptr] = 8;
    ptr++;
  }

  // 薄盘场星：填充旋臂间隙，银盘连续；内区更暖、外区更蓝
  const rndD = mulberry32(20260902 + 6500);
  for (let j = 0; j < DISK_N; j++) {
    const r = 2500 + Math.pow(rndD(), 0.9) * 49500;
    const theta = rndD() * Math.PI * 2;
    const o = ptr * 3;
    pos[o] = Math.cos(theta) * r; pos[o + 1] = randGauss(rndD) * (520 + 380 * Math.min(1, r / 52000)); pos[o + 2] = Math.sin(theta) * r;
    const f = Math.min(1, r / 52000);
    const b = 0.34 + Math.pow(rndD(), 1.5) * 0.46;
    col[o] = (0.92 - 0.18 * f) * b; col[o + 1] = (0.80 + 0.02 * f) * b; col[o + 2] = (0.66 + 0.36 * f) * b;
    size[ptr] = 0.45 + rndD() * 0.85;
    aid[ptr] = 6;
    ptr++;
  }

  // 厚盘老年星（M/NGC 盘）：垂向分散更大、偏黄红、更暗，让侧视有真实厚度与弥散外晕
  const rndT = mulberry32(20260902 + 7300);
  for (let j = 0; j < THICK_N; j++) {
    const r = 4000 + Math.pow(rndT(), 0.7) * 44000;
    const theta = rndT() * Math.PI * 2;
    const o = ptr * 3;
    pos[o] = Math.cos(theta) * r; pos[o + 1] = randGauss(rndT) * 4200; pos[o + 2] = Math.sin(theta) * r;
    const b = 0.24 + rndT() * 0.24;
    col[o] = 1.0 * b; col[o + 1] = 0.82 * b; col[o + 2] = 0.64 * b;
    size[ptr] = 0.55 + rndT() * 1.1;
    aid[ptr] = 6;
    ptr++;
  }

  // 银晕老年星（黄红暗星，球状分布）
  const rndH = mulberry32(20260902 + 9000);
  for (let j = 0; j < HALO_N; j++) {
    const r = 8000 + Math.pow(rndH(), 1.6) * 82000;
    const th = rndH() * Math.PI * 2;
    const ph = Math.acos(2 * rndH() - 1);
    const o = ptr * 3;
    pos[o] = r * Math.sin(ph) * Math.cos(th); pos[o + 1] = r * Math.cos(ph) * 0.85; pos[o + 2] = r * Math.sin(ph) * Math.sin(th);
    const b = 0.08 + rndH() * 0.16;
    col[o] = 1.0 * b; col[o + 1] = 0.85 * b; col[o + 2] = 0.7 * b;
    size[ptr] = 0.5 + rndH() * 0.9;
    aid[ptr] = 9;
    ptr++;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new Float32BufferAttribute(size, 1));
  geo.setAttribute('aid', new Float32BufferAttribute(aid, 1));
  const points = new Points(geo, makePointsMaterial('22.0', '120000.0'));
  points.frustumCulled = false;
  return points;
}

// ---------- 区域详情页点集 ----------

/** 单臂区域点集（含星团团块） */
export function buildArmRegionPoints(arm: MWArm, maxPointSize: string): Points {
  const rnd = mulberry32(20260902 + (Math.round(arm.r0Ly) | 0));
  const n = 110000;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const aid = new Float32Array(n);
  const [thMin, thMax] = armThetaSpanSafe(arm);
  const knots: [number, number, number][] = [];
  for (let j = 0; j < 120; j++) {
    const theta = thMin + rnd() * (thMax - thMin);
    const r = armRadiusAt(arm, theta);
    knots.push([r * Math.cos(theta), 0, r * Math.sin(theta)]);
  }
  for (let i = 0; i < n; i++) {
    const theta = thMin + rnd() * (thMax - thMin);
    const r = armRadiusAt(arm, theta);
    let px = r * Math.cos(theta);
    let pz = r * Math.sin(theta);
    if (rnd() < 0.15) {
      const kn = knots[(rnd() * knots.length) | 0];
      px = kn[0] + gaussian(rnd) * 70;
      pz = kn[2] + gaussian(rnd) * 70;
    } else {
      const rr = r + gaussian(rnd) * arm.sigmaLy;
      const thJ = theta + (gaussian(rnd) * arm.sigmaLy) / Math.max(r, 1) * 0.4;
      px = Math.cos(thJ) * rr;
      pz = Math.sin(thJ) * rr;
    }
    pos[i * 3] = px;
    pos[i * 3 + 1] = gaussian(rnd) * (420 + 1500 * Math.pow(Math.min(1, r / 52000), 1.6)) * 0.5;
    pos[i * 3 + 2] = pz;
    const f = Math.min(1, r / 52000);
    const c = C_CORE.clone().lerp(C_ARM, f);
    const cc = rnd() < 0.03 ? C_HII : c;
    const b = 0.3 + Math.pow(rnd(), 2) * 0.7;
    col[i * 3] = cc.r * b; col[i * 3 + 1] = cc.g * b; col[i * 3 + 2] = cc.b * b;
    size[i] = rnd() < 0.06 ? 2.6 + rnd() * 3.6 : 0.7 + rnd() * 1.7;
    aid[i] = 0;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new Float32BufferAttribute(size, 1));
  geo.setAttribute('aid', new Float32BufferAttribute(aid, 1));
  const points = new Points(geo, makePointsMaterial(maxPointSize, '20000.0'));
  points.frustumCulled = false;
  return points;
}

/** 核球区域点集（详情页） */
export function buildBulgeRegionPoints(maxPointSize: string): Points {
  const rnd = mulberry32(20260902 + 2000);
  const n = 90000;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const aid = new Float32Array(n);
  const BAR_C2 = Math.cos((-70 * Math.PI) / 180), BAR_S2 = Math.sin((-70 * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    let bx: number, bz: number;
    if (i % 3 === 0) {
      bx = gaussian(rnd) * 7600; bz = gaussian(rnd) * 2650;
    } else {
      bx = gaussian(rnd) * 2900; bz = gaussian(rnd) * 2900;
    }
    pos[i * 3] = bx * BAR_C2 - bz * BAR_S2;
    pos[i * 3 + 1] = gaussian(rnd) * 1550;
    pos[i * 3 + 2] = bx * BAR_S2 + bz * BAR_C2;
    const b = 0.35 + Math.pow(rnd(), 1.4) * 0.65;
    col[i * 3] = 1.0 * b; col[i * 3 + 1] = 0.84 * b; col[i * 3 + 2] = 0.6 * b;
    size[i] = 0.8 + rnd() * 2.2;
    aid[i] = 8;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new Float32BufferAttribute(size, 1));
  geo.setAttribute('aid', new Float32BufferAttribute(aid, 1));
  const points = new Points(geo, makePointsMaterial(maxPointSize, '20000.0'));
  points.frustumCulled = false;
  return points;
}

/** 银盘区域点集（详情页） */
export function buildDiskRegionPoints(maxPointSize: string): Points {
  const rnd = mulberry32(20260902 + 7500);
  const n = 70000;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const aid = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = 2500 + Math.pow(rnd(), 0.8) * 49500;
    const theta = rnd() * Math.PI * 2;
    pos[i * 3] = Math.cos(theta) * r;
    pos[i * 3 + 1] = gaussian(rnd) * 700;
    pos[i * 3 + 2] = Math.sin(theta) * r;
    const b = 0.2 + rnd() * 0.4;
    col[i * 3] = 0.72 * b; col[i * 3 + 1] = 0.78 * b; col[i * 3 + 2] = 1.0 * b;
    size[i] = 0.6 + rnd() * 1.2;
    aid[i] = 6;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new Float32BufferAttribute(size, 1));
  geo.setAttribute('aid', new Float32BufferAttribute(aid, 1));
  const points = new Points(geo, makePointsMaterial(maxPointSize, '20000.0'));
  points.frustumCulled = false;
  return points;
}

/** 银晕区域点集（详情页） */
export function buildHaloRegionPoints(maxPointSize: string): Points {
  const rnd = mulberry32(20260902 + 8500);
  const n = 60000;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const aid = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = 9000 + Math.pow(rnd(), 1.6) * 80000;
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = r * Math.cos(ph) * 0.85;
    pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const b = 0.1 + rnd() * 0.22;
    col[i * 3] = 1.0 * b; col[i * 3 + 1] = 0.85 * b; col[i * 3 + 2] = 0.7 * b;
    size[i] = 0.5 + rnd() * 1.1;
    aid[i] = 9;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new Float32BufferAttribute(size, 1));
  geo.setAttribute('aid', new Float32BufferAttribute(aid, 1));
  const points = new Points(geo, makePointsMaterial(maxPointSize, '20000.0'));
  points.frustumCulled = false;
  return points;
}

// ---------- 写实视觉元素 ----------

function blobTexture(size: number, layers: { color: string; r: number; a: number }[], seed: number, irregular = false): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rnd = mulberry32(seed);
  const cx = size / 2, cy = size / 2;
  for (const l of layers) {
    const sub = irregular ? 5 : 3;
    for (let i = 0; i < sub; i++) {
      const ox = irregular ? (rnd() - 0.5) * size * 0.18 : 0;
      const oy = irregular ? (rnd() - 0.5) * size * 0.18 : 0;
      const g = ctx.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, size * l.r);
      g.addColorStop(0, l.color.replace('A', String(l.a)));
      g.addColorStop(1, l.color.replace('A', '0'));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** 核心泛光：压暗并缩小的高斯暖光（真实核球是温和的黄橙色椭圆隆起，不是白色过曝灯泡）。
 *  三层：白热中心（小）、暖金核球光、宽琥珀盘光。中心仍亮但不钳位纯白，保留棒的橙黄层次。 */
function radialGlowTexture(size: number, stops: [number, string][], squash = 1): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  ctx.save();
  ctx.translate(c, c);
  ctx.scale(1, squash);
  ctx.translate(-c, -c);
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  for (const [p, col] of stops) g.addColorStop(p, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

export function buildCoreGlow(): Group {
  const group = new Group();
  const hot = new Sprite(new SpriteMaterial({
    map: radialGlowTexture(256, [[0, 'rgba(255,194,130,0.15)'], [0.34, 'rgba(240,168,98,0.095)'], [0.72, 'rgba(214,136,78,0.03)'], [1, 'rgba(196,118,66,0)']]),
    blending: AdditiveBlending, transparent: true, depthWrite: false,
  }));
  hot.scale.setScalar(2200);
  group.add(hot);
  // 核球/棒的长条暖光：贴在银盘平面内的椭圆光片（沿棒方向拉长，随盘面透视正确变扁），给中央隆起体积
  const halo = new Mesh(
    new CircleGeometry(1, 48),
    new MeshBasicMaterial({
      map: radialGlowTexture(256, [[0, 'rgba(255,184,116,0.11)'], [0.38, 'rgba(214,138,80,0.06)'], [1, 'rgba(186,108,64,0)']]),
      blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide,
    }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.rotation.z = (-65 * Math.PI) / 180;
  halo.scale.set(17000, 11800, 1);
  halo.renderOrder = 0;
  halo.userData.discGlow = true;
  group.add(halo);
  // 核球的球形/椭球暖光：稍高于盘面，让侧视能读出中央隆起的厚度
  const bulgeGlow = new Sprite(new SpriteMaterial({
    map: radialGlowTexture(256, [[0, 'rgba(255,186,118,0.42)'], [0.38, 'rgba(228,150,90,0.20)'], [0.72, 'rgba(198,122,74,0.06)'], [1, 'rgba(180,110,70,0)']], 0.78),
    blending: AdditiveBlending, transparent: true, depthWrite: false,
  }));
  bulgeGlow.scale.set(17000, 17000, 1);
  bulgeGlow.userData.bulgeGlow = true;
  group.add(bulgeGlow);
  // 大范围琥珀盘底暖光（很淡）
  const outer = new Mesh(
    new CircleGeometry(1, 48),
    new MeshBasicMaterial({
      map: radialGlowTexture(256, [[0, 'rgba(236,170,112,0.16)'], [0.5, 'rgba(190,140,120,0.06)'], [1, 'rgba(120,110,150,0)']]),
      blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide,
    }),
  );
  outer.rotation.x = -Math.PI / 2;
  outer.scale.set(30000, 30000, 1);
  outer.renderOrder = 0;
  group.add(outer);
  return group;
}

/** 银盘辉光：贴盘面的径向渐变（内暖外蓝，很淡），让银盘读作连续发光体 */
export function buildDiskHaze(): Mesh {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,232,200,0.45)');
  g.addColorStop(0.18, 'rgba(190,205,255,0.30)');
  g.addColorStop(0.55, 'rgba(150,175,255,0.16)');
  g.addColorStop(1, 'rgba(120,150,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(
    new CircleGeometry(52000, 64),
    new MeshBasicMaterial({ map: tex, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

// ---------- 螺旋光雾盘（参考视频质感的关键：连续发光臂 + 尘埃暗纹 + 盘面底光） ----------

const SHEET_PX = 2048;              // 光雾纹理边长
const SHEET_RADIUS_LY = 56000;      // 盘面绘制半径（略超银盘，让外缘自然渐隐）

function stampRadial(
  ctx: CanvasRenderingContext2D, x: number, y: number, r: number,
  rgb: [number, number, number], alpha: number, mode: GlobalCompositeOperation,
): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${alpha.toFixed(3)})`);
  g.addColorStop(0.55, `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${(alpha * 0.38).toFixed(3)})`);
  g.addColorStop(1, `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},0)`);
  ctx.globalCompositeOperation = mode;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/** 光雾盘：glow（加色发光层：盘面底光 + 宽臂光雾 + 亮结）+ dust（正常混合暗层：臂内缘尘埃带）。
 *  两层均为 y=0 贴盘圆面，臂轨迹与粒子/悬浮判定共用 armRadiusAt，保证完全对齐。
 *  视觉按真实银河系调整：柔和蓝白旋臂（而不是连续白色亮带）、暖橙核球、沿臂内缘的暗尘埃带。 */
export function buildSpiralSheet(): { glow: Mesh; dust: Mesh; group: Group } {
  const S = SHEET_PX;
  const half = S / 2;
  const s = (half - 24) / SHEET_RADIUS_LY; // ly → px
  const toPx = (x: number, z: number): [number, number] => [half + x * s, half + z * s];

  const glowCv = document.createElement('canvas');
  glowCv.width = glowCv.height = S;
  const g = glowCv.getContext('2d')!;
  const dustCv = document.createElement('canvas');
  dustCv.width = dustCv.height = S;
  const d = dustCv.getContext('2d')!;

  // —— 盘面底光：非常淡的冷灰蓝柔雾（真实星系盘是稀薄弥散的星光，不是大面积白亮底） ——
  const base = g.createRadialGradient(half, half, 0, half, half, half);
  base.addColorStop(0.00, 'rgba(255,222,182,0.22)');
  base.addColorStop(0.07, 'rgba(248,214,178,0.16)');
  base.addColorStop(0.16, 'rgba(190,198,228,0.16)');
  base.addColorStop(0.38, 'rgba(150,170,215,0.16)');
  base.addColorStop(0.66, 'rgba(135,158,208,0.10)');
  base.addColorStop(1.00, 'rgba(115,140,196,0)');
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  // 弥散盘光（真实星系有连续的指数盘：内暖外蓝，很淡，衬在旋臂与星团之下）
  const diskGlow = g.createRadialGradient(half, half, 0, half, half, half);
  diskGlow.addColorStop(0.00, 'rgba(255,214,168,0.16)');
  diskGlow.addColorStop(0.10, 'rgba(246,200,158,0.12)');
  diskGlow.addColorStop(0.24, 'rgba(196,196,230,0.09)');
  diskGlow.addColorStop(0.50, 'rgba(140,160,220,0.055)');
  diskGlow.addColorStop(0.78, 'rgba(120,142,205,0.025)');
  diskGlow.addColorStop(1.00, 'rgba(110,132,196,0)');
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = diskGlow;
  g.fillRect(0, 0, S, S);

  const gauss = (() => {
    let spare: number | null = null;
    return (): number => {
      if (spare !== null) { const v = spare; spare = null; return v; }
      let u = 0, v = 0;
      while (u === 0) u = Math.random();
      while (v === 0) v = Math.random();
      const m = Math.sqrt(-2 * Math.log(u));
      spare = m * Math.sin(2 * Math.PI * v);
      return m * Math.cos(2 * Math.PI * v);
    };
  })();

  const hash01 = (n: number): number => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  MW_ARMS.forEach((arm, k) => {
    const rnd = mulberry32(91000 + k * 131);
    const [thMin, thMax] = armThetaSpanSafe(arm);
    const steps = 200;
    const isMajor = arm.weight >= 1;
    const isMinor = arm.weight < 0.4; // 本地臂/外臂：更暗更窄的次级结构
    const spreadBase = arm.sigmaLy * 1.45;
    const armStrength = isMajor ? 1.0 : arm.key === 'local' ? 0.22 : isMinor ? 0.46 : 0.66;
    const nClumps = 5 + Math.floor(hash01(k + 1) * 4);
    const spread = spreadBase * (arm.key === 'local' ? 0.8 : 1.0);
    const clumpPhase = rnd();
    // 光雾沿臂的断续密度（与粒子同一思路，但独立相位）
    const clump = (u: number): number => {
      let m = 0;
      for (let c = 0; c < nClumps; c++) {
        let dd = Math.abs(u - ((clumpPhase + (c + 0.5) / nClumps) % 1));
        if (dd > 0.5) dd = 1 - dd;
        const w = 0.026 + rnd() * 0.036;
        const v = Math.exp(-(dd * dd) / (2 * w * w));
        if (v > m) m = v;
      }
      // 段间给出更深的空隙，段内保持明亮：旋臂因此看起来是断续的星云段而非连续亮线
      return 0.18 + 0.82 * Math.min(1, Math.max(0, (m - 0.08) / 0.92));
    };

    // —— 臂雾：柔和、连续，但强度由 clump 调制（臂段间变淡，形成明暗变化） ——
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const theta = thMin + (thMax - thMin) * u;
      const r = armRadiusAt(arm, theta);
      if (r < 5000) continue;
      const f = Math.min(1, r / 52000);
      // 近心偏暖，外臂偏蓝
      const rgb: [number, number, number] = isMajor
        ? [(0.94 - 0.36 * f) * 255, (0.82 - 0.10 * f) * 255, (0.78 + 0.22 * f) * 255]
        : [(0.95 - 0.25 * f) * 255, (0.82 - 0.04 * f) * 255, (0.72 + 0.22 * f) * 255];
      const fade = Math.min(1, Math.max(0.15, (r - 5000) / 12000));
      const warmK = Math.max(0, 1 - (r - 6000) / 10000);
      rgb[0] = rgb[0] * (1 - warmK * 0.22) + 255 * warmK * 0.22;
      rgb[1] = rgb[1] * (1 - warmK * 0.22) + 188 * warmK * 0.22;
      rgb[2] = rgb[2] * (1 - warmK * 0.22) + 118 * warmK * 0.22;
      const cw = clump(u);
      const wobble = Math.sin(theta * 3.1 + k * 2.3) * 220;
      // 极淡的宽臂雾（给出柔和蓝白光晕）
      const [xe, ye] = toPx(Math.cos(theta) * (r + wobble), Math.sin(theta) * (r + wobble));
      stampRadial(g, xe, ye, 5600 * s + 8, rgb, 0.024 * cw * armStrength, 'lighter');
      // 臂脊附近的细节雾斑
      for (let j = 0; j < 2; j++) {
        const rr = r + gauss() * spread * 0.9 + wobble * 0.4;
        if (rr < 4000) continue;
        const [x, y] = toPx(Math.cos(theta) * rr, Math.sin(theta) * rr);
        stampRadial(g, x, y, (1800 + rnd() * 1400) * s + 5, rgb, (0.055 + rnd() * 0.048) * cw * armStrength, 'lighter');
      }
      // 外缘亮结（年轻星团）：更少更暗
      if (i % 4 === 0 && r > 15000) {
        const rr = r + spread * 0.45;
        const [x, y] = toPx(Math.cos(theta) * rr, Math.sin(theta) * rr);
        stampRadial(g, x, y, 640 * s + 4, [198, 218, 255], 0.075 * fade * cw * armStrength, 'lighter');
      }
    }

    // —— H II 星形成区 + 疏散星团：沿臂的粉红/蓝白小斑点（真实星系中旋臂由这些亮点缀成） ——
    const nKnot = isMajor ? 360 : 150;
    for (let j = 0; j < nKnot; j++) {
      const u = rnd();
      const cw = clump(u);
      if (rnd() > 0.25 + 0.75 * cw) continue;
      const theta = thMin + (thMax - thMin) * u;
      let r = armRadiusAt(arm, theta) + gauss() * spread * 0.55;
      if (rnd() < 0.6) r += spread * (0.15 + rnd() * 0.5);
      if (r < 12000) continue;
      const [x, y] = toPx(Math.cos(theta) * r, Math.sin(theta) * r);
      const roll = rnd();
      const pink = roll < 0.13; // H II 区（粉红）
      const w: [number, number, number] = pink ? [255, 128, 158] : roll < 0.55 ? [175, 202, 255] : [228, 236, 255];
      const c: [number, number, number] = pink ? [255, 150, 176] : w;
      if (roll < 0.35) {
        stampRadial(g, x, y, (380 + rnd() * 420) * s + 4, c, (pink ? 0.40 : 0.34) * armStrength, 'lighter');
      } else if (roll < 0.72) {
        stampRadial(g, x, y, (160 + rnd() * 180) * s + 3, c, (pink ? 0.65 : 0.52) * armStrength, 'lighter');
      } else {
        stampRadial(g, x, y, (55 + rnd() * 90) * s + 2, c, (pink ? 0.85 : 0.78) * armStrength, 'lighter');
      }
    }

    // —— 尘埃暗纹：沿旋臂内侧的暗红棕色带（真实星系盘里最显著的暗结构），比之前更宽、更连贯 ——
    for (let c = 0; c < 360; c++) {
      const u = rnd();
      if (rnd() > 0.3 + 0.7 * clump(u)) continue;
      const theta0 = thMin + (thMax - thMin) * u;
      const off = -(260 + rnd() * 1350); // 内侧偏移（真实星系尘埃带多在臂的内缘）
      const n = 16 + (rnd() * 14 | 0);
      let th = theta0;
      for (let j = 0; j < n; j++) {
        const r = armRadiusAt(arm, th) + off + gauss() * 190;
        if (r > 11000 && r < 50000) {
          const [x, y] = toPx(Math.cos(th) * r, Math.sin(th) * r);
          const rPx = (90 + rnd() * 120) * s + 2.5;
          stampRadial(d, x, y, rPx, [54, 36, 28], (0.20 + rnd() * 0.12) * armStrength, 'source-over');
        }
        th += 0.00065 + rnd() * 0.0006;
      }
    }
  });

  const glowTex = new CanvasTexture(glowCv);
  glowTex.colorSpace = SRGBColorSpace;
  const dustTex = new CanvasTexture(dustCv);
  dustTex.colorSpace = SRGBColorSpace;

  const geo = new CircleGeometry(SHEET_RADIUS_LY, 96);
  const glow = new Mesh(geo, new MeshBasicMaterial({
    map: glowTex, transparent: true, blending: AdditiveBlending,
    depthWrite: false, side: DoubleSide,
  }));
  const dust = new Mesh(geo.clone(), new MeshBasicMaterial({
    map: dustTex, transparent: true, depthWrite: false, side: DoubleSide,
  }));
  glow.rotation.x = -Math.PI / 2; glow.renderOrder = 1;
  dust.rotation.x = -Math.PI / 2; dust.renderOrder = 2; dust.position.y = 30;
  const group = new Group();
  group.add(glow, dust);
  return { glow, dust, group };
}

/** 背景微弱星云（真实全景视野里没有大块青绿色星云；只保留极淡的冷灰蓝弥散背景亮度起伏）。 */
export function buildTealNebulas(): Group {
  const group = new Group();
  const tex = blobTexture(128, [
    { color: 'rgba(96,116,170,A)', r: 0.5, a: 0.12 },
    { color: 'rgba(72,86,140,A)', r: 0.34, a: 0.06 },
  ], 81, true);
  const spots: [number, number, number, number][] = [
    [-100000, 32000, -40000, 26000],
    [102000, 22000, 52000, 20000],
    [-74000, -20000, 88000, 16000],
  ];
  const rnd = mulberry32(20260903);
  for (const [x, y, z, sc] of spots) {
    const mat = new SpriteMaterial({
      map: tex, transparent: true, depthWrite: false,
      blending: AdditiveBlending, opacity: 0.12 + rnd() * 0.06, rotation: rnd() * Math.PI * 2,
    });
    const sp = new Sprite(mat);
    sp.position.set(x, y, z);
    sp.scale.set(sc, sc, 1);
    group.add(sp);
  }
  return group;
}

/** 前景亮星：暖白光斑，视频画面四角的"近景恒星"（小而锐，紧光晕） */
export function buildForegroundStars(): Group {
  const group = new Group();
  const warm = blobTexture(64, [
    { color: 'rgba(255,240,214,A)', r: 0.28, a: 1 },
    { color: 'rgba(255,228,190,A)', r: 0.5, a: 0.28 },
  ], 91);
  const cool = blobTexture(64, [
    { color: 'rgba(230,238,255,A)', r: 0.28, a: 1 },
    { color: 'rgba(215,228,255,A)', r: 0.5, a: 0.26 },
  ], 92);
  const rnd = mulberry32(20260904);
  for (let i = 0; i < 14; i++) {
    const mat = new SpriteMaterial({
      map: rnd() > 0.35 ? warm : cool, transparent: true, depthWrite: false,
      blending: AdditiveBlending, opacity: 0.22 + rnd() * 0.15,
    });
    const sp = new Sprite(mat);
    const r = 64000 + rnd() * 52000;
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    sp.position.set(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.7, r * Math.sin(ph) * Math.sin(th));
    sp.scale.setScalar(500 + rnd() * 1100);
    group.add(sp);
  }
  return group;
}

/** 旋臂尘埃（暗红，正常混合压亮为暗）+ 蓝白雾气（加色提亮），沿臂心线分布 */
export function buildNebulaGroup(): Group {
  const group = new Group();
  const dustTex = blobTexture(128, [{ color: 'rgba(64,34,26,A)', r: 0.5, a: 0.9 }], 41, true);
  const hazeTex = blobTexture(128, [{ color: 'rgba(150,180,255,A)', r: 0.5, a: 0.55 }], 42, true);
  const rnd = mulberry32(20260902 + 30000);

  MW_ARMS.forEach((arm) => {
    const [thMin, thMax] = armThetaSpanSafe(arm);
    for (let j = 0; j < 70; j++) {
      const theta = thMin + rnd() * (thMax - thMin);
      const r = armRadiusAt(arm, theta);
      const rr = r - arm.sigmaLy * (0.4 + rnd() * 0.6); // 尘埃偏臂内侧
      if (rr < 12000) continue;                          // 核心区不放尘埃，保持亮核干净
      const mat = new SpriteMaterial({
        map: dustTex, transparent: true, depthWrite: false,
        opacity: 0.24 + rnd() * 0.18, rotation: rnd() * Math.PI * 2,
      });
      const s = new Sprite(mat);
      s.position.set(Math.cos(theta) * rr, (rnd() - 0.5) * 500, Math.sin(theta) * rr);
      s.scale.setScalar(900 + rnd() * 1800);
      group.add(s);
    }
    for (let j = 0; j < 55; j++) {
      const theta = thMin + rnd() * (thMax - thMin);
      const r = armRadiusAt(arm, theta);
      const rr = r + gaussian(rnd) * arm.sigmaLy * 0.5;
      const mat = new SpriteMaterial({
        map: hazeTex, transparent: true, depthWrite: false,
        blending: AdditiveBlending, opacity: 0.16 + rnd() * 0.16, rotation: rnd() * Math.PI * 2,
      });
      const s = new Sprite(mat);
      s.position.set(Math.cos(theta) * rr, (rnd() - 0.5) * 600, Math.sin(theta) * rr);
      s.scale.setScalar(1100 + rnd() * 2400);
      group.add(s);
    }
  });
  return group;
}

/** 银晕球状星团（约 50 个小亮斑） */
export function buildGlobulars(): Group {
  const group = new Group();
  const tex = blobTexture(64, [{ color: 'rgba(255,240,215,A)', r: 0.5, a: 1 }], 51);
  const rnd = mulberry32(20260902 + 52000);
  for (let i = 0; i < 50; i++) {
    const r = 20000 + Math.pow(rnd(), 1.4) * 60000;
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    const mat = new SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, opacity: 0.22 + rnd() * 0.22,
      blending: AdditiveBlending,
    });
    const s = new Sprite(mat);
    s.position.set(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.85, r * Math.sin(ph) * Math.sin(th));
    s.scale.setScalar(220 + rnd() * 320);
    group.add(s);
  }
  return group;
}

/** 背景星系：金色椭圆 + 青色不规则 */
export function buildBackgroundGalaxies(): Group {
  const group = new Group();
  const texE = blobTexture(96, [{ color: 'rgba(255,228,190,A)', r: 0.5, a: 0.9 }], 61);
  const texI = blobTexture(96, [{ color: 'rgba(165,195,230,A)', r: 0.5, a: 0.8 }], 62, true);
  const rnd = mulberry32(20260902 + 61000);
  for (let i = 0; i < 40; i++) {
    const golden = rnd() > 0.45;
    const mat = new SpriteMaterial({
      map: golden ? texE : texI, transparent: true, depthWrite: false,
      opacity: 0.07 + rnd() * 0.09, rotation: rnd() * Math.PI * 2,
      blending: AdditiveBlending,
    });
    const s = new Sprite(mat);
    const r = 140000 + rnd() * 140000; // 放到真正远景，不再贴近/叠在银盘旋臂上形成彩点
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    s.position.set(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.6, r * Math.sin(ph) * Math.sin(th));
    s.scale.setScalar(500 + rnd() * 1400);
    group.add(s);
  }
  return group;
}

// ---------- 旋臂标注轨迹线（Line2 青色发光，描绘动画） ----------

export interface ArmTrace {
  key: string;
  name: string;
  line: Line2;
  glow: Line2;
  totalLength: number;
  labelPos: Vector3;
}

/** 沿臂心轨迹生成青色发光线（宽晕 + 细芯双层），dashOffset 驱动描绘动画 */
export function buildArmTrace(arm: MWArm, name: string): ArmTrace {
  const [thMin, thMax] = armThetaSpanSafe(arm);
  const N = 140;
  const pts: number[] = [];
  let totalLength = 0;
  let prev: Vector3 | null = null;
  for (let i = 0; i <= N; i++) {
    const theta = thMin + ((thMax - thMin) * i) / N;
    const r = armRadiusAt(arm, theta);
    const v = new Vector3(r * Math.cos(theta), 0, r * Math.sin(theta));
    if (prev) totalLength += v.distanceTo(prev);
    prev = v;
    pts.push(v.x, v.y, v.z);
  }
  // 标签放在外端（半径更大的那端——注意 WIND=-1 时 θ 大端对应的是内端）
  const rA = armRadiusAt(arm, thMin);
  const rB = armRadiusAt(arm, thMax);
  const [thEnd, rEnd] = rB >= rA ? [thMax, rB] : [thMin, rA];
  const labelPos = new Vector3(rEnd * Math.cos(thEnd) * 1.04, 500, rEnd * Math.sin(thEnd) * 1.04);

  const makeLine = (width: number, opacity: number): Line2 => {
    const geo = new LineGeometry();
    geo.setPositions(pts);
    const mat = new LineMaterial({
      color: C_TRACE, linewidth: width, transparent: true, opacity,
      blending: AdditiveBlending, depthWrite: false,
      dashed: true, dashSize: totalLength, gapSize: 1e9, dashOffset: totalLength,
    });
    mat.resolution.set(window.innerWidth, window.innerHeight);
    const line = new Line2(geo, mat);
    line.computeLineDistances();
    line.frustumCulled = false;
    return line;
  };
  const glow = makeLine(6, 0.06);
  const line = makeLine(1.4, 0.16);
  return { key: arm.key, name, line, glow, totalLength, labelPos };
}

/** 暗物质晕示意：极淡的蓝色球状光晕（详情页用——本身"不可见"） */
export function buildDarkGlow(): Group {
  const group = new Group();
  const glow = new Sprite(new SpriteMaterial({
    map: (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const ctx = c.getContext('2d')!;
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(90,120,255,0.05)');
      g.addColorStop(0.8, 'rgba(70,100,255,0.03)');
      g.addColorStop(1, 'rgba(60,90,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      const t = new CanvasTexture(c);
      t.colorSpace = SRGBColorSpace;
      return t;
    })(),
    transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0.8,
  }));
  glow.scale.setScalar(210000);
  group.add(glow);
  return group;
}

/** 暗物质晕详情：极淡球壳线框 */
export function buildDarkShellMesh(): Mesh {
  const geo = new CircleGeometry(1, 1);
  geo.dispose();
  const tex = blobTexture(128, [{ color: 'rgba(90,120,255,A)', r: 0.5, a: 0.06 }], 71);
  const mat = new SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: AdditiveBlending });
  const s = new Sprite(mat);
  s.scale.setScalar(190000);
  const group = new Group();
  group.add(s);
  return group as unknown as Mesh;
}

export type { Texture };
