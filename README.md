# 银河系漫游 · Universe Atlas

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E20.19%20%7C%7C%20%3E%3D22.12-brightgreen.svg)](package.json)
[![Vite](https://img.shields.io/badge/Vite-7-646CFF.svg)](https://vite.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-0.180-black.svg)](https://threejs.org/)

一个完全运行在浏览器里的**多尺度三维星空可视化**：从银河系全景出发，进入旋臂与代表天体，再飞向以真实星历驱动的太阳系。无后端、无账号、无追踪脚本，全部贴图与三维模型随站点自托管，断网也能完整运行。

技术栈：**Vite 7 + TypeScript（strict）+ Three.js 0.180 + astronomy-engine**。项目包含 59 个由 Blender 5.3 建模并导出的 GLB 三维模型（40 个代表天体 + 8 个银河结构/全景 + 11 个太阳系天体）、2K/4K 行星贴图与 40 张带完整署名的真实参考影像，以及覆盖每个区块/天体/恒星的结构化中文知识卡。

## 界面预览

| 银河系全景（一级页面） | 本地臂详情（三维体积结构 + 代表天体） |
| --- | --- |
| ![银河系全景](docs/screenshots/01-galaxy-overview.webp) | ![本地臂详情](docs/screenshots/02-local-arm-detail.webp) |
| 太阳系总览（真实星历位置） | 地球近景（三维地形 + 独立云壳 + 夜面灯光） |
| ![太阳系总览](docs/screenshots/03-solar-overview.webp) | ![地球近景](docs/screenshots/04-earth-closeup.webp) |
| 土星近景（三维环带 + 双向环影） | 银河系全景、区块详情与太阳系均支持自由旋转与缩放 |
| ![土星近景](docs/screenshots/05-saturn-closeup.webp) | 在太阳系中可切换观赏/真实比例、轨道线与标签，并查看实时观测与知识卡 |

## English Overview

**Universe Atlas** is an interactive 3D universe visualization that runs entirely in the browser — no backend, no accounts, no tracking scripts. Every model, texture and data file is self-hosted, so the app also works offline.

- **Milky Way panorama**: a shader-baked galaxy map with five logarithmic spiral arms, bar and bulge, layered with a thin volumetric nebula and 96,305 real HYG catalog stars.
- **Region detail & notable objects**: seven Blender-modeled volumetric structures (five spiral arms, disk and bulge) and 40 interactive Blender 3D objects — stars, binary/triple systems, star clusters, nebulae and a Schwarzschild geodesic ray-traced Sagittarius A* — each with a credited reference image and a structured knowledge card.
- **Solar System**: 11 Blender-modeled GLB bodies (Sun, eight planets, Pluto and the Moon, plus an Earth cloud shell and Saturn ring mesh) driven by real ephemerides (JPL Horizons / astronomy-engine), featuring 2K/4K textures, axial tilts and rotation, night-side city lights, atmospheres and analytic ring shadows.

Built with **Three.js, WebGL2, GLSL shaders, TypeScript, Vite, astronomy-engine and Blender 5.3**.

`Keywords: Three.js · WebGL2 · TypeScript · Vite · GLSL · Blender · solar system · galaxy · astronomy · ephemeris · 3D visualization · interactive · education · open source`

## 亮点

- **三级空间尺度**：银河系全景（1 单位 = 1 光年）→ 区块详情与代表天体（10 光年级近景）→ 太阳系（1 单位 = 0.01 AU），每级都有独立的相机、交互与视觉语言。
- **真实数据驱动**：96,305 颗 HYG 真实恒星；行星与月球位置由 JPL Horizons / `astronomy-engine` 星历逐帧驱动；实时计算月相、地月距、距日距离、视星等与受光比例。
- **Blender 三维建模资产**：40 个代表天体（恒星、双星/三星、星团点云、星云体积、黑洞引力透镜等）、7 个银河体积结构 + 一级全景薄盘、太阳系 11 个本体（含地球独立三维云壳与土星三维环带）全部为预生成的 GLB 网格，按真实观测论文、参考影像与公开贴图建模。
- **物理感着色**：恒星临边暗化/重力昏暗/黑体色温/米粒组织、星云体积发射与暗尘埃吸收、人马座 A* 的 Schwarzschild 测地线引力透镜光线追踪、地球夜面灯光与海洋高光、土星环双向解析阴影、太阳动态米粒光球。
- **流畅的过渡与性能**：区块跳转采用 GPU RenderTarget「推进潜入」过渡（无黑屏、无整屏闪烁）；着色器常驻池 + 按帧预热、3D 噪声查表化、GLB 空闲预取、自适应像素比调速；太阳系 GLB 加载后只热替换 `Mesh.geometry`，不重编着色器、无闪烁。
- **完整的知识系统**：10 个银河区块、40 个代表天体、太阳/月球/八大行星/冥王星均有知识卡（一句话钩子、分节解释、对比数字、关键数据、术语小卡、可探索动作、来源链接）；内置六站太阳系知识导览。

## 功能详解

### 1. 银河系全景（一级页面）

- **银河渲染**：片元着色器在 2048² RenderTarget 中一次性烘焙银河全景（`src/scenes/galaxy/galaxyShader.ts`）：五条对数螺线旋臂（盾牌-半人马臂、人马臂、本地臂、英仙臂、外臂）带臂脊亮段、暗尘埃带、H II 区与蓝白疏散星团，斜置银棒 + 花生状暖金核球 + 指数盘底光。
- **三维体积星云**：一级全景叠加热层清晰的纯体积星云（`public/models/galaxy/panorama.glb` 薄盘包络 + `panoramaMaterials.ts` 光线步进 3D 噪声：云团、亮丝、羽状云丝与比尔-朗伯暗尘埃消光），与 2D 烘焙贴图交叉淡入；不使用星点精灵与几何引导线，静止画面无闪烁噪点。
- **真实恒星邻域**：96,305 颗 HYG 星表恒星（`public/data/stars.bin`）叠加在太阳邻域，飞近时长成光球；专名恒星可搜索飞近。
- **交互**：自动缓慢旋转；悬停可交互区块（银心、核球、银盘、5 条旋臂）或太阳系标记时暂停并高亮，移开后恢复；旋臂标签与场景区块均可点击进入二级详情页；银晕与暗物质晕仅作悬停提示；太阳位置标记（R0 = 8.178 kpc）进入太阳系。一级页面只做旋转展示，不支持缩放。

### 2. 区块详情页（二级页面）

- **7 个三维体积结构区块**：5 条旋臂 + 银盘 + 核球（`public/models/galaxy/*.glb`）使用体积包络 + 三维星点呈现，蓝白 OB 星协辉光、Hα 玫瑰色电离细丝、银盘螺线星场、核球倾斜银棒与花生状暖金核球，并带分波段暗尘埃消光；各区块共用同一套 GLSL program，按相机局部坐标实时求值。
- **40 个可点击代表天体**（`public/models/notables/*.glb`）：每颗/每个对象都是可自由旋转的 Blender 三维模型，包括：
  - 恒星：光球临边暗化、重力昏暗、对流热斑、黑体色温、脉动（如参宿四、参宿七、天狼星、织女星、造父变星等）；
  - 双星/三星系统：按真实空间位置排布（如猎户腰带三星、大陵五、南门二、天狼星系统）；
  - 星团：三维点云与成员星分布（英仙座双星团、珠宝盒、RSGC1 等）；
  - 星云：蟹状星云、猎户座大星云、创生之柱、心脏/灵魂星云、海山二 Homunculus 等体积/尘埃结构；
  - 银心：人马座 A* 采用 Schwarzschild 零测地线积分着色器呈现引力透镜弯折、多普勒增亮与光子环；S2 按 16.05 年偏心轨道解实时公转。
- **参考影像**：40 张 1024×1024 WebP 参考图，区分「观测影像 / 艺术构想 / 类型·天区代表影像」三类并在卡片与 `public/textures/notables/CREDITS.md` 标注来源与署名；可代表本体颜色的影像会用于校准模型配色。
- **交互**：悬停高亮代表天体标记；点击飞近并锁定缩放焦点（光标停在原屏幕位置也不会改投其他星体，拖拽旋转后仍保持）；拖动绕目标旋转、滚轮指数式朝光标缩放；点击空白处或按 `Esc` 返回区域说明；顶栏「返回银河系」回到一级全景。
- **无黑屏过渡**：进入区块采用 GPU RenderTarget 径向推进 + 动态模糊的 `dive` 过渡，等待模型与着色器就绪后再切换，过渡期间点击会排队（以最后一次点击为准）。

### 3. 太阳系

- **11 个三维本体**（`public/models/solar/*.glb`）：太阳、水星、金星、地球、火星、木星、土星、天王星、海王星、冥王星、月球全部使用 Blender 建模的高细分三维网格（每本体约 2.43 万顶点），保留与 three.js `SphereGeometry` 完全一致的 UV 与自定义平滑法线；地球另有独立三维云壳 `earth_cloud_shell`，土星另有三维环带 `saturn_ring_mesh`。
- **真实星历与运动**：位置由星历逐帧驱动（JPL Horizons 采样插值 / `astronomy-engine` 本地兜底）；真实轴倾角（地球 23.44°、金星 177.4° 逆行、天王星 97.77° 侧躺等）、自转周期与观测扁率（木星 0.935、土星 0.902 等）；月球绕地球公转（27.32 天）、潮汐锁定并随缩放联动。
- **材质与光照**：2K 贴图 + 贴近按需升级 4K；地球夜面静态城市灯光、海洋粗糙度/高光、独立云壳（云图兼作凹凸做自阴影）与大气辉光；土星环带卡西尼缝与双向解析阴影（环影投在行星上、行星影投在环上）；太阳自定义光球着色器（动态米粒、临边暗化、暖白高光）。
- **时间系统**：实时 / 暂停 / 1 秒 = 1 分钟～1 月 / 时间倒流 / 任意日期跳转；进入太阳系自动切到「1 秒 = 1 周」演示公转，离开恢复现实时钟；观测窗口外自动切本地计算。
- **比例双模式**：观赏比例（行星按距离自适应放大，总览直观、贴近回归真实观感）与真实比例（体会太空空旷）；切换时保持当前跟随/贴近天体的相对视距。
- **观测与导览**：实时观测面板显示月相、照亮比例、地月距、下次满月/新月，行星日心距、黄经、距地球距离、视星等与受光比例；内置六站知识导览（太阳 → 地球与月球 → 木星 → 土星 → 真实比例总览 → 冥王星）。
- **拾取与相机**：点击行星/太阳/月球本体或标签飞近跟随（细小远日行星带 14px 屏幕拾取容差，射线先做包围球预筛再测 Blender 网格三角形）；镜头按天体表面动态夹取近裁剪面，不会钻进星球内部；贴近时自动隐藏遮挡视线的标签。

### 4. 知识卡、搜索与界面

- **知识卡**：统一结构展示一句话钩子、概述、分节解释、关键数字、当前观测、可探索动作、术语小卡与参考来源；银河 10 个区块、40 个代表天体与太阳系 12 个对象全部覆盖。
- **搜索**：支持天体名/英文名/别名模糊匹配与高亮；`↑`/`↓` 选择、`Enter` 确认、`Esc` 关闭；`/` 或 `Ctrl/⌘+K` 聚焦搜索框。
- **界面**：深空天文台主题、玻璃面板、内联 Tabler SVG 图标（无图标字体请求）；左上角随场景与比例模式显示当前尺度说明与数据来源；尊重 `prefers-reduced-motion` 与 `prefers-reduced-transparency`；移动端自适应布局。

## 快速开始

环境要求：**Node.js `^20.19.0 || >=22.12.0`**（Vite 7 要求）与 npm；现代桌面浏览器（需要 WebGL 2）。

```bash
npm install
npm run dev        # 启动开发服务器：http://localhost:5173
npm run typecheck  # TypeScript 严格类型检查（tsc --noEmit）
npm run build      # 生产构建 → dist/
npm run preview    # 本地预览生产构建
```

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | Vite 开发服务器（5173 端口；含 `/horizons` 本地代理，用于 JPL 实时星历的 CORS 回退） |
| `npm run typecheck` | 仅做 TypeScript 类型检查 |
| `npm run build` | 类型检查 + 生产构建到 `dist/`（资源引用为相对路径 `./`） |
| `npm run preview` | 预览 `dist/` 构建产物 |

> 请通过 HTTP 服务访问页面（`npm run dev` / `npm run preview` / 任意静态服务器），不要直接双击打开 `index.html`——ES Module 与资源请求需要 HTTP(S) 协议。

## 操作指南

### 鼠标 / 触控

| 操作 | 效果 |
| --- | --- |
| 悬停旋臂 / 区块 / 代表天体标记 / 旋臂标签 | 高亮并显示名称浮层；一级银河全景自动旋转暂停（悬停银盘等兜底区域不暂停） |
| 单击区块 / 旋臂标签 | 进入对应区块详情页（银心、核球、银盘、5 条旋臂；银晕/暗物质晕仅提示） |
| 单击太阳位置标记 | 进入太阳系 |
| 区块详情页拖动 | 绕当前目标旋转视角 |
| 区块详情页滚轮 | 指数式朝光标缩放，焦点自动吸附附近亮星并锁定（可贴近到 40 光年） |
| 单击代表天体标记 / 标签 | 飞近并锁定该天体，打开知识卡 |
| 单击空白处 | 返回当前区域说明 / 关闭聚焦 |
| 太阳系拖动 / 滚轮 | 环绕当前目标旋转 / 朝光标缩放并吸附天体（有表面最小距离限制，不会穿入星球内部） |
| 单击行星、太阳、月球或其标签 | 飞近并跟随，打开天体资料卡 |

### 键盘快捷键

| 按键 | 作用 |
| --- | --- |
| `Space` | 播放 / 暂停时间（焦点在按钮上时不拦截） |
| `R` | 重置当前场景到默认机位（太阳系会回到观赏比例总览并取消跟随） |
| `T` | 太阳系切换「观赏比例 / 真实比例」 |
| `+` / `=`、`-` / `_` | 太阳系拉近 / 拉远（以当前目标为中心） |
| `/` 或 `Ctrl/⌘+K` | 聚焦搜索框 |
| 搜索框内 `↑` / `↓` / `Enter` / `Esc` | 选择结果 / 确认跳转 / 关闭搜索 |
| `Esc` | 退出知识导览；关闭信息卡或时间跳转面板 |

### 界面控件

- **顶栏**：品牌与数据来源胶囊、搜索框、场景切换按钮（进入太阳系 / 知识导览 / 返回银河系 / 旋臂标注）。
- **时间栏（底部）**：暂停/继续、时间倒流、流速滑条（实时 / 1 秒 = 1 分钟～1 月）、点击时钟打开「时间跳转」面板、回到现在。
- **视图栏（右下角，太阳系专属）**：比例切换、轨道线开关、标签开关。
- **信息卡（右侧）**：知识卡、实时观测、关键数字、术语小卡与来源链接；`取消跟随` 按钮解除对天体的相机跟随。

## 数据管线与离线能力

行星/月球星历按三级容错加载，左上角数据来源胶囊实时标注当前来源：

1. **localStorage 缓存 / 内置快照**：`public/data/ephemeris-snapshot.json` 随仓库提供，秒开；
2. **JPL Horizons 实时**：后台静默拉取并升级（缓存 TTL 6 小时）；本地开发通过 Vite `/horizons` 代理回退；
3. **`astronomy-engine` 本地计算**：< 1 角分精度，纯离线兜底。

恒星目录 `public/data/stars.bin` 为 HYG 星表衍生的紧凑二进制（96,305 颗星），缺失或加载失败时银河系仍有程序化星层，页面照常工作。应用不依赖任何外部 CDN、字体或接口即可离线运行（仅实时星历升级会访问 `ssd.jpl.nasa.gov`）。

## 项目架构与目录

```
docs/screenshots/  # README 展示截图（5 张压缩 WebP）
public/
  data/        # ephemeris-snapshot.json（星历快照）、stars.bin（HYG 星表二进制）
  models/      # Blender 导出的 GLB 三维模型
    notables/  #   40 个代表天体（恒星/双星/星团/星云/黑洞等）
    galaxy/    #   5 条旋臂 + 银盘 + 核球（7 个）+ 一级全景包络 panorama.glb
    solar/     #   太阳、8 大行星、冥王星、月球（11 个，含地球云壳与土星环网格）
  textures/    # 行星 2K/4K 贴图、地球云图与夜面灯光、土星环贴图
    notables/  #   40 张代表天体参考影像（WebP）与 CREDITS.md
src/
  main.ts      # 应用装配入口（渲染器、相机、服务、场景、UI、快捷键、调试句柄）
  styles.css   # 深空天文台主题样式与响应式/可访问性适配
  astro/       # 星历服务、JPL Horizons 客户端、HYG 星表加载、时间系统、实时观测计算
  core/        # 相机总成、场景管理（含 dive 过渡）、坐标与比例、程序化兜底纹理、着色器预热池
  knowledge/   # 结构化知识卡内容、六站太阳系导览、银河区块与代表天体编辑内容
  scenes/
    galaxy/    # 银河全景、区块详情、代表天体加载与物理材质、体积结构/全景材质、噪声纹理
    group/     # 银河程序化星点/星团/背景环境与区域天穹雾
    solar/     # 太阳系场景、Blender GLB 几何热替换、太阳/地球/土星/行星材质
  ui/          # 信息卡、时间栏、搜索、数据来源标注、内联图标（含 Tabler MIT 许可文本）
index.html     # 单页入口与首屏加载样式
```

### 核心设计说明

- **场景与切换**：`src/main.ts` 创建 `WebGLRenderer`、`CSS2DRenderer`、`PerspectiveCamera`、`CameraRig`、`SceneManager`，注册 `GalaxyScene`（一级）、`RegionDetailScene`（二级）与 `SolarScene` 三个场景。`SceneManager` 负责场景切换、遮罩/推进潜入过渡与统一渲染循环；区块跳转用双 RenderTarget + 径向缩放/模糊 shader 完成 `dive` 过渡，避免黑屏与画面跳变。
- **坐标与尺度**：银河系 1 场景单位 = 1 光年；太阳系 1 场景单位 = 0.01 AU（黄道坐标 ↔ 场景坐标换算见 `src/core/coords.ts`）。太阳系行星视觉尺寸、扁率、轨道与自转由 `SolarScene` 统一管理。
- **三维模型约定**：
  - 代表天体 GLB 以模型自身参考中心为原点，不含 UV 贴图（外观由 `blenderMaterials.ts` 按三维局部坐标与顶点属性计算）；参考影像只用于提取配色。
  - 银河结构 GLB 含体积包络与三维星点；一级全景 GLB 只含薄盘包络，体积星云在运行期由 `panoramaMaterials.ts` 光线步进绘制。
  - 太阳系 GLB 各本体以赤道半径 1 为单位，扁率由运行期 `mesh.scale` 施加；网格 `extras.part` 标记 `solar_surface` / `earth_cloud_shell` / `saturn_ring_mesh`；UV 与 three.js `SphereGeometry` 完全一致（北极为 `v = 1`），运行期 `SolarModel3D.ts` 加载后只替换 `Mesh.geometry`，保留原材质、光照、夜光、云层、环影、拾取与比例逻辑，失败时保留高细分球体兜底。
- **性能机制**：`shaderPrograms.ts` 常驻 program 池并按帧分摊 `renderer.compile` 与首次 `getUniforms()` 预热；体积噪声预计算为可平铺 3D 纹理（`volumeNoise3D.ts`），银盘使用四通道打包噪声；代表天体 GLB 在浏览器空闲时逐个预取；`PerformanceGovernor` 按帧时间自适应调节像素比（1.5 → 0.7）；页面隐藏时暂停渲染；相机更新零分配。

## 浏览器兼容性与性能

- 需要 **WebGL 2** 与现代 ES2022 浏览器：推荐最新版 Chrome / Edge / Firefox / Safari（桌面端体验最佳）。
- 建议开启浏览器硬件加速；集成显卡也能运行，但高分辨率与近距离观察时帧率较低，`PerformanceGovernor` 会自动降低渲染像素比。
- 移动端提供自适应浮层布局，但三维场景较吃 GPU，建议在桌面端浏览。

## 常见问题（FAQ）

**Q：左上角显示「JPL 历史缓存」「星历快照 · 已过期」或「本地计算」是什么意思？**
A：星历三级容错的正常状态。应用会先使用内置快照/缓存秒开，再在后台尝试 JPL Horizons 实时升级；无网络、直连受限或超出快照时间窗时自动回退到本地计算，不影响使用。

**Q：为什么直接双击 `index.html` 打不开或黑屏？**
A：页面使用 ES Module 与 `fetch` 加载数据/模型，必须通过 HTTP(S) 访问。请使用 `npm run dev`、`npm run preview` 或任意静态服务器。

**Q：为什么仓库里没有 Blender 建模脚本、验收脚本和 `.blend` 文件？**
A：本仓库只保留运行、构建与开源合规所需的文件。三维模型已预生成为 GLB 放在 `public/models/`；建模脚本、离线验收/性能脚本、原生 `.blend` 检视文件与离线文档属于开发期工具，不随仓库分发。

**Q：如何替换行星贴图或三维模型？**
A：贴图直接替换 `public/textures/` 下的同名文件即可（2K/4K 与 `2k_pluto.jpg` 等；贴图按 three.js 默认 `flipY = true` 采样，即 `v = 1` 对应贴图顶部/北极）。太阳系模型需保持 `extras.part`（`solar_surface` / `earth_cloud_shell` / `saturn_ring_mesh`）、赤道半径 1 的坐标系与 `SphereGeometry` 兼容的 UV（北极 `uv.y = 1`）。

**Q：页面有点卡顿怎么办？**
A：确认浏览器已开启硬件加速；关闭其他占用 GPU 的标签页；缩小浏览器窗口；帧率持续偏低时 `PerformanceGovernor` 会自动降低像素比。

**Q：支持哪些语言？**
A：界面与知识卡为中文；天体外文名与来源链接保留英文原名。

**Q：模型是真实观测的三维形态吗？**
A：不是全部实测。代表天体与太阳系三维网格是基于公开观测论文、参考影像与物理参数的可视化重建，用于展示结构与相对关系，不用于专业天文计算或导航。

## 数据来源与许可

- **代码许可**：本项目源代码以 [MIT License](LICENSE) 发布。
- **第三方依赖与素材**：完整许可、署名与使用说明见 [THIRD_PARTY_ASSETS.md](THIRD_PARTY_ASSETS.md)。
  - **行星/卫星贴图**（`public/textures/2k_*.jpg`、`4k_*.jpg`、`2k_earth_nightmap.jpg`、`2k_saturn_ring_alpha.png`）：[Solar System Scope](https://www.solarsystemscope.com/textures/)，CC BY 4.0。夜面城市灯光为静态示意贴图。
  - **冥王星全球地图**（`public/textures/2k_pluto.jpg`）：[NASA/JPL PIA11707](https://www.jpl.nasa.gov/images/pia11707-pluto-color-map/)（New Horizons）；项目修复了原图的拼接黑线、竖向接缝与南极涂抹条带。
  - **代表天体参考影像**（`public/textures/notables/*.webp`，40 张）：NASA Image and Video Library（公有领域 / NASA 媒体使用指南）与 ESO 公共图像库（CC BY 4.0，已裁剪缩放为 1024×1024 WebP 并做边缘径向透明淡出）；逐张来源 ID、Credit、类型与用途见 [public/textures/notables/CREDITS.md](public/textures/notables/CREDITS.md)。
  - **恒星星表**（`public/data/stars.bin`）：衍生自 [HYG Database](https://github.com/astronexus/HYG-Database)，原数据依 CC BY-SA 4.0 发布；`stars.bin` 同样按 **CC BY-SA 4.0** 分发并署名。
  - **星历与物理常数**：JPL Horizons（NASA/JPL 公开数据）、[astronomy-engine](https://github.com/cosinekitty/astronomy)（MIT）、NASA Planetary Fact Sheet；知识卡正文为本项目编写的中文摘要并附来源链接。
  - **三维模型**：由本项目 Blender 5.3 建模脚本生成，按 MIT 许可随项目分发；部分代表天体以 NASA 3D Resources 公开三维重建为几何基底（Credit NASA）。模型为基于观测特征的可视化重建。
  - **旋臂轨迹**：风格化对数螺线重建；太阳位置 R0 = 8.178 kpc 取自 Reid et al. 2019 (ApJ 885, 131)，详见 `src/scenes/galaxy/regions.ts` 注释。
- 所有第三方署名仅用于说明来源，不代表 NASA、ESA、ESO 或相关机构对本项目的认可或背书。

## 贡献指南

欢迎提交 Issue 与 Pull Request 改进可视化、知识内容、性能或兼容性：

1. Fork 仓库并基于 `main` 创建分支；
2. 使用 npm（仓库以 `package-lock.json` 为准），提交前确保以下命令通过：
   ```bash
   npm ci
   npm run typecheck
   npm run build
   ```
3. 请勿提交 `node_modules/`、`dist/`、`artifacts/` 等本地生成物（已在 `.gitignore` 中忽略）；
4. 涉及三维资产/贴图变更时，请同步更新 `THIRD_PARTY_ASSETS.md` 与 `public/textures/notables/CREDITS.md` 中的来源与许可信息；
5. 提交 PR 时简要说明改动内容、验证方式与相关截图/数据来源。

## 声明

- 本项目为科普与视觉展示用途，知识卡内容与模型形态为基于公开资料的整理与可视化重建，可能存在简化或近似，不构成专业天文测量依据。
- 若发现内容错误、来源署名遗漏或许可问题，请通过 Issue 联系修正。
