import type { APIRoute } from 'astro';
// robots.txt。sitemap の場所を知らせる。仮公開（プレビュー）中は全体を noindex にする場合はここを Disallow: / に。
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap-index.xml', site).href}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
