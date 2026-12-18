// 分類の木（shared/taxonomy.json。起点は japan-materials-atlas。scripts/sync-shared.mjs で揃える）。
import taxonomyJson from '../../shared/taxonomy.json';
import type { Lang } from '../i18n/ui';
import type { Entity } from './data';
export interface Node { id: string; label: string; label_en: string; note?: string }
export const taxonomy = taxonomyJson as unknown as { version: number; nodes: Node[]; maker_kinds: { id: string; label: string; label_en: string }[] };
export const nodes = taxonomy.nodes;
export const topNodes = nodes.filter((n) => !n.id.includes('.'));
export const childrenOf = (id: string) => nodes.filter((n) => n.id.startsWith(`${id}.`) && n.id.split('.').length === id.split('.').length + 1);
export const getNode = (id: string) => nodes.find((n) => n.id === id);
export const nodeLabel = (id: string, lang: Lang) => {
  const n = getNode(id);
  return n ? (lang === 'en' ? n.label_en : n.label) : id;
};
/** 「建築素材 › 木材」のような道筋。 */
export const nodePath = (id: string, lang: Lang) => id.split('.').map((_, i, a) => nodeLabel(a.slice(0, i + 1).join('.'), lang)).join(' › ');
export const categoryOf = (e: Entity) => (e.attributes.category as string) ?? '';
export const alsoIn = (e: Entity) => ((e.attributes.also_in as string[]) ?? []);
/** その分類（または下位）に入る素材か。主な分類と also_in の両方を見る。 */
export const inNode = (e: Entity, id: string) => [categoryOf(e), ...alsoIn(e)].some((c) => c === id || c.startsWith(`${id}.`));
