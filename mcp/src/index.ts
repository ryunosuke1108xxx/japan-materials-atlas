// 読み取り専用のリモートMCPサーバー（Cloudflare Workers）
// - 公式 MCP TypeScript SDK v2（@modelcontextprotocol/server）の createMcpHandler を使う。
//   セッションを持たない（stateless）。2026-07-28 版の仕様と、2025年版のクライアント（stateless で応答）の両方に答える。
// - 認証なし・書き込みなし・個人情報なし。返す値には必ず 出典URL・確かさ・確認日 を付ける。
// - 呼び出しは D1 の mcp_calls に「ツール名・成否・件数・所要時間・クライアント名」だけ記録する（IPは記録しない）。
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import * as z from 'zod';

// ---- 実行環境の型（必要な分だけ。`npm run types` で wrangler が完全な型を作れる） ----
interface D1Result<T> { results: T[] }
interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}
interface D1Database { prepare(sql: string): D1Prepared }
interface RateLimit { limit(opts: { key: string }): Promise<{ success: boolean }> }
interface ExecutionContext { waitUntil(p: Promise<unknown>): void }
export interface Env {
  DB: D1Database;
  RATE_LIMITER?: RateLimit;
  PUBLISH_MODE?: string;
  SITE_URL?: string;
  LOG_CALLS?: string;
}

const SERVER_NAME = 'japan-materials-atlas-mcp';
const SERVER_VERSION = '0.1.0';
const CONFIDENCE_LABEL: Record<string, { ja: string; en: string }> = {
  fact: { ja: '事実', en: 'fact' },
  estimate: { ja: '推定', en: 'estimate' },
  speculation: { ja: '推測', en: 'speculation' },
};
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const NOTE =
  'Read-only. Every value includes source_url, confidence (fact/estimate/speculation) and checked_at. ' +
  'Cite source_url when you use a value. 読み取り専用。値を使うときは source_url を出典として示してください。';

type ClaimRow = {
  entity_id: string; field: string; value: string; unit: string | null; lang: string;
  confidence: string; drafted_by: string; checked_by: string; checked_at: string;
  source_url: string; source_title: string | null; source_publisher: string | null;
};

function claimView(env: Env) {
  // strict 以外の値が来ても安全側（strict）に倒す
  return env.PUBLISH_MODE === 'preview' ? 'current_claims' : 'public_claims';
}
function pageUrl(env: Env, id: string) {
  return new URL(`/entities/${id}/`, env.SITE_URL || 'https://example.invalid').href;
}
function formatClaim(c: ClaimRow) {
  return {
    field: c.field,
    value: c.value,
    unit: c.unit,
    lang: c.lang,
    confidence: c.confidence,
    confidence_label_ja: CONFIDENCE_LABEL[c.confidence]?.ja ?? c.confidence,
    checked_at: c.checked_at,
    checked_by: c.checked_by,
    ai_drafted: c.drafted_by === 'ai',
    source: { url: c.source_url, title: c.source_title, publisher: c.source_publisher },
  };
}
function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}
function ok(data: Record<string, unknown>) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }], structuredContent: data };
}
function fail(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

function buildServer(env: Env, log: (tool: string, okFlag: boolean, count: number | null, started: number) => void) {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: NOTE });
  const view = claimView(env);

  server.registerTool(
    'search_entities',
    {
      title: 'Search entities',
      description: `名前・英語名・別名・IDで実体を探す。各結果に代表的な値（出典つき）を最大3件付ける。${NOTE}`,
      inputSchema: z.object({
        query: z.string().min(1).max(100).describe('検索語（部分一致）'),
        type: z.string().max(40).optional().describe('実体の種類で絞る（例: organization, product, place）'),
        limit: z.number().int().min(1).max(20).optional().describe('最大件数（既定10）'),
      }),
      annotations: READ_ONLY,
    },
    async ({ query, type, limit }) => {
      const started = Date.now();
      try {
        const like = `%${escapeLike(query)}%`;
        const rows = await env.DB.prepare(
          `SELECT e.id, e.type, e.name, e.name_en, e.aliases FROM entities e
           WHERE e.status = 'active'
             AND (e.name LIKE ?1 ESCAPE '\\' OR e.name_en LIKE ?1 ESCAPE '\\' OR e.aliases LIKE ?1 ESCAPE '\\' OR e.id LIKE ?1 ESCAPE '\\')
             AND (?2 IS NULL OR e.type = ?2)
             AND EXISTS (SELECT 1 FROM ${view} c WHERE c.entity_id = e.id)
           ORDER BY e.name LIMIT ?3`,
        ).bind(like, type ?? null, limit ?? 10).all<{ id: string; type: string; name: string; name_en: string | null; aliases: string }>();
        const results = [];
        for (const r of rows.results) {
          const cs = await env.DB.prepare(`SELECT * FROM ${view} WHERE entity_id = ? ORDER BY field LIMIT 3`).bind(r.id).all<ClaimRow>();
          results.push({
            id: r.id, type: r.type, name: r.name, name_en: r.name_en, aliases: JSON.parse(r.aliases),
            page_url: pageUrl(env, r.id),
            sample_claims: cs.results.map(formatClaim),
          });
        }
        log('search_entities', true, results.length, started);
        return ok({ query, count: results.length, results });
      } catch (e) {
        log('search_entities', false, null, started);
        return fail(`search failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    'get_entity',
    {
      title: 'Get entity',
      description: `IDで1件の実体を取得し、全部の値（出典・確かさ・確認日つき）・関係・出来事を返す。${NOTE}`,
      inputSchema: z.object({ id: z.string().min(2).max(80).regex(/^[a-z0-9-]+$/).describe('実体のID（URLに使う固定ID）') }),
      annotations: READ_ONLY,
    },
    async ({ id }) => {
      const started = Date.now();
      try {
        const e = await env.DB.prepare(
          `SELECT id, type, name, name_en, aliases, status, merged_into, updated_at FROM entities WHERE id = ?`,
        ).bind(id).first<{ id: string; type: string; name: string; name_en: string | null; aliases: string; status: string; merged_into: string | null; updated_at: string }>();
        if (!e) { log('get_entity', true, 0, started); return fail(`not found: ${id}`); }
        if (e.status === 'merged' && e.merged_into) { log('get_entity', true, 0, started); return ok({ id, merged_into: e.merged_into }); }
        const claims = await env.DB.prepare(`SELECT * FROM ${view} WHERE entity_id = ? ORDER BY field, id`).bind(id).all<ClaimRow>();
        if (claims.results.length === 0) { log('get_entity', true, 0, started); return fail(`no published values for: ${id}`); }
        const strict = view === 'public_claims';
        const rel = await env.DB.prepare(
          `SELECT r.from_id, r.to_id, r.type, r.confidence, r.checked_at, s.url AS source_url, s.title AS source_title
           FROM relations r JOIN sources s ON s.id = r.source_id
           WHERE (r.from_id = ?1 OR r.to_id = ?1) AND r.retracted = 0 ${strict ? "AND r.checked_by = 'human'" : ''} LIMIT 100`,
        ).bind(id).all();
        const ev = await env.DB.prepare(
          `SELECT e.date, e.type, e.summary, e.summary_en, e.confidence, e.checked_at, s.url AS source_url, s.title AS source_title
           FROM events e JOIN sources s ON s.id = e.source_id
           WHERE e.retracted = 0 ${strict ? "AND e.checked_by = 'human'" : ''}
             AND EXISTS (SELECT 1 FROM json_each(e.entity_ids) j WHERE j.value = ?1)
           ORDER BY e.date DESC LIMIT 20`,
        ).bind(id).all();
        const data = {
          id: e.id, type: e.type, name: e.name, name_en: e.name_en, aliases: JSON.parse(e.aliases),
          page_url: pageUrl(env, e.id),
          claims: claims.results.map(formatClaim),
          relations: rel.results,
          events: ev.results,
        };
        log('get_entity', true, claims.results.length, started);
        return ok(data);
      } catch (err) {
        log('get_entity', false, null, started);
        return fail(`get failed: ${(err as Error).message}`);
      }
    },
  );

  server.registerTool(
    'list_events',
    {
      title: 'List events',
      description: `出来事（ニュース・発表など）を新しい順に返す。各件に出典URLと確かさを付ける。${NOTE}`,
      inputSchema: z.object({
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('この日以降（YYYY-MM-DD）'),
        until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('この日以前（YYYY-MM-DD）'),
        entity_id: z.string().max(80).optional().describe('この実体に関係する出来事だけ'),
        type: z.string().max(40).optional(),
        limit: z.number().int().min(1).max(50).optional().describe('最大件数（既定20）'),
      }),
      annotations: READ_ONLY,
    },
    async ({ since, until, entity_id, type, limit }) => {
      const started = Date.now();
      try {
        const strict = view === 'public_claims';
        const rows = await env.DB.prepare(
          `SELECT e.date, e.type, e.summary, e.summary_en, e.entity_ids, e.confidence, e.checked_at, e.checked_by, e.drafted_by,
                  s.url AS source_url, s.title AS source_title, s.publisher AS source_publisher
           FROM events e JOIN sources s ON s.id = e.source_id
           WHERE e.retracted = 0 ${strict ? "AND e.checked_by = 'human'" : ''}
             AND (?1 IS NULL OR e.date >= ?1) AND (?2 IS NULL OR e.date <= ?2)
             AND (?3 IS NULL OR EXISTS (SELECT 1 FROM json_each(e.entity_ids) j WHERE j.value = ?3))
             AND (?4 IS NULL OR e.type = ?4)
           ORDER BY e.date DESC LIMIT ?5`,
        ).bind(since ?? null, until ?? null, entity_id ?? null, type ?? null, limit ?? 20).all<Record<string, string>>();
        const events = rows.results.map((r) => ({
          date: r.date, type: r.type, summary: r.summary, summary_en: r.summary_en,
          entity_ids: JSON.parse(r.entity_ids),
          confidence: r.confidence, checked_at: r.checked_at, checked_by: r.checked_by, ai_drafted: r.drafted_by === 'ai',
          source: { url: r.source_url, title: r.source_title, publisher: r.source_publisher },
        }));
        log('list_events', true, events.length, started);
        return ok({ count: events.length, events });
      } catch (err) {
        log('list_events', false, null, started);
        return fail(`list failed: ${(err as Error).message}`);
      }
    },
  );

  return server;
}

// ---- レート制限（バインディングが無い環境では、Worker 1つの中の簡易な制限に切り替える） ----
const memoryBuckets = new Map<string, { count: number; reset: number }>();
async function allowed(env: Env, key: string) {
  if (env.RATE_LIMITER) {
    try { return (await env.RATE_LIMITER.limit({ key })).success; } catch { /* 下の簡易版へ */ }
  }
  const now = Date.now();
  const b = memoryBuckets.get(key);
  if (!b || b.reset < now) { memoryBuckets.set(key, { count: 1, reset: now + 60_000 }); return true; }
  b.count += 1;
  return b.count <= 60;
}

/** クライアント名（User-Agent の先頭の製品名だけ。個人を特定できる値は持たない） */
function clientName(req: Request) {
  const ua = req.headers.get('user-agent') ?? '';
  const first = ua.split(/[\s/]/)[0]?.slice(0, 40);
  return first || null;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version',
};

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/' && req.method === 'GET') {
      return Response.json(
        { name: SERVER_NAME, version: SERVER_VERSION, endpoint: '/mcp', read_only: true, auth: 'none', tools: ['search_entities', 'get_entity', 'list_events'], note: NOTE },
        { headers: CORS },
      );
    }
    if (url.pathname !== '/mcp') return new Response('Not found', { status: 404, headers: CORS });

    // 接続元ごとのレート制限。キーはその場でしか使わず、保存しない
    const key = req.headers.get('cf-connecting-ip') ?? 'local';
    if (!(await allowed(env, key))) {
      return new Response(JSON.stringify({ error: 'rate_limited', retry_after_seconds: 60 }), {
        status: 429, headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '60' },
      });
    }

    const client = clientName(req);
    const log = (tool: string, okFlag: boolean, count: number | null, started: number) => {
      if (env.LOG_CALLS !== '1') return;
      ctx.waitUntil(
        env.DB.prepare('INSERT INTO mcp_calls (tool, client_name, ok, result_count, duration_ms) VALUES (?, ?, ?, ?, ?)')
          .bind(tool, client, okFlag ? 1 : 0, count, Date.now() - started)
          .run()
          .catch(() => undefined),
      );
    };

    const handler = createMcpHandler(() => buildServer(env, log), { responseMode: 'json' });
    const res = await handler.fetch(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
};
