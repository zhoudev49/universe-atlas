/** 程序化写实银河系（片元着色器烘焙）。
 *
 *  在片元着色器里一次性把银河系烘焙到 2048² 纹理（sRGB RGBA），运行期只渲染一张
 *  加法混合的贴图平面，因此可以承担多层 FBM 与细胞噪声的高成本，同时保持极低运行开销。
 *
 *  光影模型（平面坐标单位为 kpc，1 kpc = 3261.56 光年）：
 *   - 平滑指数盘底光：很淡的弥散星光，被大/中尺度噪声切成团块，内暖外蓝，外缘自然衰减
 *   - 五条解析旋臂（参数直接取自 regions.ts，与悬停判定同源）：每臂有亮脊 + 宽弥散包层，
 *     沿方位角被噪声切成亮段/暗段/缺口，并叠加径向+方位向缓慢形变
 *   - 旋臂内缘的暗尘埃带（吸收模型：蓝光吸收强于红光）+ 盘内斑块状尘埃云 +
 *     棒内细尘埃纹：呈现不连续的暗丝状结构而不是均匀色环
 *   - H II 星形成区（粉红）与蓝白疏散星团、亮点恒星（离散斑点叠加）沿臂分布
 *   - 中央棒 + 盒状/花生状核球：斜置长条高斯分布 + 暖橙发光，中心用指数色调映射压实
 *   - 弥散外盘与暗弱星晕，纹理边缘在角点前平滑淡出到零
 *
 *  输出经过曝光、指数色调映射与 sRGB 编码，外加按像素抖动避免暗部 8bit 色带。 */

import {
  ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, Mesh, OrthographicCamera,
  PlaneGeometry, Scene, ShaderMaterial, SRGBColorSpace, UnsignedByteType, WebGLRenderTarget,
  type Texture, type WebGLRenderer,
} from 'three';
import { MW_ARMS, armThetaSpan } from './regions';

export const LY_PER_KPC = 3261.56;
export const GALAXY_TEX_RADIUS_LY = 60000;
const RT_KPC = (GALAXY_TEX_RADIUS_LY / LY_PER_KPC).toFixed(4);

export interface BakedGalaxyTexture {
  texture: Texture;
  size: number;
  dispose(): void;
}

/** 生成单一层嵌套旋臂循环 GLSL：旋臂参数放在 uniform 数组里，按 i=0..N-1、k=-1..1 顺序执行。
 *  相比原先拼接多条独立块（编译器跨多个串联循环做 PHI/展开优化导致 D3D 冷编译约 7 秒），
 *  合并后只有 1 个外层循环 + 1 个内层循环，冷编译降到毫秒级，且每像素浮点累加顺序与原公式一致。 */
function buildArmUniformDeclsGlsl(): string {
  const n = MW_ARMS.length;
  const names = [
    'R0', 'Phase', 'TanP', 'CosP', 'ThMin', 'ThMax', 'RMin', 'RMax', 'Sig', 'W', 'Seed',
    'Gain', 'DustGain', 'ClBlue', 'Pink1', 'Pink2',
  ];
  return names.map((nm) => `uniform float uArm${nm}[${n}];`).join('\n');
}

function buildBakeUniforms(): Record<string, { value: unknown }> {
  const map = (fn: (arm: (typeof MW_ARMS)[number], i: number) => number): { value: number[] } => ({
    value: MW_ARMS.map(fn),
  });
  const n = (v: number, d: number): number => Number(v.toFixed(d));
  return {
    uOct5: { value: 5 },
    uOct4: { value: 4 },
    uOct3: { value: 3 },
    uArmCount: { value: MW_ARMS.length },
    uKMin: { value: -1 },
    uKMax: { value: 1 },
    uArmR0: map((a) => n(a.r0Ly / LY_PER_KPC, 5)),
    uArmPhase: map((a) => n((a.phaseDeg * Math.PI) / 180, 5)),
    uArmTanP: map((a) => n(Math.tan((a.pitchDeg * Math.PI) / 180), 6)),
    uArmCosP: map((a) => n(Math.cos((a.pitchDeg * Math.PI) / 180), 6)),
    uArmThMin: map((a) => n(armThetaSpan(a)[0], 5)),
    uArmThMax: map((a) => n(armThetaSpan(a)[1], 5)),
    uArmRMin: map((a) => n(a.rMinLy / LY_PER_KPC, 4)),
    uArmRMax: map((a) => n(a.rMaxLy / LY_PER_KPC, 4)),
    uArmSig: map((a) => n(a.sigmaLy / LY_PER_KPC, 4)),
    uArmW: map((a) => n(a.weight, 3)),
    uArmSeed: map((_a, i) => i + 1),
    uArmGain: map((a) => n(a.weight >= 1 ? 2.1 : a.key === 'local' ? 0.55 : 1.2, 3)),
    uArmDustGain: map((a) => n(a.weight >= 1 ? 1.25 : a.key === 'local' ? 0.42 : 0.85, 3)),
    uArmClBlue: map((a) => { const kg = a.weight >= 1 ? 1.0 : a.key === 'local' ? 0.45 : 0.72; return n(kg * 1.65, 3); }),
    uArmPink1: map((a) => { const kg = a.weight >= 1 ? 1.0 : a.key === 'local' ? 0.45 : 0.72; return n(kg * 5.2, 3); }),
    uArmPink2: map((a) => { const kg = a.weight >= 1 ? 1.0 : a.key === 'local' ? 0.45 : 0.72; return n(kg * 2.2, 3); }),
  };
}

function buildArmGlsl(): string {
  return `
  for (int ai = 0; ai < uArmCount; ai++) {
    float A_R0 = uArmR0[ai];
    float A_PHASE = uArmPhase[ai];
    float A_TANP = uArmTanP[ai];
    float A_COSP = uArmCosP[ai];
    float A_THMIN = uArmThMin[ai];
    float A_THMAX = uArmThMax[ai];
    float A_RMIN = uArmRMin[ai];
    float A_RMAX = uArmRMax[ai];
    float A_SIG = uArmSig[ai];
    float A_W = uArmW[ai];
    float A_SEED = uArmSeed[ai];
    float A_GAIN = uArmGain[ai];
    float A_DUSTGAIN = uArmDustGain[ai];
    float C_BLUE = uArmClBlue[ai];
    float C_PINK1 = uArmPink1[ai];
    float C_PINK2 = uArmPink2[ai];
    for (int k = uKMin; k <= uKMax; k++) {
      float th = phi + float(k) * TAU;
      if (th > A_THMIN && th < A_THMAX) {
        float rArm = A_R0 * exp(A_TANP * (th - A_PHASE));
        float env = smoothstep(A_RMIN - 0.4, A_RMIN + 1.4, r) * (1.0 - smoothstep(A_RMAX - 3.2, A_RMAX + 0.2, r));
        env *= smoothstep(A_THMIN, A_THMIN + 0.35, th) * (1.0 - smoothstep(A_THMAX - 0.35, A_THMAX, th));
        if (env > 0.001) {
          float d = (r - rArm) * A_COSP;
          d -= gnoise(vec2(th * 2.1 + A_SEED * 4.1, A_SEED * 7.3)) * 0.34;
          float sig = A_SIG * (0.70 + 0.65 * gnoise(vec2(th * 3.7 + A_SEED * 3.0, A_SEED * 2.7))) * (1.0 + 0.60 * smoothstep(2.5, 15.0, r));
          sig = max(sig, 0.35);
          float u = d / sig;
          float segN = 0.62 * nMid + 0.28 * nLow + 0.26 * gnoise(vec2(th * 1.8 + A_SEED * 6.0, A_SEED * 9.1));
          float seg = smoothstep(0.44, 0.63, segN);
          seg *= 0.55 + 0.45 * smoothstep(0.38, 0.62, 0.6 * gnoise(vec2(th * 11.0 + A_SEED * 17.0, r * 5.0 + A_SEED * 3.3)) + 0.5);
          float body = exp(-0.5 * u * u);
          float ridge = exp(-0.5 * u * u * 7.5);
          float skirt = exp(-u * u * 0.26);
          float cloud = 0.42 + 0.72 * nLow + 0.78 * (nMid - 0.5) + 0.35 * gnoise(vec2(th * 5.2 + A_SEED * 2.1, r * 0.9));
          float filament = 0.55 + 0.68 * rid + 0.35 * (nHi - 0.5);
          float breakup = clamp(cloud * filament, 0.10, 2.1);
          float armProfile = ridge * 1.9 + body * 0.34 + skirt * 0.10;
          float strength = A_W * env * (0.04 + 0.96 * seg) * armProfile * breakup;
          armBroad += A_W * env * (0.08 + 0.92 * seg) * (ridge * 0.65 + body * 0.55);
          float blueMix = clamp(0.30 + 0.55 * seg + 0.40 * (rid - 0.5) + 0.30 * (nLow - 0.5) + 0.14 * smoothstep(3.0, 9.0, r), 0.0, 1.0);
          vec3 aCol = mix(vec3(1.0, 0.86, 0.72), vec3(0.30, 0.52, 1.0), blueMix);
          light += aCol * strength * A_GAIN;

          float ridgeMask = (ridge * 1.15 + body * 0.35) * env * (0.06 + 0.94 * seg);
          float cl1 = spots(p, 0.34, A_SEED * 13.7, 0.62, 0.13, 0.18) * ridgeMask;
          float cl2 = spots(p, 0.12, A_SEED * 29.1, 0.58, 0.15, 0.20) * ridgeMask;
          float pink = spots(p, 0.30, A_SEED * 41.3, 0.58, 0.16, 0.17) * ridgeMask;
          light += vec3(0.20, 0.50, 1.0) * (cl1 * 2.0 + cl2 * 1.5) * C_BLUE;
          light += vec3(1.0, 0.10, 0.42) * pink * C_PINK1;
          light += vec3(1.0, 0.58, 0.72) * pink * pink * C_PINK2;

          float offD = d + sig * 0.72 + (nLow - 0.5) * sig * 1.15 + (nMid - 0.5) * sig * 0.85;
          float laneW = sig * (0.30 + 0.34 * smoothstep(0.30, 0.72, nLow));
          float lane = exp(-0.5 * pow(offD / laneW, 2.0));
          float laneBreak = smoothstep(0.36, 0.70, nMid * 0.55 + nLow * 0.45);
          float strands = 0.50 + 0.85 * smoothstep(0.28, 0.74, rid * 0.60 + nHi * 0.40);
          float cloudDust = body * smoothstep(0.52, 0.82, nMid * 0.50 + rid * 0.50) * (0.50 + 0.70 * nHi);
          dust += A_W * env * (0.26 + 0.74 * seg) * (lane * (0.25 + 1.35 * laneBreak) * strands + 1.9 * cloudDust) * A_DUSTGAIN;
        }
      }
    }
  }`;
}

const GALAXY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform int uOct5, uOct4, uOct3, uKMin, uKMax, uArmCount;
${buildArmUniformDeclsGlsl()}

#define PI 3.14159265
#define TAU 6.28318531
const float RT = ${RT_KPC};   // 纹理半边对应的 kpc

// ───────── 噪声 ─────────
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash22(i) * 2.0 - 1.0, f);
  float b = dot(hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0, f - vec2(1.0, 0.0));
  float c = dot(hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0, f - vec2(0.0, 1.0));
  float d = dot(hash22(i + vec2(1.0, 1.0)) * 2.0 - 1.0, f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm5(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < uOct5; i++) { s += a * gnoise(p); p = m * p * 2.03 + vec2(7.3, 1.9); a *= 0.5; }
  return 0.5 + 0.5 * s;
}
float fbm4(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < uOct4; i++) { s += a * gnoise(p); p = m * p * 2.07 + vec2(3.1, 8.7); a *= 0.5; }
  return 0.5 + 0.5 * s;
}
float fbm3(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < uOct3; i++) { s += a * gnoise(p); p = m * p * 2.11 + vec2(1.7, 4.3); a *= 0.5; }
  return 0.5 + 0.5 * s;
}
// 脊状噪声：细长纤维纹理（0..1）
float ridge3(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < uOct3; i++) { s += a * (1.0 - abs(gnoise(p))); p = m * p * 2.13 + vec2(5.2, 2.4); a *= 0.5; }
  return clamp((s - 0.30) * 1.55, 0.0, 1.0);
}

// 离散斑点：每 cell 以概率 prob 出现一个带柔边光斑，返回 0..~1.3
float spots(vec2 p, float cell, float seed, float prob, float rmin, float rvar) {
  vec2 g = p / cell;
  vec2 id = floor(g);
  vec2 f = fract(g);
  float h = hash12(id + seed);
  if (h >= prob) return 0.0;
  vec2 c = vec2(hash12(id + seed + 17.3), hash12(id + seed + 43.7));
  c = 0.5 + (c - 0.5) * 0.72;
  float rad = rmin + rvar * hash12(id + seed + 71.1);
  float d = length(f - c);
  float core = smoothstep(rad, rad * 0.08, d);
  float halo = exp(-d * d / (rad * rad * 0.9 + 1e-5)) * 0.22;
  return core + halo;
}

void main() {
  // 平面坐标 (kpc)：x 与世界 x 同向，y 与世界 z 同向（盘面绕 X 轴 +90°，映射见 GalaxyScene）
  vec2 p = (vUv * 2.0 - 1.0) * RT;
  float r = length(p);
  float phi = atan(p.y, p.x);
  if (r > RT) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

  // ───────── 共享噪声场（全图只算一次）─────────
  float nLow = fbm5(p * 0.70 + vec2(4.1, -3.7));
  float nMid = fbm4(p * 2.35 + vec2(-9.2, 6.3));
  float nHi = 0.5 + 0.5 * fbm3(p * 7.8 + vec2(2.7, 11.4));
  float rid = ridge3(p * 2.9 + vec2(-4.8, -8.1));

  vec3 light = vec3(0.0);
  float armBroad = 0.0;
  float dust = 0.0;

  // ───────── 1. 很淡的指数盘底光（被噪声切成弥散团块，不是均匀灰雾）─────────
  float diskEnv = 1.0 - smoothstep(8.5, 15.5, r);
  float dI = (exp(-r / 2.8) * 0.026 + exp(-r / 5.8) * 0.0040) * diskEnv;
  dI *= smoothstep(0.6, 2.8, r) * 0.8 + 0.2;           // 中心让位给棒/核球
  float cloudPatch = smoothstep(0.30, 0.78, nLow * 0.55 + nMid * 0.45) * 0.9 + 0.08;
  dI *= cloudPatch * (0.72 + 0.55 * rid);
  dI = max(dI, 0.0);
  vec3 dCol = mix(vec3(1.00, 0.76, 0.48), vec3(0.62, 0.74, 1.0), smoothstep(1.0, 4.5, r));
  dCol = mix(dCol, vec3(0.38, 0.58, 1.0), smoothstep(4.5, 8.5, r));
  dCol *= 0.80 + 0.44 * (nMid - 0.45);
  light += dCol * dI;

  // ───────── 2. 旋臂（逐臂解析对数螺线 + 分段 + 星团 + 尘埃）─────────
${buildArmGlsl()}

  // 旋臂之间的弥散星场（很弱，仅托底）
  float diffuse = diskEnv * exp(-r / 4.0) * (0.0010 + 0.004 * nMid + 0.003 * rid) * (0.4 + 0.6 * armBroad);
  light += vec3(0.70, 0.79, 1.0) * diffuse;

  // ───────── 3. 中央棒 + 核球（暖橙；斜置长条 + 花生两瓣 + 中心紧致核）─────────
  const float BAR_ANG = -1.1344641; // -65°
  float cb = cos(BAR_ANG), sb = sin(BAR_ANG);
  vec2 bp = vec2(p.x * cb + p.y * sb, -p.x * sb + p.y * cb);
  float brA = length(vec2(bp.x / 2.9, bp.y / 0.90));
  float brB = length(vec2(bp.x / 2.0, bp.y / 0.78));
  float bDen = 0.46 * exp(-brA * brA * 1.9) + 0.34 * exp(-brB * brB * 3.2) + 0.30 * exp(-r * r * 6.5);
  // 盒状/花生状核球：沿棒方向的两个端点略鼓
  float lobes = exp(-pow((abs(bp.x) - 1.15) / 0.68, 2.0)) * exp(-pow(bp.y / 0.46, 2.0));
  bDen += 0.13 * lobes;
  // 核球星族斑驳：多个频率叠加，让核球看起来由星团组成而非平滑渐变
  float bulgeTex = 0.55 + 0.62 * nMid + 0.45 * (nHi - 0.5) + 0.32 * rid;
  bDen *= clamp(bulgeTex, 0.28, 1.75);
  // 核球内部暗尘埃丝（棒的前后缘）
  float cDust = exp(-pow((abs(bp.y) - 0.26) / 0.22, 2.0)) * smoothstep(2.6, 0.4, abs(bp.x)) * (0.25 + 0.75 * rid);
  vec3 bCol = mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.80, 0.48), smoothstep(2.1, 0.0, brA));
  light += bCol * bDen * (1.25 * (1.0 - 0.78 * cDust));
  // 紧致核：亮金白，密度高但会被色调映射压实，不钳成纯白
  light += vec3(1.0, 0.88, 0.66) * exp(-r * r * 24.0) * 1.25;
  // 细小星点颗粒（核球里的亮星）
  light += vec3(1.0, 0.80, 0.56) * spots(p, 0.16, 7.7, 0.34, 0.10, 0.12) * exp(-brA * brA * 1.8) * 0.35;

  // ───────── 4. 盘内散落尘埃云（旋臂外的暗云块）─────────
  float dPatch = smoothstep(0.54, 0.78, nMid * 0.62 + nLow * 0.38) * smoothstep(1.2, 3.2, r) * exp(-r / 6.0) * (0.35 + 0.75 * rid);
  dust += dPatch * 0.95;

  // ───────── 5. 盘面散落的亮点恒星与星团（臂外稀疏，臂上另有更亮的在臂分支里）─────────
  float fieldStars = spots(p, 0.085, 91.0, 0.34, 0.12, 0.18);
  light += vec3(0.66, 0.78, 1.0) * fieldStars * smoothstep(0.6, 2.0, r) * (0.16 + 0.60 * armBroad) * exp(-r / 7.0) * 0.40;

  // ───────── 6. 尘埃吸收（蓝光吸收强于红光 → 暗红棕尘埃带）─────────
  dust = clamp(dust, 0.0, 3.4);
  vec3 extinct = exp(-dust * vec3(1.6, 2.35, 3.1));
  light *= extinct;

  // ───────── 7. 暗弱银晕 + 外缘自然淡出 ─────────
  float halo = (exp(-r / 2.6) * 0.55 + exp(-r / 5.5) * 0.25) * (0.75 + 0.5 * nLow);
  light += vec3(0.70, 0.72, 0.95) * halo * 0.006;
  // 极小比例的球状星团微点
  float glob = spots(p, 0.50, 53.0, 0.16, 0.03, 0.045) * exp(-r / 8.0);
  light += vec3(1.0, 0.88, 0.72) * glob * 0.085;

  // 边缘平滑淡出到零（在方形贴图半径之前淡完，不出现圆形/方形切线）
  float edge = 1.0 - smoothstep(10.5, 16.5, r);
  light *= edge;

  // ───────── 8. 曝光 / 色调映射 / sRGB / 抖动 ─────────
  vec3 c = light * 2.15;
  c = 1.0 - exp(-c);                        // 指数色调映射：压住中心高光，保留暖色层次
  c = pow(max(c, 0.0), vec3(1.42));         // 提升对比：暗部更黑、亮部更透
  c = clamp(c * 1.06, 0.0, 1.0);
  c = pow(c, vec3(1.0 / 2.2));              // sRGB 编码
  float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(c + dither, 0.0, 1.0), 1.0);
}
`;

const GALAXY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** 在片元着色器里生成银河系纹理（一次性烘焙到 render target）。 */
export function bakeGalaxyTexture(renderer: WebGLRenderer, size = 2048): BakedGalaxyTexture {
  const target = new WebGLRenderTarget(size, size, {
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
    type: UnsignedByteType,
  });
  target.texture.colorSpace = SRGBColorSpace;
  target.texture.name = 'galaxy-procedural-bake';

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const material = new ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: buildBakeUniforms(),
    vertexShader: GALAXY_VERT,
    fragmentShader: GALAXY_FRAG,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);

  const prevTarget = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(prevTarget);

  quad.geometry.dispose();
  material.dispose();

  return {
    texture: target.texture,
    size,
    dispose: () => target.dispose(),
  };
}

export const galaxyShaderSource = { fragment: GALAXY_FRAG, vertex: GALAXY_VERT };
