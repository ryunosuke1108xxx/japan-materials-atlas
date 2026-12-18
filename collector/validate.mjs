#!/usr/bin/env node
// (b) 検査: AI（または人）が作った下書きJSONを検査し、通ったものだけを staging/validated/ に書く。
//   node collector/validate.mjs <draft.json> [--no-db]
// 落とすもの: 型違反／出典の無い値（source_ref が無い・指す出典が無い・URLが無い）／確かさが3種以外／
//             個人情報らしい値（メール・電話）／存在しない実体を指す値・関係・出来事。
// 落とした理由は <name>.report.json と画面に出す。落とした項目を直すときは出典を確かめてから下書きを直す。
import { basename } from 'node:path';
import { readJson, writeJson, today, looksPersonal, d1Local, sha256 } from './lib/util.mjs';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const file = process.argv[2];
const useDb = !process.argv.includes('--no-db');
if (!file) {
  console.error('使い方: node collector/validate.mjs <draft.json>');
  process.exit(2);
}
const draft = readJson(file, null);
if (!draft) {
  console.error(`読めません: ${file}`);
  process.exit(2);
}

const CONF = new Set(['fact', 'estimate', 'speculation']);
const ID_RE = /^[a-z0-9][a-z0-9-]{1,79}$/;
const NAME_RE = /^[a-z][a-z0-9_]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isUrl = (u) => typeof u === 'string' && /^https?:\/\/[^\s]+$/.test(u);
const dropped = [];
const warn = [];
const drop = (kind, item, reason) => dropped.push({ kind, ref: item?.ref ?? item?.id ?? null, reason });
const drafter = draft.generated_by === 'human' ? 'human' : 'ai';
const checkedAt = today();

// 出典
const sources = [];
const sourceRefs = new Set();
for (const s of draft.sources ?? []) {
  if (!s?.ref) { drop('source', s, 'ref が無い'); continue; }
  if (!isUrl(s.url)) { drop('source', s, 'url が http(s) で始まらない・空'); continue; }
  if (!s.fetched_at) { drop('source', s, 'fetched_at（取得日時）が無い'); continue; }
  if (s.published_at && !/^\d{4}-\d{2}-\d{2}/.test(s.published_at)) warn.push(`source ${s.ref}: published_at の形式が日付でない（${s.published_at}）`);
  sources.push({ ref: s.ref, url: s.url, title: s.title ?? null, publisher: s.publisher ?? null, published_at: s.published_at ?? null, fetched_at: s.fetched_at, license_note: s.license_note ?? null, archived_hash: s.archived_hash ?? null });
  sourceRefs.add(s.ref);
}

// 種類
const entityTypes = [];
for (const t of draft.entity_types ?? []) {
  if (!NAME_RE.test(t?.type ?? '') || !t.label || !t.label_en) { drop('entity_type', { ref: t?.type }, 'type は英小文字始まり・label と label_en が必要'); continue; }
  entityTypes.push({ type: t.type, label: t.label, label_en: t.label_en, description: t.description ?? null });
}

// DB にある実体・種類（あれば）
let dbIds = new Set();
let dbTypes = new Set(['organization', 'product', 'place', 'work', 'topic']);
if (useDb) {
  try {
    dbIds = new Set(d1Local('SELECT id FROM entities').map((r) => r.id));
    dbTypes = new Set(d1Local('SELECT type FROM entity_types').map((r) => r.type));
  } catch {
    warn.push('ローカルDBを読めなかったので、既存の実体との照合はしていない（npm run db:init のあとに再実行するとよい）');
  }
}
for (const t of entityTypes) dbTypes.add(t.type);

// 実体
const entities = [];
for (const e of draft.entities ?? []) {
  if (!ID_RE.test(e?.id ?? '')) { drop('entity', e, 'id は英小文字・数字・ハイフンで2〜80字'); continue; }
  if (!dbTypes.has(e.type)) { drop('entity', e, `type「${e.type}」が entity_types に無い（下書きの entity_types に足す）`); continue; }
  if (!e.name || typeof e.name !== 'string') { drop('entity', e, 'name が無い'); continue; }
  if (looksPersonal(e.name) || (e.aliases ?? []).some(looksPersonal)) { drop('entity', e, '個人情報らしい値（メール・電話）を含む'); continue; }
  if (e.attributes && (typeof e.attributes !== 'object' || Array.isArray(e.attributes))) { drop('entity', e, 'attributes はオブジェクト'); continue; }
  entities.push({ id: e.id, type: e.type, name: e.name.trim(), name_en: e.name_en ?? null, aliases: Array.isArray(e.aliases) ? e.aliases.map(String) : [], attributes: e.attributes ?? {}, review: { status: 'pending' } });
}
const knownIds = new Set([...dbIds, ...entities.map((e) => e.id)]);

const needSource = (kind, x) => {
  if (!x.source_ref) { drop(kind, x, '出典が無い（source_ref が空）'); return false; }
  if (!sourceRefs.has(x.source_ref)) { drop(kind, x, `source_ref「${x.source_ref}」に当たる出典が無い（または出典が検査で落ちた）`); return false; }
  return true;
};
const needConf = (kind, x, def) => {
  const c = x.confidence ?? def;
  if (!CONF.has(c)) { drop(kind, x, `confidence は fact/estimate/speculation のどれか（「${x.confidence}」）`); return null; }
  return c;
};

// 値
const claims = [];
for (const c of draft.claims ?? []) {
  if (!c?.ref) { drop('claim', c, 'ref が無い'); continue; }
  if (!knownIds.has(c.entity_id)) { drop('claim', c, `entity_id「${c.entity_id}」が下書きにもDBにも無い`); continue; }
  if (!NAME_RE.test(c.field ?? '')) { drop('claim', c, 'field は英小文字始まりの英数字と _'); continue; }
  if (c.value == null || String(c.value).trim() === '' || /^(不明|unknown|n\/a|null)$/i.test(String(c.value).trim())) { drop('claim', c, '値が空・不明（分からない項目は書かない）'); continue; }
  if (!needSource('claim', c)) continue;
  const conf = needConf('claim', c);
  if (!conf) continue;
  if (looksPersonal(c.value)) { drop('claim', c, '個人情報らしい値（メール・電話）'); continue; }
  if (c.lang && !['ja', 'en', 'und'].includes(c.lang)) { drop('claim', c, 'lang は ja/en/und'); continue; }
  let evidence = c.evidence ? String(c.evidence) : null;
  if (!evidence) warn.push(`claim ${c.ref}: evidence（出典の該当箇所）が無い。人の確認に時間がかかる`);
  if (evidence && evidence.length > 200) { warn.push(`claim ${c.ref}: evidence が200字を超えたので切り詰めた`); evidence = evidence.slice(0, 200); }
  claims.push({ ref: c.ref, entity_id: c.entity_id, field: c.field, value: String(c.value).trim(), unit: c.unit ?? null, lang: c.lang ?? 'ja', source_ref: c.source_ref, evidence, confidence: conf, drafted_by: drafter, checked_by: 'ai', checked_at: checkedAt, note: c.note ?? null, review: { status: 'pending' } });
}

// 関係
const relations = [];
for (const r of draft.relations ?? []) {
  if (!r?.ref) { drop('relation', r, 'ref が無い'); continue; }
  if (!knownIds.has(r.from_id) || !knownIds.has(r.to_id)) { drop('relation', r, 'from_id / to_id の実体が無い'); continue; }
  if (!NAME_RE.test(r.type ?? '')) { drop('relation', r, 'type は英小文字始まりの英数字と _'); continue; }
  if (!needSource('relation', r)) continue;
  const conf = needConf('relation', r, 'fact');
  if (!conf) continue;
  relations.push({ ref: r.ref, from_id: r.from_id, to_id: r.to_id, type: r.type, source_ref: r.source_ref, confidence: conf, drafted_by: drafter, checked_by: 'ai', checked_at: checkedAt, review: { status: 'pending' } });
}

// 出来事
const events = [];
for (const ev of draft.events ?? []) {
  if (!ev?.ref) { drop('event', ev, 'ref が無い'); continue; }
  if (!DATE_RE.test(ev.date ?? '')) { drop('event', ev, 'date は YYYY-MM-DD'); continue; }
  if (!NAME_RE.test(ev.type ?? '')) { drop('event', ev, 'type は英小文字始まりの英数字と _'); continue; }
  if (!ev.summary) { drop('event', ev, 'summary が無い'); continue; }
  if (ev.summary.length > 280) { drop('event', ev, 'summary が長すぎる（原文の書き写しにしない。140字目安）'); continue; }
  if (looksPersonal(ev.summary)) { drop('event', ev, '個人情報らしい値'); continue; }
  const ids = Array.isArray(ev.entity_ids) ? ev.entity_ids : [];
  const unknown = ids.filter((id) => !knownIds.has(id));
  if (unknown.length) { drop('event', ev, `entity_ids に無い実体: ${unknown.join(', ')}`); continue; }
  if (!needSource('event', ev)) continue;
  const conf = needConf('event', ev, 'fact');
  if (!conf) continue;
  events.push({ ref: ev.ref, date: ev.date, type: ev.type, summary: ev.summary, summary_en: ev.summary_en ?? null, entity_ids: ids, source_ref: ev.source_ref, confidence: conf, drafted_by: drafter, checked_by: 'ai', checked_at: checkedAt, review: { status: 'pending' } });
}

// 使われていない出典は残さない
const used = new Set([...claims, ...relations, ...events].map((x) => x.source_ref));
const keptSources = sources.filter((s) => used.has(s.ref));

const name = basename(file);
const out = {
  draft_version: 1,
  validated_at: new Date().toISOString(),
  from_file: file,
  from_hash: sha256(readFileSync(file, 'utf8')),
  generated_by: drafter,
  entity_types: entityTypes,
  sources: keptSources,
  entities,
  claims,
  relations,
  events,
};
const outPath = new URL(`staging/validated/${name}`, ROOT);
writeJson(outPath, out);
const report = { file, validated_at: out.validated_at, kept: { sources: keptSources.length, entities: entities.length, claims: claims.length, relations: relations.length, events: events.length }, dropped, warnings: warn };
writeJson(new URL(`staging/validated/${name.replace(/\.json$/, '')}.report.json`, ROOT), report);

console.log(`検査: ${file}`);
console.log(`  通過  出典 ${keptSources.length}／実体 ${entities.length}／値 ${claims.length}／関係 ${relations.length}／出来事 ${events.length}`);
console.log(`  落とした ${dropped.length}件`);
for (const d of dropped) console.log(`   ✗ ${d.kind} ${d.ref ?? ''}: ${d.reason}`);
for (const w of warn) console.log(`   ⚠ ${w}`);
console.log(`  → staging/validated/${name}`);
console.log(`次: node collector/review.mjs staging/validated/${name}  （人が出典と突き合わせる）`);
