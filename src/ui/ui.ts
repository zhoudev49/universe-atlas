/** UI 装配：时间栏、信息卡、搜索、数据来源标注、场景切换按钮。 */

import { BODIES, MOON, type SolarViewKey } from '../astro/bodies';
import { formatKm, formatLightTime, moonNow, planetNow } from '../astro/observations';
import type { EphemerisService } from '../astro/ephemeris';
import { CACHE_TTL } from '../astro/ephemeris';
import { notableKnowledge, regionKnowledge } from '../knowledge/adapters';
import { SOLAR_KNOWLEDGE, SOLAR_TOUR, type KnowledgeAction, type KnowledgeCard, type KnowledgeSource } from '../knowledge/solar';
import { REGIONS, type GalaxyRegion, type NotableStar } from '../scenes/galaxy/regions';
import { NOTABLE_PHOTOS, NOTABLE_PHOTO_KIND_LABEL } from '../scenes/galaxy/notablePhotos';
import type { TimeController } from '../astro/time';
import type { SceneManager } from '../core/SceneManager';
import type { GalaxyScene } from '../scenes/galaxy/GalaxyScene';
import type { RegionDetailScene } from '../scenes/galaxy/RegionDetailScene';
import type { SolarScene } from '../scenes/solar/SolarScene';
import { $, hydrateIcons, toast } from './dom';
import * as I from './icons';

export interface UIDeps {
  time: TimeController;
  ephem: EphemerisService;
  manager: SceneManager;
  solar: SolarScene;
  galaxy: GalaxyScene;
  regionScene: RegionDetailScene;
  enterSolar(): void;
  backToGalaxy(): void;
  enterRegion(key: string, star?: NotableStar): void;
}

interface SearchItem {
  label: string;
  sub: string;
  kind: 'region' | 'planet' | 'star' | 'sun' | 'notable';
  icon: (cls?: string) => string;
  match: string;
  run(): void;
}

type InfoKind = 'body' | 'moon' | 'sun' | 'region' | 'notable';

const KIND_LABEL: Record<InfoKind, string> = {
  body: '行星档案', moon: '卫星档案', sun: '恒星档案', region: '银河系结构', notable: '代表天体',
};

const NOTABLE_ALIASES: Record<string, string> = {
  'Sagittarius A*': 'sgr a sag a star',
  'S2 Star': 's2 s02',
  'RGB Star': '红巨星 rgb',
  'RR Lyrae Variable': '天琴座 rr 变星 rr',
  'The Sun': '太阳 sun sol',
  'Sirius': '天狼星 sirius',
  'Alpha Centauri': '南门二 alpha centauri',
  'Vega': '织女星 vega',
  'Arcturus': '大角星 arc',
  'Cepheid Variable': '造父变星 cepheid',
  'Garnet Star': '造父四 garnet',
  'Double Cluster': '英仙座双星团 double',
  'Heart Nebula': '心脏星云 heart ic 1805',
  'Mirfak': '天船三 mirfak',
  'Soul Nebula': '灵魂星云 soul ic 1848',
  'Crab Nebula': '蟹状星云 crab m1',
  'Algol': '大陵五 algol',
  'Lagoon Nebula': '礁湖星云 lagoon m8',
  'Trifid Nebula': '三叶星云 trifid m20',
  'Eagle Nebula': '鹰星云 eagle m16 pillars',
  'Kaus Borealis': '箕宿二 kaus',
  'Eta Carinae': '海山二 eta carinae homunculus',
  'Nunki': '斗宿四 nunki',
  'Delta Scuti': '盾牌座 delta delta scuti',
  'UY Scuti': '盾牌座 uy uy scuti',
  'Wolf-Rayet Star': '沃尔夫 拉叶星 wr wr124 m1-67',
  'RSGC1': '红超巨星团 rsgc1',
  'Jewel Box': '宝石盒星团 jewel',
  'Stephenson 2-18': '史蒂芬森 stephenson st2',
  'Outer Arm H II Region': '外臂 h2 h ii 区 ionization',
  'Outer Arm Molecular Cloud': '外臂分子云 molecular',
  'Outer Arm Open Cluster': '外臂疏散星团 open cluster',
  'Outer Arm Cepheid': '外臂造父变星',
  'Outer Arm Blue Supergiant': '外臂蓝超巨星 blue supergiant',
  'Bellatrix': '参宿五 bellatrix',
  'Betelgeuse': '参宿四 betelgeuse',
  'Rigel': '参宿七 rigel',
  "Orion's Belt": '猎户座腰带三星 orion belt',
  'Orion Nebula': '猎户座大星云 orion nebula m42',
  'Saiph': '参宿六 saiph',
};

const starAliases = (star: NotableStar): string => NOTABLE_ALIASES[star.en] ?? '';

export class UI {
  private selected: SolarViewKey | null = null;
  private lastInfoUpdate = 0;
  private lastLiveKey = '';
  /** 进入太阳系时自动把时间流速切到 1秒=1周（实时下公转肉眼不可见）；离开时恢复现实时钟 */
  private autoWarp = false;
  private lastClockText = '';
  private lastSourceText = '';
  private lastSourceClass = '';
  private currentInfoKind: InfoKind = 'body';
  private currentRegion: GalaxyRegion | null = null;
  private lastGuideKey = '';
  private tourActive = false;
  private tourIndex = 0;

  constructor(private deps: UIDeps) {
    hydrateIcons(document);
    this.wireTimeBar();
    this.wireTimePanel();
    this.wireDisplayToggles();
    this.wireInfoPanel();
    this.wireTour();
    this.wireSearch();
    this.wireSceneButtons();
    this.syncHint();
  }

  // ---------- 时间栏 ----------

  /** 时间轨道挡位：索引 → 每真实秒推进的模拟秒数 */
  private static readonly SPEEDS = [0, 60, 3600, 86400, 604800, 2592000];
  private static readonly SPEED_LABELS = ['实时', '1秒 = 1分钟', '1秒 = 1小时', '1秒 = 1天', '1秒 = 1周', '1秒 = 1月'];

  private wireTimeBar(): void {
    const { time } = this.deps;
    const btnPause = $('btn-pause');
    const btnReverse = $('btn-reverse');
    const slider = $<HTMLInputElement>('speed-slider');

    btnPause.addEventListener('click', () => {
      time.pause();
      this.syncTimeControls();
    });
    btnReverse.addEventListener('click', () => {
      time.toggleReverse();
      this.syncTimeControls();
    });
    // 时间轨道滑条：拖动选择流速（手动操作后不再自动变速）
    slider.addEventListener('input', () => {
      const warp = UI.SPEEDS[Number(slider.value)] ?? 0;
      this.autoWarp = false;
      time.setWarp(warp);
      this.syncTimeControls();
    });
    $('btn-now').addEventListener('click', (e) => {
      e.stopPropagation(); // 时间行整体点击用于展开跳转面板，不在这里切换
      time.goNow();
      this.autoWarp = false;
      this.syncTimeControls();
    });
  }

  private clockEl = $('sim-clock-text');

  // ---------- 显示开关 ----------

  private wireDisplayToggles(): void {
    const { solar } = this.deps;
    const btnScale = $('btn-scale');
    btnScale.addEventListener('click', () => {
      const next = solar.scaleMode === 'visual' ? 'true' : 'visual';
      solar.setScaleMode(next);
      this.syncScaleControl();
      this.syncHint();
      this.updateScaleGuide(true);
      toast(next === 'true' ? '真实比例：行星只是几粒尘埃，感受太空的空旷' : '观赏比例：行星尺寸按距离自适应放大');
    });
    $('chk-orbits').addEventListener('change', (e) => {
      solar.setOrbitsVisible((e.target as HTMLInputElement).checked);
    });
    $('chk-labels').addEventListener('change', (e) => {
      solar.setLabelsVisible((e.target as HTMLInputElement).checked);
    });
  }

  private syncScaleControl(): void {
    const real = this.deps.solar.scaleMode === 'true';
    $('btn-scale-label').textContent = real ? '真实比例' : '观赏比例';
    $('btn-scale').classList.toggle('active', real);
    $('btn-scale').title = real ? '当前：真实比例（点击切换观赏比例）' : '当前：观赏比例（点击切换真实比例）';
  }

  private syncHint(): void {
    const scene = this.deps.manager.current?.name;
    const hint = $('hint');
    if (!hint) return;
    if (scene === 'solar') {
      hint.textContent = this.deps.solar.scaleMode === 'true'
        ? '真实比例 · 行星只是几粒尘埃 · 滚轮缩放探索'
        : '滚轮缩放 · 拖拽旋转 · 点击天体查看详情';
    } else if (scene === 'region') {
      hint.textContent = '拖动旋转 · 滚轮缩放 · 点击天体进入 3D 近景';
    } else {
      hint.textContent = '自动旋转展示 · 悬停查看区块 · 点击进入详情';
    }
  }

  private timeFlowLabel(): string {
    const { time } = this.deps;
    if (time.followReal) return '现实时间';
    if (time.warp === 0) return '时间已暂停';
    const mag = Math.abs(time.warp);
    const idx = UI.SPEEDS.indexOf(mag);
    const label = idx >= 0 ? UI.SPEED_LABELS[idx] : `1 秒 = ${mag.toLocaleString('zh-CN')} 秒`;
    return label + (time.warp < 0 ? '（倒流）' : '');
  }

  private updateScaleGuide(force = false): void {
    const scene = this.deps.manager.current?.name;
    let title = '银河系全景';
    let scale = '1 场景单位 = 1 光年';
    let model = '旋臂为风格化重建，用于理解银河系结构；太阳位置取 R₀ ≈ 8.18 kpc。';
    let reference = `当前时间：${this.timeFlowLabel()} · 光横穿银河系直径约需 10 万年。`;
    if (scene === 'solar') {
      const real = this.deps.solar.scaleMode === 'true';
      title = real ? '太阳系 · 真实比例' : '太阳系 · 观赏比例';
      scale = '1 场景单位 = 0.01 AU';
      model = real ? '行星按真实半径绘制，因此只是几粒尘埃。' : '行星半径经压缩放大，轨道距离保持相对比例。';
      reference = `当前时间：${this.timeFlowLabel()} · 阳光到地球约 8 分 20 秒。`;
    } else if (scene === 'region') {
      if (this.currentInfoKind === 'notable') {
        title = '参考影像与 3D 代表天体';
        scale = '程序化三维星体';
        model = '参考 NASA / ESO 观测、艺术构想或同类天体资料，按恒星类型和形态重建可旋转的三维模型；资料卡保留影像与来源对照。';
        reference = '拖动旋转 · 滚轮缩放 · 点击空白返回区域说明。';
      } else {
        title = '银河系区块 · 放大视图';
        scale = '风格化旋臂放大';
        model = '旋臂为对数螺线风格化重建，用于理解结构，不是实测星图。';
        reference = '1 千秒差距 ≈ 3,262 光年。';
      }
    }
    const key = `${title}|${scale}|${model}|${reference}`;
    if (!force && key === this.lastGuideKey) return;
    this.lastGuideKey = key;
    $('sg-title').textContent = title;
    $('sg-scale').textContent = scale;
    $('sg-model').textContent = model;
    $('sg-ref').textContent = reference;
  }

  // ---------- 信息面板 ----------

  private wireInfoPanel(): void {
    $('info-close').addEventListener('click', () => this.hideInfo());
    $('btn-unfollow').addEventListener('click', () => {
      this.deps.solar.follow(null);
      $('btn-unfollow').classList.add('hidden');
    });
    const overview = $('btn-region-overview');
    if (overview) {
      overview.addEventListener('click', () => {
        if (this.currentRegion) this.showRegionInfo(this.currentRegion);
      });
    }
    $('info-explore').addEventListener('click', (e) => {
      const button = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-action-index]');
      if (!button || this.selected === null) return;
      const action = SOLAR_KNOWLEDGE[this.selected].actions[Number(button.dataset.actionIndex)];
      if (action) this.runKnowledgeAction(action);
    });
  }

  private runKnowledgeAction(action: KnowledgeAction): void {
    if (action.id === 'toggle-scale') {
      $('btn-scale').click();
      return;
    }
    if (action.id === 'set-warp' && action.warp) {
      const { time } = this.deps;
      this.autoWarp = false;
      time.followReal = false;
      time.warp = action.warp;
      this.syncTimeControls();
      this.updateScaleGuide(true);
      toast(action.hint || action.label);
    }
  }

  private renderNotableList(region: GalaxyRegion): void {
    const box = $('info-notable');
    const list = region.notable ?? [];
    if (!list.length) {
      box.innerHTML = `<div class="n-hint">${I.telescope()}<span>该区域暂无编号的代表天体，可继续缩放到旋臂上寻找恒星。</span></div>`;
      return;
    }
    box.innerHTML =
      `<div class="n-hint">${I.pointer()}<span>点击场景中的标记查看天体档案，点击空白处返回本页说明</span></div>` +
      `<div class="n-chips">${list.map((s) => {
        const dot = s.rgb.split(',').map((n) => Number(n)).join(',');
        return `<span class="n-chip"><i style="background:rgb(${dot});box-shadow:0 0 6px rgba(${dot},.8)"></i>${s.name}</span>`;
      }).join('')}</div>`;
  }

  private metricRow(metric: KnowledgeCard['metrics'][number]): string {
    const note = metric.compare ? `<small>${this.escapeHtml(metric.compare)}</small>` : '';
    return `<span class="k">${this.escapeHtml(metric.label)}</span><span class="v">${this.escapeHtml(metric.value)}${note}</span>`;
  }

  private renderSources(container: HTMLElement, sources: KnowledgeSource[]): void {
    container.classList.toggle('hidden', !sources.length);
    container.innerHTML = sources.length
      ? `<span class="src-label">来源</span>${sources.map((s) => `<a href="${s.url}" target="_blank" rel="noopener noreferrer">${this.escapeHtml(s.label)}</a>`).join('')}`
      : '';
  }

  private renderKnowledgeCard(card: KnowledgeCard, options: { kindLabel: string; metricsTitle: string }): void {
    $('info-kind').textContent = options.kindLabel;
    $('info-name').textContent = card.title;
    $('info-en').textContent = card.subtitle;
    const hook = $('info-hook');
    hook.textContent = card.hook;
    hook.classList.toggle('hidden', !card.hook);
    $('info-desc').textContent = card.summary;
    $('info-explore').innerHTML = card.actions.map((action, index) => (
      `<button class="explore-action" type="button" data-action-index="${index}">` +
      `<span class="ea-text"><span class="ea-label">${this.escapeHtml(action.label)}</span><small>${this.escapeHtml(action.hint)}</small></span>` +
      `<span data-icon="arrowRight"></span></button>`
    )).join('');
    hydrateIcons($('info-explore'));
    $('info-sections').innerHTML = card.sections.map((section) => (
      `<section class="knowledge-section"><h4>${this.escapeHtml(section.title)}</h4><p>${this.escapeHtml(section.body)}</p></section>`
    )).join('');
    const termsBlock = $('info-terms-block');
    termsBlock.classList.toggle('hidden', !card.terms.length);
    $('info-terms').innerHTML = card.terms.map((term) => (
      `<details class="glossary-term"><summary>${this.escapeHtml(term.term)}</summary><p>${this.escapeHtml(term.definition)}</p></details>`
    )).join('');
    this.renderSources($('info-sources'), card.sources);
    $('info-phys-title').textContent = options.metricsTitle;
    $('info-phys').innerHTML = card.metrics.map((metric) => this.metricRow(metric)).join('');
    $('info').scrollTop = 0;
  }

  showInfo(target: SolarViewKey): void {
    this.selected = target;
    this.currentInfoKind = target === 'sun' ? 'sun' : target === 'moon' ? 'moon' : 'body';
    this.currentRegion = null;
    $('info-photo-block').classList.add('hidden');
    this.renderKnowledgeCard(SOLAR_KNOWLEDGE[target], { kindLabel: KIND_LABEL[this.currentInfoKind], metricsTitle: '关键数字' });
    $('info-live-block').classList.remove('hidden');
    $('info-live-block').querySelector('h3')!.innerHTML = '<span class="live-dot"></span>当前观测';
    $('info-notable-block').classList.add('hidden');
    $('btn-region-overview').classList.add('hidden');
    $('info').classList.remove('hidden');
    this.lastLiveKey = '';
    this.updateLiveInfo(true);
    this.updateScaleGuide(true);
  }

  hideInfo(): void {
    this.selected = null;
    $('info-photo-block').classList.add('hidden');
    $('info').classList.add('hidden');
    $('btn-unfollow').classList.add('hidden');
  }

  /** 区域资料卡（区块详情页展示） */
  showRegionInfo(region: GalaxyRegion): void {
    this.currentRegion = region;
    this.currentInfoKind = 'region';
    this.selected = null;
    $('info-photo-block').classList.add('hidden');
    this.renderKnowledgeCard(regionKnowledge(region), { kindLabel: KIND_LABEL[this.currentInfoKind], metricsTitle: '结构参数' });
    $('info-live-block').classList.add('hidden');
    // 整体说明不含逐星描述：星体详情通过点击场景中的标记查看
    $('info-notable-block').classList.remove('hidden');
    this.renderNotableList(region);
    $('btn-region-overview').classList.add('hidden');
    $('info').classList.remove('hidden');
    this.updateScaleGuide(true);
  }

  /** 代表天体详情（点击 3D 标记后展示） */
  showNotableInfo(star: NotableStar): void {
    this.currentInfoKind = 'notable';
    this.renderKnowledgeCard(notableKnowledge(star), { kindLabel: KIND_LABEL[this.currentInfoKind], metricsTitle: '天体参数' });
    const meta = NOTABLE_PHOTOS[star.en];
    const photoBlock = $('info-photo-block');
    if (meta) {
      const img = $<HTMLImageElement>('info-photo-img');
      img.src = `textures/notables/${meta.file}`;
      img.alt = `${star.name} 真实参考影像`;
      $('info-photo-caption').textContent =
        `${meta.caption} · ${NOTABLE_PHOTO_KIND_LABEL[meta.kind]} · 影像来源/署名：${meta.credit}`;
      photoBlock.classList.remove('hidden');
    } else {
      photoBlock.classList.add('hidden');
    }
    $('info-live-block').classList.remove('hidden');
    $('info-live-block').querySelector('h3')!.textContent = '三维交互';
      $('info-live').innerHTML =
      this.row('查看方式', '拖动旋转 · 滚轮缩放（可查看完整三维星体）') +
      this.row('模型说明', meta
        ? `${meta.useForModelPalette === false ? '依据光谱型与观测结构说明制作的' : '参考影像色调重建的'}程序化 3D 星体（${NOTABLE_PHOTO_KIND_LABEL[meta.kind]}，可旋转查看完整三维结构）`
        : '程序化三维重建，非实测三维形态');
    $('info-notable-block').classList.add('hidden');
    $('btn-region-overview').classList.toggle('hidden', !this.currentRegion);
    $('info').classList.remove('hidden');
    this.selected = null;
    this.updateScaleGuide(true);
  }

  private row(k: string, v: string): string {
    return `<span class="k">${k}</span><span class="v">${v}</span>`;
  }

  private formatEventTime(ms: number): string {
    const d = new Date(ms);
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  private updateLiveInfo(force = false): void {
    if (!this.selected) return;
    const now = performance.now();
    if (!force && now - this.lastInfoUpdate < 400) return;
    this.lastInfoUpdate = now;
    const { solar, time } = this.deps;
    const dateMs = time.dateMs;
    const inWin = this.inWindow();
    let html = '';
    if (this.selected === 'sun') {
      const earth = solar.liveInfo('earth', dateMs);
      html =
        this.row('当前日地距离', `${earth.r.toFixed(4)} AU`) +
        this.row('阳光到地球', formatLightTime(earth.r * 499.004784)) +
        this.row('光谱型', 'G2V 主序星') +
        this.row('数据来源', inWin ? 'JPL 采样 + 天文计算' : 'astronomy-engine 实时算');
    } else if (this.selected === 'moon') {
      const moon = moonNow(dateMs);
      html =
        this.row('当前月相', `${moon.phaseName} · 照亮 ${Math.round(moon.illumination * 100)}%`) +
        this.row('当前地月距', formatKm(moon.distanceKm)) +
        this.row('下次满月', this.formatEventTime(moon.nextFullMs)) +
        this.row('下次新月', this.formatEventTime(moon.nextNewMs));
    } else if (this.selected === 'earth') {
      const info = solar.liveInfo('earth', dateMs);
      html =
        this.row('当前日地距离', `${info.r.toFixed(4)} AU`) +
        this.row('日心黄经', `${info.lonDeg.toFixed(2)}°`) +
        this.row('阳光到地球', formatLightTime(info.r * 499.004784)) +
        this.row('数据来源', inWin ? 'JPL 采样插值' : 'astronomy-engine 实时算');
    } else {
      const info = solar.liveInfo(this.selected, dateMs);
      const extra = planetNow(this.selected, dateMs);
      const mag = extra.magnitude.toFixed(1).replace('-', '−');
      html =
        this.row('当前日心距', `${info.r.toFixed(3)} AU`) +
        this.row('日心黄经', `${info.lonDeg.toFixed(2)}°`) +
        this.row('当前距地球', formatKm(extra.distanceKm)) +
        this.row('视星等', `约 ${mag} 等`) +
        this.row('受光比例', `${Math.round(extra.illumination * 100)}%`) +
        this.row('数据来源', inWin ? 'JPL 采样 + 实时计算' : 'astronomy-engine 实时算');
    }
    if (!force && html === this.lastLiveKey) return;
    this.lastLiveKey = html;
    $('info-live').innerHTML = html;
  }

  private inWindow(): boolean {
    const { ephem, time } = this.deps;
    const s = ephem.status;
    return s.winStart <= time.dateMs && time.dateMs <= s.winEnd;
  }

  private wireTour(): void {
    $('btn-tour').addEventListener('click', () => {
      if (this.tourActive) this.endTour();
      else this.startTour();
    });
    $('tour-close').addEventListener('click', () => this.endTour());
    $('tour-prev').addEventListener('click', () => {
      if (this.tourIndex > 0) this.goTourStop(this.tourIndex - 1);
    });
    $('tour-next').addEventListener('click', () => {
      if (this.tourIndex >= SOLAR_TOUR.length - 1) this.endTour();
      else this.goTourStop(this.tourIndex + 1);
    });
    $('tour-dots').addEventListener('click', (e) => {
      const dot = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-tour-index]');
      if (dot) this.goTourStop(Number(dot.dataset.tourIndex));
    });
  }

  startTour(): void {
    if (this.deps.manager.current?.name !== 'solar') return;
    this.hideInfo();
    this.tourActive = true;
    $('tour-panel').classList.remove('hidden');
    $('btn-tour').classList.add('active');
    $('btn-tour-label').textContent = '结束导览';
    this.goTourStop(0);
  }

  private goTourStop(index: number): void {
    if (!this.tourActive) return;
    this.tourIndex = Math.max(0, Math.min(SOLAR_TOUR.length - 1, index));
    const stop = SOLAR_TOUR[this.tourIndex];
    const { solar, time } = this.deps;
    this.autoWarp = false;
    time.followReal = false;
    time.warp = stop.view.warp;
    this.syncTimeControls();
    solar.setTourView(stop.view);
    this.renderTour();
    this.updateScaleGuide(true);
  }

  private renderTour(): void {
    const stop = SOLAR_TOUR[this.tourIndex];
    $('tour-counter').textContent = `太阳系导览 ${this.tourIndex + 1} / ${SOLAR_TOUR.length}`;
    $('tour-kicker').textContent = stop.kicker;
    $('tour-title').textContent = stop.title;
    $('tour-body').textContent = stop.body;
    $('tour-insight').textContent = stop.insight;
    $('tour-dots').innerHTML = SOLAR_TOUR.map((item, index) => (
      `<button class="tour-dot ${index === this.tourIndex ? 'active' : index < this.tourIndex ? 'done' : ''}" type="button" ` +
      `data-tour-index="${index}" aria-label="第 ${index + 1} 站：${this.escapeHtml(item.title)}"` +
      `${index === this.tourIndex ? ' aria-current="step"' : ''}></button>`
    )).join('');
    $<HTMLButtonElement>('tour-prev').disabled = this.tourIndex === 0;
    $('tour-next').textContent = this.tourIndex === SOLAR_TOUR.length - 1 ? '完成导览' : '下一站';
    $('tour-source').innerHTML = `参考：${stop.sources.map((s) => `<a href="${s.url}" target="_blank" rel="noopener noreferrer">${this.escapeHtml(s.label)}</a>`).join(' · ')}`;
    $('tour-panel').scrollTop = 0;
  }

  private dismissTourUi(): void {
    this.tourActive = false;
    $('tour-panel').classList.add('hidden');
    $('btn-tour').classList.remove('active');
    $('btn-tour-label').textContent = '知识导览';
  }

  cancelTourForSelection(): void {
    if (this.tourActive) this.dismissTourUi();
  }

  isTourActive(): boolean {
    return this.tourActive;
  }

  endTour(): void {
    if (!this.tourActive) return;
    this.dismissTourUi();
    const { solar, time } = this.deps;
    this.autoWarp = false;
    time.followReal = false;
    time.warp = 0;
    this.syncTimeControls();
    if (this.deps.manager.current?.name === 'solar') solar.resetTourView();
    this.syncScaleControl();
    this.syncHint();
    this.updateScaleGuide(true);
    toast('已退出导览，回到太阳系总览');
  }

  // ---------- 搜索 ----------

  private wireSearch(): void {
    const input = $<HTMLInputElement>('search-input');
    const list = $('search-results');
    const clearBtn = $('search-clear');
    let items: SearchItem[] = [];
    let index: SearchItem[] | null = null;
    let active = 0;

    const ensureIndex = (): SearchItem[] => {
      if (!index) index = this.buildSearchIndex();
      return index;
    };

    const close = (): void => {
      list.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false');
      active = 0;
    };

    const highlight = (text: string, q: string): string => {
      const i = text.toLowerCase().indexOf(q);
      if (i < 0 || !q) return this.escapeHtml(text);
      return this.escapeHtml(text.slice(0, i)) + '<mark>' + this.escapeHtml(text.slice(i, i + q.length)) + '</mark>' + this.escapeHtml(text.slice(i + q.length));
    };

    const run = (it: SearchItem | undefined): void => {
      if (!it) return;
      this.cancelTourForSelection();
      it.run();
      close();
      input.blur();
    };

    const setActive = (i: number): void => {
      if (!items.length) return;
      active = (i + items.length) % items.length;
      list.querySelectorAll<HTMLLIElement>('li').forEach((li) => {
        const on = Number(li.dataset.i) === active;
        li.classList.toggle('active', on);
        li.setAttribute('aria-selected', String(on));
        if (on) li.scrollIntoView({ block: 'nearest' });
      });
    };

    const render = (): void => {
      const q = input.value.trim().toLowerCase();
      clearBtn.classList.toggle('hidden', !input.value);
      if (!q) { items = []; close(); return; }
      const pool = ensureIndex();
      items = pool.filter((it) => it.match.includes(q)).slice(0, 12);
      if (!items.length) {
        items = [];
        list.innerHTML = `<li class="search-empty" role="presentation">没有找到匹配的天体<small>试试：地球、木星、太阳、天狼星、英仙臂</small></li>`;
        list.classList.remove('hidden');
        input.setAttribute('aria-expanded', 'true');
        return;
      }
      active = 0;
      list.innerHTML = items
        .map((it, i) => `<li role="option" aria-selected="${i === 0}" data-i="${i}" class="${i === 0 ? 'active' : ''}"><span class="res-label">${it.icon()}<span>${highlight(it.label, q)}</span></span><span class="kind ${it.kind}">${this.escapeHtml(it.sub)}</span></li>`)
        .join('');
      list.classList.remove('hidden');
      input.setAttribute('aria-expanded', 'true');
      for (const li of list.querySelectorAll<HTMLLIElement>('li[data-i]')) {
        li.addEventListener('click', () => run(items[Number(li.dataset.i)]));
        li.addEventListener('pointerenter', () => setActive(Number(li.dataset.i)));
      }
    };

    input.addEventListener('input', render);
    input.addEventListener('focus', () => {
      ensureIndex();
      if (input.value) render();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { setActive(active + 1); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { setActive(active - 1); } }
      else if (e.key === 'Enter') { e.preventDefault(); if (items.length) run(items[active] ?? items[0]); }
      else if (e.key === 'Escape') { close(); input.blur(); }
    });
    clearBtn.addEventListener('click', () => { input.value = ''; input.focus(); render(); });
    document.addEventListener('pointerdown', (e) => {
      if (!(e.target as HTMLElement).closest('#search-box')) close();
    });
    // 快捷键：/ 或 Ctrl/⌘+K 聚焦搜索
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        input.focus();
        input.select();
      }
    });
    // 星表异步加载完成后使索引失效
    window.addEventListener('universe:catalog-ready', () => { index = null; });
  }

  private escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  private buildSearchIndex(): SearchItem[] {
    const { solar, galaxy, regionScene, manager } = this.deps;
    const items: SearchItem[] = [];

    // 银河系区块（区域详情页）
    for (const region of REGIONS) {
      if (region.clickable) {
        items.push({
          label: `${region.name} ${region.nameEn}`, sub: '银河系区块', kind: 'region', icon: I.orbit,
          match: `${region.name} ${region.nameEn} ${region.key}`.toLowerCase(),
          run: () => this.deps.enterRegion(region.key),
        });
      }
      for (const e of regionScene.searchEntries(region)) {
        const star = region.notable?.find((item) => item.en === e.name || item.name === e.name);
        if (!star) continue;
        items.push({
          label: star.name, sub: '代表天体 · ' + region.name, kind: 'notable', icon: I.star,
          match: `${e.name} ${e.match} ${starAliases(star)}`.toLowerCase(),
          run: () => this.deps.enterRegion(region.key, star),
        });
      }
    }
    items.push({
      label: '太阳系（你的位置）', sub: '太阳系', kind: 'sun', icon: I.sun,
      match: '太阳系 太阳 sun sol solar 你的位置',
      run: () => { this.deps.enterSolar(); solar.select('sun'); this.showInfo('sun'); },
    });
    for (const b of BODIES) {
      items.push({
        label: `${b.name} ${b.nameEn}`, sub: '行星', kind: 'planet', icon: I.planet,
        match: `${b.name} ${b.nameEn} ${b.key}`.toLowerCase(),
        run: () => {
          const go = (): void => {
            solar.selectedKey = b.key;
            solar.select(b.key);
            solar.follow(b.key);
            this.showInfo(b.key);
            $('btn-unfollow').classList.remove('hidden');
          };
          if (manager.current.name !== 'solar') {
            this.deps.enterSolar();
            setTimeout(go, 600);
          } else go();
        },
      });
    }
    items.push({
      label: `${MOON.name} ${MOON.nameEn}`, sub: '卫星', kind: 'planet', icon: I.planet,
      match: '月球 月亮 moon satellite 卫星',
      run: () => {
        const go = (): void => {
          solar.selectedKey = 'moon';
          solar.select('moon');
          solar.follow('moon');
          this.showInfo('moon');
          $('btn-unfollow').classList.remove('hidden');
        };
        if (manager.current.name !== 'solar') {
          this.deps.enterSolar();
          setTimeout(go, 600);
        } else go();
      },
    });
    for (const e of galaxy.searchEntries()) {
      if (e.kind === 'sun') continue;
      items.push({
        label: e.name, sub: '恒星（银河系）', kind: 'star', icon: I.star,
        match: `${e.name} ${e.match ?? ''}`.toLowerCase(),
        run: () => {
          const fly = (): void => galaxy.flyToEntry(e);
          if (manager.current.name !== 'galaxy') {
            this.deps.backToGalaxy();
            setTimeout(fly, 700);
          } else fly();
        },
      });
    }
    return items;
  }

  // ---------- 场景按钮 ----------

  private wireSceneButtons(): void {
    $('btn-enter-solar').addEventListener('click', () => this.deps.enterSolar());
    $('btn-back-galaxy').addEventListener('click', () => this.deps.backToGalaxy());
    $('btn-traces').addEventListener('click', () => {
      this.deps.galaxy.toggleTraces();
      $('btn-traces').classList.toggle('active', this.deps.galaxy.tracesOnState());
    });
  }

  onSceneChanged(): void {
    const scene = this.deps.manager.current.name;
    const inSolar = scene === 'solar';
    const inGalaxy = scene === 'galaxy';
    const inRegion = scene === 'region';
    if (!inSolar && this.tourActive) {
      this.dismissTourUi();
      this.autoWarp = false;
      this.deps.time.goNow();
    }
    // 进入太阳系且时钟仍为"实时"：自动切到 1秒=1周，让行星公转肉眼可见；离开时恢复现实时钟
    if (inSolar && this.deps.time.followReal) {
      this.deps.time.setWarp(604800);
      this.autoWarp = true;
    } else if (!inSolar && this.autoWarp) {
      this.autoWarp = false;
      this.deps.time.goNow();
    }
    this.syncTimeControls();
    $('btn-enter-solar').classList.toggle('hidden', !(inGalaxy || inRegion));
    $('btn-traces').classList.toggle('hidden', !inGalaxy);
    $('btn-tour').classList.toggle('hidden', !inSolar);
    // 区域详情页与太阳系都要有"返回银河系"入口
    $('btn-back-galaxy').classList.toggle('hidden', !(inSolar || inRegion));
    // 场景切换后清理上一场景的残留面板，避免信息卡停留在错误天体上
    if (inGalaxy) this.hideInfo();
    if (inSolar && this.currentInfoKind !== 'body' && this.currentInfoKind !== 'moon' && this.currentInfoKind !== 'sun') this.hideInfo();
    if (!inSolar) $('btn-unfollow').classList.add('hidden');
    // 右下角的 比例 / 轨道线 / 标签 是太阳系专属开关：其它场景隐藏（保留占位不挪版），
    // 并按太阳系里的真实开关状态回填勾选，避免在银河系里空点或在尚未构建太阳系时改坏状态。
    const viewBar = document.querySelector<HTMLElement>('.tb-view');
    if (viewBar) {
      viewBar.style.visibility = inSolar ? '' : 'hidden';
      viewBar.style.pointerEvents = inSolar ? '' : 'none';
    }
    const solar = this.deps.solar;
    $<HTMLInputElement>('chk-orbits').checked = solar.showOrbits;
    $<HTMLInputElement>('chk-labels').checked = solar.showLabels;
    this.syncScaleControl();
    this.syncHint();
    this.updateScaleGuide(true);
  }

  /** 让时间栏 UI 与 TimeController 状态同步（自动变速/倒流后调用） */
  private syncTimeControls(): void {
    const t = this.deps.time;
    const mag = Math.abs(t.warp);
    const idx = UI.SPEEDS.indexOf(mag);
    const slider = $<HTMLInputElement>('speed-slider');
    const paused = !t.followReal && t.warp === 0;
    let label = '';
    if (idx >= 0) {
      slider.value = String(idx);
      slider.style.setProperty('--fill', `${(idx / (UI.SPEEDS.length - 1)) * 100}%`);
      label = (paused ? '已暂停' : UI.SPEED_LABELS[idx]) + (t.warp < 0 ? '（倒流）' : '');
    } else {
      // 自定义流速：滑条停在最近挡位，标签显示真实数值
      let closest = 0, bd = Infinity;
      UI.SPEEDS.forEach((v, i) => {
        const dd = Math.abs(v - mag);
        if (dd < bd) { bd = dd; closest = i; }
      });
      slider.value = String(closest);
      slider.style.setProperty('--fill', `${(closest / (UI.SPEEDS.length - 1)) * 100}%`);
      label = `1秒 = ${mag.toLocaleString()} 秒（自定义）` + (t.warp < 0 ? '（倒流）' : '');
    }
    $('speed-label').textContent = label;
    slider.setAttribute('aria-valuetext', label);
    $('btn-reverse').classList.toggle('active', t.warp < 0);
    $('btn-reverse').setAttribute('aria-pressed', String(t.warp < 0));
    const playing = t.followReal || t.warp !== 0;
    const btnPause = $('btn-pause');
    btnPause.innerHTML = playing ? I.playerPause() : I.playerPlay();
    btnPause.title = playing ? '暂停时间' : '继续时间';
    btnPause.setAttribute('aria-label', btnPause.title);
    btnPause.setAttribute('aria-pressed', String(!playing));
  }

  // ---------- 时间跳转面板 ----------

  private wireTimePanel(): void {
    const time = this.deps.time;
    const panel = $('time-panel');
    const grid = $('tp-cal-grid');
    const label = $('tp-cal-label');
    const hourIn = $<HTMLInputElement>('tp-hour');
    const minuteIn = $<HTMLInputElement>('tp-minute');
    const p2 = (n: number): string => String(n).padStart(2, '0');
    const target = { y: 0, m: 0, d: 1, h: 0, mi: 0 };

    const readFrom = (ms: number): void => {
      const d = new Date(ms);
      target.y = d.getFullYear();
      target.m = d.getMonth();
      target.d = d.getDate();
      target.h = d.getHours();
      target.mi = d.getMinutes();
    };
    const syncTimeInputs = (): void => {
      hourIn.value = String(target.h);
      minuteIn.value = String(target.mi);
    };
    const renderGrid = (): void => {
      label.textContent = `${target.y} 年 ${target.m + 1} 月`;
      grid.textContent = '';
      const lead = (new Date(target.y, target.m, 1).getDay() + 6) % 7; // 周一为一周起点
      const days = new Date(target.y, target.m + 1, 0).getDate();
      const now = new Date();
      const isThisMonth = now.getFullYear() === target.y && now.getMonth() === target.m;
      const makeCell = (day: number, blank = false): void => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `tp-cal-cell${blank ? ' blank' : ''}`;
        if (blank) { btn.tabIndex = -1; btn.setAttribute('aria-hidden', 'true'); grid.appendChild(btn); return; }
        btn.textContent = String(day);
        btn.dataset.day = String(day);
        btn.classList.toggle('selected', day === target.d);
        btn.classList.toggle('today', isThisMonth && day === now.getDate());
        btn.addEventListener('click', () => {
          target.d = day;
          grid.querySelectorAll<HTMLButtonElement>('.tp-cal-cell').forEach((c) => {
            c.classList.toggle('selected', c.dataset.day === String(day));
          });
        });
        grid.appendChild(btn);
      };
      for (let i = 0; i < lead; i++) makeCell(0, true);
      for (let day = 1; day <= days; day++) makeCell(day);
      const tail = (7 - ((lead + days) % 7)) % 7;
      for (let i = 0; i < tail; i++) makeCell(0, true);
    };
    const open = (): void => {
      readFrom(time.dateMs);
      syncTimeInputs();
      renderGrid();
      panel.classList.remove('hidden');
      $('sim-clock').setAttribute('aria-expanded', 'true');
    };
    const close = (): void => {
      panel.classList.add('hidden');
      $('sim-clock').setAttribute('aria-expanded', 'false');
    };
    // 跳转后冻结在目标时刻（暂停/自动变速状态下都停住，避免下一帧又流走）
    const jumpTo = (ms: number): void => {
      this.autoWarp = false;
      if (time.followReal || time.warp !== 0) time.pause();
      time.jumpTo(ms);
      this.syncTimeControls();
    };
    const apply = (): void => {
      if (panel.classList.contains('hidden')) return;
      const date = new Date(target.y, target.m, target.d, target.h, target.mi);
      if (
        date.getFullYear() !== target.y || date.getMonth() !== target.m || date.getDate() !== target.d
        || date.getHours() !== target.h || date.getMinutes() !== target.mi
      ) {
        toast('请选择有效的日期与时间');
        return;
      }
      jumpTo(date.getTime());
      close();
      toast(`时间已跳转到 ${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())} ${p2(date.getHours())}:${p2(date.getMinutes())}`);
    };
    const readDigits = (raw: string, max: number): number | null => {
      const n = Number(raw);
      return Number.isFinite(n) && raw.trim().length > 0 && n >= 0 && n <= max ? n : null;
    };

    // 整条时间行（时钟 + 现在）点击即可展开/收起跳转面板
    const clockRow = document.querySelector<HTMLElement>('.tb-clock');
    clockRow?.addEventListener('click', () => (panel.classList.contains('hidden') ? open() : close()));
    $('tp-close').addEventListener('click', close);
    $('tp-apply').addEventListener('click', apply);
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest('#time-panel') && !t.closest('.tb-clock') && !panel.classList.contains('hidden')) close();
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Enter' && e.target === hourIn || e.key === 'Enter' && e.target === minuteIn) {
        e.preventDefault();
        apply();
      }
    });
    hourIn.addEventListener('change', () => {
      const v = readDigits(hourIn.value, 23);
      if (v === null) { hourIn.value = String(target.h); return; }
      target.h = v;
    });
    minuteIn.addEventListener('change', () => {
      const v = readDigits(minuteIn.value, 59);
      if (v === null) { minuteIn.value = String(target.mi); return; }
      target.mi = v;
    });
    $('tp-cal-prev').addEventListener('click', () => {
      target.m -= 1;
      if (target.m < 0) { target.m = 11; target.y -= 1; }
      const days = new Date(target.y, target.m + 1, 0).getDate();
      if (target.d > days) target.d = days;
      renderGrid();
    });
    $('tp-cal-next').addEventListener('click', () => {
      target.m += 1;
      if (target.m > 11) { target.m = 0; target.y += 1; }
      const days = new Date(target.y, target.m + 1, 0).getDate();
      if (target.d > days) target.d = days;
      renderGrid();
    });

    // 快捷预设：基于当前模拟时刻立即跳转
    panel.querySelectorAll<HTMLButtonElement>('.tp-presets button').forEach((b) => {
      b.addEventListener('click', () => {
        const p = b.dataset.p;
        if (p === 'now') { this.autoWarp = false; time.goNow(); this.syncTimeControls(); readFrom(time.dateMs); syncTimeInputs(); renderGrid(); return; }
        const d = new Date(time.dateMs);
        if (p === '-1y') d.setFullYear(d.getFullYear() - 1);
        else if (p === '1y') d.setFullYear(d.getFullYear() + 1);
        else if (p === '-1m') d.setMonth(d.getMonth() - 1);
        else if (p === '1m') d.setMonth(d.getMonth() + 1);
        readFrom(d.getTime());
        jumpTo(d.getTime());
        syncTimeInputs();
        renderGrid();
      });
    });
  }

  // ---------- 数据来源标注 ----------

  updateSourcePill(): void {
    const el = $('data-source');
    const s = this.deps.ephem.status;
    const fresh = Date.now() - s.fetchedAt <= CACHE_TTL;
    const inWin = this.inWindow();
    const text = `${s.label}${inWin ? '' : ' · 窗口外(本地计算)'}${fresh ? '' : ' · 已过期'}`;
    const cls = `pill ${s.source === 'jpl-live' && fresh ? 'ok' : 'warn'}`;
    if (text !== this.lastSourceText) {
      this.lastSourceText = text;
      const span = document.getElementById('data-source-text');
      if (span) span.textContent = text;
      else el.textContent = text;
      el.title = text;
    }
    if (cls !== this.lastSourceClass) {
      this.lastSourceClass = cls;
      el.className = cls;
    }
  }

  // ---------- 每帧 ----------

  tick(): void {
    const { time } = this.deps;
    const d = new Date(time.dateMs);
    const p = (n: number) => String(n).padStart(2, '0');
    const text = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    if (text !== this.lastClockText) {
      this.lastClockText = text;
      this.clockEl.textContent = text;
    }
    this.updateLiveInfo();
    this.updateScaleGuide();
  }
}
