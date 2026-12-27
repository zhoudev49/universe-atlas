/** 代表天体真实参考影像元数据：每个可点击的代表天体都有一张本地 1:1 参考图（见 public/textures/notables/CREDITS.md）。
 *  kind: observation = 实际观测影像；artist = 艺术构想/可视化重建；representative = 同类天体或所在天区的代表影像。 */

export type NotablePhotoKind = 'observation' | 'artist' | 'representative';

export interface NotablePhotoMeta {
  file: string;
  kind: NotablePhotoKind;
  caption: string;
  credit: string;
  source: 'NASA' | 'ESO';
  sourceId: string;
  title: string;
  /** False when the image shows an environment, artwork, or a multi-band colour composite that cannot set the object's physical colour. */
  useForModelPalette?: boolean;
}

export const NOTABLE_PHOTO_KIND_LABEL: Record<NotablePhotoKind, string> = {
  observation: '观测影像',
  artist: '艺术构想',
  representative: '类型/天区代表影像',
};

export const NOTABLE_PHOTOS: Record<string, NotablePhotoMeta> = {
  "Crab Nebula": { file: "crab.webp", kind: "observation", caption: "蟹状星云（哈勃多滤镜合成观测影像；可参照细丝形态，不用于单一本色定色）", credit: "NASA/ESA/JPL/Arizona State Univ.", source: "NASA", sourceId: "PIA03606", title: "", useForModelPalette: false },
  "Orion Nebula": { file: "orion-nebula.webp", kind: "observation", caption: "猎户座大星云红外空腔影像（恒星已从处理图中移除；不用于颜色）", credit: "ESA/NASA/JPL-Caltech", source: "NASA", sourceId: "PIA25434", title: "", useForModelPalette: false },
  "Lagoon Nebula": { file: "lagoon-nebula.webp", kind: "observation", caption: "礁湖星云 M8 Spitzer 多波段红外影像（不可见光配色）", credit: "NASA/JPL-Caltech", source: "NASA", sourceId: "PIA14728", title: "", useForModelPalette: false },
  "Trifid Nebula": { file: "trifid-nebula.webp", kind: "observation", caption: "三叶星云 M20 可见光/Spitzer 多波段合成影像（不用于单一本色）", credit: "NASA/JPL-Caltech", source: "NASA", sourceId: "PIA07225", title: "", useForModelPalette: false },
  "Eagle Nebula": { file: "eagle-nebula.webp", kind: "observation", caption: "鹰星云 M16 创生之柱 Hubble Heritage 窄带合成影像（形态参考）", credit: "NASA, ESA, Hubble Heritage Team (STScI/AURA)", source: "NASA", sourceId: "GSFC_20171208_Archive_e000842", title: "", useForModelPalette: false },
  "Eta Carinae": { file: "eta-carinae.webp", kind: "observation", caption: "海山二 1840 年代大爆发后的 Homunculus 星云哈勃影像（形态参考，不用于光球配色）", credit: "NASA, ESA and the Hubble SM4 ERO Team", source: "NASA", sourceId: "PIA20294", title: "", useForModelPalette: false },
  "Heart Nebula": { file: "heart-nebula.webp", kind: "observation", caption: "心脏星云 IC 1805（WISE 多波段红外伪彩图，不用于可见光配色）", credit: "NASA/JPL-Caltech/UCLA", source: "NASA", sourceId: "PIA13112", title: "", useForModelPalette: false },
  "Soul Nebula": { file: "soul-nebula.webp", kind: "observation", caption: "灵魂星云 IC 1848（WISE 多波段红外伪彩图，不用于可见光配色）", credit: "NASA/JPL-Caltech/UCLA", source: "NASA", sourceId: "PIA13014", title: "", useForModelPalette: false },
  "Wolf-Rayet Star": { file: "wr124.webp", kind: "observation", caption: "WR 124 与 M1-67 喷出物的哈勃多滤镜合成影像（星体与星云综合色）", credit: "NASA, ESA, Hubble Heritage Team (STScI/AURA)", source: "NASA", sourceId: "a-hubble-cosmic-couple_20140593234_o", title: "", useForModelPalette: false },
  "Sagittarius A*": { file: "sagittarius-a.webp", kind: "observation", caption: "银河系中心超大质量黑洞人马座 A*（EHT 偏振光观测）", credit: "EHT Collaboration", source: "ESO", sourceId: "eso2406a", title: "A view of the Milky Way supermassive black hole Sagittarius A* in polarised light" },
  "S2 Star": { file: "s2-orbit.webp", kind: "artist", caption: "银河系中心附近恒星轨道（含 S2）艺术构想", credit: "ESO/M. Parsa/L. Calçada", source: "ESO", sourceId: "ann17051a", title: "Artist's impression of the orbits of stars close to the Galactic Centre", useForModelPalette: false },
  "RGB Star": { file: "red-giant-mira.webp", kind: "observation", caption: "Mira A/B 及周围气体的 ALMA 900 μm 亚毫米观测图（红巨星类型示例）", credit: "ESO/S. Ramstedt (Uppsala University, Sweden) & W. Vlemmings (Chalmers University of Technology, Sweden)", source: "ESO", sourceId: "potw1447a", title: "Seeing into the heart of Mira A and its partner", useForModelPalette: false },
  "RR Lyrae Variable": { file: "rr-lyrae.webp", kind: "observation", caption: "银心方向含 RR Lyrae 变星的 VVV 红外星野", credit: "ESO/VVV Survey/D. Minniti", source: "ESO", sourceId: "eso1636a", title: "Variable stars close to the galactic centre", useForModelPalette: false },
  "The Sun": { file: "sun-sdo.webp", kind: "observation", caption: "SDO 太阳活动影像；公开说明未注明本图具体波段，不作可见光球定色", credit: "NASA/GSFC/Solar Dynamics Observatory", source: "NASA", sourceId: "PIA26681", title: "Image of Sun From NASA's Solar Dynamics Observatory", useForModelPalette: false },
  "Sirius": { file: "sirius-canis-major.webp", kind: "representative", caption: "帕瑞纳天文台上空的大犬座宽视场夜空，含天狼星", credit: "ESO/ Y. Beletsky", source: "ESO", sourceId: "yb_big_dog_paranal_cc", title: "The greater dog from Paranal", useForModelPalette: false },
  "Alpha Centauri": { file: "alpha-centauri.webp", kind: "observation", caption: "哈勃拍摄的南门二 A/B 双星；显示系统结构，综合色彩不用于两颗星分别定色", credit: "GSFC", source: "NASA", sourceId: "GSFC_20171208_Archive_e000214", title: "Hubble's Best Image of Alpha Centauri A and B", useForModelPalette: false },
  "Vega": { file: "vega.webp", kind: "artist", caption: "织女星周围碎屑盘艺术构想，并非织女星光球影像", credit: "NASA/JPL-Caltech", source: "NASA", sourceId: "PIA16610", title: "Rocky Ring of Debris Around Vega Artist Concept", useForModelPalette: false },
  "Arcturus": { file: "arcturus-mira.webp", kind: "representative", caption: "Mira 的 ALMA Band 6 SiO 1.394 mm 观测（类型示例，非大角星）", credit: "ALMA(ESO/NAOJ/NRAO)/W. Vlemmings et al.", source: "ESO", sourceId: "potw2647a", title: "Mira lives up to its name", useForModelPalette: false },
  "Cepheid Variable": { file: "cepheid-rs-pup.webp", kind: "observation", caption: "造父变星 RS Puppis 及其反射星云；环境光不用于恒星光球定色", credit: "ESO", source: "ESO", sourceId: "eso0805a", title: "The Cepheid star RS Pup", useForModelPalette: false },
  "Garnet Star": { file: "garnet-star.webp", kind: "representative", caption: "其他恒星 V766 Cen 的 VLTI 重建（类型示例，不用于造父四配色）", credit: "ESO/M. Wittkowski (ESO)", source: "ESO", sourceId: "potw1740a", title: "VLTI Revisits the Largest Yellow Hypergiant Ever Discovered", useForModelPalette: false },
  "Double Cluster": { file: "double-cluster.webp", kind: "observation", caption: "英仙座双星团（NGC 869 / NGC 884）实拍", credit: "ESO/S. Brunier", source: "ESO", sourceId: "b02", title: "The double cluster in Perseus" },
  "Mirfak": { file: "mirfak-perseus.webp", kind: "representative", caption: "英仙座分子云天区红外环境影像（非天船三光球，不用于配色）", credit: "NASA/JPL-Caltech/Harvard-Smithsonian CfA", source: "NASA", sourceId: "PIA03545", title: "Chaotic Star Birth", useForModelPalette: false },
  "Algol": { file: "algol.webp", kind: "artist", caption: "食双星系统艺术构想（用于参考双星结构，不用于颜色比对）", credit: "ESO/L. Calçada", source: "ESO", sourceId: "eso1311a", title: "Artist’s impression of eclipsing binary", useForModelPalette: false },
  "Kaus Borealis": { file: "kaus-borealis.webp", kind: "representative", caption: "人马臂恒星形成结构环境图（Spitzer 红外；不是箕宿二光球）", credit: "NASA/JPL-Caltech", source: "NASA", sourceId: "PIA24576", title: "A Break in the Milky Way's Sagittarius Arm", useForModelPalette: false },
  "Nunki": { file: "nunki.webp", kind: "representative", caption: "VISTA 银河系中心方向巡天拼图（宽视场，未分辨斗宿四光球）", credit: "ESO/VVV Survey/D. Minniti Acknowledgement: Ignacio Toledo, Martin Kornmesser", source: "ESO", sourceId: "eso1242a", title: "VISTA gigapixel mosaic of the central parts of the Milky Way", useForModelPalette: false },
  "Delta Scuti": { file: "delta-scuti.webp", kind: "representative", caption: "盾牌座 M11 疏散星团影像（不是盾牌座 δ 光球）", credit: "ESO", source: "ESO", sourceId: "eso1430a", title: "The Wild Duck Cluster through the eyes of VLT Survey Telescope", useForModelPalette: false },
  "UY Scuti": { file: "uy-scuti.webp", kind: "artist", caption: "放大红巨星与星周盘通用艺术构想（非 UY Scuti 实测图）", credit: "NASA/JPL-Caltech/University of Rochester", source: "NASA", sourceId: "PIA08006", title: "Supersized Disk Artist Concept", useForModelPalette: false },
  "RSGC1": { file: "rsgc1.webp", kind: "representative", caption: "银河中心五合星团影像（不是 RSGC1）", credit: "NASA/ESA", source: "NASA", sourceId: "GSFC_20171208_Archive_e000679", title: "Hubble Uncovering the Secrets of the Quintuplet Cluster", useForModelPalette: false },
  "Jewel Box": { file: "jewel-box.webp", kind: "observation", caption: "珠宝盒星团 NGC 4755（ESO VLT 观测）", credit: "ESO/ Y. Beletsky", source: "ESO", sourceId: "eso0940a", title: "A snapshot of the Jewel Box cluster with the ESO VLT" },
  "Stephenson 2-18": { file: "stephenson-2-18.webp", kind: "representative", caption: "同星团另一颗红超巨星 DFK 52 的 ALMA 毫米波影像（不是 Stephenson 2-18 光球）", credit: "ALMA(ESO/NAOJ/NRAO)/M. Siebert et al.", source: "ESO", sourceId: "potw2531a", title: "A unique supergiant star", useForModelPalette: false },
  "Outer Arm H II Region": { file: "outer-arm-hii.webp", kind: "representative", caption: "Gum 15 发射星云影像（同类 H II 区形态参照）", credit: "ESO", source: "ESO", sourceId: "eso1420a", title: "The Gum 15 star formation region", useForModelPalette: false },
  "Outer Arm Molecular Cloud": { file: "outer-arm-molecular-cloud.webp", kind: "representative", caption: "HH 46/47 暗云内原恒星双极喷流（形态类比，不是外臂目标云）", credit: "NASA/JPL/Caltech", source: "NASA", sourceId: "PIA04939", title: "Embedded Outflows from Herbig-Haro 46/47", useForModelPalette: false },
  "Outer Arm Open Cluster": { file: "outer-arm-open-cluster.webp", kind: "representative", caption: "NGC 6193 与 NGC 6188 星团及星云综合色影像（不用于星团定色）", credit: "ESO", source: "ESO", sourceId: "eso1510a", title: "Star cluster NGC 6193 and nebula NGC 6188", useForModelPalette: false },
  "Outer Arm Cepheid": { file: "outer-arm-cepheid.webp", kind: "observation", caption: "RS Puppis 与其反射星云光回波（环境光不用于光球定色）", credit: "NASA/GSFC", source: "NASA", sourceId: "GSFC_20171208_Archive_e001283", title: "Hubble Watches Super Star Create Holiday Light Show", useForModelPalette: false },
  "Outer Arm Blue Supergiant": { file: "outer-arm-blue-supergiant.webp", kind: "representative", caption: "Westerlund 1 星团及红特超巨星 Wd1-26（并非蓝超巨星）", credit: "NASA/ESA", source: "NASA", sourceId: "GSFC_20171208_Archive_e000123", title: "Hubble Hones In on a Hypergiant's Home", useForModelPalette: false },
  "Bellatrix": { file: "bellatrix.webp", kind: "representative", caption: "帕瑞纳天文台上空猎户座宽视场影像（未分辨参宿五光球）", credit: "ESO", source: "ESO", sourceId: "potw2009a", title: "Orion in the sky over Paranal", useForModelPalette: false },
  "Betelgeuse": { file: "betelgeuse.webp", kind: "observation", caption: "参宿四 ALMA 毫米波观测（不是可见光球颜色）", credit: "ALMA (ESO/NAOJ/NRAO)/E. O’Gorman/P. Kervella", source: "ESO", sourceId: "potw1726a", title: "Betelgeuse captured by ALMA", useForModelPalette: false },
  "Rigel": { file: "rigel.webp", kind: "representative", caption: "帕瑞纳天文台上空猎户座宽视场影像（未分辨参宿七光球）", credit: "ESO/ Y. Beletsky", source: "ESO", sourceId: "paranal_orion_cc_8bit", title: "Orion above the VLT", useForModelPalette: false },
  "Orion's Belt": { file: "orions-belt.webp", kind: "observation", caption: "火焰星云、马头星云等区域的 WISE 红外拼图（不是腰带三星）", credit: "NASA/JPL-Caltech/UCLA", source: "NASA", sourceId: "PIA13448", title: "A Flame in Orion Belt", useForModelPalette: false },
  "Saiph": { file: "saiph.webp", kind: "representative", caption: "猎户座红外环境影像（未分辨参宿六光球）", credit: "NASA/ESA/JPL-Caltech/IRAM", source: "NASA", sourceId: "PIA13959", title: "Orion Rainbow of Infrared Light", useForModelPalette: false },
};
