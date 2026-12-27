export interface ArmArcParams {
  r0: number;
  phase: number;
  tanPitch: number;
  thMin: number;
  thMax: number;
}

export interface GalaxyStructureInfo {
  slug: string;
  regionKey: string;
  assetUrl: string;
  position: [number, number, number];
  scale: number;
  refDist: number;
  target: [number, number, number];
  cameraOffset: [number, number, number];
  arc?: ArmArcParams;
  morphology: string;
}

export const GALAXY_STRUCTURES: Record<string, GalaxyStructureInfo> = {
  'arm-local': {
    slug: 'arm-local', regionKey: 'arm-local', assetUrl: 'models/galaxy/arm-local.glb',
    position: [25843.4, 0, -2029.48], scale: 5000, refDist: 28000,
    target: [25843.4, 0.0, -2029.5], cameraOffset: [8000, 22000, 23000],
    arc: { r0: 26673.03768, phase: 0.0, tanPitch: 0.36397023426620234, thMin: -0.6570064533691687, thMax: 0.5002680306982136 },
    morphology: '本地臂三维体积星云：对数螺线主弧段、蓝白 OB 星协辉光、Hα 玫瑰色细丝与比尔-朗伯暗尘埃消光及三维星点。',
  },
  'arm-perseus': {
    slug: 'arm-perseus', regionKey: 'arm-perseus', assetUrl: 'models/galaxy/arm-perseus.glb',
    position: [16685.22, 0, -21227.42], scale: 5000, refDist: 28000,
    target: [16685.2, 0.0, -21227.4], cameraOffset: [8000, 21000, 24000],
    arc: { r0: 11000.0, phase: -4.9549897464119015, tanPitch: 0.22169466264293988, thMin: -1.447023636768114, thMax: -0.3622502955237433 },
    morphology: '英仙臂三维体积星云：主臂对数螺线连续弧段、OB 星协辉光、Hα 细丝与暗尘埃消光及三维星点。',
  },
  'arm-sagittarius': {
    slug: 'arm-sagittarius', regionKey: 'arm-sagittarius', assetUrl: 'models/galaxy/arm-sagittarius.glb',
    position: [22094.47, 0, 6390.2], scale: 5000, refDist: 28000,
    target: [22094.5, 0.0, 6390.2], cameraOffset: [8000, 21000, 24000],
    arc: { r0: 11000.0, phase: -2.790781473938933, tanPitch: 0.24007875908011603, thMin: -0.3526150616088918, thMax: 0.9156935302141646 },
    morphology: '人马臂三维体积星云：次级臂对数螺线窄弧段、碎裂 Hα 细丝与暗尘埃消光及三维星点。',
  },
  'arm-scutum': {
    slug: 'arm-scutum', regionKey: 'arm-scutum', assetUrl: 'models/galaxy/arm-scutum.glb',
    position: [-12371.95, 0, 22867.77], scale: 5000, refDist: 28000,
    target: [-12372.0, 0.0, 22867.8], cameraOffset: [8000, 21000, 24000],
    arc: { r0: 11000.0, phase: -1.8133970928221086, tanPitch: 0.22169466264293988, thMin: 1.5034723726652954, thMax: 2.629967765495988 },
    morphology: '盾牌-半人马臂三维体积星云：主臂连续螺线弧段、密集 OB 星协与内缘暗尘埃消光。',
  },
  'arm-outer': {
    slug: 'arm-outer', regionKey: 'arm-outer', assetUrl: 'models/galaxy/arm-outer.glb',
    position: [-26805.21, 0, -3237.4], scale: 5000, refDist: 28000,
    target: [-26805.2, 0.0, -3237.4], cameraOffset: [8000, 21000, 24000],
    arc: { r0: 16000.0, phase: -4.974188368183839, tanPitch: 0.2679491924311227, thMin: -3.5580251697379244, thMax: -2.4847742516389597 },
    morphology: '外臂三维体积星云：盘外缘螺距 15° 的连续螺线弧段、蓝白星协与弥散气体尘埃。',
  },
  'disk': {
    slug: 'disk', regionKey: 'disk', assetUrl: 'models/galaxy/disk.glb',
    position: [0, 0, 0], scale: 1, refDist: 58000,
    target: [6500.0, 0.0, 0.0], cameraOffset: [22000, 56000, 32000],
    morphology: '银盘三维体积重建：暖金薄盘弥散星光、五条对数螺线臂脊、盘面 Hα 丝缕与暗尘埃消光。',
  },
  'bulge': {
    slug: 'bulge', regionKey: 'bulge', assetUrl: 'models/galaxy/bulge.glb',
    position: [0, 0, 0], scale: 1, refDist: 25000,
    target: [0.0, 0.0, 0.0], cameraOffset: [21000, 15000, 22000],
    morphology: '核球与中央银棒三维体积重建：倾斜银棒、暖金老年星核球包层、局部尘埃遮挡与三维星点。',
  },
};
