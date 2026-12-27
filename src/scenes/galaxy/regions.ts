/** 银河系结构分区数据（按结构说明组织）：
 *  银心 / 核球 / 银盘 / 五条旋臂 / 银晕 / 暗物质晕。
 *  结构按真实银河系的观测认识做了不对称重建，而不是四条等宽等亮的对称螺线：
 *  - 两条显著主臂：盾牌-半人马臂、英仙臂（初始相隔 180°）；
 *  - 两条较暗、较碎的次级臂：人马臂、外臂（矩尺/外臂）；
 *  - 太阳所在的本地臂（猎户支臂），位于人马臂与英仙臂之间的短支臂。
 *  锚点参考：太阳距银心 8.178 kpc（Reid et al. 2019）；在太阳方位角上，
 *  英仙臂约 3.3 万光年（太阳外侧），人马臂约 2.15 万光年（太阳内侧），太阳恰在本地臂上。
 *  螺线：r(θ) = r0 · exp(WIND · tan(pitch) · (θ − phase))，WIND=±1 控制缠绕手性。
 *  主臂螺距约 12.5°，次级臂约 13.5°–15°，本地臂约 20°。 */
/** 缠绕手性：+1 = 随半径增大逆时针张开；-1 = 顺时针 */
const WIND = 1;

export interface MWArm {
  key: string;
  name?: string;
  r0Ly: number;       // 臂在自身相位角(phaseDeg)处的半径
  phaseDeg: number;   // 臂心线经过 r0Ly 处的方位角（度；θ=0 为太阳方位）
  pitchDeg: number;   // 螺距角
  rMinLy: number;     // 臂径向范围
  rMaxLy: number;
  tolLy: number;      // 悬浮判定容差（径向半宽）
  weight: number;     // 粒子密度权重
  sigmaLy: number;    // 臂内散布 σ
  tagLy?: number;     // 标签放置的半径（默认取 rMax 附近）
}

const KPC_TO_LY = 3261.56;
export const R0_LY = 8.178 * KPC_TO_LY; // 26672 光年

export const MW_ARMS: MWArm[] = [
  // 主臂一（盾牌-半人马）：与英仙臂相对的主臂，内端靠近银心与棒端
  { key: 'scutum', name: '盾牌-半人马臂', r0Ly: 11000, phaseDeg: -103.9, pitchDeg: 12.5, rMinLy: 10000, rMaxLy: 52000, tolLy: 1000, weight: 1.0, sigmaLy: 700 },
  // 主臂二（英仙）：太阳外侧显著主臂（θ=0 处约 3.3 万光年）
  { key: 'perseus', name: '英仙臂', r0Ly: 11000, phaseDeg: -283.9, pitchDeg: 12.5, rMinLy: 12000, rMaxLy: 52000, tolLy: 1000, weight: 1.0, sigmaLy: 700 },
  // 次臂（人马）：太阳内侧的次级臂（θ=0 处约 2.15 万光年）
  { key: 'sagittarius', name: '人马臂', r0Ly: 11000, phaseDeg: -159.9, pitchDeg: 13.5, rMinLy: 11000, rMaxLy: 47000, tolLy: 850, weight: 0.5, sigmaLy: 620 },
  // 次臂（外臂/矩尺臂）：盘外缘较暗的次级结构
  { key: 'outer', name: '外臂', r0Ly: 16000, phaseDeg: -285, pitchDeg: 15, rMinLy: 13000, rMaxLy: 50000, tolLy: 850, weight: 0.36, sigmaLy: 620 },
  // 本地臂（猎户支臂）：太阳所在，介于人马臂与英仙臂之间的短支臂
  { key: 'local', name: '本地臂', r0Ly: R0_LY, phaseDeg: 0, pitchDeg: 20, rMinLy: 21000, rMaxLy: 32000, tolLy: 700, weight: 0.2, sigmaLy: 420 },
];

/** 区域标签(aid)映射：与 REGIONS 中各臂的 aid 保持一致 */
export const ARM_AID: Record<string, number> = {
  scutum: 0, outer: 1, sagittarius: 2, local: 3, perseus: 4,
};

/** 区域代表天体（二级页面资料卡列出 + 可旋转的 3D 模型）。
 *  look/rgb 描述模型形态：spike=蓝白亮星 / soft=柔和光球 / giant=红超巨星对流表面 /
 *  belt=空间中的三星 / binary=双星 / shell=三维星风壳层 /
 *  blackhole=暗影+吸积结构 / nebula=三维密度场 / cluster=空间星团。 */
export interface NotableStar {
  name: string;  // 中文名
  en: string;    // 英文名/标识
  desc: string;  // 详细说明（两三句，含真实数据）
  facts: [string, string][]; // 天体参数表
  look: 'spike' | 'soft' | 'giant' | 'belt' | 'binary' | 'shell' | 'blackhole' | 'nebula' | 'cluster' | 'sun';
  rgb: string;   // 光色（按光谱型的真实色温，rgb 通道串）
  pulse?: boolean; // 脉动变星：尺寸/亮度缓动
  at?: number;   // 旋臂上的放置位置（rMin→rMax 的 0~1 参数）
  /** 对应参考影像的本地文件名（见 notablePhotos.ts 与 CREDITS.md）；只有适合代表本体颜色的影像会驱动三维材质。 */
  detail?: string;
}

export interface GalaxyRegion {
  key: string;
  name: string;
  nameEn: string;
  kind: 'center' | 'bulge' | 'arm' | 'disk' | 'halo' | 'dark';
  arm?: MWArm;
  /** 着色器区域标签：臂 0..4 / 核球 8 / 银晕 9（其余无粒子可点亮） */
  aid: number;
  clickable: boolean;
  hasSun?: boolean;
  type: string;
  facts: [string, string][];
  desc: string;
  /** 二级页面代表天体（资料卡清单 + 3D 标记） */
  notable?: NotableStar[];
}

export const BULGE_RADIUS = 9000;      // 核球判定半径
export const DISK_RADIUS = 52000;      // 银盘半径（约 10 万光年直径）
export const HALO_RADIUS = 90000;      // 银晕外沿
export const DARK_RADIUS = 300000;     // 暗物质晕外沿
export const GALCENTER_RADIUS = 1500;  // 银心判定半径

/** 臂心轨迹：方位角 θ 处的臂半径（WIND 控制张开手性，与参考视频一致） */
export function armRadiusAt(arm: MWArm, theta: number): number {
  const phase = (arm.phaseDeg * Math.PI) / 180;
  return arm.r0Ly * Math.exp(WIND * Math.tan((arm.pitchDeg * Math.PI) / 180) * (theta - phase));
}

/** 臂心轨迹上给定半径对应的方位角（主值） */
export function armAzimuthAt(arm: MWArm, rLy: number): number {
  const phase = (arm.phaseDeg * Math.PI) / 180;
  return phase + WIND * Math.log(rLy / arm.r0Ly) / Math.tan((arm.pitchDeg * Math.PI) / 180);
}

/** 臂的方位角跨度（由径向范围反推，返回有序 [min, max]） */
export function armThetaSpan(arm: MWArm): [number, number] {
  const t1 = armAzimuthAt(arm, arm.rMinLy);
  const t2 = armAzimuthAt(arm, arm.rMaxLy);
  return t1 <= t2 ? [t1, t2] : [t2, t1];
}

/** 臂心轨迹上给定半径的世界坐标点（银心系，y=0） */
export function armCenterPoint(arm: MWArm, rLy: number): [number, number] {
  const theta = armAzimuthAt(arm, rLy);
  return [rLy * Math.cos(theta), rLy * Math.sin(theta)];
}

/** 3D 空间点（银心系，光年）→ 所属结构区域；永远有归属（含暗物质晕），盘外极远处返回 null */
export function regionAtPoint(x: number, y: number, z: number): GalaxyRegion | null {
  const r3 = Math.hypot(x, y, z);
  if (r3 > DARK_RADIUS) return null;
  const rFlat = Math.hypot(x, z);
  const byKey = (k: string): GalaxyRegion => REGIONS.find((rg) => rg.key === k)!;

  if (r3 < GALCENTER_RADIUS) return byKey('galcenter');
  if (rFlat < BULGE_RADIUS && Math.abs(y) < 3800) return byKey('bulge');

  // 旋臂：方位角落在臂跨度内、径向距臂心线最近且在盘面薄层内
  const theta = Math.atan2(z, x);
  let bestArm: GalaxyRegion | null = null;
  let bestDist = Infinity;
  for (const reg of REGIONS) {
    if (reg.kind !== 'arm' || !reg.arm) continue;
    const arm = reg.arm;
    if (Math.abs(y) > 1600) continue;
    const [thMin, thMax] = armThetaSpan(arm);
    // theta 是主值 (-π, π]，而臂跨度 [thMin, thMax] 以 phase 为基准可超过 2π（如外臂宽 354°、末端超过 540°），
    // 所以要按跨度反推所有可能落入区间的 2π 整数圈 k，而不是固定圈数上限。
    const kMin = Math.ceil((thMin - theta) / (Math.PI * 2));
    const kMax = Math.floor((thMax - theta) / (Math.PI * 2));
    let hit = false;
    for (let k = kMin; k <= kMax; k++) {
      const th = theta + k * Math.PI * 2;
      if (th < thMin || th > thMax) continue;
      const rArm = armRadiusAt(arm, th);
      const d = Math.abs(rFlat - rArm);
      if (d < arm.tolLy && d < bestDist) {
        bestDist = d;
        bestArm = reg;
        hit = true;
      }
    }
    // 端点圆帽：可见臂心线的两端以端点为圆心、tolLy 为半径收口。
    // 鼠标像素取整会让射线与盘面交点落在端点外几十光年，仅靠方位角区间检查会把端点上的一小段误判为银盘/银晕。
    if (!hit && Math.abs(y) <= 1600) {
      const capR = [arm.rMinLy, arm.rMaxLy];
      for (const rr of capR) {
        const th = armAzimuthAt(arm, rr);
        const ex = rr * Math.cos(th), ez = rr * Math.sin(th);
        const d = Math.hypot(x - ex, z - ez);
        if (d < arm.tolLy && d < bestDist) {
          bestDist = d;
          bestArm = reg;
        }
      }
    }
  }
  if (bestArm) return bestArm;

  if (rFlat < DISK_RADIUS && Math.abs(y) < 3500) return byKey('disk');
  if (r3 < HALO_RADIUS) return byKey('halo');
  return byKey('dark');
}

/** 悬浮判定（混合策略）：
 *  视线与银盘面相交且落在盘内 → 盘内区域（银心/核球/旋臂/银盘）；
 *  视线指向盘外天空 → 取前方 10 万光年处的 3D 点，返回银晕/暗物质晕。 */
export function regionForHover(
  cam: { x: number; y: number; z: number },
  fwd: { x: number; y: number; z: number },
): GalaxyRegion | null {
  if (Math.abs(fwd.y) > 1e-6) {
    const t = -cam.y / fwd.y;
    if (t > 0) {
      const hx = cam.x + fwd.x * t;
      const hz = cam.z + fwd.z * t;
      if (Math.hypot(hx, hz) < DISK_RADIUS + 3000) return regionAtPoint(hx, 0, hz);
    }
  }
  const len = Math.hypot(fwd.x, fwd.y, fwd.z) || 1;
  return regionAtPoint(
    cam.x + (fwd.x / len) * 100000,
    cam.y + (fwd.y / len) * 100000,
    cam.z + (fwd.z / len) * 100000,
  );
}

const reg = (
  key: string, name: string, nameEn: string,
  kind: GalaxyRegion['kind'], aid: number,
  type: string, facts: [string, string][], desc: string,
  extra: Partial<GalaxyRegion> = {},
): GalaxyRegion => ({ key, name, nameEn, kind, aid, clickable: true, type, facts, desc, ...extra });

const kly = (ly: number): string => (ly / 10000).toFixed(1);

export const REGIONS: GalaxyRegion[] = [
  reg('galcenter', '银心', 'Galactic Center', 'center', 8,
    '银河系引力中心',
    [['天体', '超大质量黑洞人马座 A*（约 430 万倍太阳质量）'], ['距太阳', '约 2.66 万光年'], ['特征', '恒星密度极高']],
    '银河系的中心区域，存在一个超大质量黑洞（人马座 A*），恒星密度极高，是整个银河系的引力中心。',
    { notable: [
      {
        name: '人马座 A*', en: 'Sagittarius A*', look: 'blackhole', rgb: '255,178,108', detail: 'sagittarius-a.webp',
        desc: '银河系中心的超大质量黑洞，质量约为太阳的 430 万倍。2022 年事件视界望远镜（EHT）发布了它的首张直接影像：中央是被引力弯曲得"看不见"的暗影，周围环绕着炽热气体形成的明亮吸积光环。',
        facts: [['类型', '超大质量黑洞'], ['质量', '≈430 万倍太阳质量'], ['视界半径', '≈1200 万公里（0.08 AU）'], ['距太阳', '≈2.67 万光年']],
      },
      {
        name: 'S2', en: 'S2 Star', look: 'spike', rgb: '190,212,255', detail: 's2-orbit.webp',
        desc: '光谱研究将 S2 归类为 B0–2.5 V 早期 B 型主序星，因此模型以冷白蓝色高温光球呈现；现有参考图画的是恒星轨道，不能作为 S2 表面颜色的观测依据。它以约 16 年周期沿极端椭圆轨道绕人马座 A* 运行，2018 年近心点速度约 7650 km/s（接近光速的 2.6%），其引力红移为广义相对论提供了经典检验。',
        facts: [['类型', '早期 B 型主序星（B0–2.5 V）'], ['轨道周期', '≈16.05 年'], ['近心点距离', '≈120 AU'], ['掠近速度', '≈7650 km/s']],
      },
    ] },
  ),
  reg('bulge', '核球', 'Galactic Bulge', 'bulge', 8,
    '椭球形老年恒星聚集区',
    [['形态', '围绕银心的椭球形结构'], ['颜色', '黄红色调，以老年恒星为主'], ['半径', '约 1 万光年']],
    '围绕银心的椭球形区域，由大量老年恒星组成，呈黄红色调，是银河系最古老的恒星聚集区之一。',
    { notable: [
      {
        name: '红巨星（代表）', en: 'RGB Star', look: 'giant', rgb: '255,174,130', detail: 'red-giant-mira.webp',
        desc: '核球中以红巨星为代表的老年恒星：核心的氢早已耗尽，外层膨胀至原先的数十倍，表面温度降至 3000~4000K 而呈现橙红色。它们记录着银河系早期化学演化的历史。',
        facts: [['演化阶段', '红巨星分支（氢壳层燃烧）'], ['表面温度', '3000~4000 K'], ['半径', '数倍~数百倍太阳半径'], ['年龄', '＞100 亿年']],
      },
      {
        name: '天琴座 RR 型变星', en: 'RR Lyrae Variable', look: 'soft', rgb: '245,239,224', detail: 'rr-lyrae.webp', pulse: true,
        desc: 'RR Lyrae 星是古老水平分支上的 A/F 型脉动变星，周期通常为 0.2~1 天。恒星半径、亮度和表面温度随周期变化，因此颜色会在暖白与较冷的蓝白之间轻微摆动；它们也是测量球状星团与银晕距离的经典"标准烛光"。',
        facts: [['类型', '水平分支 A/F 型脉动星'], ['脉动周期', '0.2~1 天'], ['光变幅度', '0.3~2 星等'], ['星族', '古老的贫金属星族 II']],
      },
    ] },
  ),
  reg('disk', '银盘', 'Galactic Disk', 'disk', 6,
    '银河系主体扁平结构',
    [['直径', '约 10 万光年'], ['特征', '大部分恒星、气体和尘埃分布于此'], ['太阳位置', '位于银盘内（猎户臂上）']],
    '银河系的主体扁平结构，直径约 10 万光年，大部分恒星、气体和尘埃都分布在此，太阳系就位于银盘内。',
    { notable: [
      {
        name: '太阳', en: 'The Sun', look: 'sun', rgb: '255,205,110', detail: 'sun-sdo.webp',
        desc: '我们的母星：一颗 G2V 黄矮星，占据太阳系总质量的 99.86%。核心以每秒约 6 亿吨的速率把氢聚变为氦，已稳定燃烧 46 亿年，正处于恒星生涯的壮年。',
        facts: [['光谱型', 'G2V'], ['直径', '139.2 万公里'], ['表面温度', '≈5500 ℃'], ['年龄', '≈46 亿年']],
      },
      {
        name: '天狼星', en: 'Sirius', look: 'spike', rgb: '224,235,255', detail: 'sirius-canis-major.webp',
        desc: '全天最亮的恒星（视星等 -1.46），距太阳仅 8.6 光年。它还有一颗白矮星伴星"天狼 B"——历史上第一颗被确认的白矮星，质量与太阳相当却只有地球大小。',
        facts: [['光谱型', 'A1V'], ['距离', '8.6 光年'], ['质量', '≈2.1 倍太阳质量'], ['伴星', '天狼 B（白矮星）']],
      },
      {
        name: '南门二', en: 'Alpha Centauri', look: 'binary', rgb: '255,244,222', detail: 'alpha-centauri.webp',
        desc: '距太阳最近的恒星系统（4.37 光年）：类太阳的 A 星与橙色 K 型 B 星互绕，红矮星比邻星以数十万年为周期远远环行——它还拥有一颗位于宜居带的行星比邻星 b。',
        facts: [['距离', '4.37 光年'], ['成员', 'A 星 / B 星 / 比邻星'], ['比邻星距离', '4.24 光年'], ['行星', '比邻星 b（宜居带内）']],
      },
      {
        name: '织女星', en: 'Vega', look: 'spike', rgb: '226,236,255', detail: 'vega.webp',
        desc: '北天第五亮星（A0V），自转很快，赤道因此略微鼓起。它曾是早期测光系统的零等标准星，也是首个被拍到碎屑盘的恒星；碎屑盘艺术图显示的是周围尘埃，恒星光球本身仍按近白、微蓝呈现。',
        facts: [['光谱型', 'A0V'], ['距离', '25 光年'], ['质量', '≈2.1 倍太阳质量'], ['自转周期', '≈0.73 天']],
      },
      {
        name: '大角星', en: 'Arcturus', look: 'soft', rgb: '255,198,148', detail: 'arcturus-mira.webp',
        desc: '北天夜空最亮的恒星之一（视星等 -0.05），一颗已完成核心氢燃烧的 K 型橙黄巨星。它的有效温度约 4300 K、半径约为太阳的 25 倍，并以每秒约 122 公里的速度穿行于银河系盘中。',
        facts: [['光谱型', 'K1.5III'], ['有效温度', '≈4300 K'], ['半径', '≈25 倍太阳半径'], ['视星等', '-0.05']],
      },
      {
        name: '造父变星', en: 'Cepheid Variable', look: 'soft', rgb: '255,226,190', detail: 'cepheid-rs-pup.webp', pulse: true,
        desc: '以造父一为原型的经典造父变星，是半径与光度都周期变化的黄白色超巨星。温度和颜色随脉动相位轻微改变，亮度则呈现上升较快、回落较慢的光变曲线；周期—光度关系让它们成为测量星系距离的量天尺。',
        facts: [['原型', '仙王座 δ（造父一）'], ['脉动周期', '数日至数十日'], ['颜色', '黄白至白色，随相位变化'], ['用途', '星系测距的标准烛光']],
      },
    ] },
  ),
  reg('arm-perseus', '英仙臂', 'Perseus Arm', 'arm', 4,
    '外侧主臂',
    [['径向范围', `约 ${kly(8000)} ~ ${kly(53000)} 光年`], ['包含天体', 'W3/W4/W5 恒星形成区、英仙双星团、心脏与灵魂星云']],
    '英仙臂是银河系的外侧主臂之一，聚集着大量年轻星团与分子云，北天冬季银河最亮的一段即来自它的方向。',
    { arm: MW_ARMS.find((a) => a.key === 'perseus'),
      notable: [
        {
          name: '造父四', en: 'Garnet Star', look: 'giant', rgb: '255,110,90', detail: 'garnet-star.webp', at: 0.12,
          desc: '仙王座中的红超巨星，赫歇尔形容它像一颗"深红色的石榴石"，因此得名。它的半径超过太阳的 1000 倍，是肉眼可见的最大恒星之一，已走到恒星生命的末期。',
          facts: [['光谱型', 'M2Ia'], ['距离', '≈3000 光年'], ['半径', '≈1300 倍太阳半径'], ['视星等', '≈4.0（变星）']],
        },
        {
          name: '英仙座双星团', en: 'Double Cluster', look: 'cluster', rgb: '200,215,255', detail: 'double-cluster.webp', at: 0.18,
          desc: 'NGC 869 与 NGC 884 这对相邻的疏散星团，距离约 7500 光年，是英仙臂里最著名的恒星摇篮。两团各聚集了数百颗年轻的蓝超巨星，用双筒望远镜就能同时看到。',
          facts: [['编号', 'NGC 869 / NGC 884'], ['距离', '≈7500 光年'], ['年龄', '≈1300 万年'], ['成员', '各数百颗年轻恒星']],
        },
        {
          name: '心脏星云', en: 'Heart Nebula', look: 'nebula', rgb: '255,140,170', detail: 'heart-nebula.webp', at: 0.30,
          desc: '仙后座方向的大片电离氢区，距离约 7500 光年，位于英仙臂。星云中心嵌着疏散星团 Melotte 15，几颗质量约 50 倍太阳的恒星正用星风把气体吹出空腔。',
          facts: [['编号', 'IC 1805'], ['距离', '≈7500 光年'], ['嵌入星团', 'Melotte 15'], ['类型', '发射星云 · H II 区']],
        },
        {
          name: '天船三', en: 'Mirfak', look: 'soft', rgb: '255,240,210', detail: 'mirfak-perseus.webp', at: 0.4,
          desc: '英仙座最亮恒星（视星等 1.79），F5 型黄白超巨星，也是著名疏散星团"α 英仙团"的最亮成员，距太阳约 510 光年。',
          facts: [['光谱型', 'F5Ib'], ['距离', '≈510 光年'], ['视星等', '1.79'], ['归属', 'α Per 疏散星团']],
        },
        {
          name: '灵魂星云', en: 'Soul Nebula', look: 'nebula', rgb: '255,150,180', detail: 'soul-nebula.webp', at: 0.50,
          desc: '与心脏星云相邻的另一个大质量恒星形成区，距离同样约 7500 光年。星云中分布着被新生恒星吹开的空腔和柱状尘埃，显示着活跃的恒星诞生过程。',
          facts: [['编号', 'IC 1848'], ['距离', '≈7500 光年'], ['类型', '发射星云'], ['特点', '恒星形成区']],
        },
        {
          name: '蟹状星云', en: 'Crab Nebula', look: 'shell', rgb: '255,190,150', detail: 'crab.webp', at: 0.55,
          desc: '公元 1054 年的一颗超新星被中国史书记为"客星"，白天都看得见；它留下的遗迹就是蟹状星云。中心是一颗每秒自转约 30 圈的中子星，驱动着整团由相对论性电子点亮的发光气体。',
          facts: [['编号', 'M1 / NGC 1952'], ['距离', '≈6500 光年'], ['爆发年份', '公元 1054 年'], ['中心', '蟹状星云脉冲星（30 Hz）']],
        },
        {
          name: '大陵五', en: 'Algol', look: 'binary', rgb: '215,228,255', detail: 'algol.webp', at: 0.62,
          desc: '阿拉伯人称之为"魔星"（Ras al-Ghul）：每 2.87 天被伴星掩食一次，亮度规律地从 2.1 等降至 3.4 等，肉眼可见，是最经典的食双星案例。',
          facts: [['类型', '食双星（B8V + K 型）'], ['距离', '≈93 光年'], ['掩食周期', '2.87 天'], ['视星等', '2.1 ↔ 3.4']],
        },
      ] },
  ),
  reg('arm-sagittarius', '人马臂', 'Sagittarius Arm', 'arm', 2,
    '内侧主臂',
    [['径向范围', `约 ${kly(8000)} ~ ${kly(50000)} 光年`], ['包含天体', '礁湖星云 M8、鹰星云 M16、船底座大星云 NGC 3372']],
    '人马臂是银河系的主臂之一，相位介于两条主臂之间，朝银心方向望去最醒目，夏季夜空中的银河亮块多来自这一方向。',
    { arm: MW_ARMS.find((a) => a.key === 'sagittarius'),
      notable: [
        {
          name: '礁湖星云', en: 'Lagoon Nebula', look: 'nebula', rgb: '255,130,165', detail: 'lagoon-nebula.webp', at: 0.05,
          desc: '位于人马臂的巨大发射星云，距离约 4100 光年，中心区域嵌着年轻疏散星团 NGC 6530。可见光与红外观测显示其云气被蜿蜒暗尘埃带穿过；模型以不规则发射区、显著尘带和紧凑成员星群表现这组结构，参考图是 Spitzer 红外伪彩而非本色。',
          facts: [['编号', 'M8 / NGC 6523'], ['距离', '≈4100 光年'], ['类型', '发射星云'], ['嵌入星团', 'NGC 6530']],
        },
        {
          name: '三叶星云', en: 'Trifid Nebula', look: 'nebula', rgb: '255,150,180', detail: 'trifid-nebula.webp', at: 0.25,
          desc: '距离约 5400 光年的复合星云，包含电离气体、反射星云和冷暗尘埃。三条主要尘埃脊从中心区域向外分叉，形成三叶轮廓；模型将这三条遮光脊、中心年轻恒星和蓝色反射区分开呈现。所附 NASA 图融合可见光与红外波段，综合色不是单一可见光本色。',
          facts: [['编号', 'M20 / NGC 6514'], ['距离', '≈5400 光年'], ['类型', '发射 + 反射星云'], ['特征', '三条分叉暗尘埃带']],
        },
        {
          name: '鹰星云', en: 'Eagle Nebula', look: 'nebula', rgb: '255,170,150', detail: 'eagle-nebula.webp', at: 0.68,
          desc: '距离约 5700 光年的恒星形成区。年轻大质量恒星的辐射与星风雕刻出创生之柱：几根高耸的冷气体和尘埃柱，其受照边缘发亮、内部遮蔽可见；模型以三根不等高的柱体、亮边和嵌入成员星表现这种轮廓。哈勃窄带合成图用于结构参照，不作本色校准。',
          facts: [['编号', 'M16 / NGC 6611'], ['距离', '≈5700 光年'], ['标志', '"创生之柱"'], ['类型', '发射星云 · 疏散星团']],
        },
        {
          name: '箕宿二', en: 'Kaus Borealis', look: 'soft', rgb: '255,185,125', detail: 'kaus-borealis.webp', at: 0.55,
          desc: '距离太阳约 78 光年的 K 型橙色巨星，标记人马座"茶壶"壶盖的位置。当前参考图是 Spitzer 拍摄的人马臂恒星形成环境，并非这颗星的光球；模型外观按 K1III 光谱型使用平滑、偏暖的光球表现。',
          facts: [['光谱型', 'K1III'], ['距离', '≈78 光年'], ['视星等', '2.81'], ['位置', '"茶壶"壶盖']],
        },
        {
          name: '海山二', en: 'Eta Carinae', look: 'shell', rgb: '255,160,120', detail: 'eta-carinae.webp', at: 0.88,
          desc: '船底座大星云中的高光度蓝变星，1840 年代大爆发抛出的物质形成围绕双星系统的 Homunculus 星云。模型以中间收窄、两端鼓出的双极瓣和热双星核心表现该结构；哈勃参考影像呈现的是星体与星云，不能用来给单颗光球定色。',
          facts: [['类型', '高光度蓝变星（LBV）'], ['距离', '≈7500 光年'], ['质量', '≈100 倍太阳质量'], ['光度', '≈500 万倍太阳']],
        },
        {
          name: '斗宿四', en: 'Nunki', look: 'spike', rgb: '168,198,255', detail: 'nunki.webp', at: 0.40,
          desc: '人马座第二亮星，光谱型 B2.5 III，位于"茶壶"星群壶柄转折处，距太阳约 228 光年。现有 VISTA 配图是银河系中心方向的宽视场巡天拼图，未分辨这颗恒星；模型按其光谱型表现为蓝白色平滑光球。',
          facts: [['光谱型', 'B2.5III'], ['距离', '≈228 光年'], ['视星等', '2.05'], ['位置', '"茶壶"壶柄转折处']],
        },
      ] },
  ),
  reg('arm-scutum', '盾牌-半人马臂', 'Scutum-Centaurus Arm', 'arm', 0,
    '靠近银心的主臂',
    [['径向范围', `约 ${kly(8000)} ~ ${kly(53000)} 光年`], ['特征', '银河系两大主臂之一，富含大质量恒星形成区'], ['包含天体', '红超巨星团 RSGC1、宝石盒星团 NGC 4755']],
    '盾牌-半人马臂是银河系最壮观的两大主臂之一，从银心附近出发向盘面外缘缠绕扫出，藏在银心方向的尘埃带之后，主要在红外与射电波段被描绘。',
    { arm: MW_ARMS.find((a) => a.key === 'scutum'),
      notable: [
        {
          name: '盾牌座 δ', en: 'Delta Scuti', look: 'soft', rgb: '255,240,210', detail: 'delta-scuti.webp', at: 0.40, pulse: true,
          desc: '盾牌座 δ 型脉动变星的原型，是一颗 F 型亚巨星，主脉动周期约 4.65 小时，并有多重脉动模态。模型以暖白色平滑光球和低幅度、短周期的整体起伏表现它；所附 ESO 图实际是 M11 星团，不是这颗星的表面照片。',
          facts: [['光谱型', 'F2III-IV'], ['距离', '≈202 光年'], ['脉动周期', '≈0.194 天（4.65 小时）'], ['视星等', '4.6~4.8']],
        },
        {
          name: '盾牌座 UY', en: 'UY Scuti', look: 'giant', rgb: '255,120,85', detail: 'uy-scuti.webp', at: 0.50,
          desc: '盾牌座方向的冷红特超巨星，光谱型约 M4。其距离和半径估计受消光、距离尺度及大气模型影响，文献中的巨大半径不宜当作精确排名；模型以较宽、低对比度的红橙色对流斑块呈现扩展表面。现有图为通用红巨星艺术构想，并非 UY Scuti 的实测影像。',
          facts: [['光谱型', '约 M4Ia'], ['距离估计', '约 5000 光年量级（有不确定性）'], ['半径估计', '约 1700 倍太阳半径量级（模型依赖）'], ['视星等', '约 9 等（变星）']],
        },
        {
          name: '沃尔夫-拉叶星', en: 'Wolf-Rayet Star', look: 'shell', rgb: '205,165,255', detail: 'wr124.webp', at: 0.58,
          desc: 'WR 124 是一颗沃尔夫-拉叶星，周围包裹着由强烈星风和先前喷出物形成的 M1-67 星云。观测显示其壳层不均匀、团块明显，恒星运动方向前方还可见弓形激波；模型用不均匀的体积尘埃表现喷出物，并在迎风侧叠加断续、低亮度的弓形前缘。参考图是星体与星云的多滤镜综合色，不代表恒星光球本色。',
          facts: [['表面温度', '30000~200000 K'], ['起源', '＞25 倍太阳质量的大质量星'], ['质量损失', '≈10⁻⁵ 倍太阳质量/年'], ['数量', '银河系已确认约 600 余颗']],
        },
        {
          name: '红超巨星团 RSGC1', en: 'RSGC1', look: 'cluster', rgb: '255,150,120', detail: 'rsgc1.webp', at: 0.65,
          desc: 'RSGC1 是银河系内侧的致密年轻星团，研究中辨认出约十余颗红超巨星成员。模型用紧凑星群为主体，并用少数醒目的红色成员提示其类别；现有 NASA 参考图实际为五合星团，因此不用于 RSGC1 的颜色或成员分布校准。',
          facts: [['类型', '年轻疏散星团'], ['距离', '约 2.2 万光年'], ['红超巨星', '约 14 颗（研究样本估计）'], ['发现', '2006 年']],
        },
        {
          name: '宝石盒星团', en: 'Jewel Box', look: 'cluster', rgb: '185,210,255', detail: 'jewel-box.webp', at: 0.72,
          desc: '南十字座 κ 星周围的疏散星团 NGC 4755，距离约 6400 光年。一颗明亮的红超巨星与众多蓝白色超巨星挤在一小片天区里，色彩对比强烈，因此得名"宝石盒"。',
          facts: [['编号', 'NGC 4755（κ Cru）'], ['距离', '≈6400 光年'], ['成员', '约 100 颗恒星'], ['年龄', '≈1600 万年']],
        },
        {
          name: '史蒂芬森 2-18', en: 'Stephenson 2-18', look: 'giant', rgb: '255,115,90', detail: 'stephenson-2-18.webp', at: 0.80,
          desc: '位于盾牌座方向、与史蒂芬森 2 星团相关联的晚型红超巨星。其极端半径是由距离和恒星大气模型推算，仍有显著不确定性；模型突出其冷红色、宽缓且低反差的对流表面。所附 ALMA 毫米波目标是同星团的另一颗红超巨星 DFK 52，不能视为本星的直接影像。',
          facts: [['光谱型', '约 M6'], ['距离估计', '约 1.9 万光年'], ['半径估计', '约 2000 倍太阳半径量级（模型依赖）'], ['所属', '史蒂芬森 2 星团']],
        },
      ] },
  ),
  reg('arm-outer', '外臂', 'Outer Arm', 'arm', 1,
    '靠外侧的次臂',
    [['径向范围', `约 ${kly(9000)} ~ ${kly(53000)} 光年`], ['特征', '靠外缘缠绕的次臂结构'], ['包含天体', '电离氢区、分子云与年轻疏散星团']],
    '外臂是银河系靠外侧的次臂，沿盘面外缘缠绕分布，在反银心方向被射电观测描绘。它远离太阳、被盘面尘埃遮挡，主要靠射电与红外巡天来认识，这里列出的是它的代表性天体。',
    { arm: MW_ARMS.find((a) => a.key === 'outer'),
      notable: [
        {
          name: '外臂 H II 区', en: 'Outer Arm H II Region', look: 'nebula', rgb: '255,150,180', detail: 'outer-arm-hii.webp', at: 0.30,
          desc: '外臂中的电离氢区由年轻大质量恒星的紫外辐射维持，沿发射气体边缘可见较亮的电离前沿。模型表现为空腔与不均匀发射边缘，并嵌入少量年轻恒星；Gum 15 仅用于同类 H II 区形态参照，不是本条目标的观测图。',
          facts: [['类型', '电离氢区（H II 区）'], ['典型气体温度', '约 1 万 K'], ['常用示踪', 'Hα、射电复合线'], ['结构', '电离气体与边缘云层']],
        },
        {
          name: '外臂分子云', en: 'Outer Arm Molecular Cloud', look: 'nebula', rgb: '150,180,255', detail: 'outer-arm-molecular-cloud.webp', at: 0.40,
          desc: '冷分子云以分子氢为主，常用一氧化碳射电谱线追踪；高密度团块可孕育原恒星。模型将其做成遮光的深色云体，并加入嵌入式原恒星和一对细窄双极外流作为恒星形成结构示意。参考图实际展示 HH 46/47，不是这片外臂云的照片。',
          facts: [['主要成分', '分子氢；常以 CO 示踪'], ['温度', '冷分子云通常为数十 K 量级'], ['观测', '射电分子谱线'], ['角色', '恒星形成原料库']],
        },
        {
          name: '外臂疏散星团', en: 'Outer Arm Open Cluster', look: 'cluster', rgb: '200,215,255', detail: 'outer-arm-open-cluster.webp', at: 0.50,
          desc: '外臂年轻疏散星团由同一恒星形成区诞生的成员组成，可结合视差和光谱用于描绘旋臂。模型呈现有空间层次的蓝白年轻成员；ESO 参考影像把 NGC 6193 星团与 NGC 6188 星云放在同一画面，仅作为环境示例，不代表本目标星团的成员构成。',
          facts: [['类型', '疏散星团'], ['成员', '由数十至数百颗可辨成员构成（依星团而异）'], ['年龄', '多为年轻恒星群，个体差异较大'], ['测距用途', '视差、光谱与星团成员分析']],
        },
        {
          name: '外臂造父变星', en: 'Outer Arm Cepheid', look: 'soft', rgb: '255,228,185', detail: 'outer-arm-cepheid.webp', at: 0.60, pulse: true,
          desc: '造父变星是有规律脉动的黄色超巨星，其亮度变化通常呈现较快增亮、较慢变暗的周期形态。模型用缓和的整体尺寸与亮度变化表现脉动；RS Puppis 参考图包含反射星云和光回波，不用于决定光球表面颜色。',
          facts: [['类型', '脉动变星'], ['周期', '数天至数十天（依恒星而异）'], ['测距', '周光关系'], ['模型表现', '周期性亮度与尺寸变化']],
        },
        {
          name: '外臂蓝超巨星', en: 'Outer Arm Blue Supergiant', look: 'spike', rgb: '170,200,255', detail: 'outer-arm-blue-supergiant.webp', at: 0.70,
          desc: 'O/B 型蓝超巨星温度高、光度大，短暂的演化阶段中可用紫外辐射激发邻近气体。模型以紧凑蓝白光球和细长辐射晕表现恒星本体。现有 NASA 图是 Westerlund 1 星团并含红超巨星 Wd1-26，并非蓝超巨星目标，故不参与配色。',
          facts: [['类型', 'O/B 型蓝超巨星'], ['特征', '高温、高光度的大质量恒星'], ['环境作用', '紫外辐射可电离周围气体'], ['演化', '短寿命的大质量恒星阶段']],
        },
      ] },
  ),
  reg('arm-local', '本地臂', 'Local Arm (Orion Spur)', 'arm', 3,
    '较小的旋臂（支臂）',
    [['径向范围', `约 ${kly(20500)} ~ ${kly(33500)} 光年`], ['太阳位置', '距银心 2.66 万光年，位于这条臂上'], ['包含天体', '猎户座大星云 M42、猎户分子云复合体、本地泡']],
    '本地臂（猎户臂）是较小的旋臂，太阳系就位于这条旋臂上。Reid 等 2019 年的视差测量表明它是一条结构清晰的独立小臂。',
    { arm: MW_ARMS.find((a) => a.key === 'local'), hasSun: true,
      notable: [
        {
          name: '参宿五', en: 'Bellatrix', look: 'spike', rgb: '190,210,255', detail: 'bellatrix.webp', at: 0.14,
          desc: '猎户座的蓝白色 B2 型巨星，与参宿四构成猎户座两肩之一，并属于猎户座 OB1 星协。当前参考图是包含该方向的夜空宽景，未解析恒星光球；模型按光谱型以平滑蓝白光球和短辐射尖线呈现。',
          facts: [['光谱型', 'B2III'], ['距离', '≈250 光年'], ['视星等', '1.64'], ['质量', '≈8.6 倍太阳质量']],
        },
        {
          name: '参宿四', en: 'Betelgeuse', look: 'giant', rgb: '255,115,85', detail: 'betelgeuse.webp', at: 0.35,
          desc: '猎户座左肩的 M 型红超巨星，亮度会在多个时间尺度上变化。模型以低反差、尺度较大的红橙对流斑块表现扩展光球；所附 ALMA 图是毫米波连续谱结构，不可直接当成可见光颜色图。',
          facts: [['光谱型', 'M1-2Ia'], ['距离', '≈640 光年'], ['半径', '≈764 倍太阳半径'], ['视星等', '0.0~1.6（变星）']],
        },
        {
          name: '参宿七', en: 'Rigel', look: 'spike', rgb: '158,190,255', detail: 'rigel.webp', at: 0.62,
          desc: '猎户座最亮的恒星，是一颗蓝白色 B8 超巨星，距离约 860 光年。参考图为猎户座宽视场夜空，并非参宿七解析影像；模型以其光谱型呈现平滑蓝白光球与受控的辐射尖线。',
          facts: [['光谱型', 'B8Ia'], ['距离', '≈860 光年'], ['质量', '≈21 倍太阳质量'], ['光度', '≈12 万倍太阳']],
        },
        {
          name: '猎户座腰带三星', en: "Orion's Belt", look: 'belt', rgb: '175,200,255', detail: 'orions-belt.webp', at: 0.75,
          desc: '参宿一（Alnitak）、参宿二（Alnilam）和参宿三（Mintaka）是三颗 O/B 型蓝白星，在地球天空中近乎排成一线，但距离并不相同。模型把它们作为三个可辨成员分别放置，并略微区分尺寸与色调；PIA13448 实际是猎户座火焰星云的 WISE 红外图，不是腰带三星照片。',
          facts: [['成员', '参宿一 / 参宿二 / 参宿三'], ['光谱型', 'O9.5B ~ B0'], ['距离', '≈1200 光年'], ['排布', '近乎等距一线']],
        },
        {
          name: '猎户座大星云', en: 'Orion Nebula', look: 'nebula', rgb: '255,160,190', detail: 'orion-nebula.webp', at: 0.86,
          desc: '距离约 1344 光年，是离地球最近的大质量恒星形成区之一。核心梯形星团的年轻大质量恒星电离周围氢气并吹出空腔，尘埃带和明亮气体共同形成复杂边缘；模型让梯形成员、空腔和不规则云气边界分别可辨。所附 NASA 图移除了恒星，只用于空腔形态参考。',
          facts: [['编号', 'M42 / NGC 1976'], ['距离', '≈1344 光年'], ['直径', '≈24 光年'], ['类型', '发射星云 · H II 区']],
        },
        {
          name: '参宿六', en: 'Saiph', look: 'spike', rgb: '170,195,255', detail: 'saiph.webp', at: 0.96,
          desc: '猎户座右下角的蓝超巨星，与参宿七遥相对望。参考影像是猎户座多波段红外环境图，并未解析参宿六；模型按 B0.5Ia 光谱型使用蓝白色平滑光球，不从红外综合色取色。',
          facts: [['光谱型', 'B0.5Ia'], ['距离', '≈650 光年'], ['视星等', '2.06'], ['质量', '≈15 倍太阳质量']],
        },
      ] },
  ),
  reg('halo', '银晕', 'Galactic Halo', 'halo', 9,
    '包围银盘的球状区域',
    [['形态', '包裹银盘的近球形晕'], ['成员', '约 150 多个球状星团与少量老年恒星'], ['密度', '物质密度很低']],
    '银晕包围着银盘，呈球状分布，散落着球状星团和少量古老的贫金属恒星，物质密度很低。',
    { clickable: false },
  ),
  reg('dark', '暗物质晕', 'Dark Matter Halo', 'dark', 10,
    '不可见的引力主宰',
    [['范围', '延伸至约 30 万光年以外'], ['质量', '占银河系总质量的大部分'], ['观测', '不可见，通过旋转曲线与引力透镜推断']],
    '暗物质晕是银河系最外层，不可见但通过引力效应推断存在，质量占银河系总质量的大部分。',
    { clickable: false },
  ),
];

/** 供总览页悬浮提示使用：给定 3D 点返回区域名（或 null） */
export const regionNameAt = (x: number, y: number, z: number): string | null =>
  regionAtPoint(x, y, z)?.name ?? null;
