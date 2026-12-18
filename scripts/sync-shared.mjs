#!/usr/bin/env node
// 共有データ（shared/）を、もう1つのリポジトリとコピーで揃える。
// 2本（architect-stays-japan と japan-materials-atlas）は同じ material ID・region ID を使う。
// どちらも単体で動くように、共有データは各リポジトリにコピーで持つ（リンク・依存は作らない）。
//
//   node scripts/sync-shared.mjs --check                 自分の shared/ が MANIFEST の指紋と合っているか
//   node scripts/sync-shared.mjs --seal                  自分が起点のファイルの指紋を MANIFEST に書き直す（編集したあと）
//   node scripts/sync-shared.mjs --from ../<相手>         相手が起点のファイルを相手からコピーする
//   node scripts/sync-shared.mjs --from ../<相手> --dry-run
//
// 決まり: 1つのファイルには起点（origin）が1つだけある。起点のリポジトリでだけ編集し、--seal する。
// 起点でない側の手直しは --from で上書きされる（--force なしでは、手直しを見つけたら止まる）。
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const has = (k) => args.includes(k);
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const slugOf = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;
const manifestPath = (dir) => join(dir, 'shared', 'MANIFEST.json');
const readManifest = (dir) => JSON.parse(readFileSync(manifestPath(dir), 'utf8'));
const writeManifest = (dir, m) => writeFileSync(manifestPath(dir), JSON.stringify(m, null, 2) + '\n');
const today = () => new Date().toISOString().slice(0, 10);

const me = slugOf(ROOT);
const mine = readManifest(ROOT);

function check(dir, man) {
  const bad = [];
  for (const [f, info] of Object.entries(man.files)) {
    const p = join(dir, 'shared', f);
    if (!existsSync(p)) bad.push(`${f}: ファイルが無い`);
    else if (sha(p) !== info.sha256) bad.push(`${f}: 指紋が違う（起点 ${info.origin}${info.origin === slugOf(dir) ? '。編集したなら --seal' : '。--from で取り直す'}）`);
  }
  return bad;
}

if (has('--check')) {
  const bad = check(ROOT, mine);
  for (const b of bad) console.log(`  × ${b}`);
  console.log(bad.length ? `× ${bad.length}件` : `○ shared/ は MANIFEST と一致（${Object.keys(mine.files).length}ファイル）`);
  process.exit(bad.length ? 1 : 0);
}

if (has('--seal')) {
  for (const [f, info] of Object.entries(mine.files)) {
    if (info.origin !== me) continue;
    const p = join(ROOT, 'shared', f);
    const h = sha(p);
    if (h !== info.sha256) { info.sha256 = h; info.updated_at = today(); console.log(`  指紋を更新: ${f}`); }
  }
  writeManifest(ROOT, mine);
  console.log('○ 自分が起点のファイルの指紋を書きました。相手のリポジトリで --from を流すと揃います。');
  process.exit(0);
}

const from = opt('--from');
if (!from) {
  console.error('使い方: --check | --seal | --from <相手のリポジトリ> [--dry-run] [--force]');
  process.exit(2);
}
const other = resolve(ROOT, from);
const theirs = readManifest(other);
const them = slugOf(other);
const theirBad = check(other, theirs).filter((b) => b.includes(`起点 ${them}`));
if (theirBad.length) {
  console.error(`相手（${them}）の shared/ が相手の MANIFEST と合っていません。相手側で --seal してから流してください:`);
  for (const b of theirBad) console.error(`  × ${b}`);
  process.exit(1);
}
let changed = 0;
for (const [f, info] of Object.entries(theirs.files)) {
  if (info.origin !== them) continue; // 相手が起点のファイルだけ受け取る
  const local = mine.files[f];
  if (local && local.origin === me) { console.error(`  × ${f}: こちらが起点のはずのファイルを相手が起点と書いている。MANIFEST を確かめる`); process.exit(1); }
  const dst = join(ROOT, 'shared', f);
  if (existsSync(dst) && local && sha(dst) !== local.sha256 && !has('--force')) {
    console.error(`  × ${f}: こちらで手直しされています（起点は ${them}）。手直しは起点側で行う。捨ててよければ --force`);
    process.exit(1);
  }
  if (existsSync(dst) && sha(dst) === info.sha256) { console.log(`  = ${f}（同じ）`); continue; }
  console.log(`  ← ${f}（${them} から）`);
  changed++;
  if (!has('--dry-run')) {
    copyFileSync(join(other, 'shared', f), dst);
    mine.files[f] = { ...info, synced_at: today() };
  }
}
if (!has('--dry-run')) writeManifest(ROOT, mine);
console.log(changed ? `○ ${changed}ファイルを取り込みました。DBへの反映: npm run db:seed` : '○ 変更はありません');
