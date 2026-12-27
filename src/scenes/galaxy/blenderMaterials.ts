/** 科学建模资产（Blender GLB）对应的物理/窄带自发光材质库。
 *
 *  色彩与混合约定（与区域背景球 `regionHaze.ts` 的直出显示 sRGB 管线严格一致）：
 *  - `regionHaze.ts` 的天穹球直接 `gl_FragColor = vec4(col * 0.5, 1.0)` 输出显示 sRGB，不做二次伽马转换。
 *  - 因此本文件所有材质直接计算并输出 **显示 sRGB [0..1]**，一律不写 `colorspace_fragment` / `tonemapping_fragment`，
 *    杜绝把 `[1, 0.14, 0.24]` 的玫瑰红误当线性值再开 1/2.2 次方导致的全员泛粉、泛奶油色问题。
 *  - 自发光辐射使用 `EMISSIVE_BLEND`（RGB: ONE + ONE 相加，Alpha: ZERO*src + ONE*dst 保持不变），
 *    输出 `gl_FragColor = vec4(radianceRGB, 1.0)`，既不稀释深空背景黑度，也不会在多层叠加边界留下黑色烟圈。
 *  - 暗尘埃吸收使用 `OCCLUDE_BLEND`（`SRC_ALPHA, ONE_MINUS_SRC_ALPHA` 覆盖混合，alpha 以 ONE, ONE_MINUS_SRC_ALPHA 累积），
 *    实心三维尘埃柱/分子云核与 Homunculus 外壳使用 `depthWrite: true` 正确遮挡后方辉光，避免“透视内胆”重影。
 */

import {
  BackSide, Color, DoubleSide, FrontSide, MeshBasicMaterial,
  CustomBlending, SrcAlphaFactor, OneFactor, OneMinusSrcAlphaFactor, ZeroFactor,
  ShaderMaterial, Vector3, type Material, type ShaderMaterialParameters, type Texture,
} from 'three';
import { getVolumeNoise3DTexture } from './volumeNoise3D';

function makeShaderMaterial(params: ShaderMaterialParameters): ShaderMaterial {
  params.uniforms = {
    uNoise3D: { value: getVolumeNoise3DTexture() },
    ...(params.uniforms ?? {}),
  };
  return new ShaderMaterial(params);
}

const EMISSIVE_BLEND = {
  transparent: true,
  depthWrite: false,
  premultipliedAlpha: true,
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneFactor,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
} as const;

// Shader writes non-premultiplied display colour `gl_FragColor = vec4(body, alpha)`.
// RGB blend = SRC_ALPHA * body + (1 - SRC_ALPHA) * dst (standard over);
// Alpha blend = ONE * srcAlpha + (1 - SRC_ALPHA) * dstAlpha -> premultiplied-equivalent coverage accumulation,
// which keeps renderer canvas alpha and colour consistent with regionHaze's alpha=1 sky sphere.
const OCCLUDE_BLEND = {
  transparent: true,
  depthWrite: false,
  premultipliedAlpha: false,
  blending: CustomBlending,
  blendSrc: SrcAlphaFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: OneMinusSrcAlphaFactor,
} as const;

const OCCLUDE_DEPTH_BLEND = { ...OCCLUDE_BLEND, depthWrite: true } as const;

const GLSL_NOISE = /* glsl */ `
uniform highp sampler3D uNoise3D;
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 p) {
  return texture(uNoise3D, p * 0.125).g;
}
float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.03 + vec3(17.1, 31.7, 11.3);
    a *= 0.5;
  }
  return v;
}
float ridged3(vec3 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);
    v += n * n * a;
    p = p * 2.17 + vec3(9.2, 13.4, 5.7);
    a *= 0.5;
  }
  return v;
}
// Astronomical B-V / spectral-type sequence directly in display sRGB (matches science_catalog.py anchors).
vec3 starHue(float tK) {
  float t = clamp(tK, 2200.0, 40000.0);
  vec3 s = vec3(1.0, 0.37, 0.095);
  if (t < 2800.0) s = mix(vec3(1.0, 0.28, 0.06), vec3(1.0, 0.32, 0.075), (t - 2200.0) / 600.0);
  else if (t < 3250.0) s = mix(vec3(1.0, 0.32, 0.075), vec3(1.0, 0.37, 0.095), (t - 2800.0) / 450.0);
  else if (t < 3550.0) s = mix(vec3(1.0, 0.37, 0.095), vec3(1.0, 0.415, 0.115), (t - 3250.0) / 300.0);
  else if (t < 3800.0) s = mix(vec3(1.0, 0.415, 0.115), vec3(1.0, 0.49, 0.165), (t - 3550.0) / 250.0);
  else if (t < 4100.0) s = mix(vec3(1.0, 0.557, 0.243), vec3(1.0, 0.706, 0.431), (t - 3800.0) / 300.0);
  else if (t < 4450.0) s = mix(vec3(1.0, 0.706, 0.431), vec3(1.0, 0.753, 0.486), (t - 4100.0) / 350.0);
  else if (t < 4800.0) s = mix(vec3(1.0, 0.753, 0.486), vec3(1.0, 0.800, 0.557), (t - 4450.0) / 350.0);
  else if (t < 5200.0) s = mix(vec3(1.0, 0.800, 0.557), vec3(1.0, 0.855, 0.659), (t - 4800.0) / 400.0);
  else if (t < 5777.0) s = mix(vec3(1.0, 0.855, 0.659), vec3(1.0, 0.933, 0.839), (t - 5200.0) / 577.0);
  else if (t < 6500.0) s = mix(vec3(1.0, 0.933, 0.839), vec3(1.0, 0.965, 0.925), (t - 5777.0) / 723.0);
  else if (t < 7500.0) s = mix(vec3(1.0, 0.965, 0.925), vec3(0.973, 0.961, 1.0), (t - 6500.0) / 1000.0);
  else if (t < 9500.0) s = mix(vec3(0.973, 0.961, 1.0), vec3(0.808, 0.855, 1.0), (t - 7500.0) / 2000.0);
  else if (t < 12000.0) s = mix(vec3(0.808, 0.855, 1.0), vec3(0.722, 0.792, 1.0), (t - 9500.0) / 2500.0);
  else if (t < 16000.0) s = mix(vec3(0.722, 0.792, 1.0), vec3(0.682, 0.761, 1.0), (t - 12000.0) / 4000.0);
  else if (t < 25000.0) s = mix(vec3(0.682, 0.761, 1.0), vec3(0.635, 0.722, 1.0), (t - 16000.0) / 9000.0);
  else s = mix(vec3(0.635, 0.722, 1.0), vec3(0.604, 0.690, 1.0), clamp((t - 25000.0) / 15000.0, 0.0, 1.0));
  return s;
}
// Photographic stellar brightness response in display sRGB: keeps cool stars rich orange/amber, hot stars blue-white.
vec3 starDisplay(float tK, float radiance) {
  vec3 hue = starHue(tK);
  float lum = 1.0 - exp(-max(radiance, 0.0) * 1.95);
  float whiteMix = clamp((radiance - 1.65) * 0.12, 0.0, 0.16) * smoothstep(8500.0, 15000.0, tK);
  vec3 c = mix(hue, vec3(1.0, 0.99, 0.97), whiteMix);
  float coreGlow = max(0.0, lum - 0.94) * 1.6 * smoothstep(6800.0, 11000.0, tK);
  return clamp(mix(c, vec3(1.0), coreGlow) * clamp(0.12 + 0.96 * lum, 0.0, 1.0), 0.0, 1.0);
}
vec3 paletteHue(vec3 c) {
  return c / max(max(c.r, max(c.g, c.b)), 1e-4);
}
vec3 narrowbandSat(vec3 c, float strength) {
  c = max(c, vec3(0.0));
  float m = max(max(c.r, max(c.g, c.b)), 1e-5);
  vec3 u = c / m;
  vec3 b = pow(u, vec3(1.0 + strength));
  b /= max(max(b.r, max(b.g, b.b)), 1e-5);
  return b;
}
float emissionShoulder(float x) {
  return (1.0 - exp(-max(x, 0.0) * 1.45)) * 0.94;
}
`;

const MESH_VERT = /* glsl */ `
attribute float aHeat;
varying vec3 vNormalV;
varying vec3 vViewDir;
varying vec3 vLocal;
varying vec3 vWorldPos;
varying float vHeat;
void main() {
  vHeat = aHeat;
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vec4 mv = viewMatrix * wp;
  vNormalV = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

function num(extras: Record<string, unknown>, key: string, fallback: number): number {
  const v = extras[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function vec3From(extras: Record<string, unknown>, key: string, fallback: [number, number, number]): Vector3 {
  const v = extras[key];
  if (Array.isArray(v) && v.length >= 3) return new Vector3(Number(v[0]), Number(v[1]), Number(v[2]));
  return new Vector3(fallback[0], fallback[1], fallback[2]);
}

export interface StarSurfaceOptions {
  temp: number;
  seed: number;
  mottle: number;
  cells: number;
  nonradial: number;
  pulsationKind: number;
  tempWarm: number;
  tempCool: number;
  isSun?: boolean;
  isConvectiveGiant?: boolean;
  solarTexture?: Texture | null;
}

export function makePhotosphereMaterial(opts: StarSurfaceOptions): ShaderMaterial {
  const isSun = !!opts.isSun;
  const hasCells = opts.cells > 0;
  const cellScale = hasCells ? Math.max(2.4, Math.cbrt(opts.cells) * 0.58) : (isSun ? 42 : 38);
  const limbExp = isSun ? 0.52 : opts.temp < 4200 ? 0.72 : opts.temp < 6500 ? 0.62 : 0.55;
  return makeShaderMaterial({
    uniforms: {
      uTemp: { value: opts.temp },
      uTime: { value: 0 },
      uSpin: { value: 0 },
      uSpinAxis: { value: new Vector3(0, 1, 0) },
      uSeed: { value: opts.seed },
      uMottle: { value: opts.mottle },
      uCellScale: { value: cellScale },
      uHasCells: { value: hasCells ? 1.0 : 0.0 },
      uLimbExp: { value: limbExp },
      uIsSun: { value: isSun ? 1.0 : 0.0 },
      uIsGiant: { value: opts.isConvectiveGiant ? 1.0 : 0.0 },
      uExposure: { value: 1.0 },
      uEclipse: { value: 1.0 },
      uPulsKind: { value: opts.pulsationKind },
      uPulsPhase: { value: 0.5 },
      uTempWarm: { value: opts.tempWarm },
      uTempCool: { value: opts.tempCool },
      uNonRadial: { value: opts.nonradial },
      uSolarMap: { value: opts.solarTexture ?? null },
      uHasSolarMap: { value: opts.solarTexture ? 1.0 : 0.0 },
    },
    vertexShader: MESH_VERT,
    transparent: false,
    depthWrite: true,
    depthTest: true,
    fragmentShader: /* glsl */ `
      uniform float uTemp, uTime, uSeed, uMottle, uCellScale, uHasCells, uLimbExp, uSpin;
      uniform vec3 uSpinAxis;
      uniform float uIsSun, uIsGiant, uExposure, uEclipse, uPulsKind, uPulsPhase;
      uniform float uTempWarm, uTempCool, uNonRadial, uHasSolarMap;
      uniform sampler2D uSolarMap;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        vec3 sAx = normalize(uSpinAxis);
        float csA = cos(-uSpin), snA = sin(-uSpin);
        vec3 pLocal = vLocal;
        vec3 rotL = pLocal * csA + cross(sAx, pLocal) * snA + sAx * dot(sAx, pLocal) * (1.0 - csA);
        vec3 p = normalize(rotL);
        float mu = max(dot(normalize(vNormalV), normalize(vViewDir)), 0.0);
        float hRatio = vHeat > 0.05 ? vHeat : 1.0;
        vec3 flow = vec3(uSeed * 3.1, uSeed * 1.7 + uTime * 0.008, uSeed * 2.3 + uTime * 0.005);

        if (uIsSun > 0.5) {
          // Solar photosphere: golden-white granulation continuum + texture modulation + crisp umbra/penumbra sunspots.
          float lonUv = atan(p.z, p.x) / 6.2831853 + 0.5;
          float latUv = asin(clamp(p.y, -1.0, 1.0)) / 3.14159265 + 0.5;
          vec3 texLin = uHasSolarMap > 0.5 ? texture2D(uSolarMap, vec2(lonUv, latUv)).rgb : vec3(0.8, 0.45, 0.1);
          vec3 texSrgb = pow(max(texLin, vec3(0.0)), vec3(1.0 / 2.2));
          float gran = fbm3(p * 52.0 + flow);
          float meso = fbm3(p * 17.0 + flow * 0.6);
          float granBright = 0.86 + 0.26 * gran + 0.14 * meso;
          vec3 baseSun = mix(vec3(1.0, 0.78, 0.30), vec3(1.0, 0.93, 0.70), clamp(gran * 0.8 + meso * 0.3, 0.0, 1.0));
          baseSun = mix(baseSun, texSrgb * vec3(1.08, 1.25, 1.35), 0.28);
          float sunLimb = 0.36 + 0.64 * pow(mu, 0.52);
          float dip = clamp((1.0 - hRatio) / 0.58, 0.0, 1.2);
          float umbra = smoothstep(0.40, 0.82, dip);
          float penumbra = smoothstep(0.04, 0.40, dip) * (1.0 - umbra);
          vec3 col = baseSun * sunLimb * granBright;
          col *= (1.0 - penumbra * 0.54);
          col = mix(col, vec3(0.13, 0.040, 0.014) * (0.5 + 0.5 * mu), umbra * 0.96);
          gl_FragColor = vec4(clamp(col * uExposure * uEclipse, 0.0, 1.0), 1.0);
          return;
        }

        float limb = mix(0.46, 1.0, pow(mu, uLimbExp * 0.78));
        float limbCool = 1.0 - (1.0 - pow(mu, 0.7)) * (uTemp < 4200.0 ? 0.06 : 0.04);
        float tLocal = uTemp * hRatio;
        if (uPulsKind > 0.5 && uPulsKind < 3.5) {
          float tp = mix(uTempCool, uTempWarm, uPulsPhase);
          tLocal = mix(tLocal, tp * mix(1.0, hRatio, 0.35), 0.92);
        }

        float brightMod = 1.0;
        if (uHasCells > 0.5) {
          // Smooth domain-warped FBM supergranulation (no polygonal Voronoi cracks).
          vec3 warp = vec3(fbm3(p * uCellScale * 0.8 + uSeed), fbm3(p * uCellScale * 0.8 + uSeed + 7.3), fbm3(p * uCellScale * 0.8 + uSeed + 13.7)) - 0.5;
          float cellPatch = fbm3(p * uCellScale * 1.25 + warp * 2.4 + flow);
          float sub = fbm3(p * uCellScale * 4.0 + warp * 1.3 + flow * 1.6);
          float fine = noise3(p * uCellScale * 10.0 + warp * 2.0);
          float hotSpot = max(0.0, hRatio - 1.06);
          float dTemp = (cellPatch - 0.5) * uTemp * 0.20 + (sub - 0.5) * uTemp * 0.09 + (fine - 0.5) * uTemp * 0.035 + hotSpot * uTemp * 0.30;
          float mScale = clamp(uMottle * 4.2, 0.85, 1.85);
          tLocal = uTemp * mix(1.0, hRatio, 0.48) + dTemp * mScale * 0.95;
          brightMod = 0.88 + (cellPatch - 0.45) * 0.62 + (sub - 0.5) * 0.28 + (hRatio - 1.0) * 0.85 + hotSpot * 0.30;
        } else {
          float gran = fbm3(p * uCellScale + flow);
          float superg = fbm3(p * (uCellScale * 0.22) + flow * 0.4 + 4.7);
          tLocal += (gran - 0.5) * uTemp * uMottle * 0.12 + (superg - 0.5) * uTemp * uMottle * 0.08;
          brightMod = 1.0 + (gran - 0.5) * uMottle * 0.32 + (superg - 0.5) * uMottle * 0.20;
        }

        if (uNonRadial > 0.5) {
          float lat = asin(clamp(p.y, -1.0, 1.0));
          float lon = atan(p.z, p.x);
          float wave = sin(lat * 10.0 + uTime * 3.0) * cos(lon * 5.0 - uTime * 2.1) * 0.016
                     + sin(lat * 6.0 - uTime * 2.0 + lon * 3.0) * 0.012;
          tLocal *= 1.0 + wave;
          brightMod *= 1.0 + wave * 2.0;
        }
        if (uPulsKind > 4.5) {
          float fl = pow(max(0.0, sin(uTime * 1.9) * 0.6 + sin(uTime * 4.7) * 0.4 - 0.35) / 0.65, 8.0);
          tLocal += fl * 9000.0;
          brightMod += fl * 1.1;
        }

        float radiance = limb * brightMod * uExposure * uEclipse * 1.28;
        gl_FragColor = vec4(starDisplay(tLocal * limbCool, radiance), 1.0);
      }
    `,
  });
}

interface GasOptions {
  color: Vector3;
  color2: Vector3;
  opacity: number;
  seed: number;
  mode: number; // 0 shell, 1 soft volume, 2 filament, 3 clump, 4 pillar rim, 5 jet, 6 proplyd, 7 wr clump, 8 wr web
  rimGlow: number;
  satBoost?: number;
}

function makeGasMaterial(o: GasOptions): ShaderMaterial {
  const isTubeLike = o.mode >= 2 && o.mode < 7;
  const satBoost = o.satBoost ?? 0.22;
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: o.color },
      uColor2: { value: o.color2.clone().lerp(o.color, 0.3) },
      uOpacity: { value: o.opacity },
      uSeed: { value: o.seed },
      uTime: { value: 0 },
      uMode: { value: o.mode },
      uRimGlow: { value: o.rimGlow },
      uSatBoost: { value: satBoost },
    },
    vertexShader: MESH_VERT,
    side: isTubeLike ? FrontSide : DoubleSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uColor2;
      uniform float uOpacity, uSeed, uTime, uMode, uRimGlow, uSatBoost;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        vec3 p = vLocal;
        float mu = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float fres = pow(clamp(1.0 - mu, 0.0, 1.0), 1.6);
        float big = fbm3(p * 4.4 + vec3(uSeed * 1.3, uSeed * 0.7 + uTime * 0.01, uSeed * 2.1));
        float fil = ridged3(p * 12.5 + vec3(uSeed * 2.7, uSeed * 1.9, uTime * 0.008));
        float filFine = ridged3(p * 29.0 + vec3(uSeed * 1.7, 0.0, uSeed));
        float fine = noise3(p * 44.0 + uSeed);
        float heat = clamp(vHeat, 0.0, 1.5);
        float tMix = 0.0;
        float inten = 0.0;

        if (uMode < 0.5) {
          // PDR / ionisation-front shell: lacy emission filaments, smoothly fading outer silhouette (no bubble ring)
          float web = smoothstep(0.34, 0.90, fil) * 0.52 + smoothstep(0.48, 0.90, filFine) * 0.26;
          float bodyFill = 0.22 + 0.26 * uRimGlow;
          float shellPath = mix(bodyFill, 1.0, pow(mu, 0.85) * (1.0 - uRimGlow * 0.2) + fres * 0.20);
          shellPath *= smoothstep(0.0, 0.32, mu);
          float patchMask = smoothstep(0.18, 0.82, big + 0.18);
          inten = shellPath * (0.34 + 0.95 * web) * (0.50 + 0.65 * patchMask) * uOpacity;
          tMix = clamp(web * 0.45 + heat * 0.2 - 0.10, 0.0, 1.0);
        } else if (uMode < 1.5) {
          // Soft extended volume: filamentary dust-lane texture inside a feathered path length so overlapping
          // ellipsoids merge into textured nebulosity rather than flat pastel balloons.
          float fall = pow(smoothstep(0.0, 0.90, mu), 1.55);
          vec3 wp = p * 7.5 + vec3(big * 2.6, -big * 2.2, uSeed);
          float wispA = ridged3(wp);
          float wispB = ridged3(p * 17.0 + vec3(uSeed * 3.1, 0.0, big * 4.0));
          float patchK = smoothstep(0.30, 0.78, big + 0.10 * (fil - 0.5));
          float clouds = (0.16 + 0.95 * pow(wispA, 2.2) + 0.35 * wispB) * (0.35 + 0.95 * patchK);
          // Prevent over-saturation when many ellipsoids overlap: soft compress before radiance sum
          inten = (1.0 - exp(-fall * clouds * uOpacity * 2.2)) * 0.82;
          tMix = clamp(big * 1.4 - 0.35 + (wispA - 0.55) * 0.55 + (heat - 0.65) * 0.25, 0.0, 1.0);
        } else if (uMode < 2.5) {
          float core = pow(mu, 1.35);
          inten = (0.25 + 0.75 * core) * (0.42 + 0.85 * fil) * uOpacity;
          tMix = clamp(heat * 0.4 + fine * 0.25, 0.0, 1.0);
        } else if (uMode < 3.5) {
          float core = pow(mu, 1.15);
          inten = core * (0.30 + 1.05 * fil) * (0.55 + 0.7 * big) * uOpacity;
          tMix = clamp(core * 0.45 + fil * 0.35 - 0.12, 0.0, 1.0);
        } else if (uMode < 4.5) {
          // Evaporative pillar rims: warm golden sheath concentrated toward tips (vHeat = normalised height)
          float rimBand = (fres * 0.75 + 0.08) * (0.10 + 0.95 * heat * heat) + heat * heat * 0.22;
          inten = rimBand * (0.35 + 0.85 * fil) * uOpacity;
          tMix = clamp(heat * 1.05, 0.0, 1.0);
        } else if (uMode < 5.5) {
          float core = pow(mu, 1.7);
          float beads = 0.55 + 0.45 * sin(p.x * 38.0 + p.y * 35.0 + p.z * 39.0 - uTime * 3.5);
          inten = (0.18 + 0.82 * core) * beads * (0.35 + 0.85 * max(heat, 0.35)) * uOpacity;
          tMix = clamp(heat * core, 0.0, 1.0);
        } else if (uMode < 6.5) {
          float core = pow(mu, 1.25);
          inten = core * (0.45 + 0.7 * fil) * uOpacity;
          tMix = clamp(core * 0.65, 0.0, 1.0);
        } else if (uMode < 7.5) {
          // WR 124 dense clods: fiery coral-red nodules with eroded edges; overlapping clumps saturate toward orange, never grey
          float erode = ridged3(p * 20.0 + uSeed) * 0.72 + noise3(p * 50.0) * 0.28;
          float keep = smoothstep(0.22, 0.68, erode);
          float body = pow(mu, 0.85);
          float mixK = clamp((1.0 - body) * 0.72 + (1.0 - heat) * 0.28 + fil * 0.22 - 0.12, 0.0, 1.0);
          vec3 col = mix(mix(uColor, uColor2, mixK), paletteHue(mix(uColor, uColor2, mixK)), 0.45);
          col = narrowbandSat(col, 0.18);
          float v = keep * pow(mu, 0.65) * uOpacity * 0.62;
          float hotCore = smoothstep(0.52, 1.15, v);
          col = mix(col, vec3(0.95, 0.30, 0.05), hotCore * 0.22);
          gl_FragColor = vec4(col * clamp(v, 0.0, 1.0), 1.0);
          return;
        } else {
          float web = ridged3(p * 14.0 + uSeed);
          float holes = smoothstep(0.42, 0.76, web);
          inten = holes * mix(0.12, 0.85, fres) * uOpacity;
          tMix = clamp(heat * 0.4 + holes * 0.35, 0.0, 1.0);
        }

        vec3 base = paletteHue(mix(uColor, uColor2, tMix));
        base = narrowbandSat(base, uSatBoost + 0.10);
        float v = emissionShoulder(inten * 1.35);
        if (v < 0.003) discard;
        gl_FragColor = vec4(base * v, 1.0);
      }
    `,
  });
}

function makeDarkDustMaterial(extras: Record<string, unknown>): ShaderMaterial {
  const sheet = num(extras, 'sheet', 0) > 0.5;
  const core = num(extras, 'core', 0) > 0.5;
  const pillar = num(extras, 'pillar', 0) > 0.5;
  const denseBok = num(extras, 'dense_bok', 0) > 0.5;
  const writeDepth = pillar || denseBok;
  const opacity = num(extras, 'opacity', 0.85);
  const blend = writeDepth ? OCCLUDE_DEPTH_BLEND : OCCLUDE_BLEND;
  return makeShaderMaterial({
    uniforms: {
      uOpacity: { value: opacity },
      uSeed: { value: num(extras, 'seed', 1) },
      uSheet: { value: sheet ? 1 : 0 },
      uCore: { value: core ? 1 : 0 },
      uPillar: { value: pillar ? 1 : 0 },
      uDenseBok: { value: denseBok ? 1 : 0 },
      uWriteDepth: { value: writeDepth ? 1 : 0 },
      uNasa: { value: num(extras, 'nasa', 0) },
    },
    vertexShader: MESH_VERT,
    side: sheet ? DoubleSide : FrontSide,
    ...blend,
    fragmentShader: /* glsl */ `
      uniform float uOpacity, uSeed, uSheet, uCore, uPillar, uDenseBok, uWriteDepth, uNasa;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        vec3 p = vLocal + vec3(uSeed * 0.71, uSeed * 0.37, uSeed * 1.13);
        vec3 N = normalize(vNormalV);
        vec3 V = normalize(vViewDir);
        float mu = abs(dot(N, V));
        float n = fbm3(p * 15.0) * 0.62 + noise3(p * 37.0) * 0.38;
        float r = ridged3(p * 22.0);
        vec3 body = vec3(0.008, 0.005, 0.008);

        if (uSheet > 0.5) {
          float crossT = clamp(vHeat, 0.0, 1.0);
          // Soft fractal dust lane: feathered cross-ribbon profile, ragged edges, warm extinction rather than ink strokes
          float crossFrac = mix(0.62, 1.0, gl_FrontFacing ? 1.0 : 0.42);
          float profile = pow(max(0.0, 1.0 - crossT * 0.95), 3.2);
          float clump = smoothstep(0.22, 0.78, fbm3(p * 10.0) * 0.68 + r * 0.42);
          float edgeErode = smoothstep(0.92, 0.28, crossT + (n - 0.5) * 0.52 + (r - 0.5) * 0.25);
          float tau = uOpacity * profile * (0.28 + 2.4 * clump) * 1.4 * edgeErode * crossFrac;
          float alpha = clamp((1.0 - exp(-tau)) * 0.94, 0.0, 0.78);
          if (alpha < 0.018) discard;
          gl_FragColor = vec4(vec3(0.020, 0.011, 0.013), alpha);
          return;
        }
        if (uCore > 0.5 || uPillar > 0.5 || uDenseBok > 0.5) {
          float noiseAmp = mix(mix(0.42, 0.24, uCore), 0.42, uWriteDepth);
          noiseAmp = mix(noiseAmp, 0.12, uNasa);
          float cover = pow(mu, mix(0.46, 0.22, uNasa)) * uOpacity + (n - 0.5) * noiseAmp - (1.0 - uOpacity) * 0.35;
          float alpha;
          if (uWriteDepth > 0.5) {
            float thr = mix(uDenseBok > 0.5 ? 0.22 : 0.15, 0.06, uNasa);
            if (cover < thr) discard;
            alpha = smoothstep(thr, thr + 0.10, cover) * 0.99;
          } else {
            alpha = clamp((cover - 0.20) * 1.35, 0.0, 0.92);
            if (alpha < 0.015) discard;
          }
          // Mottled dusty brown-blue interior on NASA pillars (JWST/HST dust scattering variations)
          float dustVar = fbm3(p * 8.5 + vec3(3.1, 7.2, 1.4)) * 0.7 + r * 0.3;
          vec3 pillarCol = body + vec3(0.030, 0.022, 0.026) * smoothstep(0.42, 0.85, dustVar) * uPillar;
          pillarCol = mix(pillarCol, vec3(0.055, 0.034, 0.022), uPillar * smoothstep(0.62, 0.90, dustVar) * 0.7);
          float sunlit = max(0.0, dot(N, normalize(vec3(-0.6, 0.8, 0.4))));
          pillarCol += vec3(0.045, 0.060, 0.090) * uPillar * sunlit * (0.4 + 0.6 * smoothstep(0.3, 0.9, vHeat));
          gl_FragColor = vec4(pillarCol, alpha);
          return;
        }
        float wisp = smoothstep(0.26, 0.80, n);
        float alpha = min(0.44, uOpacity * pow(mu, 1.25) * (0.12 + 1.15 * wisp));
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(vec3(0.026, 0.014, 0.014), alpha);
      }
    `,
  });
}

function makePillarRimMaterial(extras: Record<string, unknown>): ShaderMaterial {
  const m = makeGasMaterial({
    color: vec3From(extras, 'color', [1.0, 0.42, 0.10]),
    color2: vec3From(extras, 'color2', [1.0, 0.72, 0.26]),
    opacity: num(extras, 'opacity', 0.38),
    seed: num(extras, 'seed', 1),
    mode: 4,
    rimGlow: 1,
    satBoost: 0.25,
  });
  m.side = FrontSide;
  return m;
}

function makeHazeMaterial(extras: Record<string, unknown>, part: string): ShaderMaterial {
  const isCorona = part === 'corona' || part === 'sun_corona';
  const isSynch = part === 'synchrotron_haze';
  const isDust = part.startsWith('dust_');
  const absorb = num(extras, 'absorb', 0);
  const isAbsorbing = isDust && absorb > 0.3 && num(extras, 'dense_dust_ir', 0) < 0.5;
  const blend = isAbsorbing ? OCCLUDE_BLEND : EMISSIVE_BLEND;
  const col1 = vec3From(extras, 'color', isSynch ? [0.16, 0.52, 1.0] : [1.0, 0.6, 0.25]);
  const col2 = vec3From(extras, 'color2', isSynch ? [0.45, 0.84, 1.0] : [1.0, 0.82, 0.45]);
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: col1 },
      uColor2: { value: col2 },
      uOpacity: { value: num(extras, 'opacity', 0.10) },
      uSeed: { value: num(extras, 'seed', 1) },
      uTime: { value: 0 },
      uDust: { value: isDust ? 1 : 0 },
      uAbsorb: { value: isAbsorbing ? 1 : 0 },
      uCorona: { value: isCorona ? 1 : 0 },
      uSynch: { value: isSynch ? 1 : 0 },
    },
    vertexShader: MESH_VERT,
    side: isDust ? DoubleSide : FrontSide,
    ...blend,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uColor2;
      uniform float uOpacity, uSeed, uTime, uDust, uAbsorb, uCorona, uSynch;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        vec3 N = normalize(vNormalV);
        vec3 V = normalize(vViewDir);
        float mu = abs(dot(N, V));
        vec3 p = normalize(vLocal + vec3(1e-4));
        float n = fbm3(vLocal * 5.2 + vec3(uSeed, uTime * 0.015, -uSeed * 0.7));
        float f = ridged3(vLocal * 11.0 + vec3(uSeed * 1.7, 0.0, uTime * 0.02));

        if (uCorona > 0.5) {
          float rimBand = smoothstep(0.95, 0.30, mu) * 0.65;
          float rays = 0.45 + 0.55 * ridged3(vec3(atan(p.z, p.x) * 7.0, asin(clamp(p.y, -1.0, 1.0)) * 5.0, uTime * 0.03));
          float inten = rimBand * rays * uOpacity * 0.65;
          if (inten < 0.002) discard;
          gl_FragColor = vec4(narrowbandSat(paletteHue(uColor), 0.35) * inten, 1.0);
          return;
        }
        if (uSynch > 0.5) {
          float chord = pow(mu, 1.45) * smoothstep(0.0, 0.55, mu);
          float swirl = 0.45 + 0.55 * f * (0.6 + 0.6 * n);
          float patchy = 0.55 + 0.45 * smoothstep(0.25, 0.75, n);
          float inten = chord * swirl * patchy * uOpacity;
          vec3 c = narrowbandSat(paletteHue(mix(uColor, uColor2, clamp(pow(mu, 1.4) * 0.7 + n * 0.3 - 0.15, 0.0, 1.0))), 0.18);
          float v = emissionShoulder(inten * 1.5);
          gl_FragColor = vec4(c * v, 1.0);
          return;
        }
        if (uDust > 0.5 && uAbsorb > 0.5) {
          float wisp = smoothstep(0.18, 0.84, n * 0.72 + f * 0.28);
          float alpha = min(0.34, uOpacity * (0.08 + 1.05 * wisp) * pow(mu, 1.35));
          if (alpha < 0.010) discard;
          gl_FragColor = vec4(vec3(0.048, 0.020, 0.016), alpha);
          return;
        }
        float fall = pow(mu, uDust > 0.5 ? 1.35 : 1.5);
        float clouds = 0.32 + 0.85 * smoothstep(0.2, 0.82, n * 0.8 + f * 0.3);
        float inten = fall * clouds * uOpacity;
        vec3 col = narrowbandSat(paletteHue(mix(uColor, uColor2, clamp(fres_u(mu) * 0.4 + n * 0.4, 0.0, 1.0))), 0.28);
        float v = emissionShoulder(inten * 1.4);
        if (v < 0.002) discard;
        gl_FragColor = vec4(col * v, 1.0);
      }
    `.replace('fres_u(mu)', 'pow(1.0 - mu, 1.3)'),
  });
}

function makeHomunculusMaterial(extras: Record<string, unknown>): ShaderMaterial {
  const ax = vec3From(extras, 'axis_x', [0.602, -0.261, 0.7547]);
  if (extras.axis_x !== undefined) {
    ax.set(num(extras, 'axis_x', 0.602), num(extras, 'axis_y', -0.261), num(extras, 'axis_z', 0.7547));
  }
  ax.normalize();
  return makeShaderMaterial({
    uniforms: {
      uAxis: { value: ax },
      uSeed: { value: num(extras, 'seed', 2.7) },
      uTime: { value: 0 },
      uOpacity: { value: num(extras, 'opacity', 0.99) },
      uHalfLen: { value: num(extras, 'half_len', 1.13) },
    },
    vertexShader: MESH_VERT,
    side: FrontSide,
    ...OCCLUDE_DEPTH_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uAxis;
      uniform float uSeed, uTime, uOpacity, uHalfLen;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        vec3 axis = normalize(uAxis);
        float sNorm = dot(vLocal, axis) / max(uHalfLen, 0.2);
        float sAlong = sNorm;
        float seMix = smoothstep(0.0, 0.08, sAlong);
        // SE lobe (closer to Earth, blue-shifted): warm terracotta-gold; NW lobe (farther, red-shifted): dusty rose-terracotta.
        vec3 seCol = vec3(0.90, 0.52, 0.24);
        vec3 nwCol = vec3(0.78, 0.24, 0.27);
        vec3 col = mix(nwCol, seCol, seMix);

        // Fine fibrous ejecta structure from centre outward (keep gentle contrast, avoid harsh cracks)
        vec3 perp = vLocal - axis * sAlong;
        float rr = length(perp);
        float ang = atan(perp.z, perp.x);
        float fine = fbm3(vLocal * 52.0 + uSeed * 2.3);
        float fib = fbm3(vec3(cos(ang) * 16.0, sin(ang) * 16.0, sAlong * 26.0) + uSeed + fine * 0.9);
        float patchM = fbm3(vLocal * 14.0 + vec3(3.1, uSeed, 1.7));
        float mott = 0.50 + 0.40 * fib + 0.42 * (fine - 0.5) + 0.56 * (patchM - 0.5);

        // Surface illumination from central binary inside the shell + soft ambient fill
        vec3 N = normalize(vNormalV);
        vec3 V = normalize(vViewDir);
        float mu = abs(dot(N, V));
        float ndl = max(0.0, dot(N, normalize(V + vec3(-0.28, 0.38, 0.0))));
        float shading = 0.28 + 0.62 * ndl + 0.22 * mu;

        // Dark equatorial dust lane at s~0 and subtle polar hole/trench darkening near tips
        float eqLane = exp(-pow(sAlong / 0.045, 2.0));
        float tipDark = smoothstep(0.88, 1.05, abs(sAlong));
        float lobeEdgeDust = eqLane * 0.62 + tipDark * 0.28;
        col *= mott * shading * (1.0 - lobeEdgeDust * 0.72);

        // White-rose central reflection skirt glow where inner cavity opens toward observer
        float waistGlow = exp(-pow(sAlong / 0.24, 2.0)) * pow(mu, 1.5);
        col = mix(col, vec3(1.0, 0.88, 0.80), waistGlow * 0.85);
        col += vec3(1.0, 0.82, 0.72) * waistGlow * 0.16;

        // Photographic filmic shoulder: highlights toward warm ivory-gold (SE) / rose (NW), never grey
        vec3 mapped = col * (1.0 - 0.18 * col);
        gl_FragColor = vec4(clamp(mapped, 0.0, 1.0), uOpacity);
      }
    `,
  });
}

function makeInnerHomunculusMaterial(extras: Record<string, unknown>): ShaderMaterial {
  const c = paletteFromExtras(extras, [1.0, 0.66, 0.32]);
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: c },
      uOpacity: { value: num(extras, 'opacity', 0.14) },
      uSeed: { value: num(extras, 'seed', 5.1) },
      uTime: { value: 0 },
    },
    vertexShader: MESH_VERT,
    side: FrontSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity, uSeed, uTime;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        float mu = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float n = fbm3(vLocal * 18.0 + uSeed);
        float v = pow(mu, 1.3) * (0.55 + 0.7 * n) * uOpacity;
        gl_FragColor = vec4(narrowbandSat(paletteHue(uColor), 0.2) * v, 1.0);
      }
    `,
  });
}

function paletteFromExtras(extras: Record<string, unknown>, fallback: [number, number, number]): Vector3 {
  const c = vec3From(extras, 'color', fallback);
  const mx = Math.max(c.x, c.y, c.z, 1e-4);
  return new Vector3(c.x / mx, c.y / mx, c.z / mx);
}

function makeSimpleGlowMaterial(color: Vector3, opacity: number, animated = 1.0): ShaderMaterial {
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: paletteFromExtras({ color: [color.x, color.y, color.z] }, [1, 0.14, 0.04]) },
      uOpacity: { value: opacity },
      uAnim: { value: animated },
      uTime: { value: 0 },
      uSeed: { value: 3.7 },
    },
    vertexShader: MESH_VERT,
    side: DoubleSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity, uAnim, uTime, uSeed;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        float mu = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float n = fbm3(vLocal * 26.0 + vec3(uSeed, uTime * 0.25 * uAnim, 0.0));
        float a = (0.30 + 0.70 * pow(mu, 1.2)) * (0.55 + 0.65 * n) * uOpacity;
        vec3 col = narrowbandSat(paletteHue(uColor), 0.32);
        gl_FragColor = vec4(col * emissionShoulder(a * 1.6), 1.0);
      }
    `,
  });
}

function makeOrbitLineMaterial(color: Vector3, opacity: number): MeshBasicMaterial {
  const c = paletteFromExtras({ color: [color.x, color.y, color.z] }, [0.5, 0.7, 1.0]);
  return new MeshBasicMaterial({
    color: new Color(c.x, c.y, c.z),
    transparent: true,
    opacity,
    depthWrite: false,
  });
}

function makeBinaryDiskMaterial(extras: Record<string, unknown>): ShaderMaterial {
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: paletteFromExtras({ color: extras.color as unknown as [number, number, number] }, [1.0, 0.58, 0.22]) },
      uColor2: { value: vec3From(extras, 'color2', [1.0, 0.92, 0.72]) },
      uOpacity: { value: num(extras, 'opacity', 0.85) },
      uTime: { value: 0 },
    },
    vertexShader: MESH_VERT,
    side: DoubleSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uColor2;
      uniform float uOpacity, uTime;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        float r = length(vLocal.xy);
        float ang = atan(vLocal.z, vLocal.x);
        float spiral = 0.5 + 0.5 * sin(ang * 2.0 + log(max(r, 0.01)) * 16.0 - uTime * 3.2);
        float n = fbm3(vec3(vLocal.xz * 28.0, uTime * 0.4));
        float mu = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float edge = smoothstep(0.10, 0.19, r) * (1.0 - smoothstep(0.24, 0.32, r));
        float bright = edge * (0.45 + 0.55 * spiral) * (0.6 + 0.7 * n) * uOpacity;
        vec3 col = mix(narrowbandSat(paletteHue(uColor), 0.15), uColor2 * 0.95, clamp((0.30 - r) * 5.0, 0.0, 0.7));
        gl_FragColor = vec4(col * emissionShoulder(bright * 1.3), 1.0);
      }
    `,
  });
}

function makeDebrisDiskMaterial(extras: Record<string, unknown>): ShaderMaterial {
  const rIn = num(extras, 'r_in', 0.66);
  const rOut = num(extras, 'r_out', 1.14);
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: paletteFromExtras(extras, [0.45, 0.52, 0.66]) },
      uOpacity: { value: num(extras, 'opacity', 0.055) },
      uRIn: { value: rIn },
      uROut: { value: rOut },
      uTime: { value: 0 },
    },
    vertexShader: MESH_VERT,
    side: DoubleSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity, uRIn, uROut, uTime;
      varying vec3 vLocal;
      ${GLSL_NOISE}
      void main() {
        float r = length(vLocal.xz);
        float midR = 0.5 * (uRIn + uROut);
        float halfW = 0.5 * (uROut - uRIn);
        float ring = exp(-pow((r - midR) / (halfW * 0.85), 2.0)) * smoothstep(uRIn - 0.08, uRIn + 0.14, r);
        float n = 0.75 + 0.45 * fbm3(vec3(vLocal.xy * 8.0, 1.7));
        float a = ring * n * uOpacity * 0.75;
        if (a < 0.0005) discard;
        gl_FragColor = vec4(uColor * a, 1.0);
      }
    `,
  });
}

function makeLightEchoMaterial(extras: Record<string, unknown>): ShaderMaterial {
  const shellR = num(extras, 'radius', 0.5);
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: paletteFromExtras(extras, [0.95, 0.80, 0.64]) },
      uOpacity: { value: num(extras, 'opacity', 0.12) },
      uRadius: { value: shellR },
      uShellIdx: { value: num(extras, 'shell_index', 0) },
      uCamLocal: { value: new Vector3(0, 0, 3) },
      uTime: { value: 0 },
    },
    vertexShader: MESH_VERT,
    side: FrontSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uCamLocal;
      uniform float uOpacity, uRadius, uShellIdx, uTime;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        vec3 p = vLocal / max(uRadius, 1e-4);
        vec3 cDir = normalize(uCamLocal + vec3(1e-5));
        // Light echoes sit on paraboloids of constant light-travel delay perpendicular to LOS.
        float z = dot(p, cDir);
        // Echo band position advances with time; each shell has phase offset so several rings appear.
        float cycle = fract(uTime * 0.045 + uShellIdx * 0.23);
        float zTarget = mix(-0.35, 0.88, cycle);
        float band = exp(-pow((z - zTarget) / 0.11, 2.0));
        float band2 = exp(-pow((z - zTarget + 0.22) / 0.075, 2.0)) * 0.55;
        float n = fbm3(p * 11.0 + vec3(uShellIdx * 7.0, 0.0, uTime * 0.01));
        float lacy = ridged3(p * 17.0 + vec3(uShellIdx * 3.0, 0.0, uTime * 0.01));
        float rho = length(p - cDir * z);
        float outerFade = (1.0 - smoothstep(0.78, 1.0, rho)) * smoothstep(0.06, 0.24, rho);
        float a = (band + band2) * outerFade * smoothstep(0.30, 0.82, n * 0.65 + lacy * 0.45) * uOpacity;
        vec3 col = mix(uColor, vec3(0.62, 0.72, 1.0), smoothstep(0.15, 0.75, rho + (n - 0.5) * 0.3) * 0.55);
        gl_FragColor = vec4(col * a, 1.0);
      }
    `,
  });
}

export function makeBlackHoleLensingMaterial(extras: Record<string, unknown>): ShaderMaterial {
  const n = vec3From(extras, 'disk_n', [-0.362, -0.622, 0.695]).normalize();
  const rs = num(extras, 'rs_local', 0.125);
  return makeShaderMaterial({
    uniforms: {
      uCamLocal: { value: new Vector3(0, 0, 2.2) },
      uDiskN: { value: n },
      uRs: { value: rs },
      uTime: { value: 0 },
      uSteps: { value: 230 },
    },
    vertexShader: MESH_VERT,
    side: BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    premultipliedAlpha: true,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    fragmentShader: /* glsl */ `
      uniform vec3 uCamLocal, uDiskN;
      uniform float uRs, uTime;
      uniform int uSteps;
      varying vec3 vLocal;

      float hash13(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.zyx + 31.32);
        return fract((p.x + p.y) * p.z);
      }
      float hnoise(vec3 p) {
        vec3 i = floor(p); vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash13(i); float n100 = hash13(i + vec3(1,0,0));
        float n010 = hash13(i + vec3(0,1,0)); float n110 = hash13(i + vec3(1,1,0));
        float n001 = hash13(i + vec3(0,0,1)); float n101 = hash13(i + vec3(1,0,1));
        float n011 = hash13(i + vec3(0,1,1)); float n111 = hash13(i + vec3(1,1,1));
        return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
                   mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
      }
      float fnoise(vec3 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 3; i++) { v += a * hnoise(p); p = p * 2.07 + vec3(3.1, 7.2, 1.9); a *= 0.5; }
        return v;
      }

      vec3 diskEmission(vec3 hp, vec3 toObs, float orderBoost) {
        float rIn = 3.0 * uRs;
        float rOut = 6.8 * uRs;
        float rho = length(hp);
        float tFrac = clamp((rho - rIn) / (rOut - rIn), 0.0, 1.0);
        vec3 radial = (hp - uDiskN * dot(hp, uDiskN)) / max(rho, 1e-5);
        vec3 tangent = normalize(cross(uDiskN, radial));
        float ang = atan(radial.z, radial.x);
        // Sheared differential Keplerian spiral turbulence: bright thin strands as in EHT eso2406a polarimetric view
        float omega = 2.4 / pow(max(rho / rIn, 0.8), 1.5);
        float shear = ang * 2.0 + log(max(rho, 0.01)) * 8.0 - uTime * omega * 2.2;
        float strand1 = pow(0.5 + 0.5 * sin(shear * 3.0 + fnoise(hp * 26.0) * 6.0), 3.0);
        float strand2 = pow(0.5 + 0.5 * sin(shear * 5.0 - uTime * omega + 1.7 + fnoise(hp * 38.0) * 3.0), 5.0) * 0.7;
        float turb = fnoise(hp * 34.0 + vec3(uTime * 0.12, 0.0, -uTime * 0.09));
        float radialProf = pow(rIn / max(rho, rIn), 1.65) * smoothstep(rIn, rIn * 1.16, rho) * (1.0 - smoothstep(rOut * 0.55, rOut, rho));

        float beta = clamp(0.50 / sqrt(max(rho / uRs - 2.0, 1.0)), 0.08, 0.56);
        float muMove = dot(tangent, toObs) * beta;
        float gammaInv = sqrt(max(0.05, 1.0 - beta * beta));
        float doppler = gammaInv / max(0.25, 1.0 - muMove);
        float beam = clamp(pow(doppler, 3.0), 0.12, 6.5);
        // Gravitational redshift dimming near horizon
        float grav = sqrt(max(0.05, 1.0 - uRs / max(rho, uRs)));

        float strands = 0.35 + 1.35 * strand1 + 0.85 * strand2 + 0.55 * turb;
        float lum = radialProf * strands * beam * grav * orderBoost;

        // Per-channel blackbody-like temperature response: cooler outer = deep orange-red, inner & beamed = golden ivory
        float heatCol = clamp(radialProf * beam * 1.45 + tFrac * -0.15 + (turb - 0.5) * 0.25, 0.0, 1.6);
        vec3 colCool = vec3(1.0, 0.26, 0.025);
        vec3 colMid = vec3(1.0, 0.52, 0.09);
        vec3 colHot = vec3(1.0, 0.80, 0.45);
        vec3 tint = mix(colCool, colMid, clamp(heatCol * 1.1, 0.0, 1.0));
        tint = mix(tint, colHot, clamp((heatCol - 0.85) * 1.1, 0.0, 1.0));
        // Receding side keeps deep red-orange instead of greying
        tint *= mix(vec3(0.86, 0.72, 0.62), vec3(1.0), clamp(beam * 0.5, 0.0, 1.0));
        return tint * lum * 2.6;
      }

      void main() {
        vec3 ro = uCamLocal;
        float r0 = length(ro);
        vec3 rd = normalize(vLocal - ro);
        vec3 roDir = ro / max(r0, 1e-4);
        vec3 rdp = rd - dot(rd, roDir) * roDir;
        float sina = length(rdp);
        vec3 e1 = roDir;
        vec3 e2 = sina > 1e-5 ? rdp / sina : normalize(cross(roDir, abs(roDir.y) < 0.9 ? vec3(0,1,0) : vec3(1,0,0)));
        float b = r0 * sina;

        float u = 1.0 / max(r0, 1e-3);
        float p = -dot(rd, e1) / max(b, 1e-4);
        float dphi = 0.026;
        float phi = 0.0;
        vec3 posPrev = ro;
        vec3 accum = vec3(0.0);
        float hits = 0.0;
        bool captured = false;
        float minR = r0;

        for (int i = 0; i < uSteps; i++) {
          float k1u = p; float k1p = -u + 1.5 * uRs * u * u;
          float u2 = u + dphi * 0.5 * k1u; float p2 = p + dphi * 0.5 * k1p;
          float k2u = p2; float k2p = -u2 + 1.5 * uRs * u2 * u2;
          float u3 = u + dphi * 0.5 * k2u; float p3 = p + dphi * 0.5 * k2p;
          float k3u = p3; float k3p = -u3 + 1.5 * uRs * u3 * u3;
          float u4 = u + dphi * k3u; float p4 = p + dphi * k3p;
          float k4u = p4; float k4p = -u4 + 1.5 * uRs * u4 * u4;
          float uNext = u + (dphi / 6.0) * (k1u + 2.0 * k2u + 2.0 * k3u + k4u);
          float pNext = p + (dphi / 6.0) * (k1p + 2.0 * k2p + 2.0 * k3p + k4p);
          phi += dphi;
          if (uNext > 1.0 / uRs || uNext < 1e-6) {
            if (uNext > 1.0 / uRs) captured = true;
            break;
          }
          float rNow = 1.0 / uNext;
          minR = min(minR, rNow);
          vec3 posNow = rNow * (cos(phi) * e1 + sin(phi) * e2);
          float s0 = dot(posPrev, uDiskN);
          float s1 = dot(posNow, uDiskN);
          if (s0 * s1 <= 0.0 && hits < 3.0) {
            float fr = abs(s0) / max(1e-8, abs(s0) + abs(s1));
            vec3 hp = mix(posPrev, posNow, fr);
            float rIn = 3.0 * uRs;
            float rOut = 6.8 * uRs;
            float rho = length(hp);
            if (rho >= rIn && rho <= rOut) {
              vec3 toObs = normalize(mix(posPrev, ro, 0.5) - hp + vec3(0.0, 0.0, 1e-5));
              // Direction from disk point back toward observer along escaping photon path
              toObs = normalize(ro - hp);
              float boost = hits < 0.5 ? 1.0 : (hits < 1.5 ? 0.55 : 0.35);
              accum += diskEmission(hp, toObs, boost);
              hits += 1.0;
            }
          }
          posPrev = posNow;
          u = uNext; p = pNext;
          if (phi > 0.4 && rNow > r0 * 1.35 && pNext < 0.0) break;
        }

        // Narrow higher-order photon ring glow just outside critical impact parameter (b_crit = 3*sqrt(3)/2 * Rs)
        float bCrit = 2.598 * uRs;
        float ringBand = exp(-pow((b - bCrit * 1.035) / (bCrit * 0.032), 2.0));
        float ringAsym = 0.65 + 0.35 * sin(atan(rd.y, rd.x) * 1.0 - 0.9);
        if (!captured) {
          accum += vec3(1.0, 0.72, 0.32) * ringBand * 0.42 * ringAsym;
        }

        // Warm EHT ring shoulder: saturate per channel gently so bright inner arc glows gold rather than white cream
        vec3 col = vec3(1.0) - exp(-accum * vec3(1.05, 0.92, 0.80));
        // Subtle wide halo scattering around bright ring (very faint warm red-orange glow)
        float halo = exp(-max(0.0, b - bCrit) * 5.5) * 0.022 * (1.0 - (captured ? 1.0 : 0.0) * 0.85);
        col += vec3(0.65, 0.14, 0.02) * halo;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `,
  });
}

function makeCrabTorusMaterial(extras: Record<string, unknown>): ShaderMaterial {
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: paletteFromExtras({ color: extras.color as unknown as [number, number, number] }, [0.22, 0.64, 1.0]) },
      uColor2: { value: vec3From(extras, 'color2', [0.58, 0.88, 1.0]) },
      uOpacity: { value: num(extras, 'opacity', 0.5) },
      uTime: { value: 0 },
      uSeed: { value: num(extras, 'seed', 4.1) },
    },
    vertexShader: MESH_VERT,
    side: FrontSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uColor2;
      uniform float uOpacity, uTime, uSeed;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        vec3 p = vLocal;
        float mu = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float flow = ridged3(p * 9.0 + vec3(uTime * 0.16, uSeed, -uTime * 0.11));
        float wisp = fbm3(p * 4.5 + vec3(uSeed, uTime * 0.08, 0.0));
        float inten = (0.22 + 0.78 * pow(mu, 1.1)) * (0.30 + 1.1 * flow) * (0.6 + 0.7 * wisp) * uOpacity;
        vec3 col = narrowbandSat(paletteHue(mix(uColor, uColor2, clamp(flow * 0.7 - 0.15, 0.0, 1.0))), 0.12);
        gl_FragColor = vec4(col * emissionShoulder(inten * 1.6), 1.0);
      }
    `,
  });
}

function makePulsarBeamMaterial(extras: Record<string, unknown>): ShaderMaterial {
  return makeShaderMaterial({
    uniforms: {
      uColor: { value: paletteFromExtras(extras, [0.52, 0.80, 1.0]) },
      uOpacity: { value: num(extras, 'opacity', 0.14) },
      uTime: { value: 0 },
    },
    vertexShader: MESH_VERT,
    side: DoubleSide,
    ...EMISSIVE_BLEND,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity, uTime;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying float vHeat;
      ${GLSL_NOISE}
      void main() {
        float mu = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float fade = pow(clamp(vHeat, 0.0, 1.0), 1.8);
        float a = fade * (0.35 + 0.65 * mu) * uOpacity;
        gl_FragColor = vec4(narrowbandSat(uColor, 0.1) * a, 1.0);
      }
    `,
  });
}

export interface PointCloudOptions {
  role: string;
  kind: string;
  sizeScale: number;
  photosphereRadius: number;
  haloScale: number;
  minHalo: number;
  glareGain: number;
  colorTint: Vector3;
  colorRgb?: Vector3;
}

export function makeStarPointsMaterial(opts: PointCloudOptions): ShaderMaterial {
  const isRing = opts.role === '__ring__';
  const isGlare = !isRing && opts.role !== '' && opts.kind === '';
  return makeShaderMaterial({
    uniforms: {
      uSizeScale: { value: opts.sizeScale },
      uPhotosphereR: { value: opts.photosphereRadius },
      uHaloScale: { value: opts.haloScale },
      uMinHalo: { value: opts.minHalo },
      uGlareGain: { value: opts.glareGain },
      uTint: { value: opts.colorTint.clone() },
      uFixedColor: { value: (opts.colorRgb ?? new Vector3(1, 1, 1)).clone() },
      uUseFixedColor: { value: opts.colorRgb ? 1 : 0 },
      uIsGlare: { value: isGlare ? 1 : 0 },
      uIsRing: { value: isRing ? 1 : 0 },
      uScale: { value: 1 },
      uViewportH: { value: 800 },
      uFovScale: { value: 1.96 },
      uExposure: { value: 1 },
      uOpacity: { value: 1 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aCR;
      attribute float aCG;
      attribute float aCB;
      attribute float aPhase;
      uniform float uSizeScale, uPhotosphereR, uHaloScale, uMinHalo;
      uniform float uScale, uViewportH, uFovScale, uTime, uIsGlare, uIsRing;
      varying vec3 vColor;
      varying float vLimbR;
      varying float vSeed;
      varying float vSizeRaw;
      void main() {
        vColor = vec3(aCR, aCG, aCB);
        vSeed = aPhase;
        vSizeRaw = aSize;
        vLimbR = 0.5;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float distV = max(-mv.z, 1.0);
        float persp = uScale * uFovScale * uViewportH * 0.5 / distV;
        float pxSize;
        if (uIsRing > 0.5) {
          pxSize = clamp(aSize * persp * 2.4, 1.0, 3.5);
        } else if (uIsGlare > 0.5) {
          // Exact host photosphere diameter in screen pixels from physical mesh radius uPhotosphereR
          float hostPx = (uPhotosphereR * 2.0) * persp;
          float haloD = max(uMinHalo, uPhotosphereR * uHaloScale * max(aSize, 0.30));
          float wantPx = haloD * persp;
          pxSize = clamp(wantPx, max(12.0, hostPx * 2.3), 1000.0);
          // Sprite edge r=1 sits at pxSize/2 from centre, limb sits at hostPx/2 -> vLimbR = hostPx / pxSize
          vLimbR = clamp(hostPx / pxSize, 0.008, 0.95);
        } else {
          // Star point sprite size in drawing-buffer pixels: scale gently with perspective distance so dense
          // cluster fields never merge into white blobs regardless of the marker group's world scale.
          float twinkle = 0.92 + 0.08 * sin(uTime * 1.7 + aPhase * 3.0);
          float pxPerLocal = uScale * uFovScale * uViewportH * 0.5 / distV;
          float basePx = aSize * uSizeScale * (uIsGlare > 0.5 ? 1.0 : 3.1) * pow(max(pxPerLocal, 1.0) / 420.0, 0.42) * twinkle;
          pxSize = clamp(basePx, 1.8, 32.0);
        }
        gl_PointSize = pxSize;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint, uFixedColor;
      uniform float uUseFixedColor, uIsGlare, uIsRing, uExposure, uGlareGain, uTime, uOpacity;
      varying vec3 vColor;
      varying float vLimbR;
      varying float vSeed;
      varying float vSizeRaw;
      ${GLSL_NOISE}
      void main() {
        vec2 p = (gl_PointCoord - vec2(0.5)) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        vec3 base = uUseFixedColor > 0.5 ? uFixedColor : pow(max(vColor, vec3(0.0)), vec3(1.0 / 2.2));
        base = mix(base, vec3(1.0, 0.98, 0.96), 0.06);
        base = mix(base * uTint, base, 0.65);

        if (uIsRing > 0.5) {
          float a = smoothstep(1.0, 0.1, r) * uOpacity;
          gl_FragColor = vec4(base * a, 1.0);
          return;
        }
        if (uIsGlare > 0.5) {
          // Host photosphere mesh renders inside r < vLimbR. Only emit corona OUTSIDE the limb -> zero central white blob!
          float rHost = r / max(vLimbR, 1e-4);
          float dr = max(0.0, rHost - 1.0);
          // Overlap well inside the limb (additive) so oblate/rotating photospheres never expose a dark gap ring
          // between their polar silhouette and a halo anchored to equatorial radius.
          float outside = smoothstep(0.72, 1.04, rHost);
          float drEff = max(0.0, rHost - 0.92);
          float rimGlow = exp(-drEff * 5.2) * outside * 0.30;
          float corona = exp(-drEff * 2.2) * outside * 0.055;
          float crossSpikes = (pow(max(0.0, 1.0 - abs(p.x) * 34.0), 2.5) * exp(-abs(p.y) * 7.5)
                             + pow(max(0.0, 1.0 - abs(p.y) * 34.0), 2.5) * exp(-abs(p.x) * 7.5))
                            * 0.13 * smoothstep(0.92, 1.35, rHost) * exp(-r * r * 2.4);
          float softEdge = pow(max(0.0, 1.0 - r * r), 1.4);
          vec3 col = mix(base, vec3(1.0), 0.10);
          float inten = (rimGlow + corona + crossSpikes) * uExposure * uGlareGain;
          gl_FragColor = vec4(col * inten * softEdge, 1.0);
          return;
        }
        // Embedded cluster / field stars: saturated blackbody colours with small white-hot core
        float core = exp(-r * r * 22.0) * 1.10;
        float halo = exp(-r * r * 4.5) * 0.56 * smoothstep(0.0, 0.4, r);
        float spikes = (pow(max(0.0, 1.0 - abs(p.x) * 22.0), 2.0) * exp(-abs(p.y) * 5.0)
                      + pow(max(0.0, 1.0 - abs(p.y) * 22.0), 2.0) * exp(-abs(p.x) * 5.0))
                     * smoothstep(1.25, 2.6, vSizeRaw) * 0.55;
        float tw = 0.88 + 0.12 * sin(uTime * 2.1 + vSeed * 5.0);
        float inten = (core + halo + spikes) * uExposure * tw;
        float whiteCore = exp(-r * r * 120.0) * 0.22;
        vec3 col = mix(base, vec3(1.0), clamp(whiteCore, 0.0, 0.22));
        // Cap per-channel additive stack so orange/red supergiants stay deep amber-red instead of clipping to white
        vec3 rgb = col * clamp(inten, 0.0, 1.10);
        float mx = max(rgb.r, max(rgb.g, rgb.b));
        if (mx > 1.0) rgb /= mx;
        gl_FragColor = vec4(rgb, 1.0);
      }
    `,
    ...EMISSIVE_BLEND,
    depthTest: true,
  });
}

export interface MaterialContext {
  solarTexture: Texture | null;
}

export interface CreatedMaterialInfo {
  material: Material;
  kind: 'star' | 'animated' | 'bh' | 'echo' | 'points' | 'static';
  radius?: number;
  extras: Record<string, unknown>;
  part: string;
  role: string;
  renderOrder: number;
}

function pulsationKindCode(p: string): number {
  switch (p) {
    case 'rr_lyrae': return 1;
    case 'cepheid': return 2;
    case 'delta_scuti': return 3;
    case 'alpha_cyg': return 4;
    case 'flare': return 5;
    default: return 0;
  }
}

function crExtrasColor(extras: Record<string, unknown>, fb: [number, number, number]): Vector3 {
  // Builders store star blackbody colours via linear conversion in `blackbody_linear_rgb` only for `color`;
  // nebular builders store display-sRGB weights directly. Nebular `color` values have max == 1.0 and explicit saturation.
  return vec3From(extras, 'color', fb);
}

export function createMaterialForPart(
  part: string,
  extras: Record<string, unknown>,
  ctx: MaterialContext,
): CreatedMaterialInfo {
  const baseOpacity = num(extras, 'opacity', 0.3);
  const seed = num(extras, 'seed', 1.0);
  const base = (
    material: Material,
    kind: CreatedMaterialInfo['kind'],
    renderOrder: number,
    role = '',
  ): CreatedMaterialInfo => ({ material, kind, extras, part, role, renderOrder });

  switch (part) {
    case 'sun_surface':
      return base(makePhotosphereMaterial({
        temp: 5777, seed: 1.7, mottle: 0.08, cells: 0, nonradial: 0,
        pulsationKind: 0, tempWarm: 5777, tempCool: 5777, isSun: true, solarTexture: ctx.solarTexture,
      }), 'star', 2);

    case 'photosphere': {
      const temp = num(extras, 'temp', 6000);
      const cells = num(extras, 'convection_cells', 0);
      return base(makePhotosphereMaterial({
        temp,
        seed: num(extras, 'seed', 1.0),
        mottle: num(extras, 'mottle', 0.05),
        cells,
        nonradial: num(extras, 'nonradial', 0),
        pulsationKind: pulsationKindCode(String(extras.pulsation ?? 'none')),
        tempWarm: num(extras, 'temp_warm_k', temp * 0.94),
        tempCool: num(extras, 'temp_cool_k', temp * 1.14),
        isConvectiveGiant: cells > 0,
      }), 'star', 2);
    }

    case 'corona':
    case 'sun_corona':
    case 'wind_halo':
    case 'synchrotron_haze':
      return base(makeHazeMaterial(extras, part), 'animated', 3);

    case 'dust_haze':
    case 'dust_shell':
    case 'dust_ring_torus':
    case 'dust_plume':
    case 'dust_cloud':
      return base(makeHazeMaterial(extras, part), 'animated', num(extras, 'absorb', 0) > 0.3 ? 11 : 12);

    case 'sun_prominence':
      return base(makeSimpleGlowMaterial(
        vec3From(extras, 'color', [1.0, 0.13, 0.04]),
        baseOpacity > 0 ? baseOpacity : 0.45,
        0.8,
      ), 'animated', 4);

    case 'orbit_line':
      return base(makeOrbitLineMaterial(vec3From(extras, 'color', [0.5, 0.7, 0.95]), baseOpacity), 'static', 1);

    case 'binary_accretion_disk':
      return base(makeBinaryDiskMaterial(extras), 'animated', 4);

    case 'gas_stream':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.5, 0.22]),
        color2: vec3From(extras, 'color2', [1.0, 0.85, 0.55]),
        opacity: baseOpacity,
        seed,
        mode: 5,
        rimGlow: 0.3,
        satBoost: 0.2,
      }), 'animated', 4);

    case 'debris_disk':
      return base(makeDebrisDiskMaterial(extras), 'animated', 6);

    case 'light_echo_shell':
      return base(makeLightEchoMaterial(extras), 'echo', 5);

    case 'bh_lensing':
      return base(makeBlackHoleLensingMaterial(extras), 'bh', 40);

    case 'bh_shadow_occluder':
      return base(new MeshBasicMaterial({ color: 0x000000, depthWrite: true, depthTest: true }), 'static', 1);

    case 'event_horizon':
      return base(new MeshBasicMaterial({ color: 0x000000, transparent: false, depthWrite: true, depthTest: true }), 'static', 1);

    case 'accretion_disk':
    case 'photon_ring_torus':
      return base(new MeshBasicMaterial({ visible: false }), 'static', 0);

    case 'homunculus':
      return base(makeHomunculusMaterial(extras), 'animated', 7);

    case 'inner_homunculus':
      return base(makeInnerHomunculusMaterial(extras), 'animated', 9);

    case 'equatorial_skirt':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.62, 0.38]),
        color2: vec3From(extras, 'color2', [1.0, 0.86, 0.66]),
        opacity: baseOpacity,
        seed,
        mode: 1,
        rimGlow: 0.2,
        satBoost: 0.12,
      }), 'animated', 9);

    case 'weigelt_blob':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.78, 0.62]),
        color2: vec3From(extras, 'color2', [1.0, 0.90, 0.78]),
        opacity: baseOpacity,
        seed,
        mode: 3,
        rimGlow: 0.3,
        satBoost: 0.15,
      }), 'animated', 9);

    case 'dust_pillar_nasa':
    case 'dark_dust':
      return base(makeDarkDustMaterial(extras), 'static', 10);

    case 'dark_dust_halo':
      return base(makeDarkDustMaterial(extras), 'static', 8);

    case 'pillar_rim':
      return base(makePillarRimMaterial(extras), 'animated', 11);

    case 'emission_gas':
      return base(makeGasMaterial({
        color: crExtrasColor(extras, [1.0, 0.16, 0.22]),
        color2: vec3From(extras, 'color2', [1.0, 0.42, 0.20]),
        opacity: baseOpacity,
        seed,
        mode: num(extras, 'soft', 0) > 0.5 ? 1 : 0,
        rimGlow: num(extras, 'rim_glow', 0.5),
        satBoost: 0.18,
      }), 'animated', 5);

    case 'reflection_gas':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [0.14, 0.5, 0.85]),
        color2: vec3From(extras, 'color2', [0.4, 0.75, 1.0]),
        opacity: baseOpacity * (num(extras, 'soft', 0) > 0.5 ? 0.78 : 1.0),
        seed,
        mode: num(extras, 'soft', 0) > 0.5 ? 1 : 0,
        rimGlow: num(extras, 'rim_glow', 0.4),
        satBoost: 0.22,
      }), 'animated', 5);

    case 'emission_filament':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.24, 0.12]),
        color2: vec3From(extras, 'color2', [1.0, 0.55, 0.22]),
        opacity: baseOpacity,
        seed,
        mode: 2,
        rimGlow: 0.4,
        satBoost: 0.14,
      }), 'animated', 6);

    case 'emission_clump':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.35, 0.14]),
        color2: vec3From(extras, 'color2', [1.0, 0.72, 0.36]),
        opacity: baseOpacity,
        seed,
        mode: 3,
        rimGlow: 0.5,
        satBoost: 0.18,
      }), 'animated', 6);

    case 'shock_arc':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [0.45, 0.78, 0.9]),
        color2: vec3From(extras, 'color2', [1.0, 0.8, 0.32]),
        opacity: baseOpacity,
        seed,
        mode: 0,
        rimGlow: 1.0,
        satBoost: 0.12,
      }), 'animated', 6);

    case 'proplyd_glow':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.52, 0.24]),
        color2: vec3From(extras, 'color2', [1.0, 0.82, 0.56]),
        opacity: baseOpacity,
        seed,
        mode: 6,
        rimGlow: 0.5,
        satBoost: 0.15,
      }), 'animated', 6);

    case 'jet':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [0.35, 0.75, 1.0]),
        color2: vec3From(extras, 'color2', [1.0, 0.7, 0.32]),
        opacity: baseOpacity,
        seed,
        mode: 5,
        rimGlow: 0.3,
        satBoost: 0.12,
      }), 'animated', 6);

    case 'pulsar_torus':
      return base(makeCrabTorusMaterial(extras), 'animated', 4);

    case 'pulsar_jet':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [0.24, 0.62, 1.0]),
        color2: vec3From(extras, 'color2', [0.62, 0.86, 1.0]),
        opacity: baseOpacity,
        seed,
        mode: 1,
        rimGlow: 0.2,
        satBoost: 0.12,
      }), 'animated', 4);

    case 'pulsar_beam':
      return base(makePulsarBeamMaterial(extras), 'animated', 5);

    case 'crab_filament_h':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.30, 0.05]),
        color2: vec3From(extras, 'color2', [1.0, 0.48, 0.12]),
        opacity: baseOpacity,
        seed,
        mode: 2,
        rimGlow: 0.4,
        satBoost: 0.08,
      }), 'animated', 6);

    case 'crab_filament_mix':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [0.88, 0.70, 0.26]),
        color2: vec3From(extras, 'color2', [1.0, 0.80, 0.38]),
        opacity: baseOpacity,
        seed,
        mode: 2,
        rimGlow: 0.4,
        satBoost: 0.06,
      }), 'animated', 6);

    case 'crab_filament_o':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [0.32, 0.86, 0.52]),
        color2: vec3From(extras, 'color2', [0.58, 0.95, 0.66]),
        opacity: baseOpacity,
        seed,
        mode: 2,
        rimGlow: 0.4,
        satBoost: 0.06,
      }), 'animated', 6);

    case 'wr_ejecta_honeycomb':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.10, 0.02]),
        color2: vec3From(extras, 'color2', [1.0, 0.30, 0.05]),
        opacity: baseOpacity,
        seed,
        mode: 8,
        rimGlow: 0.8,
        satBoost: 0.25,
      }), 'animated', 5);

    case 'wr_clump_deep':
    case 'wr_clump_orange':
    case 'wr_clump_gold':
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.2, 0.03]),
        color2: vec3From(extras, 'color2', [1.0, 0.42, 0.08]),
        opacity: baseOpacity,
        seed,
        mode: 7,
        rimGlow: 0.5,
        satBoost: 0.20,
      }), 'animated', 6);

    default:
      return base(makeGasMaterial({
        color: vec3From(extras, 'color', [1.0, 0.5, 0.3]),
        color2: vec3From(extras, 'color2', [1.0, 0.8, 0.5]),
        opacity: baseOpacity,
        seed,
        mode: 1,
        rimGlow: 0.2,
      }), 'animated', 5);
  }
}

export function createPointsMaterialForObject(
  extras: Record<string, unknown>,
  isRing: boolean,
  photosphereR: number,
  haloScale = 5.2,
  minHalo = 0.08,
  glareGain = 1.0,
): ShaderMaterial {
  const role = isRing ? '__ring__' : String(extras.role ?? '');
  const kind = !isRing && extras.cluster_kind ? String(extras.cluster_kind) : '';
  const col = extras.color as unknown as [number, number, number] | undefined;
  const fixedColor = isRing && Array.isArray(col) ? new Vector3(col[0], col[1], col[2]) : undefined;
  const m = makeStarPointsMaterial({
    role,
    kind,
    sizeScale: num(extras, 'size_scale', 1.0),
    photosphereRadius: photosphereR,
    haloScale,
    minHalo,
    glareGain,
    colorTint: new Vector3(1, 1, 1),
    colorRgb: fixedColor,
  });
  if (isRing) m.uniforms.uOpacity.value = num(extras, 'opacity', 0.04);
  return m;
}
