// サイトが読むデータ（scripts/db-export.mjs が書き出した JSON）。
import entitiesJson from '../data/entities.json';
import eventsJson from '../data/events.json';
import metaJson from '../data/meta.json';
import type { Lang } from '../i18n/ui';

export type Confidence = 'fact' | 'estimate' | 'speculation';
export interface Claim {
  id: number;
  entity_id: string;
  field: string;
  value: string;
  unit: string | null;
  lang: string;
  confidence: Confidence;
  drafted_by: 'human' | 'ai';
  checked_by: 'human' | 'ai';
  checked_at: string;
  source_url: string;
  source_title: string | null;
  source_publisher: string | null;
  source_published_at: string | null;
  source_license_note: string | null;
}
export interface Relation {
  from_id: string;
  to_id: string;
  type: string;
  confidence: Confidence;
  checked_by: string;
  checked_at: string;
  source_url: string;
  source_title: string | null;
}
export interface Entity {
  id: string;
  type: string;
  type_label: string;
  type_label_en: string;
  name: string;
  name_en: string | null;
  aliases: string[];
  attributes: Record<string, unknown>;
  updated_at: string;
  claims: Claim[];
  relations: Relation[];
}
export interface EventItem {
  id: number;
  date: string;
  type: string;
  summary: string;
  summary_en: string | null;
  entity_ids: string[];
  confidence: Confidence;
  drafted_by: string;
  checked_by: string;
  checked_at: string;
  source_url: string;
  source_title: string | null;
  source_publisher: string | null;
}

export const entities = entitiesJson as unknown as Entity[];
export const events = eventsJson as unknown as EventItem[];
export const meta = metaJson as { mode: 'strict' | 'preview'; exported_at: string | null };
export const isPreview = meta.mode === 'preview';

export function entityName(e: Pick<Entity, 'name' | 'name_en'>, lang: Lang) {
  return lang === 'en' && e.name_en ? e.name_en : e.name;
}
export function getEntity(id: string) {
  return entities.find((e) => e.id === id);
}
/** 1つの実体で、最後に確認した日（ページの更新日として出す。ビルド日は使わない）。 */
export function lastChecked(e: Entity) {
  return e.claims.map((c) => c.checked_at).sort().at(-1) ?? null;
}

// ---- ここから事業で足した道具（architect-stays-japan / japan-materials-atlas 共通） ----
import refsJson from '../data/refs.json';
export interface Ref { id: string; type: string; name: string; name_en: string | null; published: boolean }
export const refs = refsJson as unknown as Ref[];
export function getRef(id: string) {
  return refs.find((r) => r.id === id);
}
export function byType(type: string) {
  return entities.filter((e) => e.type === type);
}
/** 表示言語に合う値を1つ選ぶ（表示言語 → und → ja → en）。 */
export function pick(e: Entity, field: string, lang: Lang): Claim | undefined {
  const cs = e.claims.filter((c) => c.field === field);
  const order = [lang, 'und', 'ja', 'en'];
  return cs.sort((a, b) => order.indexOf(a.lang) - order.indexOf(b.lang))[0];
}
export function val(e: Entity, field: string, lang: Lang): string | undefined {
  return pick(e, field, lang)?.value;
}
/** 番号つきの同じ項目（materials_noted, materials_noted_2 …）をまとめて取る。 */
export function pickAll(e: Entity, base: string, lang: Lang): Claim[] {
  const fields = [...new Set(e.claims.map((c) => c.field).filter((f) => f === base || new RegExp(`^${base}_\\d+$`).test(f)))];
  return fields.map((f) => pick(e, f, lang)).filter((c): c is Claim => !!c);
}
/** 関係でつながった相手（向きと種類で絞る）。 */
export function linked(e: Entity, opts: { type?: string | string[]; dir?: 'out' | 'in'; otherType?: string } = {}) {
  const types = opts.type ? [opts.type].flat() : null;
  return e.relations
    .filter((r) => (!types || types.includes(r.type)) && (!opts.dir || (opts.dir === 'out' ? r.from_id === e.id : r.to_id === e.id)))
    .map((r) => {
      const otherId = r.from_id === e.id ? r.to_id : r.from_id;
      return { rel: r, id: otherId, entity: getEntity(otherId), ref: getRef(otherId) };
    })
    .filter((x) => !opts.otherType || (x.entity?.type ?? x.ref?.type) === opts.otherType);
}
export function refName(id: string, lang: Lang) {
  const r = getEntity(id) ?? getRef(id);
  return r ? entityName(r, lang) : id;
}
/** 1つの実体が人の確認前の値を含むか（プレビューの印に使う）。 */
export function hasUnchecked(e: Entity) {
  return e.claims.some((c) => c.checked_by !== 'human') || e.relations.some((r) => r.checked_by !== 'human');
}

/** 都道府県の並び（北から。JISの番号順）。地域で並べるときに使う。 */
const PREF_ORDER = ['hokkaido','aomori','iwate','miyagi','akita','yamagata','fukushima','ibaraki','tochigi','gunma','saitama','chiba','tokyo','kanagawa','niigata','toyama','ishikawa','fukui','yamanashi','nagano','gifu','shizuoka','aichi','mie','shiga','kyoto','osaka','hyogo','nara','wakayama','tottori','shimane','okayama','hiroshima','yamaguchi','tokushima','kagawa','ehime','kochi','fukuoka','saga','nagasaki','kumamoto','oita','miyazaki','kagoshima','okinawa'];
export const regionRank = (id?: string) => { const i = PREF_ORDER.indexOf((id ?? '').replace(/^jp-/, '')); return i < 0 ? 99 : i; };
