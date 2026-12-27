/** 尺度与坐标约定：
 *  - 星历输出为日心 J2000 黄道系 (x, y, z)，单位 AU
 *  - Three.js 场景 Y 轴向上，映射 (x, y, z)ecl → (x, z, -y) · AU_UNITS，保持右手系 */

import { Vector3 } from 'three';
import type { BodyMeta } from '../astro/bodies';

export const AU_UNITS = 100;              // 1 AU = 100 场景单位
export const SUN_VISUAL_RADIUS = 10;      // 观赏模式下太阳固定视觉半径
export const SUN_TRUE_RADIUS = (696000 / 1.495978707e8) * AU_UNITS; // ≈0.465

/** 观赏模式行星半径：sqrt 压缩保持大小次序又都可见（单位）——默认视图即可辨形状 */
export function visualRadiusUnits(radiusKm: number): number {
  return Math.min(10, Math.max(0.9, Math.sqrt(radiusKm) * 0.036));
}

/** 真实比例半径（单位） */
export function trueRadiusUnits(radiusKm: number): number {
  return (radiusKm / 1.495978707e8) * AU_UNITS;
}

const _tmp = new Vector3();

export function eclToScene(x: number, y: number, z: number, out: Vector3): Vector3 {
  out.set(x * AU_UNITS, z * AU_UNITS, -y * AU_UNITS);
  return out;
}

export function sceneToAu(v: Vector3): Vector3 {
  return _tmp.set(v.x / AU_UNITS, -v.z / AU_UNITS, v.y / AU_UNITS);
}

/** 由开普勒根数生成轨道线顶点（黄道系 AU）→ 场景坐标 */
export function orbitPoints(meta: BodyMeta, segments = 256): Vector3[] {
  const { a, e, i, peri, node } = meta.elements;
  const w = ((peri - node) * Math.PI) / 180;
  const inc = (i * Math.PI) / 180;
  const O = (node * Math.PI) / 180;
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O);
  const ci = Math.cos(inc), si = Math.sin(inc);
  const pts: Vector3[] = [];
  for (let k = 0; k <= segments; k++) {
    const M = (k / segments) * Math.PI * 2;
    // 牛顿迭代解开普勒方程 E - e·sinE = M
    let E = M;
    for (let n = 0; n < 6; n++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    const xp = a * (Math.cos(E) - e);
    const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
    const xe = (cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp;
    const ye = (cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp;
    const ze = sw * si * xp + cw * si * yp;
    pts.push(eclToScene(xe, ye, ze, new Vector3()));
  }
  return pts;
}
