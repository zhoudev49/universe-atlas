/** 把已有银河区块与代表天体数据适配为统一知识卡，资料卡渲染只认一种结构。 */

import type { GalaxyRegion, NotableStar } from '../scenes/galaxy/regions';
import type { KnowledgeCard } from './solar';
import { GALAXY_NOTABLE_KNOWLEDGE, GALAXY_REGION_KNOWLEDGE } from './galaxy';

export function regionKnowledge(region: GalaxyRegion): KnowledgeCard {
  const detail = GALAXY_REGION_KNOWLEDGE[region.key];
  return {
    id: `region:${region.key}`,
    title: region.name,
    subtitle: region.nameEn,
    hook: detail?.hook ?? '',
    summary: region.desc,
    sections: detail?.sections ?? [],
    metrics: [{ label: '类型', value: region.type }, ...region.facts.map(([label, value]) => ({ label, value }))],
    terms: detail?.terms ?? [],
    sources: [],
    actions: [],
  };
}

export function notableKnowledge(star: NotableStar): KnowledgeCard {
  const detail = GALAXY_NOTABLE_KNOWLEDGE[star.en];
  return {
    id: `notable:${star.name}`,
    title: star.name,
    subtitle: star.en,
    hook: detail?.hook ?? '',
    summary: star.desc,
    sections: detail?.sections ?? [],
    metrics: star.facts.map(([label, value]) => ({ label, value })),
    terms: detail?.terms ?? [],
    sources: [],
    actions: [],
  };
}
