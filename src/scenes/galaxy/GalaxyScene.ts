/** 银河系场景：三维体积旋臂模型（体积星云 + 尘埃消光 + 三维星点）+ HYG 真实恒星层 + 银盘亮带 + 太阳标记。
 *  首屏/加载期使用一次性 2D 烘焙贴图平滑过渡，三维模型就绪编译完成后交叉淡入；三维失败时保留 2D 烘焙回退。
 *  尺度：1 场景单位 = 1 光年。银心在原点，太阳在 (26672, 0, 0)。
 *  HYG 星表为银道直角坐标（太阳原点、+x 指向银心、+z 北银极），
 *  映射 scene = SUN_POS + (-gx, gz, gy)，保持右手系且北银极朝上。 */

import {
  AdditiveBlending, BackSide, BufferGeometry, CanvasTexture, Color, CylinderGeometry,
  DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, PlaneGeometry, Points,
  Group, Raycaster, Scene, ShaderMaterial, SRGBColorSpace, Sprite, SpriteMaterial, Vector2, Vector3,
  type WebGLRenderer,
} from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { CameraRig } from '../../core/CameraRig';
import type { PickHit, SceneDef } from '../../core/SceneManager';
import { makeGlowTexture } from '../../core/textures';
import {
    buildGlobulars,
    buildBackgroundGalaxies, buildTealNebulas, buildForegroundStars, buildArmTrace,
    makePointsMaterial, mulberry32, type ArmTrace,
  } from '../group/galaxyGenerator';
import { bakeGalaxyTexture, GALAXY_TEX_RADIUS_LY, type BakedGalaxyTexture } from './galaxyShader';
import { createPanoramaModel, type PanoramaModel } from './PanoramaModel3D';

import { bvToRgb, loadStarCatalog, STAR_NAME_CN, type StarCatalog } from '../../astro/stars';
import { ARM_AID, REGIONS, regionForHover, type GalaxyRegion } from './regions';

export const SUN_POS = new Vector3(26672, 0, 0); // R0 = 8.178 kpc（Reid 2019）
const PC_TO_LY = 3.26156;
const ENTER_SOLAR_DIST = 60; // 相机距太阳多近时触发进入太阳系
const AUTO_ROT_SPEED = 0.5;  // 自转速度（OrbitControls autoRotateSpeed，正值 = 银河系顺时针缓转）

/** 银盘亮带纹理：横向星河雾带 + 尘埃暗纹（相机进入盘面时作为"满天星河"的底色） */
function buildBandTexture(): CanvasTexture {
  const [w, h] = [1024, 256];
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const rnd = mulberry32(777);
  const half = h / 2;
  for (let x = 0; x < w; x += 4) {
    const wave = 0.55 + 0.45 * Math.sin(x * 0.012 + Math.sin(x * 0.05) * 2);
    const dustWave = Math.sin(x * 0.02) * 9;
    for (let y = 0; y < h; y += 2) {
      const vy = Math.abs(y - half) / half;
      const band = Math.exp(-vy * vy * 7) * wave;
      const dm = (y - half + dustWave) / 14;
      const dust = 1 - Math.exp(-dm * dm) * 0.75;
      const a = Math.max(0, band * dust * (0.30 + rnd() * 0.22));
      if (a < 0.004) continue;
      const warm = rnd() > 0.5;
      const cr = warm ? 255 : 185, cg = warm ? 225 : 205, cb = warm ? 190 : 255;
      const alpha = Math.min(255, Math.round(a * 255));
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const idx = ((y + dy) * w + (x + dx)) * 4;
          data[idx] = cr; data[idx + 1] = cg; data[idx + 2] = cb; data[idx + 3] = alpha;
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

export interface GalaxySearchEntry {
  name: string;       // 展示名（含中文）
  match: string;      // 匹配串
  position: Vector3;  // 场景坐标
  kind: 'star' | 'sun';
  mag: number;
}

export class GalaxyScene implements SceneDef {
  name = 'galaxy';
  scene = new Scene();
  camera = {
    near: 5, far: 380000, minDistance: 8, maxDistance: 260000,
    startPos: new Vector3(53200, 46300, 47500),   // 参考视频机位：俯角约 33°（椭圆比≈0.55），星系约占 8 成画宽
    startTarget: new Vector3(6000, -6000, 0),     // 目标略低于盘面 → 银河中心呈现在画面中上
  };

  catalog: StarCatalog | null = null;
  private sunMarker!: Sprite;
  private sunPulse!: Sprite;
  private sunLabel!: CSS2DObject;
  /** 本场景全部 CSS2D 标签：切换场景时手动隐藏（CSS2DRenderer 不会回收不在当前场景的元素） */
  private labels: CSS2DObject[] = [];
  /** 专名恒星标签：仅在相机接近太阳邻域时显示（由 update 按距离开关 visible） */
  private starLabels: CSS2DObject[] = [];
  /** 亮星光晕精灵及其基准尺寸（update 中按角尺寸封顶，防止贴脸糊屏） */
  private heroSprites: { sprite: Sprite; base: number }[] = [];
  private band!: Mesh;
  /** 程序化写实银河系：片元着色器一次性烘焙的 2048² 纹理 + 平面网格 */
  private galaxyBake: BakedGalaxyTexture | null = null;
  private panoramaModel: PanoramaModel | null = null;
  private panoramaFade = 0;
  private panoramaHoverGain = 0;
  private galaxyPlane!: Mesh;
  private galaxyPlaneMat!: MeshBasicMaterial;
  private enterRequested = false;
  private raycaster = new Raycaster();
  private timeMs = 0;
  /** 粒子材质列表（悬浮区域高亮统一设置 uHover） */
  private pointMats: ShaderMaterial[] = [];
  private hoverRegion: GalaxyRegion | null = null;
  private labelHoverRegion: GalaxyRegion | null = null;
  /** 光标是否悬停在太阳系标记上（优先于它所在旋臂区块的悬停） */
  private sunHover = false;
  private traces: ArmTrace[] = [];
  private traceLabels: CSS2DObject[] = [];
  /** 全景上标注标签被直接点击时，由 labelRegions 回调把区块 key 传给主程序（避免标签 4% 外推导致射线落到邻区）。 */
  private onLabelRegion?: (key: string) => void;
  private tracesOn = true;
  private traceDraw = 0;
  private traceT0 = performance.now(); // 描绘动画起点（真实时钟，避免节流环境下 dt 被钳制拖长）
  private tracesGroup: Group = new Group();
  private tipEl: HTMLDivElement;
  private tipName: HTMLElement;
  private tipSub: HTMLElement;
  private tipShown = false;
  private autoRotEnabled = false;
  private pointerInside = false;
  private lastClientX = 0;
  private lastClientY = 0;
  private lastNdc = new Vector2();
  private _starLabelsVisible = false;
  private _v = new Vector3();

  constructor(
    private rig: CameraRig,
    private renderer: WebGLRenderer,
    private onEnterSolar: () => void,
    onLabelRegion?: (key: string) => void,
  ) {
    this.onLabelRegion = onLabelRegion;
    this.tipEl = document.getElementById('region-tip') as HTMLDivElement;
    this.tipName = this.tipEl.querySelector('b') as HTMLElement;
    this.tipSub = this.tipEl.querySelector('span') as HTMLElement;
    this.build();
    // 光标追踪：区域判定 / 悬浮提示 / 自转暂停统一在 update() 每帧计算
    const track = (e: PointerEvent): void => {
      this.pointerInside = true;
      this.syncPointerFromEvent(e);
    };
    const dom = rig.controls.domElement as HTMLElement;
    dom.addEventListener('pointermove', track);
    dom.addEventListener('pointerdown', track);
    dom.addEventListener('pointerenter', track);
    dom.addEventListener('pointerleave', () => { this.pointerInside = false; });
    void loadStarCatalog().then((c) => { if (c) this.addRealStars(c); });
  }

  private build(): void {
    this.scene.background = new Color(0x010208);

    // ── 程序化写实银河系：片元着色器烘焙的 2048² 贴图 ──
    // 平面本地 XY 对应世界 (x, y, z) 中的 (x, 0, -z_local)：绕 X 轴旋转 +90° 后，
    // 贴图 +Y（vUv=1）指向世界 -Z，与着色器里 p.y=z、phi=atan(p.y,p.x) 的映射一致。
    const geo = new PlaneGeometry(GALAXY_TEX_RADIUS_LY * 2, GALAXY_TEX_RADIUS_LY * 2);
    this.galaxyPlaneMat = new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
    this.galaxyPlane = new Mesh(geo, this.galaxyPlaneMat);
    this.galaxyPlane.rotation.x = Math.PI / 2;
    this.galaxyPlane.renderOrder = 1;
    this.galaxyPlane.frustumCulled = false;
    this.scene.add(this.galaxyPlane);

    this.scene.add(buildTealNebulas());
    this.scene.add(buildForegroundStars());
    this.scene.add(buildGlobulars());
    this.scene.add(buildBackgroundGalaxies());

    // 银盘亮带：相机在盘面高度附近时淡入，营造"身处银河看满天星河"
    this.band = new Mesh(
      new CylinderGeometry(58000, 58000, 9000, 128, 1, true),
      new MeshBasicMaterial({
        map: buildBandTexture(), side: BackSide, transparent: true, opacity: 0,
        blending: AdditiveBlending, depthWrite: false,
      }),
    );
    this.band.frustumCulled = false;
    this.scene.add(this.band);

    // 太阳标记
    const glow = makeGlowTexture('rgba(255,250,225,1)', 'rgba(255,220,140,0)');
    this.sunMarker = new Sprite(new SpriteMaterial({
      map: glow, blending: AdditiveBlending, transparent: true, depthWrite: false,
    }));
    this.sunMarker.position.copy(SUN_POS);
    this.sunMarker.scale.setScalar(1500);
    this.sunMarker.userData.pickKey = 'sun-marker';
    this.scene.add(this.sunMarker);

    this.sunPulse = new Sprite(new SpriteMaterial({
      map: glow, blending: AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.95,
    }));
    this.sunPulse.position.copy(SUN_POS);
    this.scene.add(this.sunPulse);

    this.sunLabel = new CSS2DObject(this.makeLabel('☀ 太阳系在此', 'galaxy-sun'));
    this.sunLabel.position.copy(SUN_POS);
    this.scene.add(this.sunLabel);
    this.labels.push(this.sunLabel);

    // 旋臂标注轨迹线 + 臂端标签（参考视频：青色发光描绘线）
    this.scene.add(this.tracesGroup);
    for (const r of REGIONS) {
      if (r.kind !== 'arm' || !r.arm) continue;
      const trace = buildArmTrace(r.arm, r.name);
      trace.glow.renderOrder = 6; // 标注线浮于光雾盘/尘埃层之上
      trace.line.renderOrder = 6;
      this.tracesGroup.add(trace.glow);
      this.tracesGroup.add(trace.line);
      this.traces.push(trace);
      const lbl = new CSS2DObject(this.makeLabel(r.name, 'arm-tag'));
      lbl.position.copy(trace.labelPos);
      lbl.element.style.opacity = '0';
      lbl.element.style.pointerEvents = 'auto';
      lbl.element.style.cursor = 'pointer';
      lbl.element.title = `点击进入${r.name}详情`;
      const labelKey = r.key;
      lbl.element.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onLabelRegion?.(labelKey);
      });
      lbl.element.addEventListener('pointerenter', (ev) => {
        this.pointerInside = true;
        this.labelHoverRegion = r;
        this.syncPointerFromEvent(ev as PointerEvent);
      });
      lbl.element.addEventListener('pointermove', (ev) => {
        this.pointerInside = true;
        this.labelHoverRegion = r;
        this.syncPointerFromEvent(ev as PointerEvent);
      });
      lbl.element.addEventListener('pointerleave', () => {
        this.labelHoverRegion = null;
      });
      this.scene.add(lbl);
      this.labels.push(lbl);
      this.traceLabels.push(lbl);
    }

    // 三维体积旋臂模型（Blender 导出的薄盘包络 + 纯连续体积光线步进星云，后台加载编译，就绪后交叉替换 2D 烘焙贴图）
    try {
      this.panoramaModel = createPanoramaModel(this.scene);
    } catch (err) {
      console.warn('[galaxy] 三维体积旋臂模型初始化失败，使用 2D 烘焙贴图回退:', err);
    }
  }

  private syncPointerFromEvent(e: PointerEvent): void {
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
    this.lastNdc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  }

  private makeLabel(text: string, cls = ''): HTMLDivElement {
    const div = document.createElement('div');
    div.className = `body-label ${cls}`.trim();
    div.textContent = text;
    return div;
  }

  /** HYG 真实恒星层 */
  private addRealStars(cat: StarCatalog): void {
    this.catalog = cat;
    window.dispatchEvent(new Event('universe:catalog-ready'));
    const n = cat.count;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const rgb: [number, number, number] = [0, 0, 0];

    for (let i = 0; i < n; i++) {
      const gx = cat.xyz[i * 3] * PC_TO_LY;
      const gy = cat.xyz[i * 3 + 1] * PC_TO_LY;
      const gz = cat.xyz[i * 3 + 2] * PC_TO_LY;
      pos[i * 3] = SUN_POS.x - gx;
      pos[i * 3 + 1] = gz;
      pos[i * 3 + 2] = gy;

      const mag = cat.mags[i];
      bvToRgb(cat.cis[i], rgb);
      const b = Math.min(1.05, Math.max(0.16, 1.2 - mag * 0.075));
      col[i * 3] = rgb[0] * b; col[i * 3 + 1] = rgb[1] * b; col[i * 3 + 2] = rgb[2] * b;
      size[i] = Math.min(7, Math.max(0.5, 5.6 - mag * 0.6));
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    geo.setAttribute('size', new Float32BufferAttribute(size, 1));
    const aid = new Float32Array(n).fill(-3); // HYG 层不属于任何区域，永不参与悬浮高亮
    geo.setAttribute('aid', new Float32BufferAttribute(aid, 1));
    // HYG 真实恒星：最大点径 14px（原 64px 在贴近恒星云时几十万加色点叠加会刷白整屏），
    // 并对距相机 2~30 光年内的星点平滑淡出，避免穿过恒星时糊屏。
    const hygMat = makePointsMaterial('14.0', '900.0', '2.0', '30.0');
    this.pointMats.push(hygMat);
    const points = new Points(geo, hygMat);
    points.renderOrder = 4; // 与程序化粒子同层：画在光雾盘/尘埃之上
    points.frustumCulled = false;
    this.scene.add(points);

    // 著名亮星光晕精灵：远看是亮点，靠近时长成恒星光辉（与标签同集合）
    const heroGlow = makeGlowTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 0.12, 0.5);
    for (const ns of cat.named) {
      if (ns.mag > 1.6) continue;
      bvToRgb(cat.cis[ns.index], rgb);
      const mat = new SpriteMaterial({
        map: heroGlow,
        color: new Color(rgb[0], rgb[1], rgb[2]),
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        opacity: 0.7,
      });
      const s = new Sprite(mat);
      s.position.copy(this.starScenePos(ns.index));
      const base = Math.min(120, Math.max(36, 100 - ns.mag * 22));
      s.scale.setScalar(base);
      this.scene.add(s);
      this.heroSprites.push({ sprite: s, base });
    }

    // 有专名且较亮的恒星加常显小标签
    for (const ns of cat.named) {
      if (ns.mag > 1.6) continue;
      const p = this.starScenePos(ns.index);
      const lbl = new CSS2DObject(this.makeLabel(STAR_NAME_CN[ns.name] ?? ns.name, ''));
      lbl.position.copy(p);
      lbl.visible = false;
      this.scene.add(lbl);
      this.labels.push(lbl);
      this.starLabels.push(lbl);
    }
  }

  private starScenePos(index: number): Vector3 {
    const c = this.catalog!;
    return new Vector3(
      SUN_POS.x - c.xyz[index * 3] * PC_TO_LY,
      c.xyz[index * 3 + 2] * PC_TO_LY,
      c.xyz[index * 3 + 1] * PC_TO_LY,
    );
  }

  /** 搜索索引：太阳 + 有专名的恒星 */
  searchEntries(): GalaxySearchEntry[] {
    const list: GalaxySearchEntry[] = [{
      name: '太阳系（你的位置）', match: '太阳 sun sol solar', position: SUN_POS.clone(), kind: 'sun', mag: -26,
    }];
    if (this.catalog) {
      for (const ns of this.catalog.named) {
        const cn = STAR_NAME_CN[ns.name];
        list.push({
          name: cn ? `${cn} · ${ns.name}` : ns.name,
          match: `${ns.name.toLowerCase()} ${cn ?? ''}`,
          position: this.starScenePos(ns.index),
          kind: 'star', mag: ns.mag,
        });
      }
    }
    return list;
  }

  flyToEntry(e: GalaxySearchEntry): void {
    // 亮星停在其光晕外侧，避免一头扎进光球；太阳交给场景切换
    const dist = e.kind === 'sun' ? 300 : Math.min(300, Math.max(110, e.mag * 30 + 60));
    this.rig.flyTo(e.position, dist, 1800);
  }

  /** 点击太阳标记 = 明确意图：直接切换进太阳系 */
  flyToSun(): void {
    this.onEnterSolar();
  }

  /** 烘焙/确保程序化银河系纹理存在（幂等）。在构造后调用一次，避免在 renderer 尚未完成初始化时渲染。 */
  prepareGalaxy(): void {
    if (this.galaxyBake) return;
    try {
      this.galaxyBake = bakeGalaxyTexture(this.renderer, 2048);
      this.galaxyPlaneMat.map = this.galaxyBake.texture;
      this.galaxyPlaneMat.needsUpdate = true;
    } catch (err) {
      console.warn('银河系着色器烘焙失败，回退到空白背景', err);
    }
  }

  onEnter(): void {
    this.prepareGalaxy();
    this.enterRequested = false;
    // 一级页面只做自动旋转展示，不支持缩放（缩放放到二级区域详情页）
    this.rig.setZoomMode('none');
    this.rig.setZoomFocusResolver(null);
    for (const l of this.labels) { l.visible = true; l.element.style.display = ''; }
    this.traceLabels.forEach((l) => {
      l.visible = this.tracesOn;
      l.element.style.display = this.tracesOn ? '' : 'none';
      if (!this.tracesOn) l.element.style.opacity = '0';
    });
    this.autoRotEnabled = true;
    this.rig.controls.autoRotateSpeed = AUTO_ROT_SPEED;
    this.rig.controls.autoRotate = true;
    // 重置标注描绘动画
    this.traceDraw = 0;
    this.traceT0 = performance.now();
    // 首次进入/切回时：星星标签由 update 按距离重新评估
    this._starLabelsVisible = false;
    // 首次进入/切回时：星星标签由 update 按距离重新评估（仅当相机确实靠近太阳邻域才显示）
    this._starLabelsVisible = false;
    for (const l of this.starLabels) l.visible = false;
  }

  tracesOnState(): boolean {
    return this.tracesOn;
  }

  /** 区块跳转过渡期间暂停自动旋转，让推进镜头平稳；返回一级时 onEnter 会重新开启。 */
  pauseAutoRotateForTransition(): void {
    this.autoRotEnabled = false;
    this.rig.controls.autoRotate = false;
  }

  /** 旋臂标注开关（轨迹描绘动画 + 臂端标签） */
  toggleTraces(): void {
    this.tracesOn = !this.tracesOn;
    this.tracesGroup.visible = this.tracesOn;
    if (this.tracesOn) { this.traceDraw = 0; this.traceT0 = performance.now(); } // 重新描绘
    // CSS2DRenderer 每帧按 object.visible 决定 display，直接设置 visible 避免被渲染器覆盖；opacity 三元与开关方向一致
    this.traceLabels.forEach((l) => {
      l.visible = this.tracesOn;
      l.element.style.opacity = this.tracesOn ? '1' : '0';
    });
  }

  resize(w: number, h: number): void {
    for (const t of this.traces) {
      (t.line.material as LineMaterial).resolution.set(w, h);
      (t.glow.material as LineMaterial).resolution.set(w, h);
    }
  }

  onExit(): void {
    this.autoRotEnabled = false;
    this.labelHoverRegion = null;
    this.pointerInside = false;
    this.rig.controls.autoRotate = false; // 离开银河系（详情/太阳系）不自转
    for (const l of this.labels) { l.visible = false; l.element.style.display = 'none'; }
    this.tipShown = false;
    this.tipEl.classList.remove('on');
    this.tipEl.style.display = 'none'; // 清除残留的区块悬浮浮层
  }

  pick(ndc: Vector2): PickHit | null {
    this.raycaster.setFromCamera(ndc, this.rig.camera);
    const hit = this.raycaster.intersectObject(this.sunMarker, false)[0];
    if (hit) {
      return {
        key: 'sun-marker', kind: 'marker', label: '太阳系',
        position: SUN_POS.clone(), radius: 600,
      };
    }
    // 悬浮在可点击区块（旋臂/银心）上 → 区域命中
    if (this.hoverRegion?.clickable) {
      return {
        key: `region:${this.hoverRegion.key}`,
        kind: 'region',
        label: this.hoverRegion.name,
        position: SUN_POS.clone(),
        radius: 1000,
      };
    }
    return null;
  }

  update(dtMs: number, simMs: number, timeDirection: -1 | 0 | 1 = 1): void {
    void simMs;
    this.timeMs += dtMs;
    this.rig.controls.autoRotateSpeed = AUTO_ROT_SPEED * timeDirection;
    // 每帧区域判定：悬浮提示、粒子高亮、自转暂停共用一份状态（星系转到光标下方也即时生效）
    let hover: GalaxyRegion | null = null;
    let sunHover = false;
    const camToSun = this.rig.camera.position.distanceTo(SUN_POS);
    // 进入太阳邻域（星表尺度）后不再做银河区块悬停判定，避免飞行结束后浮层停在旧位置
    if (this.pointerInside && camToSun > 3000) {
      this.raycaster.setFromCamera(this.lastNdc, this.rig.camera);
      // 太阳系标记优先于它所在的旋臂区块（与 pick() 的命中顺序一致），否则永远只能看到“本地臂”
      sunHover = this.raycaster.intersectObject(this.sunMarker, false).length > 0;
      if (this.labelHoverRegion && !sunHover) {
        // 指针落在旋臂标注标签上：按标签自身区块判定，避免标签在盘上方/外推导致射线落进邻区
        hover = this.labelHoverRegion;
      } else if (!sunHover) {
        hover = regionForHover(this.rig.camera.position, this.raycaster.ray.direction);
      }
    }
    if (sunHover !== this.sunHover || hover !== this.hoverRegion) {
      this.sunHover = sunHover;
      this.hoverRegion = hover;
      for (const m of this.pointMats) m.uniforms.uHover.value = hover ? hover.aid : -1;
      if (sunHover) {
        this.tipName.textContent = '太阳系';
        this.tipSub.innerHTML = '点击进入 <em>↗</em>';
      } else if (hover) {
        this.tipName.textContent = hover.name;
        this.tipSub.innerHTML = hover.clickable ? '点击进入详情 <em>↗</em>' : '仅作展示';
      }
    }
    if (sunHover || hover) {
      if (!this.tipShown) {
        this.tipShown = true;
        this.tipEl.classList.add('on');
        this.tipEl.style.display = 'block';
      }
      // 夹在视口内，避免贴边溢出
      const tw = this.tipEl.offsetWidth || 140;
      const th = this.tipEl.offsetHeight || 44;
      let tx = this.lastClientX + 16;
      let ty = this.lastClientY + 16;
      if (tx + tw > window.innerWidth - 8) tx = this.lastClientX - tw - 12;
      if (ty + th > window.innerHeight - 8) ty = this.lastClientY - th - 12;
      if (tx < 8) tx = 8;
      if (ty < 8) ty = 8;
      this.tipEl.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      this.tipEl.style.left = '0px';
      this.tipEl.style.top = '0px';
    } else if (this.tipShown) {
      this.tipShown = false;
      this.tipEl.classList.remove('on');
      this.tipEl.style.display = 'none';
    }
    const pauseForHover = sunHover || (!!hover?.clickable
      && (hover.kind === 'arm' || hover.kind === 'center' || hover.kind === 'bulge'));
    this.rig.controls.autoRotate = this.autoRotEnabled && !pauseForHover && timeDirection !== 0;
    const pulse = 1 + Math.sin(this.timeMs * 0.0022) * 0.28;
    // 光晕角尺寸封顶（直径 ≈ 距离的 8% ≈ 9°），防止接近时加色混合刷白整屏
    const cap = (sp: Sprite, base: number, k = 0.08): void => {
      const d = this.rig.camera.position.distanceTo(sp.position);
      sp.scale.setScalar(Math.min(base, d * k));
    };
    for (const h of this.heroSprites) cap(h.sprite, h.base);
    cap(this.sunMarker, 1500);
    cap(this.sunPulse, 2400 * pulse);
    // 贴近太阳邻域时太阳标记淡出并由专名恒星标签接管（避免与天狼星等光晕/标签重叠）
    const sunMarkerFade = Math.min(1, Math.max(0, (camToSun - 260) / 600));
    (this.sunMarker.material as SpriteMaterial).opacity = sunMarkerFade;
    (this.sunPulse.material as SpriteMaterial).opacity = 0.95 * sunMarkerFade;
    this.sunLabel.element.style.opacity = String(sunMarkerFade);
    // 银盘亮带：接近盘面且处于盘半径内时淡入
    const cam = this.rig.camera.position;
    const sunDist = cam.distanceTo(SUN_POS);
    const inPlane = Math.max(0, 1 - Math.abs(cam.y) / 9000);
    const inRadius = Math.max(0, Math.min(1, (58000 - Math.hypot(cam.x, cam.z)) / 15000));
    // 靠近太阳邻域时淡出银盘亮带（否则在猎户臂处会看到整个圆柱内壁的加色亮雾糊屏）
    const bandSunFade = Math.min(1, Math.max(0, (sunDist - 400) / 2600));
    (this.band.material as MeshBasicMaterial).opacity = 0.6 * inPlane * inRadius * bandSunFade;
    // 程序化银河系平面淡出：贴近太阳邻域（~450 ly 内）时隐去贴图，让位给 HYG 真实星表
    const galaxyFade = Math.min(1, Math.max(0, (sunDist - 450) / 1600));
    if (this.panoramaModel) {
      if (this.panoramaModel.isVisibleReady()) {
        this.panoramaFade = Math.min(1, this.panoramaFade + Math.max(dtMs, 1) * 0.0018);
      } else {
        this.panoramaFade = 0;
      }
      const hoverArmAid = (hover && hover.kind === 'arm' && hover.arm) ? (ARM_AID[hover.arm.key] ?? -1) : -1;
      const targetHoverGain = hoverArmAid >= 0 ? 1 : 0;
      this.panoramaHoverGain += (targetHoverGain - this.panoramaHoverGain) * Math.min(1, Math.max(dtMs, 1) * 0.012);
      const panoExposure = galaxyFade * this.panoramaFade;
      this.panoramaModel.setUniforms(panoExposure, hoverArmAid, this.panoramaHoverGain);
      this.panoramaModel.update(this.timeMs, this.rig.camera);
      this.panoramaModel.group.visible = panoExposure > 0.004;
      this.galaxyPlaneMat.opacity = galaxyFade * (1 - this.panoramaFade);
      this.galaxyPlane.visible = this.galaxyPlaneMat.opacity > 0.01 && !!this.galaxyBake;
    } else {
      this.galaxyPlaneMat.opacity = galaxyFade;
      this.galaxyPlane.visible = galaxyFade > 0.01 && !!this.galaxyBake;
    }
    // 专名恒星标签：靠近太阳邻域（~4000 ly）才显示（仅在状态变化时改可见性）
    const nearSun = sunDist < 4000;
    if (nearSun !== this._starLabelsVisible) {
      this._starLabelsVisible = nearSun;
      for (const l of this.starLabels) l.visible = nearSun;
    }
    // 太阳邻域：常显标签做屏幕空间去重（同名/相邻标签只保留一个，像 Sirius 附近不会叠成一团）
    if (nearSun) {
      const taken: [number, number][] = [];
      const w2 = window.innerWidth, h2 = window.innerHeight;
      const cx = w2 / 2, cy = h2 / 2;
      const projected: { l: CSS2DObject; x: number; y: number; d2: number; off: boolean }[] = [];
      for (const l of this.starLabels) {
        if (!l.visible) continue;
        const p = this._v.copy(l.position).project(this.rig.camera);
        const sx = (p.x + 1) / 2 * w2, sy = (1 - p.y) / 2 * h2;
        const off = p.z > 1 || sx < -20 || sx > w2 + 20 || sy < 40 || sy > h2 - 100;
        projected.push({ l, x: sx, y: sy, d2: (sx - cx) ** 2 + (sy - cy) ** 2, off });
      }
      // 按距画面中心排序：飞近的目标星（如天狼星）优先占据标签位，邻近星名让位
      projected.sort((a, b) => a.d2 - b.d2);
      for (const pr of projected) {
        const clash = taken.some(([tx, ty]) => Math.abs(tx - pr.x) < 76 && Math.abs(ty - pr.y) < 24);
        pr.l.element.style.opacity = pr.off || clash ? '0' : '1';
        if (!pr.off && !clash) taken.push([pr.x, pr.y]);
      }
    } else {
      for (const l of this.starLabels) l.element.style.opacity = '1';
    }
    // 旋臂标签淡入进度（真实时钟）；三维全景下几何描线不绘制，高亮完全由体积云体提亮承担
    if (this.tracesOn && this.traceDraw < 1) {
      this.traceDraw = Math.min(1, (performance.now() - this.traceT0) / 2600);
    }
    const ease = 1 - Math.pow(1 - this.traceDraw, 3);
    // 旋臂标注标签在太阳邻域淡出：进入星表尺度后只保留真实恒星与专名标签
    const traceFade = Math.min(1, Math.max(0, (sunDist - 1800) / 3200));
    if (this.tracesOn) this.tracesGroup.visible = traceFade > 0.01;
    this.traces.forEach((t) => {
      t.line.visible = false;
      t.glow.visible = false;
      (t.line.material as LineMaterial).opacity = 0;
      (t.glow.material as LineMaterial).opacity = 0;
    });
    this.traceLabels.forEach((l) => {
      if (this.tracesOn) l.element.style.opacity = String(Math.min(1, ease * 1.5) * traceFade);
    });
    // 相机足够接近太阳 → 请求进入太阳系
    if (!this.enterRequested && this.rig.camera.position.distanceTo(SUN_POS) < ENTER_SOLAR_DIST) {
      this.enterRequested = true;
      this.onEnterSolar();
    }
  }
}
