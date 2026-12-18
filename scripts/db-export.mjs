#!/usr/bin/env node
// ローカルの D1 から、サイトに載せるデータを src/data/*.json に書き出す。
// サイトは静的生成なので、ページはこの JSON だけを読む（ビルド時に DB へ直接つながない）。
//
//   --mode strict   人が確認した主張だけ（本番ビルド用。npm run build）
//   --mode preview  AI が確認しただけの主張も含める（ローカル確認用。ページに「AI・人の確認前」と出る）
//   --keep-if-missing  ローカル DB がまだ無いときは既存の JSON をそのまま使う（npm run dev 用）
//   --remote は付けられない（本番 DB を読むのは運営者の判断で、手で wrangler を叩く）
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { site } from '../src/site.config.mjs';

const args = process.argv.slice(2);
const mode = args.includes('--mode') ? args[args.indexOf('--mode') + 1] : 'strict';
const keepIfMissing = args.includes('--keep-if-missing');
if (!['strict', 'preview'].includes(mode)) {
  console.error(`--mode は strict か preview: ${mode}`);
  process.exit(2);
}
const OUT = new URL('../src/data/', import.meta.url);
mkdirSync(OUT, { recursive: true });

function q(sql) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const parsed = JSON.parse(out);
  return parsed[0]?.results ?? [];
}

let ready = true;
try {
  q("SELECT 1 FROM entities LIMIT 1");
} catch (e) {
  ready = false;
  if (!keepIfMissing) {
    console.error('[db-export] ローカルDBが読めません。先に `npm run db:init` を実行してください。');
    console.error(String(e.stderr ?? e.message).slice(0, 500));
    process.exit(1);
  }
}
if (!ready) {
  if (!existsSync(new URL('entities.json', OUT))) {
    writeFileSync(new URL('entities.json', OUT), '[]\n');
    writeFileSync(new URL('events.json', OUT), '[]\n');
    writeFileSync(new URL('refs.json', OUT), '[]\n');
    writeFileSync(new URL('meta.json', OUT), JSON.stringify({ mode, exported_at: null, note: 'ローカルDB未作成' }, null, 2) + '\n');
  }
  console.log('[db-export] ローカルDBが未作成のため既存のJSONを使います（npm run db:init で作成）。');
  process.exit(0);
}

const claimView = mode === 'strict' ? 'public_claims' : 'current_claims';
const entities = q("SELECT id, type, name, name_en, aliases, attributes, updated_at FROM entities WHERE status = 'active' ORDER BY id");
const types = Object.fromEntries(q('SELECT type, label, label_en FROM entity_types').map((t) => [t.type, t]));
const claims = q(
  `SELECT id, entity_id, field, value, unit, lang, confidence, drafted_by, checked_by, checked_at,
          source_id, source_url, source_title, source_publisher, source_published_at, source_license_note
   FROM ${claimView} ORDER BY entity_id, field, id`,
);
const relationsSql =
  `SELECT r.from_id, r.to_id, r.type, r.confidence, r.drafted_by, r.checked_by, r.checked_at, s.url AS source_url, s.title AS source_title
   FROM relations r JOIN sources s ON s.id = r.source_id WHERE r.retracted = 0` + (mode === 'strict' ? " AND r.checked_by = 'human'" : '');
const relations = q(relationsSql);
const eventsSql =
  `SELECT e.id, e.date, e.type, e.summary, e.summary_en, e.entity_ids, e.confidence, e.drafted_by, e.checked_by, e.checked_at,
          s.url AS source_url, s.title AS source_title, s.publisher AS source_publisher
   FROM events e JOIN sources s ON s.id = e.source_id WHERE e.retracted = 0` +
  (mode === 'strict' ? " AND e.checked_by = 'human'" : '') + ' ORDER BY e.date DESC LIMIT 200';
const events = q(eventsSql).map((e) => ({ ...e, entity_ids: JSON.parse(e.entity_ids) }));

const min = site.quality.minClaimsPerEntity;
const byEntity = new Map();
for (const c of claims) {
  // 念のため二重に守る: 出典URL・確かさ・確認日のどれかが無い値はページに出さない
  if (!c.source_url || !c.confidence || !c.checked_at) continue;
  if (!byEntity.has(c.entity_id)) byEntity.set(c.entity_id, []);
  byEntity.get(c.entity_id).push(c);
}
const published = [];
const skipped = [];
// 「つなぎ」の実体（設計者・地域・作り手）は、自分の値が少なくても、中身のある実体（値が min 件以上）から
// 関係で1件以上指されていればページにする（その実体の一覧ページになるため薄くならない）。品質基準 の1番の事業ごとの読み替え。
const hubTypes = new Set(site.quality.hubTypes ?? []);
const contentIds = new Set(entities.filter((e) => (byEntity.get(e.id)?.length ?? 0) >= min).map((e) => e.id));
const hubLinked = (id) => relations.some((r) => (r.to_id === id && contentIds.has(r.from_id)) || (r.from_id === id && contentIds.has(r.to_id)));
for (const e of entities) {
  const cs = byEntity.get(e.id) ?? [];
  if (cs.length < min && !(hubTypes.has(e.type) && hubLinked(e.id))) {
    skipped.push({ id: e.id, claims: cs.length });
    continue;
  }
  published.push({
    ...e,
    type_label: types[e.type]?.label ?? e.type,
    type_label_en: types[e.type]?.label_en ?? e.type,
    aliases: JSON.parse(e.aliases),
    attributes: JSON.parse(e.attributes),
    claims: cs,
    relations: relations.filter((r) => r.from_id === e.id || r.to_id === e.id),
  });
}
const publishedIds = new Set(published.map((e) => e.id));
const publicEvents = events.map((e) => ({ ...e, entity_ids: e.entity_ids.filter((id) => publishedIds.has(id)) }));

// ページにならない実体も、名前だけは参照用に出す（例: 素材のページで「使われている宿」の名前を出す）
const refs = entities.map((e) => ({ id: e.id, type: e.type, name: e.name, name_en: e.name_en, published: publishedIds.has(e.id) }));
writeFileSync(new URL('refs.json', OUT), JSON.stringify(refs, null, 2) + '\n');
writeFileSync(new URL('entities.json', OUT), JSON.stringify(published, null, 2) + '\n');
writeFileSync(new URL('events.json', OUT), JSON.stringify(publicEvents, null, 2) + '\n');
writeFileSync(
  new URL('meta.json', OUT),
  JSON.stringify({ mode, exported_at: new Date().toISOString(), min_claims: min, skipped }, null, 2) + '\n',
);
console.log(`[db-export] mode=${mode} 実体 ${published.length}件を出力（主張が${min}件未満で外した実体 ${skipped.length}件）・出来事 ${publicEvents.length}件`);
