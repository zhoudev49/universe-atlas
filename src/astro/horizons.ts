/** JPL Horizons API 客户端：请求构造与向量响应解析。
 *  文档: https://ssd.jpl.nasa.gov/horizons/manual.html */

import type { BodyKey } from './bodies';

const API_BASE = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const PROXY_BASE = '/horizons'; // Vite dev server 代理回退（见 vite.config.ts）

export interface HorizonsSample {
  t: number; // Unix ms (由 JD_TDB 换算，与 UTC 差 < 2min，对可视化无影响)
  x: number; // AU
  y: number; // AU
  z: number; // AU
}

function fmt(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 日心（CENTER=500@10）J2000 黄道系位置向量，单位 AU。 */
export function buildHorizonsUrl(bodyCode: string, startMs: number, endMs: number, viaProxy: boolean): string {
  const params = new URLSearchParams({
    format: 'json',
    COMMAND: `'${bodyCode}'`,
    OBJ_DATA: "'NO'",
    MAKE_EPHEM: "'YES'",
    EPHEM_TYPE: "'VECTORS'",
    CENTER: "'500@10'",
    START_TIME: `'${fmt(startMs)}'`,
    STOP_TIME: `'${fmt(endMs)}'`,
    STEP_SIZE: "'6h'",
    OUT_UNITS: "'AU-D'",
    REF_PLANE: "'ECLIPTIC'",
    REF_SYSTEM: "'J2000'",
    VEC_TABLE: "'2'",
    CSV: "'YES'",
  });
  return viaProxy
    ? `${PROXY_BASE}?${params.toString()}`
    : `${API_BASE}?${params.toString()}`;
}

/** 从 Horizons JSON 响应中解析 $$SOE…$$EOE 数据行。行内含日期字符串（parseFloat=NaN），
 *  过滤后数值列依次为 JDTDB, X, Y, Z, VX, VY, VZ —— 该解析对带/不带日期列两种格式均成立。 */
export function parseHorizonsVectors(json: unknown, key: BodyKey): HorizonsSample[] {
  const result = (json as { result?: string })?.result;
  if (!result) throw new Error(`${key}: 响应缺少 result 字段`);
  const soe = result.indexOf('$$SOE');
  const eoe = result.indexOf('$$EOE');
  if (soe < 0 || eoe < 0) {
    const why = result.slice(0, 300).replace(/\s+/g, ' ');
    throw new Error(`${key}: 响应无星历数据（${why}）`);
  }
  const samples: HorizonsSample[] = [];
  for (const line of result.slice(soe + 5, eoe).split('\n')) {
    const nums = line.split(',').map((s) => parseFloat(s)).filter(Number.isFinite);
    if (nums.length < 4) continue;
    samples.push({
      t: (nums[0] - 2440587.5) * 86400000,
      x: nums[1], y: nums[2], z: nums[3],
    });
  }
  if (samples.length < 2) throw new Error(`${key}: 数据行不足`);
  samples.sort((a, b) => a.t - b.t);
  return samples;
}

export async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}
