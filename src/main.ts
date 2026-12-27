import './styles.css';
import { PerspectiveCamera, Vector2, Vector3, WebGLRenderer, type Material, type Texture } from 'three';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { SolarViewKey } from './astro/bodies';
import { EphemerisService } from './astro/ephemeris';

import { TimeController } from './astro/time';
import { CameraRig } from './core/CameraRig';
import { PerformanceGovernor } from './core/PerformanceGovernor';
import { SceneManager } from './core/SceneManager';
import { initShaderWarmup, warmProgramsOnly } from './core/shaderPrograms';
import { GalaxyScene } from './scenes/galaxy/GalaxyScene';
import { startIdleBlenderGlbPrefetch } from './scenes/galaxy/NotableObject3D';
import { getDiskPackedNoise3D, getNebulaPackedNoise3D, getVolumeNoise3DTexture } from './scenes/galaxy/volumeNoise3D';
import { SOLAR_KNOWLEDGE, SOLAR_TOUR } from './knowledge/solar';


import { RegionDetailScene } from './scenes/galaxy/RegionDetailScene';
import { REGIONS, regionAtPoint, regionForHover, armCenterPoint, type NotableStar } from './scenes/galaxy/regions';
import { SolarScene } from './scenes/solar/SolarScene';
import { NOTABLE_PHOTOS } from './scenes/galaxy/notablePhotos';
import { GALAXY_STRUCTURES } from './scenes/galaxy/galaxyStructures';
import { toast } from './ui/dom';
import { UI } from './ui/ui';

const app = document.getElementById('app')!;
const fadeEl = document.getElementById('fade')!;

// ---------- 渲染器与相机 ----------

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
// 着色器错误检查在首次编译每个 program 时会同步读取编译/链接日志（启动 profile 中约 0.8s），
// 生产与本地实测均关闭；着色器正确性由构建 + 截图/自动化验收保障。
renderer.debug.checkShaderErrors = false;
const maxDpr = Math.min(window.devicePixelRatio || 1, 1.5);
renderer.setPixelRatio(maxDpr); // 高分屏封顶 1.5；运行期由 PerformanceGovernor 按帧率自适应降档
renderer.setSize(window.innerWidth, window.innerHeight);
app.prepend(renderer.domElement); // canvas 置底，标签层与 UI 在其上

// 自适应渲染质量：帧时间持续偏慢时逐级降低像素比（1.5 → 1.3 → 1.1 → 0.9 → 0.7），有余量再缓慢回升
const governor = new PerformanceGovernor((dpr) => {
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const cssRenderer = new CSS2DRenderer({ element: document.getElementById('labels')! });
cssRenderer.setSize(window.innerWidth, window.innerHeight);

const camera = new PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.05, 400000);
const rig = new CameraRig(camera, renderer.domElement);
initShaderWarmup(renderer, camera);

// ---------- 数据与场景 ----------

const time = new TimeController();
const ephem = new EphemerisService();
const solar = new SolarScene(ephem, rig);
const manager = new SceneManager(renderer, cssRenderer, camera, rig, fadeEl);
const galaxy = new GalaxyScene(rig, renderer, enterSolar, (key) => enterRegion(key));
const regionScene = new RegionDetailScene(rig);

manager.register(galaxy);
manager.register(regionScene);
manager.register(solar);

const ui = new UI({ time, ephem, manager, solar, galaxy, regionScene, enterSolar, backToGalaxy, enterRegion });

// 调试/自动化测试句柄（不影响功能）
declare global {
  interface Window {
    __universe: {
      manager: SceneManager; solar: SolarScene; galaxy: GalaxyScene; regionScene: RegionDetailScene; ui: UI;
      time: TimeController; ephem: EphemerisService; rig: CameraRig;
      renderer: WebGLRenderer; governor: PerformanceGovernor; nav: { enterRegion(k: string): void };
      regions: { REGIONS: typeof REGIONS; regionAtPoint: typeof regionAtPoint; regionForHover: typeof regionForHover; armCenterPoint: typeof armCenterPoint };
      knowledge: { SOLAR_KNOWLEDGE: typeof SOLAR_KNOWLEDGE; SOLAR_TOUR: typeof SOLAR_TOUR };
      notablePhotos: typeof NOTABLE_PHOTOS;
    };
  }
}
window.__universe = {
  manager, solar, galaxy, regionScene, ui, time, ephem, rig, renderer, governor,
  nav: { enterRegion },
  regions: { REGIONS, regionAtPoint, regionForHover, armCenterPoint },
  knowledge: { SOLAR_KNOWLEDGE, SOLAR_TOUR },
  notablePhotos: NOTABLE_PHOTOS,
};

function enterSolar(): void {
  if (manager.current?.name !== 'solar' && !manager.switchingNow) {
    try {
      solar.prepare(); // 首次进入前先构建场景与纹理（幂等），淡出过渡期间也有画面
    } catch (err) {
      console.error('[enterSolar] 太阳系构建失败:', err);
      toast('进入太阳系失败，请刷新页面重试');
      return;
    }
    manager.switchTo('solar').then(() => ui.onSceneChanged());
  }
}

let pendingNavAction: (() => void) | null = null;

/** 过渡期间不丢点击：记录最新一次目标，当前溶解结束（锁已释放）后立刻接续执行。 */
function trackNavTransition(p: Promise<void>): void {
  void p.then(() => {
    const next = pendingNavAction;
    pendingNavAction = null;
    if (next) next();
  });
}

function backToGalaxy(): void {
  if (manager.switchingNow) {
    pendingNavAction = () => backToGalaxy();
    return;
  }
  if (manager.current?.name !== 'galaxy') {
    trackNavTransition(manager.switchTo('galaxy', {
      mode: 'dive',
      diveDurationMs: 950,
      minPrepareMs: 60,
      onSwapped: () => ui.onSceneChanged(),
    }));
  }
}

/** 点击银河系区块 → 区域详情页（二级页面）：无黑屏交叉溶解——后台备齐模型，旧画面快照平滑溶解成新详情场景 */
function enterRegion(key: string, star?: NotableStar): void {
  if (manager.switchingNow) {
    pendingNavAction = () => enterRegion(key, star);
    return;
  }
  const region = REGIONS.find((r) => r.key === key);
  if (!region) return;
  const target = star ? region.notable?.find((item) => item === star) : undefined;

  const applyUiForRegion = (): void => {
    ui.onSceneChanged();
    // 只有含太阳的区块提供"进入太阳系"入口
    $('btn-enter-solar').classList.toggle('hidden', !region.hasSun);
    if (!target) {
      ui.showRegionInfo(region);
      return;
    }
    const index = region.notable?.indexOf(target) ?? -1;
    const marker = regionScene.notableMarkers[index];
    if (!marker) {
      ui.showRegionInfo(region);
      return;
    }
    const position = regionScene.notablePos(region, target, index);
    if (!position) {
      ui.showRegionInfo(region);
      return;
    }
    regionScene.focusStar(position, marker.baseScale);
    ui.showNotableInfo(target);
  };

  if (manager.current?.name === 'region') {
    // 已在本区块时重复点击不闪过渡，只恢复对应说明/聚焦
    if (regionScene.current?.key === key) {
      applyUiForRegion();
      return;
    }
    // 同一场景内切到另一区块：在旧场景 rtA 画面保护下重建并等模型就绪，再推进潜入到新详情
    trackNavTransition(manager.transitionSameScene({
      mode: 'dive',
      snapshotFirst: true,
      diveDurationMs: 950,
      prepare: () => regionScene.setRegion(region),
      applyCamera: () => regionScene.applyOverviewCamera(),
      waitReady: () => regionScene.whenContentVisible(),
      onSwapped: applyUiForRegion,
    }));
    return;
  }

  // 一级全景推进机位用的目标点：优先结构模型锚点，其次旋臂中点，最后银心
  let ax = 0, ay = 0, az = 0;
  const stInfo = GALAXY_STRUCTURES[key];
  if (stInfo) {
    [ax, ay, az] = stInfo.target;
  } else if (region.arm) {
    const rMid = (region.arm.rMinLy + region.arm.rMaxLy) / 2;
    const [px, pz] = armCenterPoint(region.arm, rMid);
    ax = px; az = pz;
  }
  const targetVec = new Vector3(ax, ay, az);

  trackNavTransition(manager.switchTo('region', {
    mode: 'dive',
    diveDurationMs: 1050,
    minPrepareMs: 480,
    readyTimeoutMs: 2200,
    approach: () => {
      // 点击后即时反馈：镜头朝被点旋臂方向平滑推进，不盖任何黑罩
      const d0 = rig.camera.position.distanceTo(targetVec);
      galaxy.pauseAutoRotateForTransition();
      rig.follow(null);
      rig.flyTo(targetVec, Math.max(20000, d0 * 0.45), 1100);
    },
    zoomOrigin: () => {
      const ndc = targetVec.clone().project(rig.camera);
      return [
        Math.min(0.8, Math.max(0.2, ndc.x * 0.5 + 0.5)),
        Math.min(0.8, Math.max(0.2, ndc.y * 0.5 + 0.5)),
      ];
    },
    prepare: () => regionScene.setRegion(region),
    waitReady: () => regionScene.whenContentVisible(),
    onSwapped: applyUiForRegion,
  }));
}

// ---------- 点击拾取 ----------

let downX = 0, downY = 0, downT = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  downX = e.clientX; downY = e.clientY; downT = performance.now();
  rig.cancelFlight(); // 按下即停：终止飞行动画，保证点击拾取的投影准确
});

// 右键只保留 OrbitControls 的默认平移(拖动上下左右移动)功能；不能让它触发和左键一样的拾取/聚焦逻辑，
// 否则右键点按（尤其是小幅拖动）会被当成一次“点击”，把镜头拉回去聚焦天体，平移功能也就形同虚设。
// 同时必须阻止浏览器原生右键菜单，否则菜单弹出会打断正在进行的拖动手势。
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

function activateSolarBody(key: SolarViewKey): void {
  solar.selectedKey = key === 'sun' ? null : key;
  solar.select(key);
  if (key !== 'sun') {
    solar.follow(key);
    $('btn-unfollow').classList.remove('hidden');
  } else {
    $('btn-unfollow').classList.add('hidden');
  }
  ui.showInfo(key);
}

renderer.domElement.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return; // 只有左键才触发选中/聚焦；右键留给相机平移
  if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6 || performance.now() - downT > 400) return;
  if (manager.current.name === 'solar' && ui.isTourActive()) ui.cancelTourForSelection();
  const ndc = new Vector2((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  const labelKey = manager.current.name === 'solar' ? solar.pickLabelAt(e.clientX, e.clientY) : null;
  if (labelKey) {
    activateSolarBody(labelKey);
    return;
  }
  const hit = manager.current.pick(ndc);
  // 区域详情页：点击代表天体 → 该星详细说明；点击太阳标记 → 太阳系；点击空白 → 返回整体说明
  if (manager.current.name === 'region') {
    if (hit?.key.startsWith('notable:')) {
      const idx = Number(hit.key.split(':')[1]);
      const star = regionScene.current?.notable?.[idx];
      if (star) {
        ui.showNotableInfo(star);
        regionScene.focusStar(hit.position, hit.radius);
        toast('3D 近景 · 拖动旋转 · 滚轮缩放');
      }
    } else if (hit?.key === 'sun-marker') {
      enterSolar();
    } else if (!hit && regionScene.current) {
      ui.showRegionInfo(regionScene.current);
    }
    return;
  }
  if (!hit) return;
  if (hit.kind === 'region') {
    enterRegion(hit.key.replace('region:', ''));
  } else if (manager.current.name === 'solar') {
    activateSolarBody(hit.key as SolarViewKey);
  } else if (hit.key === 'sun-marker') {
    galaxy.flyToSun();
  }
});

function $<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

// ---------- 自适应 ----------

let resizeRaf = 0;
window.addEventListener('resize', () => {
  if (resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    cssRenderer.setSize(window.innerWidth, window.innerHeight);
    manager.resize(window.innerWidth, window.innerHeight);
    governor.syncMaxDpr();
    governor.reset();
  });
});

// ---------- 星历初始化（三级容错） ----------

const loadingText = $('loading-text');
let firstFrameDrawn = false;
// 遮罩只在首帧渲染后撤除（星历继续后台初始化，来源标注就绪后自行更新）——
// 若等星历就绪，加载遮罩会拦截页面点击长达 8 秒，交互体验差
const maybeHideLoading = (): void => {
  if (firstFrameDrawn) $('loading').classList.add('done');
};
ephem
  .init((msg) => { loadingText.textContent = msg; })
  .then(() => {
    ui.updateSourcePill();
    maybeHideLoading();
  });
setTimeout(() => { firstFrameDrawn = true; maybeHideLoading(); }, 8000); // WebGL 异常时兜底撤遮罩

// 起始场景：银河系全景（区块悬浮/点击导航）
manager.switchTo('galaxy', true).then(() => ui.onSceneChanged());

// 首帧前一次性预构建（页面仍处于初始加载遮罩阶段，用户尚不能交互，避免运行中途出现随机长任务）：
// 噪声纹理生成 + 太阳系场景/纹理队列预构建，并立即把太阳系当前材质 program 排入后台编译。
try {
  for (const nt of [getVolumeNoise3DTexture(), getDiskPackedNoise3D(), getNebulaPackedNoise3D()]) {
    renderer.initTexture(nt); // 首帧前预上传共享 3D 噪声纹理，避免首次绘制体积时再同步上传
  }
  solar.prepare();
  warmProgramsOnly(solar.scene);
} catch (err) {
  console.warn('[prewarm] 首帧前预构建部分跳过:', err);
}

// 后续仅做轻量真·空闲任务（不设 timeout 强制超时，绝不抢用户交互）：
// 每次空闲回调最多预上传 1 张贴图；贴图就绪后再补一次后台 program 编译以覆盖 USE_MAP/USE_BUMPMAP 变体；
// 最后以空闲回调逐个预取代表天体 GLB。
window.setTimeout(() => {
  const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
  const whenTrulyIdle = (fn: () => void): void => {
    if (w.requestIdleCallback) w.requestIdleCallback(fn);
    else window.setTimeout(fn, 250);
  };
  const initedTex = new WeakSet<object>();
  let idleCount = 0;
  const step = (): void => {
    whenTrulyIdle(() => {
      idleCount++;
      if (document.hidden || manager.switchingNow || fadeEl.classList.contains('on')) {
        window.setTimeout(step, 500);
        return;
      }
      let uploaded = false;
      let foundUninitedReady = false;
      solar.scene.traverse((obj) => {
        const mesh = obj as unknown as { material?: Material | Material[] };
        if (!mesh.material) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const rec = m as unknown as Record<string, unknown> & { uniforms?: Record<string, { value: unknown }> };
          const candidates: Texture[] = [];
          for (const k of ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap']) {
            const v = rec[k] as Texture | null | undefined;
            if (v && v.isTexture) candidates.push(v);
          }
          if (rec.uniforms) {
            for (const u of Object.values(rec.uniforms)) {
              const v = u?.value as Texture | null | undefined;
              if (v && v.isTexture) candidates.push(v);
            }
          }
          for (const tex of candidates) {
            if (initedTex.has(tex)) continue;
            const anyTex = tex as unknown as { isRenderTargetTexture?: boolean; isData3DTexture?: boolean; image?: { complete?: boolean } | null };
            if (anyTex.isRenderTargetTexture || anyTex.isData3DTexture) { initedTex.add(tex); continue; }
            if (anyTex.image && typeof anyTex.image.complete === 'boolean' && !anyTex.image.complete) continue;
            foundUninitedReady = true;
            if (!uploaded) {
              initedTex.add(tex);
              uploaded = true;
              try { renderer.initTexture(tex); } catch { /* 忽略单张贴图预上传失败 */ }
            }
          }
        }
      });
      warmProgramsOnly(solar.scene);
      if (idleCount < 80 && (uploaded || foundUninitedReady || idleCount < 3)) {
        window.setTimeout(step, 120);
      } else {
        startIdleBlenderGlbPrefetch();
      }
    });
  };
  step();
}, 1200);

// ---------- 主循环 ----------

let pillTimer = 0;
let rafId = 0;
const frame = (): void => {
  rafId = requestAnimationFrame(frame);
  const dtMs = time.update();
  manager.current.update(dtMs, time.dateMs, time.direction);
  rig.update();
  manager.render();
  ui.tick();
  governor.tick();
  if (!firstFrameDrawn) {
    firstFrameDrawn = true;
    maybeHideLoading();
  }
  const now = performance.now();
  if (now - pillTimer > 2000) {
    ui.updateSourcePill();
    pillTimer = now;
  }
};
rafId = requestAnimationFrame(frame);
// 页面不可见时停止渲染循环，避免后台空转耗电；切回时 governor 重新采样
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  } else if (!rafId) {
    governor.reset();
    rafId = requestAnimationFrame(frame);
  }
});

// 场景切换时重置性能采样窗口
const origSwitch = manager.switchTo.bind(manager);
manager.switchTo = (name: string, instant?: boolean): Promise<void> => {
  return origSwitch(name, instant).then(() => { governor.reset(); });
};

// ---------- 交互增强：键盘快捷键 ----------

window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const scene = manager.current.name;
  if (e.key === ' ') {
    // 空格：播放/暂停时间（聚焦按钮时让按钮自己处理）
    if (t && (t.tagName === 'BUTTON' || t.closest('button'))) return;
    e.preventDefault();
    $('btn-pause').click();
  } else if (e.key === 'Escape') {
    if (ui.isTourActive()) {
      ui.endTour();
      return;
    }
    const info = $('info');
    if (!info.classList.contains('hidden')) ui.hideInfo();
    const tp = $('time-panel');
    if (!tp.classList.contains('hidden')) {
      tp.classList.add('hidden');
      $('sim-clock').setAttribute('aria-expanded', 'false');
    }
  } else if (e.key === 'r' || e.key === 'R') {
    // R：重置当前场景到默认机位
    if (scene === 'solar' && ui.isTourActive()) ui.endTour();
    if (scene === 'galaxy') {
      galaxy.onEnter();
      rig.setBounds(galaxy.camera);
      rig.setView(galaxy.camera.startPos, galaxy.camera.startTarget);
    } else if (scene === 'solar') {
      solar.follow(null);
      $('btn-unfollow').classList.add('hidden');
      rig.setBounds(solar.camera);
      rig.setView(solar.camera.startPos, solar.camera.startTarget);
      // 总览机位对真实比例过于远，复位时回到观赏比例
      if (solar.scaleMode === 'true') {
        solar.setScaleMode('visual');
        $('btn-scale-label').textContent = '观赏比例';
        $('btn-scale').classList.remove('active');
        $('btn-scale').title = '切换行星尺寸比例';
      }
    }
    ui.onSceneChanged();
  } else if (e.key === 't' || e.key === 'T') {
    if (scene === 'solar') $('btn-scale').click();
  } else if (e.key === '+' || e.key === '=') {
    if (scene === 'solar') rig.nudgeZoom(0.86);
  } else if (e.key === '-' || e.key === '_') {
    if (scene === 'solar') rig.nudgeZoom(1.16);
  }
});
