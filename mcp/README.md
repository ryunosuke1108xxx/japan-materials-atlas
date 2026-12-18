# mcp — 読み取り専用のリモートMCPサーバー（Cloudflare Workers）

事業のD1（entities / claims / events）を、AIエージェントから検索・取得できるようにする雛形。

## 選んだ仕組みと理由（2026-12-09 時点）

| 候補 | 判断 |
|---|---|
| **公式 MCP TypeScript SDK v2（`@modelcontextprotocol/server` の `createMcpHandler`）** | **採用**。2026-07-28 版の仕様を実装した安定版（npm の README の記載）。Workers 向けの組み込み（`workerd` 用の部品）があり、セッションを持たない形で動く。依存が少ない（4パッケージ） |
| Cloudflare `agents` パッケージの `createMcpHandler` | 不採用。中身は同じ公式SDK v2 を呼ぶ形で、依存が多い（約170パッケージ）。認証・状態（Durable Objects）が要る事業になったら検討 |
| 旧SDK v1（`@modelcontextprotocol/sdk`）の WebStandardStreamableHTTPServerTransport | 不採用。v2 が後継（v1 から v2 への移行ガイドがある） |

読み取り専用・認証なし・セッションなしの今の用途には、公式SDK v2 だけで足りる。

## ツール

| ツール | 入力 | 返すもの |
|---|---|---|
| `search_entities` | `query`（部分一致）, `type`, `limit`(≤20) | 実体の一覧＋各実体の代表的な値（最大3件、出典つき）＋ページURL |
| `get_entity` | `id` | 実体の全部の値（出典URL・確かさ・確認日・確認者・AIの印）・関係・出来事 |
| `list_events` | `since`, `until`, `entity_id`, `type`, `limit`(≤50) | 出来事（出典URL・確かさ・確認日つき） |

- すべてのツールに読み取り専用の注記（`readOnlyHint` など）。書き込みのツールは作らない。
- 返す値には必ず `source.url`・`confidence`・`checked_at` が付く（DBの型がそれ以外を許さない）。
- `PUBLISH_MODE=strict`（本番の既定）は人が確認した値だけを返す。`npm run dev` はローカル確認用に `preview`（AIが確認しただけの値も、`checked_by: "ai"` と `ai_drafted: true` つきで返す）。
- 認証なし・個人情報なし。呼び出し記録（`mcp_calls`）はツール名・成否・件数・所要時間・クライアント名（User-Agent の先頭の製品名）だけ。IPは持たない。
- レート制限: Workers Rate Limiting（1接続元あたり60秒に60回）。キーはその場で使うだけで保存しない。バインディングが無い環境では Worker 内の簡易な制限に切り替わる。

## ローカルで動かす（ログイン・デプロイはしない）

```sh
# 事業のフォルダで（サイトと同じ D1 を ../.wrangler/state で共有する）
npm install && npm run db:init && npm run demo:seed   # まだなら
npm run mcp:install
npm run mcp:dev                     # http://localhost:8787/mcp （wrangler はこのフォルダの devDependencies）
```

### 確かめ方 1: スクリプト
```sh
cd mcp && node smoke.mjs http://localhost:8787 <実体ID>
```
initialize → tools/list → search_entities → get_entity → list_events を呼び、すべての値に出典URL・確かさ・確認日があるかを確かめる。

### 確かめ方 2: curl
```sh
curl -s -X POST http://localhost:8787/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2025-06-18' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_entity","arguments":{"id":"cloudflare-d1"}}}'
```

### 確かめ方 3: MCP Inspector
```sh
npx @modelcontextprotocol/inspector   # 画面で Transport=Streamable HTTP、URL=http://localhost:8787/mcp
```
（Inspector は公式の確認用ツール。初回に npx がパッケージを取ってくる）

## 本番に出すとき（運営者）

1. Cloudflare で D1 を作り、`wrangler.jsonc` の `database_id` を書き換える（サイト側の `wrangler.jsonc` も同じ値に）。
2. `SITE_URL` を事業のドメインに、`ratelimits.namespace_id` を事業ごとの番号に。
3. `npx wrangler deploy`（ログインが要る）。
4. 登録一覧（公式レジストリ・Glama・Claudeのコネクタ一覧）への掲載。
