/** 区域详情页：银河结构、可旋转的三维代表天体与资料卡。
 *  猎户臂（本地臂）内含太阳标记，可由此进入太阳系。 */

import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, Line, LineBasicMaterial, Raycaster, Scene,
  SRGBColorSpace, Sprite, SpriteMaterial, TextureLoader, Vector2, Vector3, type Object3D, type Ray,
} from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { CameraRig } from '../../core/CameraRig';
import type { PickHit, SceneDef } from '../../core/SceneManager';
import { retireShaderMaterial } from '../../core/shaderPrograms';
import { makeGlowTexture } from '../../core/textures';
import type { GalaxyRegion, NotableStar } from './regions';
import { armCenterPoint } from './regions';
import { NOTABLE_PHOTOS } from './notablePhotos';
import { buildArmRegionPoints, buildBulgeRegionPoints, buildDiskRegionPoints, buildHaloRegionPoints, buildDarkGlow } from '../group/galaxyGenerator';
import { buildRegionEnvironment, type RegionEnvironment } from '../group/regionHaze';
import { SUN_POS } from '../galaxy/GalaxyScene';
import { createNotableObject, type NotableObject3D } from './NotableObject3D';
import { createStructureModel, type StructureModel3D } from './StructureModel3D';
import { GALAXY_STRUCTURES, type GalaxyStructureInfo } from './galaxyStructures';

/** 各视觉形态的标记世界尺寸；三维模型在该尺寸的标准化空间内构建。 */
const LOOK_SCALE: Record<NotableStar['look'], number> = {
  spike: 560, soft: 660, giant: 950, belt: 1000, binary: 680, shell: 760, blackhole: 680,
  nebula: 1050, cluster: 900, sun: 820,
};

/** 科学资产近景构图微调（仅改变展示缩放/聚焦距离，不改变模型几何）：
 *  用于倾角接近视线或薄环/轨道天体的平行光式构图，避免相机深入模型内部产生过强透视畸变。 */
const SKY_FACE_DIR = new Vector3(0, 0, 1);
const VIEW_SCALE_MUL: Record<string, number> = {
  'Eta Carinae': 1.0,
  'Vega': 1.0,
  'Sagittarius A*': 1.0,
};
const VIEW_DIST_MUL: Record<string, number> = {
  'Eta Carinae': 1.0,
  'Vega': 1.45,
  'Sagittarius A*': 1.05,
  'RSGC1': 0.52,
  'Jewel Box': 0.82,
  'Double Cluster': 1.05,
  "Orion's Belt": 1.18,
  'Outer Arm Blue Supergiant': 1.25,
  'Garnet Star': 1.18,
};

/** 点击半径（模型标准化坐标）：覆盖可见主体，不包含外围定位环；弥散星云增加少量操作余量。 */
const PICK_RADIUS: Record<NotableStar['look'], number> = {
  spike: 0.38, soft: 0.40, giant: 0.49, belt: 0.72, binary: 0.66, shell: 0.66,
  blackhole: 0.84, nebula: 1.25, cluster: 0.68, sun: 0.52,
};

// S2 真实开普勒轨道根数（GRAVITY / Keck：Gillessen et al. 2017, GRAVITY Collaboration 2022）
// P = 16.0518 yr, a = 970 AU, e = 0.88466, i = 133.818 deg, Omega = 227.85 deg, omega = 66.13 deg。
// 半长轴按展示尺度压缩，使近日点落在黑洞引力透镜模型外侧、远日点在银心总览中仍清晰可见。
const S2_A_DISPLAY = 2400;
const S2_E = 0.88466;
const S2_PERIOD_MS = 78_000;
const S2_INC = (133.818 * Math.PI) / 180;
const S2_NODE = (227.85 * Math.PI) / 180;
const S2_PERI = (66.13 * Math.PI) / 180;

function solveS2EccentricAnomaly(M: number): number {
  const m = Math.atan2(Math.sin(M), Math.cos(M));
  let E = m + S2_E * Math.sin(m);
  for (let k = 0; k < 6; k++) E -= (E - S2_E * Math.sin(E) - m) / (1 - S2_E * Math.cos(E));
  return E;
}

/** S2 轨道位置（半长轴方向按倾角 i 与升交点 Ω 在三维空间取向，近心点幅角 ω 在轨道面内旋转）。 */
function s2OrbitPosition(timeMs: number, out = new Vector3()): Vector3 {
  const M = ((timeMs / S2_PERIOD_MS) * Math.PI * 2) % (Math.PI * 2);
  const E = solveS2EccentricAnomaly(M);
  // Orbital plane local coords with focus at origin: x' = a(cosE - e), y' = a sqrt(1-e^2) sinE
  const xp = S2_A_DISPLAY * (Math.cos(E) - S2_E);
  const yp = S2_A_DISPLAY * Math.sqrt(1 - S2_E * S2_E) * Math.sin(E);
  // Rotate in orbital plane by argument of periapsis ω
  const u = xp * Math.cos(S2_PERI) - yp * Math.sin(S2_PERI);
  const v = xp * Math.sin(S2_PERI) + yp * Math.cos(S2_PERI);
  // Incline plane by i around line of nodes, then rotate by Ω around Y:
  // node basis e1=(1,0,0), e2=(0, cos i, sin i), normal=(0, -sin i, cos i)
  const x0 = u;
  const y0 = v * Math.cos(S2_INC);
  const z0 = v * Math.sin(S2_INC);
  const cn = Math.cos(S2_NODE), sn = Math.sin(S2_NODE);
  return out.set(x0 * cn + z0 * sn, y0, -x0 * sn + z0 * cn);
}

/** 细线定位环：线段圆环 + 四向短刻度（低分辨率可清晰显示，贴近后淡出）。 */
let haloTexture: CanvasTexture | null = null;
function makeHaloTexture(): CanvasTexture {
  if (haloTexture) return haloTexture;
  const S = 256, c = S / 2;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d')!;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(c, c, 116, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(c, c, 104, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 2.6;
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * 122, c + Math.sin(a) * 122);
    ctx.lineTo(c + Math.cos(a) * 128, c + Math.sin(a) * 126 + 4);
    ctx.stroke();
  }
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace;
  haloTexture = tex;
  return tex;
}

function rgbToHex(rgb: string): number {
  const [r, g, b] = rgb.split(',').map((v) => Number(v.trim()));
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
}

interface NotableMarker {
  model: NotableObject3D;
  pickSprite: Sprite;
  label: CSS2DObject;
  en: string;
  baseScale: number;
  look: NotableStar['look'];
  pulse: boolean;
  phase: number;
  halo: Sprite;
  /** 参考影像文件名；能代表本体色调时用于材质采样，同时供资料卡显示来源。 */
  photoFile: string;
}

export class RegionDetailScene implements SceneDef {
  name = 'region';
  scene = new Scene();
  camera = {
    near: 10, far: 500000, minDistance: 200, maxDistance: 300000,
    startPos: new Vector3(30000, 24000, 50000),
    startTarget: new Vector3(0, 0, 0),
  };

  current: GalaxyRegion | null = null;
  private points?: { obj: Object3D; dispose(): void };
  private structure?: StructureModel3D;
  private positions: Float32Array | null = null;
  private sizes: Float32Array | null = null;
  private zoomStar: Vector3 | null = null;
  private zoomStarDir = new Vector3();
  private sunMarker?: Sprite;
  private sunLabel?: CSS2DObject;
  notableMarkers: NotableMarker[] = [];
  private notablePickables: Sprite[] = [];
  private orbitLine?: Line;
  private raycaster = new Raycaster();
  private timeMs = 0;
  private env: RegionEnvironment | null = null;
  private _v = new Vector3();
  private focusBlend = 0;

  constructor(private rig: CameraRig) {}

  /** 搜索索引：传入区域的全部代表天体，含中文名、英文名、常用简称与区域名。 */
  searchEntries(region: GalaxyRegion): { name: string; match: string; position: Vector3 | null; kind: 'notable'; scale: number }[] {
    return (region.notable ?? []).map((star, i) => {
      const position = this.notablePos(region, star, i);
      return {
        name: star.name,
        match: `${star.name} ${star.en} ${region.name} ${region.nameEn} ${region.key}`.toLowerCase(),
        position,
        kind: 'notable',
        scale: LOOK_SCALE[star.look],
      };
    });
  }

  /** 切换展示的区域（重建粒子与三维天体，旧资源释放）。 */
  setRegion(region: GalaxyRegion): void {
    if (this.current?.key === region.key) return;
    if (this.points) {
      this.scene.remove(this.points.obj);
      this.points.dispose();
      this.points = undefined;
    }
    this.clearStructure();
    this.current = region;
    this.focusBlend = 0;
    this.zoomStar = null;

    if (this.env) {
      this.scene.remove(this.env.group);
      this.env.dispose();
      this.env = null;
    }
    this.env = buildRegionEnvironment(region);
    for (const sp of this.env.sprites) sp.userData.baseOpacity = sp.material.opacity;
    this.scene.add(this.env.group);

    const structureInfo = GALAXY_STRUCTURES[region.key];
    if (structureInfo) {
      this.positions = null;
      this.sizes = null;
      this.zoomStar = null;
      this.mountStructure(structureInfo);
    } else {
      let obj: Object3D;
      switch (region.kind) {
        case 'arm': obj = buildArmRegionPoints(region.arm!, '96.0'); break;
        case 'disk': obj = buildDiskRegionPoints('96.0'); break;
        case 'halo': obj = buildHaloRegionPoints('96.0'); break;
        case 'dark': obj = buildDarkGlow(); break;
        default: obj = buildBulgeRegionPoints('96.0');
      }
      this.scene.add(obj);
      const pgeo = (obj as import('three').Points).geometry as BufferGeometry | undefined;
      this.positions = (pgeo?.getAttribute('position')?.array as Float32Array) ?? null;
      this.sizes = (pgeo?.getAttribute('size')?.array as Float32Array) ?? null;
      this.zoomStar = null;
      this.points = {
        obj,
        dispose: () => {
          const geos = new Set<BufferGeometry>();
          obj.traverse((o) => {
            const m = o as import('three').Mesh;
            const g = (o as import('three').Points).geometry as BufferGeometry | undefined;
            if (g && !geos.has(g)) { geos.add(g); g.dispose(); }
            if (m.material) {
              const mats = Array.isArray(m.material) ? m.material : [m.material];
              for (const mt of mats) retireShaderMaterial(mt);
            }
          });
        },
      };
    }

    if (this.sunMarker) {
      this.scene.remove(this.sunMarker, this.sunLabel!);
      this.sunMarker.material.map?.dispose();
      this.sunMarker.material.dispose();
      this.sunMarker = undefined;
      this.sunLabel = undefined;
    }
    if (region.hasSun) {
      const glow = makeGlowTexture('rgba(255,250,225,1)', 'rgba(255,220,140,0)');
      const marker = new Sprite(new SpriteMaterial({
        map: glow, blending: AdditiveBlending, transparent: true, depthWrite: false,
      }));
      marker.position.copy(SUN_POS);
      marker.scale.setScalar(1400);
      marker.userData.pickKey = 'sun-marker';
      this.scene.add(marker);
      this.sunMarker = marker;
      const label = new CSS2DObject(this.makeLabel('☉ 太阳系 · 点击进入', 'galaxy-sun'));
      label.position.copy(SUN_POS);
      this.scene.add(label);
      this.sunLabel = label;
    }

    // 每个代表天体：全部由程序化三维模型本体构成（球面恒星/点云星团/体积星云/吸积盘），
    // 可代表本体颜色的参考影像才会回写材质；轨道或环境示意图不参与对象定色。
    this.clearNotable();
    (region.notable ?? []).forEach((star, i) => {
      const position = this.notablePos(region, star, i);
      if (!position) return;
      const model = createNotableObject(star, i);
      const baseScale = LOOK_SCALE[star.look];
      model.group.position.copy(position);
      model.group.scale.setScalar(baseScale);
      this.scene.add(model.group);

      const photoMeta = NOTABLE_PHOTOS[star.en];
      const photoFile = photoMeta?.file ?? star.detail ?? '';
      const halo = new Sprite(new SpriteMaterial({
        map: makeHaloTexture(), color: new Color(rgbToHex(star.rgb)), transparent: true,
        depthWrite: false, depthTest: false, opacity: 0.85, blending: AdditiveBlending,
      }));
      halo.position.copy(position);
      halo.renderOrder = 4;
      this.scene.add(halo);

      const label = new CSS2DObject(this.makeLabel(star.name, 'star-tag'));
      label.position.copy(position);
      if (region.kind === 'center' && i > 0) label.center.set(0.5, 2.4);
      this.scene.add(label);

      // 紧凑的屏幕空间拾取代理，避免邻星的透明光晕相互抢占点击。
      const pickProxy = new Sprite(new SpriteMaterial({ transparent: true, opacity: 0 }));
      pickProxy.position.copy(position);
      pickProxy.scale.setScalar(baseScale * PICK_RADIUS[star.look] * 2);
      pickProxy.visible = false;
      pickProxy.userData.notableIndex = i;
      this.scene.add(pickProxy);
      this.notablePickables.push(pickProxy);
      const marker: NotableMarker = {
        model, label, pickSprite: pickProxy, en: star.en, baseScale, look: star.look,
        pulse: !!star.pulse, phase: i * 1.7, halo, photoFile,
      };
      this.notableMarkers.push(marker);
      if (photoFile && photoMeta?.useForModelPalette !== false) {
        const regionKey = region.key;
        new TextureLoader().load(
          `textures/notables/${photoFile}`,
          (tex) => {
            if (this.current?.key !== regionKey || !this.notableMarkers.includes(marker)) { tex.dispose(); return; }
            // 参考图只读取像素提取色调并回写三维材质；WebGL 本体不贴这张 2D 图片。
            model.applyPhotoImage(tex.image as CanvasImageSource);
            tex.dispose();
          },
          undefined,
          () => { /* 参考影像加载失败时保留程序化三维模型与星表配色 */ },
        );
      }
    });
    if (region.kind === 'center') this.addS2Orbit();

    const isBulge = region.kind === 'bulge';
    const mobile = window.innerWidth <= 780;
    this.camera.startPos = isBulge
      ? new Vector3(13000, 7600, 17000)
      : new Vector3(26000, 22000, 44000);
    this.camera.startTarget = new Vector3(isBulge ? 1500 : region.kind === 'arm' ? 25500 : 0, 0, 0);
    if (structureInfo && region.kind === 'arm' && region.arm) {
      this.camera.startTarget.set(structureInfo.target[0], structureInfo.target[1], structureInfo.target[2]);
      const rRef = Math.hypot(this.camera.startTarget.x, this.camera.startTarget.z);
      const [x2, z2] = armCenterPoint(region.arm, rRef + 100);
      let tx = x2 - this.camera.startTarget.x, tz = z2 - this.camera.startTarget.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      // Lateral normal in XZ plane
      const lx = -tz, lz = tx;
      const co = structureInfo.cameraOffset; // [along tangent, height, lateral]
      const cx = this.camera.startTarget.x + tx * co[0] + lx * co[2];
      const cz = this.camera.startTarget.z + tz * co[0] + lz * co[2];
      this.camera.startPos.set(cx, this.camera.startTarget.y + co[1], cz);
      const dist = this.camera.startPos.distanceTo(this.camera.startTarget);
      this.camera.minDistance = 120;
      this.camera.maxDistance = dist * 6;
      return;
    } else if (structureInfo && (region.kind === 'disk' || region.kind === 'bulge')) {
      const to = structureInfo.target;
      this.camera.startTarget.set(to[0], to[1], to[2]);
      const co = structureInfo.cameraOffset;
      this.camera.startPos.set(to[0] + co[0], to[1] + co[1], to[2] + co[2]);
      const dist = this.camera.startPos.distanceTo(this.camera.startTarget);
      this.camera.minDistance = 120;
      this.camera.maxDistance = dist * 6;
      return;
    }

    if (region.kind === 'arm') {
      const rMid = (region.arm!.rMinLy + region.arm!.rMaxLy) / 2;
      const [ax, az] = armCenterPoint(region.arm!, rMid);
      this.camera.startTarget.set(ax * 0.82 + (mobile ? 0 : 5000), 0, az * 0.82);
      this.camera.startPos.copy(this.camera.startTarget).add(new Vector3(19000, 21000, 33000));
    }
    this.camera.minDistance = isBulge ? 60 : 40;
    this.camera.maxDistance = isBulge ? 80000 : 260000;
    // 注意：这里只更新目标机位参数，不触碰共享 rig 相机；相机只在黑罩覆盖后由 SceneManager/applyOverviewCamera 切换，
    // 避免一级全景在淡出期间被拉到详情机位而出现“贴近旋臂的中间放大态”。
  }

  /** 在黑罩覆盖下把当前相机切到本区块总览机位（跨场景由 SceneManager 默认分支完成，同场景切区块用此方法）。 */
  applyOverviewCamera(): void {
    this.focusBlend = 0;
    this.zoomStar = null;
    this.rig.cancelFlight();
    this.rig.follow(null);
    this.rig.setBounds(this.camera);
    this.rig.setView(this.camera.startPos, this.camera.startTarget);
  }

  isStructureVisible(): boolean {
    if (!this.structure) return true;
    return this.structure.group.userData.structureLoaded === true && this.structure.isVisibleReady();
  }

  /** 等待当前区块的结构模型与全部代表天体模型完成编译揭示；自带超时与切区兜底，绝不悬挂。 */
  whenContentVisible(timeoutMs = 1700): Promise<void> {
    const regionKey = this.current?.key;
    const ready = (): boolean => {
      if (this.current?.key !== regionKey) return true;
      if (!this.isStructureVisible()) return false;
      for (const m of this.notableMarkers) {
        if (!m.model.isVisibleReady()) return false;
      }
      return true;
    };
    if (ready()) return Promise.resolve();
    const t0 = performance.now();
    return new Promise((resolve) => {
      const tick = (): void => {
        if (ready() || performance.now() - t0 >= timeoutMs) resolve();
        else setTimeout(tick, 30);
      };
      setTimeout(tick, 30);
    });
  }

  /** 光标视线附近的恒星：优先取 2500 光年视距内最亮的一颗，兜底取全场最近。 */
  private nearestStarToRay(origin: Vector3, dir: Vector3): Vector3 | null {
    const pos = this.positions;
    if (!pos) return null;
    let best = -1, bestSize = -1;
    let fallback = -1, fallbackD2 = Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      const px = pos[i] - origin.x, py = pos[i + 1] - origin.y, pz = pos[i + 2] - origin.z;
      const t = px * dir.x + py * dir.y + pz * dir.z;
      if (t < 50) continue;
      const dx = px - dir.x * t, dy = py - dir.y * t, dz = pz - dir.z * t;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < fallbackD2) { fallbackD2 = d2; fallback = i; }
      if (d2 > 6250000) continue;
      const sz = this.sizes ? this.sizes[i / 3] : 1;
      if (sz > bestSize) { bestSize = sz; best = i; }
    }
    const pick = best >= 0 ? best : fallback;
    return pick >= 0 ? this._v.set(pos[pick], pos[pick + 1], pos[pick + 2]) : null;
  }

  notablePos(region: GalaxyRegion, star: NotableStar, i: number): Vector3 | null {
    if (region.kind === 'center') {
      return star.en === 'Sagittarius A*'
        ? new Vector3(0, 0, 0)
        : s2OrbitPosition(this.timeMs);
    }
    if (region.kind === 'bulge') {
      return [new Vector3(3200, 600, -2200), new Vector3(-2600, 900, 1900)][i] ?? null;
    }
    if (region.kind === 'disk') {
      if (star.en === 'The Sun') return new Vector3(26672, 0, 0);
      const az = (i * 26 - 40) * (Math.PI / 180);
      const r = 26672 + (i % 2 ? 1500 : -1300);
      return new Vector3(Math.cos(az) * r, i % 2 ? 320 : -320, Math.sin(az) * r);
    }
    if (region.kind === 'arm' && region.arm && star.at !== undefined) {
      const arc = GALAXY_STRUCTURES[region.key]?.arc;
      if (arc && region.key !== 'arm-local') {
        // 非本地臂：把代表天体按 star.at 平滑排布到结构弧段 [thMin, thMax] 的 0.09~0.91 区间，
        // 严格落在 r = r0·exp(tanP·(th − phase)) 螺线曲线上，保证全部位于星云带内且不重叠。
        const ats = (region.notable ?? []).map((n) => n.at ?? 0);
        const minAt = Math.min(...ats), maxAt = Math.max(...ats);
        const s = maxAt > minAt ? (star.at - minAt) / (maxAt - minAt) : 0.5;
        const th = arc.thMin + (arc.thMax - arc.thMin) * (0.09 + 0.82 * s);
        const r = arc.r0 * Math.exp(arc.tanPitch * (th - arc.phase));
        return new Vector3(r * Math.cos(th), ((i % 3) - 1) * 380, r * Math.sin(th));
      }
      const r = region.arm.rMinLy + (region.arm.rMaxLy - region.arm.rMinLy) * star.at;
      const [x, z] = armCenterPoint(region.arm, r);
      return new Vector3(x, ((i % 3) - 1) * 380, z);
    }
    if (region.kind === 'halo') {
      const az = i * 2.1 + 0.6;
      return new Vector3(Math.cos(az) * 60000, 9000, Math.sin(az) * 60000);
    }
    return null;
  }

  private clearStructure(): void {
    if (this.structure) {
      this.scene.remove(this.structure.group);
      this.structure.dispose();
      this.structure = undefined;
    }
  }

  private mountStructure(info: GalaxyStructureInfo): void {
    const st = createStructureModel(info);
    st.group.position.set(info.position[0], info.position[1], info.position[2]);
    st.group.scale.setScalar(info.scale);
    this.scene.add(st.group);
    this.structure = st;
    void st.ready.then(() => {
      if (this.structure !== st || this.current?.key !== info.regionKey) return;
      this.captureStructureFieldPoints(st);
    });
  }

  /** 从结构模型的主星点云中提取世界坐标与尺寸，供光标缩放吸附继续使用。 */
  private captureStructureFieldPoints(st: StructureModel3D): void {
    st.group.updateMatrixWorld(true);
    const found: import('three').Points[] = [];
    st.group.traverse((o) => {
      const p = o as import('three').Points;
      if (p.isPoints) found.push(p);
    });
    const src: import('three').Points | null = found[0] ?? null;
    if (!src) return;
    const pos = src.geometry.getAttribute('position');
    const aSize = src.geometry.getAttribute('aSize');
    if (!pos) return;
    const out = new Float32Array(pos.count * 3);
    const sizes = new Float32Array(pos.count);
    const v = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(src.matrixWorld);
      out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
      sizes[i] = aSize ? aSize.getX(i) : 1;
    }
    this.positions = out;
    this.sizes = sizes;
  }

  private clearNotable(): void {
    for (const marker of this.notableMarkers) {
      this.scene.remove(marker.model.group);
      marker.model.dispose();
      this.scene.remove(marker.label);
      this.scene.remove(marker.halo);
      marker.halo.material.dispose();
      this.scene.remove(marker.pickSprite);
      marker.pickSprite.material.dispose();
    }
    this.notableMarkers = [];
    this.notablePickables = [];
    if (this.orbitLine) {
      this.scene.remove(this.orbitLine);
      this.orbitLine.geometry.dispose();
      (this.orbitLine.material as LineBasicMaterial).dispose();
      this.orbitLine = undefined;
    }
  }

  private addS2Orbit(): void {
    const pts: Vector3[] = [];
    // Draw exact geometric Kepler ellipse (sample eccentric anomaly uniformly for smooth curve)
    for (let i = 0; i <= 180; i++) {
      const E = (i / 180) * Math.PI * 2;
      const xp = S2_A_DISPLAY * (Math.cos(E) - S2_E);
      const yp = S2_A_DISPLAY * Math.sqrt(1 - S2_E * S2_E) * Math.sin(E);
      const u = xp * Math.cos(S2_PERI) - yp * Math.sin(S2_PERI);
      const v = xp * Math.sin(S2_PERI) + yp * Math.cos(S2_PERI);
      const x0 = u, y0 = v * Math.cos(S2_INC), z0 = v * Math.sin(S2_INC);
      const cn = Math.cos(S2_NODE), sn = Math.sin(S2_NODE);
      pts.push(new Vector3(x0 * cn + z0 * sn, y0, -x0 * sn + z0 * cn));
    }
    const geo = new BufferGeometry().setFromPoints(pts);
    this.orbitLine = new Line(geo, new LineBasicMaterial({
      color: 0x7fe0ea, transparent: true, opacity: 0.55, depthWrite: false,
    }));
    this.scene.add(this.orbitLine);
  }

  private makeLabel(text: string, cls = ''): HTMLDivElement {
    const div = document.createElement('div');
    div.className = `body-label ${cls}`.trim();
    div.textContent = text;
    return div;
  }

  /** 光标射线命中的代表天体（与点击拾取共用同一套屏幕空间代理）。 */
  private notableAtRay(ray: Ray): NotableMarker | null {
    if (!this.notableMarkers.length) return null;
    const candidates = this.notablePickables.filter((_, i) => this.notableMarkers[i]?.model.group.visible);
    if (!candidates.length) return null;
    this.raycaster.camera = this.rig.camera;
    this.raycaster.ray.copy(ray);
    const hit = this.raycaster.intersectObjects(candidates, false)[0];
    if (!hit) return null;
    const idx = (hit.object as Sprite).userData.notableIndex as number;
    return this.notableMarkers[idx] ?? null;
  }

  private sunAtRay(ray: Ray): boolean {
    if (!this.sunMarker?.visible) return false;
    this.raycaster.camera = this.rig.camera;
    this.raycaster.ray.copy(ray);
    return this.raycaster.intersectObject(this.sunMarker, false).length > 0;
  }

  onEnter(): void {
    this.focusBlend = 0;
    this.zoomStar = null;
    this.rig.setZoomMode('cursor');
    this.rig.controls.enablePan = true;
    this.rig.controls.rotateSpeed = 0.65;
    const fwd = new Vector3();
    this.rig.setZoomFocusResolver((ray) => {
      if (this.zoomStar) {
        const toStar = this._v.copy(this.zoomStar).sub(ray.origin);
        this.rig.camera.getWorldDirection(fwd);
        if (toStar.dot(fwd) > toStar.length() * 0.9995) return this.zoomStar;
        if (toStar.dot(ray.direction) > 0 && this.zoomStarDir.dot(ray.direction) > 0.9995) return this.zoomStar;
      }
      // 光标落在代表天体（星云/恒星模型）上时，缩放目标锁定到模型中心，
      // 避免吸附到周围点云恒星，导致镜头逐渐偏离模型、旋转后画面变空。
      const notable = this.notableAtRay(ray);
      if (notable) {
        this.zoomStar = notable.model.group.position.clone();
        this.zoomStarDir.copy(ray.direction);
        return this.zoomStar;
      }
      if (this.sunAtRay(ray)) {
        this.zoomStar = SUN_POS.clone();
        this.zoomStarDir.copy(ray.direction);
        return this.zoomStar;
      }
      const star = this.nearestStarToRay(ray.origin, ray.direction);
      if (star) {
        this.zoomStar = star.clone();
        this.zoomStarDir.copy(ray.direction);
      }
      return star;
    });
    for (const marker of this.notableMarkers) marker.label.element.style.display = '';
    if (this.sunLabel) this.sunLabel.element.style.display = '';
  }

  resize(): void {
    if (this.env?.uPixelRatio) this.env.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 1.5);
  }

  onExit(): void {
    for (const marker of this.notableMarkers) marker.label.element.style.display = 'none';
    if (this.sunLabel) this.sunLabel.element.style.display = 'none';
  }

  pick(ndc: Vector2): PickHit | null {
    this.raycaster.setFromCamera(ndc, this.rig.camera);
    if (this.notablePickables.length) {
      const visiblePickables = this.notablePickables.filter((_, i) => this.notableMarkers[i]?.model.group.visible);
      const hit = this.raycaster.intersectObjects(visiblePickables, false)[0];
      if (hit) {
        const idx = (hit.object as Sprite).userData.notableIndex as number;
        const star = this.current?.notable?.[idx];
        if (star) {
          return {
            key: `notable:${idx}`, kind: 'marker', label: star.name,
            position: hit.object.position.clone(), radius: this.notableMarkers[idx]?.baseScale ?? 600,
          };
        }
      }
    }
    if (this.sunMarker && this.raycaster.intersectObject(this.sunMarker, false)[0]) {
      return { key: 'sun-marker', kind: 'marker', label: '太阳系', position: SUN_POS.clone(), radius: 400 };
    }
    return null;
  }

  focusFrameFor(marker: NotableMarker): { scaleMul: number; dist: number } {
    const distanceFactor: Record<NotableStar['look'], number> = {
      spike: 1.7, soft: 1.8, giant: 1.8, belt: 2.1, binary: 2.0, shell: 2.2,
      blackhole: 2.2, nebula: 3.0, cluster: 2.1, sun: 2.0,
    };
    const scaleMul = VIEW_SCALE_MUL[marker.en] ?? 1.0;
    const mul = VIEW_DIST_MUL[marker.en] ?? 1.0;
    const dist = Math.max(600, marker.baseScale * (distanceFactor[marker.look] ?? 1.8) * mul);
    return { scaleMul, dist };
  }

  /** 点击后天体成为旋转中心；拖动绕其旋转，滚轮继续朝该天体缩放。 */
  focusStar(pos: Vector3, markerScale: number): void {
    let marker = this.notableMarkers.find((item) => item.model.group.position.distanceToSquared(pos) < 1e-6);
    if (!marker) {
      // Moving bodies (e.g. S2 on its real Kepler orbit) may have drifted slightly between calls.
      let bestD2 = Infinity;
      for (const item of this.notableMarkers) {
        const d2 = item.model.group.position.distanceToSquared(pos);
        if (d2 < bestD2 && d2 < item.baseScale * item.baseScale * 16) { bestD2 = d2; marker = item; }
      }
    }
    const dist = marker ? this.focusFrameFor(marker).dist : Math.max(600, markerScale * 1.8);
    this.zoomStarDir.copy(pos).sub(this.rig.camera.position).normalize();
    if (marker && marker.en === 'S2 Star') {
      const m = marker;
      this.rig.follow(() => m.model.group.position);
      this.rig.flyTo(m.model.group.position, dist, 1100, SKY_FACE_DIR);
      this.zoomStar = m.model.group.position.clone();
    } else {
      this.rig.follow(null);
      this.rig.flyTo(pos, dist, 1100, SKY_FACE_DIR);
      this.zoomStar = pos.clone();
    }
  }

  update(dtMs: number, simMs: number): void {
    void simMs;
    this.timeMs += dtMs;
    const cameraPosition = this.rig.camera.position;
    const focusTarget = this.rig.controls.target;
    // Advance S2 along its true Kepler ellipse
    for (const marker of this.notableMarkers) {
      if (marker.en === 'S2 Star') {
        s2OrbitPosition(this.timeMs, marker.model.group.position);
      }
    }
    if (this.env?.uPixelRatio) this.env.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 1.5);
    // 近景主角按“镜头正在看哪里”判定，而不是只看镜头离谁近：
    // 绕星云旋转时镜头可能掠过邻近标记，若按最近镜头距离切换焦点，会把正在看的天体藏掉。
    let focused: NotableMarker | undefined;
    let focusedTargetRatio = Infinity;
    for (const marker of this.notableMarkers) {
      const pos = marker.model.group.position;
      const camRatio = cameraPosition.distanceTo(pos) / marker.baseScale;
      if (camRatio > 4.5) continue;
      const targetRatio = focusTarget.distanceTo(pos) / marker.baseScale;
      if (targetRatio > 0.85) continue;
      this._v.copy(pos).project(this.rig.camera);
      if (Math.abs(this._v.x) > 1.05 || Math.abs(this._v.y) > 1.05 || this._v.z > 1) continue;
      if (targetRatio < focusedTargetRatio) { focusedTargetRatio = targetRatio; focused = marker; }
    }
    // 近景只保留当前天体，避免按总览角尺寸放大的邻星光球穿过当前模型。
    const targetBlend = focused ? 1 : 0;
    this.focusBlend += (targetBlend - this.focusBlend) * Math.min(1, Math.max(dtMs, 16) * 0.009);
    if (focused && this.focusBlend < 0.05) this.focusBlend = 0.5;
    if (this.env) {
      this.env.focusDimUniform.value = 1 - 0.86 * this.focusBlend;
      for (const sp of this.env.sprites) {
        const base = Number(sp.userData.baseOpacity ?? sp.material.opacity);
        sp.material.opacity = base * (1 - 0.93 * this.focusBlend);
      }
    }
    if (this.points) this.points.obj.visible = !focused;
    if (this.structure) {
      this.structure.group.visible = !focused;
      this.structure.update(this.timeMs, this.rig.camera);
    }
    if (this.sunMarker) this.sunMarker.visible = !focused;
    if (this.sunLabel) this.sunLabel.visible = !focused;
    if (this.orbitLine) {
      const orbitMaterial = this.orbitLine.material as LineBasicMaterial;
      this.orbitLine.visible = !focused || focused.look === 'blackhole';
      // Keep S2's orbit as context in the Sagittarius A* close-up without letting
      // a screen-spanning cyan line compete with the small shadow and accretion flow.
      orbitMaterial.opacity = focused?.look === 'blackhole' ? 0.13 : 0.55;
    }
    for (const marker of this.notableMarkers) {
      const modelPosition = marker.model.group.position;
      const distance = cameraPosition.distanceTo(modelPosition);
      // At galactic-center overview, fixed model sizes leave room for the neighbouring S2 marker.
      // Other regions retain their distance-linked marker size.
      const visual = this.current?.kind === 'center'
        ? marker.baseScale
        : Math.max(marker.baseScale, distance * 0.042);
      let radiusPulse = 1;
      let brightness = 1;
      let pulsationPhase = 0.5;
      if (marker.pulse) {
        const phase = this.timeMs * 0.0028 + marker.phase;
        if (marker.en === 'RR Lyrae Variable') {
          // RR Lyrae light curves rise quickly and fade more slowly; compress the cycle for visibility.
          const cycle = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
          const rise = cycle / 0.18;
          const fade = (cycle - 0.18) / 0.82;
          const lightCurve = cycle < 0.18
            ? rise * rise * (3 - 2 * rise)
            : 1 - fade * fade * (3 - 2 * fade);
          radiusPulse = 0.94 + 0.12 * lightCurve;
          brightness = 0.58 + 0.42 * lightCurve;
          pulsationPhase = lightCurve;
        } else if (marker.en === 'Cepheid Variable' || marker.en === 'Outer Arm Cepheid') {
          // Four-second demonstration cycle: radius, temperature and light each follow
          // the same asymmetric phase, while retaining their own physically distinct ranges.
          const cycle = ((this.timeMs * 0.00025 + marker.phase / (Math.PI * 2)) % 1 + 1) % 1;
          const rise = cycle / 0.28;
          const fade = (cycle - 0.28) / 0.72;
          const lightCurve = cycle < 0.28
            ? rise * rise * (3 - 2 * rise)
            : 1 - fade * fade * (3 - 2 * fade);
          radiusPulse = 0.94 + 0.12 * lightCurve;
          brightness = 0.68 + 0.32 * lightCurve;
          pulsationPhase = lightCurve;
        } else if (marker.en === 'Delta Scuti') {
          // Delta Scuti stars have low-amplitude, multi-mode pulsation; compress
          // the 4.65-hour prototype period for demonstration while keeping it subtle.
          const cycle = ((this.timeMs * 0.00035 + marker.phase / (Math.PI * 2)) % 1 + 1) % 1;
          const lightCurve = 0.5 + 0.5 * Math.sin(cycle * Math.PI * 2);
          radiusPulse = 0.987 + 0.026 * lightCurve;
          brightness = 0.89 + 0.11 * lightCurve;
          pulsationPhase = lightCurve;
        } else {
          radiusPulse = 1 + 0.09 * Math.sin(phase);
          brightness = 0.92 + radiusPulse * 0.08;
        }
      }
      // 拾取代理与当前屏幕角尺寸同步；旧的固定 0.012 弧度使星云只有中心几像素可点击。
      marker.pickSprite.scale.setScalar(visual * radiusPulse * PICK_RADIUS[marker.look] * 2);
      marker.pickSprite.position.copy(modelPosition);
      marker.halo.position.copy(modelPosition);
      marker.model.group.visible = !focused || focused === marker;
      const scaleMul = this.focusFrameFor(marker).scaleMul;
      marker.model.group.scale.setScalar(visual * radiusPulse * scaleMul);
      marker.model.update(this.timeMs, this.rig.camera, brightness, pulsationPhase);
      marker.label.visible = !focused || focused === marker;
      if (focused === marker) {
        const labelHeight = marker.look === 'nebula' ? 0.68 : marker.look === 'blackhole' ? 0.84 : 0.58;
        marker.label.position.copy(modelPosition);
        marker.label.position.y += visual * labelHeight;
      } else {
        // 未聚焦时名字此前直接贴在模型中心，正好压住天体本体；
        // 同样按天体类型给一个高度系数把名字抬到球体上方。
        const labelHeight = marker.look === 'nebula' ? 0.68 : marker.look === 'blackhole' ? 0.84 : 0.58;
        marker.label.position.copy(modelPosition);
        marker.label.position.y += visual * labelHeight;
      }

      const nearFade = Math.min(1, Math.max(0, (distance - 6000) / 9000));
      marker.halo.scale.setScalar(this.current?.kind === 'center'
        ? visual * 1.55
        : Math.max(visual * 1.45, distance * 0.075));
      marker.halo.material.opacity = 0.52 * nearFade;
      marker.halo.material.rotation = this.timeMs * 0.00012 + marker.phase;
      // Blender 科学模型自带物理光晕/日冕，旧的瞄准圆环贴图会叠加成双黑环伪影，加载后关闭。
      marker.halo.visible = nearFade > 0.01 && (!focused || focused === marker)
        && !marker.model.group.userData.blenderAsset;
    }
    if (this.sunMarker) {
      const pulse = 1 + Math.sin(this.timeMs * 0.0022) * 0.28;
      const distance = this.rig.camera.position.distanceTo(SUN_POS);
      this.sunMarker.scale.setScalar(Math.min(1400 * pulse, distance * 0.14));
    }
  }
}
