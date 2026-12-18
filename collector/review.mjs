#!/usr/bin/env node
// (c-1) 人の確認: 検査を通った下書きを、人が出典と突き合わせて「通す／落とす」を付ける。
//   node collector/review.mjs <validated.json>
//       確認表（staging/review/<name>.md）を作り、未確認の項目を画面に出す
//   node collector/review.mjs <validated.json> --approve c1,c2,e1 --reject c3 --reviewer <呼び名>
//       指定した項目に結果を付ける。--approve all で未確認をすべて通す（出典を開いて確かめた後だけ使う）
// ここで「通す」を付けた項目だけが、取り込み時に checked_by=human（公開できる値）になる。
// AI はこのコマンドの --approve を実行しない（生成と確認を分ける。確認は人の仕事）。
import { basename } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { readJson, writeJson, today } from './lib/util.mjs';

const ROOT = new URL('../', import.meta.url);
const file = process.argv[2];
const args = process.argv.slice(3);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
if (!file) {
  console.error('使い方: node collector/review.mjs <validated.json> [--approve ref,...|all] [--reject ref,...] --reviewer <呼び名>');
  process.exit(2);
}
const data = readJson(file, null);
if (!data) { console.error(`読めません: ${file}`); process.exit(2); }

const src = Object.fromEntries(data.sources.map((s) => [s.ref, s]));
const groups = [['claims', data.claims], ['relations', data.relations], ['events', data.events], ['entities', data.entities]];
const refOf = (kind, x) => (kind === 'entities' ? x.id : x.ref);

const approve = opt('--approve');
const reject = opt('--reject');
if (approve || reject) {
  const reviewer = opt('--reviewer');
  if (!reviewer) { console.error('--reviewer <呼び名> が必要（実名でなくてよい）'); process.exit(2); }
  if (/^(ai|claude|codex|gpt|gemini)/i.test(reviewer)) { console.error('確認者にAIの名前は使えません（人の確認の段です）'); process.exit(2); }
  const ok = new Set(approve === 'all' ? [] : (approve ?? '').split(',').filter(Boolean));
  const ng = new Set((reject ?? '').split(',').filter(Boolean));
  let changed = 0;
  for (const [kind, list] of groups) {
    for (const x of list) {
      const ref = refOf(kind, x);
      let status = null;
      if (ng.has(ref)) status = 'rejected';
      else if (ok.has(ref) || (approve === 'all' && x.review.status === 'pending')) status = 'approved';
      if (status) { x.review = { status, reviewer, reviewed_at: today() }; changed++; }
    }
  }
  writeJson(file, data);
  console.log(`${changed}件に結果を付けました（確認者: ${reviewer}）`);
}

// 確認表
const lines = [`# 確認表: ${basename(file)}`, '', `作成 ${today()}。出典を開いて、値が出典どおりか・確かさのラベルが合っているかを見る。`, '', '| ref | 種類 | 内容 | 確かさ | 出典 | 抜き書き | 結果 |', '|---|---|---|---|---|---|---|'];
let pending = 0;
for (const [kind, list] of groups) {
  for (const x of list) {
    const ref = refOf(kind, x);
    if (x.review.status === 'pending') pending++;
    const s = src[x.source_ref];
    const what =
      kind === 'claims' ? `${x.entity_id}.${x.field} = ${x.value}${x.unit ? ' ' + x.unit : ''}` :
      kind === 'relations' ? `${x.from_id} -${x.type}-> ${x.to_id}` :
      kind === 'events' ? `${x.date} ${x.summary}` :
      `${x.name}（${x.type}）`;
    const esc = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    lines.push(`| ${ref} | ${kind} | ${esc(what)} | ${x.confidence ?? ''} | ${s ? s.url : ''} | ${esc(x.evidence ?? '')} | ${x.review.status} |`);
  }
}
const mdPath = new URL(`staging/review/${basename(file).replace(/\.json$/, '')}.md`, ROOT);
mkdirSync(new URL('staging/review/', ROOT), { recursive: true });
writeFileSync(mdPath, lines.join('\n') + '\n');
console.log(`未確認 ${pending}件。確認表: staging/review/${basename(mdPath.pathname)}`);
if (pending === 0) console.log(`次: node collector/ingest.mjs ${file} --reviewer <呼び名>`);
