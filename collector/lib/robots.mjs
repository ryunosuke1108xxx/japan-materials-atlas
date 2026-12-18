// robots.txt の簡易判定（User-agent が自分の名前か * のグループの Allow/Disallow を、一番長く一致したものの勝ちで見る）。
// 取れない（404 等）なら許可、サーバー障害・通信失敗なら「取らない」に倒す。
const cache = new Map();

function parse(text) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) { cur = { agents: [], rules: [], crawlDelay: null }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === 'allow' || key === 'disallow') cur.rules.push({ allow: key === 'allow', path: val });
    if (key === 'crawl-delay') cur.crawlDelay = Number(val) || null;
  }
  return groups;
}

function match(path, rulePath) {
  if (rulePath === '') return false;
  const re = new RegExp('^' + rulePath.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  return re.test(path);
}

export async function robotsAllows(url, userAgent) {
  const u = new URL(url);
  const origin = u.origin;
  let entry = cache.get(origin);
  if (!entry) {
    try {
      const res = await fetch(`${origin}/robots.txt`, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(15000) });
      if (res.status >= 500) entry = { error: `robots.txt HTTP ${res.status}` };
      else if (!res.ok) entry = { groups: [] };
      else entry = { groups: parse(await res.text()) };
    } catch (e) {
      entry = { error: `robots.txt 取得失敗: ${e.message}` };
    }
    cache.set(origin, entry);
  }
  if (entry.error) return { allowed: false, reason: entry.error };
  const token = userAgent.split('/')[0].toLowerCase();
  const group = entry.groups.find((g) => g.agents.some((a) => a !== '*' && token.includes(a))) ?? entry.groups.find((g) => g.agents.includes('*'));
  if (!group) return { allowed: true, reason: '該当するグループなし', crawlDelay: null };
  const path = u.pathname + u.search;
  let best = null;
  for (const r of group.rules) {
    if (match(path, r.path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return { allowed: !best || best.allow, reason: best ? `${best.allow ? 'Allow' : 'Disallow'}: ${best.path}` : '一致する規則なし', crawlDelay: group.crawlDelay };
}
