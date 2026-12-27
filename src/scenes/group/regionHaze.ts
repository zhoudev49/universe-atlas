/** 区域详情页（二级页面）的环境光雾：把只有点云和黑底的单臂视图，
 *  变成有空间层次的星云背景（色温随区域类型变化），同时保持低开销。 */

import {
  AdditiveBlending, BackSide, BufferGeometry, CanvasTexture, Color, Float32BufferAttribute,
  Group, Mesh, Points, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector3,
} from 'three';
import { retireShaderMaterial } from '../../core/shaderPrograms';
import type { GalaxyRegion } from '../galaxy/regions';

interface HazeStyle { core: [number, number, number]; mid: [number, number, number]; outer: [number, number, number]; radius: number; }

const STYLE: Record<GalaxyRegion['kind'], HazeStyle> = {
  center: { core: [1.0, 0.88, 0.68], mid: [0.85, 0.55, 0.35], outer: [0.16, 0.16, 0.32], radius: 26000 },
  bulge: { core: [1.0, 0.86, 0.66], mid: [0.8, 0.58, 0.42], outer: [0.14, 0.15, 0.28], radius: 30000 },
  disk: { core: [0.78, 0.85, 1.0], mid: [0.38, 0.5, 0.82], outer: [0.1, 0.14, 0.3], radius: 60000 },
  halo: { core: [0.7, 0.8, 1.0], mid: [0.32, 0.42, 0.66], outer: [0.08, 0.11, 0.24], radius: 90000 },
  dark: { core: [0.45, 0.55, 0.95], mid: [0.2, 0.26, 0.5], outer: [0.06, 0.08, 0.17], radius: 100000 },
  arm: { core: [0.82, 0.88, 1.0], mid: [0.42, 0.56, 0.9], outer: [0.1, 0.13, 0.28], radius: 46000 },
};

const radialTexCache = new Map<HazeStyle, CanvasTexture>();
const cloudTexCache = new Map<string, CanvasTexture>();

function radialTexture(style: HazeStyle, size = 512): CanvasTexture {
  const hit = radialTexCache.get(style);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  const rgb = (c: number[], a: number): string => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
  g.addColorStop(0, rgb(style.core, 0.34));
  g.addColorStop(0.22, rgb(style.mid, 0.22));
  g.addColorStop(0.5, rgb(style.outer, 0.12));
  g.addColorStop(0.78, rgb(style.outer, 0.04));
  g.addColorStop(1, rgb(style.outer, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace;
  tex.userData.sharedAsset = true;
  radialTexCache.set(style, tex);
  return tex;
}

/** 星云状的不规则云团：随机叠 14 个低透明径向渐变，形成非均匀的雾。 */
function cloudTexture(seed: number, tint: [number, number, number], size = 384): CanvasTexture {
  const key = `${seed}|${tint.join(',')}`;
  const hit = cloudTexCache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  let s = seed;
  const rnd = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 14; i++) {
    const cx = size * (0.34 + rnd() * 0.32), cy = size * (0.34 + rnd() * 0.32);
    const r = size * (0.14 + rnd() * 0.24);
    const a = 0.025 + rnd() * 0.045;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(${tint[0]},${tint[1]},${tint[2]},${a})`);
    g.addColorStop(1, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  // 径向遮罩：保证边缘完全透明，避免出现方形/多边形裁切边
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.55, 'rgba(0,0,0,0.85)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace;
  tex.userData.sharedAsset = true;
  cloudTexCache.set(key, tex);
  return tex;
}

let skyGeoShared: SphereGeometry | null = null;

/** 深空背景球：随区域色调变化的极暗天穹，避免纯黑底。 */
function buildSkySphere(style: HazeStyle): { mesh: Mesh; focusDim: { value: number } } {
  if (!skyGeoShared) {
    skyGeoShared = new SphereGeometry(1, 24, 16);
    skyGeoShared.userData.sharedAsset = true;
  }
  const geo = skyGeoShared;
  const focusDim = { value: 1.0 };
  const mat = new ShaderMaterial({
    side: BackSide, depthWrite: false, depthTest: false,
    uniforms: {
      uTop: { value: new Vector3(...style.outer) },
      uBottom: { value: new Vector3(...style.mid).multiplyScalar(0.42) },
      uFocusDim: focusDim,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uBottom;
      uniform float uFocusDim;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uBottom, uTop, smoothstep(0.1, 0.9, h));
        gl_FragColor = vec4(col * 0.5 * uFocusDim, 1.0);
      }`,
  });
  const mesh = new Mesh(geo, mat);
  mesh.scale.setScalar(style.radius * 2.2);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return { mesh, focusDim };
}

let deepStarsGeoShared: BufferGeometry | null = null;

function getDeepStarsGeometry(count: number): BufferGeometry {
  if (deepStarsGeoShared) return deepStarsGeoShared;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  let s = 987654321;
  const rnd = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < count; i++) {
    const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = 140000 + rnd() * 260000;
    const rr = Math.sqrt(1 - u * u);
    pos[i * 3] = r * rr * Math.cos(th);
    pos[i * 3 + 1] = r * u;
    pos[i * 3 + 2] = r * rr * Math.sin(th);
    const w = rnd();
    const tint = w > 0.82 ? [1.0, 0.84, 0.66] : w > 0.55 ? [0.8, 0.88, 1.0] : [0.94, 0.96, 1.0];
    const b = 0.5 + Math.pow(rnd(), 2) * 0.5;
    col[i * 3] = tint[0] * b; col[i * 3 + 1] = tint[1] * b; col[i * 3 + 2] = tint[2] * b;
    size[i] = 1.4 + Math.pow(rnd(), 4) * 5;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new Float32BufferAttribute(size, 1));
  geo.userData.sharedAsset = true;
  deepStarsGeoShared = geo;
  return geo;
}

/** 稀疏远景恒星：区域详情页的宇宙底噪（一次 Points 绘制）。 */
function buildDeepStars(count = 3400): Points {
  const geo = getDeepStarsGeometry(count);
  const mat = new ShaderMaterial({
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) } },
    vertexColors: true,
    vertexShader: /* glsl */ `
      attribute float size;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * uPixelRatio * (220000.0 / max(-mv.z, 1.0)), 1.0, 6.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(vColor * a, a);
      }`,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  });
  const pts = new Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -9;
  return pts;
}

export interface RegionEnvironment {
  group: Group;
  uPixelRatio: { value: number } | null;
  focusDimUniform: { value: number };
  sprites: Sprite[];
  dispose(): void;
}

/** 为区域详情场景搭建环境（天穹 + 星云雾 + 不规则星云 + 远景星）。切换区域只重建这一组。 */
export function buildRegionEnvironment(region: GalaxyRegion): RegionEnvironment {
  const style = STYLE[region.kind];
  const group = new Group();
  const halfW = window.innerWidth <= 780 ? 0.25 : 1;
  void halfW;

  const sky = buildSkySphere(style);
  group.add(sky.mesh);
  const fogSprites: Sprite[] = [];

  // 主光雾：面向相机的 additive sprite，形成臂带或核球的体积光感
  const fogTex = radialTexture(style);
  const R = style.radius;
  type Puff = { pos: [number, number, number]; scale: number; opacity: number };
  let puffs: Puff[];
  if (region.kind === 'arm') {
    const armOp = region.key === 'arm-local' ? 0.42 : 0.62;
    puffs = [
      { pos: [-R * 0.04, -900, 0], scale: R * 1.9, opacity: 0.3 * armOp },
      { pos: [-R * 0.3, 300, -R * 0.15], scale: R * 1.25, opacity: 0.24 * armOp },
      { pos: [R * 0.3, -200, R * 0.12], scale: R * 1.1, opacity: 0.22 * armOp },
    ];
  } else if (region.kind === 'center' || region.kind === 'bulge') {
    puffs = [
      { pos: [0, 0, 0], scale: R * 0.72, opacity: 0.42 },
      { pos: [-R * 0.14, -150, 0], scale: R * 1.45, opacity: 0.24 },
    ];
  } else {
    puffs = [
      { pos: [0, -700, 0], scale: R * 1.45, opacity: 0.3 },
      { pos: [-R * 0.26, 300, R * 0.1], scale: R * 0.95, opacity: 0.22 },
    ];
  }
  for (const p of puffs) {
    const sp = new Sprite(new SpriteMaterial({
      map: fogTex, transparent: true, blending: AdditiveBlending, depthWrite: false, depthTest: false, opacity: p.opacity,
    }));
    sp.position.set(...p.pos);
    sp.scale.set(p.scale, p.scale, 1);
    sp.renderOrder = -8;
    group.add(sp);
    fogSprites.push(sp);
  }

  // 不规则星云：多片低透明云，给单色粒子补上色彩层次，不遮住点云主体
  const cloudTint: [number, number, number] = region.kind === 'center' || region.kind === 'bulge'
    ? [255, 186, 130] : [120, 160, 255];
  const cloudTex = cloudTexture(17 + region.key.length * 13, cloudTint);
  const cloudOp = region.key === 'disk' || region.key === 'bulge' ? 0.55 : region.kind === 'arm' ? 0.7 : 1;
  const cloudSpots: [number, number, number, number, number][] = [
    [-R * 0.36, R * 0.12, -R * 0.15, R * 0.7, 0.55 * cloudOp],
    [R * 0.3, -R * 0.06, R * 0.14, R * 0.6, 0.46 * cloudOp],
    [R * 0.02, R * 0.28, -R * 0.3, R * 0.52, 0.42 * cloudOp],
    [-R * 0.15, -R * 0.25, R * 0.12, R * 0.5, 0.36 * cloudOp],
  ];
  cloudSpots.forEach(([x, y, z, sc, op], i) => {
    const sp = new Sprite(new SpriteMaterial({ map: cloudTex, transparent: true, depthWrite: false, depthTest: false, opacity: op }));
    sp.position.set(x, y, z);
    sp.scale.set(sc * 1.4, sc, 1);
    sp.material.rotation = i * 1.1 + 0.4;
    sp.renderOrder = -7;
    group.add(sp);
    fogSprites.push(sp);
  });

  const stars = buildDeepStars();
  group.add(stars);

  return {
    group,
    uPixelRatio: (stars.material as ShaderMaterial).uniforms.uPixelRatio as { value: number },
    focusDimUniform: sky.focusDim,
    sprites: fogSprites,
    dispose: () => {
      const disposed = new Set<object>();
      group.traverse((o) => {
        const m = o as Mesh;
        if (m.geometry && !disposed.has(m.geometry)) {
          disposed.add(m.geometry);
          if (!m.geometry.userData.sharedAsset) m.geometry.dispose();
        }
        const mat = m.material as SpriteMaterial | undefined;
        if (mat && !disposed.has(mat)) {
          disposed.add(mat);
          if (mat.map && !disposed.has(mat.map)) {
            disposed.add(mat.map);
            if (!mat.map.userData.sharedAsset) mat.map.dispose();
          }
          retireShaderMaterial(mat);
        }
      });
    },
  };
}

export type { Color };
