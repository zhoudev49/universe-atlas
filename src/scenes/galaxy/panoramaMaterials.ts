/** 一级银河全景三维体积旋臂材质（纯连续体积光线步进，无离散点精灵）。
 *
 *  坐标单位全部为光年（银心在原点，太阳在 +X 约 26,672 ly 处，北银极 +Y）。
 *  旋臂曲线与 regions.ts 严格同源：r(θ) = r0 · exp(tan(pitch) · (θ − phase))（WIND = +1），
 *  MW_ARMS 参数直接由 regions.ts 生成 uniform 数组，不存在人工抄数或漏相位问题。
 *
 *  去花 / 去闪与清晰度兼顾设计（薄层体积，避免视线平均糊化）：
 *  - 不使用 1~3px 无 mipmap 星点精灵，纯体积光线步进（uSteps 64）+ 硬件三线性过滤 3D 噪声；
 *  - 步进区间与薄盘层 y∈[-1150,1150]、银盘圆柱 r≤57500 解析求交：任意倾角垂直步长恒定约 36 ly；
 *  - 气体层薄（σ_y 165~270 ly）使视线只穿过约一层云团，噪声细节不被长路径积分平均冲淡；
 *  - 专用丝缕噪声 `getNebulaPackedNoise3D()`（所有晶格周期 ≤12，每格 ≥5.3 纹素，无周期 32 的方块伪影），
 *    单采样器三次尺度采样（宏观包络 26,000 ly / 中尺度云团 6,400 ly / 域扭曲细丝 2,400 ly）+ 臂向羽状云丝；
 *  - 纯中点采样（无逐像素随机 jitter）：静止时画面逐像素稳定，配合薄层高斯积分无层纹；
 *  - 银棒/核球/中心核用高斯椭球闭式线积分在循环外精确计算（不占步进循环、不被薄盘裁切）；
 *  - 窄内缘尘埃沟 + 丝缕尘埃网（yDust σ=85 ly 薄于气体层）形成清晰暗沟；自吸收项保证侧视长路径不过曝。
 */

import {
  BackSide, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3,
} from 'three';
import { ARM_AID, MW_ARMS } from './regions';
import { getNebulaPackedNoise3D } from './volumeNoise3D';

export interface PanoramaVolumeParams {
  boxMin: [number, number, number];
  boxMax: [number, number, number];
  steps?: number;
}

export function makePanoramaVolumeMaterial(params: PanoramaVolumeParams): ShaderMaterial {
  const n = MW_ARMS.length;
  const tanP = MW_ARMS.map((a) => Math.tan((a.pitchDeg * Math.PI) / 180));
  const phase = MW_ARMS.map((a) => (a.phaseDeg * Math.PI) / 180);
  const thAtR = MW_ARMS.map((a, i) => phase[i] + Math.log(a.rMinLy / a.r0Ly) / tanP[i]);
  const thAtR2 = MW_ARMS.map((a, i) => phase[i] + Math.log(a.rMaxLy / a.r0Ly) / tanP[i]);
  const armATMin = thAtR.map((t, i) => Math.min(t, thAtR2[i]));
  const armATMax = thAtR.map((t, i) => Math.max(t, thAtR2[i]));
  const armW = MW_ARMS.map((a) => (a.key === 'scutum' || a.key === 'perseus' ? 1.0 : a.key === 'sagittarius' ? 0.68 : a.key === 'outer' ? 0.48 : 0.58));
  const barAng = (-70 * Math.PI) / 180;

  return new ShaderMaterial({
    uniforms: {
      uNebula3D: { value: getNebulaPackedNoise3D() },
      uSteps: { value: params.steps ?? 64 },
      uBoxMin: { value: new Vector3(...params.boxMin) },
      uBoxMax: { value: new Vector3(...params.boxMax) },
      uCamLocal: { value: new Vector3(0, 90000, 90000) },
      uTime: { value: 0 },
      uExposure: { value: 0 },
      uHoverAid: { value: -1 },
      uHoverGain: { value: 0 },
      uBarCos: { value: Math.cos(barAng) },
      uBarSin: { value: Math.sin(barAng) },
      uArmCount: { value: n },
      uArmR0: { value: MW_ARMS.map((a) => a.r0Ly) },
      uArmTanP: { value: tanP },
      uArmPhase: { value: phase },
      uArmATMin: { value: armATMin },
      uArmATMax: { value: armATMax },
      uArmRMin: { value: MW_ARMS.map((a) => a.rMinLy) },
      uArmRMax: { value: MW_ARMS.map((a) => a.rMaxLy) },
      uArmSig: { value: MW_ARMS.map((a) => a.sigmaLy * 1.25) },
      uArmW: { value: armW },
      uArmAid: { value: MW_ARMS.map((a) => ARM_AID[a.key] ?? -10) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform highp sampler3D uNebula3D;
      uniform vec3 uBoxMin, uBoxMax, uCamLocal;
      uniform float uTime, uExposure, uHoverAid, uHoverGain, uBarCos, uBarSin;
      uniform int uSteps, uArmCount;
      uniform float uArmR0[${n}], uArmTanP[${n}], uArmPhase[${n}], uArmATMin[${n}], uArmATMax[${n}];
      uniform float uArmRMin[${n}], uArmRMax[${n}], uArmSig[${n}], uArmW[${n}], uArmAid[${n}];
      varying vec3 vLocalPos;

      // x = 冰蓝云带辉光, y = Hα 玫瑰发射, z = 暖金核球/银棒辉光, w = 尘埃密度
      vec4 fieldAt(vec3 p) {
        float r = length(p.xz);
        if (r > 57500.0) return vec4(0.0);
        float y = p.y;
        // 薄气体层 + 更薄的中平面尘埃层：视线只穿过少量云团，避免长路径平均把细节糊掉
        float cyDisk = 165.0 + 105.0 * pow(clamp(r / 50000.0, 0.0, 1.0), 1.3);
        float yEnv = exp(-0.5 * (y * y) / (cyDisk * cyDisk));
        float yDust = exp(-0.5 * (y * y) / (85.0 * 85.0));

        if (yEnv < 0.010) return vec4(0.0);

        float diskBgEnv = exp(-max(r - 3000.0, 0.0) / 26000.0) * yEnv * smoothstep(2800.0, 7500.0, r) * (1.0 - smoothstep(43000.0, 57000.0, r));

        // 单张丝缕噪声纹理（所有晶格周期 ≤12，三线性插值无方块伪影）三次尺度采样 + 平滑域扭曲
        vec4 m1 = texture(uNebula3D, p * (1.0 / 26000.0));
        float nMacro = m1.r;
        float wMacro = m1.g;
        float segMacro = m1.a;
        vec3 warp1 = vec3(wMacro - 0.5, m1.b - 0.45, segMacro - 0.5) * 2000.0;

        vec4 m2 = texture(uNebula3D, (p + warp1) * (1.0 / 6400.0) + vec3(0.31, 0.17, 0.53));
        float mR = m2.r, mW = m2.g, mB = m2.b, mA = m2.a;
        vec3 warp2 = vec3(mW - 0.5, mR - 0.5, mA - 0.5) * 900.0;

        vec4 m3 = texture(uNebula3D, (p + warp2) * (1.0 / 2400.0) + vec3(0.71, 0.43, 0.19));
        float fR = m3.r, fB = m3.b, fA = m3.a;

        float clM = smoothstep(0.34, 0.66, mR * 0.60 + mA * 0.40);
        float clF = smoothstep(0.34, 0.66, fR * 0.60 + fA * 0.40);
        float fil = smoothstep(0.20, 0.62, mB * 0.55 + fB * 0.45);
        float dustWeb = smoothstep(0.28, 0.72, mB * 0.48 + fB * 0.52);

        float phi = atan(p.z, p.x);
        float armBlue = 0.0, armHii = 0.0, armDust = 0.0, hoverGlow = 0.0;

        for (int k = 0; k < uArmCount; k++) {
          float tanP = uArmTanP[k];
          float cosA = 1.0 / sqrt(1.0 + tanP * tanP);
          float sigBase = uArmSig[k];
          int kkLo = int(ceil((uArmATMin[k] - phi) / 6.2831853 - 1e-4));
          int kkHi = int(floor((uArmATMax[k] - phi) / 6.2831853 + 1e-4));
          bool hovered = (uHoverAid >= 0.0 && abs(uArmAid[k] - uHoverAid) < 0.5);
          for (int kk = kkLo; kk <= kkHi; kk++) {
            float tha = phi + float(kk) * 6.2831853;
            float rC = uArmR0[k] * exp(tanP * (tha - uArmPhase[k]));
            float d0 = (r - rC) * cosA;
            float wEnv = sigBase * (0.90 + 0.22 * sin(tha * 3.1 + uArmPhase[k]));
            float d = d0 + (nMacro - 0.5) * sigBase * 0.8 + (mR - 0.5) * wEnv * 0.95;
            float u = d / wEnv;
            float au = abs(u);
            if (au > 4.0) continue;
            float tap = smoothstep(uArmRMin[k], uArmRMin[k] + 2400.0, r) * (1.0 - smoothstep(uArmRMax[k] - 4500.0, uArmRMax[k], r));
            tap *= smoothstep(uArmATMin[k], uArmATMin[k] + 0.22, tha) * (1.0 - smoothstep(uArmATMax[k] - 0.22, uArmATMax[k], tha));
            if (tap < 0.002) continue;

            float u2 = u * u;
            float win = 1.0 - smoothstep(1.9, 3.0, au);
            float core = exp(-0.5 * u2 * 1.2);
            float body = exp(-0.5 * u2 * 0.42);
            float segA = 0.48 + 0.52 * smoothstep(0.28, 0.72, nMacro * 0.5 + segMacro * 0.5);
            float wBase = tap * uArmW[k] * segA;

            // 高对比云团 + 亮丝脊（薄层内不被视线平均冲淡）
            armBlue += wBase * win * (body * (0.30 + 1.30 * clM * (0.45 + 0.75 * clF)) + core * (0.35 * clM + 1.60 * fil));

            // 沿臂向拉伸的羽状云丝（主要在臂体外半侧采样，内脊省一次纹理读取）
            if (au > 0.55) {
              float spurN = texture(uNebula3D, vec3(d * 0.0011, tha * 2.6, r * 0.00023) + vec3(0.17, 0.63, 0.29)).a;
              float spur = smoothstep(0.46, 0.74, spurN) * exp(-0.5 * u2 * 0.14) * tap * uArmW[k];
              armBlue += spur * (0.40 + 0.85 * clF) * 0.62;
            }

            // 玫瑰 Hα 沿局部亮云结点缀
            float hiiPocket = smoothstep(0.58, 0.88, clM * 0.62 + segMacro * 0.38);
            armHii += wBase * win * (core * 0.7 + body * 0.3) * hiiPocket * (0.35 + 0.85 * clF);

            // 窄内缘暗尘埃沟 + 丝缕尘埃网
            float laneOff = d + wEnv * 0.55 + (mA - 0.5) * wEnv * 0.5;
            float laneW = wEnv * 0.18;
            float lane = exp(-0.5 * (laneOff * laneOff) / (laneW * laneW));
            armDust += tap * uArmW[k] * win * (lane * (0.7 + 1.0 * clF) + body * clF * dustWeb * 0.45);

            if (hovered) hoverGlow += wBase * win * (core + body * 0.4) * 0.5;
          }
        }

        float patchDisc = smoothstep(0.25, 0.78, segMacro * 0.55 + nMacro * 0.45);
        float diskBlue = diskBgEnv * (0.36 + 0.36 * patchDisc + 0.22 * clM * clF);
        // Hα 亮区局部压低蓝连续谱，避免“蓝+粉”混成紫灰色
        float hiiSuppress = clamp(armHii * 0.55, 0.0, 0.38);
        float blueGlow = armBlue * (1.0 - hiiSuppress) * yEnv + diskBlue + hoverGlow * uHoverGain * 0.30;
        float hii = armHii * yEnv + diskBgEnv * clF * 0.04;
        float diskDust = diskBgEnv * (0.12 + 0.55 * dustWeb * clF);
        float dust = (armDust + diskDust + blueGlow * 0.15) * yDust * smoothstep(2400.0, 6000.0, r);

        float warmIn = exp(-0.5 * (r * r) / (21000.0 * 21000.0)) * yEnv * smoothstep(2300.0, 6800.0, r) * (0.26 + 0.30 * patchDisc);

        return vec4(blueGlow, hii, warmIn, dust);
      }

      // 三维高斯椭球 exp(-0.5*Q(t)) 沿射线的闭式精确线积分（用于银棒/核球/中心核，不占步进循环）
      float gaussInteg(vec3 ro, vec3 rd, vec3 sa) {
        vec3 inv2 = 1.0 / (sa * sa);
        float A = dot(rd * rd, inv2);
        float B = dot(ro * rd, inv2);
        float C = dot(ro * ro, inv2);
        float qmin = max(C - B * B / max(A, 1e-12), 0.0);
        return exp(-0.5 * qmin) * sqrt(6.2831853 / max(A, 1e-12));
      }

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
        if (uExposure < 0.003) discard;
        vec3 rd = normalize(vLocalPos - uCamLocal);
        vec3 ro = uCamLocal;
        vec2 hit = hitBox(ro, rd);

        // 与薄盘层 y∈[-1150,1150]、银盘圆柱 r<=57500 解析求交：垂直步长恒定，步数全花在薄盘内
        float sry = abs(rd.y) < 1e-6 ? 1e-6 : rd.y;
        float ya = (-1150.0 - ro.y) / sry;
        float yb = ( 1150.0 - ro.y) / sry;
        float ty0 = min(ya, yb), ty1 = max(ya, yb);

        float ca = rd.x * rd.x + rd.z * rd.z;
        float cb = 2.0 * (ro.x * rd.x + ro.z * rd.z);
        float cc = ro.x * ro.x + ro.z * ro.z - 57500.0 * 57500.0;
        float tc0 = -1e9, tc1 = 1e9;
        if (ca > 1e-8) {
          float disc = cb * cb - 4.0 * ca * cc;
          if (disc <= 0.0) discard;
          float sq = sqrt(disc);
          tc0 = (-cb - sq) / (2.0 * ca);
          tc1 = (-cb + sq) / (2.0 * ca);
        } else if (cc > 0.0) {
          discard;
        }

        float t0 = max(max(max(hit.x, tc0), ty0), 0.0);
        float t1 = min(min(hit.y, tc1), ty1);

        vec3 accum = vec3(0.0);
        vec3 trans = vec3(1.0);
        if (t1 > t0) {
          float dt = (t1 - t0) / float(uSteps);
          float t = t0 + dt * 0.5;
          for (int i = 0; i < uSteps; i++) {
            vec3 p = ro + rd * t;
            vec4 dens = fieldAt(p);
            if (dens.x + dens.y + dens.z + dens.w > 1e-6) {
              float rr = length(p.xz);
              float innerWarm = clamp(1.0 - (rr - 8000.0) / 26000.0, 0.0, 1.0) * 0.42;
              vec3 armTint = mix(vec3(0.30, 0.56, 1.0), vec3(0.95, 0.80, 0.62), innerWarm);
              vec3 emBlue = armTint * dens.x * 0.00100 + vec3(1.0, 0.84, 0.62) * dens.x * 0.00006;
              vec3 emHii = mix(vec3(1.0, 0.24, 0.18), vec3(1.0, 0.38, 0.20), clamp(dens.y * 2.0, 0.0, 0.6)) * dens.y * 0.0014;
              vec3 emWarmIn = mix(vec3(1.0, 0.62, 0.28), vec3(1.0, 0.80, 0.50), clamp(dens.z * 1.5, 0.0, 1.0)) * dens.z * 0.00065;

              accum += trans * (emBlue + emHii + emWarmIn) * dt;
              float sigTau = dens.w * dt * 0.0042;
              trans *= exp(-vec3(sigTau * 1.35, sigTau * 1.0, sigTau * 0.66));
            }
            t += dt;
            if (trans.g < 0.04) break;
          }
        }

        // 银棒 + 核球 + 中心核：闭式高斯线积分（平滑暖金，不被薄盘层裁切），受前景尘埃适度消光
        vec3 roB = vec3(ro.x * uBarCos + ro.z * uBarSin, ro.y, -ro.x * uBarSin + ro.z * uBarCos);
        vec3 rdB = vec3(rd.x * uBarCos + rd.z * uBarSin, rd.y, -rd.x * uBarSin + rd.z * uBarCos);
        float intWarm = gaussInteg(roB, rdB, vec3(8200.0, 1250.0, 2350.0)) * 1.0
          + gaussInteg(ro, rd, vec3(3700.0, 1900.0, 2950.0)) * 0.85
          + gaussInteg(ro, rd, vec3(1150.0, 950.0, 1150.0)) * 0.70;
        vec3 pNear = ro + rd * max(dot(-ro, rd), 0.0);
        float mottC = texture(uNebula3D, pNear * (1.0 / 26000.0)).r;
        intWarm *= 0.72 + 0.52 * mottC;
        vec3 emWarmBar = mix(vec3(1.0, 0.58, 0.26), vec3(1.0, 0.80, 0.50), clamp(intWarm * 0.00007, 0.0, 1.0)) * 0.00019;
        accum += emWarmBar * intWarm * mix(vec3(1.0), trans, 0.75);

        accum = accum / (1.0 + accum * 0.48);
        float a = clamp(1.0 - (trans.r * 0.2126 + trans.g * 0.7152 + trans.b * 0.0722), 0.0, 0.88);
        vec3 col = accum * uExposure;
        a *= uExposure;
        if (max(col.r, max(col.g, col.b)) < 0.0015 && a < 0.004) discard;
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
