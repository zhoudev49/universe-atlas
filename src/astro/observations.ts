import * as Astronomy from 'astronomy-engine';
import type { BodyKey } from './bodies';

const AU_KM = 149_597_870.7;
const MINUTE_MS = 60_000;

const PLANET_BODY: Record<Exclude<BodyKey, 'earth'>, Astronomy.Body> = {
  mercury: Astronomy.Body.Mercury,
  venus: Astronomy.Body.Venus,
  mars: Astronomy.Body.Mars,
  jupiter: Astronomy.Body.Jupiter,
  saturn: Astronomy.Body.Saturn,
  uranus: Astronomy.Body.Uranus,
  neptune: Astronomy.Body.Neptune,
  pluto: Astronomy.Body.Pluto,
};

export interface MoonObservation {
  phaseAngle: number;
  phaseName: string;
  illumination: number;
  distanceKm: number;
  nextFullMs: number;
  nextNewMs: number;
}

export interface PlanetObservation {
  distanceAu: number;
  distanceKm: number;
  magnitude: number;
  illumination: number;
  phaseAngle: number;
}

function phaseName(angle: number): string {
  const a = ((angle % 360) + 360) % 360;
  if (a < 11.25 || a >= 348.75) return '新月';
  if (a < 78.75) return '蛾眉月';
  if (a < 101.25) return '上弦月';
  if (a < 168.75) return '盈凸月';
  if (a < 191.25) return '满月';
  if (a < 258.75) return '亏凸月';
  if (a < 281.25) return '下弦月';
  return '残月';
}

/** 1 分钟内复用结果，避免资料卡每 400ms 刷新时重复搜索月相事件。 */
const moonCache = new Map<number, MoonObservation>();
const planetCache = new Map<string, { bucket: number; value: PlanetObservation }>();

export function moonNow(dateMs: number): MoonObservation {
  const bucket = Math.floor(dateMs / MINUTE_MS);
  const cached = moonCache.get(bucket);
  if (cached) return cached;
  const date = new Date(bucket * MINUTE_MS);
  const phaseAngle = Astronomy.MoonPhase(date);
  const illum = Astronomy.Illumination(Astronomy.Body.Moon, date);
  let quarter = Astronomy.SearchMoonQuarter(date);
  let nextFullMs = 0;
  let nextNewMs = 0;
  for (let i = 0; i < 8 && (!nextFullMs || !nextNewMs); i++) {
    if (quarter.quarter === 2 && !nextFullMs) nextFullMs = quarter.time.date.getTime();
    if (quarter.quarter === 0 && !nextNewMs) nextNewMs = quarter.time.date.getTime();
    quarter = Astronomy.NextMoonQuarter(quarter);
  }
  const value: MoonObservation = {
    phaseAngle,
    phaseName: phaseName(phaseAngle),
    illumination: illum.phase_fraction,
    distanceKm: illum.geo_dist * AU_KM,
    nextFullMs,
    nextNewMs,
  };
  moonCache.clear();
  moonCache.set(bucket, value);
  return value;
}

export function planetNow(key: Exclude<BodyKey, 'earth'>, dateMs: number): PlanetObservation {
  const bucket = Math.floor(dateMs / MINUTE_MS);
  const cached = planetCache.get(key);
  if (cached && cached.bucket === bucket) return cached.value;
  const info = Astronomy.Illumination(PLANET_BODY[key], new Date(bucket * MINUTE_MS));
  const value: PlanetObservation = {
    distanceAu: info.geo_dist,
    distanceKm: info.geo_dist * AU_KM,
    magnitude: info.mag,
    illumination: info.phase_fraction,
    phaseAngle: info.phase_angle,
  };
  planetCache.set(key, { bucket, value });
  return value;
}

export function formatKm(km: number): string {
  if (km >= 1e8) return `${(km / 1e8).toFixed(2)} 亿 km`;
  if (km >= 1e4) return `${(km / 1e4).toFixed(1)} 万 km`;
  return `${Math.round(km).toLocaleString('zh-CN')} km`;
}

export function formatLightTime(seconds: number): string {
  const total = Math.round(seconds);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return min > 0 ? `约 ${min} 分 ${sec} 秒` : `约 ${sec} 秒`;
}
