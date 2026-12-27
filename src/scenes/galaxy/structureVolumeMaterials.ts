/** 大尺度银河结构（旋臂 / 银盘 / 核球）三维体积星云 + 尘埃消光材质。
 *
 *  与本地臂用户认可的版本同一套物理与视觉风格，统一在“光年”局部坐标计算（模型原点 = 银心原点）：
 *  - mode 0（arm）：单条对数螺线旋臂体积包络、Hα 玫瑰色细丝网络、OB 蓝白辉光与内侧暗尘埃沟。
 *  - mode 1（disk）：银盘薄盘弥散光 + 全部五条 MW_ARMS 螺线叠加（与 regions.ts / galaxyShader 同源）、
 *    连续碎裂尘埃网与盘内 Hα 团块；体积高度薄，旋转后呈现扁平盘的真实厚度与视差。
 *  - mode 2（bulge）：倾斜银棒 + 盒状/花生状核球暖金辉光（K/M 巨星为主），核球前方倾斜尘埃带消光。
 *
 *  体积材质用前向-后向预乘 alpha 合成（ONE, ONE_MINUS_SRC_ALPHA），因此暗尘埃既能挡住后方星云辉光，
 *  也能遮挡后方背景星点；星点在顶点着色器积分到相机方向的尘埃光学厚度，实现星际消光与红化。
 *
 *  性能设计（保持物理公式、权重与配色不变）：
 *  - 全部区块差异参数通过 uniform 传入，所有区块共享完全相同的 GLSL 源码，共用同一个 GL program；
 *  - 光线步进上界为 uniform int uSteps，防止驱动编译器将体积循环与 fieldAt 内联展开成巨型着色器；
 *  - fbm3 / n3 / ridge3 由预计算可平铺 3D 噪声纹理一次采样给出，替代每次多次三维哈希运算；
 *  - 先用解析包络上界判空再采样噪声，包络外步进点不触发噪声纹理读取。
 */

import {
  Vector2,
  BackSide, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3,
} from 'three';
import { MW_ARMS } from './regions';
import { NOISE3D_GLSL, getDiskPackedNoise3D, getVolumeNoise3DTexture } from './volumeNoise3D';

export interface StructureVolumeParams {
  mode: number; // 0 arm, 1 disk, 2 bulge
  boxMin: [number, number, number];
  boxMax: [number, number, number];
  r0?: number;
  tanPitch?: number;
  thMin?: number;
  thMax?: number;
  rMin?: number;
  rMax?: number;
  sigmaLat?: number;
  cyScale?: number;
  armWeight?: number;
  hiiGain?: number;
  dustGain?: number;
  barCos?: number;
  barSin?: number;
  fanCenter?: [number, number];
  fanRadius?: number;
  branchTh?: number;
  steps?: number;
}

/** 把 regions.ts 的五条旋臂参数注入 GLSL（与 regions.ts / galaxyShader 同源，避免人工抄错）。 */
function buildAllArmsGlsl(): string {
  return MW_ARMS.map((a, i) => {
    const phase = (a.phaseDeg * Math.PI) / 180;
    const tanP = Math.tan((a.pitchDeg * Math.PI) / 180);
    const th0 = phase + Math.log(a.rMinLy / a.r0Ly) / tanP;
    const th1 = phase + Math.log(a.rMaxLy / a.r0Ly) / tanP;
    const tmin = Math.min(th0, th1), tmax = Math.max(th0, th1);
    return `
  if (k == ${i}) {
    AR = ${a.r0Ly.toFixed(1)}; AP = ${phase.toFixed(5)}; ATP = ${tanP.toFixed(6)};
    ATMIN = ${tmin.toFixed(5)}; ATMAX = ${tmax.toFixed(5)};
    ARMN = ${a.rMinLy.toFixed(1)}; ARMX = ${a.rMaxLy.toFixed(1)};
    ASIG = ${(a.sigmaLy * 1.15).toFixed(1)};
    AWGT = ${a.weight >= 1 ? '1.0' : a.key === 'local' ? '0.42' : a.weight.toFixed(2)};
  }`;
  }).join('\n');
}

function makeVolumeFieldGlsl(): string {
  return /* glsl */ `
      uniform float uR0, uTanP, uSigmaLat, uCyScale, uArmWeight, uFanRadius, uRMin, uRMax, uBarCos, uBarSin;
      uniform highp sampler3D uDiskPack3D;

      // Returns: x = OB/blue-white glow density, y = HII emission density, z = warm bulge glow, w = dust density
      vec4 fieldAt(vec3 p) {
        float r = length(p.xz);

        if (uMode < 0.5) {
          float r0v = uR0, tanPv = uTanP;
          float dcx = p.x - uFanCenter.x, dcz = p.z - uFanCenter.y;
          float rSector = sqrt(dcx * dcx + dcz * dcz);
          float fanEnv = 1.0 - smoothstep(uFanRadius * 0.62, uFanRadius, rSector);
          if (fanEnv < 0.002) return vec4(0.0);

          float thR = atan(p.z, p.x);
          float kBest = floor((uBranchTh - thR) / 6.2831853 + 0.5);
          float thu = thR + kBest * 6.2831853;
          float rb = r0v * exp(tanPv * thu);
          float cosPv = 1.0 / sqrt(1.0 + tanPv * tanPv);
          float sigBase = uSigmaLat;
          float rbSector = r0v * exp(tanPv * uBranchTh);
          float e = smoothstep(max(uRMin, rbSector * 0.62), max(uRMin, rbSector * 0.62) + 1400.0, r) * (1.0 - smoothstep(min(uRMax, rbSector * 1.55) - 1800.0, min(uRMax, rbSector * 1.55), r));
          float dd = (r - rb) * cosPv;
          float w = sigBase * (0.85 + 0.3 * sin(thu * 3.3 + 1.7));
          float uu = dd / w;
          float env = exp(-0.5 * uu * uu) * e;
          if (env < 0.002) return vec4(0.0);

          float sig = w;
          float d = dd;
          float yc = 110.0 * sin(thu * 5.1) + 60.0 * sin(thu * 12.3 + 1.2);
          float y = p.y - yc;
          float cy = 360.0 * uCyScale;
          float yEnvGas = exp(-0.5 * (y * y) / (cy * cy));
          float yEnvDust = exp(-0.5 * (y * y) / (240.0 * 240.0));

          // Conservative analytic upper bounds before sampling any noise texture.
          float emMax = env * fanEnv * yEnvGas * 3.3;
          float laneWMin = max(sig * 0.28, 1e-3);
          float dLaneEff = max(abs(d + sig * 0.60) - 0.575 * sig, 0.0);
          float laneMax = exp(-0.5 * (dLaneEff * dLaneEff) / (laneWMin * laneWMin));
          float dustMax = (laneMax * 1.5 + env * yEnvDust * 0.5) * env * fanEnv;
          if (emMax + dustMax < 0.0008) return vec4(0.0);

          float nLow = fbm3(p * 0.0028);
          float nMid = fbm3(p * 0.0065);
          float rFil = ridge3(p * 0.0095);

          float segN = nLow * 0.62 + nMid * 0.38;
          float seg = 0.20 + 0.80 * smoothstep(0.34, 0.66, segN);
          float envelope = env * yEnvGas * seg * fanEnv;

          vec3 q = p * vec3(0.0019, 0.0034, 0.0019);
          float gasN = fbm3(q + nMid * 0.6);
          float fineFil = ridge3(p * 0.0022 + vec3(gasN * 1.4));
          float pocket = smoothstep(0.53, 0.77, nLow + 0.14 * gasN) * envelope;
          float hiiFil = (pow(fineFil, 3.2) * 1.7 + 0.10 * gasN * gasN) * pocket;
          float hiiHalo = gasN * gasN * smoothstep(0.44, 0.70, nLow) * envelope * 0.16;

          float obGlow = envelope * (0.45 + 0.80 * gasN);

          float offD = d + sig * 0.60 + (nLow - 0.5) * sig * 1.15;
          float laneW = sig * (0.28 + 0.26 * nLow);
          float lane = exp(-0.5 * pow(offD / laneW, 2.0));
          float laneBreak = smoothstep(0.38, 0.74, nMid * 0.6 + nLow * 0.4);
          float cloudDust = env * yEnvDust * smoothstep(0.52, 0.80, nMid * 0.6 + rFil * 0.4) * 0.5;
          float dust = (lane * (0.25 + 1.25 * laneBreak) + cloudDust) * env * seg * fanEnv;
          return vec4(obGlow, hiiFil + hiiHalo, 0.0, dust) * uArmWeight;
        }

        if (uMode < 1.5) {
          // Disk: sum five logarithmic spiral arms + smooth thin-disk envelope + lacy HII + filamentary dust net
          if (r > 53500.0) return vec4(0.0);
          float cyDisk = 320.0 + 240.0 * pow(clamp(r / 50000.0, 0.0, 1.0), 1.3);
          float yEnv = exp(-0.5 * (p.y * p.y) / (cyDisk * cyDisk));
          if (yEnv < 0.0008) return vec4(0.0);

          float th = atan(p.z, p.x);
          vec4 nzPack = texture(uDiskPack3D, p * 0.00035);
          float nLow = nzPack.r;
          float nMid = nzPack.g;
          float rFil = nzPack.b;
          float rFilP3 = pow(rFil, 3.2);
          float rFilP5 = pow(rFil, 5.0);

          float armField = 0.0;
          float armHii = 0.0;
          float armDust = 0.0;
          for (int k = 0; k < 5; k++) {
            float AR = 0.0, AP = 0.0, ATP = 0.0, ATMIN = 0.0, ATMAX = 0.0, ARMN = 0.0, ARMX = 0.0, ASIG = 500.0, AWGT = 1.0;
            ${buildAllArmsGlsl()}
            float cosA = 1.0 / sqrt(1.0 + ATP * ATP);
            float rMinA = ARMN, rMaxA = ARMX;
            int kkLo = max(-2, int(ceil((ATMIN - th) * 0.1591549431 - 1e-4)));
            int kkHi = min(2, int(floor((ATMAX - th) * 0.1591549431 + 1e-4)));
            for (int kk = kkLo; kk <= kkHi; kk++) {
              float tha = th + float(kk) * 6.2831853;
              if (tha < ATMIN || tha > ATMAX) continue;
              float rC = AR * exp(ATP * (tha - AP));
              float d = (r - rC) * cosA;
              float wEnv = ASIG * (0.8 + 0.35 * sin(tha * 3.3));
              // 高斯包络 |d|>4*wEnv 时 envA < exp(-8) < 0.0005，直接用纯乘减跳过后续 smoothstep/exp
              if (abs(d) > wEnv * 4.0) continue;
              float tap = smoothstep(rMinA, rMinA + 1800.0, r) * (1.0 - smoothstep(rMaxA - 3500.0, rMaxA, r));
              tap *= smoothstep(ATMIN, ATMIN + 0.25, tha) * (1.0 - smoothstep(ATMAX - 0.25, ATMAX, tha));
              if (tap < 0.001) continue;
              float envA = exp(-0.5 * (d * d) / (wEnv * wEnv)) * tap * AWGT;
              if (envA < 0.0005) continue;
              float segA = 0.16 + 0.84 * smoothstep(0.36, 0.66, nLow);
              armField += envA * segA;
              float dl = d + wEnv * 0.5;
              float laneA = exp(-0.5 * (dl * dl) / (wEnv * 0.24 * wEnv * 0.24)) * tap * AWGT * segA;
              armDust += laneA * smoothstep(0.34, 0.74, nMid) * 0.55;
              armHii += envA * smoothstep(0.55, 0.80, nLow) * rFilP3 * 0.65;
            }
          }
          float diskBg = exp(-max(r - 3500.0, 0.0) / 19000.0) * yEnv * smoothstep(3000.0, 9500.0, r);
          float patchDisc = smoothstep(0.25, 0.78, nzPack.a);
          float blueGlow = diskBg * (0.24 + 0.45 * patchDisc) + armField * yEnv * (0.40 + 0.65 * nLow);
          float hii = (armHii * 0.55 + diskBg * rFilP5 * smoothstep(0.58, 0.85, nLow) * 0.28) * yEnv;
          float dust = armDust * 1.2 + diskBg * smoothstep(0.50, 0.84, nMid) * 0.16;
          dust *= exp(-0.5 * (p.y * p.y) / (150.0 * 150.0)) * smoothstep(3600.0, 7200.0, r);
          float warmIn = exp(-0.5 * (r * r) / (19000.0 * 19000.0)) * yEnv * smoothstep(2600.0, 7000.0, r) * (0.45 + 0.45 * patchDisc);
          return vec4(blueGlow, hii, warmIn * 0.75 + exp(-0.5 * (r * r) / (4200.0 * 4200.0)) * yEnv * 0.65, dust);
        }

        // Bulge + central bar (tilted bar at uBarCos/uBarSin)
        float bx = p.x * uBarCos + p.z * uBarSin;
        float bz = -p.x * uBarSin + p.z * uBarCos;
        float barEnv = exp(-0.5 * ((bx * bx) / (8200.0 * 8200.0) + (bz * bz) / (2300.0 * 2300.0) + (p.y * p.y) / (1650.0 * 1650.0)));
        float ay = abs(p.y);
        float lobe = 1.0 - 0.18 * exp(-0.5 * ((ay - 1300.0) * (ay - 1300.0)) / (900.0 * 900.0));
        float rBulge = length(vec3(p.x / 3900.0, (p.y * lobe) / 2650.0, p.z / 3200.0));
        float bulgeEnv = exp(-rBulge * rBulge * 1.45);
        float core = exp(-r * r / (1300.0 * 1300.0) - p.y * p.y / (1200.0 * 1200.0));
        float diskDustEnv = exp(-0.5 * (p.y * p.y) / (260.0 * 260.0)) * exp(-0.5 * (r * r) / (11000.0 * 11000.0));
        if (max(barEnv, max(bulgeEnv, core)) < 0.0008 && diskDustEnv < 0.0008) return vec4(0.0);

        float nMid = fbm3(p * 0.0065);
        float gasN = fbm3(p * 0.00105 + 3.7);
        float mott = 0.62 + 0.70 * gasN;
        float warmGlow = (barEnv * 0.9 + bulgeEnv * 1.25 + core * 0.9) * mott;

        // Dust lanes tilted across bar (Great Dark Lane / inner disk dust cloud)
        float laneCoord = (bz + p.y * 520.0) / 900.0 + 0.45 * sin(bx * 0.0011) + (nMid - 0.5) * 1.6;
        float barLane = exp(-0.5 * laneCoord * laneCoord) * barEnv * smoothstep(0.42, 0.78, nMid + 0.1);
        float diskDustBulge = diskDustEnv * smoothstep(0.42, 0.78, nMid) * 0.35;
        float dust = barLane * 0.85 + diskDustBulge;
        return vec4(0.0, 0.0, warmGlow, dust);
      }
  `;
}

export function makeStructureVolumeMaterial(params: StructureVolumeParams): ShaderMaterial {
  const fieldGlsl = makeVolumeFieldGlsl();
  return new ShaderMaterial({
    uniforms: {
      uNoise3D: { value: getVolumeNoise3DTexture() },
      uDiskPack3D: { value: getDiskPackedNoise3D() },
      uSteps: { value: params.steps ?? 56 },
      uBoxMin: { value: new Vector3(...params.boxMin) },
      uBoxMax: { value: new Vector3(...params.boxMax) },
      uCamLocal: { value: new Vector3(0, 0, 50000) },
      uTime: { value: 0 },
      uExposure: { value: 1 },
      uMode: { value: params.mode },
      uFanCenter: { value: new Vector2(params.fanCenter?.[0] ?? 0, params.fanCenter?.[1] ?? 0) },
      uBranchTh: { value: params.branchTh ?? 0 },
      uHiiGain: { value: params.hiiGain ?? 1 },
      uDustGain: { value: params.dustGain ?? 1 },
      uR0: { value: params.r0 ?? 26672 },
      uTanP: { value: params.tanPitch ?? 0.364 },
      uSigmaLat: { value: params.sigmaLat ?? 630 },
      uCyScale: { value: params.cyScale ?? 1 },
      uArmWeight: { value: params.armWeight ?? 0.55 },
      uFanRadius: { value: params.fanRadius ?? 21000 },
      uRMin: { value: params.rMin ?? 21000 },
      uRMax: { value: params.rMax ?? 32000 },
      uBarCos: { value: params.barCos ?? 0.94 },
      uBarSin: { value: params.barSin ?? -0.34 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBoxMin, uBoxMax, uCamLocal;
      uniform float uTime, uExposure, uMode, uHiiGain, uDustGain;
      uniform vec2 uFanCenter;
      uniform float uBranchTh;
      uniform int uSteps;
      varying vec3 vLocalPos;
      ${NOISE3D_GLSL}
      ${fieldGlsl}

      vec2 hitBox(vec3 ro, vec3 rd) {
        vec3 safeRd = vec3(
          abs(rd.x) < 1e-6 ? (rd.x >= 0.0 ? 1e-6 : -1e-6) : rd.x,
          abs(rd.y) < 1e-6 ? (rd.y >= 0.0 ? 1e-6 : -1e-6) : rd.y,
          abs(rd.z) < 1e-6 ? (rd.z >= 0.0 ? 1e-6 : -1e-6) : rd.z
        );
        vec3 inv = 1.0 / safeRd;
        vec3 t0 = (uBoxMin - ro) * inv;
        vec3 t1 = (uBoxMax - ro) * inv;
        vec3 tmin = min(t0, t1), tmax = max(t0, t1);
        return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
      }

      void main() {
        vec3 rd = normalize(vLocalPos - uCamLocal);
        vec3 ro = uCamLocal;
        vec2 hit = hitBox(ro, rd);
        float t0 = max(hit.x, 0.0);
        float t1 = hit.y;
        if (t1 <= t0) discard;

        float dt = (t1 - t0) / float(uSteps);
        float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        float t = t0 + dt * jitter;

        float normStep = (uMode < 0.5) ? 0.0036 : (uMode < 1.5) ? 0.0032 : 0.0020;
        float extScale = (uMode < 0.5) ? 0.0013 : (uMode < 1.5) ? 0.0011 : 0.00042;

        vec3 accum = vec3(0.0);
        vec3 trans = vec3(1.0);
        for (int i = 0; i < uSteps; i++) {
          vec3 p = ro + rd * t;
          vec4 dens = fieldAt(p);
          float sg = dens.w * uDustGain;
          if (dens.x + dens.y + dens.z + sg > 1e-6) {
            vec3 emBlue = vec3(0.30, 0.56, 1.0) * dens.x * 0.46 + vec3(0.95, 0.72, 0.44) * dens.x * 0.08;
            vec3 emHii = mix(vec3(1.0, 0.09, 0.22), vec3(1.0, 0.26, 0.12), clamp(dens.y * 0.28, 0.0, 0.45)) * dens.y * (2.4 * uHiiGain);
            vec3 emWarm = mix(vec3(1.0, 0.58, 0.26), vec3(1.0, 0.78, 0.48), clamp(dens.z * 0.28, 0.0, 1.0)) * dens.z * 0.24;

            accum += trans * (emBlue + emHii + emWarm) * dt * normStep;
            float sigTau = sg * dt * extScale;
            trans *= exp(-vec3(sigTau * 1.24, sigTau * 1.0, sigTau * 0.74));
          }
          t += dt;
          if (trans.g < 0.01) break;
        }
        accum = accum / (1.0 + accum * 0.62);
        vec3 col = accum * uExposure;
        float a = clamp(1.0 - (trans.r * 0.2126 + trans.g * 0.7152 + trans.b * 0.0722), 0.0, 0.62);
        if (max(col.r, max(col.g, col.b)) < 0.0015 && a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
    side: BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    premultipliedAlpha: true,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
  });
}

export function makeStructureStarsMaterial(params: StructureVolumeParams, refDist: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uNoise3D: { value: getVolumeNoise3DTexture() },
      uCamLocal: { value: new Vector3(0, 0, 50000) },
      uTime: { value: 0 },
      uExposure: { value: 1 },
      uMode: { value: params.mode },
      uFanCenter: { value: new Vector2(params.fanCenter?.[0] ?? 0, params.fanCenter?.[1] ?? 0) },
      uBranchTh: { value: params.branchTh ?? 0 },
      uDustGain: { value: params.dustGain ?? 1 },
      uRefDist: { value: refDist },
      uBarCos: { value: params.barCos ?? 0.94 },
      uBarSin: { value: params.barSin ?? -0.34 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aCR, aCG, aCB, aPhase;
      uniform vec3 uCamLocal;
      uniform float uTime, uExposure, uMode, uDustGain, uRefDist, uBarCos, uBarSin;
      varying vec3 vColor;
      varying float vBright;
      ${NOISE3D_GLSL}

      float dustAt(vec3 p) {
        float r = length(p.xz);
        float n = n3(p * 0.0032) * 0.65 + n3(p * 0.0085) * 0.35;
        float brk = smoothstep(0.25, 0.72, n);
        if (uMode < 0.5) {
          float cy = exp(-0.5 * (p.y * p.y) / (210.0 * 210.0));
          return (0.30 + 1.5 * brk) * cy * uDustGain * 0.9;
        }
        if (uMode < 1.5) {
          float diskLayer = exp(-0.5 * (p.y * p.y) / (160.0 * 160.0)) * smoothstep(3000.0, 7000.0, r);
          return (0.4 + 1.8 * brk) * diskLayer * uDustGain;
        }
        float planeDust = exp(-0.5 * (p.y * p.y) / (520.0 * 520.0)) * exp(-0.5 * (r * r) / (9500.0 * 9500.0));
        float bz = -p.x * uBarSin + p.z * uBarCos;
        float barL = exp(-0.5 * (bz + p.y * 520.0) * (bz + p.y * 520.0) / (900.0 * 900.0));
        return (planeDust * (0.4 + 1.6 * brk) + barL * 0.7) * uDustGain;
      }

      void main() {
        vec3 localStar = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        vec3 toCam = uCamLocal - localStar;
        float rayLen = length(toCam);
        float dtSeg = min(rayLen, 9000.0) / 6.0;
        vec3 dir = toCam / max(rayLen, 1e-3);
        vec3 tau = vec3(0.0);
        for (int i = 0; i < 6; i++) {
          vec3 sampleP = localStar + dir * ((float(i) + 0.5) * dtSeg);
          float d = dustAt(sampleP);
          tau += vec3(1.24, 1.0, 0.74) * d * dtSeg * 0.0038;
        }
        vColor = pow(max(vec3(aCR, aCG, aCB), vec3(0.0)), vec3(1.0 / 2.2)) * exp(-tau * 1.1);
        float px = clamp(aSize * pow(uRefDist / max(-mv.z, 1500.0), 0.18) * 1.85, 1.5, 4.6);
        gl_PointSize = px;
        vBright = clamp(0.55 + aSize * 0.35, 0.45, 1.35) * uExposure;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vBright;
      void main() {
        vec2 p = (gl_PointCoord - vec2(0.5)) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0);
        float glow = exp(-r2 * 2.2) * 0.28;
        float a = core + glow;
        vec3 col = mix(vColor, vec3(1.0, 0.98, 0.95), core * 0.25) * a * vBright;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneFactor,
  });
}
