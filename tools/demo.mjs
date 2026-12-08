// 데모 GIF(docs/demo.gif)와 스토어 스크린샷(docs/store/*.png)을 만듭니다.
// 실제 확장 + 실제 native host로 동작하는 화면을 녹화합니다. 녹화에는 마우스 커서가 찍히지 않으므로
// 시험 페이지에 커서 표시용 요소만 넣고, 이 스크립트가 마우스를 움직일 때마다 그 위치로 옮깁니다.
// 모양은 그 지점의 실제 상태를 따릅니다(글자층 프레임이 마우스를 받고 있거나 CSS cursor가 text이면 I-beam).
//
// 실행: npm run demo   (ffmpeg 필요)

import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT, 'extension');
const DOCS = path.join(ROOT, 'docs');
const W = 1280;
const H = 800;

// 데모용 이미지를 직접 그립니다(시험용 ko.png와 같은 방식, 문구만 다름).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'itx-demo-'));
const demoPng = path.join(tmp, 'demo.png');
const LINES = ['이미지 안의 글자를 드래그해서 복사', 'Image Text 2026 데모 문장입니다', '가격: 12,900원 (부가세 포함)'];
execFileSync('swift', [path.join(ROOT, 'test', 'fixtures', 'mk.swift'), demoPng, ...LINES], { stdio: 'ignore' });
const png = fs.readFileSync(demoPng);

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const imageServer = await listen((req, res) => {
  res.writeHead(200, { 'Content-Type': 'image/png' });
  res.end(png);
});
// 확장은 loopback 주소의 이미지를 가져오지 않으므로 --host-resolver-rules 로 *.site.test 를 127.0.0.1 로 돌립니다.
const IMG = `http://img.site.test:${imageServer.address().port}/demo.png`;

const CURSOR_SCRIPT = `
  const c = document.createElement('div');
  c.id = 'demo-cursor';
  c.className = 'arrow';
  document.documentElement.appendChild(c);
  window.__setCursor = (x, y) => {
    c.style.left = x + 'px';
    c.style.top = y + 'px';
    const el = document.elementFromPoint(x, y);
    const ibeam = el && ((el.tagName === 'IFRAME' && el.src.startsWith('chrome-extension://')) || getComputedStyle(el).cursor === 'text');
    c.className = ibeam ? 'ibeam' : 'arrow';
  };`;

const HTML = `<!doctype html><meta charset="utf-8"><title>Image Text 데모</title>
<style>
  body { margin: 0; padding: 40px 60px; font: 18px/1.5 -apple-system, "Apple SD Gothic Neo", sans-serif; background: #fafafa; color: #222; }
  h1 { font-size: 26px; margin: 0 0 6px; }
  p { margin: 0 0 22px; color: #555; }
  img { display: block; border: 1px solid #ddd; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,.08); }
  textarea { margin-top: 26px; width: 900px; height: 110px; font: 20px/1.5 -apple-system, "Apple SD Gothic Neo", sans-serif; padding: 10px 12px; border: 1px solid #bbb; border-radius: 8px; box-sizing: border-box; }
  #demo-cursor { position: fixed; z-index: 2147483647; pointer-events: none; width: 0; height: 0; }
  #demo-cursor.arrow::before { content: ""; position: absolute; left: 0; top: 0; border-style: solid; border-width: 0 0 22px 14px; border-color: transparent transparent transparent #111; transform: skewY(25deg); transform-origin: 0 0; filter: drop-shadow(0 0 1.5px #fff) drop-shadow(0 0 1px #fff); }
  #demo-cursor.ibeam::before { content: ""; position: absolute; left: -1px; top: -12px; width: 2px; height: 24px; background: #111; box-shadow: 0 0 0 1px #fff; }
</style>
<h1>Image Text</h1>
<p>이미지 위에 마우스를 올리고, 글자를 드래그해 선택한 뒤 복사하세요.</p>
<img id="target" src="${IMG}" width="900" height="320" alt="">
<textarea id="paste" placeholder="여기에 붙여넣기"></textarea>
<script>${CURSOR_SCRIPT}</script>`;

const pageServer = await listen((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(HTML);
});
const PAGE = `http://page.site.test:${pageServer.address().port}/`;

const profile = path.join(tmp, 'profile');
const videoDir = path.join(tmp, 'video');
fs.mkdirSync(profile);
execFileSync(path.join(ROOT, 'install.sh'), ['--dir', path.join(profile, 'NativeMessagingHosts')], {
  env: { ...process.env, ITX_INSTALL_DIR: path.join(tmp, 'host') },
  stdio: ['ignore', 'ignore', 'inherit'],
});

const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: true,
  viewport: { width: W, height: H },
  recordVideo: { dir: videoDir, size: { width: W, height: H } },
  args: [
    `--disable-extensions-except=${EXT_DIR}`,
    `--load-extension=${EXT_DIR}`,
    '--host-resolver-rules=MAP *.site.test 127.0.0.1',
    `--unsafely-treat-insecure-origin-as-secure=${PAGE.slice(0, -1)}`,
  ],
});
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PAGE.slice(0, -1) });

// 녹화 전에 host를 미리 깨워 둡니다(첫 인식 때 모델 로드 시간이 녹화에 들어가지 않도록).
let worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
const status = await worker.evaluate(() => hostStatus());
if (!status.ok) throw new Error(`native host 연결 실패: ${JSON.stringify(status)}`);
await worker.evaluate(async (src) => {
  const r = await ocrUrl(src);
  if (!r.lines.length) throw new Error('OCR 결과 없음');
}, IMG + '?warm');

const page = context.pages()[0] || (await context.newPage());
const startedAt = Date.now();
await page.goto(PAGE);
await page.waitForFunction(() => document.getElementById('target').complete);

let mouse = { x: 0, y: 0 };
/** 마우스를 옮기면서 커서 표시도 함께 옮깁니다. */
async function moveTo(x, y, steps = 1) {
  const from = mouse;
  for (let i = 1; i <= steps; i++) {
    const px = from.x + ((x - from.x) * i) / steps;
    const py = from.y + ((y - from.y) * i) / steps;
    await page.mouse.move(px, py);
    await page.evaluate(([cx, cy]) => window.__setCursor(cx, cy), [px, py]);
  }
  mouse = { x, y };
}

async function imagePoint(ix, iy) {
  return page.evaluate(([ix, iy]) => {
    const r = document.getElementById('target').getBoundingClientRect();
    return { x: r.left + 1 + ix, y: r.top + 1 + iy };
  }, [ix, iy]);
}

// 1) 이미지 위로 마우스 이동 → OCR
await moveTo(1100, 700);
await page.waitForTimeout(700);
const hover = await imagePoint(780, 290);
const layersBefore = await worker.evaluate(() => stats.layers);
await moveTo(hover.x, hover.y, 25);
// 글자층 프레임이 글자를 받아 갈 때까지 기다립니다.
for (let i = 0; i < 600 && (await worker.evaluate(() => stats.layers)) === layersBefore; i++) await page.waitForTimeout(100);
await page.waitForTimeout(500);

// 2) 두 줄 드래그
const a = await imagePoint(41, 66);
const b = await imagePoint(700, 156);
await moveTo(a.x, a.y, 25);
await page.waitForTimeout(400);
await page.mouse.down();
await moveTo(b.x, b.y, 45);
await page.mouse.up();
await page.waitForTimeout(700);
const selected = LINES.slice(0, 2).join('\n');
await page.screenshot({ path: path.join(DOCS, 'store', 'screenshot-1.png') });

// 3) 복사 → 입력칸에 붙여넣기
await page.keyboard.press('ControlOrMeta+c');
await page.waitForTimeout(300);
const box = await page.locator('#paste').boundingBox();
await moveTo(box.x + 120, box.y + 50, 25);
await page.mouse.click(box.x + 120, box.y + 50);
await page.waitForTimeout(300);
await page.keyboard.press('ControlOrMeta+v');
await page.waitForTimeout(1200);
const pasted = await page.inputValue('#paste');
await page.screenshot({ path: path.join(DOCS, 'store', 'screenshot-2.png') });
await page.waitForTimeout(800);
const durationSec = (Date.now() - startedAt) / 1000;

const video = page.video();
await context.close();
imageServer.close();
pageServer.close();

if (pasted !== selected || !pasted.includes('\n')) {
  throw new Error(`붙여넣은 글자가 기대와 다릅니다: ${JSON.stringify({ selected, pasted })}`);
}

const webm = await video.path();
const gif = path.join(DOCS, 'demo.gif');
// 녹화 시작 직후 빈 화면(about:blank)을 건너뛰고, 800px 폭·12fps·팔레트 최적화로 GIF를 만듭니다.
const total = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', webm]).toString().trim());
const start = Math.max(0, total - durationSec);
execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-ss', start.toFixed(2), '-i', webm,
  '-vf', 'fps=12,scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=96:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
  gif,
]);
fs.rmSync(tmp, { recursive: true, force: true }); // 이번 실행에서 만든 임시 폴더

console.log(`선택/붙여넣기: ${JSON.stringify(pasted)}`);
for (const f of [gif, path.join(DOCS, 'store', 'screenshot-1.png'), path.join(DOCS, 'store', 'screenshot-2.png')]) {
  const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim();
  console.log(`${path.relative(ROOT, f)}: ${info.replace(',', 'x')}, ${(fs.statSync(f).size / 1024).toFixed(0)} KB`);
}
console.log(`GIF 길이: 약 ${(total - start).toFixed(1)}초`);
