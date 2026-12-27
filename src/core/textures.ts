/** 程序化纹理兜底：真实贴图加载失败/缺失时，用 Canvas 生成可辨识的行星表面。 */

import { CanvasTexture, SRGBColorSpace, RepeatWrapping, ShaderMaterial, AdditiveBlending, type Texture } from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finish(canvas: HTMLCanvasElement): Texture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  return tex;
}

interface NoiseGrid {
  width: number;
  height: number;
  values: Float32Array;
}

/** 低分辨率随机场，双线性采样后能得到连续的云团，而不是一堆圆形色块。 */
function makeNoiseGrid(width: number, height: number, rnd: () => number): NoiseGrid {
  const values = new Float32Array(width * height);
  for (let i = 0; i < values.length; i++) values[i] = rnd();
  return { width, height, values };
}

function sampleNoise(grid: NoiseGrid, x: number, y: number): number {
  const gx = ((x % 1) + 1) % 1 * grid.width;
  const gy = Math.max(0, Math.min(1, y)) * (grid.height - 1);
  const x0 = Math.floor(gx) % grid.width;
  const x1 = (x0 + 1) % grid.width;
  const y0 = Math.floor(gy);
  const y1 = Math.min(grid.height - 1, y0 + 1);
  const tx = gx - Math.floor(gx);
  const ty = gy - y0;
  const a = grid.values[y0 * grid.width + x0] * (1 - tx) + grid.values[y0 * grid.width + x1] * tx;
  const b = grid.values[y1 * grid.width + x0] * (1 - tx) + grid.values[y1 * grid.width + x1] * tx;
  return a * (1 - ty) + b * ty;
}

function fbm(grids: NoiseGrid[], x: number, y: number): number {
  let value = 0;
  let weight = 0;
  let frequency = 1;
  let amplitude = 0.58;
  for (const grid of grids) {
    value += sampleNoise(grid, x * frequency, y * frequency) * amplitude;
    weight += amplitude;
    frequency *= 2;
    amplitude *= 0.5;
  }
  return value / weight;
}

function parseHexColor(value: string): [number, number, number] {
  const hex = value.replace('#', '');
  const normalized = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
function clamp01(value: number): number { return Math.max(0, Math.min(1, value)); }

function putPixel(data: Uint8ClampedArray, offset: number, rgb: [number, number, number]): void {
  data[offset] = Math.max(0, Math.min(255, Math.round(rgb[0])));
  data[offset + 1] = Math.max(0, Math.min(255, Math.round(rgb[1])));
  data[offset + 2] = Math.max(0, Math.min(255, Math.round(rgb[2])));
  data[offset + 3] = 255;
}

/**
 * 气态行星使用连续的多尺度噪声和被噪声扰动的纬向流；岩石行星用同一套噪声打底，再叠加有明暗方向的陨石坑。
 * 这样真实贴图加载前的画面也保持连续的球面细节，不会像随机贴上去的椭圆形贴纸。
 */
export function makePlanetTexture(colors: [string, string], gas: boolean, seed = 7): Texture {
  const [w, h] = [512, 256];
  const [canvas, ctx] = makeCanvas(w, h);
  const rnd = mulberry32(seed);
  const grids = [
    makeNoiseGrid(8, 5, rnd),
    makeNoiseGrid(16, 9, rnd),
    makeNoiseGrid(32, 17, rnd),
    makeNoiseGrid(64, 33, rnd),
  ];
  const c1 = parseHexColor(colors[0]);
  const c2 = parseHexColor(colors[1]);
  const image = ctx.createImageData(w, h);

  if (gas) {
    for (let y = 0; y < h; y++) {
      const ny = y / (h - 1);
      const latitude = ny - 0.5;
      for (let x = 0; x < w; x++) {
        const nx = x / w;
        const n = fbm(grids, nx * 1.15, ny * 1.1);
        // 低频扰动让带状边界产生气流的弯曲，高频噪声保留云层颗粒。
        const flow = Math.sin(ny * 26 + n * 5.2 + Math.sin(nx * 8 + n * 3) * 1.7);
        let t = 0.5 + flow * 0.20 + (n - 0.5) * 0.34;
        t += Math.sin(ny * 70 + n * 8) * 0.035;
        // 两极的大气更暗、更低对比，避免纹理在球体顶底出现硬边。
        const polarFade = Math.max(0, Math.abs(latitude) - 0.28) * 0.8;
        t = clamp01(t * (1 - polarFade) + 0.5 * polarFade);
        putPixel(image.data, (y * w + x) * 4, [
          lerp(c1[0], c2[0], t),
          lerp(c1[1], c2[1], t),
          lerp(c1[2], c2[2], t),
        ]);
      }
    }
    ctx.putImageData(image, 0, 0);

    // 低对比的涡旋和亮色云带，刻意保持柔和，避免与真实贴图产生明显风格断层。
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 7; i++) {
      const x = rnd() * w;
      const y = (0.16 + rnd() * 0.68) * h;
      const rx = 16 + rnd() * 42;
      const ry = 2 + rnd() * 6;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
      g.addColorStop(0, 'rgba(255,240,210,' + (0.035 + rnd() * 0.055).toFixed(3) + ')');
      g.addColorStop(0.45, 'rgba(255,220,180,' + (0.018 + rnd() * 0.025).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,220,180,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, (rnd() - 0.5) * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else {
    for (let y = 0; y < h; y++) {
      const ny = y / (h - 1);
      const latitude = ny - 0.5;
      for (let x = 0; x < w; x++) {
        const nx = x / w;
        const n = fbm(grids, nx, ny);
        const broad = Math.sin(nx * 5.5 + n * 2.0) * 0.08;
        let t = clamp01(0.24 + n * 0.68 + broad);
        // 岩石行星的极区通常更亮；这里采用柔和过渡，不画出两条直白的白边。
        const polar = Math.max(0, Math.abs(latitude) - 0.34) / 0.16;
        t = clamp01(t + polar * 0.14);
        putPixel(image.data, (y * w + x) * 4, [
          lerp(c1[0], c2[0], t),
          lerp(c1[1], c2[1], t),
          lerp(c1[2], c2[2], t),
        ]);
      }
    }
    ctx.putImageData(image, 0, 0);

    // 真实陨石坑由暗坑、亮侧坑缘和偏移的软阴影组成，避免“圆形斑点”观感。
    for (let i = 0; i < 180; i++) {
      const radius = 0.8 + Math.pow(rnd(), 2.15) * 12;
      const x = rnd() * w;
      const y = (0.04 + rnd() * 0.92) * h;
      const squash = 0.42 + rnd() * 0.52;
      const rotation = (rnd() - 0.5) * 0.45;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.scale(1, squash);
      const shade = 0.07 + rnd() * 0.16;
      const crater = ctx.createRadialGradient(-radius * 0.16, -radius * 0.14, radius * 0.12, 0, 0, radius);
      crater.addColorStop(0, 'rgba(18,18,20,' + shade.toFixed(3) + ')');
      crater.addColorStop(0.55, 'rgba(35,30,28,' + (shade * 0.54).toFixed(3) + ')');
      crater.addColorStop(0.82, 'rgba(255,245,225,0.02)');
      crater.addColorStop(1, 'rgba(255,245,225,0)');
      ctx.fillStyle = crater;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.86, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,244,220,' + (0.035 + rnd() * 0.07).toFixed(3) + ')';
      ctx.lineWidth = Math.max(0.35, radius * 0.055);
      ctx.stroke();
      ctx.restore();
    }
    // 极冠只在边缘渐入，避免旧版那种明显的十像素横条。
    const topCap = ctx.createLinearGradient(0, 0, 0, 30);
    topCap.addColorStop(0, 'rgba(245,242,232,0.34)');
    topCap.addColorStop(1, 'rgba(245,242,232,0)');
    ctx.fillStyle = topCap;
    ctx.fillRect(0, 0, w, 30);
    const bottomCap = ctx.createLinearGradient(0, h, 0, h - 30);
    bottomCap.addColorStop(0, 'rgba(245,242,232,0.34)');
    bottomCap.addColorStop(1, 'rgba(245,242,232,0)');
    ctx.fillStyle = bottomCap;
    ctx.fillRect(0, h - 30, w, 30);
  }
  ctx.globalAlpha = 1;
  return finish(canvas);
}

/** 太阳表面：多尺度颗粒和软化的对流胞，不使用规则圆点。 */
export function makeSunTexture(): Texture {
  const [w, h] = [512, 256];
  const [canvas, ctx] = makeCanvas(w, h);
  const rnd = mulberry32(42);
  const grids = [makeNoiseGrid(12, 7, rnd), makeNoiseGrid(32, 17, rnd), makeNoiseGrid(64, 33, rnd)];
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm(grids, x / w * 1.4, y / h * 1.25);
      const grain = Math.sin(x * 0.32 + y * 0.18 + n * 7) * 0.05;
      const t = clamp01(0.46 + (n - 0.5) * 0.78 + grain);
      putPixel(image.data, (y * w + x) * 4, [255, lerp(108, 192, t), lerp(22, 72, t)]);
    }
  }
  ctx.putImageData(image, 0, 0);
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 90; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const radius = 2 + rnd() * 9;
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, 'rgba(255,245,180,' + (0.035 + rnd() * 0.06).toFixed(3) + ')');
    g.addColorStop(0.65, 'rgba(255,196,88,' + (0.015 + rnd() * 0.025).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(255,155,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, radius * (1.3 + rnd() * 1.8), radius * (0.5 + rnd() * 0.8), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  return finish(canvas);
}

/** 径向光晕 sprite（太阳光晕/恒星标记用）；mid/midAlpha 控制核心收紧程度 */
export function makeGlowTexture(
  inner = 'rgba(255,240,200,1)',
  outer = 'rgba(255,180,60,0)',
  mid = 0.25,
  midAlpha = 0.7,
): Texture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(mid, inner.replace(',1)', ',' + midAlpha + ')'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

const ATMOSPHERE_VERT = /* glsl */ `
varying vec3 vAtmoNormal;
varying vec3 vAtmoWorldPos;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vAtmoWorldPos = world.xyz;
  vAtmoNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const ATMOSPHERE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uPower;
varying vec3 vAtmoNormal;
varying vec3 vAtmoWorldPos;
void main() {
  vec3 normalW = normalize(vAtmoNormal);
  vec3 viewW = normalize(cameraPosition - vAtmoWorldPos);
  vec3 sunW = normalize(-vAtmoWorldPos);
  float rim = 1.0 - clamp(dot(normalW, viewW), 0.0, 1.0);
  float day = smoothstep(-0.24, 0.48, dot(normalW, sunW));
  float glow = pow(rim, uPower) * uIntensity * day;
  gl_FragColor = vec4(uColor * glow, 1.0);
}`;

/** 行星大气边缘辉光（菲涅耳 rim）：半透明加色球壳，随球体 scale 缩放。 */
export function makeAtmosphereMaterial(color: [number, number, number], intensity = 1, power = 2.4): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: color },
      uIntensity: { value: intensity },
      uPower: { value: power },
    },
    vertexShader: ATMOSPHERE_VERT,
    fragmentShader: ATMOSPHERE_FRAG,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: 0, // FrontSide: the rim is visible just outside the opaque planet
  });
}

/** 土星环：径向条纹透明带（配合 RingGeometry 重映射的 UV 使用） */
export function makeRingTexture(): Texture {
  const [w, h] = [512, 16];
  const [canvas, ctx] = makeCanvas(w, h);
  const rnd = mulberry32(11);
  for (let x = 0; x < w; x++) {
    const t = x / w;
    // 卡西尼缝等空隙结构
    let alpha = 0.55 + 0.35 * Math.sin(t * 40) * Math.sin(t * 7.3);
    if (t > 0.62 && t < 0.7) alpha *= 0.15;       // 卡西尼缝
    if (t < 0.06 || t > 0.985) alpha *= t < 0.06 ? t / 0.06 : (1 - t) / 0.015;
    alpha = Math.max(0, Math.min(1, alpha)) * (0.7 + rnd() * 0.3);
    const shade = 200 + Math.floor(rnd() * 40);
    ctx.fillStyle = `rgba(${shade},${shade - 20},${shade - 55},${alpha.toFixed(3)})`;
    ctx.fillRect(x, 0, 1, h);
  }
  return finish(canvas);
}
