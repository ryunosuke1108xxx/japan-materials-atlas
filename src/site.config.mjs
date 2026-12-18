// 事業ごとの設定はここ1か所。秘密の値（APIキー等）は書かない。
// 新しい事業を作ったら name / url / operator / 物差し（field）をまず埋める。
export const site = {
  defaultLang: 'en', // URLに接頭辞が付かない言語（もう一方は /en/ か /ja/ の下）
  slug: 'japan-materials-atlas',
  // 文言は仮（Claudeが書いた）。公開前にアンチグラビティで書き直し、business-qc を通す（README）
  name: '日本の素材アトラス',
  name_en: 'Japan Materials Atlas',
  tagline: '日本の素材・技術・作り手を、出典つきで',
  tagline_en: 'Japanese materials, techniques and makers — with sources',
  description: 'まだ世界に知られていない日本の素材・技術・製品・作り手を、出典と確認日つきで英語と日本語でまとめるデータベース。',
  description_en: 'An English-first atlas of Japanese materials, techniques, products and the people who make them. Every value carries its source and the date it was checked.',
  accent: '#2d6a5a',      // 緑青（ろくしょう）。白地で 6:1 前後
  accentDark: '#7cc7b0',
  nav: [
    { path: '/', ja: '分類', en: 'Browse' },
    { path: '/makers/', ja: '作り手', en: 'Makers' },
    { path: '/regions/', ja: '産地', en: 'Regions' },
    { path: '/contribute/', ja: '訂正・追加', en: 'Corrections' },
  ],
  // ドメインが決まるまでは仮の値。購入は運営者が手で行う操作
  url: 'https://example.invalid',
  // 分野（ダッシュボードの物差しを切り替える）: physical_ai / mcp_infra / ads_affiliate / interest / experiment
  field: 'interest',
  // 運営者表示（名義は未決。決まるまで仮）。個人の住所・電話はここに書かない
  operator: {
    name: '（運営者名：名義の決定待ち）',
    name_en: '(Operator: to be decided)',
    contact_url: '', // 問い合わせフォームのURL（外部フォームを使う場合）。メールアドレスを直書きしない
  },
  // 計測: Cloudflare Web Analytics（無料・クッキーなし）。トークンは公開値だが、取得は運営者が手で行う操作。空なら読み込まない
  analytics: {
    cfBeaconToken: '',
  },
  // 広告: 品質ゲートを通るまで無効のまま。有効化は運営者が手で行う操作（AdSense の審査申請と同時）
  ads: {
    enabled: false,
    provider: 'adsense',
    client: '', // ca-pub-xxxxxxxx（審査通過後に記入）
  },
  // アフィリエイト: 無効のときはリンクを普通のリンクとして出す（PR表記は有効時に必ず付く）
  affiliate: {
    enabled: false,
  },
  // 品質の基準（運営者のメモ）
  quality: {
    minClaimsPerEntity: 3, // 公開できる主張がこれ未満の実体はページを作らない（薄いページを出さない）
    staleDays: 365,        // 確認日がこれより古い主張は「古い」と警告する
    hubTypes: ['region', 'maker'], // つなぎの実体（素材から指されていれば、値が少なくても一覧ページにする）
    detailRoutes: ['materials', 'makers', 'regions'], // 似すぎの検査に使う詳細ページの場所
  },
  // 特商法の表示が要るか（有料の販売・申込を受けるときだけ true。品質チェック）
  sellsDirectly: false,
  // ローカルの画面写真（scripts/screenshots.mjs）
  devPort: 4431,
  screenshotPages: ['/', '/materials/clt/', '/materials/igusa/', '/categories/building/', '/makers/japan-clt-association/', '/contribute/', '/ja/', '/ja/materials/wajima-lacquer/'],
  // 訂正・追加の窓口。いまは置き場だけで送信しない。受け口（外部フォーム等）を決めて有効にするのは運営者が手で行う操作
  contribute: { enabled: false, url: '' },
};
