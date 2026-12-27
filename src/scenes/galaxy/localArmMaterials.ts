/** 本地臂三维体积星云 + 尘埃消光材质（替代离散椭球团块和黑色带状网格）。
 *
 *  所有计算在模型局部坐标（单位 L_UNIT = 5000 光年）进行，坐标与 regions.ts 的 local 对数螺线严格同源：
 *  - 体积材质：沿视线做 3D 光线步进，在同一坐标系里叠加 OB 星协蓝白辉光、Hα 玫瑰色电离细丝网络，
 *    并按比尔-朗伯定律 exp(-τ) 逐段累积尘埃消光（近处尘埃自然遮挡远处星云，产生连续而碎裂的暗沟）。
 *  - 星点材质：黑体色温小点源（屏幕 1~4px 锐利星点），沿星点到相机方向积分 6 段尘埃光学厚度，
 *    使尘埃背后的星点不仅变暗而且偏红（星际消光与红化），旋转视角时遮挡关系真实变化。
 *
 *  颜色直接输出显示 sRGB（与 regionHaze / blenderMaterials 一致），不写 colorspace_fragment。
 *
 *  性能设计：物理公式与配色保持不变；差异参数走 uniform 保证源码恒定；3D 噪声纹理一次采样替代
 *  多次哈希 FBM/ridge；uniform int uSteps 防止驱动将体积循环展开；包络解析上界判空前置以跳过无效采样。
 */

import { BackSide, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3 } from 'three';
import { NOISE3D_GLSL, getVolumeNoise3DTexture } from './volumeNoise3D';

export interface LocalArmVolumeParams {
  boxMin: [number, number, number];
  boxMax: [number, number, number];
  lUnit: number;
  centerX: number;
  centerZ: number;
  r0: number;
  tanPitch: number;
  phase?: number;
  thMin: number;
  thMax: number;
  widthScale?: number;
  steps?: number;
}

export function makeLocalArmVolumeMaterial(params: LocalArmVolumeParams): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uNoise3D: { value: getVolumeNoise3DTexture() },
      uSteps: { value: params.steps ?? 64 },
      uBoxMin: { value: new Vector3(...params.boxMin) },
      uBoxMax: { value: new Vector3(...params.boxMax) },
      uCamLocal: { value: new Vector3(0, 0, 5) },
      uTime: { value: 0 },
      uExposure: { value: 1 },
      uWidthScale: { value: params.widthScale ?? 1 },
      uCenterX: { value: params.centerX },
      uCenterZ: { value: params.centerZ },
      uLUnit: { value: params.lUnit },
      uR0: { value: params.r0 },
      uTanPitch: { value: params.tanPitch },
      uPhase: { value: params.phase ?? 0 },
      uThMin: { value: params.thMin },
      uThMax: { value: params.thMax },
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
      uniform float uTime, uExposure, uWidthScale;
      uniform float uCenterX, uCenterZ, uLUnit, uR0, uTanPitch, uPhase, uThMin, uThMax;
      uniform int uSteps;
      varying vec3 vLocalPos;
      ${NOISE3D_GLSL}

      vec3 armCoords(vec3 p) {
        vec2 xz = vec2(uCenterX + p.x * uLUnit, uCenterZ + p.z * uLUnit);
        float r = max(length(xz), 1000.0);
        float th = atan(xz.y, xz.x);
        float k = floor((uThMin - th) / 6.2831853);
        th += k * 6.2831853;
        if (th < uThMin) th += 6.2831853;
        float rC = uR0 * exp(uTanPitch * (th - uPhase));
        float s = (th - uThMin) / (uThMax - uThMin);
        float lat = (r - rC) / uLUnit;
        float yc = 0.022 * sin(th * 5.1) + 0.012 * sin(th * 12.3 + 1.2);
        return vec3(s, lat, p.y - yc);
      }

      // Density field returns: x = emission glow density, y = HII filament density, z = dust optical density
      vec3 fieldAt(vec3 p) {
        vec3 ac = armCoords(p);
        float s = ac.x;
        float lat = ac.y;
        float y = ac.z;
        if (s < -0.05 || s > 1.05 || abs(lat) > 0.95 || abs(y) > 0.42) return vec3(0.0);

        float taper = smoothstep(-0.02, 0.12, s) * (1.0 - smoothstep(0.86, 1.03, s));
        float cy = 0.072 + 0.028 * s;
        float cLat = (0.14 + 0.05 * s) * uWidthScale;
        float envelope = exp(-0.5 * (lat * lat) / (cLat * cLat)) * exp(-0.5 * (y * y) / (cy * cy));

        float spurLat = lat - (0.22 + 0.10 * sin(s * 9.0)) * smoothstep(0.15, 0.55, s);
        float spur = exp(-0.5 * (spurLat * spurLat) / (0.075 * 0.075)) * exp(-0.5 * (y * y) / (cy * cy * 0.8))
                   * smoothstep(0.08, 0.35, s) * (1.0 - smoothstep(0.7, 0.98, s)) * 0.55;

        // Exact analytic upper bounds on emission & dust prior to any noise texture sampling.
        float obMax = envelope * 1.4 + spur * 1.2;
        float hiiMax = 1.66 * (envelope * 0.9 + spur * 0.8) + envelope * 0.32;
        float laneShiftBase = -0.048 + 0.028 * sin(s * 17.0 + 0.8);
        float dlLane = max(abs(lat - laneShiftBase) - 0.008, 0.0);
        float laneYEff = max(abs(y) - 0.01, 0.0);
        float laneCrossMax = exp(-0.5 * (dlLane * dlLane) / (0.042 * 0.042)) * exp(-0.5 * (laneYEff * laneYEff) / (0.019 * 0.019));
        float dl2 = abs(lat - (0.11 + 0.03 * sin(s * 21.0)));
        float lane2Max = exp(-0.5 * (dl2 * dl2) / (0.024 * 0.024)) * exp(-0.5 * (laneYEff * laneYEff) / (0.015 * 0.015))
                       * smoothstep(0.05, 0.2, s) * (1.0 - smoothstep(0.62, 0.85, s)) * 0.7;
        float dlBroad = max(abs(lat - laneShiftBase) - 0.008, 0.0);
        float dustBroadMax = exp(-0.5 * (dlBroad * dlBroad) / (0.13 * 0.13)) * exp(-0.5 * (y * y) / (0.05 * 0.05));
        float dustMax = laneCrossMax * 2.15 + lane2Max + dustBroadMax * 0.38;
        if (taper * (obMax + hiiMax + dustMax) < 0.0005) return vec3(0.0);

        float clumpMask = fbm3(vec3(s * 13.0, lat * 2.5, y * 2.0) + vec3(3.1, 0.0, 1.7));
        float patchMask = smoothstep(0.24, 0.74, clumpMask);

        vec3 q = vec3(p.x * 3.6, p.y * 7.5, p.z * 3.6) + vec3(lat * 3.0, 0.0, -lat * 2.0);
        vec3 warp = vec3(n3(q * 0.85 + 2.1), n3(q * 0.85 + 7.3), n3(q * 0.85 + 13.9)) - 0.5;
        float gasN = fbm3(q * 1.35 + warp * 1.6);
        float filN = ridge3(q * 2.2 + warp * 2.4);

        float obGlow = envelope * (0.22 + 0.78 * patchMask) * (0.45 + 0.95 * gasN) + spur * (0.4 + 0.8 * gasN);

        float hiiPocket = smoothstep(0.50, 0.74, clumpMask + 0.16 * gasN - 0.04 * abs(lat));
        float haloPocket = smoothstep(0.44, 0.72, clumpMask + 0.10 * gasN);
        float hiiFil = (pow(filN, 3.4) * 1.5 + 0.16 * gasN * gasN) * hiiPocket * (envelope * 0.9 + spur * 0.8);
        float hiiHalo = gasN * gasN * haloPocket * envelope * 0.32;

        float laneShift = -0.048 + 0.028 * sin(s * 17.0 + 0.8) + 0.016 * (gasN - 0.5);
        float laneLat = lat - laneShift;
        float laneY = y - 0.010 * sin(s * 31.0);
        float laneCross = exp(-0.5 * (laneLat * laneLat) / (0.042 * 0.042)) * exp(-0.5 * (laneY * laneY) / (0.019 * 0.019));
        float lane2Lat = lat - (0.11 + 0.03 * sin(s * 21.0));
        float lane2 = exp(-0.5 * (lane2Lat * lane2Lat) / (0.024 * 0.024)) * exp(-0.5 * (laneY * laneY) / (0.015 * 0.015))
                    * smoothstep(0.05, 0.2, s) * (1.0 - smoothstep(0.62, 0.85, s)) * 0.7;
        float dustBreak = smoothstep(0.28, 0.72, gasN + 0.22 * filN);
        float dustFil = pow(filN, 2.6);
        float dustBroad = exp(-0.5 * (laneLat * laneLat) / (0.13 * 0.13)) * exp(-0.5 * (y * y) / (0.05 * 0.05));
        float dust = (laneCross * (0.35 + 1.8 * dustFil) * dustBreak + lane2 * dustBreak + dustBroad * dustFil * 0.38) * taper;

        return vec3(obGlow * taper, (hiiFil + hiiHalo) * taper, dust);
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
        vec3 rd = normalize(vLocalPos - uCamLocal);
        vec3 ro = uCamLocal;
        vec2 hit = hitBox(ro, rd);
        float t0 = max(hit.x, 0.0);
        float t1 = hit.y;
        if (t1 <= t0) discard;

        float dt = (t1 - t0) / float(uSteps);
        float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        float t = t0 + dt * jitter;

        vec3 accum = vec3(0.0);
        vec3 trans = vec3(1.0);
        float alphaAcc = 0.0;
        for (int i = 0; i < uSteps; i++) {
          vec3 p = ro + rd * t;
          vec3 dens = fieldAt(p);
          if (dens.x + dens.y + dens.z > 1e-6) {
            vec3 emBlue = vec3(0.30, 0.56, 1.0) * dens.x * 0.50 + vec3(0.95, 0.72, 0.44) * dens.x * 0.08;
            vec3 emHii = mix(vec3(1.0, 0.09, 0.20), vec3(1.0, 0.26, 0.12), clamp(dens.y * 0.28, 0.0, 0.45)) * dens.y * 3.6;
            float sigma = dens.z * 15.0;
            accum += trans * (emBlue + emHii) * dt * 5.2;
            trans *= exp(-vec3(sigma * 1.24, sigma * 1.0, sigma * 0.74) * dt);
            alphaAcc = 1.0 - (trans.r * 0.2126 + trans.g * 0.7152 + trans.b * 0.0722);
          }
          t += dt;
          if (trans.g < 0.008) break;
        }
        accum = accum / (1.0 + accum * 0.62);
        vec3 col = accum * uExposure;
        float a = clamp(alphaAcc, 0.0, 0.95);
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

export function makeLocalArmStarsMaterial(params: LocalArmVolumeParams): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uNoise3D: { value: getVolumeNoise3DTexture() },
      uCamLocal: { value: new Vector3(0, 0, 5) },
      uTime: { value: 0 },
      uExposure: { value: 1 },
      uViewportH: { value: 900 },
      uCenterX: { value: params.centerX },
      uCenterZ: { value: params.centerZ },
      uLUnit: { value: params.lUnit },
      uR0: { value: params.r0 },
      uTanPitch: { value: params.tanPitch },
      uPhase: { value: params.phase ?? 0 },
      uThMin: { value: params.thMin },
      uThMax: { value: params.thMax },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aCR, aCG, aCB, aPhase;
      uniform vec3 uCamLocal;
      uniform float uTime, uExposure, uViewportH;
      uniform float uCenterX, uCenterZ, uLUnit, uR0, uTanPitch, uPhase, uThMin, uThMax;
      varying vec3 vColor;
      varying float vBright;
      ${NOISE3D_GLSL}

      float dustAt(vec3 p) {
        vec2 xz = vec2(uCenterX + p.x * uLUnit, uCenterZ + p.z * uLUnit);
        float r = max(length(xz), 1000.0);
        float th = atan(xz.y, xz.x);
        float k = floor((uThMin - th) / 6.2831853);
        th += k * 6.2831853;
        if (th < uThMin) th += 6.2831853;
        float rC = uR0 * exp(uTanPitch * (th - uPhase));
        float s = (th - uThMin) / (uThMax - uThMin);
        float lat = (r - rC) / uLUnit;
        float y = p.y - (0.022 * sin(th * 5.1) + 0.012 * sin(th * 12.3 + 1.2));
        float taper = smoothstep(-0.02, 0.12, s) * (1.0 - smoothstep(0.86, 1.03, s));
        float laneShift = -0.048 + 0.028 * sin(s * 17.0 + 0.8);
        float dl = lat - laneShift;
        float cross1 = exp(-0.5 * (dl * dl) / (0.042 * 0.042)) * exp(-0.5 * (y * y) / (0.021 * 0.021));
        float broad = exp(-0.5 * (dl * dl) / (0.13 * 0.13)) * exp(-0.5 * (y * y) / (0.05 * 0.05)) * 0.30;
        float n = n3(p * 16.0) * 0.65 + n3(p * 34.0) * 0.35;
        float brk = smoothstep(0.25, 0.72, n);
        return (cross1 * (0.3 + 1.6 * brk) + broad) * taper;
      }

      void main() {
        vec3 localStar = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        vec3 toCam = uCamLocal - localStar;
        float rayLen = length(toCam);
        float dtSeg = min(rayLen, 2.5) / 6.0;
        vec3 dir = toCam / max(rayLen, 1e-4);
        vec3 tau = vec3(0.0);
        for (int i = 0; i < 6; i++) {
          vec3 sampleP = localStar + dir * ((float(i) + 0.5) * dtSeg);
          float d = dustAt(sampleP);
          tau += vec3(1.22, 1.0, 0.74) * d * dtSeg * 4.6;
        }
        vColor = pow(max(vec3(aCR, aCG, aCB), vec3(0.0)), vec3(1.0 / 2.2));
        vColor *= exp(-tau * 1.45);

        float px = clamp(aSize * pow(34000.0 / max(-mv.z * uLUnit, 500.0), 0.26) * 1.35, 0.95, 3.8);
        gl_PointSize = px;
        vBright = clamp(0.36 + aSize * 0.26, 0.28, 1.05) * uExposure;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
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
