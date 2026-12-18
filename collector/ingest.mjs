#!/usr/bin/env node
// (c-2) 取り込み: 人の確認を通った項目を、ローカルの D1 に入れる。
//   node collector/ingest.mjs <validated.json> --reviewer <呼び名> [--include-unreviewed] [--dry-run]
//   - 「通す」が付いた項目 → checked_by=human・checked_at=確認日 で入れる（公開できる）
//   - --include-unreviewed を付けたときだけ、未確認の項目も checked_by=ai で入れる（公開されない。プレビューにだけ出る）
//   - 「落とす」が付いた項目は入れない
//   - 何度実行しても同じ値は二重に入らない。値が変わったら新しい行を入れ、古い行は置き換え済み（superseded_by）にする
// 本番の D1 には入れない（--remote は無い）。本番へ入れるのは運営者が手で行う操作で、画面に出るコマンドを運営者が実行する。
import { basename } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { readJson, sha256, d1LocalFile } from './lib/util.mjs';

const ROOT = new URL('../', import.meta.url);
const file = process.argv[2];
const args = process.argv.slice(3);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const reviewer = opt('--reviewer');
const includeUnreviewed = args.includes('--include-unreviewed');
const dryRun = args.includes('--dry-run');
if (args.includes('--remote')) { console.error('--remote は使えません（本番DBへの書き込みは運営者が手で行う操作）'); process.exit(2); }
if (!file || !reviewer) {
  console.error('使い方: node collector/ingest.mjs <validated.json> --reviewer <呼び名> [--include-unreviewed] [--dry-run]');
  process.exit(2);
}
const data = readJson(file, null);
if (!data?.validated_at) { console.error(`検査済みのファイルではありません（先に validate.mjs）: ${file}`); process.exit(2); }

const lit = (v) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const src = Object.fromEntries(data.sources.map((s) => [s.ref, s]));
const srcId = (ref) => `(SELECT id FROM sources WHERE url = ${lit(src[ref].url)} AND fetched_at = ${lit(src[ref].fetched_at)})`;
// 入れる項目と、そのときの確認者・確認日
function decide(x) {
  if (x.review?.status === 'approved') return { checked_by: 'human', checked_at: x.review.reviewed_at };
  if (x.review?.status === 'pending' && includeUnreviewed) return { checked_by: 'ai', checked_at: x.checked_at };
  return null;
}

const sql = ['PRAGMA foreign_keys = ON;'];
const counts = { entity_types: 0, entities: 0, sources: 0, claims: 0, relations: 0, events: 0, human: 0, ai: 0, skipped: 0 };

for (const t of data.entity_types) {
  sql.push(`INSERT OR IGNORE INTO entity_types (type, label, label_en, description) VALUES (${lit(t.type)}, ${lit(t.label)}, ${lit(t.label_en)}, ${lit(t.description)});`);
  counts.entity_types++;
}
// 実体は、その実体を指す値などが1つでも入るときに入れる（実体だけの空の行を作らない）
const items = [...data.claims, ...data.relations, ...data.events];
const usedEntities = new Set();
for (const x of items) {
  if (!decide(x)) continue;
  if (x.entity_id) usedEntities.add(x.entity_id);
  if (x.from_id) { usedEntities.add(x.from_id); usedEntities.add(x.to_id); }
  for (const id of x.entity_ids ?? []) usedEntities.add(id);
}
for (const e of data.entities) {
  if (e.review?.status === 'rejected' || !usedEntities.has(e.id)) continue;
  sql.push(`INSERT OR IGNORE INTO entities (id, type, name, name_en, aliases, attributes) VALUES (${lit(e.id)}, ${lit(e.type)}, ${lit(e.name)}, ${lit(e.name_en)}, ${lit(JSON.stringify(e.aliases))}, ${lit(JSON.stringify(e.attributes))});`);
  counts.entities++;
}
const usedSources = new Set(items.filter(decide).map((x) => x.source_ref));
for (const s of data.sources) {
  if (!usedSources.has(s.ref)) continue;
  sql.push(`INSERT OR IGNORE INTO sources (url, title, publisher, published_at, fetched_at, license_note, archived_hash) VALUES (${lit(s.url)}, ${lit(s.title)}, ${lit(s.publisher)}, ${lit(s.published_at)}, ${lit(s.fetched_at)}, ${lit(s.license_note)}, ${lit(s.archived_hash)});`);
  counts.sources++;
}

for (const c of data.claims) {
  const d = decide(c);
  if (!d) { counts.skipped++; continue; }
  const same = `entity_id = ${lit(c.entity_id)} AND field = ${lit(c.field)} AND lang = ${lit(c.lang)}`;
  // 同じ値・同じ出典で、今効いている行があれば入れない（二重取り込みを防ぐ）
  sql.push(
    `INSERT INTO claims (entity_id, field, value, unit, lang, source_id, evidence, confidence, drafted_by, checked_by, checked_at, note) ` +
    `SELECT ${lit(c.entity_id)}, ${lit(c.field)}, ${lit(c.value)}, ${lit(c.unit)}, ${lit(c.lang)}, ${srcId(c.source_ref)}, ${lit(c.evidence)}, ${lit(c.confidence)}, ${lit(c.drafted_by)}, ${lit(d.checked_by)}, ${lit(d.checked_at)}, ${lit(c.note)} ` +
    `WHERE NOT EXISTS (SELECT 1 FROM claims WHERE ${same} AND value = ${lit(c.value)} AND source_id = ${srcId(c.source_ref)} AND checked_by = ${lit(d.checked_by)} AND superseded_by IS NULL AND retracted = 0);`,
  );
  if (d.checked_by === 'human') {
    // 人が確認した新しい値が入ったら、同じ項目の古い行（人・AIとも）を置き換え済みにする（変更履歴として残る）
    const newest = `(SELECT MAX(id) FROM claims WHERE ${same} AND value = ${lit(c.value)} AND checked_by = 'human' AND superseded_by IS NULL AND retracted = 0)`;
    sql.push(`UPDATE claims SET superseded_by = ${newest} WHERE ${same} AND superseded_by IS NULL AND retracted = 0 AND id < ${newest};`);
  }
  counts.claims++;
  counts[d.checked_by]++;
}
for (const r of data.relations) {
  const d = decide(r);
  if (!d) { counts.skipped++; continue; }
  sql.push(`INSERT OR IGNORE INTO relations (from_id, to_id, type, source_id, confidence, drafted_by, checked_by, checked_at) VALUES (${lit(r.from_id)}, ${lit(r.to_id)}, ${lit(r.type)}, ${srcId(r.source_ref)}, ${lit(r.confidence)}, ${lit(r.drafted_by)}, ${lit(d.checked_by)}, ${lit(d.checked_at)});`);
  if (d.checked_by === 'human') sql.push(`UPDATE relations SET checked_by = 'human', checked_at = ${lit(d.checked_at)} WHERE from_id = ${lit(r.from_id)} AND to_id = ${lit(r.to_id)} AND type = ${lit(r.type)} AND source_id = ${srcId(r.source_ref)};`);
  counts.relations++;
  counts[d.checked_by]++;
}
for (const ev of data.events) {
  const d = decide(ev);
  if (!d) { counts.skipped++; continue; }
  sql.push(`INSERT OR IGNORE INTO events (date, type, summary, summary_en, entity_ids, source_id, confidence, drafted_by, checked_by, checked_at) VALUES (${lit(ev.date)}, ${lit(ev.type)}, ${lit(ev.summary)}, ${lit(ev.summary_en)}, ${lit(JSON.stringify(ev.entity_ids))}, ${srcId(ev.source_ref)}, ${lit(ev.confidence)}, ${lit(ev.drafted_by)}, ${lit(d.checked_by)}, ${lit(d.checked_at)});`);
  if (d.checked_by === 'human') sql.push(`UPDATE events SET checked_by = 'human', checked_at = ${lit(d.checked_at)} WHERE date = ${lit(ev.date)} AND type = ${lit(ev.type)} AND source_id = ${srcId(ev.source_ref)};`);
  counts.events++;
  counts[d.checked_by]++;
}
const fileHash = sha256(readFileSync(file, 'utf8'));
sql.push(`INSERT INTO ingest_log (file, file_hash, reviewer, counts) VALUES (${lit(basename(file))}, ${lit(fileHash)}, ${lit(reviewer)}, ${lit(JSON.stringify(counts))});`);

const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
const sqlPath = new URL(`staging/sql/${basename(file, '.json')}-${stamp}.sql`, ROOT);
mkdirSync(new URL('staging/sql/', ROOT), { recursive: true });
writeFileSync(sqlPath, sql.join('\n') + '\n');
const rel = sqlPath.pathname.replace(ROOT.pathname, '');
console.log(`取り込み: 値 ${counts.claims}／関係 ${counts.relations}／出来事 ${counts.events}（うち人の確認 ${counts.human}・AIのみ ${counts.ai}）／入れなかった ${counts.skipped}`);
console.log(`  SQL: ${rel}`);
if (dryRun) { console.log('  --dry-run のためDBには入れていません'); process.exit(0); }
try {
  d1LocalFile(sqlPath.pathname);
  console.log('  ローカルD1に入れました。サイトへの反映: npm run db:export（または npm run dev）');
} catch (e) {
  console.error('  ローカルD1への取り込みに失敗:', String(e.stderr ?? e.message).slice(0, 800));
  process.exit(1);
}
console.log(`  本番へ入れるとき（運営者が手で行う操作・ログインが要る）: npx wrangler d1 execute DB --remote --file ${rel}`);
