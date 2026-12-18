# collector — 情報収集・更新の仕組み

ニュースや公開データを1件集めるたびに、DBの資産（出典つきの値）が増える流れ。有料APIは使わない。

```
 ┌───────────────┐  (a) fetch.mjs             規約を読んだ取得元だけ・robots.txt に従う・間隔を空ける
 │ RSS / Atom     │ ─────────────────────▶ staging/raw/<取得元>/<日付>/*.json   生の記録（新着だけ）
 │ arXiv RSS      │
 │ 公開ページ     │
 └───────────────┘
                         (b) Claude Code に prompts/structure.md を渡す（運営者の契約内。有料APIなし）
                     ─────────────────────▶ staging/drafts/*.json          下書き（AI。出典つき）
                         validate.mjs（機械の検査：型・出典なし・確かさ・個人情報・存在しない実体を落とす）
                     ─────────────────────▶ staging/validated/*.json       検査済み（drafted_by=ai, checked_by=ai）
                         (c) review.mjs（人が出典を開いて「通す／落とす」。AIは通さない）
                     ─────────────────────▶ staging/review/*.md            確認表
                         ingest.mjs（ローカルD1へ。通したもの→checked_by=human）
                     ─────────────────────▶ D1（entities / sources / claims / relations / events）
                                                  │
                    ┌─────────────────────────────┴───────────────────────────┐
                    ▼                                                         ▼
   db-export.mjs → src/data/*.json → 静的ページ（1実体1ページ）     mcp/（Workers が D1 を直接読む）
   本番ビルドは人が確認した値だけ（strict）                          本番は人が確認した値だけ（strict）
```

## 手順（すべてローカル。本番DB・外部への書き込みはしない）

1. **取得元を足す**: `collector/sources.json` に1行。規約を読み、要点を `terms.summary`、読んだ日を `terms.checked_at` に書いてから `enabled: true`。`checked_at` が空なら取りに行かない。
2. **集める**: `npm run collect`（`--dry-run` で取りに行けるかだけ確認、`--only <id>` で1つだけ）。新着だけが `staging/raw/` に入る。
3. **下書きを作る**: 事業のリポジトリで Claude Code を開き、`collector/prompts/structure.md` の依頼文の `{{...}}` を埋めて渡す。出力は `staging/drafts/<日付>-<取得元>.json`。
4. **検査する**: `npm run validate -- staging/drafts/<ファイル>`。落ちた項目と理由が出る。出典をでっち上げて直さない。
5. **人が確認する**: `npm run review -- staging/validated/<ファイル>` で確認表を作り、出典を開いて確かめてから
   `npm run review -- staging/validated/<ファイル> --approve c1,c2,e1 --reject c3 --reviewer <呼び名>`
6. **取り込む**: `npm run ingest -- staging/validated/<ファイル> --reviewer <呼び名>`（ローカルD1）。同じ値は二重に入らない。値が変わったら古い行は置き換え済みとして残る（変更履歴）。
7. **確かめる**: `npm run dev`（プレビュー：AI下書きも印つきで出る）→ `npm run build`（本番：人が確認した値だけ＋品質チェック）。
8. **本番へ**（運営者）: 画面に出る `npx wrangler d1 execute DB --remote --file staging/sql/...` を運営者が実行。

## 取得元の種類

| type | 取るもの | 保存するもの |
|---|---|---|
| `rss` / `atom` | フィードの項目 | 題名・リンク・日付・要旨（1,000字まで） |
| `arxiv` | arXiv API（Atom） | 上と同じ＋著者の人数・分類（著者名は保存しない）。※ export.arxiv.org の robots.txt が全体を Disallow しているため、既定では RSS（rss.arxiv.org）を使う |
| `page` | 公開ページ | 題名・説明・本文（2万字まで）とそのハッシュ。本文が変わったら新着扱い（規約・ライセンスの変更検知） |

## 守ること

- 取得元ごとに規約の要点と確認日を書く。機械的な取得を禁じている取得元は使わない。robots.txt が取れない（サーバー障害）ときは取らない。
- 同じホストには `rate_limit_seconds`（既定5秒）以上空ける。robots.txt の Crawl-delay が長ければそちらに従う。
- 生の記録（本文）は保存するが公開しない。公開ページには出典リンクと要点だけ。
- 人の名前・連絡先は保存しない（フィードの著者名も落とす）。
- User-Agent は `sources.json` の `user_agent`（事業のURLが決まったら書き換える）。個人のメールアドレスは入れない。

## ファイル

| ファイル | 役目 |
|---|---|
| `sources.json` | 取得元の設定（robots・規約のメモつき） |
| `fetch.mjs` | (a) 収集 |
| `prompts/structure.md` | (b) Claude Code に渡す依頼文の雛形 |
| `validate.mjs` | (b) 下書きの機械検査 |
| `review.mjs` | (c) 人の確認 |
| `ingest.mjs` | (c) ローカルD1への取り込み |
| `examples/draft.example.json` | 見本の下書き（3件。`npm run demo:seed` で入る） |
| `lib/robots.mjs`・`lib/util.mjs` | 共通の小道具 |
