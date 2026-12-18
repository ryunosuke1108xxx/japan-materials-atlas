#!/usr/bin/env node
// 公開前の品質チェック（品質ゲートの機械で見る項目）。npm run build の最後に走る。
//   node scripts/quality/check.mjs            ビルド済みの dist/ と src/data/ を見る
//   node scripts/quality/check.mjs --release  公開の直前用。仮の値（運営者名・URL）やプレビューの残りも「×」にする
// ×（error）が1つでもあれば終了コード1。⚠（warn）は報告だけ。結果は quality-report.json にも書く。
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { site } from '../../src/site.config.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DIST = join(ROOT, 'dist');
const release = process.argv.includes('--release');
const errors = [];
const warns = [];
const err = (m) => errors.push(m);
const warn = (m) => (release ? errors : warns).push(m);
const warnOnly = (m) => warns.push(m);

const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const entities = read('src/data/entities.json');
const events = read('src/data/events.json');
const meta = read('src/data/meta.json');
const CONF = new Set(['fact', 'estimate', 'speculation']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// 1. 出典・確かさ・確認日（全部の値）
let claimCount = 0;
for (const e of entities) {
  for (const c of e.claims) {
    claimCount++;
    const where = `${e.id}.${c.field}`;
    if (!c.source_url || !/^https?:\/\//.test(c.source_url)) err(`出典URLが無い値: ${where}`);
    if (!CONF.has(c.confidence)) err(`確かさのラベルが無い・不正: ${where}（${c.confidence}）`);
    if (!DATE.test(c.checked_at ?? '')) err(`確認日が無い・不正: ${where}（${c.checked_at}）`);
    if (meta.mode === 'strict' && c.checked_by !== 'human') err(`人の確認前の値が公開データに入っている: ${where}`);
  }
}
for (const ev of events) {
  if (!ev.source_url) err(`出典の無い出来事: ${ev.date} ${ev.summary}`);
  if (meta.mode === 'strict' && ev.checked_by !== 'human') err(`人の確認前の出来事が公開データに入っている: ${ev.date}`);
}

// 2. プレビューのデータで公開しようとしていないか
if (meta.mode !== 'strict') warn(`データがプレビュー（AI下書きを含む）で書き出されています。公開ビルドは npm run build（strict）で`);

// 3. 薄いページ（主張が少ない実体はページにしない）
const min = site.quality.minClaimsPerEntity;
const hubTypes = new Set(site.quality.hubTypes ?? []);
for (const e of entities) if (e.claims.length < min && !(hubTypes.has(e.type) && e.relations.length > 0)) err(`主張が${min}件未満の実体がページになっている: ${e.id}（${e.claims.length}件）`);
if (entities.length === 0) warn('公開できる実体が0件です（中身が無いまま公開しない）');

// 4. 古い情報
const staleBefore = new Date(Date.now() - site.quality.staleDays * 86400_000).toISOString().slice(0, 10);
const stale = entities.flatMap((e) => e.claims.filter((c) => c.checked_at < staleBefore).map((c) => `${e.id}.${c.field}（${c.checked_at}）`));
if (stale.length) warnOnly(`確認日が${site.quality.staleDays}日より古い値 ${stale.length}件: ${stale.slice(0, 10).join(', ')}${stale.length > 10 ? ' …' : ''}`);

// 5. 公開前に埋めるべき仮の値
if (site.url.includes('example.invalid')) warn('site.config の url が仮のまま（ドメイン未定）');
if (/決定待ち|to be decided/i.test(site.operator.name + site.operator.name_en)) warn('運営者名が仮のまま（名義の決定待ち）');
if (!site.operator.contact_url) warn('問い合わせ窓口（operator.contact_url）が空');

// 以下はビルド結果（dist）を見る
if (!existsSync(DIST)) {
  err('dist/ がありません（npm run build の後に実行）');
} else {
  const html = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.html')) html.push(p);
    }
  };
  walk(DIST);
  const textOf = (s) => s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<header[\s\S]*?<\/header>|<footer[\s\S]*?<\/footer>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  // 6. 必須ページ
  const need = ['about', 'privacy', 'external-transmission', 'disclaimer', ...(site.sellsDirectly ? ['tokushoho'] : [])];
  for (const lang of ['', (site.defaultLang ?? 'ja') === 'ja' ? 'en/' : 'ja/']) {
    for (const d of need) if (!existsSync(join(DIST, `${lang}legal/${d}/index.html`))) err(`必須ページが無い: /${lang}legal/${d}/`);
  }
  if (!existsSync(join(DIST, 'sitemap-index.xml'))) err('sitemap-index.xml が無い');
  if (!existsSync(join(DIST, 'robots.txt'))) err('robots.txt が無い');

  // 7. 内部リンク切れ
  const exists = (href) => {
    const clean = href.split('#')[0].split('?')[0];
    if (!clean || clean === '/') return existsSync(join(DIST, 'index.html'));
    const p = join(DIST, decodeURIComponent(clean));
    return existsSync(p) || existsSync(join(p, 'index.html')) || existsSync(`${p}.html`);
  };
  const broken = new Set();
  const pages = [];
  for (const p of html) {
    const s = readFileSync(p, 'utf8');
    const rel = '/' + relative(DIST, p).replace(/index\.html$/, '');
    for (const m of s.matchAll(/href="(\/[^"]*)"/g)) if (!m[1].startsWith('//') && !exists(m[1])) broken.add(`${rel} → ${m[1]}`);
    // 8. 提携リンクの表示（PR と rel=sponsored）
    for (const m of s.matchAll(/<a [^>]*data-affiliate="1"[^>]*>/g)) if (!/rel="[^"]*sponsored/.test(m[0])) err(`rel="sponsored" の無い提携リンク: ${rel}`);
    if (/data-affiliate="1"/.test(s) && !/class="badge">(PR|Ad)</.test(s)) err(`PR表記の無い提携リンク: ${rel}`);
    if ((site.quality.detailRoutes ?? ['entities']).some((r) => new RegExp(`/${r}/[^/]+/$`).test(rel))) pages.push({ rel, text: textOf(s) });
  }
  for (const b of broken) err(`内部リンク切れ: ${b}`);

  // 9. 中身の量と、ページどうしの似すぎ（量産扱いを避ける）
  for (const pg of pages) if (pg.text.length < 150) warnOnly(`本文が短いページ（${pg.text.length}字）: ${pg.rel}`);
  const shingles = (t) => {
    const set = new Set();
    for (let i = 0; i + 5 <= t.length; i += 2) set.add(t.slice(i, i + 5));
    return set;
  };
  const sets = pages.slice(0, 2000).map((p) => ({ rel: p.rel, s: shingles(p.text) }));
  const similar = new Set();
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i].s, b = sets[j].s;
      let inter = 0;
      for (const x of a) if (b.has(x)) inter++;
      const jac = inter / (a.size + b.size - inter || 1);
      if (jac > 0.8) { similar.add(sets[i].rel); similar.add(sets[j].rel); }
    }
  }
  if (sets.length >= 5 && similar.size / sets.length > 0.2) err(`本文が8割以上重なるページが全体の2割を超えています（${similar.size}/${sets.length}）`);
  else if (similar.size) warnOnly(`本文が8割以上重なるページ: ${[...similar].slice(0, 10).join(', ')}`);

  // 10. 広告を有効にする条件
  if (site.ads.enabled && errors.length) err('品質チェックに×があるのに広告が有効になっています（ads.enabled を false に）');
}

const report = { checked_at: new Date().toISOString(), release, mode: meta.mode, entities: entities.length, claims: claimCount, events: events.length, errors, warnings: warns };
writeFileSync(join(ROOT, 'quality-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`品質チェック: 実体 ${entities.length}／値 ${claimCount}／出来事 ${events.length}（データ: ${meta.mode}${release ? '・公開直前モード' : ''}）`);
for (const e of errors) console.log(`  × ${e}`);
for (const w of warns) console.log(`  ⚠ ${w}`);
console.log(errors.length ? `× ${errors.length}件。公開しないでください。` : '○ ×はありません。');
process.exit(errors.length ? 1 : 0);
