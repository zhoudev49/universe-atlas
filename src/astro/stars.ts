/** HYG 真实星表加载器（scripts/prepare-stars.mjs 产出的二进制格式）：
 *  头部: magic 'HYG1' | starCount(u32) | nameCount(u32)
 *  星体: starCount × (gx,gy,gz: f32 银道直角坐标/秒差距, mag: f32 视星等, ci: f32 B-V 色指数)
 *  命名: nameCount × (starIndex(u32) + len(u8) + utf8) —— 仅收录有专名的亮星 */

export interface NamedStar {
  index: number;
  name: string;
  positionLy: [number, number, number]; // 银道直角坐标（光年，太阳为原点，+x 指向银心）
  mag: number;
}

export interface StarCatalog {
  count: number;
  /** 银道直角坐标，单位秒差距，太阳为原点 */
  xyz: Float32Array;
  mags: Float32Array;
  cis: Float32Array;
  named: NamedStar[];
}

const MAGIC = 0x31475948; // 'HYG1' little-endian
const PC_TO_LY = 3.26156;

export async function loadStarCatalog(url = 'data/stars.bin'): Promise<StarCatalog | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return parseStarCatalog(buf);
  } catch {
    return null; // 星表缺失时银河系仅有程序化星层，页面照常工作
  }
}

export function parseStarCatalog(buf: ArrayBuffer): StarCatalog {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('stars.bin 魔数不符');
  const count = dv.getUint32(4, true);
  const nameCount = dv.getUint32(8, true);

  const xyz = new Float32Array(count * 3);
  const mags = new Float32Array(count);
  const cis = new Float32Array(count);

  let off = 12;
  for (let i = 0; i < count; i++) {
    xyz[i * 3] = dv.getFloat32(off, true);
    xyz[i * 3 + 1] = dv.getFloat32(off + 4, true);
    xyz[i * 3 + 2] = dv.getFloat32(off + 8, true);
    mags[i] = dv.getFloat32(off + 12, true);
    cis[i] = dv.getFloat32(off + 16, true);
    off += 20;
  }

  const named: NamedStar[] = [];
  const dec = new TextDecoder();
  for (let k = 0; k < nameCount; k++) {
    const idx = dv.getUint32(off, true); off += 4;
    const len = dv.getUint8(off); off += 1;
    const name = dec.decode(new Uint8Array(buf, off, len)); off += len;
    named.push({
      index: idx,
      name,
      positionLy: [xyz[idx * 3] * PC_TO_LY, xyz[idx * 3 + 1] * PC_TO_LY, xyz[idx * 3 + 2] * PC_TO_LY],
      mag: mags[idx],
    });
  }
  return { count, xyz, mags, cis, named };
}

/** B-V 色指数 → 近似 RGB（Ballesteros 公式 + 黑体配色），返回 0~1 分量 */
export function bvToRgb(bv: number, out: [number, number, number]): void {
  const b = Math.min(5, Math.max(-0.33, bv));
  const t = 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62)); // 开尔文
  const t1 = t / 100;
  let r: number, g: number, bl: number;
  if (t1 <= 66) { r = 255; g = 99.47 * Math.log(t1) - 161.12; }
  else { r = 329.7 * Math.pow(t1 - 60, -0.1332); g = 288.12 * Math.pow(t1 - 60, -0.0755); }
  if (t >= 66) bl = 255;
  else if (t <= 19) bl = 0;
  else bl = 138.52 * Math.log(t1 - 10) - 305.04;
  out[0] = Math.min(1, Math.max(0, r / 255));
  out[1] = Math.min(1, Math.max(0, g / 255));
  out[2] = Math.min(1, Math.max(0, bl / 255));
}

/** 著名亮星中文对照（搜索用），其余以拉丁名直接匹配 */
export const STAR_NAME_CN: Record<string, string> = {
  Sol: '太阳',
  Sirius: '天狼星', Canopus: '老人星', 'Rigil Kentaurus': '南门二', Arcturus: '大角星',
  Vega: '织女星', Capella: '五车二', Rigel: '参宿七', Procyon: '南河三',
  Betelgeuse: '参宿四', Altair: '河鼓二（牛郎星）', Acrux: '十字架二', Aldebaran: '毕宿五',
  Antares: '心宿二', Spica: '角宿一', Pollux: '北河三', Fomalhaut: '北落师门',
  Deneb: '天津四', Regulus: '轩辕十四', Adhara: '弧矢七', Castor: '北河二',
  'Gacrux': '十字架一', Bellatrix: '参宿五', 'Epsilon Centauri': '南门三', Proxima: '比邻星',
  'Proxima Centauri': '比邻星', Polaris: '北极星', 'Barnard\'s Star': '巴纳德星',
};
