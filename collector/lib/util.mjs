// collector 共通の小道具
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const today = () => new Date().toISOString().slice(0, 10);
export const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const asPath = (p) => (p instanceof URL ? fileURLToPath(p) : p);

export function readJson(path, fallback) {
  path = asPath(path);
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}
export function writeJson(path, data) {
  path = asPath(path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

/** HTMLやXMLのタグを落として空白を詰める */
export function stripTags(s) {
  return String(s ?? '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** ローカル D1 に SQL を投げて結果を返す（--local 固定。本番DBには触らない） */
export function d1Local(sql) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', sql], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(out)[0]?.results ?? [];
}
export function d1LocalFile(file) {
  return execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--file', file, '--yes'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** 個人情報らしい値（メールアドレス・電話番号）を見つける。見つかった値は取り込まない */
export function looksPersonal(s) {
  const t = String(s ?? '');
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  const phoneWithSep = /(?<!\d)(?:\+81[-\s]?|0)\d{1,4}[-\s(]\d{1,4}[-\s)]\d{3,4}(?!\d)/; // 03-1234-5678 / +81 3 1234 5678
  const mobile = /(?<!\d)0[5789]0\d{8}(?!\d)/;                                             // 09012345678
  return email.test(t) || phoneWithSep.test(t) || mobile.test(t);
}
