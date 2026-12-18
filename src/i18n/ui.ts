// 画面の文言（日本語・英語）。言語を足すときは locales と dict に足す。
export const locales = ['ja', 'en'] as const;
export type Lang = (typeof locales)[number];

const dict = {
  ja: {
    'nav.home': 'トップ',
    'nav.entities': '一覧',
    'nav.events': '出来事',
    'lang.switch': 'English',
    'entity.claims': 'データ',
    'entity.field': '項目',
    'entity.value': '値',
    'entity.confidence': '確かさ',
    'entity.source': '出典',
    'entity.checked': '確認日',
    'entity.relations': '関係',
    'entity.aliases': '別名',
    'entity.events': '関連する出来事',
    'confidence.fact': '事実',
    'confidence.estimate': '推定',
    'confidence.speculation': '推測',
    'badge.ai': 'AI下書き',
    'badge.unchecked': '人の確認前',
    'preview.banner': 'プレビュー表示：人の確認前の値（AI下書き）も表示しています。公開ビルドでは出ません。',
    'footer.legal': '法務・運営',
    'legal.about': '運営者情報',
    'legal.privacy': 'プライバシーポリシー',
    'legal.external': '外部送信について',
    'legal.disclaimer': '免責事項',
    'legal.tokushoho': '特定商取引法に基づく表記',
    'home.latest': '最新の出来事',
    'home.all': 'すべての項目',
    'home.howto': 'このサイトのデータの見方',
    'home.howto.body': 'すべての値に出典・確かさ（事実／推定／推測）・確認日を付けています。AIが下書きした値は印を付け、人が出典と突き合わせてから公開します。',
    'empty': 'まだ公開できるデータがありません。',
    'correction': '誤りの指摘・追加の情報はこちら',
    'pr': 'PR',
  },
  en: {
    'nav.home': 'Home',
    'nav.entities': 'Index',
    'nav.events': 'Events',
    'lang.switch': '日本語',
    'entity.claims': 'Data',
    'entity.field': 'Field',
    'entity.value': 'Value',
    'entity.confidence': 'Confidence',
    'entity.source': 'Source',
    'entity.checked': 'Checked',
    'entity.relations': 'Relations',
    'entity.aliases': 'Also known as',
    'entity.events': 'Related events',
    'confidence.fact': 'Fact',
    'confidence.estimate': 'Estimate',
    'confidence.speculation': 'Speculation',
    'badge.ai': 'AI draft',
    'badge.unchecked': 'Not yet human-checked',
    'preview.banner': 'Preview: values not yet checked by a human (AI drafts) are shown. They are excluded from the production build.',
    'footer.legal': 'Legal',
    'legal.about': 'About the operator',
    'legal.privacy': 'Privacy policy',
    'legal.external': 'External data transmission',
    'legal.disclaimer': 'Disclaimer',
    'legal.tokushoho': 'Specified Commercial Transactions Act notice',
    'home.latest': 'Latest events',
    'home.all': 'All entries',
    'home.howto': 'How to read this data',
    'home.howto.body': 'Every value carries its source, a confidence label (fact / estimate / speculation) and the date it was last checked. Values drafted by AI are marked and published only after a human has checked them against the source.',
    'empty': 'No published data yet.',
    'correction': 'Report an error or add information',
    'pr': 'Ad',
  },
} as const;

export type Key = keyof (typeof dict)['ja'];

export function t(lang: Lang, key: Key): string {
  return dict[lang][key] ?? dict.ja[key];
}

// 既定の言語（URLに接頭辞が付かない言語）は site.config の defaultLang。もう一方は /en/ または /ja/ の下。
import { site } from '../site.config.mjs';
export const defaultLang: Lang = (site.defaultLang as Lang) ?? 'ja';
const prefixOf = (l: Lang) => (l === defaultLang ? '' : `/${l}`);

/** 言語つきのパス。既定の言語は接頭辞なし。 */
export function localePath(lang: Lang, path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`;
  const pre = prefixOf(lang);
  return pre ? `${pre}${p === '/' ? '/' : p}` : p;
}

/** 今のパスを別言語のパスに変える（言語切り替え・hreflang 用）。 */
export function switchPath(path: string, to: Lang): string {
  const bare = path.replace(/^\/(en|ja)(?=\/|$)/, '') || '/';
  return localePath(to, bare);
}

/** 画面ごとの短い文言（仮。公開前にアンチグラビティで書き直す）。日本語と英語を並べて書く。 */
export const L = (lang: Lang, ja: string, en: string) => (lang === 'en' ? en : ja);
