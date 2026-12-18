#!/usr/bin/env node
// (a) 収集: sources.json の取得元を取りに行き、生の記録を staging/raw/ に保存する。有料APIは使わない。
//   node collector/fetch.mjs              有効な取得元をすべて
//   node collector/fetch.mjs --only <id>  1つだけ
//   node collector/fetch.mjs --dry-run    取りに行かず、取りに行ける状態か（規約・robots）だけ表示
// 守ること: 規約を読んだ取得元だけ（terms.checked_at）／robots.txt に従う／取得元ごとの間隔を空ける／本文は保存するが公開しない。
import { XMLParser } from 'fast-xml-parser';
import { robotsAllows } from './lib/robots.mjs';
import { sha256, today, nowIso, sleep, readJson, writeJson, stripTags } from './lib/util.mjs';

const ROOT = new URL('../', import.meta.url);
const cfg = readJson(new URL('collector/sources.json', ROOT), null);
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const dryRun = args.includes('--dry-run');
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text' });

const asArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const text = (x) => (x == null ? '' : typeof x === 'object' ? (x['#text'] ?? '') : String(x));
const linkOf = (l) => {
  const ls = asArray(l);
  const alt = ls.find((x) => typeof x === 'object' && (x['@rel'] ?? 'alternate') === 'alternate') ?? ls[0];
  return typeof alt === 'object' ? alt['@href'] ?? text(alt) : text(alt);
};

function parseFeed(body, type) {
  const doc = xml.parse(body);
  if (doc.rss) {
    return asArray(doc.rss.channel?.item).map((it) => ({
      id: text(it.guid) || text(it.link),
      title: stripTags(text(it.title)),
      link: text(it.link),
      published: text(it.pubDate) || null,
      summary: stripTags(text(it.description)).slice(0, 1000),
    }));
  }
  if (doc.feed) {
    return asArray(doc.feed.entry).map((it) => ({
      id: text(it.id) || linkOf(it.link),
      title: stripTags(text(it.title)),
      link: linkOf(it.link),
      published: text(it.published) || text(it.updated) || null,
      summary: stripTags(text(it.summary) || text(it.content)).slice(0, 1000),
      // 著者名は保存しない（個人情報を持たない方針）。人数だけ
      ...(type === 'arxiv' ? { authors_count: asArray(it.author).length, categories: asArray(it.category).map((c) => c['@term']).filter(Boolean) } : {}),
    }));
  }
  throw new Error('RSS/Atom として読めません');
}

function parsePage(body) {
  const title = stripTags(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  const desc = body.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ?? '';
  const main = body.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? body.match(/<body[\s\S]*?<\/body>/i)?.[0] ?? body;
  const content = stripTags(main).slice(0, 20000);
  return [{ id: 'page', title, link: null, published: null, summary: stripTags(desc).slice(0, 500), content, content_hash: sha256(content) }];
}

const lastHit = new Map();
let total = { sources: 0, fetched: 0, newItems: 0, skipped: 0 };

for (const src of cfg.sources) {
  if (only && src.id !== only) continue;
  if (!only && !src.enabled) continue;
  total.sources++;
  const tag = `[${src.id}]`;
  if (!src.terms?.checked_at) {
    console.log(`${tag} 飛ばす: 規約を確認していない（sources.json の terms.checked_at が空）`);
    total.skipped++;
    continue;
  }
  if (src.terms.automated_access === 'prohibited') {
    console.log(`${tag} 飛ばす: 規約で機械的な取得が禁止`);
    total.skipped++;
    continue;
  }
  const robots = await robotsAllows(src.url, cfg.user_agent);
  if (!robots.allowed) {
    console.log(`${tag} 飛ばす: robots.txt（${robots.reason}）`);
    total.skipped++;
    continue;
  }
  if (dryRun) {
    console.log(`${tag} 取得できる状態（robots: ${robots.reason}／規約確認 ${src.terms.checked_at}）`);
    continue;
  }
  // 同じホストへの間隔
  const host = new URL(src.url).host;
  const wait = Math.max(src.rate_limit_seconds ?? cfg.default_rate_limit_seconds, robots.crawlDelay ?? 0) * 1000;
  const since = Date.now() - (lastHit.get(host) ?? 0);
  if (since < wait) await sleep(wait - since);
  lastHit.set(host, Date.now());

  let res, body;
  try {
    res = await fetch(src.url, { headers: { 'User-Agent': cfg.user_agent, Accept: '*/*' }, signal: AbortSignal.timeout(30000), redirect: 'follow' });
    body = await res.text();
  } catch (e) {
    console.log(`${tag} 取得失敗: ${e.message}`);
    total.skipped++;
    continue;
  }
  if (!res.ok) {
    console.log(`${tag} 取得失敗: HTTP ${res.status}`);
    total.skipped++;
    continue;
  }
  total.fetched++;
  let items;
  try {
    items = src.type === 'page' ? parsePage(body) : parseFeed(body, src.type);
  } catch (e) {
    console.log(`${tag} 解析失敗: ${e.message}`);
    continue;
  }

  // 新しいものだけ残す（既読の記録は staging/raw/<id>/seen.json）
  const seenPath = new URL(`staging/raw/${src.id}/seen.json`, ROOT);
  const seen = readJson(seenPath, {});
  const fresh = items.filter((it) => {
    const key = src.type === 'page' ? `page:${it.content_hash}` : `item:${it.id}`;
    if (seen[key]) return false;
    seen[key] = today();
    return true;
  });
  if (fresh.length === 0) {
    console.log(`${tag} 新着なし（${items.length}件はすべて取得済み）`);
    writeJson(seenPath, seen);
    continue;
  }
  const fetchedAt = nowIso();
  const record = {
    source_id: src.id,
    url: src.url,
    final_url: res.url,
    title: src.title,
    publisher: src.publisher,
    type: src.type,
    fetched_at: fetchedAt,
    http_status: res.status,
    content_hash: sha256(body),
    license_note: src.license_note,
    terms: { url: src.terms.url, checked_at: src.terms.checked_at, summary: src.terms.summary },
    page_changed: src.type === 'page' ? Object.keys(seen).filter((k) => k.startsWith('page:')).length > 1 : undefined,
    items: fresh,
  };
  const out = new URL(`staging/raw/${src.id}/${today()}/${record.content_hash.slice(0, 12)}.json`, ROOT);
  writeJson(out, record);
  writeJson(seenPath, seen);
  total.newItems += fresh.length;
  console.log(`${tag} 新着 ${fresh.length}件 → ${out.pathname.replace(ROOT.pathname, '')}`);
}

console.log(`完了: 取得元 ${total.sources}／取得 ${total.fetched}／新着 ${total.newItems}件／飛ばした ${total.skipped}`);
if (total.newItems > 0) console.log('次: collector/prompts/structure.md を Claude Code に渡して staging/drafts/ に下書きを作らせる');
