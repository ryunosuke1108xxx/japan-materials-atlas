# 構造化の依頼文（Claude Code に渡す雛形）

使い方: 事業のリポジトリで Claude Code を開き、下の「依頼文」の `{{...}}` を埋めて貼る。
有料APIは使わない（運営者の Claude Code の契約内で動かす）。出力は `collector/validate.mjs` が機械で検査し、違反は落とされる。

---

## 依頼文

あなたは、この事業のデータベースに入れる「下書き」を作る担当です。DBへの書き込み・公開・外部への送信はしません。下書きのJSONを1つ書いたら終わりです。

### 読むもの
1. `spec/DB_SPEC.md`（データの型と約束。特に「1つの値に出典・確かさ・確認日」）
2. 公開前の品質チェック（出典のない値は書かない・推測を事実と書かない）
3. 生の記録: {{RAW_FILES}}（例: `staging/raw/arxiv-cs-ro/2026-12-09/*.json`）
4. この事業で扱う実体の種類と項目: {{ENTITY_TYPES_AND_FIELDS}}（例: type=robot の項目 maker, model, payload_kg, price_jpy ／ type=deployment の項目 site_type, started_on）
5. すでにDBにある実体のID一覧（重複して作らないため）: {{EXISTING_IDS_OR_COMMAND}}（例: `npx wrangler d1 execute DB --local --command "SELECT id,name,aliases FROM entities"` の結果）

### やること
- 生の記録の各項目を読み、この事業の対象に当たるものだけを拾う。当たらないものは捨ててよい（無理に作らない）。
- 拾ったものから、実体（entities）・値（claims）・関係（relations）・出来事（events）の下書きを作る。
- すでにある実体と同じものは、新しく作らずに既存のIDを使う。名前の表記ゆれは aliases に入れる。

### 守ること（破ると検査で落ちる）
1. **すべての値・関係・出来事に `source_ref` を付ける。** `source_ref` は同じファイルの `sources[].ref` を指す。出典の無い値は書かない。
2. 出典の `url` は、生の記録にある実際のURL（記事・論文・ページのURL）だけ。URLを作ったり推測したりしない。
3. `confidence` は3つだけ: `fact`＝出典にそのまま書いてある／`estimate`＝出典の数字からの計算・第三者の推定値／`speculation`＝こちらの見立て。迷ったら弱い方にする。
4. `evidence` に、出典の該当箇所を200字以内で抜き書きする（人が確認するため）。原文を長く写さない。
5. 値は短く、事実だけ。形容や評価（「画期的な」「業界最大の」）を値に入れない。
6. 人の名前・メールアドレス・電話番号・住所（個人のもの）は書かない。会社・団体・製品・場所の情報だけ。
7. 実体の `id` は英小文字・数字・ハイフンだけ（2〜80字）。一度決めたら変えない前提で、意味の分かる短い名前にする（例: `fanuc-crx-10ia`）。
8. 出来事の `summary` は1〜2文の要約（自分の言葉で。140字以内）。原文の見出しの書き写しにしない。
9. 分からない項目は書かない（空欄・「不明」の値を作らない）。

### 出力
`staging/drafts/{{YYYYMMDD}}-{{SOURCE_ID}}.json` に、次の形のJSONを1つ書く。

```json
{
  "draft_version": 1,
  "generated_by": "ai",
  "generated_at": "2026-12-09T10:00:00Z",
  "raw_files": ["staging/raw/arxiv-cs-ro/2026-12-09/abcd1234.json"],
  "entity_types": [
    { "type": "robot", "label": "ロボット", "label_en": "Robot" }
  ],
  "sources": [
    { "ref": "s1", "url": "https://arxiv.org/abs/2612.00001", "title": "論文の題名", "publisher": "arXiv",
      "published_at": "2026-12-08", "fetched_at": "2026-12-09T09:00:00Z", "license_note": "メタデータ CC0" }
  ],
  "entities": [
    { "id": "example-robot-x1", "type": "robot", "name": "X1", "name_en": "X1", "aliases": ["エックスワン"], "attributes": {} }
  ],
  "claims": [
    { "ref": "c1", "entity_id": "example-robot-x1", "field": "payload_kg", "value": "10", "unit": "kg", "lang": "und",
      "source_ref": "s1", "evidence": "The X1 has a payload of 10 kg ...", "confidence": "fact" }
  ],
  "relations": [
    { "ref": "r1", "from_id": "example-robot-x1", "to_id": "example-maker", "type": "made_by", "source_ref": "s1", "confidence": "fact" }
  ],
  "events": [
    { "ref": "e1", "date": "2026-12-08", "type": "paper", "summary": "X1の把持精度を評価した論文が公開された。", "summary_en": "A paper evaluating X1 grasping accuracy was published.",
      "entity_ids": ["example-robot-x1"], "source_ref": "s1", "confidence": "fact" }
  ]
}
```

- `entity_types` は、DBにまだ無い種類を使うときだけ書く。
- `ref` はファイルの中だけで使う番号（s1, c1, r1, e1…）。
- `drafted_by`・`checked_by`・`checked_at` は書かなくてよい（検査の段で `ai` と今日の日付が入る。人の確認は別の段）。

### 書き終えたら
`node collector/validate.mjs staging/drafts/{{ファイル名}}` を実行し、落ちた項目と理由を報告する。落ちた項目を勝手に直して出典をでっち上げない。
