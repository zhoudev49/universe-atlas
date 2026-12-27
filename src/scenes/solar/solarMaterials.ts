import {
  CanvasTexture, MeshStandardMaterial, NoColorSpace, ShaderMaterial, Vector3, type Texture,
} from 'three';
import type { BodyKey } from '../../astro/bodies';

export type SolarSurfaceKey = BodyKey | 'moon';

interface SurfaceLook {
  contrast: number;
  saturation: number;
  brightness: number;
  roughness: number;
  specular: number;
  limb: number;
  highlight: number;
  haze: [number, number, number];
  hazeStrength: number;
  hazePower: number;
  hazeFill: number;
  detail?: { strength: number; scale: [number, number, number]; flow: number };
}

/**
 * 外观配置按天体集中管理：岩质/冰质行星保留硬朗的明暗交界与地表细节，
 * 云层和巨行星用低对比度流纹 + 前向散射雾层，避免所有天体都像同一个塑料球。
 * 数值按真实天文观感标定：收饱和度/亮度、压高光与雾层，让颜色落在可见光下的柔和区间。
 */
const LOOKS: Record<SolarSurfaceKey, SurfaceLook> = {
  mercury: {
    contrast: 1.22, saturation: 0.78, brightness: 1.02, roughness: 0.94, specular: 0.6,
    limb: 0.14, highlight: 0.07, haze: [0.72, 0.66, 0.58], hazeStrength: 0, hazePower: 3, hazeFill: 0,
  },
  venus: {
    contrast: 0.78, saturation: 0.20, brightness: 1.2, roughness: 0.88, specular: 0.22,
    limb: 0.22, highlight: 0.06, haze: [0.98, 0.96, 0.90], hazeStrength: 0.22, hazePower: 1.7, hazeFill: 0.035,
    detail: { strength: 0.62, scale: [2.2, 8.5, 2.2], flow: 0.007 },
  },
  earth: {
    contrast: 1.05, saturation: 1.02, brightness: 1.02, roughness: 0.9, specular: 0.34,
    limb: 0.1, highlight: 0.18, haze: [0.31, 0.57, 1.0], hazeStrength: 0.24, hazePower: 2.7, hazeFill: 0.09,
  },
  mars: {
    contrast: 0.98, saturation: 0.56, brightness: 0.97, roughness: 0.94, specular: 0.14,
    limb: 0.15, highlight: 0.04, haze: [1.0, 0.80, 0.66], hazeStrength: 0.075, hazePower: 2.4, hazeFill: 0.012,
  },
  jupiter: {
    contrast: 1.09, saturation: 1.0, brightness: 1.02, roughness: 0.93, specular: 0.18,
    limb: 0.27, highlight: 0.05, haze: [1.0, 0.86, 0.70], hazeStrength: 0.075, hazePower: 2.6, hazeFill: 0.02,
    detail: { strength: 0.085, scale: [2.2, 15, 2.2], flow: 0.003 },
  },
  saturn: {
    contrast: 1.16, saturation: 1.05, brightness: 0.90, roughness: 0.92, specular: 0.16,
    limb: 0.20, highlight: 0.045, haze: [1.0, 0.90, 0.72], hazeStrength: 0.22, hazePower: 2.1, hazeFill: 0.06,
    detail: { strength: 0.36, scale: [1.8, 18, 1.8], flow: 0.004 },
  },
  uranus: {
    contrast: 1.04, saturation: 0.82, brightness: 0.90, roughness: 0.91, specular: 0.16,
    limb: 0.48, highlight: 0.04, haze: [0.50, 0.84, 0.96], hazeStrength: 0.12, hazePower: 2.5, hazeFill: 0.012,
    detail: { strength: 0.58, scale: [1.8, 10.5, 1.8], flow: 0.004 },
  },
  neptune: {
    contrast: 1.09, saturation: 0.86, brightness: 1.0, roughness: 0.91, specular: 0.18,
    limb: 0.37, highlight: 0.045, haze: [0.23, 0.43, 0.78], hazeStrength: 0.15, hazePower: 2.7, hazeFill: 0.012,
    detail: { strength: 0.52, scale: [2, 12.5, 2], flow: 0.005 },
  },
  pluto: {
    contrast: 0.86, saturation: 0.80, brightness: 1.42, roughness: 0.94, specular: 0.12,
    limb: 0.18, highlight: 0.035, haze: [0.55, 0.70, 0.88], hazeStrength: 0.05, hazePower: 2.8, hazeFill: 0.02,
  },
  moon: {
    contrast: 1.18, saturation: 0.72, brightness: 1.05, roughness: 0.96, specular: 0.35,
    limb: 0.15, highlight: 0.06, haze: [0.8, 0.78, 0.74], hazeStrength: 0, hazePower: 3, hazeFill: 0,
  },
};

const SOLAR_FRAGMENT_PARS = /* glsl */ `
  uniform float uLookContrast;
  uniform float uLookSaturation;
  uniform float uLookBrightness;
  uniform float uLookSpecular;
  uniform float uLookLimb;
  uniform float uLookHighlight;
  uniform vec3 uHazeColor;
  uniform float uHazeStrength;
  uniform float uHazePower;
  uniform float uHazeFill;
  uniform float uDetailStrength;
  uniform vec3 uDetailScale;
  uniform float uDetailFlow;
  uniform float uDetailTime;
  varying vec3 vSolarLocal;
  varying vec3 vSolarWorldPos;
  varying vec3 vSolarWorldNormal;

  float solHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float solNoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(solHash(i), solHash(i + vec3(1, 0, 0)), f.x),
          mix(solHash(i + vec3(0, 1, 0)), solHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(solHash(i + vec3(0, 0, 1)), solHash(i + vec3(1, 0, 1)), f.x),
          mix(solHash(i + vec3(0, 1, 1)), solHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float solFbm(vec3 p) {
    float value = 0.0;
    float amplitude = 0.56;
    for (int i = 0; i < 3; i++) {
      value += solNoise(p) * amplitude;
      p = p * 2.07 + vec3(11.7, 5.3, 8.1);
      amplitude *= 0.5;
    }
    return value;
  }
`;

function solidTexture(hex: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const context = canvas.getContext('2d')!;
  context.fillStyle = hex;
  context.fillRect(0, 0, 8, 8);
  return new CanvasTexture(canvas);
}

const SUN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vLocal;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vLocal = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const SUN_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vLocal;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  float sunHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float sunNoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(sunHash(i), sunHash(i + vec3(1, 0, 0)), f.x),
          mix(sunHash(i + vec3(0, 1, 0)), sunHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(sunHash(i + vec3(0, 0, 1)), sunHash(i + vec3(1, 0, 1)), f.x),
          mix(sunHash(i + vec3(0, 1, 1)), sunHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  void main() {
    vec3 p = normalize(vLocal);
    float mu = max(dot(normalize(vNormalView), normalize(vViewDir)), 0.0);
    vec3 photosphere = texture2D(uMap, vUv).rgb;
    float textureLuma = dot(photosphere, vec3(0.2126, 0.7152, 0.0722));

    // 光球贴图提供大尺度黑子/谱斑；米粒组织只叠加可见尺度的细胞边界与缓慢翻涌。
    float t = uTime;
    vec3 drift = vec3(t * 0.014, 0.0, t * 0.008);
    float grainMid = sunNoise(p * 56.0 + vec3(p.y * 0.8, 0.0, p.z * 0.6) + drift);
    float grainFine = sunNoise(p * 118.0 - drift * 1.35);
    float grainMicro = sunNoise(p * 252.0 + drift * 0.7);
    float granules = grainMid * 0.52 + grainFine * 0.31 + grainMicro * 0.17;
    float cellRims = smoothstep(0.3, 0.7, granules);
    // 近景亮面会把细噪声放大成暗针尖：收窄并抬高颗粒对比，只留柔和的暖色起伏。
    float granulation = 0.975 + (granules - 0.5) * 0.085 + (cellRims - 0.5) * 0.055;

    // 将深橙的贴图亮斑推向金黄至暖白，边缘保留黑体辐射式的橙红临边。
    float hot = smoothstep(0.24, 0.76, textureLuma);
    vec3 golden = vec3(1.06, 0.95, 0.78);
    vec3 warmWhite = vec3(1.06, 1.03, 0.96);
    vec3 warm = mix(golden, warmWhite, hot);
    vec3 limbColor = mix(vec3(0.95, 0.72, 0.45), vec3(1.03, 0.97, 0.88), pow(mu, 0.55));
    float limb = mix(0.3, 1.0, pow(mu, 0.5));
    float mapDetail = 0.76 + smoothstep(0.04, 0.68, textureLuma) * 0.46;
    vec3 base = mix(photosphere, warm, 0.62);
    vec3 color = base * limbColor * granulation * mapDetail * limb * 1.42;
    // 柔和的高光肩部：亮区不至于直接削平成纯白，仍保留对流胞层次。
    color = color / (1.0 + color * 0.18) * 1.2;
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface SunMaterialControls {
  material: ShaderMaterial;
  setMap(texture: Texture): void;
  update(timeSeconds: number): void;
}

export function createSunMaterial(initialMap: Texture): SunMaterialControls {
  const material = new ShaderMaterial({
    uniforms: { uMap: { value: initialMap }, uTime: { value: 0 } },
    vertexShader: SUN_VERTEX,
    fragmentShader: SUN_FRAGMENT,
  });
  return {
    material,
    setMap(texture): void { material.uniforms.uMap.value = texture; },
    update(timeSeconds): void { material.uniforms.uTime.value = timeSeconds; },
  };
}

export interface EarthMaterialControls {
  sunLocal: { value: Vector3 };
  nightMap: { value: Texture };
  oceanMask: { value: Texture };
  cloudMap: { value: Texture };
}

/** 在标准 PBR 光照上添加夜光与海洋粗糙度；保留 Three.js 的日照、色调映射和雾管线。 */
export function enhanceEarthMaterial(material: MeshStandardMaterial): EarthMaterialControls {
  const controls: EarthMaterialControls = {
    sunLocal: { value: new Vector3(1, 0, 0) },
    nightMap: { value: solidTexture('#000000') },
    oceanMask: { value: solidTexture('#000000') },
    cloudMap: { value: solidTexture('#000000') },
  };
  attachSolarLook(material, 'earth', { earth: controls });
  return controls;
}

/** 从白昼图的蓝色通道提取海洋，避免把陆地当成镜面；结果是数据掩膜，不是颜色贴图。 */
export function makeEarthOceanMask(dayMap: Texture): CanvasTexture {
  const image = dayMap.image as CanvasImageSource & { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const r = pixels.data[i], g = pixels.data[i + 1], b = pixels.data[i + 2];
    const blueExcess = Math.max(0, Math.min(1, (b - Math.max(r, g) - 3) / 38));
    const notIce = Math.max(0, Math.min(1, (225 - Math.min(r, g, b)) / 100));
    const value = Math.round(255 * blueExcess * notIce);
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export interface SaturnMaterialControls {
  bodySunLocal: { value: Vector3 };
  ringSunLocal: { value: Vector3 };
}

/** 土星本体接收环影，环面接收行星影；无需为点光源渲染六个阴影立方体。 */
export function addSaturnShadows(body: MeshStandardMaterial, ring: MeshStandardMaterial): SaturnMaterialControls {
  const controls: SaturnMaterialControls = {
    bodySunLocal: { value: new Vector3(1, 0, 0) },
    ringSunLocal: { value: new Vector3(1, 0, 0) },
  };
  attachSolarLook(body, 'saturn', { saturn: controls });

  ring.onBeforeCompile = (shader) => {
    shader.uniforms.uRingSunLocal = controls.ringSunLocal;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRingLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRingLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec3 vRingLocal;
        uniform vec3 uRingSunLocal;
      `)
      .replace('#include <opaque_fragment>', /* glsl */ `
        vec3 ringToCenter = -vRingLocal;
        vec3 ringSun = normalize(uRingSunLocal);
        float towardSun = dot(ringToCenter, ringSun);
        float missRadius = length(ringToCenter - ringSun * towardSun);
        float planetShadow = step(0.0, towardSun) * (1.0 - smoothstep(0.94, 1.02, missRadius));
        outgoingLight *= 1.0 - planetShadow * 0.84;
        #include <opaque_fragment>
      `);
  };
  ring.customProgramCacheKey = () => 'saturn-planet-shadow-v2';
  return controls;
}

/** 其它行星与月球共用的 PBR 外观增强；只调用一次，避免多个 onBeforeCompile 互相覆盖。 */
export function enhancePlanetMaterial(material: MeshStandardMaterial, key: SolarSurfaceKey): void {
  attachSolarLook(material, key, {});
}

/** 每帧推进气态行星/金星云顶的细微流纹；贴图本身仍随自转容器旋转。 */
export function tickPlanetMaterial(material: MeshStandardMaterial, seconds: number): void {
  const uniform = material.userData.solarTimeUniform as { value: number } | undefined;
  if (uniform) uniform.value = seconds;
}

function attachSolarLook(
  material: MeshStandardMaterial,
  key: SolarSurfaceKey,
  extras: { earth?: EarthMaterialControls; saturn?: SaturnMaterialControls },
): void {
  const look = LOOKS[key];
  material.roughness = look.roughness;
  material.metalness = 0;
  const earth = extras.earth;
  const saturn = extras.saturn;
  const detail = look.detail;

  material.onBeforeCompile = (shader) => {
    const time = { value: 0 };
    material.userData.solarTimeUniform = time;
    shader.uniforms.uLookContrast = { value: look.contrast };
    shader.uniforms.uLookSaturation = { value: look.saturation };
    shader.uniforms.uLookBrightness = { value: look.brightness };
    shader.uniforms.uLookSpecular = { value: look.specular };
    shader.uniforms.uLookLimb = { value: look.limb };
    shader.uniforms.uLookHighlight = { value: look.highlight };
    shader.uniforms.uHazeColor = { value: new Vector3(...look.haze) };
    shader.uniforms.uHazeStrength = { value: look.hazeStrength };
    shader.uniforms.uHazePower = { value: look.hazePower };
    shader.uniforms.uHazeFill = { value: look.hazeFill };
    shader.uniforms.uDetailStrength = { value: detail?.strength ?? 0 };
    shader.uniforms.uDetailScale = { value: new Vector3(...(detail?.scale ?? [1, 1, 1])) };
    shader.uniforms.uDetailFlow = { value: detail?.flow ?? 0 };
    shader.uniforms.uDetailTime = time;

    if (earth) {
      shader.uniforms.uEarthSunLocal = earth.sunLocal;
      shader.uniforms.uEarthNightMap = earth.nightMap;
      shader.uniforms.uEarthOceanMask = earth.oceanMask;
      shader.uniforms.uEarthCloudMap = earth.cloudMap;
    }
    if (saturn) shader.uniforms.uSaturnSunLocal = saturn.bodySunLocal;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec3 vSolarLocal;
        varying vec3 vSolarWorldPos;
        varying vec3 vSolarWorldNormal;
        varying vec3 vEarthLocal;
        varying vec3 vSaturnLocal;
      `)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vSolarLocal = position;
      `)
      .replace('#include <project_vertex>', /* glsl */ `
        #include <project_vertex>
        vec4 solarWorldPosition = modelMatrix * vec4(transformed, 1.0);
        vSolarWorldPos = solarWorldPosition.xyz;
        vSolarWorldNormal = normalize(mat3(modelMatrix) * normal);
      `);

    let common = SOLAR_FRAGMENT_PARS;
    if (earth) {
      common += /* glsl */ `
        varying vec3 vEarthLocal;
        uniform vec3 uEarthSunLocal;
        uniform sampler2D uEarthNightMap;
        uniform sampler2D uEarthOceanMask;
        uniform sampler2D uEarthCloudMap;
      `;
    }
    if (saturn) {
      common += /* glsl */ `
        varying vec3 vSaturnLocal;
        uniform vec3 uSaturnSunLocal;
      `;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + common);

    if (earth) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvEarthLocal = position;',
      );
    }
    if (saturn) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSaturnLocal = position;',
      );
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec3 saturnSun = normalize(uSaturnSunLocal);
        float crossing = -vSaturnLocal.y / (abs(saturnSun.y) < 0.015 ? 0.015 : saturnSun.y);
        vec2 ringHit = vSaturnLocal.xz + saturnSun.xz * crossing;
        float ringRadius = length(ringHit);
        float ringBand = smoothstep(1.24, 1.29, ringRadius) * (1.0 - smoothstep(2.28, 2.35, ringRadius));
        float cassini = smoothstep(1.91, 1.95, ringRadius) * (1.0 - smoothstep(2.01, 2.05, ringRadius));
        float ringShadow = step(0.0, crossing) * ringBand * (1.0 - cassini * 0.82) * 0.64;
        diffuseColor.rgb *= 1.0 - ringShadow;
      `);
    }

    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
      #include <map_fragment>
      vec3 solBase = diffuseColor.rgb;
      float solLuma = dot(solBase, vec3(0.2126, 0.7152, 0.0722));
      solBase = max(vec3(0.0), mix(vec3(solLuma), solBase, uLookSaturation));
      solBase = max(vec3(0.0), (solBase - vec3(0.16)) * uLookContrast + vec3(0.16));
      solBase *= uLookBrightness;
      if (uDetailStrength > 0.0001) {
        vec3 solDir = normalize(vSolarLocal);
        float flowShift = uDetailTime * uDetailFlow;
        float flowBig = solFbm(solDir * uDetailScale + vec3(flowShift * 0.6, flowShift * 0.18, flowShift));
        float flowFine = solFbm(solDir * uDetailScale * 2.3 + vec3(-flowShift * 0.5, flowShift * 0.1, flowShift * 1.4));
        float wisps = (flowBig - 0.5) * 0.72 + (flowFine - 0.5) * 0.28;
        solBase *= 1.0 + wisps * uDetailStrength;
        solBase += vec3(0.045, 0.03, 0.012) * wisps * uDetailStrength;
      }
      diffuseColor.rgb = solBase;
    `);

    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', /* glsl */ `
      #include <roughnessmap_fragment>
      ${earth ? /* glsl */ `
        float earthOcean = texture2D(uEarthOceanMask, vMapUv).r;
        roughnessFactor = mix(0.91, 0.32, earthOcean);
      ` : ''}
    `);

    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', /* glsl */ `
      #include <lights_fragment_end>
      reflectedLight.directSpecular *= uLookSpecular;
      reflectedLight.indirectSpecular *= uLookSpecular;
    `);

    let emissive = /* glsl */ `
      vec3 solN = normalize(vSolarWorldNormal);
      vec3 solV = normalize(cameraPosition - vSolarWorldPos);
      vec3 solL = normalize(-vSolarWorldPos);
      float solDay = smoothstep(-0.22, 0.42, dot(solN, solL));
      float solNdV = clamp(dot(solN, solV), 0.0, 1.0);
      float solRim = pow(1.0 - solNdV, uHazePower);
      totalEmissiveRadiance += uHazeColor * solRim * solDay * uHazeStrength;
      totalEmissiveRadiance += uHazeColor * solBase * uHazeFill * (0.2 + 0.8 * solDay);
    `;
    if (earth) {
      emissive += /* glsl */ `
        float earthDay = dot(normalize(vEarthLocal), normalize(uEarthSunLocal));
        float earthNight = 1.0 - smoothstep(-0.20, 0.14, earthDay);
        vec3 earthCities = texture2D(uEarthNightMap, vMapUv).rgb;
        float earthClouds = texture2D(uEarthCloudMap, vMapUv).r;
        // 夜面城市灯光是静态示意贴图，按静态云量做遮挡
        float earthCloudOcclusion = 1.0 - earthClouds * 0.68;
        totalEmissiveRadiance += earthCities * earthNight * earthCloudOcclusion * 1.9;
      `;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n' + emissive);

    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
      /* glsl */ `
        float solLimb = mix(1.0, pow(clamp(dot(normalize(vSolarWorldNormal), normalize(cameraPosition - vSolarWorldPos)), 0.0, 1.0), 0.48), uLookLimb);
        vec3 solLit = (totalDiffuse + totalSpecular) * solLimb;
        vec3 outgoingLight = solLit + totalEmissiveRadiance;
        outgoingLight = outgoingLight / (1.0 + outgoingLight * uLookHighlight);
      `,
    );
  };
  material.customProgramCacheKey = () => `solar-look-v3-${key}`;
}

/** 高光掩膜与云图是数据纹理，不做 sRGB 解码。 */
export function markDataTexture(texture: Texture): void {
  texture.colorSpace = NoColorSpace;
}
