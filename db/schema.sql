-- studio-kit 共通スキーマ（Cloudflare D1 = SQLite）
-- 正典: spec/DB_SPEC.md。ここを変えたら DB_SPEC.md も同時に直す。
-- 中心の約束: 公開する値（claims）には必ず「出典(source_id)・確かさ(confidence)・確認日(checked_at)・確認者(checked_by)」が付く。
-- 何度流しても壊れないように IF NOT EXISTS で書く。列の追加・変更は db/migrations/ に番号つきで足す。

PRAGMA foreign_keys = ON;

-- 実体の種類。事業ごとに行を足して拡張する（ロボット・宿・素材・事例など）。
CREATE TABLE IF NOT EXISTS entity_types (
  type        TEXT PRIMARY KEY CHECK (type GLOB '[a-z]*' AND type NOT GLOB '*[^a-z0-9_]*'),
  label       TEXT NOT NULL,            -- 日本語の表示名
  label_en    TEXT NOT NULL,            -- 英語の表示名
  description TEXT,
  attributes_schema TEXT CHECK (attributes_schema IS NULL OR json_valid(attributes_schema)) -- attributes に入れてよい項目のメモ（JSON Schema 風。強制はしない）
);

INSERT OR IGNORE INTO entity_types (type, label, label_en, description) VALUES
  ('organization', '組織', 'Organization', '会社・団体・行政機関'),
  ('product',      '製品', 'Product',      '製品・機種・サービス'),
  ('place',        '場所', 'Place',        '施設・地域・宿'),
  ('work',         '作品・資料', 'Work',   '論文・データセット・建築作品など'),
  ('topic',        '主題', 'Topic',        '技術・素材・分野など、上のどれにも当たらないもの');

-- 実体。id は URL に使う固定の文字列ID（作ったら変えない。名前が変わっても id は変えない）。
CREATE TABLE IF NOT EXISTS entities (
  id          TEXT PRIMARY KEY CHECK (length(id) BETWEEN 2 AND 80 AND id GLOB '[a-z0-9]*' AND id NOT GLOB '*[^a-z0-9-]*'),
  type        TEXT NOT NULL REFERENCES entity_types(type),
  name        TEXT NOT NULL,
  name_en     TEXT,
  aliases     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(aliases) AND json_type(aliases) = 'array'), -- 別名・表記ゆれ（名寄せと検索に使う）
  attributes  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes) AND json_type(attributes) = 'object'), -- 出典の要らない分類用のメタ情報だけ。事実は claims に書く
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'retired')),
  merged_into TEXT REFERENCES entities(id), -- 名寄せで統合したときの行き先（URL の転送に使う）
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(type);

-- 出典。1つのURL（取得した版）に1行。
CREATE TABLE IF NOT EXISTS sources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  url           TEXT NOT NULL CHECK (url LIKE 'http://%' OR url LIKE 'https://%'),
  title         TEXT,
  publisher     TEXT,
  published_at  TEXT,                    -- 出典側の公開日（分かれば）
  fetched_at    TEXT NOT NULL,           -- こちらが取得・閲覧した日時
  license_note  TEXT,                    -- 利用条件のメモ（例: CC BY 4.0／引用のみ／不明）
  archived_hash TEXT,                    -- 取得した本文のハッシュ（sha256）。原文が変わったかの検出に使う
  UNIQUE (url, fetched_at)
);
CREATE INDEX IF NOT EXISTS idx_sources_url ON sources(url);

-- 主張（値）。1行＝「この実体のこの項目はこの値」。出典・確かさ・確認日・確認者が必ず付く。
-- 値を直すときは UPDATE しない。新しい行を入れて、古い行の superseded_by に新しい行の id を入れる（変更履歴になる）。
CREATE TABLE IF NOT EXISTS claims (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_id     TEXT NOT NULL REFERENCES entities(id),
  field         TEXT NOT NULL CHECK (field GLOB '[a-z]*' AND field NOT GLOB '*[^a-z0-9_]*'), -- 項目名（例: founded_year, license, price_jpy）
  value         TEXT NOT NULL,           -- 値（数字も文字列で持つ。単位は field 名か unit に）
  unit          TEXT,                    -- 単位（円・台・% など）
  lang          TEXT NOT NULL DEFAULT 'ja' CHECK (lang IN ('ja', 'en', 'und')),
  source_id     INTEGER NOT NULL REFERENCES sources(id),
  evidence      TEXT,                    -- 出典の該当箇所の短い抜き書き（確認用。200字以内を目安。公開ページには出さない）
  confidence    TEXT NOT NULL CHECK (confidence IN ('fact', 'estimate', 'speculation')), -- 事実／推定／推測
  drafted_by    TEXT NOT NULL CHECK (drafted_by IN ('human', 'ai')),  -- 誰が値を書いたか（AI が書いたら永久に ai のまま＝印が残る）
  checked_by    TEXT NOT NULL CHECK (checked_by IN ('human', 'ai')),  -- 最後に出典と突き合わせたのは誰か。公開は human のときだけ
  checked_at    TEXT NOT NULL,           -- 最後に出典と突き合わせた日（YYYY-MM-DD）
  superseded_by INTEGER REFERENCES claims(id),
  retracted     INTEGER NOT NULL DEFAULT 0 CHECK (retracted IN (0, 1)), -- 誤りと分かって取り下げた
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_claims_entity ON claims(entity_id, field);
CREATE INDEX IF NOT EXISTS idx_claims_source ON claims(source_id);

-- 実体どうしの関係（例: 宿 →設計した→ 建築家、導入事例 →使った→ 機種）。関係にも出典が要る。
CREATE TABLE IF NOT EXISTS relations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id    TEXT NOT NULL REFERENCES entities(id),
  to_id      TEXT NOT NULL REFERENCES entities(id),
  type       TEXT NOT NULL CHECK (type GLOB '[a-z]*' AND type NOT GLOB '*[^a-z0-9_]*'),
  source_id  INTEGER NOT NULL REFERENCES sources(id),
  confidence TEXT NOT NULL DEFAULT 'fact' CHECK (confidence IN ('fact', 'estimate', 'speculation')),
  drafted_by TEXT NOT NULL DEFAULT 'human' CHECK (drafted_by IN ('human', 'ai')),
  checked_by TEXT NOT NULL CHECK (checked_by IN ('human', 'ai')),
  checked_at TEXT NOT NULL,
  retracted  INTEGER NOT NULL DEFAULT 0 CHECK (retracted IN (0, 1)),
  UNIQUE (from_id, to_id, type, source_id)
);

-- 出来事（ニュース・発表・落札・規約変更など）。1件ごとに出典が要る。
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  type       TEXT NOT NULL CHECK (type GLOB '[a-z]*' AND type NOT GLOB '*[^a-z0-9_]*'), -- 例: announcement, deployment, procurement, paper, license_change
  summary    TEXT NOT NULL,              -- 1〜2文の要約（原文の書き写しはしない）
  summary_en TEXT,
  entity_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(entity_ids) AND json_type(entity_ids) = 'array'),
  source_id  INTEGER NOT NULL REFERENCES sources(id),
  confidence TEXT NOT NULL DEFAULT 'fact' CHECK (confidence IN ('fact', 'estimate', 'speculation')),
  drafted_by TEXT NOT NULL CHECK (drafted_by IN ('human', 'ai')),
  checked_by TEXT NOT NULL CHECK (checked_by IN ('human', 'ai')),
  checked_at TEXT NOT NULL,
  retracted  INTEGER NOT NULL DEFAULT 0 CHECK (retracted IN (0, 1)),
  UNIQUE (date, type, source_id)
);
CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);

-- 取り込みの記録（いつ・どのファイルから・何件入れたか）。
CREATE TABLE IF NOT EXISTS ingest_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  file        TEXT NOT NULL,
  file_hash   TEXT NOT NULL,
  reviewer    TEXT NOT NULL,             -- 確認した人の呼び名（実名は不要）
  counts      TEXT NOT NULL CHECK (json_valid(counts)),
  ingested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- MCP の呼び出し記録（計測用）。IPアドレス・利用者を特定できる値は入れない。
CREATE TABLE IF NOT EXISTS mcp_calls (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ts          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  tool        TEXT NOT NULL,
  client_name TEXT,                      -- MCP の clientInfo.name（例: claude-ai）。分かる範囲だけ
  ok          INTEGER NOT NULL CHECK (ok IN (0, 1)),
  result_count INTEGER,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mcp_calls_ts ON mcp_calls(ts);

-- 日ごとのKPI（Search Console・広告・手入力の数字など）。ダッシュボードが読む。
CREATE TABLE IF NOT EXISTS kpi_daily (
  date   TEXT NOT NULL,
  metric TEXT NOT NULL,
  value  REAL NOT NULL,
  origin TEXT NOT NULL,                  -- search_console / cf_web_analytics / adsense / manual など
  PRIMARY KEY (date, metric, origin)
);

-- 今効いている主張（取り下げ・置き換え済みを除く）。
CREATE VIEW IF NOT EXISTS current_claims AS
  SELECT c.*, s.url AS source_url, s.title AS source_title, s.publisher AS source_publisher,
         s.published_at AS source_published_at, s.license_note AS source_license_note
  FROM claims c JOIN sources s ON s.id = c.source_id
  WHERE c.superseded_by IS NULL AND c.retracted = 0;

-- 公開してよい主張（人が確認したものだけ）。サイト・MCP の strict モードはここだけを読む。
CREATE VIEW IF NOT EXISTS public_claims AS
  SELECT * FROM current_claims WHERE checked_by = 'human';
