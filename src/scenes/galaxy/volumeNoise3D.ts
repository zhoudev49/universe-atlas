/** 预计算的可平铺三维噪声纹理（替代片元/顶点着色器内的多次哈希 FBM 与脊线噪声）。
 *
 *  采样约定：`p * 0.125`（即 p / 8）对应纹理 UVW，p 每变化 1 个单位恰好跨过 1 个基础晶格。
 *  - G：单阶值噪声（等价 n3(p) 的频率与分布）
 *  - A：另一随机种子的单阶值噪声（用于去相关域扭曲）
 *  - R：三阶 FBM（频率 1/2/4，权重 0.52/0.28/0.14 除以 0.94，与旧 fbm3 公式同源）
 *  - B：三阶脊线噪声（频率 1/2/4，权重 0.55/0.30/0.15，与旧 ridge3 公式同源）
 *  所有阶在 64 周期纹理上均整周期闭合，配合 RepeatWrapping + LinearFilter 无接缝。
 */

import {
  Data3DTexture, LinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType,
} from 'three';

const SIZE = 64;

export const NOISE3D_GLSL = /* glsl */ `
uniform highp sampler3D uNoise3D;
float n3(vec3 p) { return texture(uNoise3D, p * 0.125).g; }
float fbm3(vec3 p) { return texture(uNoise3D, p * 0.125).r; }
float ridge3(vec3 p) { return texture(uNoise3D, p * 0.125).b; }
`;

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLattice(period: number, seed: number): Float32Array {
  const arr = new Float32Array(period * period * period);
  const rnd = makeRng(seed);
  for (let i = 0; i < arr.length; i++) arr[i] = rnd();
  return arr;
}

function sampleLattice(arr: Float32Array, p: number, x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const p2 = p * p;
  const x0 = ((ix % p) + p) % p, x1 = (x0 + 1) % p;
  const y0 = ((iy % p) + p) % p, y1 = (y0 + 1) % p;
  const z0 = (((iz % p) + p) % p) * p2, z1 = (((iz + 1) % p + p) % p) * p2;
  const r00 = y0 * p, r01 = y1 * p;
  const s00 = z0 + r00, s01 = z0 + r01, s10 = z1 + r00, s11 = z1 + r01;
  const a = arr[s00 + x0], b = arr[s00 + x1];
  const c = arr[s01 + x0], d = arr[s01 + x1];
  const e = arr[s10 + x0], f = arr[s10 + x1];
  const g = arr[s11 + x0], h = arr[s11 + x1];
  const ab = a + (b - a) * ux, cd = c + (d - c) * ux;
  const ef = e + (f - e) * ux, gh = g + (h - g) * ux;
  const abcd = ab + (cd - ab) * uy, efgh = ef + (gh - ef) * uy;
  return abcd + (efgh - abcd) * uz;
}

let cached: Data3DTexture | null = null;

export function getVolumeNoise3DTexture(): Data3DTexture {
  if (cached) return cached;

  const latA8 = makeLattice(8, 1013904223);
  const latA16 = makeLattice(16, 22695477);
  const latA32 = makeLattice(32, 1103515245);
  const latB8 = makeLattice(8, 2147001325);
  const latB16 = makeLattice(16, 16807);
  const latB32 = makeLattice(32, 48271);
  const latG8 = makeLattice(8, 19660807);
  const latD8 = makeLattice(8, 31415926);

  const data = new Uint8Array(SIZE * SIZE * SIZE * 4);
  let ptr = 0;
  for (let z = 0; z < SIZE; z++) {
    const u8z = (z + 0.5) / 8, u16z = (z + 0.5) / 4, u32z = (z + 0.5) / 2;
    for (let y = 0; y < SIZE; y++) {
      const u8y = (y + 0.5) / 8, u16y = (y + 0.5) / 4, u32y = (y + 0.5) / 2;
      for (let x = 0; x < SIZE; x++) {
        const u8x = (x + 0.5) / 8, u16x = (x + 0.5) / 4, u32x = (x + 0.5) / 2;

        const r = (0.52 * sampleLattice(latA8, 8, u8x, u8y, u8z)
          + 0.28 * sampleLattice(latA16, 16, u16x, u16y, u16z)
          + 0.14 * sampleLattice(latA32, 32, u32x, u32y, u32z)) / 0.94;

        const ra = 1 - Math.abs(sampleLattice(latB8, 8, u8x, u8y, u8z) * 2 - 1);
        const rb = 1 - Math.abs(sampleLattice(latB16, 16, u16x, u16y, u16z) * 2 - 1);
        const rc = 1 - Math.abs(sampleLattice(latB32, 32, u32x, u32y, u32z) * 2 - 1);
        const ridge = ra * ra * 0.55 + rb * rb * 0.30 + rc * rc * 0.15;

        const g = sampleLattice(latG8, 8, u8x, u8y, u8z);
        const a = sampleLattice(latD8, 8, u8x, u8y, u8z);

        data[ptr++] = Math.max(0, Math.min(255, Math.round(r * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(g * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(ridge * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(a * 255)));
      }
    }
  }

  const tex = new Data3DTexture(data, SIZE, SIZE, SIZE);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.wrapR = RepeatWrapping;
  tex.generateMipmaps = false;
  tex.name = 'volume-noise-3d';
  tex.needsUpdate = true;
  cached = tex;
  return tex;
}

let cachedDiskPack: Data3DTexture | null = null;

/** 银盘专用打包噪声纹理：一次 texture 采样同时给出 nLow(R)、nMid(G)、rFil(B)、patchDisc(A)。
 *  采样约定 UVW = p * 0.00035（一周期对应 p 方向 2857.14 光年），各通道晶格周期在 64 纹理上整周期闭合：
 *  - R: 周期 8/16 两阶 FBM（对应 nLow = fbm3(p*0.0028) 的基础晶格 357.14 ly）
 *  - G: 周期 18/28 两阶 FBM（基础晶格约 150 ly，对应 fbm3(p*0.0065) 的 153.8 ly）
 *  - B: 周期 27 三独立种子脊线（对应 ridge3(p*0.0095) 的 105 ly 基频；避开 >32 周期的奈奎斯特走样）
 *  - A: 周期 4/8 低频 FBM（对应 patchDisc = fbm3(p*0.0013)）
 *  避免原先四次不同频率采样造成的纹理缓存局部性崩塌（银盘体积片元曾因此降到 ~40 FPS）。 */
export function getDiskPackedNoise3D(): Data3DTexture {
  if (cachedDiskPack) return cachedDiskPack;

  const latR8 = makeLattice(8, 1013904223);
  const latR16 = makeLattice(16, 22695477);
  const latR32 = makeLattice(32, 135792468);
  const latG18 = makeLattice(18, 192837465);
  const latG28 = makeLattice(28, 918273645);
  const latG32 = makeLattice(32, 246813579);
  const latB27a = makeLattice(27, 55555555);
  const latB27b = makeLattice(27, 66666667);
  const latB27c = makeLattice(27, 77777777);
  const latA4 = makeLattice(4, 123456789);
  const latA8 = makeLattice(8, 987654321);
  const latA16 = makeLattice(16, 112233445);

  const data = new Uint8Array(SIZE * SIZE * SIZE * 4);
  let ptr = 0;
  const inv = 1 / SIZE;
  for (let z = 0; z < SIZE; z++) {
    const zc = z + 0.5;
    for (let y = 0; y < SIZE; y++) {
      const yc = y + 0.5;
      for (let x = 0; x < SIZE; x++) {
        const xc = x + 0.5;

        const r = (0.52 * sampleLattice(latR8, 8, xc * 8 * inv, yc * 8 * inv, zc * 8 * inv)
          + 0.28 * sampleLattice(latR16, 16, xc * 16 * inv, yc * 16 * inv, zc * 16 * inv)
          + 0.14 * sampleLattice(latR32, 32, xc * 32 * inv, yc * 32 * inv, zc * 32 * inv)) / 0.94;

        const g = (0.52 * sampleLattice(latG18, 18, xc * 18 * inv, yc * 18 * inv, zc * 18 * inv)
          + 0.28 * sampleLattice(latG28, 28, xc * 28 * inv, yc * 28 * inv, zc * 28 * inv)
          + 0.14 * sampleLattice(latG32, 32, xc * 32 * inv, yc * 32 * inv, zc * 32 * inv)) / 0.94;

        const ra = 1 - Math.abs(sampleLattice(latB27a, 27, xc * 27 * inv, yc * 27 * inv, zc * 27 * inv) * 2 - 1);
        const rb = 1 - Math.abs(sampleLattice(latB27b, 27, xc * 27 * inv, yc * 27 * inv, zc * 27 * inv) * 2 - 1);
        const rc = 1 - Math.abs(sampleLattice(latB27c, 27, xc * 27 * inv, yc * 27 * inv, zc * 27 * inv) * 2 - 1);
        const ridge = ra * ra * 0.55 + rb * rb * 0.30 + rc * rc * 0.15;

        const a = (0.52 * sampleLattice(latA4, 4, xc * 4 * inv, yc * 4 * inv, zc * 4 * inv)
          + 0.28 * sampleLattice(latA8, 8, xc * 8 * inv, yc * 8 * inv, zc * 8 * inv)
          + 0.14 * sampleLattice(latA16, 16, xc * 16 * inv, yc * 16 * inv, zc * 16 * inv)) / 0.94;

        data[ptr++] = Math.max(0, Math.min(255, Math.round(r * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(g * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(ridge * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(a * 255)));
      }
    }
  }

  const tex = new Data3DTexture(data, SIZE, SIZE, SIZE);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.wrapR = RepeatWrapping;
  tex.generateMipmaps = false;
  tex.name = 'disk-packed-noise-3d';
  tex.needsUpdate = true;
  cachedDiskPack = tex;
  return tex;
}

let cachedNebulaPack: Data3DTexture | null = null;

/** 全景清晰丝缕星云专用打包噪声：所有晶格周期 ≤ 12（64 纹理上每晶格 ≥ 5.3 纹素），
 *  避免周期 32 通道在 64³ 纹理上只有 2 纹素/格造成的方块网格伪影；硬件三线性过滤天然平滑。
 *  - R: 周期 4/8/12 三阶 FBM（云团质量场）
 *  - G: 周期 6 单阶值噪声（超平滑域扭曲场，无格线）
 *  - B: 周期 8/12 双阶脊线（连续弯曲丝网）
 *  - A: 周期 5/10 两阶 FBM（去相关云团结块场）
 */
export function getNebulaPackedNoise3D(): Data3DTexture {
  if (cachedNebulaPack) return cachedNebulaPack;

  const r4a = makeLattice(4, 91236741), r8a = makeLattice(8, 19283741), r12a = makeLattice(12, 55112233);
  const g6 = makeLattice(6, 60006111);
  const b8a = makeLattice(8, 80001117), b12a = makeLattice(12, 12001231);
  const a5 = makeLattice(5, 50003117), a10 = makeLattice(10, 10003371);

  const data = new Uint8Array(SIZE * SIZE * SIZE * 4);
  let ptr = 0;
  const inv = 1 / SIZE;
  for (let z = 0; z < SIZE; z++) {
    const zc = z + 0.5;
    for (let y = 0; y < SIZE; y++) {
      const yc = y + 0.5;
      for (let x = 0; x < SIZE; x++) {
        const xc = x + 0.5;
        const p4x = xc * 4 * inv, p4y = yc * 4 * inv, p4z = zc * 4 * inv;
        const p8x = xc * 8 * inv, p8y = yc * 8 * inv, p8z = zc * 8 * inv;
        const p12x = xc * 12 * inv, p12y = yc * 12 * inv, p12z = zc * 12 * inv;

        const rA = sampleLattice(r4a, 4, p4x, p4y, p4z) * 0.48
          + sampleLattice(r8a, 8, p8x, p8y, p8z) * 0.34
          + sampleLattice(r12a, 12, p12x, p12y, p12z) * 0.18;

        const gv = sampleLattice(g6, 6, xc * 6 * inv, yc * 6 * inv, zc * 6 * inv);

        const r1 = 1 - Math.abs(sampleLattice(b8a, 8, p8x, p8y, p8z) * 2 - 1);
        const r2 = 1 - Math.abs(sampleLattice(b12a, 12, p12x, p12y, p12z) * 2 - 1);
        const ridge = r1 * r1 * 0.6 + r2 * r2 * 0.4;

        const a = sampleLattice(a5, 5, xc * 5 * inv, yc * 5 * inv, zc * 5 * inv) * 0.62
          + sampleLattice(a10, 10, xc * 10 * inv, yc * 10 * inv, zc * 10 * inv) * 0.38;

        data[ptr++] = Math.max(0, Math.min(255, Math.round(rA * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(gv * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(ridge * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(a * 255)));
      }
    }
  }

  const tex = new Data3DTexture(data, SIZE, SIZE, SIZE);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.wrapR = RepeatWrapping;
  tex.generateMipmaps = false;
  tex.name = 'nebula-packed-noise-3d';
  tex.needsUpdate = true;
  cachedNebulaPack = tex;
  return tex;
}
