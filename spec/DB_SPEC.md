# DB_SPEC — データベースの共通仕様

全事業が同じ型を使う。中身は `template/db/schema.sql`（Cloudflare D1 = SQLite）。この文書とスキーマは同時に直す。

## 1. 中心の約束

**公開する値は、1つずつ「出典・確かさ・確認日・確認者」を持つ。** これが無い値はDBに入れられない（列が `NOT NULL` と `CHECK` で守っている）。

| 持つもの | 列 | 値 |
|---|---|---|
| 出典 | `source_id` → `sources` | URL・題名・発行元・公開日・取得日時・利用条件・本文のハッシュ |
| 確かさ | `confidence` | `fact`＝事実（出典にそのまま書いてある）／`estimate`＝推定（出典の数字からの計算・第三者の推定値）／`speculation`＝推測（こちらの見立て） |
| 確認日 | `checked_at` | 最後に出典と突き合わせた日（YYYY-MM-DD） |
| 確認者 | `checked_by` | `human`＝人が出典と突き合わせた／`ai`＝AIが突き合わせただけ |
| 書いた人 | `drafted_by` | `human`／`ai`。AIが書いた値は人が確認した後も `ai` のまま残る（＝AIの印） |

**公開できるのは `checked_by = 'human'` の値だけ**（ビュー `public_claims`）。サイトの本番ビルドとMCPの本番モードはこのビューしか読まない。

## 2. 表

| 表 | 1行の意味 | 主な列 |
|---|---|---|
| `entity_types` | 実体の種類 | `type`（英小文字）, `label`, `label_en`, `attributes_schema` |
| `entities` | 実体（会社・製品・宿・素材・事例…） | `id`（固定の文字列ID＝URL）, `type`, `name`, `name_en`, `aliases`(JSON配列), `attributes`(JSONオブジェクト), `status`, `merged_into`, `created_at`, `updated_at` |
| `sources` | 出典（URL×取得日時で1行） | `url`, `title`, `publisher`, `published_at`, `fetched_at`, `license_note`, `archived_hash` |
| `claims` | 値（実体のある項目＝ある値） | `entity_id`, `field`, `value`, `unit`, `lang`, `source_id`, `evidence`, `confidence`, `drafted_by`, `checked_by`, `checked_at`, `superseded_by`, `retracted` |
| `relations` | 実体どうしの関係 | `from_id`, `to_id`, `type`, `source_id`, `confidence`, `checked_by`, `checked_at` |
| `events` | 出来事（ニュース・発表・落札・規約変更…） | `date`, `type`, `summary`, `summary_en`, `entity_ids`(JSON配列), `source_id`, `confidence`, `checked_by`, `checked_at` |
| `ingest_log` | 取り込みの記録 | `file`, `file_hash`, `reviewer`, `counts` |
| `mcp_calls` | MCPの呼び出し記録 | `ts`, `tool`, `client_name`, `ok`, `result_count`, `duration_ms`（IPは持たない） |
| `kpi_daily` | 日ごとのKPI | `date`, `metric`, `value`, `origin` |

ビュー: `current_claims`（取り下げ・置き換え済みを除いた今の値＋出典の情報）、`public_claims`（そのうち人が確認したもの）。

## 3. 決まりごと

### 実体のID
- 英小文字・数字・ハイフン、2〜80字。**作ったら変えない**（URLとMCPの応答に出るため）。名前が変わっても変えない。
- 同じものを2つ作ってしまったら、片方を `status='merged'`・`merged_into=<残す方>` にする（削除しない。古いURLから転送できるように）。

### 種類（type）の拡張
- 事業ごとに `entity_types` へ行を足す。例: ロボット台帳なら `robot`, `deployment`, `procurement`／宿のDBなら `stay`, `architect`, `material`。
- 下書きJSONの `entity_types` に書けば、取り込み時に足される。項目のメモは `attributes_schema` に（強制はしない）。

### 値（claims）
- **事実は `claims` に書く。** `entities.attributes` は出典の要らない分類用のメタ情報（並べ替え・絞り込み用のタグ）だけ。
- 項目名 `field` は英小文字と `_`。単位は `unit` か項目名に（`price_jpy`, `payload_kg`）。
- 言語: `ja`／`en`／`und`（言語に依らない値＝数字・型番・日付）。英語ページは `en`→`und`→`ja` の順で表示する。
- **値を直すときは UPDATE しない。** 新しい行を入れ、古い行の `superseded_by` に新しい行のIDを入れる（`collector/ingest.mjs` が自動でやる）。古い行は変更履歴として残る。
- 1つの項目（実体×field×言語）につき、今効いている値は1つ。複数の値を持つものは項目名を分けるか、関係（relations）にする。
- 誤りと分かった値は `retracted = 1`（消さない）。
- `evidence` は出典の該当箇所の短い抜き書き（200字以内）。人の確認に使い、公開ページには出さない。

### 出典（sources）
- 同じURLでも取得日時が違えば別の行（原文の変更を追えるように）。`archived_hash` に取得した本文の sha256 を入れると変更検知に使える。
- `license_note` に利用条件を書く（例: `CC BY 4.0`、`メタデータ CC0`、`参照のみ（転載不可）`）。
- 他サイトの本文・表をそのまま写さない。値は事実の要点だけ、出来事は自分の言葉で1〜2文。

### 個人情報
- 人の名前・メールアドレス・電話番号・個人の住所は入れない（検査で落とす）。扱うのは会社・団体・製品・場所・作品の公開情報だけ。
- MCPの記録にもIPアドレス・利用者を特定できる値を入れない。

## 4. 流れの中での位置

```
収集(staging/raw) → 下書き(staging/drafts, AI) → 検査(staging/validated) → 人の確認(review) → 取り込み(D1)
  → サイト(db-export → src/data/*.json → 静的ページ) / MCP(Workers が D1 を直接読む)
```
詳しくは `collector/README.md`。

## 5. 変更のしかた

- 列や表を足すときは `db/migrations/NNNN_説明.sql` を足し、`schema.sql` にも同じ内容を反映する（新しい事業は schema.sql だけで作れるように）。
- 既存の列の意味を変えない。変えるなら新しい列を足して移す。
- 本番の D1 への適用は運営者が手で行う操作（`npx wrangler d1 execute DB --remote --file ...`。ログインが要る）。
