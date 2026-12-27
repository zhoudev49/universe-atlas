/** 相机总成：轨道控制 + 平滑飞近 + 天体跟随 + 指数式"朝光标缩放"。
 *  两种缩放模式：
 *  - cursor（银河系）：滚轮按对数速率推进，焦点取光标射线与视线的交点，跨 4 个数量级约 26 格滚轮
 *  - controls（太阳系）：OrbitControls 原生缩放，场景可在滚轮前切换到屏幕中的天体，与跟随锁定兼容 */

import { PerspectiveCamera, Raycaster, Vector2, Vector3, type Ray } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface FlyAnim {
  t0: number;
  dur: number;
  fromPos: Vector3;
  fromTarget: Vector3;
  toPos: Vector3;
  toTarget: Vector3;
}

const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export type ZoomMode = 'cursor' | 'controls' | 'none';

export class CameraRig {
  camera: PerspectiveCamera;
  controls: OrbitControls;
  private followGetter: (() => Vector3 | null) | null = null;
  private lastFollowPos = new Vector3();
  private anim: FlyAnim | null = null;
  private _followDelta = new Vector3();
  private _offset = new Vector3();
  private _focusOut = new Vector3();

  // —— 指数式朝光标缩放状态 ——
  private zoomMode: ZoomMode = 'controls';
  private zoomAccum = 0;              // 待应用的对数缩放量
  private zoomPoint = new Vector3();  // 光标射线上的缩放焦点
  private raycaster = new Raycaster();
  private ndc = new Vector2();
  private _v = new Vector3();
  /** 场景可注入的焦点解析器：返回光标射线上的缩放焦点（如银盘面交点）；null 则用默认策略 */
  private focusResolver: ((ray: Ray) => Vector3 | null) | null = null;
  /** controls 模式下滚轮前解析焦点（如太阳系中光标/屏幕中心的行星）。 */
  private controlsFocusResolver: ((ndc: Vector2, ray: Ray) => Vector3 | null) | null = null;
  /** 场景可注入的相机后校正回调：在 controls.update() 之后执行（如把镜头挡在天体表面之外） */
  private postUpdate: (() => void) | null = null;

  constructor(camera: PerspectiveCamera, dom: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 1.15;
    this.controls.panSpeed = 0.6;
    dom.addEventListener('wheel', (e) => this.onWheel(e), { passive: false, capture: true });
  }

  /** 放大滚轮前处理太阳系的目标拾取；cursor 模式则完全接管缩放。 */
  private onWheel(e: WheelEvent): void {
    if (this.zoomMode === 'controls' && e.deltaY < 0 && !this.anim && !this.followGetter && this.controlsFocusResolver) {
      this.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const hit = this.controlsFocusResolver(this.ndc, this.raycaster.ray);
      if (hit) this.controls.target.copy(hit);
    }
    if (this.zoomMode !== 'cursor' || this.anim) return;
    e.preventDefault();
    const d = Math.max(-150, Math.min(150, e.deltaY));
    if (d === 0) return;
    // 缩放焦点：光标射线上的场景特征点
    this.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    if (d < 0) {
      // 放大：吸附光标附近的特征点（详情页为亮星）
      this.zoomPoint.copy(this.computeFocus());
    } else {
      // 缩小：以当前视点为轴心回拉——重新吸附会让目标点跳变、画面"飘走"
      this.zoomPoint.copy(this.controls.target);
    }
    this.zoomAccum += d * 0.004; // 每格滚轮(±100) ≈ ×0.67（二级页面用更少滚动即可贴近恒星）
  }

  /** 缩放焦点：光标射线上的场景特征点（由场景注入解析器），默认取射线与 target 最近的点 */
  private computeFocus(): Vector3 {
    const ray = this.raycaster.ray;
    if (this.focusResolver) {
      const hit = this.focusResolver(ray);
      if (hit) return hit;
    }
    this._v.copy(this.controls.target).sub(ray.origin);
    const tPar = Math.max(0.0001, this._v.dot(ray.direction));
    return this._focusOut.copy(ray.origin).addScaledVector(ray.direction, tPar);
  }

  setZoomFocusResolver(fn: ((ray: Ray) => Vector3 | null) | null): void {
    this.focusResolver = fn;
  }

  setControlsFocusResolver(fn: ((ndc: Vector2, ray: Ray) => Vector3 | null) | null): void {
    this.controlsFocusResolver = fn;
  }

  setPostUpdate(fn: (() => void) | null): void {
    this.postUpdate = fn;
  }

  setZoomMode(m: ZoomMode): void {
    if (m === this.zoomMode) return;
    this.zoomMode = m;
    this.zoomAccum = 0;
    this.controls.enableZoom = m === 'controls';
    this.controls.zoomToCursor = false;
  }

  get currentZoomMode(): ZoomMode {
    return this.zoomMode;
  }

  setMinDistance(v: number): void {
    this.controls.minDistance = v;
  }

  /** 切换场景时设置深度范围与初始视角 */
  setBounds(opt: { near: number; far: number; minDistance: number; maxDistance: number; zoomSpeed?: number }): void {
    this.camera.near = opt.near;
    this.camera.far = opt.far;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = opt.minDistance;
    this.controls.maxDistance = opt.maxDistance;
    this.controls.zoomSpeed = opt.zoomSpeed ?? 1.15;
  }

  setView(pos: Vector3, target: Vector3): void {
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.controls.update();
  }

  /** 传入返回"跟随目标当前位置"的函数；返回 null 表示取消跟随 */
  follow(getter: (() => Vector3 | null) | null): void {
    this.followGetter = getter;
    if (getter) {
      const p = getter();
      if (p) this.lastFollowPos.copy(p);
    }
  }

  get following(): boolean {
    return this.followGetter !== null;
  }

  /** 平滑飞向目标点，保持当前观测方位角，距离 distance */
  flyTo(target: Vector3, distance: number, dur = 1300, dirOverride?: Vector3): void {
    const dir = dirOverride ? dirOverride.clone() : this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-9) dir.set(0, 0.5, 1);
    dir.normalize();
    this.anim = {
      t0: performance.now(),
      dur,
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: target.clone().add(dir.multiplyScalar(distance)),
      toTarget: target.clone(),
    };
  }

  /** 以当前目标为轴，按倍率推进/拉远相机（键盘 +/- 快捷键用），并夹在 min/max 距离内。 */
  nudgeZoom(factor: number): void {
    const target = this.controls.target;
    this._offset.copy(this.camera.position).sub(target);
    const dist = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, this._offset.length() * factor));
    this._offset.setLength(dist);
    this.camera.position.copy(target).add(this._offset);
    this.controls.update();
  }

  /** 立即终止飞行动画（停在当前位置）——点击拾取前调用，避免飞行中投影漂移导致误命中 */
  cancelFlight(): void {
    this.anim = null;
  }

  /** 飞向指定视点（相机位置与目标点都显式给出——用于点击天体后的定向下落） */
  flyToView(camPos: Vector3, targetPos: Vector3, dur = 1100): void {
    this.anim = {
      t0: performance.now(),
      dur,
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: camPos.clone(),
      toTarget: targetPos.clone(),
    };
  }

  update(): void {
    if (this.anim) {
      const a = this.anim;
      // 跟随中的天体在飞行期间仍在运动：整段轨迹同步平移目标位移，落点才仍保持传进来的 distance
      if (this.followGetter) {
        const p = this.followGetter();
        if (p) {
          this._followDelta.copy(p).sub(this.lastFollowPos);
          a.fromPos.add(this._followDelta);
          a.toPos.add(this._followDelta);
          a.fromTarget.add(this._followDelta);
          a.toTarget.add(this._followDelta);
          this.lastFollowPos.copy(p);
        }
      }
      const t = Math.min(1, (performance.now() - a.t0) / a.dur);
      const k = easeInOut(t);
      this.camera.position.lerpVectors(a.fromPos, a.toPos, k);
      this.controls.target.lerpVectors(a.fromTarget, a.toTarget, k);
      if (t >= 1) {
        this.anim = null;
        if (this.followGetter) {
          const p = this.followGetter();
          if (p) this.lastFollowPos.copy(p);
        }
      }
    } else if (this.followGetter) {
      const p = this.followGetter();
      if (p) {
        this._followDelta.copy(p).sub(this.lastFollowPos);
        this.camera.position.add(this._followDelta);
        // 用增量而不是绝对位置覆盖 target：之前这里直接 copy(p)，
        // 每一帧都把 target 强行拉回天体的绝对坐标，用户刚通过右键拖动(平移)
        // 施加的偏移会在下一帧被立刻清零——表现为右键拖动“平移”失效，
        // 视觉上只剩下相机位置在漂移、看起来像是绕天体旋转。
        // 改成只叠加本帧天体自身的位移增量，既能继续跟随移动中的天体，
        // 又不会抹掉用户用右键平移出来的偏移。
        this.controls.target.add(this._followDelta);
        this.lastFollowPos.copy(p);
      }
    } else if (this.zoomMode === 'cursor' && Math.abs(this.zoomAccum) > 1e-4) {
      // 指数式缩放：每帧应用积累量的 30%，得到平滑推进
      const apply = this.zoomAccum * 0.3;
      const s = Math.exp(apply);
      const target = this.controls.target;
      const offset = this._offset.copy(this.camera.position).sub(target).multiplyScalar(s);
      target.lerp(this.zoomPoint, 1 - s);
      this.camera.position.copy(target).add(offset);
      this.zoomAccum -= apply;
      // 距离边界夹取
      const dist = offset.length();
      if (dist <= this.controls.minDistance) {
        this.camera.position.copy(target).add(offset.multiplyScalar(this.controls.minDistance / dist));
        this.zoomAccum = 0;
      } else if (dist >= this.controls.maxDistance) {
        this.camera.position.copy(target).add(offset.multiplyScalar(this.controls.maxDistance / dist));
        this.zoomAccum = 0;
      }
    }
    this.controls.update();
    this.postUpdate?.();
  }
}
