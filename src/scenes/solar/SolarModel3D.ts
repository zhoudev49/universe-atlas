/** 太阳系天体 Blender 三维模型（GLB）几何加载层。
 *  GLB 由 blender/build_solar_bodies.py 导出，只提供几何（位置、自定义平滑法线、与 SphereGeometry 一致的 UV）；
 *  运行期保留 SolarScene 原有的 PBR 材质、贴图、夜光、海洋高光、云层、环影、光照与拾取逻辑。
 */

import { Mesh, type BufferGeometry, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BodyKey } from '../../astro/bodies';

export const SOLAR_MODEL_KEYS = [
  'sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'moon',
] as const;

export type SolarModelKey = BodyKey | 'sun' | 'moon';

export interface SolarGeometrySet {
  surface: BufferGeometry;
  clouds?: BufferGeometry;
  ring?: BufferGeometry;
}

const cache = new Map<string, Promise<SolarGeometrySet>>();
let sharedLoader: GLTFLoader | null = null;

function urlFor(rel: string): string {
  return new URL(rel, document.baseURI).href;
}

function partOf(obj: Object3D): string {
  const fromSelf = obj.userData?.part as string | undefined;
  const fromParent = obj.parent?.userData?.part as string | undefined;
  if (fromSelf) return fromSelf;
  if (fromParent) return fromParent;
  const n = obj.name.toLowerCase();
  if (n.includes('cloud_shell')) return 'earth_cloud_shell';
  if (n.includes('ring_mesh')) return 'saturn_ring_mesh';
  return 'solar_surface';
}

function cleanGeometry(mesh: Mesh): BufferGeometry {
  mesh.updateWorldMatrix(true, false);
  const g = mesh.geometry.clone();
  g.applyMatrix4(mesh.matrixWorld);
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') g.deleteAttribute(key);
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    throw new Error(`Solar GLB mesh ${mesh.name} missing uv attribute`);
  }
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export function loadSolarGeometry(key: SolarModelKey): Promise<SolarGeometrySet> {
  const existing = cache.get(key);
  if (existing) return existing;

  if (!sharedLoader) sharedLoader = new GLTFLoader();
  const promise = new Promise<SolarGeometrySet>((resolve, reject) => {
    sharedLoader!.load(
      urlFor(`models/solar/${key}.glb`),
      (gltf) => {
        try {
          const root = gltf.scene;
          root.updateMatrixWorld(true);
          let surface: BufferGeometry | undefined;
          let clouds: BufferGeometry | undefined;
          let ring: BufferGeometry | undefined;
          const originals: Mesh[] = [];
          root.traverse((child) => {
            const m = child as Mesh;
            if (!m.isMesh) return;
            originals.push(m);
            const g = cleanGeometry(m);
            const part = partOf(m);
            if (part === 'earth_cloud_shell') clouds = g;
            else if (part === 'saturn_ring_mesh') ring = g;
            else if (!surface) surface = g;
            else g.dispose();
          });
          for (const m of originals) {
            m.geometry.dispose();
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) (mat as Material).dispose();
          }
          if (!surface) throw new Error(`Solar GLB ${key} has no solar_surface mesh`);
          resolve({ surface, clouds, ring });
        } catch (err) {
          reject(err);
        }
      },
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    );
  });
  cache.set(key, promise);
  return promise;
}
