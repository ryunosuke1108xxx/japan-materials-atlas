#!/usr/bin/env node
// ローカルの MCP（npm run dev で起動中）を curl 相当で叩く確認用スクリプト。
//   node smoke.mjs [ベースURL] [実体ID]
// initialize → tools/list → search_entities → get_entity → list_events の順に呼び、出典URLが返ったかを確かめる。
const base = process.argv[2] ?? 'http://localhost:8787';
const sampleId = process.argv[3];
const endpoint = `${base.replace(/\/$/, '')}/mcp`;
let nextId = 1;

async function rpc(method, params) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18',
      'User-Agent': 'studio-kit-smoke/0.1',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  const text = await res.text();
  let body;
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const line = text.split('\n').find((l) => l.startsWith('data:'));
    body = line ? JSON.parse(line.slice(5)) : null;
  } else {
    body = text ? JSON.parse(text) : null;
  }
  if (!res.ok || body?.error) throw new Error(`${method}: HTTP ${res.status} ${JSON.stringify(body?.error ?? text).slice(0, 300)}`);
  return body.result;
}

const init = await rpc('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'studio-kit-smoke', version: '0.1' },
});
console.log('initialize:', init.serverInfo);
const tools = await rpc('tools/list', {});
console.log('tools:', tools.tools.map((t) => `${t.name}${t.annotations?.readOnlyHint ? '(read-only)' : ''}`).join(', '));

const search = await rpc('tools/call', { name: 'search_entities', arguments: { query: sampleId ? sampleId.slice(0, 3) : 'a', limit: 5 } });
const s = search.structuredContent;
console.log(`search_entities: ${s.count}件`, s.results.map((r) => r.id).join(', '));

const id = sampleId ?? s.results[0]?.id;
if (!id) {
  console.log('実体がありません（npm run demo:seed などでデータを入れてから再実行）');
  process.exit(1);
}
const got = await rpc('tools/call', { name: 'get_entity', arguments: { id } });
if (got.isError) throw new Error(got.content?.[0]?.text);
const g = got.structuredContent;
console.log(`get_entity(${id}): 値 ${g.claims.length}件`);
for (const c of g.claims) console.log(`  - ${c.field} = ${c.value}  [${c.confidence_label_ja}] 確認日 ${c.checked_at} 確認者 ${c.checked_by}  出典 ${c.source.url}`);
const missing = g.claims.filter((c) => !c.source?.url || !c.confidence || !c.checked_at);
if (missing.length) throw new Error(`出典・確かさ・確認日のどれかが無い値: ${missing.length}件`);

const ev = await rpc('tools/call', { name: 'list_events', arguments: { limit: 5 } });
console.log(`list_events: ${ev.structuredContent.count}件`);
console.log('OK: すべての値に出典URL・確かさ・確認日が付いています');
