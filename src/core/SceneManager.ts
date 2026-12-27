/** 场景管理：注册多个尺度场景（银河系 / 太阳系 / 区域详情），无黑屏推进潜入/黑罩切换，规避单一坐标系浮点精度问题。
 *
 *  切换时序原则（避免中间态与卡顿可见）：
 *  - dive（推进潜入，区块跳转默认）：不盖黑罩。跨场景先让一级镜头朝目标推进并在后台准备好目标模型；
 *    随后把旧场景渲染进 rtA，再切换相机与 current 到已就绪的新场景，用 overrideRender 每帧渲染新场景到 rtB
 *    并用全屏合成 shader 以目标旋臂屏幕位置为中心做“同向径向扩张 + 径向动态模糊 + 交叉淡入淡出”。
 *    起始 uT=0 纯 rtA、结束 uT=1 纯 rtB 且与直出同机位，起止像素级衔接，无黑屏、无硬切感；
 *  - cover（黑罩，默认保留给太阳系等）：先加 #fade.on 让黑罩纯 CSS 淡出不透明，此阶段不做任何重活、不改共享相机；
 *  - 黑罩完全不透明后才执行 `prepare` 与 `doSwap`，再 `waitReady` 等目标模型揭示并在黑罩下真实渲染多帧；
 *  - finally 中必定恢复 overrideRender/黑罩/CSS2D 可见性并释放 switching 锁，绝不出现遮罩残留或锁死。 */

import {
  LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, SRGBColorSpace, Scene, ShaderMaterial, Vector2, WebGLRenderTarget,
  type PerspectiveCamera, type Vector3, type WebGLRenderer,
} from 'three';
import type { CameraRig } from './CameraRig';

export interface PickHit {
  key: string;             // 选取标识（天体 key / 'sun' / 'region:<key>'）
  kind: 'body' | 'sun' | 'marker' | 'star' | 'region';
  label: string;           // 显示名
  position: Vector3;       // 世界坐标
  radius: number;          // 视觉半径（用于飞近距离）
}

export interface SceneDef {
  name: string;
  scene: Scene;
  camera: {
    near: number; far: number; minDistance: number; maxDistance: number;
    startPos: Vector3; startTarget: Vector3; zoomSpeed?: number;
  };
  update(dtMs: number, simMs: number, timeDirection?: -1 | 0 | 1): void;
  onEnter?(): void;
  onExit?(): void;
  pick(ndc: Vector2): PickHit | null;
  resize?(w: number, h: number): void;
}

export interface SwitchOptions {
  instant?: boolean;
  /** 在黑罩完全不透明后、交换场景前执行（重活与模型重建藏在黑罩下） */
  prepare?: () => void | Promise<void>;
  /** 自定义相机落地（默认用 def.camera.startPos/startTarget + setBounds） */
  applyCamera?: () => void;
  /** 交换场景后、揭开黑罩前等待目标内容可见（受 readyTimeoutMs 上限保护） */
  waitReady?: () => Promise<void>;
  readyTimeoutMs?: number;
  /** cover=黑罩过渡（默认）；dive=无黑屏推进潜入过渡 */
  mode?: 'cover' | 'dive';
  /** dive 专用：true=先在 overrideRender 保护下（展示 rtA）做 prepare/换机位（适合同场景内容重建）；false=先实时推进准备再开始潜入 */
  snapshotFirst?: boolean;
  /** dive 专用：后台准备期间至少保留的实时画面时长（如一级镜头推进最短展示时长） */
  minPrepareMs?: number;
  /** dive 专用：推进潜入动画时长（默认 1000ms） */
  diveDurationMs?: number;
  /** dive 专用：缩放中心 UV（0..1，默认屏幕中心），可传函数在潜入开始前动态计算（如目标旋臂投影位置） */
  zoomOrigin?: () => [number, number];
  /** dive 专用：过渡一开始执行（如一级镜头朝目标旋臂推进） */
  approach?: () => void;
  /** dive 专用：切换场景/机位后执行 UI 刷新 */
  onSwapped?: () => void;
}

const COVER_IN_MS = 320; // 略大于 CSS #fade 0.28s 过渡，保证揭开前黑罩已到 opacity=1

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function nextFrames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (): void => {
      if (count-- <= 1) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

async function withTimeout(p: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([p, guard]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export class SceneManager {
  private defs = new Map<string, SceneDef>();
  current!: SceneDef;
  private switching = false;
  private overrideRender: (() => void) | null = null;
  private rtA: WebGLRenderTarget | null = null;
  private rtB: WebGLRenderTarget | null = null;
  private quadScene: Scene | null = null;
  private quadCam: OrthographicCamera | null = null;
  private quadMat: ShaderMaterial | null = null;

  constructor(
    private renderer: WebGLRenderer,
    private cssRenderer: { render(scene: Scene, camera: PerspectiveCamera): void; domElement?: HTMLElement },
    private camera: PerspectiveCamera,
    private rig: CameraRig,
    private fadeEl: HTMLElement,
  ) {}

  register(def: SceneDef): void {
    this.defs.set(def.name, def);
  }

  get(name: string): SceneDef | undefined {
    return this.defs.get(name);
  }

  get switchingNow(): boolean { return this.switching; }

  async switchTo(name: string, instantOrOpts: boolean | SwitchOptions = false): Promise<void> {
    const def = this.defs.get(name);
    const opts: SwitchOptions = typeof instantOrOpts === 'boolean' ? { instant: instantOrOpts } : instantOrOpts;
    if (!def || this.switching) return;
    if (this.current && this.current.name === name && !opts.prepare) return;

    if (opts.instant) {
      this.switching = true;
      try {
        await opts.prepare?.();
        this.doSwap(def, opts.applyCamera, false);
      } catch (err) {
        console.error('[scene] 切换场景时出错:', err);
      } finally {
        this.fadeEl.classList.remove('on');
        this.switching = false;
      }
      return;
    }

    if (opts.mode === 'dive') {
      await this.runZoomDiveTransition(() => this.doSwap(def, opts.applyCamera, false), opts);
      return;
    }
    await this.runCoveredTransition(() => this.doSwap(def, opts.applyCamera, false), opts);
  }

  /** 同一 SceneDef 内部切换内容（如详情页搜索切到另一区块）：支持推进潜入或淡入淡出，不瞬间跳机位。 */
  async transitionSameScene(opts: Omit<SwitchOptions, 'instant'>): Promise<void> {
    if (!this.current || this.switching) return;
    if (opts.mode === 'dive') {
      await this.runZoomDiveTransition(() => this.doSwap(this.current, opts.applyCamera, true), opts);
      return;
    }
    await this.runCoveredTransition(() => this.doSwap(this.current, opts.applyCamera, true), opts);
  }

  private ensureDiveResources(w: number, h: number): void {
    if (!this.rtA || !this.rtB) {
      const opts = { samples: 4, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true } as const;
      this.rtA = new WebGLRenderTarget(w, h, opts);
      this.rtB = new WebGLRenderTarget(w, h, opts);
      // 关键：three 默认对普通 RT 强制 LinearSRGB program 变体（与直出屏幕 SRGB program cache key 不同，
      // 会导致首次渲染 RT 时重编一整套 26+ 个 program 并触发约 600ms getProgramParameter 阻塞）。
      // 标记 isXRRenderTarget 并指定 SRGBColorSpace 使 RT 与直出共用同一套 SRGB program；显式 RGBA8 内部格式
      // 避免 SRGB8_ALPHA8 硬件线性混合改变加色结果。实测与直出逐像素一致（MAD≈0.00002）且新增 program 为 0。
      for (const rt of [this.rtA, this.rtB]) {
        (rt as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
        rt.texture.colorSpace = SRGBColorSpace;
        rt.texture.internalFormat = 'RGBA8';
      }
    } else {
      if (this.rtA.width !== w || this.rtA.height !== h) this.rtA.setSize(w, h);
      if (this.rtB.width !== w || this.rtB.height !== h) this.rtB.setSize(w, h);
    }
    if (!this.quadMat || !this.quadScene || !this.quadCam) {
      this.quadMat = new ShaderMaterial({
        uniforms: {
          tA: { value: this.rtA.texture },
          tB: { value: this.rtB.texture },
          uMA: { value: 1 },
          uMB: { value: 1 },
          uBlurA: { value: 0 },
          uBlurB: { value: 0 },
          uMix: { value: 0 },
          uCenter: { value: new Vector2(0.5, 0.5) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D tA, tB;
          uniform float uMA, uMB, uBlurA, uBlurB, uMix;
          uniform vec2 uCenter;
          varying vec2 vUv;

          vec3 radSample(sampler2D tex, vec2 uv, float blur) {
            if (blur < 0.0015) return texture2D(tex, uv).rgb;
            vec2 dir = uv - uCenter;
            vec3 acc = vec3(0.0);
            float wsum = 0.0;
            for (int i = 0; i < 12; i++) {
              float f = float(i) / 11.0;
              float w = 1.0 - 0.55 * f;
              vec2 suv = clamp(uv - dir * (f * blur), vec2(0.001), vec2(0.999));
              acc += texture2D(tex, suv).rgb * w;
              wsum += w;
            }
            return acc / wsum;
          }

          void main() {
            vec2 uvA = uCenter + (vUv - uCenter) * uMA;
            vec2 uvB = uCenter + (vUv - uCenter) * uMB;
            vec3 cA = radSample(tA, uvA, uBlurA);
            vec3 cB = radSample(tB, uvB, uBlurB);
            gl_FragColor = vec4(mix(cA, cB, uMix), 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
      });
      this.quadScene = new Scene();
      const quad = new Mesh(new PlaneGeometry(2, 2), this.quadMat);
      quad.frustumCulled = false;
      this.quadScene.add(quad);
      this.quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    }
    (this.quadMat.uniforms.tA as { value: unknown }).value = this.rtA.texture;
    (this.quadMat.uniforms.tB as { value: unknown }).value = this.rtB.texture;
  }

  /** 推进潜入（zoom-dive）过渡：两场景 GPU RenderTarget + 以目标点为中心的径向扩张/动态模糊合成，起止与直出无缝衔接。 */
  private async runZoomDiveTransition(swap: () => void, opts: SwitchOptions): Promise<void> {
    this.switching = true;
    const duration = opts.diveDurationMs ?? 1000;
    const glCanvas = this.renderer.domElement;
    this.ensureDiveResources(glCanvas.width, glCanvas.height);
    const rtA = this.rtA!, rtB = this.rtB!, quadScene = this.quadScene!, quadCam = this.quadCam!, quadMat = this.quadMat!;
    const u = quadMat.uniforms;
    const labelsEl = this.cssRenderer.domElement;

    u.uMA.value = 1; u.uMB.value = 1.32;
    u.uBlurA.value = 0; u.uBlurB.value = 0; u.uMix.value = 0;
    const originXY = opts.zoomOrigin ? opts.zoomOrigin() : ([0.5, 0.5] as [number, number]);
    (u.uCenter.value as Vector2).set(originXY[0], originXY[1]);

    const renderAOnce = (): void => {
      this.render();
      this.renderer.setRenderTarget(rtA);
      this.renderer.render(this.current.scene, this.camera);
      this.renderer.setRenderTarget(null);
    };

    this.overrideRender = () => {
      // rtB 每帧从当前相机渲染（主循环刚执行完 current.update，uniform 与相机完全同步，结束时切回直出零跳变）
      this.renderer.setRenderTarget(rtB);
      this.renderer.render(this.current.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(quadScene, quadCam);
    };

    const applyDiveProgress = (p: number): void => {
      const s01 = (a: number, b: number, x: number): number => {
        const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
        return t * t * (3 - 2 * t);
      };
      u.uMA.value = 1.0 - 0.62 * Math.pow(p, 1.35);
      u.uMB.value = 1.32 - 0.32 * (1.0 - Math.pow(1.0 - p, 2.2));
      u.uBlurA.value = 0.24 * s01(0.0, 0.26, p) * (1.0 - s01(0.52, 0.82, p));
      u.uBlurB.value = 0.24 * s01(0.12, 0.40, p) * (1.0 - s01(0.68, 1.0, p));
      u.uMix.value = s01(0.14, 0.86, p);
    };

    try {
      if (opts.snapshotFirst) {
        renderAOnce();
        applyDiveProgress(0);
        this.overrideRender();
        if (labelsEl) { labelsEl.style.transition = 'opacity 0.16s ease'; labelsEl.style.opacity = '0'; }
        if (opts.prepare) await opts.prepare();
        swap();
        try { opts.onSwapped?.(); } catch (err) { console.error('[scene] 切换后 UI 更新出错:', err); }
        if (opts.waitReady) await withTimeout(opts.waitReady(), opts.readyTimeoutMs ?? 2200);
        await nextFrames(3);
      } else {
        // 一级实时推进 + 后台备齐模型期间不装 overrideRender，画面保持正常直出
        const savedOverride = this.overrideRender;
        this.overrideRender = null;
        opts.approach?.();
        if (opts.prepare) await opts.prepare();
        const waits: Promise<unknown>[] = [];
        if (opts.minPrepareMs && opts.minPrepareMs > 0) waits.push(delay(opts.minPrepareMs));
        if (opts.waitReady) waits.push(withTimeout(opts.waitReady(), opts.readyTimeoutMs ?? 2200));
        if (waits.length) await Promise.all(waits);
        // 以推进后的当前一级相机渲染 rtA（此刻 origin 用推进后的相机投影重算）
        if (opts.zoomOrigin) (u.uCenter.value as Vector2).set(...opts.zoomOrigin());
        renderAOnce();
        applyDiveProgress(0);
        swap();
        try { opts.onSwapped?.(); } catch (err) { console.error('[scene] 切换后 UI 更新出错:', err); }
        // 装回 overrideRender 前先画一帧纯 rtA，保证交换到override之间屏幕内容也是一致的旧场景
        this.renderer.render(quadScene, quadCam);
        this.overrideRender = savedOverride;
        if (labelsEl) { labelsEl.style.transition = 'opacity 0.16s ease'; labelsEl.style.opacity = '0'; }
        await nextFrames(2);
      }

      // 驱动 uT 从 0 -> 1：统一使用 rAF 时间戳并限幅单帧最大步长（50ms），即便遇到突发卡顿也只暂停不跳进度、绝不瞬切
      await new Promise<void>((resolve) => {
        let last: number | null = null;
        let elapsed = 0;
        const step = (now: number): void => {
          if (last === null) last = now;
          const dt = Math.min(50, Math.max(0, now - last));
          last = now;
          elapsed += dt;
          const p = Math.min(1, elapsed / duration);
          applyDiveProgress(p);
          if (p >= 1) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    } catch (err) {
      console.error('[scene] 推进潜入过渡出错:', err);
    } finally {
      this.overrideRender = null;
      this.renderer.setRenderTarget(null);
      // 先走正常直出渲染（同时刷新 CSS2D 标签位置），再恢复标签容器可见，保证起止无跳变
      this.render();
      if (labelsEl) { labelsEl.style.opacity = ''; labelsEl.style.transition = ''; }
      this.fadeEl.classList.remove('on');
      this.switching = false;
    }
  }

  private async runCoveredTransition(swap: () => void, opts: SwitchOptions): Promise<void> {
    this.switching = true;
    this.fadeEl.classList.add('on');
    try {
      // 黑罩淡入阶段保持主线程空闲，CSS opacity 动画顺滑到 1
      await delay(COVER_IN_MS);
      if (opts.prepare) await opts.prepare();
      swap();
      if (opts.waitReady) await withTimeout(opts.waitReady(), opts.readyTimeoutMs ?? 1800);
      // 黑罩下让主循环把新场景真实渲染多帧，把首帧管线/驱动 JIT 与缓冲上传消耗在揭开遮罩之前
      await nextFrames(6);
    } catch (err) {
      console.error('[scene] 场景过渡出错:', err);
    } finally {
      this.fadeEl.classList.remove('on');
      this.switching = false;
    }
  }

  private doSwap(def: SceneDef, applyCamera?: () => void, skipExit = false): void {
    try {
      if (!skipExit) this.current?.onExit?.();
      this.rig.cancelFlight();
      this.rig.follow(null);
      if (applyCamera) {
        applyCamera();
      } else {
        this.rig.setBounds(def.camera);
        this.rig.setView(def.camera.startPos, def.camera.startTarget);
      }
      this.current = def;
      def.onEnter?.();
    } catch (err) {
      console.error('[scene] 切换场景时出错:', err);
    }
  }

  render(): void {
    if (this.overrideRender) {
      this.overrideRender();
      return;
    }
    this.renderer.render(this.current.scene, this.camera);
    this.cssRenderer.render(this.current.scene, this.camera);
  }

  resize(w: number, h: number): void {
    this.current?.resize?.(w, h);
  }
}
