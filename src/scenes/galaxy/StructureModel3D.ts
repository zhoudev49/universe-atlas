/** 大尺度银河结构（旋臂/银盘等）的 Blender GLB 接入层。
 *  与代表星体一样：共享缓存几何体、每实例独立材质；复用 blenderMaterials 的气体、尘埃与星点材质。
 *  背景点云使用普通透视点尺寸（不使用恒星光球 glare），并按参数逐帧更新。
 */

import {
  BufferAttribute, Group, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera,
  Points, ShaderMaterial, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { retireShaderMaterial, sceneOf, warmupAndReveal } from '../../core/shaderPrograms';
import {
  createMaterialForPart, createPointsMaterialForObject,
} from './blenderMaterials';
import {
  makeStructureStarsMaterial, makeStructureVolumeMaterial, type StructureVolumeParams,
} from './structureVolumeMaterials';
import {
  makeLocalArmStarsMaterial, makeLocalArmVolumeMaterial, type LocalArmVolumeParams,
} from './localArmMaterials';
import type { GalaxyStructureInfo } from './galaxyStructures';

export interface StructureModel3D {
  group: Group;
  ready: Promise<void>;
  isVisibleReady(): boolean;
  update(timeMs: number, camera: PerspectiveCamera): void;
  dispose(): void;
}

const cache = new Map<string, Promise<Object3D>>();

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
    const isPoints = (child as Points).isPoints || drawable.userData.part === 'star_points';
    if (!geom.getAttribute('aHeat')) {
      const h = findAttrCaseInsensitive(drawable, ['_heat', 'heat']);
      if (h) geom.setAttribute('aHeat', h);
      else geom.setAttribute('aHeat', new BufferAttribute(new Float32Array(geom.getAttribute('position')?.count ?? 0), 1));
    }
    if (isPoints) {
      if (!geom.getAttribute('aSize')) {
        const s = findAttrCaseInsensitive(drawable, ['_size', 'size']);
        if (s) geom.setAttribute('aSize', s);
        else geom.setAttribute('aSize', new BufferAttribute(new Float32Array(geom.getAttribute('position')?.count ?? 0).fill(1), 1));
      }
      if (!geom.getAttribute('aCR') || !geom.getAttribute('aCG') || !geom.getAttribute('aCB')) {
        const cr = findAttrCaseInsensitive(drawable, ['_cr', 'cr']);
        const cg = findAttrCaseInsensitive(drawable, ['_cg', 'cg']);
        const cb = findAttrCaseInsensitive(drawable, ['_cb', 'cb']);
        const col = geom.getAttribute('color');
        if (cr && cg && cb) {
          geom.setAttribute('aCR', cr);
          geom.setAttribute('aCG', cg);
          geom.setAttribute('aCB', cb);
        } else if (col) {
          const count = col.count;
          const r = new Float32Array(count), g = new Float32Array(count), b = new Float32Array(count);
          for (let i = 0; i < count; i++) { r[i] = col.getX(i); g[i] = col.getY(i); b[i] = col.getZ(i); }
          geom.setAttribute('aCR', new BufferAttribute(r, 1));
          geom.setAttribute('aCG', new BufferAttribute(g, 1));
          geom.setAttribute('aCB', new BufferAttribute(b, 1));
        } else {
          const count = geom.getAttribute('position')?.count ?? 0;
          geom.setAttribute('aCR', new BufferAttribute(new Float32Array(count).fill(0.8), 1));
          geom.setAttribute('aCG', new BufferAttribute(new Float32Array(count).fill(0.85), 1));
          geom.setAttribute('aCB', new BufferAttribute(new Float32Array(count).fill(1.0), 1));
        }
      }
      if (!geom.getAttribute('aPhase')) {
        const ph = findAttrCaseInsensitive(drawable, ['_phase', 'phase']);
        if (ph) geom.setAttribute('aPhase', ph);
        else {
          const count = geom.getAttribute('position')?.count ?? 0;
          const arr = new Float32Array(count);
          for (let i = 0; i < count; i++) arr[i] = (i * 2.39996) % 6.283;
          geom.setAttribute('aPhase', new BufferAttribute(arr, 1));
        }
      }
    }
  });
}

function loadStructureGlb(info: GalaxyStructureInfo): Promise<Object3D> {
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
          if (!m.material) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) mat.dispose();
          m.material = new MeshBasicMaterial({ visible: false });
        });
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

export function createStructureModel(info: GalaxyStructureInfo): StructureModel3D {
  const group = new Group();
  group.name = `Structure_${info.slug}`;
  group.userData.structureAsset = true;
  group.userData.structureSlug = info.slug;
  group.userData.structureLoaded = false;

  const modelRoot = new Group();
  modelRoot.visible = false;
  group.add(modelRoot);

  const shaderMats: ShaderMaterial[] = [];
  const basicMats: MeshBasicMaterial[] = [];
  const meshTimed: ShaderMaterial[] = [];
  const pointsMats: ShaderMaterial[] = [];
  const volumeEntries: { mat: ShaderMaterial; object: Object3D }[] = [];
  const starEntries: { mat: ShaderMaterial; object: Object3D }[] = [];

  let disposed = false;
  let attached = false;

  function instantiate(proto: Object3D): void {
    if (disposed || attached) return;
    attached = true;
    const cloned = proto.clone(true);
    cloned.updateMatrixWorld(true);

    cloned.traverse((child) => {
      const m = child as Mesh;
      const p = child as Points;
      if (!m.isMesh && !p.isPoints) return;

      const part = String(child.userData.part ?? child.parent?.userData.part ?? (p.isPoints ? 'star_points' : 'emission_gas'));
      const extras = { ...(child.parent?.userData ?? {}), ...child.userData } as Record<string, unknown>;
      if (part === 'model_meta') {
        child.visible = false;
        return;
      }

      if (part === 'local_arm_volume' || part === 'local_arm_stars') {
        const source = child.userData;
        const rawMin = Array.isArray(source.box_min) ? (source.box_min as number[]) : [];
        const rawMax = Array.isArray(source.box_max) ? (source.box_max as number[]) : [];
        let bmin: [number, number, number] = [Number(rawMin[0] ?? -3), Number(rawMin[1] ?? -0.5), Number(rawMin[2] ?? -3)];
        let bmax: [number, number, number] = [Number(rawMax[0] ?? 3), Number(rawMax[1] ?? 0.5), Number(rawMax[2] ?? 3)];
        if (!rawMin.length && child.parent) {
          const sib = child.parent.children.find((c) => c !== child && c.userData.box_min);
          if (sib) {
            const smin = sib.userData.box_min as number[];
            const smax = sib.userData.box_max as number[];
            bmin = [Number(smin[0]), Number(smin[1]), Number(smin[2])];
            bmax = [Number(smax[0]), Number(smax[1]), Number(smax[2])];
          }
        }
        const params: LocalArmVolumeParams = {
          boxMin: bmin, boxMax: bmax,
          lUnit: Number(source.l_unit ?? 5000),
          centerX: Number(source.center_x ?? 0),
          centerZ: Number(source.center_z ?? 0),
          r0: Number(source.r0 ?? 26672),
          tanPitch: Number(source.tan_pitch ?? 0.364),
          phase: source.phase !== undefined ? Number(source.phase) : 0,
          thMin: Number(source.th_min ?? -0.6),
          thMax: Number(source.th_max ?? 0.6),
          widthScale: source.sigma_lat !== undefined ? Number(source.sigma_lat) / (Number(source.l_unit ?? 5000) * 0.14) : 1,
        };
        if (part === 'local_arm_volume') {
          const vm = makeLocalArmVolumeMaterial(params);
          // Draw volume first; stars are drawn after (additively with analytic dust extinction).
          vm.depthTest = false;
          shaderMats.push(vm);
          volumeEntries.push({ mat: vm, object: child });
          (child as Mesh).material = vm;
          child.renderOrder = 2;
          child.frustumCulled = false;
        } else {
          const sm = makeLocalArmStarsMaterial(params);
          shaderMats.push(sm);
          starEntries.push({ mat: sm, object: child });
          (child as Points).material = sm;
          child.renderOrder = 6;
          child.frustumCulled = false;
        }
        return;
      }

      if (part === 'structure_volume' || part === 'structure_stars') {
        const source = child.userData;
        const rawMin = Array.isArray(source.box_min) ? (source.box_min as number[]) : [];
        const rawMax = Array.isArray(source.box_max) ? (source.box_max as number[]) : [];
        // Star point meshes omit box_min/box_max; pair with the sibling volume envelope's box.
        let bmin: [number, number, number] = [Number(rawMin[0] ?? -55000), Number(rawMin[1] ?? -2600), Number(rawMin[2] ?? -55000)];
        let bmax: [number, number, number] = [Number(rawMax[0] ?? 55000), Number(rawMax[1] ?? 2600), Number(rawMax[2] ?? 55000)];
        if (!rawMin.length && child.parent) {
          const sib = child.parent.children.find((c) => c !== child && c.userData.box_min);
          if (sib) {
            const smin = sib.userData.box_min as number[];
            const smax = sib.userData.box_max as number[];
            bmin = [Number(smin[0]), Number(smin[1]), Number(smin[2])];
            bmax = [Number(smax[0]), Number(smax[1]), Number(smax[2])];
          }
        }
        const params: StructureVolumeParams = {
          mode: Number(source.mode ?? 0),
          boxMin: bmin,
          boxMax: bmax,
          r0: Number(source.r0 ?? 26672),
          tanPitch: Number(source.tan_pitch ?? 0.364),
          thMin: Number(source.th_min ?? -0.42),
          thMax: Number(source.th_max ?? 0.42),
          rMin: source.r_min !== undefined ? Number(source.r_min) : undefined,
          rMax: source.r_max !== undefined ? Number(source.r_max) : undefined,
          sigmaLat: source.sigma_lat !== undefined ? Number(source.sigma_lat) : undefined,
          cyScale: source.cy_scale !== undefined ? Number(source.cy_scale) : undefined,
          armWeight: source.arm_weight !== undefined ? Number(source.arm_weight) : undefined,
          hiiGain: source.hii_gain !== undefined ? Number(source.hii_gain) : undefined,
          dustGain: source.dust_gain !== undefined ? Number(source.dust_gain) : undefined,
          barCos: source.bar_cos !== undefined ? Number(source.bar_cos) : undefined,
          barSin: source.bar_sin !== undefined ? Number(source.bar_sin) : undefined,
        };
        const isVol = part === 'structure_volume';
        if (isVol) {
          const vm = makeStructureVolumeMaterial(params);
          shaderMats.push(vm);
          volumeEntries.push({ mat: vm, object: child });
          (child as Mesh).material = vm;
          // Draw volume BEFORE stars: stars are drawn after with additive blending and analytic dust extinction.
          child.renderOrder = 2;
          child.frustumCulled = false;
        } else {
          const sm = makeStructureStarsMaterial(params, info.refDist);
          shaderMats.push(sm);
          starEntries.push({ mat: sm, object: child });
          (child as Points).material = sm;
          child.renderOrder = 6;
          child.frustumCulled = false;
        }
        return;
      }

      if (part === 'star_points' || part === 'ring_particles' || p.isPoints) {
        const pm = createPointsMaterialForObject(extras, part === 'ring_particles', 0.1, 5.2, 0.08, 1.0);
        shaderMats.push(pm);
        pointsMats.push(pm);
        (child as Points).material = pm;
        child.renderOrder = part === 'ring_particles' ? 3 : 4;
        child.frustumCulled = false;
        return;
      }

      const created = createMaterialForPart(part, extras, { solarTexture: null });
      if (created.material instanceof ShaderMaterial) {
        shaderMats.push(created.material);
        if (created.material.uniforms.uTime) meshTimed.push(created.material);
      } else {
        basicMats.push(created.material as MeshBasicMaterial);
      }
      (child as Mesh).material = created.material;
      const roOverride = Number(extras.render_order);
      child.renderOrder = Number.isFinite(roOverride) && roOverride !== 0 ? roOverride : created.renderOrder;
      child.frustumCulled = false;
    });

    modelRoot.visible = false;
    modelRoot.add(cloned);

    const reveal = (): void => {
      if (disposed) return;
      modelRoot.visible = true;
      group.userData.structureLoaded = true;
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

  const ready = loadStructureGlb(info).then((proto) => {
    instantiate(proto);
  }).catch((err) => {
    group.userData.structureLoadError = String(err);
    console.error('[StructureGLB] Failed to load', info.slug, err);
  });

  const tmpScale = new Vector3();
  const tmpCamLocal = new Vector3();
  let glCanvas: HTMLCanvasElement | null = null;

  return {
    group,
    ready,
    isVisibleReady(): boolean {
      return !disposed && modelRoot.visible;
    },
    update(timeMs, camera): void {
      if (disposed || !attached) return;
      const t = timeMs * 0.001;
      for (const mat of meshTimed) mat.uniforms.uTime.value = t;
      for (const e of volumeEntries) {
        e.object.updateWorldMatrix(true, false);
        tmpCamLocal.copy(camera.position);
        e.object.worldToLocal(tmpCamLocal);
        e.mat.uniforms.uCamLocal.value.copy(tmpCamLocal);
        e.mat.uniforms.uTime.value = t;
      }
      for (const e of starEntries) {
        e.object.updateWorldMatrix(true, false);
        tmpCamLocal.copy(camera.position);
        e.object.worldToLocal(tmpCamLocal);
        e.mat.uniforms.uCamLocal.value.copy(tmpCamLocal);
        e.mat.uniforms.uTime.value = t;
      }

      const worldScale = group.getWorldScale(tmpScale).x || group.scale.x;
      const fovScale = 1 / Math.tan((camera.fov * Math.PI) / 360);
      if (!glCanvas && typeof document !== 'undefined') glCanvas = document.querySelector('canvas');
      const viewportH = glCanvas && glCanvas.height > 0 ? glCanvas.height : window.innerHeight;
      for (const mat of pointsMats) {
        const u = mat.uniforms;
        if (u.uTime) u.uTime.value = t;
        if (u.uScale) u.uScale.value = worldScale;
        if (u.uViewportH) u.uViewportH.value = viewportH;
        if (u.uFovScale) u.uFovScale.value = fovScale;
        if (u.uExposure) u.uExposure.value = 1.0;
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const mat of shaderMats) retireShaderMaterial(mat);
      for (const mat of basicMats) mat.dispose();
      // 共享几何体保留在模块缓存中供区域来回切换复用。
    },
  };
}
