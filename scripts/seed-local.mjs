#!/usr/bin/env node
// ローカルD1に、共有データ（shared/*.draft.json）とこの事業の下書き（seed/*.draft.json）を入れる。
// すべて「AI下書き・人の確認前」として入る（checked_by=ai）。公開ビルド（npm run build）には出ない。
// 人が確認したら collector/review.mjs → collector/ingest.mjs の通常の手順で checked_by=human にする。
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// 順番が大事: 素材・地域 → 宿の名前とつながり → 事業の下書き
const ORDER = ['shared/materials.draft.json', 'shared/stay-material-links.draft.json'];
const seeds = existsSync(`${ROOT}seed`) ? readdirSync(`${ROOT}seed`).filter((f) => f.endsWith('.draft.json')).map((f) => `seed/${f}`) : [];
const run = (cmd, a) => execFileSync(cmd, a, { cwd: ROOT, stdio: 'inherit' });
for (const f of [...ORDER.filter((f) => existsSync(ROOT + f)), ...seeds]) {
  const name = f.split('/').pop();
  run('node', ['collector/validate.mjs', f]);
  run('node', ['collector/ingest.mjs', `staging/validated/${name}`, '--reviewer', 'unreviewed', '--include-unreviewed']);
}
console.log('○ ローカルD1に入れました（すべて人の確認前）。npm run dev で表示します。');
