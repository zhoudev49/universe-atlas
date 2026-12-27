/** 太阳系知识卡与主题导览的结构化内容；视图消费统一卡片，不把知识文案写进 DOM 逻辑。 */

import type { SolarViewKey } from '../astro/bodies';

export type KnowledgeActionId = 'set-warp' | 'toggle-scale';

export interface KnowledgeAction {
  id: KnowledgeActionId;
  label: string;
  hint: string;
  warp?: number;
}

export interface KnowledgeMetric {
  label: string;
  value: string;
  compare?: string;
}

export interface KnowledgeSection {
  title: string;
  body: string;
}

export interface GlossaryTerm {
  term: string;
  definition: string;
}

export interface KnowledgeSource {
  label: string;
  url: string;
}

export interface KnowledgeCard {
  id: string;
  title: string;
  subtitle: string;
  hook: string;
  summary: string;
  sections: KnowledgeSection[];
  metrics: KnowledgeMetric[];
  terms: GlossaryTerm[];
  sources: KnowledgeSource[];
  actions: KnowledgeAction[];
}

export interface SolarTourView {
  mode: 'focus' | 'overview';
  body: SolarViewKey | null;
  scale: 'visual' | 'true';
  warp: number;
}

export interface SolarTourStop {
  id: string;
  kicker: string;
  title: string;
  body: string;
  insight: string;
  view: SolarTourView;
  sources: KnowledgeSource[];
}

const NASA_FACT: KnowledgeSource = { label: 'NASA Planetary Fact Sheet', url: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/' };
const NASA_SOLAR: KnowledgeSource = { label: 'NASA Solar System', url: 'https://science.nasa.gov/solar-system/' };
const NASA_SUN: KnowledgeSource = { label: 'NASA Sun', url: 'https://science.nasa.gov/sun/' };
const NASA_MOON: KnowledgeSource = { label: 'NASA Moon', url: 'https://science.nasa.gov/moon/' };
const NASA_EARTH: KnowledgeSource = { label: 'NASA Earth', url: 'https://science.nasa.gov/earth/' };
const NASA_PLUTO: KnowledgeSource = { label: 'NASA Pluto', url: 'https://science.nasa.gov/dwarf-planets/pluto/' };
const IAU: KnowledgeSource = { label: 'IAU', url: 'https://www.iau.org/' };

export const SOLAR_KNOWLEDGE: Record<SolarViewKey, KnowledgeCard> = {
  sun: {
    id: 'sun',
    title: '太阳',
    subtitle: 'Sun · G2V 主序星',
    hook: '太阳占据了整个太阳系 99.86% 的质量。',
    summary: '一颗 G2V 型黄矮星，占太阳系总质量的 99.86%，核心温度约 1500 万开。',
    sections: [
      { title: '光从哪里来', body: '核心把氢聚变成氦，释放的能量穿过辐射层与对流层，最终从光球面发出。我们看到的可见光，主要来自约 5500℃ 的光球。' },
      { title: '为什么边缘更暗', body: '视线斜穿光球边缘时，只能看到更高、更冷的层，所以中心明亮、临边偏橙。表面的细小明暗颗粒，是正在沸腾的对流胞。' },
    ],
    metrics: [
      { label: '质量占太阳系', value: '99.86%', compare: '其余天体合计不足 0.14%' },
      { label: '表面温度', value: '约 5,500 ℃', compare: '核心约 1,500 万 K' },
      { label: '直径', value: '约 139.2 万 km', compare: '约可装下 130 万个地球' },
      { label: '年龄', value: '约 46 亿年', compare: '主序阶段还剩约 50 亿年' },
    ],
    terms: [
      { term: '光球层', definition: '太阳大气最内层，也是可见光主要射出的表面。我们通常说的太阳“表面”就是这里。' },
      { term: '临边暗化', definition: '日面中心比边缘更亮的现象。原因是边缘视线穿过的气体更斜、更冷。' },
      { term: '核聚变', definition: '较轻的原子核结合成较重的原子核并释放能量。太阳核心每秒把约 6 亿吨氢聚变成氦。' },
    ],
    sources: [NASA_SUN, NASA_FACT],
    actions: [{ id: 'set-warp', warp: 604800, label: '调到 1 秒 = 1 周，看太阳自转', hint: '太阳赤道自转一圈约 25.4 天。' }],
  },
  moon: {
    id: 'moon',
    title: '月球',
    subtitle: 'Moon · 地球的天然卫星',
    hook: '我们总看到月球的同一面，但它并不是不转。',
    summary: '地球唯一的天然卫星。潮汐锁定让它始终以同一面朝向地球，并长期稳定地球的自转轴与潮汐。',
    sections: [
      { title: '同一面的秘密', body: '月球自转周期与公转周期同为约 27.32 天。它每绕地球一圈，也恰好自转一圈，因此同一面始终朝向地球。这叫作潮汐锁定。' },
      { title: '远侧不是“暗面”', body: '背向地球的一面在新月前后同样会被太阳照亮，只是我们从地球看不到。月球引力还牵引海洋形成潮汐，并帮助稳定地球自转轴。' },
    ],
    metrics: [
      { label: '平均距地', value: '384,400 km', compare: '约能排下 30 个地球直径' },
      { label: '直径', value: '3,479 km', compare: '约地球直径的 27%' },
      { label: '公转与自转', value: '27.32 天', compare: '同步自转，潮汐锁定' },
      { label: '表面重力', value: '1.62 m/s²', compare: '约地球的六分之一' },
    ],
    terms: [
      { term: '潮汐锁定', definition: '卫星的自转周期与公转周期相同，因而总以同一面朝向行星。太阳系中许多大卫星都处于这种状态。' },
      { term: '远侧', definition: '始终背向地球的那一面。它并非永远黑暗，只是从地球看不到，直到探测器绕到月球背后才被完整拍摄。' },
      { term: '大碰撞起源', definition: '主流理论认为，约 45 亿年前一颗火星大小的天体撞击早期地球，抛出的碎片逐渐聚合成了月球。' },
    ],
    sources: [NASA_MOON, NASA_FACT],
    actions: [{ id: 'set-warp', warp: 604800, label: '调到 1 秒 = 1 周，看月球绕地球', hint: '观察它绕地球运动时，是否始终同一面朝向地球。' }],
  },
  mercury: {
    id: 'mercury',
    title: '水星',
    subtitle: 'Mercury · 最内侧的行星',
    hook: '水星自转一圈要 58.6 个地球日，公转一圈却只要 88 天。',
    summary: '距离太阳最近的行星，表面温差超过 600℃，没有实质性大气层。',
    sections: [
      { title: '缓慢自转与轨道共振', body: '水星每自转三圈，恰好绕太阳两圈，这叫 3:2 自转轨道共振。结果是一个太阳日长达约 176 个地球日，比它的一年还长。' },
      { title: '没有大气保温的世界', body: '几乎没有大气保存热量，向阳面可超过 430℃，背阳面可降到约 −180℃。表面布满撞击坑，外观与月球相似。' },
    ],
    metrics: [
      { label: '直径', value: '4,879 km', compare: '约地球的 0.38 倍' },
      { label: '公转周期', value: '88 天', compare: '太阳系最短的一年' },
      { label: '自转周期', value: '58.6 天', compare: '一个太阳日约 176 天' },
      { label: '表面温差', value: '超过 600 ℃', compare: '几乎没有大气保温' },
    ],
    terms: [
      { term: '自转轨道共振', definition: '自转与公转周期成简单整数比的现象。水星的自转与公转呈 3:2 共振，使它的太阳日被显著拉长。' },
      { term: '太阳日', definition: '太阳连续两次升到同一经线上空所需的时间。水星的一个太阳日约等于 176 个地球日。' },
    ],
    sources: [NASA_FACT, NASA_SOLAR],
    actions: [{ id: 'set-warp', warp: 604800, label: '调到 1 秒 = 1 周，看水星自转与公转', hint: '水星绕日一圈约 88 天，自转一圈约 58.6 天。' }],
  },
  venus: {
    id: 'venus',
    title: '金星',
    subtitle: 'Venus · 被云层包裹的岩石行星',
    hook: '金星自转一圈要 243 个地球日，比它的一年还长。',
    summary: '被浓硫酸云包裹的炽热世界，温室效应使表面温度高达 465℃，自转方向与众不同（逆行）。',
    sections: [
      { title: '失控的温室效应', body: '浓密的二氧化碳大气产生极强温室效应，使地表保持在约 465℃。地表气压约为地球的 92 倍，硫酸云把整颗行星裹得严严实实。' },
      { title: '倒着转的慢行星', body: '金星自转一圈约 243 个地球日，比 225 天的一年还长，而且方向与大多数行星相反。站在金星上，会看到太阳从西边升起。' },
    ],
    metrics: [
      { label: '表面温度', value: '约 465 ℃', compare: '比水星向阳面还热' },
      { label: '地表气压', value: '约 92 倍地球', compare: '相当于地球水下约 900 米' },
      { label: '公转周期', value: '225 天', compare: '自转一圈却要 243 天' },
      { label: '自转方向', value: '逆行', compare: '太阳从西边升起' },
    ],
    terms: [
      { term: '温室效应', definition: '大气中的气体吸收地表放出的红外辐射，并把部分能量返还地表，使表面更暖。' },
      { term: '失控温室效应', definition: '温室效应强到让海洋完全蒸发，水汽等气体进一步加剧升温。金星被视为这一过程的典型例子。' },
      { term: '逆行自转', definition: '自转方向与绕太阳公转方向相反。金星和天王星都呈逆行自转。' },
    ],
    sources: [NASA_FACT, NASA_SOLAR],
    actions: [{ id: 'set-warp', warp: 2592000, label: '调到 1 秒 = 1 月，看金星逆向自转', hint: '金星自转一圈约 243 天，是太阳系中最慢的大行星自转。' }],
  },
  earth: {
    id: 'earth',
    title: '地球',
    subtitle: 'Earth · 目前唯一已知有生命的世界',
    hook: '这颗蓝色星球是目前人类已知唯一孕育生命的世界。',
    summary: '目前已知唯一孕育生命的世界。71% 的表面被液态水覆盖。',
    sections: [
      { title: '液态水与海洋', body: '海洋覆盖约 71% 的表面，液态水在适宜的温度和气压下长期存在。海洋与大气共同搬运热量，调节全球气候。' },
      { title: '倾斜的自转轴', body: '地轴相对轨道面倾斜约 23.44°，造成四季变化。全球磁场把带电的太阳风粒子导向两极，保护大气层和地表生命。' },
    ],
    metrics: [
      { label: '海洋覆盖', value: '约 71%', compare: '液态水是生命的重要溶剂' },
      { label: '平均日地距离', value: '1 AU', compare: '约 1.496 亿 km，阳光走 8 分 20 秒' },
      { label: '轴倾角', value: '23.44°', compare: '形成四季的直接原因' },
      { label: '已知卫星', value: '1 颗', compare: '月球稳定着地球的自转轴' },
    ],
    terms: [
      { term: '天文单位', definition: '地球到太阳的平均距离，记作 AU，约 1.496 亿公里。它是描述太阳系内距离的常用尺子。' },
      { term: '轴倾角', definition: '行星自转轴与轨道面法线方向的夹角。倾角越大，季节变化通常越明显。' },
      { term: '磁层', definition: '行星磁场在太阳风作用下形成的外围区域。它能偏转带电粒子，减少大气被剥离。' },
    ],
    sources: [NASA_EARTH, NASA_FACT],
    actions: [{ id: 'toggle-scale', label: '切到真实比例，看看地球有多小', hint: '真实比例下行星会缩成几粒尘埃，太空显得格外空旷。' }],
  },
  mars: {
    id: 'mars',
    title: '火星',
    subtitle: 'Mars · 红色沙漠世界',
    hook: '火星拥有太阳系已知最高的火山。',
    summary: '红色沙漠世界，拥有太阳系最高的火山（奥林帕斯山，21 km）与最大的峡谷。',
    sections: [
      { title: '巨人的地形', body: '奥林帕斯山高约 21 km，约为珠穆朗玛峰的两倍多。水手号峡谷绵延超过 4000 km，横跨火星赤道附近。' },
      { title: '稀薄的大气与红色尘土', body: '大气以二氧化碳为主，地表气压只有地球的约 0.6%。氧化铁尘埃赋予它红色外观，强尘暴有时可持续数周覆盖整颗行星。' },
    ],
    metrics: [
      { label: '奥林帕斯山', value: '高约 21 km', compare: '约为珠峰的 2.4 倍' },
      { label: '水手号峡谷', value: '长约 4,000 km', compare: '几乎横跨美国本土的东西宽度' },
      { label: '地表气压', value: '约地球的 0.6%', compare: '液态水在表面难以长期稳定存在' },
      { label: '公转周期', value: '687 天', compare: '约 1.88 个地球年' },
    ],
    terms: [
      { term: '奥林帕斯山', definition: '火星上的盾状火山，也是太阳系已知最高的火山。它的坡度很缓，底部直径约 600 公里。' },
      { term: '水手号峡谷', definition: '火星赤道附近的大型峡谷系统，由多段峡谷组成，总长度超过 4000 公里。' },
      { term: '尘暴', definition: '被强风卷起的大量细微尘埃。火星尘暴可由局地扩展到全球尺度。' },
    ],
    sources: [NASA_FACT, NASA_SOLAR],
    actions: [{ id: 'set-warp', warp: 3600, label: '调到 1 秒 = 1 小时，看火星自转', hint: '火星自转一圈约 24.6 小时，和地球的一天很接近。' }],
  },
  jupiter: {
    id: 'jupiter',
    title: '木星',
    subtitle: 'Jupiter · 太阳系最大的行星',
    hook: '木星的质量是其他七颗行星总和的 2.5 倍。',
    summary: '太阳系最大的行星，质量是其他七颗行星总和的 2.5 倍，大红斑风暴已持续数百年。',
    sections: [
      { title: '没有固体表面的巨行星', body: '木星主要由氢和氦组成，越往内部压力和温度越高，氢逐渐变成液态金属氢。我们看到的云带，是不同高度和温度的气流。' },
      { title: '大红斑与快速自转', body: '大红斑是一个持续数百年的巨型反气旋风暴，直径比地球还大。木星约 9.9 小时自转一圈，快速自转把整颗行星压成明显扁球。' },
    ],
    metrics: [
      { label: '质量', value: '317.8 个地球', compare: '约为其余七大行星总和的 2.5 倍' },
      { label: '自转周期', value: '约 9.9 小时', compare: '太阳系中自转最快的大行星' },
      { label: '已知卫星', value: '95 颗', compare: '木卫二冰壳下可能存在液态海洋' },
      { label: '大红斑', value: '比地球还大', compare: '持续数百年的反气旋风暴' },
    ],
    terms: [
      { term: '气态巨行星', definition: '主要由氢、氦等轻元素构成的大行星，没有明确的固体表面。木星和土星属于这一类。' },
      { term: '大红斑', definition: '木星南半球的大型反气旋风暴。它的颜色和大小会缓慢变化，但已被持续观测数百年。' },
      { term: '液态金属氢', definition: '在极高压下，氢分子解离并像金属一样导电。木星内部这一层产生了强大的行星磁场。' },
    ],
    sources: [NASA_FACT, NASA_SOLAR],
    actions: [{ id: 'set-warp', warp: 3600, label: '调到 1 秒 = 1 小时，看木星自转', hint: '木星约 9.9 小时自转一圈，是太阳系中自转最快的大行星。' }],
  },
  saturn: {
    id: 'saturn',
    title: '土星',
    subtitle: 'Saturn · 拥有最壮观环系的行星',
    hook: '土星的平均密度比水还低。',
    summary: '拥有太阳系最壮观的环系（宽约 28 万公里，厚度却只有数十米），平均密度比水还低。',
    sections: [
      { title: '环不是一整块冰', body: '环由无数水冰与岩石碎块组成，颗粒从尘埃到房屋大小。它们分布在很薄的盘面里，卡西尼缝等空隙主要被卫星的引力清理出来。' },
      { title: '密度最低的行星', body: '土星平均密度约 0.687 g/cm³，比液态水还低。它的自转轴倾斜约 26.7°，让环面和半球呈现周期性的受光变化。' },
    ],
    metrics: [
      { label: '平均密度', value: '0.687 g/cm³', compare: '低于水的 1 g/cm³' },
      { label: '环系跨度', value: '约 28 万 km', compare: '厚度相对直径极其微小' },
      { label: '自转周期', value: '约 10.7 小时', compare: '快速自转造成明显扁率' },
      { label: '已知卫星', value: '146 颗', compare: '土卫六拥有浓厚大气与液态烃湖' },
    ],
    terms: [
      { term: '卡西尼缝', definition: '土星 A 环中较宽的一条暗缝，由位于缝内的卫星引力清空附近颗粒而形成。' },
      { term: '冰环', definition: '由大量水冰颗粒组成的环。颗粒各自沿轨道运行，并不是连续的固体薄片。' },
      { term: '行星扁率', definition: '快速自转使赤道半径大于极半径。气态行星的扁率通常比岩石行星明显。' },
    ],
    sources: [NASA_FACT, NASA_SOLAR],
    actions: [{ id: 'set-warp', warp: 3600, label: '调到 1 秒 = 1 小时，看土星自转', hint: '土星约 10.7 小时自转一圈，环面也会随轴倾角改变受光。' }],
  },
  uranus: {
    id: 'uranus',
    title: '天王星',
    subtitle: 'Uranus · 躺着自转的冰巨星',
    hook: '天王星几乎是“躺着”自转的。',
    summary: '躺着自转的冰巨星（轴倾角 98°），甲烷大气赋予它青蓝色外观。',
    sections: [
      { title: '几乎躺倒的自转轴', body: '天王星自转轴相对轨道面法线倾斜约 98°，几乎躺在轨道面上滚动前进。最可能的原因是早期一次巨大撞击，极区因此经历约 42 年的极昼与极夜。' },
      { title: '甲烷与冰巨星', body: '大气中的甲烷吸收红光，把反射光染成青蓝色。内部含有水、氨和甲烷等“冰”物质，天文学家把这类行星称为冰巨星。' },
    ],
    metrics: [
      { label: '轴倾角', value: '97.77°', compare: '太阳系中最极端的轴倾角' },
      { label: '公转周期', value: '约 84 年', compare: '每个季节约持续 21 年' },
      { label: '自转周期', value: '约 17.2 小时', compare: '方向与公转相反，呈逆行' },
      { label: '已知卫星', value: '28 颗', compare: '主要卫星多以莎士比亚剧中人物命名' },
    ],
    terms: [
      { term: '冰巨星', definition: '以水、氨、甲烷等挥发性物质为主的行星。天王星和海王星属于冰巨星，与气态巨行星的木星和土星不同。' },
      { term: '极昼与极夜', definition: '在轴倾角很大的行星上，极区可能连续多年被太阳照亮或处于黑暗。天王星的极昼和极夜各约 42 年。' },
    ],
    sources: [NASA_FACT, NASA_SOLAR],
    actions: [{ id: 'set-warp', warp: 3600, label: '调到 1 秒 = 1 小时，看天王星侧躺自转', hint: '天王星自转一圈约 17.2 小时，自转轴几乎与轨道面平行。' }],
  },
  neptune: {
    id: 'neptune',
    title: '海王星',
    subtitle: 'Neptune · 最遥远的行星',
    hook: '海王星的风速可超过 2,000 km/h。',
    summary: '最遥远的行星，风速可达 2100 km/h，是先被数学计算预言、随后才被望远镜找到的行星。',
    sections: [
      { title: '太阳系最强的风', body: '海王星高层大气的风速可达约 2100 km/h，是太阳系已测得的最高风速。甲烷吸收红光，使它在望远镜中呈深蓝色。' },
      { title: '算出来的行星', body: '19 世纪，天文学家发现天王星轨道有细微异常，于是用引力定律推算未知行星的位置。1846 年，海王星在预测位置附近被发现。它的公转周期约 164.8 个地球年。' },
    ],
    metrics: [
      { label: '风速', value: '可达约 2,100 km/h', compare: '超过高速飞机的数倍' },
      { label: '公转周期', value: '约 164.8 年', compare: '1846 年发现，2011 年才走完第一圈' },
      { label: '平均日距', value: '约 30 AU', compare: '约 45 亿 km，阳光要走约 4 小时' },
      { label: '已知卫星', value: '16 颗', compare: '最大的海卫一沿逆行轨道运行' },
    ],
    terms: [
      { term: '视星等', definition: '从地球看到的恒星或行星亮度等级。数值越小越亮，因此明亮的行星视星等可以是负数。' },
      { term: '大黑斑', definition: '海王星大气中曾出现的大型暗色风暴，尺度可与地球相当。它会在数年尺度上生成和消散，不像木星大红斑那样持久。' },
    ],
    sources: [NASA_FACT, NASA_SOLAR],
    actions: [{ id: 'set-warp', warp: 3600, label: '调到 1 秒 = 1 小时，看海王星自转', hint: '海王星自转一圈约 16.1 小时，大气中的风暴移动得比自转还快。' }],
  },
  pluto: {
    id: 'pluto',
    title: '冥王星',
    subtitle: 'Pluto · 柯伊伯带矮行星',
    hook: '冥王星表面的氮冰平原，至今仍在缓慢对流。',
    summary: '柯伊伯带的矮行星，轨道偏心率和倾角都很大，1979–1999 年间曾比海王星更靠近太阳。',
    sections: [
      { title: '矮行星与柯伊伯带', body: '2006 年国际天文学联合会重新定义了行星，冥王星被归为矮行星。它位于海王星轨道之外布满冰质小天体的柯伊伯带。' },
      { title: '新视野号看见的世界', body: '2015 年新视野号飞越冥王星，发现了斯普特尼克平原等氮冰平原、高耸的水冰山脉与蓝色薄雾层。冥王星与最大卫星冥卫一互相潮汐锁定，像一对双星。' },
    ],
    metrics: [
      { label: '公转周期', value: '约 248 年', compare: '1930 年发现，至今仍未走完一圈' },
      { label: '平均日距', value: '约 39.5 AU', compare: '轨道偏心率 0.249，近日点约 29.7 AU' },
      { label: '直径', value: '2,377 km', compare: '约地球的 19%，比月球还小' },
      { label: '已知卫星', value: '5 颗', compare: '冥卫一是其中最大的一颗' },
    ],
    terms: [
      { term: '矮行星', definition: '绕太阳运行、自身引力足以近似球体，但未能清空轨道附近其他天体，也不是卫星的天体。冥王星是最著名的例子。' },
      { term: '柯伊伯带', definition: '海王星轨道之外由冰质小天体组成的环带。冥王星、妊神星和鸟神星等矮行星都位于这里。' },
      { term: '潮汐锁定', definition: '冥王星与冥卫一彼此潮汐锁定，双方的自转周期都等于相互绕转的周期，总以同一面面对对方。' },
    ],
    sources: [NASA_PLUTO, NASA_FACT, IAU],
    actions: [{ id: 'set-warp', warp: 86400, label: '调到 1 秒 = 1 天，看冥王星缓慢自转', hint: '冥王星自转一圈约 6.4 个地球日，公转一圈约 248 年。' }],
  },
};

export const SOLAR_TOUR: SolarTourStop[] = [
  {
    id: 'au',
    kicker: '第 1 站 · 太阳',
    title: '起点：1 AU 有多远？',
    body: '太阳到地球的平均距离约 1.496 亿公里，被定义为 1 天文单位。阳光以每秒约 30 万公里的速度出发，也要约 8 分 20 秒才到达地球。画面采用观赏比例：轨道距离保留相对关系，太阳和行星则被放大，方便看清。',
    insight: '拖动画面环视太阳，再找到光球边缘偏橙、偏暗的一圈。那是临边暗化，不是阴影。',
    view: { mode: 'focus', body: 'sun', scale: 'visual', warp: 0 },
    sources: [NASA_SUN, NASA_FACT],
  },
  {
    id: 'moon',
    kicker: '第 2 站 · 地球与月球',
    title: '同一面，为什么？',
    body: '月球绕地球一圈约 27.32 天，自转一圈也恰好约 27.32 天。两者同步，使它始终以同一面朝向地球。现在时间被加速到 1 秒 = 1 周，约 4 秒就能看到一次完整的月球公转。',
    insight: '盯住月球朝向地球的那一面。它绕着地球转，但没有把背面转给你看。',
    view: { mode: 'focus', body: 'earth', scale: 'visual', warp: 604800 },
    sources: [NASA_MOON],
  },
  {
    id: 'jupiter',
    kicker: '第 3 站 · 木星',
    title: '一颗没有陆地的行星',
    body: '木星的质量是其他七颗行星总和的 2.5 倍，却主要由氢和氦组成。越往内部压力越高，氢逐渐变成能导电的液态金属氢。你看到的深浅条带，是被快速自转拉长的云系；大红斑则是一场比地球还大的反气旋风暴。',
    insight: '切到真实比例再回来，比较木星与地球的体积差距。也可以拖动旋转，观察条带随球面弯曲。',
    view: { mode: 'focus', body: 'jupiter', scale: 'visual', warp: 0 },
    sources: [NASA_FACT, NASA_SOLAR],
  },
  {
    id: 'saturn',
    kicker: '第 4 站 · 土星',
    title: '环，不是一整块冰',
    body: '土星环由无数各自运行的水冰碎块组成，从尘埃到房屋大小都有。环面宽约 28 万公里，厚度相对直径却极小。卡西尼缝等空隙由卫星引力清理出来，而土星本体的平均密度只有约 0.687 g/cm³，比水还低。',
    insight: '转动视角看看环面穿过行星前方和后方时，环影与行星影落在哪里。',
    view: { mode: 'focus', body: 'saturn', scale: 'visual', warp: 0 },
    sources: [NASA_FACT],
  },
  {
    id: 'realscale',
    kicker: '第 5 站 · 真实比例',
    title: '太阳系到底有多空？',
    body: '回到总览并切到真实比例。行星按真实半径绘制，缩到几乎看不见，而轨道距离仍是原来的相对尺度。太阳占据太阳系 99.86% 的质量，但行星之间隔着巨大的空旷。海王星离太阳约 30 AU，阳光要走约 4 小时。',
    insight: '此时行星只是几粒尘埃。用滚轮靠近一颗行星，比例模式不会改变轨道距离，只改变你的视距。',
    view: { mode: 'overview', body: null, scale: 'true', warp: 0 },
    sources: [NASA_FACT, NASA_SOLAR],
  },
  {
    id: 'pluto',
    kicker: '第 6 站 · 冥王星',
    title: '太阳系的边缘',
    body: '冥王星位于海王星轨道之外的柯伊伯带，平均离太阳约 39.5 AU，公转一圈约 248 年。它被归为矮行星，但在 2015 年新视野号飞越后，人们看到了氮冰平原、高耸的水冰山脉和蓝色薄雾。冥王星与冥卫一互相潮汐锁定，像一对双星。',
    insight: '导览到这里结束。点一下冥王星可以继续跟随观察，或打开资料卡查看它的冰平原与五颗卫星。',
    view: { mode: 'focus', body: 'pluto', scale: 'visual', warp: 0 },
    sources: [NASA_PLUTO, IAU],
  },
];
