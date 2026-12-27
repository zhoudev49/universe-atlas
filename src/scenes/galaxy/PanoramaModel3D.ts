/** 一级银河全景三维体积模型接入层（`public/models/galaxy/panorama.glb`）。
 *
 *  GLB 由 Blender 导出（`blender/build_galaxy_panorama.py`），局部坐标 = 世界光年坐标（position=0, scale=1），
 *  内容为薄盘三维体积包络盒 `panorama_volume`（完整三维星点云保存在 `universe_galaxy_panorama.blend` 供检视）。
 *  运行期只渲染连续体积光线步进星云：3D 噪声纹理硬件三线性过滤天然平滑，避免大量小点精灵在全景自转时的亚像素闪烁。
 *
 *  模型先隐藏经 `warmupAndReveal` 编译就绪后再揭示，通过 `uExposure` 与原 2D 烘焙贴图交叉淡入；加载失败保留 2D 烘焙回退。
 */

import {
  Group, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera,
  ShaderMaterial, Vector3, type Scene,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { retireShaderMaterial, warmupAndReveal } from '../../core/shaderPrograms';
import { makePanoramaVolumeMaterial } from './panoramaMaterials';

export interface PanoramaModel {
  group: Group;
  ready: Promise<void>;
  isVisibleReady(): boolean;
  update(timeMs: number, camera: PerspectiveCamera): void;
  setUniforms(exposure: number, hoverAid: number, hoverGain: number): void;
  dispose(): void;
}

const glbCache = new Map<string, Promise<Object3D>>();

function urlFor(rel: string): string {
  return new URL(rel, document.baseURI).href;
}

function loadPanoramaGlb(): Promise<Object3D> {
  const url = urlFor('models/galaxy/panorama.glb');
  const hit = glbCache.get(url);
  if (hit) return hit;
  const loader = new GLTFLoader();
  const p = new Promise<Object3D>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const root = gltf.scene as Object3D;
        root.traverse((child) => {
          const m = child as Mesh;
          if (!m.isMesh) return;
          if (m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) mat.dispose();
          }
          m.material = new MeshBasicMaterial({ visible: false });
        });
        resolve(root);
      },
      undefined,
      (err) => {
        glbCache.delete(url);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
  glbCache.set(url, p);
  return p;
}

export function createPanoramaModel(scene: Scene): PanoramaModel {
  const group = new Group();
  group.name = 'PanoramaVolumeModel';
  group.userData.panoramaModel = true;
  group.userData.panoramaLoaded = false;
  const modelRoot = new Group();
  modelRoot.visible = false;
  group.add(modelRoot);
  scene.add(group);

  const mats: ShaderMaterial[] = [];
  const volumeEntries: { mat: ShaderMaterial; object: Object3D }[] = [];

  let disposed = false;
  let visibleReady = false;
  let currentExposure = 0;
  let currentHoverAid = -1;
  let currentHoverGain = 0;

  const ready = loadPanoramaGlb().then((proto) => {
    if (disposed) return;
    const cloned = proto.clone(true);
    cloned.updateMatrixWorld(true);

    cloned.traverse((child) => {
      const m = child as Mesh;
      if (!m.isMesh) return;
      const part = String(child.userData.part ?? '');
      if (part !== 'panorama_volume') return;
      const rawMin = Array.isArray(child.userData.box_min) ? (child.userData.box_min as number[]) : [-57500, -3200, -57500];
      const rawMax = Array.isArray(child.userData.box_max) ? (child.userData.box_max as number[]) : [57500, 3200, 57500];
      const vm = makePanoramaVolumeMaterial({
        boxMin: [Number(rawMin[0]), Number(rawMin[1]), Number(rawMin[2])],
        boxMax: [Number(rawMax[0]), Number(rawMax[1]), Number(rawMax[2])],
      });
      vm.uniforms.uExposure.value = currentExposure;
      vm.uniforms.uHoverAid.value = currentHoverAid;
      vm.uniforms.uHoverGain.value = currentHoverGain;
      m.material = vm;
      m.renderOrder = 1; // 画在背景星系/天穹之后、HYG 星表之前
      m.frustumCulled = false;
      mats.push(vm);
      volumeEntries.push({ mat: vm, object: child });
    });

    modelRoot.add(cloned);
    modelRoot.visible = false;
    warmupAndReveal(scene, [modelRoot], () => {
      if (disposed) return;
      modelRoot.visible = true;
      visibleReady = true;
      group.userData.panoramaLoaded = true;
    });
  }).catch((err) => {
    group.userData.panoramaLoadError = String(err?.message ?? err);
    console.warn('[PanoramaGLB] 三维体积模型加载失败，继续使用 2D 烘焙贴图回退:', err);
  });

  const tmpCamLocal = new Vector3();
  return {
    group,
    ready,
    isVisibleReady(): boolean {
      return !disposed && visibleReady && modelRoot.visible;
    },
    update(_timeMs: number, camera: PerspectiveCamera): void {
      if (disposed || !visibleReady) return;
      for (const e of volumeEntries) {
        e.object.updateWorldMatrix(true, false);
        tmpCamLocal.copy(camera.position);
        e.object.worldToLocal(tmpCamLocal);
        e.mat.uniforms.uCamLocal.value.copy(tmpCamLocal);
        e.mat.uniforms.uExposure.value = currentExposure;
        e.mat.uniforms.uHoverAid.value = currentHoverAid;
        e.mat.uniforms.uHoverGain.value = currentHoverGain;
      }
    },
    setUniforms(exposure: number, hoverAid: number, hoverGain: number): void {
      currentExposure = exposure;
      currentHoverAid = hoverAid;
      currentHoverGain = hoverGain;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      visibleReady = false;
      group.removeFromParent();
      for (const m of mats) retireShaderMaterial(m);
    },
  };
}
