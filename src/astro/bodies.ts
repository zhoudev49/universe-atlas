/** 天体元数据：物理常数取自 NASA Planetary Fact Sheet，轨道根数取自 JPL
 *  "Approximate Positions of the Major Planets"（Standish 表，J2000 黄道系）。 */

export type BodyKey =
  | 'mercury' | 'venus' | 'earth' | 'mars'
  | 'jupiter' | 'saturn' | 'uranus' | 'neptune' | 'pluto';
export type SolarBodyKey = BodyKey | 'moon';
export type SolarViewKey = SolarBodyKey | 'sun';

/** JPL 近似轨道根数（历元 J2000.0）：a[AU] e i[L deg] L[平黄经 deg] peri[近日点黄经 ϖ deg] node[升交点黄经 Ω deg] */
export interface OrbitElements {
  a: number; e: number; i: number; L: number; peri: number; node: number;
}

export interface BodyMeta {
  key: BodyKey;
  horizonsId: string;      // JPL Horizons 主体编号
  name: string;
  nameEn: string;
  color: number;           // 标签/轨道颜色
  radiusKm: number;
  massEarth: number;       // 质量（地球=1）
  rotationHours: number;   // 恒星自转周期（负值 = 逆行）
  tiltDeg: number;         // 轴倾角
  orbitalPeriodDays: number;
  moons: number;
  elements: OrbitElements; // 画轨道线用
  texture: string | null;  // public/textures 下的文件名
  ring?: { inner: number; outer: number }; // 土星环（以行星半径为 1）
  fallbackColors: [string, string]; // 无贴图时程序化纹理的两个基色
  gas: boolean;            // 气态行星 → 条带纹理
  desc: string;
}

export const BODIES: BodyMeta[] = [
  {
    key: 'mercury', horizonsId: '199', name: '水星', nameEn: 'Mercury', color: 0xb8a89a,
    radiusKm: 2439.7, massEarth: 0.055, rotationHours: 1407.6, tiltDeg: 0.03,
    orbitalPeriodDays: 87.97, moons: 0,
    elements: { a: 0.38709927, e: 0.20563593, i: 7.00497902, L: 252.25032350, peri: 77.45779628, node: 48.33076593 },
    texture: '2k_mercury.jpg', fallbackColors: ['#9c8b7d', '#6f6157'], gas: false,
    desc: '距离太阳最近的行星，表面温差超过 600℃，没有实质性大气层。',
  },
  {
    key: 'venus', horizonsId: '299', name: '金星', nameEn: 'Venus', color: 0xe8c880,
    radiusKm: 6051.8, massEarth: 0.815, rotationHours: -5832.5, tiltDeg: 177.4,
    orbitalPeriodDays: 224.70, moons: 0,
    elements: { a: 0.72333566, e: 0.00677672, i: 3.39467605, L: 181.97909950, peri: 131.60246718, node: 76.67984255 },
    texture: '2k_venus_atmosphere.jpg', fallbackColors: ['#d9b77f', '#b08e56'], gas: false,
    desc: '被浓硫酸云包裹的炽热世界，温室效应使表面温度高达 465℃，自转方向与众不同（逆行）。',
  },
  {
    key: 'earth', horizonsId: '399', name: '地球', nameEn: 'Earth', color: 0x6ea8ff,
    radiusKm: 6371, massEarth: 1.0, rotationHours: 23.934, tiltDeg: 23.44,
    orbitalPeriodDays: 365.25, moons: 1,
    elements: { a: 1.00000261, e: 0.01671123, i: -0.00001531, L: 100.46457166, peri: 102.93768193, node: 0 },
    texture: '2k_earth_daymap.jpg', fallbackColors: ['#3f7fd4', '#3c8f5a'], gas: false,
    desc: '目前已知唯一孕育生命的世界。71% 的表面被液态水覆盖。',
  },
  {
    key: 'mars', horizonsId: '499', name: '火星', nameEn: 'Mars', color: 0xe07850,
    radiusKm: 3389.5, massEarth: 0.107, rotationHours: 24.623, tiltDeg: 25.19,
    orbitalPeriodDays: 686.98, moons: 2,
    elements: { a: 1.52371034, e: 0.09339410, i: 1.84969142, L: -4.55343205, peri: -23.94362959, node: 49.55953891 },
    texture: '2k_mars.jpg', fallbackColors: ['#c1613c', '#8a4429'], gas: false,
    desc: '红色沙漠世界，拥有太阳系最高的火山（奥林帕斯山，21 km）与最大的峡谷。',
  },
  {
    key: 'jupiter', horizonsId: '599', name: '木星', nameEn: 'Jupiter', color: 0xd8a878,
    radiusKm: 69911, massEarth: 317.8, rotationHours: 9.925, tiltDeg: 3.13,
    orbitalPeriodDays: 4332.59, moons: 95,
    elements: { a: 5.20288700, e: 0.04838624, i: 1.30439695, L: 34.39644051, peri: 14.72847983, node: 100.47390909 },
    texture: '2k_jupiter.jpg', fallbackColors: ['#c9a06a', '#a06a3f'], gas: true,
    desc: '太阳系最大的行星，质量是其他七颗行星总和的 2.5 倍，大红斑风暴已持续数百年。',
  },
  {
    key: 'saturn', horizonsId: '699', name: '土星', nameEn: 'Saturn', color: 0xe3cf9a,
    radiusKm: 58232, massEarth: 95.16, rotationHours: 10.656, tiltDeg: 26.73,
    orbitalPeriodDays: 10759.2, moons: 146,
    elements: { a: 9.53667594, e: 0.05386179, i: 2.48599187, L: 49.95424423, peri: 92.59887831, node: 113.66242448 },
    texture: '2k_saturn.jpg', fallbackColors: ['#d8c088', '#b09858'], gas: true,
    ring: { inner: 1.24, outer: 2.35 },
    desc: '拥有太阳系最壮观的环系（宽约 28 万公里，厚度却只有数十米），平均密度比水还低。',
  },
  {
    key: 'uranus', horizonsId: '799', name: '天王星', nameEn: 'Uranus', color: 0x9adfe8,
    radiusKm: 25362, massEarth: 14.54, rotationHours: -17.24, tiltDeg: 97.77,
    orbitalPeriodDays: 30688.5, moons: 28,
    elements: { a: 19.18916464, e: 0.04725744, i: 0.77263783, L: 313.23810451, peri: 170.95427630, node: 74.01692503 },
    texture: '2k_uranus.jpg', fallbackColors: ['#9adfe8', '#6fb8c8'], gas: true,
    desc: '躺着自转的冰巨星（轴倾角 98°），甲烷大气赋予它青蓝色外观。',
  },
  {
    key: 'neptune', horizonsId: '899', name: '海王星', nameEn: 'Neptune', color: 0x6081ff,
    radiusKm: 24622, massEarth: 17.15, rotationHours: 16.11, tiltDeg: 28.32,
    orbitalPeriodDays: 60195, moons: 16,
    elements: { a: 30.06992276, e: 0.00859048, i: 1.77004347, L: -55.12002969, peri: 44.96476227, node: 131.78422574 },
    texture: '2k_neptune.jpg', fallbackColors: ['#5a7de0', '#3a55b0'], gas: true,
    desc: '最遥远的行星，风速可达 2100 km/h，是先被数学计算预言、随后才被望远镜找到的行星。',
  },
  {
    key: 'pluto', horizonsId: '999', name: '冥王星', nameEn: 'Pluto', color: 0xc8b09a,
    radiusKm: 1188.3, massEarth: 0.0022, rotationHours: -153.3, tiltDeg: 122.5,
    orbitalPeriodDays: 90560, moons: 5,
    elements: { a: 39.48211675, e: 0.24882730, i: 17.14001206, L: 238.92903833, peri: 224.06891629, node: 110.30393684 },
    texture: '2k_pluto.jpg', fallbackColors: ['#b8a698', '#8a7a6e'], gas: false,
    desc: '柯伊伯带的矮行星，轨道偏心率和倾角都很大，1979–1999 年间曾比海王星更靠近太阳。',
  },
];

export const SUN = {
  radiusKm: 696000,
  massEarth: 332946,
  rotationHours: 609.12, // 赤道自转约 25.38 天
  desc: '一颗 G2V 型黄矮星，占太阳系总质量的 99.86%，核心温度约 1500 万开。',
};

/** 月球单独作为可观测卫星提供资料，不放入行星星历表，也没有日心轨道线。 */
export const MOON = {
  key: 'moon' as const,
  name: '月球',
  nameEn: 'Moon',
  radiusKm: 1737.4,
  massEarth: 0.0123,
  rotationHours: 655.72,
  orbitalPeriodDays: 27.321661,
  meanDistanceKm: 384400,
  surfaceGravity: 1.62,
  desc: '地球唯一的天然卫星。潮汐锁定让它始终以同一面朝向地球，并长期稳定地球的自转轴与潮汐。',
};

export const BODY_MAP = new Map(BODIES.map((b) => [b.key, b]));
