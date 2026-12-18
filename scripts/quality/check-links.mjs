#!/usr/bin/env node
// 出典リンクの生存確認（外部へ取りに行くので、毎回ではなく週1回などに手で回す）。
//   node scripts/quality/check-links.mjs [--limit 200]
// 読むのは src/data/*.json の出典URLだけ。同じホストには3秒空ける。結果は quality-links.json。
// リンク切れの値は「出典を差し替える／値を取り下げる」を人が決める（自動では消さない）。
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const UA = 'studio-kit-linkcheck/0.1';
const args = process.argv.slice(2);
const limit = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : 500;
const entities = JSON.parse(readFileSync(new URL('src/data/entities.json', ROOT), 'utf8'));
const events = JSON.parse(readFileSync(new URL('src/data/events.json', ROOT), 'utf8'));

const uses = new Map(); // url -> 使っている場所
for (const e of entities) for (const c of e.claims) (uses.get(c.source_url) ?? uses.set(c.source_url, []).get(c.source_url)).push(`${e.id}.${c.field}`);
for (const ev of events) (uses.get(ev.source_url) ?? uses.set(ev.source_url, []).get(ev.source_url)).push(`event ${ev.date}`);

const last = new Map();
const results = [];
for (const url of [...uses.keys()].slice(0, limit)) {
  const host = new URL(url).host;
  const wait = 3000 - (Date.now() - (last.get(host) ?? 0));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last.set(host, Date.now());
  let status = null, error = null, finalUrl = null;
  try {
    let res = await fetch(url, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    if (res.status === 405 || res.status === 403) res = await fetch(url, { method: 'GET', redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    status = res.status;
    finalUrl = res.url !== url ? res.url : null;
  } catch (e) {
    error = e.message;
  }
  const ok = status != null && status < 400;
  results.push({ url, ok, status, error, redirected_to: finalUrl, used_by: uses.get(url) });
  console.log(`${ok ? '○' : '×'} ${status ?? error} ${url}${finalUrl ? ` → ${finalUrl}` : ''}`);
}
writeFileSync(new URL('quality-links.json', ROOT), JSON.stringify({ checked_at: new Date().toISOString(), results }, null, 2) + '\n');
const bad = results.filter((r) => !r.ok);
console.log(`出典 ${results.length}件中 リンク切れ・取得失敗 ${bad.length}件（quality-links.json）`);
process.exit(bad.length ? 1 : 0);
