// 종단 시험: 실제 확장 + 실제 native host(Apple Vision)로, 교차 출처 이미지의 글자를
// 실제 마우스 드래그로 선택하고 복사한 결과가 기대 문자열과 같은지 확인합니다.
//
// 실행: npm test
// - Playwright의 Chrome for Testing을 launchPersistentContext + --load-extension 으로 띄웁니다.
// - native host는 install.sh --dir 로 시험용 프로필의 NativeMessagingHosts/ 에만 등록합니다.
// - 페이지(HTML)와 이미지(ko.png)는 포트가 다른 두 로컬 서버에서 내보냅니다(교차 출처, CORS 헤더 없음).

import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT, 'extension');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'ko.png');
const EXT_ID = fs.readFileSync(path.join(ROOT, 'extension-id.txt'), 'utf8').split('\n').map((s) => s.trim()).find((s) => /^[a-p]{32}$/.test(s));
const HEADED = process.env.HEADED === '1';

// ko.png(900x320) 안 글자의 위치(이미지 픽셀). test/fixtures/mk.swift 로 그린 이미지이며,
// 값은 글자가 그려진 실제 위치입니다(오버레이 DOM이 아니라 이미지 기준으로 드래그해야 정렬 오류를 잡을 수 있음).
const GLYPHS = {
  line1: { left: 40, right: 650, midY: 66 }, // "이미지 안의 글자를 드래그해서 복사"
  line2: { left: 40, right: 642, midY: 156, end2026: 315 }, // "Live Text 2026 테스트 문장입니다"
  blank: { x: 820, y: 300 }, // 글자가 없는 곳
};
const LINE1 = '이미지 안의 글자를 드래그해서 복사';
const LINE2 = 'Live Text 2026 테스트 문장입니다';

// ---------------------------------------------------------------------------
// 서버

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const png = fs.readFileSync(FIXTURE);
const imageServer = await listen((req, res) => {
  if (req.url.startsWith('/ko.png')) {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); // Access-Control-Allow-Origin 없음
    res.end(png);
  } else {
    res.writeHead(404);
    res.end();
  }
});
const IMG_ORIGIN = `http://localhost:${imageServer.address().port}`;

const PAGES = {
  plain: `<img id="target" src="${IMG_ORIGIN}/ko.png" width="900" height="320">`,
  link: `<a href="/navigated"><img id="target" src="${IMG_ORIGIN}/ko.png" width="900" height="320"></a>`,
  noselect: `<style>* { -webkit-user-select: none !important; user-select: none !important; }</style>
    <script>
      document.addEventListener('selectstart', (e) => e.preventDefault());
      document.addEventListener('copy', (e) => e.preventDefault());
      document.addEventListener('contextmenu', (e) => e.preventDefault());
    </script>
    <p>이 페이지는 선택·복사를 막습니다.</p>
    <img id="target" src="${IMG_ORIGIN}/ko.png" width="900" height="320">`,
  // 축소 + object-fit: contain + 위쪽 여백 → 스크롤 후 정렬 확인
  scroll: `<div style="height: 1400px; background: linear-gradient(#eee, #ccc)">위쪽 여백</div>
    <img id="target" src="${IMG_ORIGIN}/ko.png" style="width: 700px; height: 400px; object-fit: contain; background: #f6f6f6; border: 6px solid #888; padding: 10px">
    <div style="height: 1400px"></div>`,
  // blob: 주소 이미지 → 서비스 워커가 fetch할 수 없어 captureVisibleTab 으로 처리
  blob: `<img id="target" width="900" height="320">
    <script>
      fetch('/same-origin-ko.png').then((r) => r.blob()).then((b) => { document.getElementById('target').src = URL.createObjectURL(b); });
    </script>`,
};

const pageServer = await listen((req, res) => {
  const name = req.url.slice(1).split('?')[0];
  if (name === 'same-origin-ko.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(png);
  } else if (PAGES[name]) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${name}</title><body style="margin: 20px">${PAGES[name]}</body>`);
  } else if (name === 'navigated') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>navigated</title>링크로 이동했습니다');
  } else {
    res.writeHead(404);
    res.end();
  }
});
const PAGE_ORIGIN = `http://localhost:${pageServer.address().port}`;

// ---------------------------------------------------------------------------
// 브라우저 + 확장 + host

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'itx-e2e-'));
const profile = path.join(tmp, 'profile');
fs.mkdirSync(profile);
execFileSync(path.join(ROOT, 'install.sh'), ['--dir', path.join(profile, 'NativeMessagingHosts')], {
  env: { ...process.env, ITX_INSTALL_DIR: path.join(tmp, 'host') },
  stdio: ['ignore', 'ignore', 'inherit'],
});

const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: !HEADED,
  viewport: { width: 1100, height: 800 },
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
});
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PAGE_ORIGIN });

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n      ${detail}` : ''}`);
}

async function finish() {
  await context.close().catch(() => {});
  imageServer.close();
  pageServer.close();
  fs.rmSync(tmp, { recursive: true, force: true }); // 이번 실행에서 만든 임시 폴더
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} 통과`);
  process.exit(failed ? 1 : 0);
}

let worker = context.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${EXT_ID}/`));
if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null);
record('확장 로드(고정 ID ' + EXT_ID + ')', !!worker && worker.url().startsWith(`chrome-extension://${EXT_ID}/`), worker ? worker.url() : '서비스 워커 없음');
if (!worker) await finish();

const status = await worker.evaluate(() => hostStatus());
record('native host 연결(ping)', status.ok === true, JSON.stringify(status));
if (!status.ok) await finish();

// ---------------------------------------------------------------------------
// 도우미

/** 이미지 픽셀 좌표 → 뷰포트 좌표. object-fit(fill/contain)과 테두리·여백을 반영해 독립적으로 계산합니다. */
async function imagePoint(page, ix, iy) {
  return page.evaluate(([ix, iy]) => {
    const img = document.getElementById('target');
    const r = img.getBoundingClientRect();
    const cs = getComputedStyle(img);
    const n = (v) => parseFloat(v) || 0;
    const cx = r.left + n(cs.borderLeftWidth) + n(cs.paddingLeft);
    const cy = r.top + n(cs.borderTopWidth) + n(cs.paddingTop);
    const cw = r.width - n(cs.borderLeftWidth) - n(cs.paddingLeft) - n(cs.borderRightWidth) - n(cs.paddingRight);
    const ch = r.height - n(cs.borderTopWidth) - n(cs.paddingTop) - n(cs.borderBottomWidth) - n(cs.paddingBottom);
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (cs.objectFit === 'contain') {
      const s = Math.min(cw / nw, ch / nh);
      return { x: cx + (cw - nw * s) / 2 + ix * s, y: cy + (ch - nh * s) / 2 + iy * s };
    }
    return { x: cx + (ix * cw) / nw, y: cy + (iy * ch) / nh };
  }, [ix, iy]);
}

async function openAndRecognize(name) {
  const page = await context.newPage();
  await page.goto(`${PAGE_ORIGIN}/${name}`);
  await page.waitForFunction(() => {
    const img = document.getElementById('target');
    return img && img.complete && img.naturalWidth > 0;
  });
  if (name === 'scroll') {
    await page.evaluate(() => document.getElementById('target').scrollIntoView({ block: 'center' }));
  }
  // 이미지 바깥에서 빠르게 움직여 들어와 글자 없는 곳에 멈춤 → (마지막 위치 기준으로) OCR 시작
  const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
  await page.mouse.move(p.x + 400, p.y + 300);
  await page.mouse.move(p.x, p.y, { steps: 30 });
  const started = Date.now();
  await page.waitForSelector('#__itx_root .itx-layer[data-itx-ready] .itx-word', { state: 'attached', timeout: 120000 });
  return { page, ms: Date.now() - started };
}

async function dragSelect(page, from, to) {
  await page.evaluate(() => {
    window.getSelection().removeAllRanges();
    return navigator.clipboard.writeText('(비어 있음)');
  });
  const a = await imagePoint(page, from[0], from[1]);
  const b = await imagePoint(page, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  const selection = await page.evaluate(() => window.getSelection().toString());
  await page.keyboard.press('ControlOrMeta+c');
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  return { selection, clipboard };
}

function checkCopy(name, got, expected) {
  const pass = got.selection === expected && got.clipboard === expected;
  record(name, pass, `기대 ${JSON.stringify(expected)} | 선택 ${JSON.stringify(got.selection)} | 클립보드 ${JSON.stringify(got.clipboard)}`);
}

const PARTIAL = [[GLYPHS.line2.left + 1, GLYPHS.line2.midY], [GLYPHS.line2.end2026 - 2, GLYPHS.line2.midY]];
const MULTI = [[GLYPHS.line1.left + 1, GLYPHS.line1.midY], [GLYPHS.line2.right + 40, GLYPHS.line2.midY]];

// ---------------------------------------------------------------------------
// 시험

try {
  {
    const { page, ms } = await openAndRecognize('plain');
    record(`교차 출처 이미지 OCR → 글자 레이어 생성 (${ms}ms)`, true);
    checkCopy('plain: 한 줄 일부 드래그', await dragSelect(page, ...PARTIAL), 'Live Text 2026');
    checkCopy('plain: 여러 줄 드래그', await dragSelect(page, ...MULTI), `${LINE1}\n${LINE2}`);
    const cursor = await page.evaluate(() => getComputedStyle(document.querySelector('#__itx_root .itx-word')).cursor);
    record('글자 위 커서가 I-beam(text)', cursor === 'text', cursor);
    const highlight = await page.evaluate(() => getComputedStyle(document.querySelector('#__itx_root .itx-word'), '::selection').backgroundColor);
    record('선택 하이라이트 색이 보임', !/rgba\(0, 0, 0, 0\)|transparent/.test(highlight), highlight);
    await page.close();
  }
  {
    const { page } = await openAndRecognize('link');
    const before = page.url();
    checkCopy('<a> 안 이미지: 여러 줄 드래그', await dragSelect(page, ...MULTI), `${LINE1}\n${LINE2}`);
    record('<a> 안 이미지: 글자 드래그로 링크 이동 안 함', page.url() === before, page.url());
    const blank = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await Promise.all([page.waitForURL('**/navigated', { timeout: 5000 }).catch(() => {}), page.mouse.click(blank.x, blank.y)]);
    record('<a> 안 이미지: 글자 없는 곳 클릭은 링크 이동', page.url().endsWith('/navigated'), page.url());
    await page.close();
  }
  {
    const { page } = await openAndRecognize('noselect');
    checkCopy('user-select:none + 선택/복사 차단 페이지: 한 줄 일부', await dragSelect(page, ...PARTIAL), 'Live Text 2026');
    checkCopy('user-select:none + 선택/복사 차단 페이지: 여러 줄', await dragSelect(page, ...MULTI), `${LINE1}\n${LINE2}`);
    await page.close();
  }
  {
    const { page } = await openAndRecognize('scroll');
    await page.mouse.wheel(0, 180);
    await page.waitForTimeout(400);
    const y = await page.evaluate(() => window.scrollY);
    checkCopy(`축소·object-fit:contain + 스크롤(${y}px) 후: 한 줄 일부`, await dragSelect(page, ...PARTIAL), 'Live Text 2026');
    checkCopy('축소·object-fit:contain + 스크롤 후: 여러 줄', await dragSelect(page, ...MULTI), `${LINE1}\n${LINE2}`);
    await page.close();
  }
  {
    const { page } = await openAndRecognize('blob');
    checkCopy('blob: 이미지(captureVisibleTab 경로): 여러 줄', await dragSelect(page, ...MULTI), `${LINE1}\n${LINE2}`);
    await page.close();
  }
  await missingHostCase();
} catch (e) {
  record('시험 실행 중 오류', false, String(e && e.stack || e));
}
await finish();

/** host를 등록하지 않은 새 프로필(웹 스토어에서 확장만 설치한 상태)에서 설치 안내가 나오는지 확인합니다. */
async function missingHostCase() {
  const bare = path.join(tmp, 'bare-profile');
  fs.mkdirSync(bare);
  const ctx = await chromium.launchPersistentContext(bare, {
    channel: 'chromium',
    headless: !HEADED,
    viewport: { width: 1100, height: 800 },
    args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
  });
  try {
    const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 15000 }));
    const st = await sw.evaluate(() => hostStatus());
    record('host 미설치: 상태가 host-missing', st.ok === false && st.code === 'host-missing', JSON.stringify(st));
    const page = await ctx.newPage();
    await page.goto(`${PAGE_ORIGIN}/plain`);
    await page.waitForFunction(() => document.getElementById('target').complete);
    const r = await page.evaluate(() => document.getElementById('target').getBoundingClientRect().toJSON());
    await page.mouse.move(r.x + r.width + 200, r.y + r.height + 200);
    await page.mouse.move(r.x + r.width - 60, r.y + r.height - 20, { steps: 20 });
    const toast = await page.waitForSelector('#__itx_toast', { timeout: 15000 }).then((el) => el.textContent(), () => null);
    record('host 미설치: 페이지에 설치 안내 표시', !!toast && toast.includes('./install.sh'), JSON.stringify(toast));
    const options = await ctx.newPage();
    await options.goto(`chrome-extension://${EXT_ID}/options.html`);
    await options.waitForSelector('#install-mac:not([hidden])', { timeout: 15000 }).catch(() => {});
    const guide = await options.evaluate(() => ({
      visible: !document.getElementById('install-mac').hidden,
      repo: document.querySelector('#install-mac a.repo').href,
      text: document.getElementById('install-mac').innerText,
    }));
    record('host 미설치: 설정 화면에 macOS 설치 방법과 저장소 주소', guide.visible && guide.repo.startsWith('https://github.com/') && guide.text.includes('./install.sh'), JSON.stringify(guide));
  } finally {
    await ctx.close();
  }
}
