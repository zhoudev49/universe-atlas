/** 星历服务 —— 三级容错数据管线：
 *  1. JPL Horizons 实时拉取（直连 → 本地代理回退），localStorage 缓存 TTL 6 小时
 *  2. 仓库内置快照 public/data/ephemeris-snapshot.json（scripts/fetch-ephemeris.mjs 生成）
 *  3. astronomy-engine 前端实时计算兜底（精度 < 1 角分，纯本地）
 *  采样窗口之外的任意时刻自动切换到 astronomy-engine 计算，因此时间轴可无限回放/快进。 */

import * as Astronomy from 'astronomy-engine';
import { BODIES, type BodyKey } from './bodies';
import { buildHorizonsUrl, parseHorizonsVectors, fetchWithTimeout, type HorizonsSample } from './horizons';

export type EphemSource = 'jpl-live' | 'snapshot' | 'engine';

const CACHE_KEY = 'universe-ephemeris-v2'; // v2: 修复 astronomy-engine 回退路径的 EQJ→ECL 坐标转换（旧缓存含错误坐标，直接弃用）
export const CACHE_TTL = 6 * 3600_000; // 6 小时数据新鲜度
const WINDOW_PAST = 7 * 86400_000;
const WINDOW_FUTURE = 30 * 86400_000;

interface BodyData { samples: HorizonsSample[]; fromJpl: boolean }

export interface EphemStatus {
  source: EphemSource;
  label: string;
  fetchedAt: number;
  winStart: number;
  winEnd: number;
  jplBodies: number;
}

interface CacheShape {
  fetchedAt: number;
  winStart: number;
  winEnd: number;
  bodies: Record<string, { s: HorizonsSample[]; j: boolean }>;
}

function engineBody(key: BodyKey): Astronomy.Body {
  return Astronomy.Body[key.charAt(0).toUpperCase() + key.slice(1) as keyof typeof Astronomy.Body] as Astronomy.Body;
}

export class EphemerisService {
  status: EphemStatus = {
    source: 'engine',
    label: '本地计算 · astronomy-engine',
    fetchedAt: 0, winStart: 0, winEnd: 0, jplBodies: 0,
  };

  private bodies = new Map<BodyKey, BodyData>();

  /** 主来源是否为 JPL（用于 UI 标注） */
  get primaryIsJpl(): boolean {
    return this.status.source !== 'engine' && this.status.jplBodies >= 6;
  }

  async init(onProgress: (msg: string) => void): Promise<void> {
    // 1) 本地缓存 / 内置快照先行：页面秒开（实时数据随后后台升级）
    const cached = this.readCache();
    if (cached) {
      this.adopt(cached, 'snapshot', cached.jplCount);
      onProgress('已加载本地星历缓存');
    } else {
      const snap = await this.loadSnapshot();
      if (snap) {
        this.adopt(snap, 'snapshot', snap.jplCount);
        onProgress(snap.jplCount >= 6 ? '已加载内置 JPL 星历快照' : '已加载内置星历快照');
      }
    }

    // 2) 数据陈旧（>6h TTL 或无缓存）时后台静默拉取 JPL 实时数据，成功后热替换
    const stale = !cached || Date.now() - cached.fetchedAt > CACHE_TTL;
    if (stale) {
      void this.fetchLive((msg) => onProgress(msg)).then((live) => {
        if (live.jplCount >= 6) {
          this.adopt(live, 'jpl-live', live.jplCount);
          this.writeCache(live);
        }
      });
    }
  }

  /** 日心 J2000 黄道坐标（AU）。优先采样插值，窗口外或无采样时用 astronomy-engine。 */
  getHelio(key: BodyKey, dateMs: number, out: { x: number; y: number; z: number }): void {
    const d = this.bodies.get(key);
    if (d && d.samples.length > 1) {
      const s = d.samples;
      if (dateMs >= s[0].t && dateMs <= s[s.length - 1].t) {
        let lo = 0, hi = s.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (s[mid].t <= dateMs) lo = mid; else hi = mid;
        }
        const a = s[lo], b = s[hi];
        const f = (dateMs - a.t) / (b.t - a.t);
        out.x = a.x + (b.x - a.x) * f;
        out.y = a.y + (b.y - a.y) * f;
        out.z = a.z + (b.z - a.z) * f;
        return;
      }
    }
    // astronomy-engine 的 HelioVector 返回 J2000 赤道坐标（EQJ），须转为黄道坐标（ECL）
    // 与轨道线/JPL 快照（REF_PLANE=ECLIPTIC）一致——直接使用会导致行星垂直方向脱离轨道面
    const v = Astronomy.RotateVector(Astronomy.Rotation_EQJ_ECL(), Astronomy.HelioVector(engineBody(key), new Date(dateMs)));
    out.x = v.x; out.y = v.y; out.z = v.z;
  }

  private adopt(data: CacheShape, source: EphemSource, jplCount: number): void {
    this.bodies.clear();
    for (const b of BODIES) {
      const e = data.bodies[b.key];
      if (e && e.s.length > 1) this.bodies.set(b.key, { samples: e.s, fromJpl: e.j });
    }
    const stale = Date.now() - data.fetchedAt > CACHE_TTL;
    this.status = {
      source,
      label:
        source === 'jpl-live'
          ? `JPL Horizons · ${new Date(data.fetchedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 获取`
          : `${stale ? 'JPL 历史缓存' : '星历快照'} · ${new Date(data.fetchedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`,
      fetchedAt: data.fetchedAt,
      winStart: data.winStart,
      winEnd: data.winEnd,
      jplBodies: jplCount,
    };
  }

  private async fetchLive(onProgress: (msg: string) => void): Promise<CacheShape & { jplCount: number }> {
    const now = Date.now();
    const winStart = now - WINDOW_PAST, winEnd = now + WINDOW_FUTURE;
    const out: CacheShape & { jplCount: number } = { fetchedAt: now, winStart, winEnd, bodies: {}, jplCount: 0 };

    let viaProxy = false;
    let netDead = false; // 首个天体双路由均失败 → 网络不可达，跳过其余避免长时间等待

    for (const [idx, b] of BODIES.entries()) {
      if (netDead) break;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const timeout = idx === 0 ? 8000 : 15000;
          const res = await fetchWithTimeout(buildHorizonsUrl(b.horizonsId, winStart, winEnd, viaProxy), timeout);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const samples = parseHorizonsVectors(await res.json(), b.key);
          out.bodies[b.key] = { s: samples, j: true };
          out.jplCount++;
          onProgress(`JPL Horizons：已获取 ${b.name}（${out.jplCount}/${BODIES.length}）`);
          break;
        } catch {
          // 直连首次失败 → 换代理再试一次；代理也失败 → 放弃该天体
          if (import.meta.env.DEV && !viaProxy && attempt === 0 && idx === 0) {
            onProgress('JPL 直连失败，尝试本地代理…');
            viaProxy = true;
            attempt--;
            continue;
          }
          if (idx === 0) netDead = true;
          break;
        }
      }
    }
    return out;
  }

  private readCache(): (CacheShape & { jplCount: number }) | null {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const c = JSON.parse(raw) as CacheShape & { jplCount?: number };
      const jplCount = c.jplCount ?? Object.values(c.bodies).filter((b) => b.j).length;
      return { ...c, jplCount };
    } catch {
      return null;
    }
  }

  private writeCache(data: CacheShape & { jplCount: number }): void {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ...data, jplCount: data.jplCount }));
    } catch { /* 配额不足时静默放弃 */ }
  }

  private async loadSnapshot(): Promise<(CacheShape & { jplCount: number }) | null> {
    try {
      const res = await fetchWithTimeout('data/ephemeris-snapshot.json', 8000);
      if (!res.ok) return null;
      const j = await res.json();
      const jplCount = j.jplCount ?? (Object.values(j.bodies) as { j?: boolean }[]).filter((b) => b.j).length;
      return { fetchedAt: j.generatedAt, winStart: j.winStart, winEnd: j.winEnd, bodies: j.bodies, jplCount };
    } catch {
      return null;
    }
  }
}
