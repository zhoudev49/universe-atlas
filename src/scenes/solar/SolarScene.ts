/** 太阳系场景：行星位置由星历数据（JPL 采样插值 / astronomy-engine 兜底）逐帧驱动。 */

import {
  AdditiveBlending, AmbientLight, BufferGeometry, CanvasTexture, Color, DoubleSide,
  Float32BufferAttribute, Group, Line, LineBasicMaterial, MathUtils, Mesh,
  MeshStandardMaterial, PointLight, Points, Raycaster, RingGeometry, Scene, ShaderMaterial,
  SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, TextureLoader, Vector2, Vector3, type Texture,
} from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {
  BODIES, MOON, SUN, type BodyKey, type BodyMeta, type SolarBodyKey, type SolarViewKey,
} from '../../astro/bodies';
import type { EphemerisService } from '../../astro/ephemeris';
import { CameraRig } from '../../core/CameraRig';
import {
  SUN_TRUE_RADIUS, SUN_VISUAL_RADIUS, eclToScene, orbitPoints,
  trueRadiusUnits, visualRadiusUnits,
} from '../../core/coords';
import type { PickHit, SceneDef } from '../../core/SceneManager';
import type { SolarTourView } from '../../knowledge/solar';
import {
  makeAtmosphereMaterial, makeGlowTexture, makePlanetTexture, makeRingTexture, makeSunTexture,
} from '../../core/textures';
import {
  addSaturnShadows, createSunMaterial, enhanceEarthMaterial, enhancePlanetMaterial,
  makeEarthOceanMask, markDataTexture, tickPlanetMaterial,
  type EarthMaterialControls, type SaturnMaterialControls, type SunMaterialControls,
} from './solarMaterials';
import { SOLAR_MODEL_KEYS, loadSolarGeometry, type SolarGeometrySet, type SolarModelKey } from './SolarModel3D';
const TEX_BASE = 'textures/';
/** 太阳（日心）在场景坐标中的位置：原点。只读常量，供最近的“聚焦天体”查找复用。 */
const SOLAR_ORIGIN = new Vector3();

/** 太阳系缩放的地表安全倍率：镜头最近贴到距天体中心 1.06×半径（留 6% 余量，不钻进星球/大气壳）。 */
const SURFACE_ZOOM_LIMIT = 1.06;
/** 场景默认近裁剪面（与 camera.near 一致；贴近表面时按余量收紧，拉远后恢复）。 */
const BASE_NEAR = 0.05;
/** 近裁剪面下限（兜底）：贴近天体时近裁剪面随地表余量收缩；真实比例下行星被压缩得很小，不能留在 0.05。 */
const CLOSE_NEAR_MIN = 0.00002;
/** 旋转中心远离所有天体（自由平移后的空点）时的最小轨道半径。 */
const FREE_MIN_DISTANCE = 0.0001;
/** 镜头距天体中心 ≤ 该倍数的半径时，按需把贴图升级到 4k（2k 放大到全屏会明显发糊）。 */
const HIRES_TRIGGER = 12;
/** 放大上限的判据：屏幕中心每个屏幕像素至少对应 0.55 个贴图纹素，再近就只剩放大后的马赛克。 */
const MIN_TEXELS_PER_SCREEN_PX = 0.55;
/** 细小远日行星的屏幕拾取容差：轨道总览时冥王星可能不足 1px，仍应能点中它附近的区域。 */
const PICK_SLOP_PX = 14;
/** 滚轮在屏幕中心寻找目标时的宽容范围：允许天体已大致居中而不是精确落在中心像素。 */
const CENTER_FOCUS_SLOP_PX = 120;
/** 各天体的 4k 贴图（Solar System Scope，CC BY 4.0）；没有 4k 版的保持 2k。 */
const HIRES_TEXTURE: Partial<Record<BodyKey | 'sun', string>> = {
  sun: '4k_sun.jpg', mercury: '4k_mercury.jpg', venus: '4k_venus_atmosphere.jpg', earth: '4k_earth_daymap.jpg',
  mars: '4k_mars.jpg', jupiter: '4k_jupiter.jpg', saturn: '4k_saturn.jpg',
};

/** 明暗贴图衍生的细微浮雕强度（非实测高程）；气态行星和地球不使用。 */
const SURFACE_RELIEF: Partial<Record<BodyKey | 'moon', number>> = {
  mercury: 0.038, mars: 0.075, pluto: 0.022, moon: 0.062,
};
/** 极半径 / 赤道半径。观赏与真实比例共用同一扁率。 */
const POLAR_RATIO: Partial<Record<BodyKey, number>> = {
  mercury: 1, venus: 1, earth: 0.9966, mars: 0.995,
  jupiter: 0.935, saturn: 0.902, uranus: 0.977, neptune: 0.983, pluto: 1,
};

interface PlanetNode {
  meta: BodyMeta;
  group: Group;        // 位置 = 日心黄道坐标
  tilt: Group;         // 轴倾角容器
  mesh: Mesh;          // 本体（几何半径 1，scale 控制视觉半径）
  ring?: Mesh;
  atmosphere?: Mesh;
  clouds?: Mesh;
  label: CSS2DObject;
  orbit: Line;
  moon?: { mesh: Mesh; label: CSS2DObject; dist: number }; // 仅地球：月球（group 子节点，随地球运动）
  labelEl: HTMLDivElement;
  hiRequested?: boolean; // 已发起 4k 贴图加载
}

/** 太阳系背景星空：极坐标球面均匀撒点 + 亮度/色温分布，让太阳系不再是纯黑底。 */
function buildSolarStarfield(): { points: Points; material: ShaderMaterial } {
  const N = 2600;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const size = new Float32Array(N);
  // 确定性伪随机，避免每帧重建闪烁
  let seed = 1234567;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const c = new Color();
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1;
    const th = rnd() * Math.PI * 2;
    const r = Math.cbrt(0.2 + rnd() * 0.8) * 6200;
    const s = Math.sqrt(1 - u * u);
    pos[i * 3] = r * s * Math.cos(th);
    pos[i * 3 + 1] = r * u;
    pos[i * 3 + 2] = r * s * Math.sin(th);
    const temp = rnd();
    c.setHSL(temp > 0.8 ? 0.09 : 0.58 + temp * 0.04, 0.35 + rnd() * 0.25, 0.78 + rnd() * 0.14);
    const bright = 0.35 + Math.pow(rnd(), 3) * 0.65;
    col[i * 3] = c.r * bright; col[i * 3 + 1] = c.g * bright; col[i * 3 + 2] = c.b * bright;
    size[i] = 2 + Math.pow(rnd(), 4) * 6;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new Float32BufferAttribute(size, 1));
  const material = new ShaderMaterial({
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) }, uOpacity: { value: 0.9 } },
    vertexColors: true,
    vertexShader: /* glsl */ `
      attribute float size;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * uPixelRatio * (5200.0 / max(-mv.z, 1.0)), 1.0, 7.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float a = smoothstep(0.5, 0.0, d);
        a *= a;
        gl_FragColor = vec4(vColor * a * uOpacity, a);
      }`,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  const points = new Points(geo, material);
  points.frustumCulled = false;
  points.renderOrder = -1;
  return { points, material };
}

/** 用 canvas 生成一条横向各向异性的星云光斑，作为太阳系远景装饰。 */
function makeBackdropNebula(): Sprite {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(72, 108, 196, 0.24)');
  g.addColorStop(0.45, 'rgba(46, 74, 148, 0.12)');
  g.addColorStop(1, 'rgba(20, 30, 70, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace;
  const sp = new Sprite(new SpriteMaterial({
    map: tex, transparent: true, depthWrite: false, opacity: 0.55,
  }));
  sp.scale.set(6200, 2400, 1);
  sp.position.set(-1600, 420, -2600);
  sp.renderOrder = -2;
  return sp;
}

export class SolarScene implements SceneDef {
  name = 'solar';
  scene = new Scene();
  camera = {
    near: BASE_NEAR, far: 26000, minDistance: FREE_MIN_DISTANCE, maxDistance: 22000, zoomSpeed: 2.2,
    startPos: new Vector3(0, 300, 560),   // 默认机位：俯角 28°、距日心 634——内行星四轨展开、大小可辨
    startTarget: new Vector3(0, 0, 0),
  };

  scaleMode: 'visual' | 'true' = 'visual';
  showOrbits = true;
  showLabels = true;
  /** 慢速自转展示状态（视图模式用） */
  onEnterAutoRotate = false;

  readonly nodes = new Map<BodyKey, PlanetNode>();
  /** 全部 CSS2D 标签：切场景时手动隐藏（CSS2DRenderer 不回收非当前场景的元素） */
  private allLabels: CSS2DObject[] = [];
  private sunMesh!: Mesh;
  private sunMaterial!: SunMaterialControls;
  private earthMaterial?: EarthMaterialControls;
  private saturnMaterial?: SaturnMaterialControls;
  private sunGlow!: Sprite;
  private sunCorona!: Sprite;
  private sunLabel!: CSS2DObject;
  private sunLabelEl!: HTMLDivElement;
  private raycaster = new Raycaster();
  private starfieldMat!: ShaderMaterial;
  private starfield!: Points;
  private textures: Texture[] = [];
  private pendingTextures: (() => void)[] = [];
  private texturesLoaded = false;
  private sunHiRequested = false;
  private moonHiRequested = false;

  private _au = { x: 0, y: 0, z: 0 };
  private _moonWorld = new Vector3();
  private _centerNdc = new Vector2(0, 0);

  private built = false;
  /** Blender 三维模型几何替换进度（验收/调试可读）。 */
  blenderModelsApplied = 0;
  blenderModelsFailed: string[] = [];
  private blenderLoadPromise: Promise<void> | null = null;
  private blenderAppliedKeys = new Set<SolarModelKey>();
  private _pickCenter = new Vector3();
  private _pickScale = new Vector3();

  constructor(
    private ephem: EphemerisService,
    private rig: CameraRig,
  ) {}

  /** 太阳系几何体/程序化贴图延迟到首次进入时再构建（启动只渲染银河系，省掉约 15ms 构建 + 12 张兜底纹理） */
  private ensureBuilt(): void {
    if (this.built) return;
    this.built = true;
    this.build();
  }

  /** 兜底纹理种子：对天体名做 FNV-1a 散列，键长不同但名字不同也能得到互异的稳定种子，避免兜底纹理互相重复。 */
  private planetFallbackSeed(key: string): number {
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % 100_000_000;
  }

  private loadTexture(file: string, onLoad: (t: Texture) => void): void {
    // 延迟到首次进入太阳系再加载：启动时只渲染银河系，没必要占用带宽/解码时间/显存
    this.pendingTextures.push(() => {
      new TextureLoader().load(
        TEX_BASE + file,
        (t) => {
          t.colorSpace = SRGBColorSpace;
          t.anisotropy = 4;
          this.textures.push(t);
          onLoad(t);
        },
        undefined,
        () => { /* 保留程序化兜底 */ },
      );
    });
  }

  private ensureTextures(): void {
    if (this.texturesLoaded) return;
    this.texturesLoaded = true;
    for (const fn of this.pendingTextures) fn();
    this.pendingTextures = [];
  }

  /** 应用白昼贴图，并只为岩石表面添加轻微的亮度衍生浮雕。 */
  private applyAlbedo(material: MeshStandardMaterial, texture: Texture, key: BodyKey | 'moon'): void {
    material.map = texture;
    const relief = SURFACE_RELIEF[key];
    if (relief) {
      material.bumpMap = texture;
      material.bumpScale = relief;
    }
    if (key === 'earth' && this.earthMaterial) {
      this.earthMaterial.oceanMask.value = makeEarthOceanMask(texture);
    }
    material.needsUpdate = true;
  }

  /** 按需加载 4k 高清贴图并替换到目标材质；失败时静默保留 2k 贴图。 */
  private requestHires(file: string, apply: (t: Texture) => void): void {
    new TextureLoader().load(
      TEX_BASE + file,
      (t) => {
        t.colorSpace = SRGBColorSpace;
        t.anisotropy = 8;
        this.textures.push(t);
        apply(t);
      },
      undefined,
      () => { /* 保留 2k 兜底 */ },
    );
  }

  private build(): void {
    this.scene.background = new Color(0x02030a);

    // 远景星空 + 极淡星云，给太阳系一个"空间底"
    const sf = buildSolarStarfield();
    this.starfield = sf.points;
    this.starfieldMat = sf.material;
    this.scene.add(this.starfield);
    this.scene.add(makeBackdropNebula());

    // 太阳点光保持现有压缩距离下的可见性；降低环境光，让昼夜交界不再被蓝色填光冲淡。
    const light = new PointLight(0xfff2dd, 2.7);
    light.decay = 0;
    this.scene.add(light);
    this.scene.add(new AmbientLight(0x35415a, 0.26));

    // 太阳光球：真实贴图 + 动态米粒组织 + 临边暗化，避免 MeshBasic 的均匀橙色圆盘。
    this.sunMaterial = createSunMaterial(makeSunTexture());
    this.sunMesh = new Mesh(new SphereGeometry(1, 96, 64), this.sunMaterial.material);
    this.scene.add(this.sunMesh);
    this.loadTexture('2k_sun.jpg', (t) => this.sunMaterial.setMap(t));

    // 光晕只保留光学泛光，缩小覆盖范围以恢复光球边缘与黑色太空。
    this.sunGlow = new Sprite(new SpriteMaterial({
      map: makeGlowTexture('rgba(255,244,214,1)', 'rgba(255,150,40,0)', 0.22, 0.50),
      blending: AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.48,
    }));
    this.sunCorona = new Sprite(new SpriteMaterial({
      map: makeGlowTexture('rgba(255,196,112,0.55)', 'rgba(255,120,30,0)', 0.25, 0.22),
      blending: AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.18,
    }));
    this.scene.add(this.sunCorona, this.sunGlow);

    this.sunLabel = new CSS2DObject(this.makeLabel('太阳', 'sun'));
    this.sunLabelEl = this.sunLabel.element as HTMLDivElement;
    this.sunLabel.visible = this.showLabels;
    this.scene.add(this.sunLabel);
    this.allLabels.push(this.sunLabel);

    // 行星
    for (const meta of BODIES) {
      const group = new Group();
      const tilt = new Group();
      tilt.rotation.z = MathUtils.degToRad(meta.tiltDeg);
      group.add(tilt);

      // 先用程序化兜底纹理，真实贴图加载成功后替换（并正确声明 sRGB，避免整体偏亮/偏灰）
      // 兜底种子必须逐天体稳定且互不相同：此前按 key.length 取种子，键长相同的行星会共用同一套噪声，看着像重复贴图。
      const fallbackSeed = this.planetFallbackSeed(meta.key);
      const mat = new MeshStandardMaterial({
        roughness: meta.gas ? 1.0 : 0.88, metalness: 0,
        map: makePlanetTexture(meta.fallbackColors, meta.gas, fallbackSeed),
      });
      if (meta.key === 'earth') this.earthMaterial = enhanceEarthMaterial(mat);
      else if (meta.key !== 'saturn') enhancePlanetMaterial(mat, meta.key);
      const mesh = new Mesh(new SphereGeometry(1, 96, 64), mat);
      tilt.add(mesh);

      if (meta.texture) {
        this.loadTexture(meta.texture, (t) => this.applyAlbedo(mat, t, meta.key));
      }
      if (meta.key === 'earth') {
        this.loadTexture('2k_earth_nightmap.jpg', (t) => {
          if (this.earthMaterial) this.earthMaterial.nightMap.value = t;
        });
      }

      // 大气辉光（地球/金星/气态行星）：菲涅耳 rim，半透明叠加
      let atmosphere: Mesh | undefined;
      const atmo = this.atmosphereFor(meta);
      if (atmo) {
        atmosphere = new Mesh(new SphereGeometry(1, 64, 48), makeAtmosphereMaterial(atmo.color, atmo.intensity, atmo.power));
        tilt.add(atmosphere);
      }

      // 地球云层：独立球壳以略快速度自转，使用公开贴图 2k_earth_clouds.jpg
      let clouds: Mesh | undefined;
      if (meta.key === 'earth') {
        const cloudMat = new MeshStandardMaterial({
          transparent: true, depthWrite: false, opacity: 0, roughness: 1, metalness: 0,
          alphaMap: makeCloudAlpha(), color: 0xffffff,
        });
        cloudMat.alphaTest = 0.012;
        clouds = new Mesh(new SphereGeometry(1.010, 64, 48), cloudMat);
        tilt.add(clouds);
        this.loadTexture('2k_earth_clouds.jpg', (t) => {
          markDataTexture(t);
          if (this.earthMaterial) this.earthMaterial.cloudMap.value = t;
          cloudMat.alphaMap = t;
          cloudMat.bumpMap = t;
          cloudMat.bumpScale = 0.065;
          cloudMat.opacity = 0.82;
          cloudMat.needsUpdate = true;
        });
      }

      let ring: Mesh | undefined;
      if (meta.ring) {
        const geo = makeRadialRing(meta.ring.inner, meta.ring.outer);
        const initialRingTexture = makeRingTexture();
        const ringMat = new MeshStandardMaterial({
          side: DoubleSide, transparent: true, depthWrite: false, opacity: 1,
          map: initialRingTexture, emissiveMap: initialRingTexture, roughness: 1, metalness: 0,
          emissive: 0xfff0dc, emissiveIntensity: 1.12,
        });
        this.saturnMaterial = addSaturnShadows(mat, ringMat);
        ring = new Mesh(geo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        tilt.add(ring);
        this.loadTexture('2k_saturn_ring_alpha.png', (t) => {
          t.wrapS = 1000; // ClampToEdgeWrapping
          t.colorSpace = SRGBColorSpace;
          ringMat.map = t;
          ringMat.emissiveMap = t;
          ringMat.color.set(0xffffff);
          ringMat.emissive.set(0xfff0dc);
          ringMat.emissiveIntensity = 1.12;
          ringMat.opacity = 1;
          ringMat.needsUpdate = true;
        });
      }

      const label = new CSS2DObject(this.makeLabel(meta.name));
      const labelEl = label.element as HTMLDivElement;
      labelEl.style.setProperty('--dot', `#${meta.color.toString(16).padStart(6, '0')}`);
      label.visible = this.showLabels;
      tilt.add(label);
      this.allLabels.push(label);

      const orbit = new Line(
        new BufferGeometry().setFromPoints(orbitPoints(meta)),
        new LineBasicMaterial({ color: meta.color, transparent: true, opacity: 0.22 }),
      );
      orbit.visible = this.showOrbits;
      this.scene.add(orbit);
      this.scene.add(group);

      this.nodes.set(meta.key, { meta, group, tilt, mesh, ring, atmosphere, clouds, label, orbit, labelEl });

      // 地球的卫星——月球：绕地球公转（27.32 天）、潮汐锁定、随缩放联动
      if (meta.key === 'earth') {
        const moonMat = new MeshStandardMaterial({
          roughness: 1, metalness: 0,
          map: makePlanetTexture(['#b9b6ae', '#8e8b84'], false, 421),
        });
        enhancePlanetMaterial(moonMat, 'moon');
        const moonMesh = new Mesh(new SphereGeometry(1, 64, 48), moonMat);
        this.loadTexture('2k_moon.jpg', (t) => this.applyAlbedo(moonMat, t, 'moon'));
        const moonLabel = new CSS2DObject(this.makeLabel('月球'));
        group.add(moonMesh, moonLabel);
        this.allLabels.push(moonLabel);
        this.nodes.get(meta.key)!.moon = { mesh: moonMesh, label: moonLabel, dist: 0 };
      }
    }

    this.applySizes();
    void this.loadBlenderModels();
  }

  private atmosphereFor(meta: BodyMeta): { color: [number, number, number]; intensity: number; power: number } | null {
    switch (meta.key) {
      case 'earth': return { color: [0.3, 0.55, 1.0], intensity: 0.62, power: 3.0 };
      case 'venus': return { color: [1.0, 0.8, 0.5], intensity: 0.24, power: 2.6 };
      case 'saturn': return { color: [1.0, 0.86, 0.64], intensity: 0.07, power: 2.7 };
      case 'jupiter': return { color: [1.0, 0.84, 0.63], intensity: 0.08, power: 2.8 };
      case 'neptune': return { color: [0.32, 0.54, 1.0], intensity: 0.14, power: 2.6 };
      case 'uranus': return { color: [0.5, 0.9, 0.98], intensity: 0.12, power: 2.5 };
      case 'mars': return { color: [1.0, 0.57, 0.36], intensity: 0.055, power: 3.0 };
      default: return null;
    }
  }

  private makeLabel(text: string, cls = ''): HTMLDivElement {
    const div = document.createElement('div');
    div.className = `body-label ${cls}`.trim();
    div.textContent = text;
    return div;
  }

  // ---------- 比例模式 ----------

  setScaleMode(mode: 'visual' | 'true'): void {
    if (mode === this.scaleMode) return;
    const cam = this.rig.camera;
    // 切换前记下正在跟随 / 贴近的天体及相机相对它的位置：切换后按半径比例同倍率缩放视距，
    // 否则观赏比例下贴着地球（半径 2.87 → 真实比例 0.02）一切换，地球直接缩成看不见的小点。
    const focus = this.built ? this.closeFocusBody() : null;
    const oldRadius = focus?.radius ?? 0;
    const offset = focus ? cam.position.clone().sub(focus.center) : null;
    this.scaleMode = mode;
    if (mode === 'visual') {
      // 观赏比例的距离自适应放大由 update 按新视距重算；先归 1，避免沿用上一次的距离档位换算半径
      this.magPlanets = 1;
      this.magSun = 1;
    }
    this.applySizes();
    if (focus && offset && oldRadius > 0) {
      const newRadius = this.bodyRadius(focus.key);
      cam.position.copy(focus.center).addScaledVector(offset, newRadius / oldRadius);
      this.rig.controls.update();
    }
  }

  private bodyRadius(key: SolarViewKey): number {
    if (key === 'sun') return this.sunMesh.scale.x;
    if (key === 'moon') return this.nodes.get('earth')?.moon?.mesh.scale.x ?? 0;
    return this.nodes.get(key)?.mesh.scale.x ?? 0;
  }

  /** 当前正在跟随 / 贴近的天体（切换比例时保持相对视距用）。
   *  跟随中旋转中心就是被跟随天体；未跟随时要求旋转中心就在天体中心、且视距小于总览量级
   *  （总览时太阳约 29×半径，不触发重设，保留“真实比例看清空旷”的总览机位）。 */
  private closeFocusBody(): { key: SolarViewKey; center: Vector3; radius: number } | null {
    const target = this.rig.controls.target;
    const camPos = this.rig.camera.position;
    const following = this.rig.following;
    let best: { key: SolarViewKey; center: Vector3; radius: number } | null = null;
    let bestScore = Infinity;
    const consider = (key: SolarViewKey, center: Vector3, radius: number): void => {
      if (radius <= 0) return;
      const dt = center.distanceTo(target);
      const d = center.distanceTo(camPos);
      if (following) {
        // 留一点余量：取消跟随前的少量拖动/跟随时天体位置更新不会让判定落空
        if (dt > Math.max(radius * 3, 1e-4)) return;
      } else if (dt > radius * 0.6 || d > radius * 14) {
        return;
      }
      const score = dt / radius + d * 1e-9;
      if (score < bestScore) {
        bestScore = score;
        best = { key, center, radius };
      }
    };
    consider('sun', SOLAR_ORIGIN, this.sunMesh.scale.x);
    for (const n of this.nodes.values()) consider(n.meta.key, n.group.position, n.mesh.scale.x);
    const moon = this.nodes.get('earth')?.moon;
    if (moon) {
      const center = moon.mesh.getWorldPosition(this._moonWorld).clone();
      consider('moon', center, moon.mesh.scale.x);
    }
    return best;
  }

  /** 观赏比例下的距离自适应放大：行星与太阳分档（太阳降档，避免吞掉水星轨道）。
   *  总览 d≈630 → 行星 ×3.6 / 太阳 ×2.2（大小比例直观、内行星不拥挤），
   *  贴近天体 d＜80 → ×1（回归观赏尺寸，飞近取景 r×7 恰好完整入画）。对数插值平滑无跳变。 */
  private magPlanets = 1;
  private magSun = 1;

  private applySizes(): void {
    if (!this.built) return;
    const visual = this.scaleMode === 'visual';
    const sunR = visual ? SUN_VISUAL_RADIUS * this.magSun : SUN_TRUE_RADIUS;
    this.sunMesh.scale.setScalar(sunR);
    this.sunGlow.scale.setScalar(sunR * 4.2);
    this.sunCorona.scale.setScalar(sunR * 8.0);
    // 名称标签默认落在天体局部坐标原点（即球心），正好压在天体正中间。
    // 这里让标签随半径浮到球体上方，半径变化（总览放大/贴近回归）时也跟着同步调整，
    // 保证任何缩放档位下名字都不会盖住天体本体。
    this.sunLabel.position.y = sunR * 1.35;
    for (const n of this.nodes.values()) {
      const r = Math.max(visual ? visualRadiusUnits(n.meta.radiusKm) * this.magPlanets : trueRadiusUnits(n.meta.radiusKm), 0.02);
      const polar = POLAR_RATIO[n.meta.key] ?? 1;
      n.mesh.scale.set(r, r * polar, r);
      n.label.position.y = r * polar * 1.3;
      n.ring?.scale.setScalar(r);
      const atmosphereScale = n.meta.key === 'earth' ? 1.018 : 1.02;
      n.atmosphere?.scale.set(r * atmosphereScale, r * polar * atmosphereScale, r * atmosphereScale);
      n.clouds?.scale.set(r, r * polar, r);
      if (n.moon) {
        // 月球随地球缩放联动：半径按月球与地球的真实半径比，轨道 = 地球视觉半径 ×3（观赏）/ 真实 38.44 万公里
        n.moon.dist = visual ? r * 3.0 : trueRadiusUnits(MOON.meanDistanceKm);
        n.moon.mesh.scale.setScalar(visual ? r * (MOON.radiusKm / n.meta.radiusKm) : trueRadiusUnits(MOON.radiusKm));
      }
    }
  }

  setOrbitsVisible(v: boolean): void {
    this.showOrbits = v;
    for (const n of this.nodes.values()) n.orbit.visible = v;
  }

  setLabelsVisible(v: boolean): void {
    this.showLabels = v;
    // 太阳系尚未构建时只记下开关状态（build() 会应用）；否则 sunLabel 还不存在，直接写会抛 TypeError
    if (!this.built) return;
    this.sunLabel.visible = v;
    for (const n of this.nodes.values()) n.label.visible = v;
  }

  // ---------- 选取 / 飞近 ----------

  /** 预构建场景与纹理（幂等，可在过渡开始前调用，不改变 rig 状态） */
  prepare(): void {
    this.ensureBuilt();
    this.ensureTextures();
    void this.loadBlenderModels();
  }

  /** 后台加载 Blender GLB 并热替换几何：材质、Mesh、变换与 program 全部不变，无重编译与闪烁。 */
  loadBlenderModels(): Promise<void> {
    this.ensureBuilt();
    if (this.blenderLoadPromise) return this.blenderLoadPromise;
    this.blenderLoadPromise = Promise.all(
      SOLAR_MODEL_KEYS.map((key) => loadSolarGeometry(key)
        .then((set) => { this.applyBlenderGeometry(key, set); })
        .catch((err: unknown) => {
          if (!this.blenderModelsFailed.includes(key)) this.blenderModelsFailed.push(key);
          console.warn(`[solar-model] ${key} Blender 几何加载失败，保留高细分球体兜底：`, err);
        })),
    ).then(() => undefined);
    return this.blenderLoadPromise;
  }

  areBlenderModelsApplied(): boolean {
    return this.built && this.blenderModelsApplied === SOLAR_MODEL_KEYS.length;
  }

  private replaceMeshGeometry(mesh: Mesh, next: BufferGeometry): void {
    const prev = mesh.geometry;
    mesh.geometry = next;
    next.computeBoundingSphere();
    if (prev !== next) prev.dispose();
  }

  private applyBlenderGeometry(key: SolarModelKey, set: SolarGeometrySet): void {
    if (this.blenderAppliedKeys.has(key)) return;
    if (key === 'sun') {
      this.replaceMeshGeometry(this.sunMesh, set.surface);
    } else if (key === 'moon') {
      const moon = this.nodes.get('earth')?.moon;
      if (!moon) return;
      this.replaceMeshGeometry(moon.mesh, set.surface);
    } else {
      const n = this.nodes.get(key as BodyKey);
      if (!n) return;
      this.replaceMeshGeometry(n.mesh, set.surface);
      if (set.clouds && n.clouds) this.replaceMeshGeometry(n.clouds, set.clouds);
      if (set.ring && n.ring) this.replaceMeshGeometry(n.ring, set.ring);
    }
    this.blenderAppliedKeys.add(key);
    this.blenderModelsApplied += 1;
  }

  onEnter(): void {
    this.prepare();
    this.rig.setZoomMode('controls'); // 太阳系：自动目标缩放，与跟随锁定兼容
    this.rig.setZoomFocusResolver(null);
    // 未点击行星时，OrbitControls 的 target 仍可能在太阳原点。滚轮前
    // 优先把目标切到光标下的天体；光标不在天体上时，再看屏幕中心，
    // 使“把地球放到屏幕中央后继续放大”按直觉工作。
    this.rig.setControlsFocusResolver((ndc) => {
      const centerSlop = Math.min(CENTER_FOCUS_SLOP_PX, Math.min(window.innerWidth, window.innerHeight) * 0.12);
      const hit = this.pick(ndc) ?? this.pick(this._centerNdc, centerSlop);
      return hit?.position ?? null;
    });
    // 最小距离不再是一个固定值（0.5 比地球的观赏半径 2.87 还小，会钻进星球内部）：
    // 由 constrainCamera() 按天体表面动态夹取，这里只保留空点自由缩放的下限。
    this.rig.setMinDistance(FREE_MIN_DISTANCE);
    this.rig.setPostUpdate(() => this.constrainCamera());
    for (const l of this.allLabels) l.element.style.display = '';
    // 重新应用 轨道线 开关（标签的可见性在 update 中每帧按 showLabels 计算）
    for (const n of this.nodes.values()) n.orbit.visible = this.showOrbits;
    this.rig.controls.autoRotateSpeed = 0.22;
  }

  onExit(): void {
    for (const l of this.allLabels) l.element.style.display = 'none';
    this.rig.controls.autoRotate = false;
    this.rig.setControlsFocusResolver(null);
    this.rig.setPostUpdate(null);
    this.rig.camera.near = BASE_NEAR;
    this.rig.camera.updateProjectionMatrix();
  }

  /** 知识导览：由导览统一设置焦点、比例与镜头，避免保留上一条路线的跟随状态。 */
  setTourView(view: SolarTourView): void {
    this.rig.cancelFlight();
    this.follow(null);
    if (this.scaleMode !== view.scale) {
      this.scaleMode = view.scale;
      if (view.scale === 'visual') {
        this.magPlanets = 1;
        this.magSun = 1;
      }
      this.applySizes();
    }
    if (view.mode === 'overview' || !view.body) {
      this.selectedKey = null;
      this.rig.setBounds(this.camera);
      this.rig.setView(this.camera.startPos, this.camera.startTarget);
      return;
    }
    if (view.body === 'sun') {
      this.selectedKey = null;
      this.select('sun');
      return;
    }
    let target: Vector3;
    let radius: number;
    if (view.body === 'moon') {
      const earth = this.nodes.get('earth');
      if (!earth?.moon) return;
      target = earth.moon.mesh.getWorldPosition(new Vector3());
      radius = view.scale === 'visual'
        ? visualRadiusUnits(earth.meta.radiusKm) * (MOON.radiusKm / earth.meta.radiusKm)
        : trueRadiusUnits(MOON.radiusKm);
    } else {
      const node = this.nodes.get(view.body);
      if (!node) return;
      target = node.group.position.clone();
      radius = view.scale === 'visual'
        ? visualRadiusUnits(node.meta.radiusKm)
        : Math.max(trueRadiusUnits(node.meta.radiusKm), 0.02);
    }
    const toSun = target.clone().negate().normalize();
    const side = new Vector3().crossVectors(new Vector3(0, 1, 0), toSun);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const direction = toSun.multiplyScalar(0.82)
      .addScaledVector(side, 0.42)
      .addScaledVector(new Vector3(0, 1, 0), 0.24)
      .normalize();
    this.selectedKey = view.body;
    this.rig.flyToView(target.clone().addScaledVector(direction, radius * 7), target, 1300);
    this.follow(view.body);
  }

  /** 退出导览：回到观赏比例总览并解除跟随，保留用户之后继续探索的默认机位。 */
  resetTourView(): void {
    this.rig.cancelFlight();
    this.follow(null);
    this.selectedKey = null;
    if (this.scaleMode !== 'visual') {
      this.scaleMode = 'visual';
      this.magPlanets = 1;
      this.magSun = 1;
      this.applySizes();
    }
    this.rig.setBounds(this.camera);
    this.rig.setView(this.camera.startPos, this.camera.startTarget);
  }

  /** 每帧相机更新后调用：限制放大到"贴图分辨率够用"的最近距离，并按到最近地表的距离自适应近裁剪面。
   *  上限取 1.06×半径（不钻进星球内部/大气壳）与屏幕像素密度换算出的分辨率上限中的较大者：
   *  - 之前固定 minDistance=0.5 小于地球的观赏半径(2.87)，镜头钻进星球内部后正面被剔除、整颗星球消失；
   *  - 现在最远放大到贴图纹素开始明显被拉伸为止（2560 宽屏幕约 2×半径，星球基本铺满屏），
   *    真实比例下近裁剪面同步收紧，不会再出现"放大到一半星球被裁掉"。 */
  private constrainCamera(): void {
    if (!this.built) return;
    const cam = this.rig.camera;
    const pos = cam.position;
    let minGap = Infinity;
    // 屏幕焦距（像素）：用渲染像素比上限 1.5，与主循环的 dpr 策略一致
    const focalPx = (window.innerHeight * Math.min(window.devicePixelRatio || 1, 1.5) * 0.5) /
      Math.tan((cam.fov * Math.PI) / 360);

    const keepOutside = (cx: number, cy: number, cz: number, radius: number, texWidth: number): void => {
      let dx = pos.x - cx, dy = pos.y - cy, dz = pos.z - cz;
      let dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const resLimit = 1 + (MIN_TEXELS_PER_SCREEN_PX * focalPx * Math.PI * 2) / texWidth;
      const safe = radius * Math.max(SURFACE_ZOOM_LIMIT, resLimit);
      if (dist < safe - 1e-9) {
        if (dist < 1e-9) {
          // 退化情况（正好在球心）：沿 +Y 推到表面外
          dx = 0; dy = 1; dz = 0; dist = 1;
        }
        const k = safe / dist;
        pos.set(cx + dx * k, cy + dy * k, cz + dz * k);
        cam.lookAt(this.rig.controls.target);
        dist = safe;
      }
      const gap = dist - radius;
      if (gap < minGap) minGap = gap;
    };

    keepOutside(0, 0, 0, this.sunMesh.scale.x,
      (this.sunMesh.material as ShaderMaterial).uniforms.uMap.value?.image?.width ?? 2048);
    for (const n of this.nodes.values()) {
      const p = n.group.position;
      keepOutside(p.x, p.y, p.z, n.mesh.scale.x,
        (n.mesh.material as MeshStandardMaterial).map?.image?.width ?? 2048);
    }
    const moon = this.nodes.get('earth')?.moon;
    if (moon) {
      const p = moon.mesh.getWorldPosition(this._moonWorld);
      keepOutside(p.x, p.y, p.z, moon.mesh.scale.x,
        (moon.mesh.material as MeshStandardMaterial).map?.image?.width ?? 2048);
    }

    // 近裁剪面跟着地表余量收缩：拉远时回到默认 0.05；贴到地表时收紧到余量的 1/4。
    const near = Math.max(CLOSE_NEAR_MIN, Math.min(BASE_NEAR, minGap * 0.25));
    if (Math.abs(near - cam.near) > near * 0.08) {
      cam.near = near;
      cam.updateProjectionMatrix();
    }
  }

  select(key: SolarViewKey, fly = true): void {
    if (key === 'sun') {
      this.rig.flyTo(new Vector3(0, 0, 0), this.scaleMode === 'visual' ? 40 : 4);
      this.rig.follow(null);
      return;
    }
    if (key === 'moon') {
      const earth = this.nodes.get('earth');
      if (!earth?.moon) return;
      if (fly) {
        const r = this.scaleMode === 'visual'
          ? visualRadiusUnits(earth.meta.radiusKm) * (MOON.radiusKm / earth.meta.radiusKm)
          : trueRadiusUnits(MOON.radiusKm);
        this.rig.flyTo(earth.moon.mesh.getWorldPosition(new Vector3()), r * 7);
      }
      return;
    }
    const n = this.nodes.get(key);
    if (!n) return;
    if (fly) {
      // 真实比例下的显示半径与 applySizes 采用同一 0.02 下限，飞近落点才能同样是 7×视觉半径
      const r = this.scaleMode === 'visual'
        ? visualRadiusUnits(n.meta.radiusKm)
        : Math.max(trueRadiusUnits(n.meta.radiusKm), 0.02);
      this.rig.flyTo(n.group.position, r * 7);
    }
  }

  follow(key: SolarBodyKey | null): void {
    if (!key) {
      this.rig.follow(null);
      return;
    }
    if (key === 'moon') {
      const moon = this.nodes.get('earth')?.moon;
      if (moon) this.rig.follow(() => moon.mesh.getWorldPosition(this._moonWorld));
      return;
    }
    const n = this.nodes.get(key);
    if (n) this.rig.follow(() => n.group.position);
  }

  getFollowKey(): SolarBodyKey | null {
    return this.rig.following ? (this.selectedKey ?? null) : null;
  }

  selectedKey: SolarBodyKey | null = null;

  pick(ndc: Vector2, pickSlopPx = PICK_SLOP_PX): PickHit | null {
    if (!this.built) return null;
    this.raycaster.setFromCamera(ndc, this.rig.camera);
    // 先做包围球筛选，避免每次悬停/点击都对全部 3 万三角形网格做三角形级遍历
    const candidates: Mesh[] = [];
    for (const m of this.pickMeshes()) {
      m.getWorldPosition(this._pickCenter);
      m.getWorldScale(this._pickScale);
      const r = Math.max(this._pickScale.x, this._pickScale.y, this._pickScale.z) * 1.06;
      if (this.raycaster.ray.distanceSqToPoint(this._pickCenter) <= r * r) candidates.push(m);
    }
    const hits = this.raycaster.intersectObjects(candidates, false);
    for (const h of hits) {
      const key = h.object.userData.pickKey as SolarViewKey | undefined;
      const hit = key ? this.bodyHit(key) : null;
      if (hit) return hit;
    }
    // 远日行星投影半径可能不足 1px，射线擦边就会落空；按屏幕距离寻找最近的天体。
    const cam = this.rig.camera;
    const w = window.innerWidth, h = window.innerHeight;
    const px = (ndc.x + 1) * 0.5 * w, py = (1 - ndc.y) * 0.5 * h;
    const focalPx = (h * 0.5) / Math.tan(MathUtils.degToRad(cam.fov * 0.5));
    const projected = new Vector3();
    const near = (key: SolarViewKey, center: Vector3, radius: number): { key: SolarViewKey; slack: number } | null => {
      projected.copy(center).project(cam);
      if (projected.z < -1 || projected.z > 1) return null;
      const radiusPx = radius * focalPx / Math.max(cam.position.distanceTo(center), 1e-6);
      const sx = (projected.x + 1) * 0.5 * w, sy = (1 - projected.y) * 0.5 * h;
      const slack = Math.hypot(sx - px, sy - py) - radiusPx;
      return slack <= pickSlopPx ? { key, slack } : null;
    };
    let best = near('sun', SOLAR_ORIGIN, this.sunMesh.scale.x);
    for (const n of this.nodes.values()) {
      const candidate = near(n.meta.key, n.group.position, n.mesh.scale.x);
      if (candidate && (!best || candidate.slack < best.slack)) best = candidate;
    }
    const moon = this.nodes.get('earth')?.moon;
    if (moon) {
      const center = moon.mesh.getWorldPosition(new Vector3());
      const candidate = near('moon', center, moon.mesh.scale.x);
      if (candidate && (!best || candidate.slack < best.slack)) best = candidate;
    }
    return best ? this.bodyHit(best.key) : null;
  }

  private bodyHit(key: SolarViewKey): PickHit | null {
    if (key === 'sun') {
      return { key: 'sun', kind: 'sun', label: '太阳', position: new Vector3(0, 0, 0), radius: this.sunMesh.scale.x };
    }
    if (key === 'moon') {
      const moon = this.nodes.get('earth')?.moon;
      return moon ? {
        key: 'moon', kind: 'body', label: MOON.name,
        position: moon.mesh.getWorldPosition(new Vector3()), radius: moon.mesh.scale.x,
      } : null;
    }
    const n = this.nodes.get(key);
    return n ? {
      key, kind: 'body', label: n.meta.name,
      position: n.group.position.clone(), radius: n.mesh.scale.x,
    } : null;
  }

  /** 标签文字很小且悬浮在星球正上方；按标签屏幕包围盒扩大点击区域，不拦截滚轮与拖拽。 */
  pickLabelAt(clientX: number, clientY: number): SolarViewKey | null {
    if (!this.built) return null;
    const inside = (el: HTMLElement): boolean => {
      if (el.style.display === 'none') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && clientX >= r.left - 16 && clientX <= r.right + 16
        && clientY >= r.top - 7 && clientY <= r.bottom + 7;
    };
    for (const n of this.nodes.values()) {
      if (n.label.visible && inside(n.labelEl)) return n.meta.key;
    }
    const moon = this.nodes.get('earth')?.moon;
    if (moon && moon.label.visible && inside(moon.label.element as HTMLElement)) return 'moon';
    return this.sunLabel.visible && inside(this.sunLabelEl) ? 'sun' : null;
  }

  private pickMeshes(): Mesh[] {
    const list = [this.sunMesh];
    for (const n of this.nodes.values()) {
      n.mesh.userData.pickKey = n.meta.key;
      list.push(n.mesh);
    }
    const moon = this.nodes.get('earth')?.moon;
    if (moon) {
      moon.mesh.userData.pickKey = 'moon';
      list.push(moon.mesh);
    }
    this.sunMesh.userData.pickKey = 'sun';
    return list;
  }

  resize(w: number, h: number): void {
    void w; void h;
    if (this.built && this.starfieldMat) this.starfieldMat.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 1.5);
  }

  // ---------- 帧更新 ----------

  /** 把位于世界原点的太阳转换到天体局部坐标，供夜面和环影着色器使用。 */
  private updateLocalSun(mesh: Mesh, target: Vector3): void {
    mesh.updateWorldMatrix(true, false);
    target.set(0, 0, 0);
    mesh.worldToLocal(target).normalize();
  }

  /** 只有旋转中心确实落在某个天体上、且镜头已经贴近它时才算近景观察；
   *  从旁边掠过天体或远离旋转中心时不能触发，否则转动视角会误伤整片标签。 */
  private isCloseInspection(camDist: number): boolean {
    const target = this.rig.controls.target;
    const sunR = this.sunMesh.scale.x;
    if (target.length() <= sunR * 0.6 && camDist <= sunR * 4) return true;
    for (const n of this.nodes.values()) {
      const r = n.mesh.scale.x;
      if (target.distanceTo(n.group.position) <= r * 0.6 && camDist <= r * 9) return true;
    }
    const moon = this.nodes.get('earth')?.moon;
    if (moon) {
      const p = moon.mesh.getWorldPosition(this._moonWorld);
      const r = moon.mesh.scale.x;
      if (target.distanceTo(p) <= r * 0.6 && camDist <= r * 9) return true;
    }
    return false;
  }

  update(dtMs: number, simMs: number): void {
    void dtMs;
    for (const n of this.nodes.values()) {
      this.ephem.getHelio(n.meta.key, simMs, this._au);
      eclToScene(this._au.x, this._au.y, this._au.z, n.group.position);
      // 自转由模拟时间驱动（倒流时自动反转，金星/天王星因负周期自然逆行）
      n.mesh.rotation.y = (simMs / 3600000 / n.meta.rotationHours) * Math.PI * 2;
      if (n.clouds) n.clouds.rotation.y = n.mesh.rotation.y * 1.08 + 0.6;
    }
    this.sunMesh.rotation.y = (simMs / 3600000 / SUN.rotationHours) * Math.PI * 2;
    const surfaceSeconds = (simMs * 0.001) % 100000;
    this.sunMaterial.update(surfaceSeconds);
    for (const n of this.nodes.values()) {
      tickPlanetMaterial(n.mesh.material as MeshStandardMaterial, surfaceSeconds);
      if (n.moon) tickPlanetMaterial(n.moon.mesh.material as MeshStandardMaterial, surfaceSeconds);
    }
    if (this.earthMaterial) {
      this.updateLocalSun(this.nodes.get('earth')!.mesh, this.earthMaterial.sunLocal.value);
    }
    if (this.saturnMaterial) {
      const saturn = this.nodes.get('saturn')!;
      this.updateLocalSun(saturn.mesh, this.saturnMaterial.bodySunLocal.value);
      if (saturn.ring) this.updateLocalSun(saturn.ring, this.saturnMaterial.ringSunLocal.value);
    }
    // 屏幕空间重叠收敛：近景时不让标签互相压住。
    const camDist = this.rig.camera.position.distanceTo(this.rig.controls.target);
    const cam = this.rig.camera;
    const inspecting = this.isCloseInspection(camDist);
    for (const n of this.nodes.values()) n.orbit.visible = this.showOrbits;

    // 贴近天体时按需把 2k 贴图换成 4k：点击天体（约 7×半径）就会触发，总览机位不加载、不占显存
    if (!this.sunHiRequested && cam.position.length() < this.sunMesh.scale.x * HIRES_TRIGGER) {
      this.sunHiRequested = true;
      this.requestHires(HIRES_TEXTURE.sun!, (t) => this.sunMaterial.setMap(t));
    }
    for (const n of this.nodes.values()) {
      if (n.hiRequested) continue;
      // 用未乘距离自适应放大的基准半径：总览时行星被放大到 3.6×，否则远在 400 单位外的木星也会误触发
      const baseR = this.scaleMode === 'visual'
        ? visualRadiusUnits(n.meta.radiusKm)
        : Math.max(trueRadiusUnits(n.meta.radiusKm), 0.02);
      if (cam.position.distanceTo(n.group.position) >= baseR * HIRES_TRIGGER) continue;
      n.hiRequested = true;
      const file = HIRES_TEXTURE[n.meta.key];
      if (file) {
        this.requestHires(file, (t) => this.applyAlbedo(n.mesh.material as MeshStandardMaterial, t, n.meta.key));
      }
      if (n.meta.key === 'earth') {
        if (n.clouds) {
          this.requestHires('4k_earth_clouds.jpg', (t) => {
            markDataTexture(t);
            if (this.earthMaterial) this.earthMaterial.cloudMap.value = t;
            const cm = n.clouds!.material as MeshStandardMaterial;
            cm.alphaMap = t;
            cm.bumpMap = t;
            cm.bumpScale = 0.065;
            cm.needsUpdate = true;
          });
        }
        if (n.moon && !this.moonHiRequested) {
          this.moonHiRequested = true;
          this.requestHires('4k_moon.jpg', (t) => this.applyAlbedo(n.moon!.mesh.material as MeshStandardMaterial, t, 'moon'));
        }
      }
    }

    const w = window.innerWidth, h = window.innerHeight;
    const placed: [number, number][] = [];
    const tmp = new Vector3();
    const project = (v: Vector3): [number, number, number] => {
      tmp.copy(v).project(cam);
      return [(tmp.x + 1) / 2 * w, (1 - tmp.y) / 2 * h, tmp.z];
    };

    const candidates: { node: PlanetNode; x: number; y: number }[] = [];
    for (const n of this.nodes.values()) {
      const tooClose = cam.position.distanceTo(n.group.position) <= n.mesh.scale.x * 8.0;
      if (this.showLabels && !tooClose && !inspecting) {
        candidates.push({ node: n, ...(() => { const [x, y] = project(n.tilt.getWorldPosition(tmp)); return { x, y }; })() });
      } else {
        n.label.visible = false;
        n.labelEl.style.opacity = '0';
        n.labelEl.style.display = 'none';
      }
    }
    // 太阳最后处理，优先级最低（避免遮挡行星）
    let sunVis = this.showLabels && !inspecting && cam.position.length() > this.sunMesh.scale.x * 4;
    let sunPos: [number, number] = project(new Vector3(0, 0, 0)).slice(0, 2) as [number, number];

    for (const c of candidates) {
      // 粗略屏幕包围盒：宽度按名称长度估计（每字约 13px），高度 ≈ 22px
      const halfW = Math.max(18, c.node.meta.name.length * 14) + 6;
      const clash = placed.some(([px, py]) => Math.abs(px - c.x) < (halfW + 26) && Math.abs(py - c.y) < 24);
      const visible = !clash && c.x > -30 && c.x < w + 30 && c.y > 40 && c.y < h - 60;
      c.node.label.visible = visible;
      c.node.labelEl.style.opacity = visible ? '1' : '0';
      c.node.labelEl.style.display = visible ? '' : 'none';
      if (visible) placed.push([c.x, c.y]);
    }
    if (sunVis) {
      sunVis = sunPos[0] > -20 && sunPos[0] < w + 20 && sunPos[1] > 40 && sunPos[1] < h - 60;
      // 太阳标签在行星名称附近时隐藏，避免与紧贴太阳的内行星名称重叠
      if (sunVis && placed.some(([px, py]) => Math.abs(px - sunPos[0]) < 42 && Math.abs(py - sunPos[1]) < 22)) sunVis = false;
    }
    this.sunLabel.visible = sunVis;
    this.sunLabelEl.style.opacity = sunVis ? '1' : '0';
    this.sunLabelEl.style.display = sunVis ? '' : 'none';

    // 月球绕地球公转：恒星月 27.32 天，潮汐锁定（始终同一面朝向地球），轨道面微倾 5.1°
    const earth = this.nodes.get('earth');
    if (earth?.moon) {
      const ang = (simMs / (27.321661 * 86400e3)) * Math.PI * 2 + 1.15;
      const d = earth.moon.dist;
      earth.moon.mesh.position.set(
        Math.cos(ang) * d,
        Math.sin(ang * 2 + 0.9) * d * 0.09,
        Math.sin(ang) * d,
      );
      earth.moon.mesh.rotation.y = -ang + Math.PI;
      earth.moon.label.position.copy(earth.moon.mesh.position);
      earth.moon.label.position.y += earth.moon.mesh.scale.x * 1.4; // 同样把月球名字浮到球体上方，避免压住月球
      const dCam = cam.position.distanceTo(earth.moon.mesh.getWorldPosition(tmp));
      earth.moon.label.visible = this.showLabels && !inspecting && dCam < earth.mesh.scale.x * 30;
      earth.moon.label.element.style.display = earth.moon.label.visible ? '' : 'none';
    }
    // 距离自适应行星缩放（仅观赏比例）：总览放大让大小比例直观可见，贴近后平滑回归观赏尺寸；
    // 太阳用更低的放大档，避免膨到吞掉水星轨道（内行星"挤成一团"的根因）
    if (this.scaleMode === 'visual') {
      const t = Math.min(1, Math.max(0, (Math.log10(Math.max(camDist, 1)) - 1.9) / 0.66));
      const mp = 1 + 2.6 * t;
      const ms = 1 + 1.2 * t;
      if (Math.abs(mp - this.magPlanets) > 0.005 || Math.abs(ms - this.magSun) > 0.005) {
        this.magPlanets = mp;
        this.magSun = ms;
        this.applySizes();
      }
    }
    // 星空缓慢自转（每帧极小角度，几乎不可察觉，仅增加"活着"的体感）
    this.starfield.rotation.y += 0.000018;
  }

  /** 当前日心距（AU）与黄经（deg），供信息卡实时数据 */
  liveInfo(key: BodyKey, dateMs = Date.now()): { r: number; lonDeg: number } {
    this.ephem.getHelio(key, dateMs, this._au);
    return {
      r: Math.hypot(this._au.x, this._au.y, this._au.z),
      lonDeg: ((Math.atan2(this._au.y, this._au.x) * 180) / Math.PI + 360) % 360,
    };
  }
}

/** RingGeometry + 径向 UV 重映射：u = 归一化半径（配合径向条纹环贴图） */
function makeRadialRing(inner: number, outer: number): BufferGeometry {
  const geo = new RingGeometry(inner, outer, 128, 1);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const v = new Vector2();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i));
    const r = v.length();
    uv.setXY(i, (r - inner) / (outer - inner), 0.5);
  }
  uv.needsUpdate = true;
  return geo;
}

/** 云层 alphaMap：从公开的亮色云图生成平滑 alpha（灰度直接作为 alpha，这里只做轻微对比增强） */
function makeCloudAlpha(): Texture {
  const size = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(cv);
  return tex;
}
