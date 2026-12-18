#!/usr/bin/env node
// ローカルの開発サーバー（npm run dev）の画面写真を docs/screenshots/ に撮る。外部には何も送らない。
//   node scripts/screenshots.mjs [--base http://localhost:4430] [--pages "/,/stays/x/"]
// Chrome をヘッドレスで起動し、DevTools Protocol で幅を固定（スマホ 390px・PC 1280px）して1枚ずつ撮る。
// 依存なし（Node の WebSocket と fetch を使う）。Chrome の場所は CHROME で変えられる。
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { site } from '../src/site.config.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const base = opt('--base', `http://localhost:${site.devPort}`);
const pages = opt('--pages', site.screenshotPages.join(',')).split(',');
const OUT = join(ROOT, 'docs', 'screenshots');
mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'shots-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws;
for (let i = 0; i < 50 && !ws; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const pageT = list.find((t) => t.type === 'page');
    if (pageT) ws = new WebSocket(pageT.webSocketDebuggerUrl);
  } catch {}
}
if (!ws) { console.error('Chrome に接続できませんでした'); chrome.kill(); process.exit(1); }
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
const waiters = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m); pending.delete(m.id); }
  if (m.method) for (const w of waiters.splice(0)) w(m);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const waitLoad = () => new Promise((r) => { const f = (m) => (m.method === 'Page.loadEventFired' ? r() : waiters.push(f)); waiters.push(f); });

await send('Page.enable');
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
const sizes = [{ name: 'pc', width: 1280, height: 900, mobile: false, scale: 1 }, { name: 'mobile', width: 390, height: 844, mobile: true, scale: 2 }];
for (const p of pages) {
  const slug = p.replace(/^\/|\/$/g, '').replace(/\//g, '_') || 'home';
  for (const s of sizes) {
    await send('Emulation.setDeviceMetricsOverride', { width: s.width, height: s.height, deviceScaleFactor: s.scale, mobile: s.mobile });
    const loaded = waitLoad();
    await send('Page.navigate', { url: base + p });
    await loaded;
    await sleep(400);
    const { result } = await send('Runtime.evaluate', { expression: 'JSON.stringify([document.documentElement.scrollWidth, Math.min(document.documentElement.scrollHeight, 4000)])', returnByValue: true });
    const [w, h] = JSON.parse(result.value);
    if (w > s.width) console.log(`  ⚠ ${p} ${s.name}: 横にはみ出しています（${w}px）`);
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: s.width, height: h, scale: 1 } });
    const file = join(OUT, `${slug}-${s.name}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log(`  ${file.replace(ROOT, '')}`);
  }
}
ws.close();
chrome.kill();
