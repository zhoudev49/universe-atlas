/** 共享 ShaderMaterial 的 program 常驻保留与异步并行预热（KHR_parallel_shader_compile）。
 *
 *  背景：Three 在 material.dispose() 时若发现 program.usedTimes 归零会立即销毁 GL program，
 *  下次进入同类区块重新 link 并在首次 setProgram 的 getUniforms() 中同步等待驱动编译；
 *  同时 Chromium 多进程 WebGL 下 compile/link 命令只是入队，任何 getProgramParameter 同步查询
 *  都会排队等待 GPU 进程此前积压的全部编译命令完成。
 *
 *  方案：
 *  1) retireShaderMaterial：每种着色器源码/状态组合保留一个材质作为 keeper，
 *     使共享 program 与 shader cache 引用计数永不为 0；重复材质正常 dispose（计数减一仍 >= 1）。
 *  2) warmupAndReveal：合批后用 renderer.compile 一次性把材质 program 排入后台编译队列，
 *     随后只对唯一 WebGLProgram 实例低频轮询 isReady()（programReady 已缓存 true，不会重复发 GL 查询），
 *     isReady 通过后、reveal() 揭示前再对每个唯一 WebGLProgram 调用 getUniforms()/getAttributes() 并摊到
 *     每 program 一个 rAF 帧执行（预热 ACTIVE_UNIFORMS/ATTRIBUTES 查询，把 ANGLE/D3D 延迟到首绘的 getProgramParameter
 *     同步阻塞提前消化，避免揭示后第一帧集中卡数百毫秒）；单个模型的 program 全部预热完立即揭示该模型。
 *     超时仅从本批次实际开始编译时计起，超时项直接 settle 兜底，绝不悬挂。
 *  3) warmProgramsOnly：仅调用 renderer.compile 排入后台编译（不轮询、不阻塞），供空闲预热复用。
 */

import type { Material, Object3D, PerspectiveCamera, Scene, ShaderMaterial, WebGLRenderer } from 'three';

let rendererRef: WebGLRenderer | null = null;
let cameraRef: PerspectiveCamera | null = null;

export function initShaderWarmup(renderer: WebGLRenderer, camera: PerspectiveCamera): void {
  rendererRef = renderer;
  cameraRef = camera;
}


function keeperKey(mat: ShaderMaterial): string {
  return [
    mat.vertexShader,
    '\u0000',
    mat.fragmentShader,
    '\u0000',
    mat.defines ? JSON.stringify(mat.defines) : '',
    '|vc=', mat.vertexColors ? 1 : 0,
    '|side=', mat.side,
    '|pa=', mat.premultipliedAlpha ? 1 : 0,
    '|fog=', mat.fog ? 1 : 0,
    '|gv=', mat.glslVersion ?? '',
  ].join('');
}

const keepers = new Map<string, ShaderMaterial>();
const pendingRetire = new Set<ShaderMaterial>();

export function retireShaderMaterial(mat: Material | undefined | null): void {
  if (!mat) return;
  const sm = mat as ShaderMaterial;
  if (!sm.isShaderMaterial) {
    mat.dispose();
    return;
  }
  if (sm.userData.__warming === true) {
    pendingRetire.add(sm);
    return;
  }
  const key = keeperKey(sm);
  const existing = keepers.get(key);
  if (!existing || existing === sm) {
    keepers.set(key, sm);
  } else {
    sm.dispose();
  }
}

function collectShaderMaterials(roots: readonly Object3D[]): ShaderMaterial[] {
  const out = new Set<ShaderMaterial>();
  for (const root of roots) {
    root.traverse((obj) => {
      const mesh = obj as unknown as { material?: Material | Material[] };
      if (!mesh.material) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) {
        if ((m as ShaderMaterial).isShaderMaterial) out.add(m as ShaderMaterial);
      }
    });
  }
  return Array.from(out);
}

function flushPendingRetire(): void {
  if (!pendingRetire.size) return;
  const list = Array.from(pendingRetire);
  pendingRetire.clear();
  for (const m of list) {
    if (!m.userData.__warming) retireShaderMaterial(m);
  }
}

interface WarmItem {
  mats: ShaderMaterial[];
  reveal: () => void;
  timeoutMs: number;
  timeoutId: ReturnType<typeof setTimeout> | null;
  settled: boolean;
}

interface SceneQueue {
  running: boolean;
  startTimer: ReturnType<typeof setTimeout> | null;
  pollTimer: ReturnType<typeof setTimeout> | null;
  batch: WarmItem[];
  next: WarmItem[];
}

const COALESCE_MS = 20;
const POLL_MS = 50;
const PASS_TIMEOUT_MS = 6000;

const queues = new WeakMap<Scene, SceneQueue>();

function settleItem(item: WarmItem): void {
  if (item.settled) return;
  item.settled = true;
  if (item.timeoutId !== null) clearTimeout(item.timeoutId);
  for (const m of item.mats) m.userData.__warming = false;
  flushPendingRetire();
  try {
    item.reveal();
  } catch (err) {
    console.error('[shaderWarmup] reveal failed:', err);
  }
}

/** 返回当前尚未完成后台链接的唯一 program 数量（每个未就绪 program 每次仅一次 COMPLETION_STATUS_KHR 查询）。 */
function countUnreadyPrograms(): number {
  const renderer = rendererRef;
  if (!renderer) return 0;
  const list = (renderer.info.programs ?? []) as unknown as Array<{ isReady?: () => boolean }>;
  let n = 0;
  for (const p of list) {
    if (typeof p.isReady === 'function' && !p.isReady()) n++;
  }
  return n;
}

interface ProgramUniformPrepLike {
  getUniforms?: () => unknown;
  getAttributes?: () => unknown;
}

/** 取材质首次使用时才初始化 uniform 列表的 WebGLProgram（用于在揭示前分摊掉 getProgramParameter 的同步阻塞）。 */
function programsOfMaterials(mats: readonly ShaderMaterial[]): ProgramUniformPrepLike[] {
  const r = rendererRef as unknown as { properties?: { get(o: unknown): Record<string, unknown> } } | null;
  const props = r?.properties;
  if (!props) return [];
  const seen = new Set<ProgramUniformPrepLike>();
  const out: ProgramUniformPrepLike[] = [];
  for (const m of mats) {
    const mp = props.get(m);
    const prog = (mp?.currentProgram ?? mp?.program) as ProgramUniformPrepLike | undefined;
    if (prog && typeof prog.getUniforms === 'function' && !seen.has(prog)) {
      seen.add(prog);
      out.push(prog);
    }
  }
  return out;
}

function findSceneOf(obj: Object3D): Scene | null {
  let cur: Object3D | null = obj;
  while (cur) {
    if ((cur as Scene).isScene) return cur as Scene;
    cur = cur.parent;
  }
  return null;
}

export function sceneOf(obj: Object3D): Scene | null {
  return findSceneOf(obj);
}

function scheduleNextPass(scene: Scene, q: SceneQueue): void {
  if (q.startTimer !== null) return;
  q.startTimer = setTimeout(() => {
    q.startTimer = null;
    pump(scene, q);
  }, COALESCE_MS);
}

export function warmupAndReveal(scene: Scene | null, roots: readonly Object3D[], reveal: () => void, timeoutMs = PASS_TIMEOUT_MS): void {
  const mats = collectShaderMaterials(roots);
  for (const m of mats) m.userData.__warming = true;

  if (!rendererRef || !cameraRef || !scene) {
    for (const m of mats) m.userData.__warming = false;
    flushPendingRetire();
    reveal();
    return;
  }

  let q = queues.get(scene);
  if (!q) {
    q = { running: false, startTimer: null, pollTimer: null, batch: [], next: [] };
    queues.set(scene, q);
  }

  const item: WarmItem = { mats, reveal, timeoutMs, timeoutId: null, settled: false };
  q.next.push(item);
  if (!q.running) scheduleNextPass(scene, q);
}

function pump(scene: Scene, q: SceneQueue): void {
  if (q.running) return;
  if (!q.batch.length) {
    if (!q.next.length) return;
    q.batch = q.next;
    q.next = [];
  }
  const batch = q.batch;
  q.running = true;

  const finishBatch = (): void => {
    if (!q.running) return;
    q.running = false;
    if (q.pollTimer !== null) { clearTimeout(q.pollTimer); q.pollTimer = null; }
    for (const item of batch) settleItem(item);
    q.batch = [];
    if (q.next.length) scheduleNextPass(scene, q);
  };

  for (const item of batch) {
    item.timeoutId = setTimeout(() => {
      settleItem(item);
      if (q.running && batch.every((it) => it.settled)) finishBatch();
    }, item.timeoutMs);
  }

  try {
    rendererRef!.compile(scene, cameraRef!);
  } catch {
    finishBatch();
    return;
  }

  const completeBatch = (): void => {
    if (!q.running) return;
    q.running = false;
    if (q.pollTimer !== null) { clearTimeout(q.pollTimer); q.pollTimer = null; }
    q.batch = [];
    if (q.next.length) scheduleNextPass(scene, q);

    // renderer.compile 只触发异步链接；每个 program 首次 getUniforms()/getAttributes() 里的
    // getProgramParameter(ACTIVE_UNIFORMS/ATTRIBUTES) 仍会同步等待 D3D 编译完成（单 program 可达 20~110ms，
    // 26 个 program 叠加近 600ms）。这里在 reveal 之前按每 program 一个 rAF 帧分摊预热，热完一个模型的全部
    // program 就立即揭示该模型——首次真实绘制不再触发集中阻塞。
    const entries = batch
      .filter((it) => !it.settled)
      .map((it) => ({ item: it, progs: programsOfMaterials(it.mats), idx: 0 }));

    const warmStep = (): void => {
      let allSettled = true;
      for (const e of entries) {
        if (e.item.settled) continue; // 超时兜底已提前揭示的跳过
        if (e.idx < e.progs.length) {
          const prog = e.progs[e.idx++];
          try {
            prog.getUniforms?.();
            prog.getAttributes?.();
          } catch { /* 单 program 异常不阻塞揭示 */ }
        }
        if (e.idx >= e.progs.length) settleItem(e.item);
        if (!e.item.settled) allSettled = false;
      }
      if (!allSettled) requestAnimationFrame(warmStep);
    };
    requestAnimationFrame(warmStep);
  };

  const tick = (): void => {
    q.pollTimer = null;
    if (!q.running) return;
    if (countUnreadyPrograms() === 0 || batch.every((it) => it.settled)) {
      completeBatch();
      return;
    }
    q.pollTimer = setTimeout(tick, POLL_MS);
  };

  tick();
}

/** 仅把场景材质 program 排入后台编译队列（不改变可见性、不轮询），用于空闲预热。 */
export function warmProgramsOnly(scene: Scene): void {
  if (!rendererRef || !cameraRef || !scene) return;
  try {
    rendererRef.compile(scene, cameraRef);
  } catch {
    // ignore
  }
}
