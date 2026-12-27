# 第三方依赖与素材许可说明

本项目**源代码**以 MIT 许可发布（见 `LICENSE`）。仓库内还包含第三方开源软件、公开科学数据与公开影像素材，其许可与署名如下。使用、修改或再分发时请同时遵守这些条款；所有第三方署名仅用于说明来源，不代表原作者或机构对本项目的认可或背书。

## 1. 开源软件依赖

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| [three](https://threejs.org/) | WebGL 三维渲染 | MIT |
| [astronomy-engine](https://github.com/cosinekitty/astronomy) | 本地天文计算（星历/月相/观测数据兜底） | MIT |
| [@tabler/icons](https://tabler.io/icons) | 界面图标（内联 SVG） | MIT（完整文本见 `src/ui/icons.LICENSE.txt`） |
| [Vite](https://vite.dev/) | 构建与开发服务器 | MIT |
| [TypeScript](https://www.typescriptlang.org/) | 类型系统 | Apache-2.0 |
| [Playwright](https://playwright.dev/) | 浏览器验收脚本（开发依赖） | Apache-2.0 |
| [pngjs](https://github.com/pngjs/pngjs) | 验收脚本图像比对（开发依赖） | MIT |
| [@types/three](https://github.com/DefinitelyTyped/DefinitelyTyped) | Three.js 类型声明（开发依赖） | MIT |

## 2. 科学数据

- **行星/卫星贴图**（`public/textures/2k_*.jpg`、`4k_*.jpg`、`2k_earth_nightmap.jpg`、`2k_saturn_ring_alpha.png`）：来自 [Solar System Scope](https://www.solarsystemscope.com/textures/)，依 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用，保留署名。夜面城市灯光为静态示意贴图。
- **冥王星全球地图**（`public/textures/2k_pluto.jpg`）：[NASA/JPL PIA11707](https://www.jpl.nasa.gov/images/pia11707-pluto-color-map/)（New Horizons）。项目对原图做了修复（消除拼接描边黑线、竖向接缝与南极涂抹条带），按 NASA 媒体使用指南使用。
- **恒星星表**（`public/data/stars.bin`，96,305 颗星）：衍生自 [HYG Database](https://github.com/astronexus/HYG-Database)，原数据依 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 发布；`stars.bin` 作为衍生数据同样按 **CC BY-SA 4.0** 分发并署名。
- **行星星历**（`public/data/ephemeris-snapshot.json`）：由 JPL Horizons（NASA/JPL 公开数据）与 astronomy-engine（MIT）生成；运行期可选实时请求 JPL Horizons API，失败时回退本地快照与 astronomy-engine。
- **物理常数与知识卡参考资料**：NASA Planetary Fact Sheet、NASA Solar System 等公开页面，链接标注在各信息卡「来源」中；知识卡正文为本项目编写的中文摘要。

## 3. 代表天体参考影像（`public/textures/notables/*.webp`，40 张）

逐张来源 ID、Credit、类型（观测影像 / 艺术构想 / 类型·天区代表影像）与用途说明见 [`public/textures/notables/CREDITS.md`](public/textures/notables/CREDITS.md)。

- **NASA 影像**（NASA Image and Video Library、GSFC、JPL-Caltech、Hubble/STScI 等）：一般属公有领域，按 [NASA Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) 使用；表中 Credit 仅作来源说明，不暗示 NASA 背书。
- **ESO 影像**（ESO / ALMA / VLT / VVV / EHT 等）：依 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用（[ESO Copyright Notice](https://www.eso.org/public/outreach/copyright/)）；项目已将其裁剪/缩放为 1024×1024 WebP 并做边缘径向透明淡出处理。
- 这些影像仅作参考与形态对照，不用于外推未分辨天体的真实表面颜色（逐张说明见 CREDITS 与 `src/scenes/galaxy/notablePhotos.ts`）。

## 4. 三维模型

- `public/models/notables/*.glb`（40 个）、`public/models/galaxy/*.glb`（8 个）、`public/models/solar/*.glb`（11 个）均由本项目 Blender 5.3 建模脚本生成，按 MIT 许可随项目分发；建模脚本与 `.blend` 原生检视文件属于开发期工具，不随仓库分发。
- 其中部分代表天体模型以 **NASA 3D Resources** 公开三维重建为几何基底（蟹状星云、创生之柱、海山二 Homunculus、SN 1006 / WR 124 等，Credit NASA），不暗示 NASA 背书。
- 模型是基于公开观测论文与参考影像的可视化重建，并非全部天体的实测三维形态。
