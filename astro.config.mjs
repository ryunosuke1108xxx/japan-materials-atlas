// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { site } from './src/site.config.mjs';

// 公開URL。ドメインが決まるまでは仮の値（sitemap と canonical に使う）。SITE_URL で上書きできる。
const SITE_URL = process.env.SITE_URL ?? site.url;

export default defineConfig({
  site: SITE_URL,
  output: 'static',
  devToolbar: { enabled: false }, // 画面写真に開発用のバーを写さない
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  server: { port: 4431 },
  i18n: {
    locales: ['ja', 'en'],
    defaultLocale: 'en',
    // 英語が主: 英語は / 直下、日本語は /ja/ 以下
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    sitemap({
      i18n: { defaultLocale: 'en', locales: { en: 'en-US', ja: 'ja-JP' } },
      // 特商法の要否メモなど、公開前の作業ページは sitemap に載せない
      filter: (page) => !page.includes('/_draft/'),
    }),
  ],
});
