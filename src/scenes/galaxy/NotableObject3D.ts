/** 代表天体的 Blender 科学建模三维资产接入层。
 *
 *  所有模型由 Blender 5.3 依据文献与 NASA/ESO 观测建模并导出为 `public/models/notables/*.glb`。
 *  模型按需立即加载，并在浏览器空闲期逐个低优先级预取；每个标记实例共享缓存几何体、持有独立物理材质，
 *  并在 `dispose()` 时释放自身材质引用（共享 GL program 由 keeper 池保留复用）。
 *  轨道、掩食、脉动、吸积流、光回声与引力透镜均由本文件按物理规律逐帧驱动。
 */

import {
  BufferAttribute, Group, Matrix4, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera,
  Points, Quaternion, RepeatWrapping, ShaderMaterial, SRGBColorSpace, Texture, TextureLoader, Vector3,
  type BufferGeometry,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { retireShaderMaterial, sceneOf, warmupAndReveal } from '../../core/shaderPrograms';
import { BLENDER_NOTABLES, type BlenderNotableInfo } from './blenderCatalog';
import {
  createMaterialForPart, createPointsMaterialForObject, type CreatedMaterialInfo, type MaterialContext,
} from './blenderMaterials';
import type { NotableStar } from './regions';

export interface NotableObject3D {
  group: Group;
  isVisibleReady(): boolean;
  update(timeMs: number, camera: PerspectiveCamera, exposure?: number, pulsationPhase?: number): void;
  applyPhotoImage(image: CanvasImageSource): void;
  dispose(): void;
}

const cache = new Map<string, Promise<Object3D>>();
const readyModels = new Map<string, Object3D>();
let solarTexPromise: Promise<Texture | null> | null = null;
let solarTex: Texture | null = null;

function urlFor(rel: string): string {
  return new URL(rel, document.baseURI).href;
}

function findAttrCaseInsensitive(
  obj: Object3D & { geometry?: import('three').BufferGeometry },
  candidates: string[],
): BufferAttribute | null {
  const geom = obj.geometry;
  if (!geom) return null;
  const attrs = geom.attributes;
  for (const name of candidates) {
    const direct = attrs[name] ?? attrs[name.toLowerCase()] ?? attrs[name.toUpperCase()];
    if (direct) return direct as BufferAttribute;
  }
  for (const key of Object.keys(attrs)) {
    const norm = key.replace(/^_/, '').toLowerCase();
    for (const name of candidates) {
      if (norm === name.replace(/^_/, '').toLowerCase()) return attrs[key] as BufferAttribute;
    }
  }
  return null;
}

function normaliseGeometryAttributes(root: Object3D): void {
  root.traverse((child) => {
    const drawable = child as Mesh & Points;
    if (!drawable.geometry) return;
    const geom = drawable.geometry;
    if (!geom.getAttribute('aHeat')) {
      const h = findAttrCaseInsensitive(drawable, ['_heat', 'heat']);
      if (h) geom.setAttribute('aHeat', h);
    }
    if (!geom.getAttribute('aSize')) {
      const s = findAttrCaseInsensitive(drawable, ['_size', 'size']);
      if (s) geom.setAttribute('aSize', s);
    }
    const cr = findAttrCaseInsensitive(drawable, ['_cr', 'cr']);
    const cg = findAttrCaseInsensitive(drawable, ['_cg', 'cg']);
    const cb = findAttrCaseInsensitive(drawable, ['_cb', 'cb']);
    if (cr && cg && cb) {
      geom.setAttribute('aCR', cr);
      geom.setAttribute('aCG', cg);
      geom.setAttribute('aCB', cb);
    } else if (geom.getAttribute('color') && geom.getAttribute('color').itemSize >= 3) {
      const col = geom.getAttribute('color');
      geom.setAttribute('aCR', col);
      geom.setAttribute('aCG', col);
      geom.setAttribute('aCB', col);
    }
    if (!geom.getAttribute('aPhase')) {
      const ph = findAttrCaseInsensitive(drawable, ['_phase', 'phase']);
      if (ph) geom.setAttribute('aPhase', ph);
    }
  });
}

function loadOneGlb(info: BlenderNotableInfo): Promise<Object3D> {
  const existing = cache.get(info.slug);
  if (existing) return existing;
  const loader = new GLTFLoader();
  const p = new Promise<Object3D>((resolve, reject) => {
    loader.load(
      urlFor(info.assetUrl),
      (gltf) => {
        const root = gltf.scene as Object3D;
        normaliseGeometryAttributes(root);
        root.traverse((child) => {
          const m = child as Mesh;
          if (m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) mat.dispose();
            m.material = new MeshBasicMaterial({ visible: false });
          }
        });
        readyModels.set(info.slug, root);
        resolve(root);
      },
      undefined,
      (err) => {
        cache.delete(info.slug);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
  cache.set(info.slug, p);
  return p;
}

function loadSolarTexture(): Promise<Texture | null> {
  if (solarTexPromise) return solarTexPromise;
  solarTexPromise = new Promise((resolve) => {
    new TextureLoader().load(
      urlFor('textures/2k_sun.jpg'),
      (tex) => {
        tex.colorSpace = SRGBColorSpace;
        tex.wrapS = RepeatWrapping;
        tex.wrapT = RepeatWrapping;
        solarTex = tex;
        resolve(tex);
      },
      undefined,
      () => resolve(null),
    );
  });
  return solarTexPromise;
}

export function preloadBlenderNotableModels(slugs?: readonly string[]): Promise<void> {
  const unique = new Map<string, BlenderNotableInfo>();
  for (const info of Object.values(BLENDER_NOTABLES)) {
    if (slugs && !slugs.includes(info.slug)) continue;
    unique.set(info.slug, info);
  }
  void loadSolarTexture();
  return Promise.allSettled(Array.from(unique.values()).map((info) => loadOneGlb(info))).then(() => undefined);
}

let idlePrefetchStarted = false;

/** 空闲预取队列：一次只加载解析 1 个 GLB，利用 requestIdleCallback 让出主线程；
 *  场景淡出切换期间暂停发起新预取，避免与用户点击触发的按需加载争抢。 */
export function startIdleBlenderGlbPrefetch(): void {
  if (idlePrefetchStarted || typeof window === 'undefined') return;
  idlePrefetchStarted = true;
  const unique = new Map<string, BlenderNotableInfo>();
  for (const info of Object.values(BLENDER_NOTABLES)) unique.set(info.slug, info);
  const queue = Array.from(unique.values());
  void loadSolarTexture();

  const scheduleNext = (delayMs = 120): void => {
    if (!queue.length) return;
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    if (ric && delayMs <= 120) ric(() => tick()); // 不设强制 timeout：只在浏览器真正空闲时预取
    else window.setTimeout(tick, delayMs);
  };

  const tick = (): void => {
    if (!queue.length) return;
    if (document.hidden || document.getElementById('fade')?.classList.contains('on')) {
      scheduleNext(400);
      return;
    }
    const info = queue[0];
    if (readyModels.has(info.slug) || cache.has(info.slug)) {
      queue.shift();
      scheduleNext(40);
      return;
    }
    void loadOneGlb(info)
      .catch(() => { /* 单个预取失败忽略，用户进入对应区块时会再次按需尝试 */ })
      .finally(() => {
        if (queue[0] === info) queue.shift();
        scheduleNext(100);
      });
  };

  scheduleNext(1500);
}

interface AnimatedMaterialEntry {
  mat: ShaderMaterial;
  kind: CreatedMaterialInfo['kind'];
  mesh: Object3D;
}

interface PointsEntry {
  points: Points;
  mat: ShaderMaterial;
}

function extractExtras(ud: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ud)) {
    if (k === 'part' || k === 'slug' || k === 'en') continue;
    out[k] = v;
  }
  return out;
}

const bodyMeasureCache = new WeakMap<BufferGeometry, Map<string, { center: Vector3; radius: number }>>();

function measureMeshBody(mesh: Mesh, stride = 3): { center: Vector3; radius: number } {
  const pos = mesh.geometry.getAttribute('position');
  mesh.updateMatrix();
  const mkey = mesh.matrix.elements.map((e) => e.toFixed(4)).join(',');
  let byMat = bodyMeasureCache.get(mesh.geometry);
  if (byMat) {
    const hit = byMat.get(mkey);
    if (hit) return { center: hit.center.clone(), radius: hit.radius };
  }
  if (!pos) return { center: new Vector3(), radius: 0.2 };
  const center = new Vector3();
  const v = new Vector3();
  let n = 0;
  for (let i = 0; i < pos.count; i += stride) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrix);
    center.add(v);
    n++;
  }
  if (n > 0) center.multiplyScalar(1 / n);
  const dists: number[] = [];
  for (let i = 0; i < pos.count; i += stride) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrix).sub(center);
    dists.push(v.length());
  }
  dists.sort((a, b) => a - b);
  const radius = dists.length ? dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.92))] : 0.2;
  const res = { center, radius: Math.max(radius, 0.005) };
  if (!byMat) {
    byMat = new Map();
    bodyMeasureCache.set(mesh.geometry, byMat);
  }
  byMat.set(mkey, { center: res.center.clone(), radius: res.radius });
  return res;
}

/** Find the photosphere radius belonging to a given glare point in parent space. */
function hostRadiusForGlare(pointObj: Object3D, role: string, extras: Record<string, unknown>, fallback: number): number {
  if (typeof extras.parent_radius === 'number' && extras.parent_radius > 0) return extras.parent_radius;
  const parent = pointObj.parent;
  if (!parent) return fallback;
  const pointPos = pointObj.position;
  const attr = (pointObj as Points).geometry?.getAttribute('position');
  const anchor = attr && attr.count > 0
    ? new Vector3(attr.getX(0), attr.getY(0), attr.getZ(0)).add(pointPos)
    : pointPos.clone();
  const candidates: { center: Vector3; radius: number }[] = [];
  for (const sib of parent.children) {
    const m = sib as Mesh;
    if (m.isMesh && (m.userData.part === 'photosphere' || m.userData.part === 'sun_surface')) {
      candidates.push(measureMeshBody(m));
    }
  }
  if (!candidates.length) return fallback;
  candidates.sort((a, b) => {
    const da = a.center.distanceTo(anchor);
    const db = b.center.distanceTo(anchor);
    // For primary glares sitting at origin (0,0,0) with nearby companion meshes, prefer mesh whose centre is near origin
    // and is the largest body within 0.08 local units of anchor.
    return da - db;
  });
  if (role === 'primary' || role === 'pulsar' || role === 'eta_core') {
    const near = candidates.filter((c) => c.center.distanceTo(anchor) < 0.06);
    if (near.length) {
      near.sort((a, b) => b.radius - a.radius);
      return near[0].radius;
    }
  }
  return candidates[0].radius;
}

const photoRadiusCache = new WeakMap<Object3D, number>();

function estimatePhotosphereRadius(root: Object3D): number {
  const hit = photoRadiusCache.get(root);
  if (hit !== undefined) return hit;
  let best = 0.2;
  root.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && m.userData.part === 'photosphere' && m.geometry) {
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const bs = m.geometry.boundingSphere;
      if (bs && bs.radius < 0.9) best = Math.max(best, bs.radius);
    }
  });
  photoRadiusCache.set(root, best);
  return best;
}

function solveKepler(M: number, e: number): number {
  const mNorm = Math.atan2(Math.sin(M), Math.cos(M));
  let E = mNorm + e * Math.sin(mNorm);
  for (let i = 0; i < 5; i++) {
    E -= (E - e * Math.sin(E) - mNorm) / (1 - e * Math.cos(E));
  }
  return E;
}

function overlapFraction(rA: number, rB: number, dist: number): number {
  if (rA <= 0 || rB <= 0 || dist >= rA + rB) return 0;
  if (dist <= Math.abs(rA - rB)) {
    return rA >= rB ? 1 : (rA * rA) / (rB * rB);
  }
  const r0 = rB * rB;
  const r1 = rA * rA;
  const d2 = dist * dist;
  const alpha = Math.acos(Math.min(1, Math.max(-1, (d2 + r0 - r1) / (2 * dist * rB))));
  const beta = Math.acos(Math.min(1, Math.max(-1, (d2 + r1 - r0) / (2 * dist * rA))));
  const area = r0 * alpha + r1 * beta - 0.5 * Math.sqrt(
    Math.max(0, (-dist + rB + rA) * (dist + rB - rA) * (dist - rB + rA) * (dist + rB + rA)),
  );
  return Math.min(1, Math.max(0, area / (Math.PI * r0)));
}

function keplerLocalPos(aSep: number, mSelf: number, mOther: number, e: number, wRad: number, meanAnom: number): Vector3 {
  const tot = mSelf + mOther;
  const rOrbit = (aSep * mOther) / tot;
  const E = solveKepler(meanAnom, e);
  const xl = rOrbit * (Math.cos(E) - e);
  const yl = rOrbit * Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(E);
  return new Vector3(
    xl * Math.cos(wRad) - yl * Math.sin(wRad),
    xl * Math.sin(wRad) + yl * Math.cos(wRad),
    0,
  );
}

export function createNotableObject(star: NotableStar, index = 0): NotableObject3D {
  const info = BLENDER_NOTABLES[star.en];
  const group = new Group();
  group.name = `Notable_${info?.slug ?? index}`;
  group.userData.model3d = true;
  group.userData.look = star.look;
  group.userData.photoPaletteApplied = false;
  group.userData.blenderAsset = true;
  group.userData.blenderSlug = info?.slug ?? null;
  group.userData.blenderLoaded = false;

  const modelRoot = new Group();
  modelRoot.name = 'BlenderAssetRoot';
  modelRoot.visible = false;
  group.add(modelRoot);

  const shaderMats: ShaderMaterial[] = [];
  const basicMats: MeshBasicMaterial[] = [];
  const animMats: AnimatedMaterialEntry[] = [];
  const pointsEntries: PointsEntry[] = [];
  const photospheresForEclipse: { mesh: Mesh; radius: number; temp: number }[] = [];

  let binaryRoot: Object3D | null = null;
  let starANode: Object3D | null = null;
  let starBNode: Object3D | null = null;
  let algolRoot: Object3D | null = null;
  let algolA1: Object3D | null = null;
  let algolA2: Object3D | null = null;
  let algolAb: Object3D | null = null;
  let algolStream: Object3D | null = null;
  let algolA2Mesh: Mesh | null = null;
  let etasPrimNode: Object3D | null = null;
  let etasSecNode: Object3D | null = null;
  let betelCompRoot: Object3D | null = null;
  let pulsarSpinRoot: Object3D | null = null;
  let proximaRoot: Object3D | null = null;
  let disposed = false;
  let attached = false;
  const axisKey = new WeakMap<Object3D, Vector3>();

  const ctx: MaterialContext = { solarTexture: solarTex };
  const prePopulated = info ? readyModels.get(info.slug) : undefined;

  function bindLateSolarTexture(): void {
    if (!solarTex) return;
    for (const e of animMats) {
      const u = e.mat.uniforms;
      if (u.uSolarMap && !u.uHasSolarMap.value) {
        u.uSolarMap.value = solarTex;
        u.uHasSolarMap.value = 1;
      }
    }
  }

  function instantiate(proto: Object3D): void {
    if (disposed || attached) return;
    attached = true;
    const protoPhotosphereR = estimatePhotosphereRadius(proto);
    const cloned = proto.clone(true);
    cloned.updateMatrixWorld(true);

    cloned.traverse((child) => {
      const m = child as Mesh;
      if (!m.isMesh && !(child as Points).isPoints) return;
      const part = String(child.userData.part ?? 'emission_gas');
      const extras = extractExtras(child.userData as Record<string, unknown>);

      if (part === 'model_meta') {
        child.visible = false;
        return;
      }

      const geom = (child as Mesh).geometry;
      if (part === 'star_points' || part === 'ring_particles') {
        const count = geom.getAttribute('position')?.count ?? 0;
        if (!geom.getAttribute('aSize')) geom.setAttribute('aSize', new BufferAttribute(new Float32Array(count).fill(1), 1));
        if (!geom.getAttribute('aCR')) {
          const col = new Float32Array(count * 3).fill(0.85);
          geom.setAttribute('aCR', new BufferAttribute(col, 3).clone());
          // Use explicit per-channel attributes for vertex shader (itemSize must be 1)
          const rArr = new Float32Array(count).fill(0.85);
          const gArr = new Float32Array(count).fill(0.85);
          const bArr = new Float32Array(count).fill(0.85);
          geom.setAttribute('aCR', new BufferAttribute(rArr, 1));
          geom.setAttribute('aCG', new BufferAttribute(gArr, 1));
          geom.setAttribute('aCB', new BufferAttribute(bArr, 1));
        }
        if (!geom.getAttribute('aPhase')) {
          const ph = new Float32Array(count);
          for (let i = 0; i < count; i++) ph[i] = (i * 2.39996) % 6.283;
          geom.setAttribute('aPhase', new BufferAttribute(ph, 1));
        }
        const role = String(extras.role ?? '');
        const isGlarePoint = role !== '' && !extras.cluster_kind;
        let localR = protoPhotosphereR;
        let haloScale = 5.4;
        let minHalo = 0.08;
        let glareGain = 1.0;
        if (isGlarePoint) {
          localR = hostRadiusForGlare(child, role, extras, protoPhotosphereR);
          if (role === 'siwarha') { haloScale = 5.0; minHalo = 0.07; glareGain = 0.75; }
          else if (role === 'rigel_bc') { haloScale = 6.0; minHalo = 0.12; glareGain = 0.85; }
          else if (role === 'companion_b') { haloScale = 6.5; minHalo = 0.13; glareGain = 0.9; }
          else if (role === 'proxima') { haloScale = 6.0; minHalo = 0.14; glareGain = 0.85; }
          else if (role === 'secondary') {
            // Sirius B white dwarf: radius physically magnified for visibility -> compact intense blue-white glare
            if (localR < 0.07) { haloScale = 8.5; minHalo = 0.22; glareGain = 0.95; }
            else { haloScale = 5.4; minHalo = 0.14; glareGain = 0.95; }
          } else if (role === 'pulsar') {
            haloScale = 7.0; minHalo = 0.16; glareGain = 0.9;
          } else if (role === 'eta_core') {
            haloScale = 4.2; minHalo = 0.12; glareGain = 0.55;
          } else if (role === 'primary') {
            const isSunHost = child.parent?.children.some((s) => s.userData.part === 'sun_surface') ?? false;
            const starSizeFactor = isSunHost ? 4.2 : localR < 0.08 ? 6.5 : 5.0;
            haloScale = starSizeFactor;
            minHalo = isSunHost ? 0.16 : localR < 0.08 ? 0.16 : 0.10;
          } else {
            haloScale = 6.0;
            minHalo = 0.12;
          }
        }
        const pm = createPointsMaterialForObject(extras, part === 'ring_particles', localR, haloScale, minHalo, glareGain);
        if (role === 'eta_core') pm.depthTest = true;
        shaderMats.push(pm);
        (child as Mesh).material = pm;
        child.renderOrder = part === 'ring_particles' ? 13 : (isGlarePoint ? 25 : 14);
        child.frustumCulled = false;
        pointsEntries.push({ points: child as Points, mat: pm });
        return;
      }

      const created = createMaterialForPart(part, extras, ctx);
      if (created.material instanceof ShaderMaterial) shaderMats.push(created.material);
      else basicMats.push(created.material as MeshBasicMaterial);
      (child as Mesh).material = created.material;
      child.renderOrder = created.renderOrder;
      child.frustumCulled = false;

      if (part === 'photosphere' || part === 'sun_surface') {
        const mesh = child as Mesh;
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        const bs = mesh.geometry.boundingSphere;
        const localR = bs ? bs.radius : 0.2;
        const temp = Number(extras.temp ?? (part === 'sun_surface' ? 5777 : 6000));
        photospheresForEclipse.push({ mesh, radius: localR, temp });
      }
      if (created.material instanceof ShaderMaterial) {
        animMats.push({ mat: created.material, kind: created.kind, mesh: child });
      }
      if (created.kind === 'star') {
        const numOr = (v: unknown, fb: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
        const ax = new Vector3(numOr(extras.spin_ax_x, 0), numOr(extras.spin_ax_y, 1), numOr(extras.spin_ax_z, 0));
        if (ax.lengthSq() < 1e-6) ax.set(0, 1, 0);
        axisKey.set(child, ax.normalize());
        if (created.material instanceof ShaderMaterial && created.material.uniforms.uSpinAxis) {
          created.material.uniforms.uSpinAxis.value.copy(ax.normalize());
        }
      }
    });

    modelRoot.visible = false;
    modelRoot.add(cloned);
    const byName = (n: string): Object3D | null => cloned.getObjectByName(n) ?? null;
    binaryRoot = byName('BinaryOrbitRoot');
    starANode = byName('StarA');
    starBNode = byName('StarB');
    algolRoot = byName('AlgolSystem');
    algolA1 = byName('AlgolAa1Node');
    algolA2 = byName('AlgolAa2Node');
    algolAb = byName('AlgolAbOrbit');
    algolStream = byName('MassTransferStream');
    algolA2Mesh = null;
    if (algolA2) {
      algolA2.traverse((o) => {
        if ((o as Mesh).isMesh && o.userData.part === 'photosphere' && !algolA2Mesh) {
          algolA2Mesh = o as Mesh;
        }
      });
    }
    const etasBinRoot = byName('EtaBinaryRoot');
    etasPrimNode = byName('EtaPrimaryNode');
    etasSecNode = byName('EtaSecondaryNode');
    betelCompRoot = byName('BetelCompanionOrbit');
    pulsarSpinRoot = byName('PulsarSpinRoot');
    proximaRoot = byName('ProximaRoot');

    if (etasBinRoot) {
      const ex = etasBinRoot.userData as Record<string, unknown>;
      const target = new Vector3(Number(ex.inc_target_x ?? 0), Number(ex.inc_target_y ?? 1), Number(ex.inc_target_z ?? 0)).normalize();
      etasBinRoot.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), target);
    }

    bindLateSolarTexture();

    const reveal = (): void => {
      if (disposed) return;
      modelRoot.visible = true;
      group.userData.blenderLoaded = true;
    };
    const beginWarm = (retried: boolean): void => {
      if (disposed) return;
      const hostScene = sceneOf(group);
      if (!hostScene) {
        if (!retried) {
          queueMicrotask(() => beginWarm(true));
          return;
        }
        reveal();
        return;
      }
      warmupAndReveal(hostScene, [modelRoot], reveal);
    };
    beginWarm(false);
  }

  if (prePopulated) {
    instantiate(prePopulated);
  } else if (info) {
    void loadOneGlb(info).then((proto) => instantiate(proto)).catch((err) => {
      console.error('[NotableGLB] Failed to load', info.slug, err);
      group.userData.blenderLoadError = String(err);
    });
  }

  void loadSolarTexture().then(() => bindLateSolarTexture());

  const tmpM = new Matrix4();
  const tmpM2 = new Matrix4();
  const tmpV1 = new Vector3();
  const tmpV2 = new Vector3();
  const tmpV3 = new Vector3();
  const tmpQ = new Quaternion();
  const zAxis = new Vector3(0, 0, 1);
  const yAxis = new Vector3(0, 1, 0);
  let glCanvas: HTMLCanvasElement | null = null;

  return {
    group,
    isVisibleReady(): boolean {
      if (!info) return true;
      return !disposed && modelRoot.visible && (group.userData.blenderLoaded === true || !!group.userData.blenderLoadError);
    },
    update(timeMs, camera, exposure = 1, pulsationPhase = 0.5): void {
      if (disposed || !attached) return;
      const t = timeMs * 0.001;

      for (const e of animMats) {
        const u = e.mat.uniforms;
        if (u.uTime) u.uTime.value = t;
        if (e.kind === 'star' && e.mesh instanceof Mesh) {
          const isSun = e.mesh.userData.part === 'sun_surface';
          // Shader spin rotates vLocal around local origin; off-origin companion meshes must not be spun away from their glare anchor.
          if (!e.mesh.geometry.boundingSphere) e.mesh.geometry.computeBoundingSphere();
          const cLocal = e.mesh.geometry.boundingSphere?.center;
          const offOrigin = cLocal ? cLocal.length() > 0.04 : false;
          const speed = offOrigin ? 0 : (isSun ? 0.035 : 0.065);
          if (u.uSpin) u.uSpin.value = t * speed;
          if (u.uPulsPhase) u.uPulsPhase.value = pulsationPhase;
          u.uExposure.value = exposure;
        }
      }

      // Keplerian binaries around common barycentre
      if (binaryRoot && starANode && starBNode) {
        const ex = binaryRoot.userData as Record<string, unknown>;
        const e = Number(ex.e ?? 0.5);
        const aSep = Number(ex.a_display ?? 0.5);
        const mA = Number(ex.m_a ?? 2), mB = Number(ex.m_b ?? 1);
        const wRad = (Number(ex.periapsis_deg ?? 0) * Math.PI) / 180;
        const kind = String(ex.kind ?? '');
        const periodSec = kind === 'sirius' ? 34 : kind === 'alpha_cen' ? 46 : 22;
        const M = (timeMs / (periodSec * 1000)) * Math.PI * 2 + (kind === 'sirius' ? 1.2 : 0.5);
        starANode.position.copy(keplerLocalPos(aSep, mA, mB, e, wRad, M));
        starBNode.position.copy(keplerLocalPos(aSep, mB, mA, e, wRad + Math.PI, M));
      }

      // Algol eclipsing inner pair + mass transfer stream rigid rotation around barycentre
      if (algolA1 && algolA2 && algolRoot) {
        const phase = ((timeMs / 14000) * Math.PI * 2) % (Math.PI * 2) + 0.6;
        const ex = algolRoot.userData as Record<string, unknown>;
        const r1 = Number(ex.r1_orb ?? 0.2);
        const r2 = Number(ex.r2_orb ?? 0.24);
        algolA1.position.set(r1 * Math.cos(phase), r1 * Math.sin(phase), 0);
        algolA2.position.set(-r2 * Math.cos(phase), -r2 * Math.sin(phase), 0);
        if (algolA2Mesh) {
          // At phase=0 star A2 sits at (-r2, 0) so +X points at A1; rotating by phase keeps nose on A1.
          algolA2Mesh.quaternion.setFromAxisAngle(zAxis, phase);
        }
        if (algolStream) {
          algolStream.position.set(0, 0, 0);
          algolStream.rotation.set(0, 0, phase);
        }
      }
      if (algolAb) {
        const pOuter = (timeMs / 95000) * Math.PI * 2 + 0.4;
        algolAb.position.set(0.66 * Math.cos(pOuter), 0.66 * Math.sin(pOuter) * 0.82, 0.66 * Math.sin(pOuter) * 0.57);
      }

      // Eta Carinae binary on e=0.9 orbit in plane normal to Homunculus polar axis (bin_root local XY plane)
      if (etasPrimNode && etasSecNode) {
        const M = (timeMs / 36000) * Math.PI * 2 + 4.2;
        const e = 0.90;
        const aSep = 0.062;
        const mP = 100, mS = 45;
        const E = solveKepler(M, e);
        const rPrim = (aSep * mS) / (mP + mS);
        const rSec = (aSep * mP) / (mP + mS);
        const x = Math.cos(E) - e;
        const y = Math.sqrt(1 - e * e) * Math.sin(E);
        etasPrimNode.position.set(rPrim * x, rPrim * y, 0);
        etasSecNode.position.set(-rSec * x, -rSec * y, 0);
      }

      if (betelCompRoot) {
        const w = (timeMs / 28000) * Math.PI * 2;
        const r = 0.66;
        betelCompRoot.position.set(Math.cos(w) * r * 0.92, Math.sin(w) * r * 0.62, Math.sin(w) * r * 0.78);
      }
      if (proximaRoot) proximaRoot.rotation.y = Math.sin(t * 0.3) * 0.08;
      if (pulsarSpinRoot) {
        const speed = Number((pulsarSpinRoot.userData.spin_speed as number) ?? 3.2);
        pulsarSpinRoot.rotation.y = t * speed;
        pulsarSpinRoot.rotation.z = Math.sin(t * 0.3) * 0.25;
      }

      // Gentle small-angle oscillation reveals 3D depth without tumbling carefully modelled face-on sky geometry
      // (e.g. Barnard 85 lanes in M20, Eagle pillars, Orion Bar, Homunculus axis) away from the observer.
      if (star.look === 'nebula' || star.look === 'cluster' || star.look === 'shell') {
        modelRoot.rotation.y = Math.sin(t * 0.055 + index) * (star.look === 'nebula' ? 0.012 : 0.020);
        modelRoot.rotation.x = Math.sin(t * 0.04 + index * 0.7) * 0.008;
      }

      modelRoot.updateMatrixWorld(true);
      tmpM.copy(modelRoot.matrixWorld).invert();
      const camLocal = tmpV2.copy(camera.position).applyMatrix4(tmpM).clone();

      for (const e of animMats) {
        if (e.kind === 'bh') {
          e.mat.uniforms.uCamLocal.value.copy(camLocal);
        } else if (e.kind === 'echo') {
          tmpM2.copy(e.mesh.matrixWorld).invert();
          e.mat.uniforms.uCamLocal.value.copy(tmpV1.copy(camera.position).applyMatrix4(tmpM2));
        }
      }

      const worldScale = group.getWorldScale(tmpV3).x || group.scale.x;
      const fovScale = 1 / Math.tan((camera.fov * Math.PI) / 360);
      if (!glCanvas && typeof document !== 'undefined') glCanvas = document.querySelector('canvas');
      // gl_PointSize is in drawing-buffer (device) pixels; must use canvas.height, not CSS window.innerHeight.
      const viewportH = glCanvas && glCanvas.height > 0 ? glCanvas.height : (typeof window !== 'undefined' ? window.innerHeight : 900);
      for (const pe of pointsEntries) {
        const u = pe.mat.uniforms;
        if (u.uTime) u.uTime.value = t;
        if (u.uScale) u.uScale.value = worldScale;
        if (u.uViewportH) u.uViewportH.value = viewportH;
        if (u.uFovScale) u.uFovScale.value = fovScale;
        if (u.uExposure) u.uExposure.value = exposure;
      }

      // Physical mutual eclipse dimming (Algol B8V/K0IV primary eclipse & secondary eclipse).
      if (photospheresForEclipse.length >= 2) {
        const localPos = photospheresForEclipse.map((p) => {
          if (!p.mesh.geometry.boundingSphere) p.mesh.geometry.computeBoundingSphere();
          const c = p.mesh.geometry.boundingSphere ? p.mesh.geometry.boundingSphere.center : new Vector3();
          tmpV1.copy(c).applyMatrix4(p.mesh.matrixWorld).applyMatrix4(tmpM);
          return tmpV1.clone();
        });
        const dims = photospheresForEclipse.map(() => 1.0);
        for (let i = 0; i < photospheresForEclipse.length; i++) {
          const B = photospheresForEclipse[i];
          for (let j = 0; j < photospheresForEclipse.length; j++) {
            if (i === j) continue;
            const A = photospheresForEclipse[j];
            // skip same merged mesh or same parent node
            if (A.mesh === B.mesh) continue;
            const dA = camLocal.distanceTo(localPos[j]);
            const dB = camLocal.distanceTo(localPos[i]);
            if (dA >= dB || dB < 1e-3) continue;
            const dirA = localPos[j].clone().sub(camLocal).normalize();
            const dirB = localPos[i].clone().sub(camLocal).normalize();
            const angSep = dirA.angleTo(dirB);
            const angA = A.radius / dA;
            const angB = B.radius / dB;
            if (angSep >= angA + angB) continue;
            const rAproj = angA * dB;
            const rB = angB * dB;
            const sepLin = angSep * dB;
            const ov = overlapFraction(rAproj, rB, sepLin);
            const fluxA = Math.pow(A.temp / Math.max(500, B.temp), 4) * Math.pow(A.radius / Math.max(0.004, B.radius), 2);
            // Total system flux = 1 (B) + fluxA (A); blocked flux = ov (portion of B covered by A)
            const dropFrac = ov / (1 + Math.min(50, fluxA));
            dims[i] = Math.min(dims[i], Math.max(0.14, 1 - dropFrac));
          }
        }
        for (let i = 0; i < photospheresForEclipse.length; i++) {
          const mesh = photospheresForEclipse[i].mesh;
          const mat = mesh.material as ShaderMaterial;
          if (mat.uniforms?.uEclipse) mat.uniforms.uEclipse.value = dims[i];
        }
      }
      void tmpQ;
      void yAxis;
    },
    applyPhotoImage(image: CanvasImageSource): void {
      if (disposed) return;
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const c2d = canvas.getContext('2d');
        if (!c2d) return;
        c2d.drawImage(image, 0, 0, size, size);
        const data = c2d.getImageData(0, 0, size, size).data;
        let r = 0, g = 0, b = 0, wsum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const lum = (data[i] + data[i + 1] + data[i + 2]) / 765;
          const w = lum * lum;
          r += (data[i] / 255) * w;
          g += (data[i + 1] / 255) * w;
          b += (data[i + 2] / 255) * w;
          wsum += w;
        }
        if (wsum > 1e-4) {
          const mx = Math.max(r, g, b, 1e-4);
          const norm = new Vector3(Math.pow(r / mx, 2.2), Math.pow(g / mx, 2.2), Math.pow(b / mx, 2.2));
          const tint = new Vector3(1, 1, 1).lerp(norm, 0.14);
          for (const pe of pointsEntries) {
            if (pe.points.userData.cluster_kind && pe.points.userData.cluster_kind !== 'field') {
              pe.mat.uniforms.uTint.value.copy(tint);
            }
          }
        }
      } catch {
        // Optional palette refinement; physical temperatures remain unchanged.
      }
      group.userData.photoPaletteApplied = true;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const m of shaderMats) retireShaderMaterial(m);
      for (const m of basicMats) m.dispose();
      // Shared geometries remain cached for reuse across region switches.
    },
  };
}
