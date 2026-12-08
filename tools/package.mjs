// Chrome 웹 스토어 업로드용 zip을 dist/ 에 만듭니다.
// 개발용으로 확장 ID를 고정하는 manifest의 "key" 필드는 업로드본에서 뺍니다
// (스토어가 ID를 정하며, 첫 업로드 때 key가 있으면 거부된다는 보고가 있음).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'extension');
const DIST = path.join(ROOT, 'dist');
const STAGE = path.join(DIST, 'extension');

const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
if (manifest.description.length > 132) throw new Error(`description이 132자를 넘습니다 (${manifest.description.length}자)`);
delete manifest.key;

fs.rmSync(STAGE, { recursive: true, force: true }); // 이전 실행의 산출물
fs.cpSync(SRC, STAGE, { recursive: true, filter: (p) => !path.basename(p).startsWith('.') });
fs.writeFileSync(path.join(STAGE, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

const zip = path.join(DIST, `image-text-${manifest.version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-r', '-X', '-q', zip, '.'], { cwd: STAGE });
console.log(`${path.relative(ROOT, zip)} (${fs.statSync(zip).size} bytes)`);
