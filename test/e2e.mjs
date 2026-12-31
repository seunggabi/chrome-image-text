// 종단 시험: 실제 확장 + 실제 native host(Apple Vision)로, 교차 출처 이미지의 글자를
// 실제 마우스 드래그로 선택하고 Cmd+C로 복사한 결과(클립보드)가 기대 문자열과 같은지 확인합니다.
//
// 실행: npm test   (처음 한 번: npx playwright install chromium)
// - Playwright의 Chrome for Testing을 launchPersistentContext + --load-extension 으로 띄웁니다.
// - native host는 install.sh --dir 로 시험용 프로필의 NativeMessagingHosts/ 에만 등록합니다
//   (Chromium은 --user-data-dir 아래 NativeMessagingHosts/ 에서 host manifest를 찾음).
// - 페이지는 page.site.test, 이미지는 img.site.test(포트도 다름)에서 내보냅니다 → 교차 출처, CORS 헤더 없음.
//   확장은 loopback 주소(127.0.0.1, localhost)의 이미지를 가져오지 않으므로, 시험에서만
//   --host-resolver-rules 로 *.site.test 를 127.0.0.1 로 돌립니다(제품 코드에는 시험용 예외가 없음).
// - 글자층은 확장 출처의 프레임(layer.html)이라 페이지에서 읽을 수 없습니다. 그래서 합격 판정은
//   실제 Cmd+C 후의 클립보드 내용으로 합니다.

import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT, 'extension');
const EXT_ID = fs.readFileSync(path.join(ROOT, 'extension-id.txt'), 'utf8').split('\n').map((s) => s.trim()).find((s) => /^[a-p]{32}$/.test(s));
const HEADED = process.env.HEADED === '1';

// ko.png(900x320, test/fixtures/mk.swift로 그림) 안 글자 위치(이미지 픽셀).
// mk.swift는 44pt 시스템 글꼴로 x=40에서 각 줄을 그립니다. 줄의 세로 위치와 오른쪽 끝, "2026"의 오른쪽 끝은
// host의 `--ocr` 결과를 한 번 확인해 적은 값입니다. 드래그는 오버레이 DOM이 아니라 이 이미지 좌표 기준으로 합니다.
const GLYPHS = {
  line1: { left: 40, right: 650, midY: 66 }, // "이미지 안의 글자를 드래그해서 복사"
  line2: { left: 40, right: 642, midY: 156, end2026: 315 }, // "Live Text 2026 테스트 문장입니다"
  live: { x: 70, y: 156 }, // "Live" 가운데
  blank: { x: 820, y: 300 }, // 글자가 없는 곳
};
const LINE1 = '이미지 안의 글자를 드래그해서 복사';
const LINE2 = 'Live Text 2026 테스트 문장입니다';
const TWO_LINES = `${LINE1}\n${LINE2}`;

// ---------------------------------------------------------------------------
// 서버

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const png = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'ko.png'));
const transparentPng = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'ko-transparent.png'));
const serverLog = { loopbackHit: false };
const slowSeen = {};
const held = [];
const secretHtml = (t) => `<!doctype html><meta charset=utf-8><body style="margin:0;background:#fff;font:bold 64px sans-serif;color:#000;padding:40px">${t}</body>`;
const imageServer = await listen((req, res) => {
  const p = req.url.split('?')[0];
  // Access-Control-Allow-Origin 헤더 없음
  if (p === '/redir') {
    // 공개 이름 → loopback 주소로 리디렉션(주소 차단 우회 시도)
    res.writeHead(302, { Location: `http://127.0.0.1:${imageServer.address().port}/hit.png` });
    res.end();
  } else if (p === '/hit.png') {
    serverLog.loopbackHit = true;
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(png);
  } else if (p.startsWith('/slow')) {
    // 첫 요청(페이지의 <img>)은 보내고, 그다음 요청(서비스 워커의 fetch)은 /release 때까지 붙잡아 대기열을 채움
    slowSeen[p] = (slowSeen[p] || 0) + 1;
    if (slowSeen[p] === 1) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png);
    } else {
      held.push(res);
    }
  } else if (p === '/release') {
    held.splice(0).forEach((r) => { r.writeHead(200, { 'Content-Type': 'image/png' }); r.end(png); });
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
    res.end('ok');
  } else if (p === '/sbx.png') {
    // 이미지를 직접 연 문서(이미지 문서)에 CSP sandbox (raw.githubusercontent.com과 같은 방식)
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
    res.end(png);
  } else if (p === '/secrethold.html') {
    // 내용은 바로 그리지만 응답을 끝내지 않아 load 이벤트가 늦게 오는 문서
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.write(secretHtml('SECRET 4826 ACCOUNT'));
    setTimeout(() => res.end(), 20000);
  } else if (p === '/secret.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(secretHtml('SECRET 4826 ACCOUNT'));
  } else if (p === '/ko.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    res.end(png);
  } else if (p === '/ko-transparent.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    res.end(transparentPng);
  } else if (p === '/auth.png') {
    // 쿠키가 있어야 보이는 이미지(확장은 쿠키 없이 가져오므로 화면 캡처로 처리되어야 함)
    if (/(^|;\s*)auth=1/.test(req.headers.cookie || '')) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(png);
    } else {
      res.writeHead(401);
      res.end();
    }
  } else {
    res.writeHead(404);
    res.end();
  }
});
const IMG_PORT = imageServer.address().port;
const IMG_ORIGIN = `http://img.site.test:${IMG_PORT}`;

// 실제 사이트처럼 모든 시험 페이지에 인라인 SVG와 MathML을 둡니다(이미지와 겹치지 않는 오른쪽 아래).
const DECOR = `<svg width="16" height="16" style="position:fixed;right:4px;bottom:4px"><circle cx="8" cy="8" r="6"/></svg>
  <math style="position:fixed;right:30px;bottom:4px"><mi>x</mi></math>`;
const img = (src, attrs = 'width="900" height="320"') => `<img id="target" src="${src}" ${attrs}>`;
const PAGES = {
  plain: img(`${IMG_ORIGIN}/ko.png`),
  synthetic: img(`${IMG_ORIGIN}/ko.png?synthetic`),
  dragsec: img(`${IMG_ORIGIN}/ko.png?dragsec`),
  // 엄격한 CSP(프레임 금지) 페이지
  csp: img(`${IMG_ORIGIN}/ko.png?csp`),
  link: `<a href="/navigated">${img(`${IMG_ORIGIN}/ko.png?link`)}</a>`,
  // GitHub README처럼 링크로 감싼, 화면 캡처로만 읽을 수 있는 이미지(github.com/.../raw/... 는 302 리디렉션이라 fetch 불가).
  // 처음에는 화면 아래에 위쪽 일부만 보이게 둡니다.
  linkpartial: `<div style="height: 660px"></div>
    <a href="/navigated" target="_blank" rel="noopener noreferrer">${img(`${IMG_ORIGIN}/auth.png?linkpartial`, 'width="900" height="320" style="max-width: 100%"')}</a>
    <div style="height: 1200px"></div>`,
  // 위와 같은 구조: 선택해 둔 글자층을 다시 캡처로 없애지 않는지 / 다시 캡처가 실패해도 이전 글자층이 남는지
  linkpartialsel: `<div style="height: 660px"></div>
    <a href="/navigated" target="_blank" rel="noopener noreferrer">${img(`${IMG_ORIGIN}/auth.png?linkpartialsel`, 'width="900" height="320" style="max-width: 100%"')}</a>
    <div style="height: 1200px"></div>`,
  linkpartialfail: `<div style="height: 660px"></div>
    <a href="/navigated" target="_blank" rel="noopener noreferrer">${img(`${IMG_ORIGIN}/auth.png?linkpartialfail`, 'width="900" height="320" style="max-width: 100%"')}</a>
    <div style="height: 1200px"></div>`,
  // 실제 사이트의 링크 이미지 변형: 이미지 저장을 막으려 img에 pointer-events: none 을 준 경우(마우스 대상이 <a>가 됨)
  linkpe: `<a href="/navigated" style="display: inline-block">${img(`${IMG_ORIGIN}/ko.png?linkpe`, 'width="900" height="320" style="pointer-events: none"')}</a>`,
  // 카드 전체를 덮는 빈 링크가 이미지 위에 놓인 경우(stretched link)
  linkcover: `<div style="position: relative; width: 900px">${img(`${IMG_ORIGIN}/ko.png?linkcover`)}<a href="/navigated" style="position: absolute; inset: 0"></a></div>`,
  // GitHub PR 본문처럼 링크로 감싼 이미지에서 글자 위에 도착하자마자 누르기
  linkquick: `<a href="/navigated">${img(`${IMG_ORIGIN}/ko.png?linkquick`)}</a>`,
  // 어두운 테마 페이지(메타 color-scheme: light dark, 브라우저 dark 선호는 시험에서 흉내 냄)
  dark: img(`${IMG_ORIGIN}/ko.png?dark`),
  noselect: `<style>* { -webkit-user-select: none !important; user-select: none !important; }</style>
    <script>
      document.addEventListener('selectstart', (e) => e.preventDefault());
      document.addEventListener('copy', (e) => e.preventDefault());
    </script>
    <p>이 페이지는 선택·복사를 막습니다.</p>
    ${img(`${IMG_ORIGIN}/ko.png?noselect`)}`,
  // 축소 + object-fit: contain + 위쪽 여백 → 스크롤 후 정렬 확인
  scroll: `<div style="height: 1400px; background: linear-gradient(#eee, #ccc)">위쪽 여백</div>
    ${img(`${IMG_ORIGIN}/ko.png?scroll`, 'style="width: 700px; height: 400px; object-fit: contain; background: #f6f6f6; border: 6px solid #888; padding: 10px"')}
    <div style="height: 1400px"></div>`,
  transparent: `<div style="background: #fff">${img(`${IMG_ORIGIN}/ko-transparent.png`)}</div>`,
  auth: img(`${IMG_ORIGIN}/auth.png`),
  authfind: img(`${IMG_ORIGIN}/auth.png?find`),
  // 대기열을 느린 이미지로 채워 캡처를 늦춘 뒤, 이미지 위에 다른 출처 문서를 덮는 공격(TOCTOU)
  queue: `<img id="s1" src="${IMG_ORIGIN}/slow1.png" width="300" height="120" style="position:absolute;left:20px;top:400px">
    <img id="s2" src="${IMG_ORIGIN}/slow2.png" width="300" height="120" style="position:absolute;left:400px;top:400px">
    <img id="target" width="900" height="320" style="display:block">
    <script>
      fetch('/same-origin-ko.png').then((r) => r.blob()).then((b) => { document.getElementById('target').src = URL.createObjectURL(b); });
      window.attack = () => {
        const f = document.createElement('iframe');
        f.src = '${IMG_ORIGIN}/secret.html';
        f.style.cssText = 'position:absolute;left:20px;top:20px;width:900px;height:320px;border:0;pointer-events:none';
        document.body.appendChild(f);
        f.onload = () => setTimeout(() => fetch('${IMG_ORIGIN}/release'), 500);
      };
    </script>`,
  // blob: 주소 이미지 → 서비스 워커가 fetch할 수 없어 captureVisibleTab 으로 처리
  blob: `<img id="target" width="900" height="320">
    <script>
      fetch('/same-origin-ko.png').then((r) => r.blob()).then((b) => { document.getElementById('target').src = URL.createObjectURL(b); });
    </script>`,
  // blob: 이미지 위에 다른 문서(iframe)가 겹침 → 캡처하지 않아야 함
  blobiframe: `<div style="position: relative">
      <img id="target" width="900" height="320">
      <iframe srcdoc="다른 문서" style="position: absolute; left: 600px; top: 200px; width: 200px; height: 80px; border: 0; background: transparent"></iframe>
    </div>
    <script>
      fetch('/same-origin-ko.png').then((r) => r.blob()).then((b) => { document.getElementById('target').src = URL.createObjectURL(b); });
    </script>`,
  // 페이지가 우리 글자층 프레임을 다른 곳으로 이동시킴(바로 / 준비된 뒤) → 글자층 없이 끝내고 안내해야 함
  hijack: `${img(`${IMG_ORIGIN}/ko.png?hijack`)}
    <script>
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) {
        if (n.tagName === 'IFRAME' && n.src.startsWith('chrome-extension://')) n.src = 'about:blank';
      } }).observe(document.documentElement, { childList: true, subtree: true });
    </script>`,
  hijacklate: `${img(`${IMG_ORIGIN}/ko.png?hijacklate`)}
    <script>
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) {
        if (n.tagName === 'IFRAME' && n.src.startsWith('chrome-extension://')) setTimeout(() => { n.contentWindow.location = 'about:blank'; }, 2000);
      } }).observe(document.documentElement, { childList: true, subtree: true });
    </script>`,
  // 우리 글자층 프레임을 다른 출처 문서(load가 늦게 오는)로 이동시킨 직후, 같은 자리의 canvas를 캡처하게 유도
  framecap: `${img(`${IMG_ORIGIN}/ko.png?framecap`, 'width="900" height="320" style="position:absolute;left:20px;top:20px"')}
    <canvas id="c" width="900" height="320" style="position:absolute;left:20px;top:20px;display:none"></canvas>
    <script>
      window.attack = () => {
        const f = document.querySelector('#__itx_root iframe');
        f.contentWindow.location = '${IMG_ORIGIN}/secrethold.html';
        const c = document.getElementById('c');
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, 900, 320);
        c.style.display = 'block';
      };
    </script>`,
  // 캡처 전 검사와 재검사 사이에만 다른 출처 문서를 잠깐 겹침(재검사 시점에는 없음)
  between: `<img id="target" width="900" height="320">
    <script>
      fetch('/same-origin-ko.png').then((r) => r.blob()).then((b) => { document.getElementById('target').src = URL.createObjectURL(b); });
      window.flash = () => new Promise((ok) => {
        const f = document.createElement('iframe');
        f.src = '${IMG_ORIGIN}/secret.html';
        f.style.cssText = 'position:absolute;left:20px;top:20px;width:900px;height:320px;border:0;pointer-events:none';
        document.body.appendChild(f);
        f.onload = () => setTimeout(() => { f.remove(); ok(); }, 300);
      });
    </script>`,
  // CSP sandbox 페이지(스크립트 금지) / sandbox allow-scripts(출처 opaque)
  sbxpage: img(`${IMG_ORIGIN}/ko.png?sbxpage`),
  sbxscripts: img(`${IMG_ORIGIN}/ko.png?sbxscripts`),
  // 상자 방식 시험용 sandbox 페이지(단어 상자 없음 / 여러 단 / 정리 / 토큰 수명)
  sbxnowords: img(`${IMG_ORIGIN}/ko.png?sbxnowords`),
  sbxcolumns: img(`${IMG_ORIGIN}/ko.png?sbxcolumns`),
  sbxrelease: img(`${IMG_ORIGIN}/ko.png?sbxrelease`),
  sbxttl: img(`${IMG_ORIGIN}/ko.png?sbxttl`),
  // 글자층 프레임 주소를 보고 같은 주소로 자기 프레임을 띄움(경합), remove면 진짜 프레임도 없앰
  steal: `${img(`${IMG_ORIGIN}/ko.png?steal`)}
    <script>
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) {
        if (n.tagName === 'IFRAME' && n.src.startsWith('chrome-extension://') && !n.dataset.mine) {
          const f = document.createElement('iframe');
          f.dataset.mine = '1';
          f.src = n.src;
          f.style.cssText = 'position:absolute;left:20px;top:400px;width:900px;height:320px;border:0';
          document.body.appendChild(f);
          if (location.search.includes('remove')) n.remove();
        }
      } }).observe(document.documentElement, { childList: true, subtree: true });
    </script>`,
  // 우리 글자층 컨테이너(#__itx_root) 안에 다른 출처 문서를 넣어 캡처 겹침 검사를 피하려는 시도
  spoof: `${img(`${IMG_ORIGIN}/ko.png?spoof`)}
    <img id="b" width="900" height="320" style="display:block;margin-top:40px">
    <script>
      fetch('/same-origin-ko.png').then((r) => r.blob()).then((b) => { document.getElementById('b').src = URL.createObjectURL(b); });
      window.attack = () => {
        const r = document.getElementById('b').getBoundingClientRect();
        const f = document.createElement('iframe');
        f.src = '${IMG_ORIGIN}/secret.html';
        f.style.cssText = 'position:absolute;left:' + (r.left + scrollX) + 'px;top:' + (r.top + scrollY) + 'px;width:900px;height:320px;border:0;pointer-events:none';
        document.getElementById('__itx_root').appendChild(f);
        return new Promise((ok) => { f.onload = ok; });
      };
    </script>`,
};

const pageServer = await listen((req, res) => {
  const name = req.url.slice(1).split('?')[0];
  if (name === 'same-origin-ko.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(png);
  } else if (name === 'embed') {
    // 아무 페이지나 글자층(layer.html)을 직접 embed 하는 경우
    const t = new URL(req.url, 'http://x').searchParams.get('t') || '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><iframe id="f" src="chrome-extension://${EXT_ID}/layer.html?t=${encodeURIComponent(t)}" style="width:600px;height:200px"></iframe>`);
  } else if (PAGES[name]) {
    const csp = name === 'csp'
      ? { 'Content-Security-Policy': "default-src 'none'; img-src *; frame-src 'none'; child-src 'none'; style-src 'unsafe-inline'" }
      : name === 'sbxpage' ? { 'Content-Security-Policy': 'sandbox' }
        : name === 'sbxscripts' ? { 'Content-Security-Policy': 'sandbox allow-scripts' }
          : name.startsWith('sbx') ? { 'Content-Security-Policy': 'sandbox' }
            : {};
    const head = name === 'dark' ? '<meta name="color-scheme" content="light dark">' : '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...csp });
    res.end(`<!doctype html><meta charset="utf-8">${head}<title>${name}</title><body style="margin: 20px">${PAGES[name]}${DECOR}</body>`);
  } else if (name === 'navigated') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>navigated</title>링크로 이동했습니다');
  } else {
    res.writeHead(404);
    res.end();
  }
});
const PAGE_ORIGIN = `http://page.site.test:${pageServer.address().port}`;

// ---------------------------------------------------------------------------
// 브라우저 + 확장 + host

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'itx-e2e-'));
const profile = path.join(tmp, 'profile');
fs.mkdirSync(profile);
// Windows에서는 Chromium이 host manifest를 레지스트리(HKCU)에서 찾으므로, windows\install.ps1 로 이미 설치한 host를 그대로 씁니다.
const WIN = process.platform === 'win32';
if (!WIN) {
  execFileSync(path.join(ROOT, 'install.sh'), ['--dir', path.join(profile, 'NativeMessagingHosts')], {
    env: { ...process.env, ITX_INSTALL_DIR: path.join(tmp, 'host') },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

const launchArgs = [
  `--disable-extensions-except=${EXT_DIR}`,
  `--load-extension=${EXT_DIR}`,
  '--host-resolver-rules=MAP *.site.test 127.0.0.1',
  // 클립보드 API는 보안 컨텍스트에서만 쓸 수 있으므로 시험용 http 출처를 보안 컨텍스트로 취급
  `--unsafely-treat-insecure-origin-as-secure=${PAGE_ORIGIN}`,
];

const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: !HEADED,
  viewport: { width: 1100, height: 800 },
  args: launchArgs,
});
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PAGE_ORIGIN });
await context.addCookies([{ name: 'auth', value: '1', domain: 'img.site.test', path: '/' }]);

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n      ${detail}` : ''}`);
}

async function finish() {
  await context.close().catch(() => {});
  imageServer.close();
  pageServer.close();
  fs.rmSync(tmp, { recursive: true, force: true }); // 이번 실행에서 만든 임시 폴더(OS 임시 폴더 안)
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} 통과`);
  process.exit(failed ? 1 : 0);
}

let worker = context.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${EXT_ID}/`));
if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null);
record(`확장 로드(고정 ID ${EXT_ID})`, !!worker && worker.url().startsWith(`chrome-extension://${EXT_ID}/`), worker ? worker.url() : '서비스 워커 없음');
if (!worker) await finish();

const status = await worker.evaluate(() => hostStatus());
record('native host 연결(ping)', status.ok === true, JSON.stringify(status));
if (!status.ok) await finish();

const stats = () => worker.evaluate(() => ({ ...stats }));

// ---------------------------------------------------------------------------
// 도우미

/** 이미지 픽셀 좌표 → 뷰포트 좌표. object-fit(fill/contain)과 테두리·여백을 반영해 독립적으로 계산합니다. */
async function imagePoint(page, ix, iy) {
  return page.evaluate(([ix, iy]) => {
    const el = document.getElementById('target');
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const n = (v) => parseFloat(v) || 0;
    const cx = r.left + n(cs.borderLeftWidth) + n(cs.paddingLeft);
    const cy = r.top + n(cs.borderTopWidth) + n(cs.paddingTop);
    const cw = r.width - n(cs.borderLeftWidth) - n(cs.paddingLeft) - n(cs.borderRightWidth) - n(cs.paddingRight);
    const ch = r.height - n(cs.borderTopWidth) - n(cs.paddingTop) - n(cs.borderBottomWidth) - n(cs.paddingBottom);
    const nw = el.naturalWidth;
    const nh = el.naturalHeight;
    if (cs.objectFit === 'contain') {
      const s = Math.min(cw / nw, ch / nh);
      return { x: cx + (cw - nw * s) / 2 + ix * s, y: cy + (ch - nh * s) / 2 + iy * s };
    }
    return { x: cx + (ix * cw) / nw, y: cy + (iy * ch) / nh };
  }, [ix, iy]);
}

/** "Live" 글자 위의 맨 위 요소가 글자층(이전 구조: #__itx_root, 현재: 확장 프레임)인지. 마우스가 그 위에 있을 때만 참. */
async function layerAtGlyph(page) {
  const p = await imagePoint(page, GLYPHS.live.x, GLYPHS.live.y);
  return page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    return !!el && (el.id === '__itx_root' || (el.tagName === 'IFRAME' && el.src.startsWith('chrome-extension://')));
  }, [p.x, p.y]);
}

/** 글자층 프레임(확장 출처)을 Playwright로 찾습니다(시험 판정용). */
function layerFrame(page) {
  return page.frames().find((f) => f.url().startsWith(`chrome-extension://${EXT_ID}/layer.html`));
}

async function openPage(name) {
  const page = await context.newPage();
  await page.goto(`${PAGE_ORIGIN}/${name}`);
  await page.waitForFunction(() => {
    const el = document.getElementById('target');
    return el && el.complete && el.naturalWidth > 0;
  });
  if (name === 'scroll') {
    await page.evaluate(() => document.getElementById('target').scrollIntoView({ block: 'center' }));
  }
  return page;
}

/** 이미지 바깥에서 빠르게 움직여 들어와 글자 없는 곳에 멈춤 → OCR → 글자층이 글자를 받아 그릴 때까지 기다림. */
async function hoverAndRecognize(page, timeout = 120000) {
  const before = await worker.evaluate(() => stats.layers);
  const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
  await page.mouse.move(p.x + 200, p.y + 300);
  await page.mouse.move(p.x, p.y, { steps: 30 });
  const started = Date.now();
  if (!(await waitLayer(page, before, timeout))) return -1;
  await page.waitForTimeout(300); // 프레임이 글자를 그리고 준비 신호를 보낼 시간
  return Date.now() - started;
}

async function dragCopy(page, from, to) {
  await page.evaluate(() => {
    window.getSelection().removeAllRanges();
    return navigator.clipboard.writeText('(비어 있음)');
  });
  const a = await imagePoint(page, from[0], from[1]);
  const b = await imagePoint(page, to[0], to[1]);
  // 사람처럼 글자 위로 옮겨 와(커서가 I-beam으로 바뀐 뒤) 누릅니다.
  await page.mouse.move(a.x + 6, a.y, { steps: 3 });
  await page.mouse.move(a.x, a.y, { steps: 2 });
  await page.waitForTimeout(120);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  const pageSelection = await page.evaluate(() => window.getSelection().toString());
  await page.keyboard.press('ControlOrMeta+c');
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  return { clipboard, pageSelection };
}

/** 복사한 글자가 기대와 같은지. Windows OCR은 한글 낱말 사이 띄어쓰기를 주지 않고 줄바꿈이 CRLF라, Windows에서는 공백을 빼고 비교합니다. */
function same(got, expected) {
  return WIN ? String(got).replace(/\s+/g, '') === expected.replace(/\s+/g, '') : got === expected;
}

function checkCopy(name, got, expected) {
  record(name, same(got.clipboard, expected),
    `기대 ${JSON.stringify(expected)} | 클립보드 ${JSON.stringify(got.clipboard)} | (참고) 페이지 getSelection ${JSON.stringify(got.pageSelection)}`);
}

async function recognized(page, name) {
  const ms = await hoverAndRecognize(page);
  record(`${name}: 마우스를 올리면 OCR → 글자 레이어 생성${ms >= 0 ? ` (${ms}ms)` : ''}`, ms >= 0);
  return ms >= 0;
}

const PARTIAL = [[GLYPHS.line2.left + 1, GLYPHS.line2.midY], [GLYPHS.line2.end2026 - 2, GLYPHS.line2.midY]];
const MULTI = [[GLYPHS.line1.left + 1, GLYPHS.line1.midY], [GLYPHS.line2.right + 40, GLYPHS.line2.midY]];

// ---------------------------------------------------------------------------
// 시험

/** 확장이 만든 글자(OCR 결과)를 확장 안에서 모읍니다(시험 판정용). 서비스 워커의 진단용 기록 + 페이지 문서 안 글자층(있다면). */
async function producedText(page) {
  const fromWorker = await worker.evaluate(() => (typeof recentTexts !== 'undefined' ? recentTexts.join('\n') : ''));
  const cdp = await context.newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const out = [];
  const walk = (n, inLayer) => {
    const mine = inLayer || (n.attributes && n.attributes.includes('__itx_root'));
    if (mine && n.nodeType === 3) out.push(n.nodeValue);
    for (const c of [...(n.children || []), ...(n.shadowRoots || []), ...(n.contentDocument ? [n.contentDocument] : [])]) walk(c, mine);
  };
  walk(root, false);
  await cdp.detach();
  return `${fromWorker}\n${out.join(' ')}`;
}

/** 레이어가 생겼는지: 서비스 워커가 글자층에 결과를 넘긴 횟수가 늘었거나, (이전 구조) 글자 위 맨 위 요소가 #__itx_root. */
async function waitLayer(page, before, timeout = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const served = await worker.evaluate(() => (typeof stats.layers === 'number' ? stats.layers : -1));
    if (served > before) return true;
    if (await layerAtGlyph(page)) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

async function securityCases() {
  {
    // B1: 페이지 스크립트가 사용자 선택 없이 window.find + Selection.modify 로 글자층을 읽으려는 시도
    const layersBefore = await worker.evaluate(() => (typeof stats.layers === 'number' ? stats.layers : -1));
    const page = await openPage('authfind');
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(p.x + 200, p.y + 300);
    await page.mouse.move(p.x, p.y, { steps: 30 });
    const ready = await waitLayer(page, layersBefore);
    await page.waitForTimeout(500);
    const got = await page.evaluate(() => {
      const sel = getSelection();
      const out = [];
      for (const c of 'aeiou0123456789이가다는의에를스트'.split('')) {
        sel.removeAllRanges();
        if (window.find(c, false, false, true)) {
          sel.collapseToStart(); sel.modify('extend', 'forward', 'documentboundary'); out.push(sel.toString());
          sel.collapseToStart(); sel.modify('extend', 'backward', 'documentboundary'); out.push(sel.toString());
        }
      }
      sel.removeAllRanges();
      sel.selectAllChildren(document.documentElement); out.push(sel.toString());
      sel.removeAllRanges();
      return out.join(' | ');
    });
    const leaked = /드래그|Live|2026|가격/.test(got);
    record('[보안] 페이지 스크립트가 window.find+modify로 글자층을 읽지 못함', ready && !leaked, `레이어 ${ready ? '생성됨' : '안 생김'} | 페이지가 읽은 글자: ${JSON.stringify(got.slice(0, 160))}`);
    await page.close();
  }
  {
    // 실제 드래그 중·후에 페이지의 getSelection()이 비어 있어야 함
    const layersBefore = await worker.evaluate(() => (typeof stats.layers === 'number' ? stats.layers : -1));
    const page = await openPage('dragsec');
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(p.x + 200, p.y + 300);
    await page.mouse.move(p.x, p.y, { steps: 30 });
    const ready = await waitLayer(page, layersBefore);
    await page.waitForTimeout(300);
    const a = await imagePoint(page, MULTI[0][0], MULTI[0][1]);
    const b = await imagePoint(page, MULTI[1][0], MULTI[1][1]);
    await page.mouse.move(a.x, a.y, { steps: 5 });
    await page.waitForTimeout(150);
    const topBefore = await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      const fs = [...document.querySelectorAll('#__itx_root iframe')].map((f) => `${f.style.pointerEvents}@${JSON.stringify(f.getBoundingClientRect().toJSON())}`);
      return `${el ? el.tagName : 'none'} a=${Math.round(x)},${Math.round(y)} frames=${fs.join(';')}`;
    }, [a.x, a.y]);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 10 });
    const during = await page.evaluate(() => window.getSelection().toString());
    await page.mouse.up();
    const after = await page.evaluate(() => window.getSelection().toString());
    const lf = layerFrame(page);
    const inLayer = lf ? await lf.evaluate(() => String(window.getSelection())) : 'no-frame';
    await page.keyboard.press('ControlOrMeta+c');
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    record('[보안] 드래그 중·후 페이지 getSelection()은 비어 있고, 복사는 됨', ready && during === '' && after === '' && same(clipboard, TWO_LINES),
      `드래그 중 ${JSON.stringify(during)} | 후 ${JSON.stringify(after)} | 클립보드 ${JSON.stringify(clipboard)} | (진단) 누르기 전 맨 위 ${topBefore}, 글자층 안 선택 ${JSON.stringify(inLayer)}`);
    await page.close();
  }
  {
    // H1(TOCTOU): 대기열을 채워 캡처를 늦춘 뒤 다른 출처 iframe을 덮어도 그 내용이 인식되면 안 됨
    const page = await openPage('queue');
    await page.waitForFunction(() => [...document.images].every((e) => e.complete && e.naturalWidth > 0));
    await page.mouse.move(1000, 700);
    await page.mouse.move(150, 460, { steps: 10 });
    await page.waitForTimeout(800);
    await page.mouse.move(550, 460, { steps: 10 });
    await page.waitForTimeout(800);
    const t = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(t.x, t.y, { steps: 10 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.attack());
    await page.waitForTimeout(6000);
    const text = await producedText(page);
    record('[보안] 캡처 지연 후 덮은 다른 출처 iframe 내용을 인식하지 않음(TOCTOU)', !/SECRET|4826|ACCOUNT/.test(text),
      `확장이 만든 글자에 SECRET 포함: ${/SECRET|4826|ACCOUNT/.test(text)}`);
    await page.close();
    held.splice(0).forEach((r) => { r.writeHead(200, { 'Content-Type': 'image/png' }); r.end(png); });
  }
  {
    // 엄격한 CSP(frame-src 'none') 페이지에서도 글자층이 뜨는지(안 뜨면 글자층 없이 실패해야 함)
    const page = await openPage('csp');
    if (await recognized(page, '[CSP] frame-src \'none\' 페이지')) {
      checkCopy('[CSP] frame-src \'none\' 페이지: 여러 줄 드래그 → Cmd+C', await dragCopy(page, ...MULTI), TWO_LINES);
    }
    await page.close();
  }
  {
    // 다른 탭의 토큰을 가진 페이지가 layer.html을 직접 embed 해도 글자를 받지 못함
    const token = await worker.evaluate(() => issueToken(987654321, { lines: [{ text: 'OTHER TAB SECRET', x: 0, y: 0, w: 1, h: 0.5 }] }));
    const before = await worker.evaluate(() => stats.layers);
    const page = await context.newPage();
    await page.goto(`${PAGE_ORIGIN}/embed?t=${token}`);
    await page.waitForTimeout(1500);
    const after = await worker.evaluate(() => stats.layers);
    const still = await worker.evaluate((t) => tokens.has(t), token);
    const f = layerFrame(page);
    const shown = f ? await f.evaluate(() => document.body.textContent) : '';
    record('[보안] 다른 탭용 토큰으로 layer.html을 직접 embed 해도 글자를 받지 못함', after === before && !shown.includes('SECRET'),
      JSON.stringify({ served: after - before, tokenStillUnused: still, frameText: shown }));
    await page.close();
  }
  {
    // H2: 리디렉션으로 loopback 주소를 요청하게 만드는 우회
    serverLog.loopbackHit = false;
    const code = await worker.evaluate((u) => ocrUrl(u).then(() => 'fetched', (e) => e.code), `${IMG_ORIGIN}/redir`);
    await new Promise((r) => setTimeout(r, 300));
    record('[보안] 302 리디렉션으로 loopback 주소를 요청하지 않음', !serverLog.loopbackHit && code === 'need-capture',
      JSON.stringify({ code, loopbackHit: serverLog.loopbackHit }));
  }
}

/** 다른 페이지(일반 출처)에서 시스템이 아닌 브라우저 클립보드를 읽습니다(sandbox 문서는 클립보드 API를 못 씀). */
async function readClipboard() {
  const p = await context.newPage();
  await p.goto(`${PAGE_ORIGIN}/navigated`);
  const text = await p.evaluate(() => navigator.clipboard.readText()).catch((e) => `ERR ${e.message}`);
  await p.close();
  return text;
}

async function writeClipboard(text) {
  const p = await context.newPage();
  await p.goto(`${PAGE_ORIGIN}/navigated`);
  await p.evaluate((t) => navigator.clipboard.writeText(t), text).catch(() => {});
  await p.close();
}

/** sandbox 문서를 열고 이미지 위에 마우스를 올려 상자 방식 글자층이 준비될 때까지 기다립니다. */
async function openSandbox(url) {
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => { const e = document.querySelector('img'); return e && e.complete && e.naturalWidth; });
  await page.evaluate(() => { document.querySelector('img').id = 'target'; });
  const before = await stats();
  const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
  await page.mouse.move(p.x + 200, p.y + 300);
  await page.mouse.move(p.x, p.y, { steps: 30 });
  const started = Date.now();
  let ready = false;
  while (Date.now() - started < 15000 && !ready) {
    ready = (await stats()).layers > before.layers;
    if (!ready) await page.waitForTimeout(100);
  }
  return { page, ready, before };
}

/** sandbox 문서에서 드래그한 뒤 Cmd+C. Playwright의 mouse.down→move는 (확장이 없어도) sandbox 탭을 닫아 버리므로 CDP 마우스 이벤트를 직접 보냅니다. */
async function sandboxDragCopy(page, from, to) {
  const a = await imagePoint(page, from[0], from[1]);
  const b = await imagePoint(page, to[0], to[1]);
  const cdp = await context.newCDPSession(page);
  const ev = (type, x, y, buttons) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: buttons || type !== 'mouseMoved' ? 'left' : 'none', buttons, clickCount: 1 });
  await ev('mouseMoved', a.x + 6, a.y, 0);
  await ev('mouseMoved', a.x, a.y, 0);
  await page.waitForTimeout(150);
  await ev('mousePressed', a.x, a.y, 1);
  for (let i = 1; i <= 16; i++) await ev('mouseMoved', a.x + ((b.x - a.x) * i) / 16, a.y + ((b.y - a.y) * i) / 16, 1);
  await ev('mouseReleased', b.x, b.y, 0);
  await cdp.detach();
  await page.keyboard.press('ControlOrMeta+c');
  await page.waitForTimeout(800);
}

/** 서비스 워커에 남아 있는 상자 방식 토큰 수. */
const boxTokenCount = () => worker.evaluate(() => [...tokens.values()].filter((v) => v.boxMode).length);

async function sandboxCases() {
  for (const [label, url] of [
    ['sandbox 이미지 문서(이미지를 직접 연 탭)', `${IMG_ORIGIN}/sbx.png`],
    ['sandbox HTML 페이지', `${PAGE_ORIGIN}/sbxpage`],
    ['sandbox allow-scripts 페이지(출처 opaque)', `${PAGE_ORIGIN}/sbxscripts`],
  ]) {
    await writeClipboard('(비어 있음)');
    const { page, ready, before } = await openSandbox(url);
    record(`[sandbox] ${label}: 글자층 준비`, ready, JSON.stringify({ before, after: await stats() }));
    if (ready) {
      await page.waitForTimeout(1500);
      await sandboxDragCopy(page, ...MULTI);
      // 페이지(이 문서)가 글자를 읽을 수 있는지
      const leak = await page.evaluate(() => {
        const sel = getSelection();
        const out = [sel.toString()];
        for (const c of 'aeiou0123456789이가다는의에를스트'.split('')) {
          sel.removeAllRanges();
          if (window.find(c, false, false, true)) {
            sel.collapseToStart(); sel.modify('extend', 'forward', 'documentboundary'); out.push(sel.toString());
            sel.collapseToStart(); sel.modify('extend', 'backward', 'documentboundary'); out.push(sel.toString());
          }
        }
        sel.removeAllRanges();
        out.push(document.documentElement.textContent, document.documentElement.innerText);
        for (const el of document.querySelectorAll('*')) for (const at of el.attributes) out.push(at.value);
        return out.join(' | ');
      });
      const clip = await readClipboard();
      checkCopy(`[sandbox] ${label}: 여러 줄 드래그 → Cmd+C`, { clipboard: clip, pageSelection: '' }, TWO_LINES);
      record(`[sandbox] ${label}: 페이지가 글자를 읽지 못함(find+modify, getSelection, DOM·속성 전수)`, !/드래그|Live|2026|가격/.test(leak), leak.slice(0, 160));
      if (label.startsWith('sandbox HTML')) {
        // 상자 방식 UI(hit 영역·하이라이트)는 닫힌 shadow root 안에 있어 페이지 DOM에서 보이지 않아야 함
        const fromPage = await page.evaluate(() => {
          const root = document.getElementById('__itx_root');
          const els = root ? [...root.querySelectorAll('*')] : [];
          return { hosts: els.length, visibleInside: els.filter((e) => e.children.length || e.shadowRoot).length };
        });
        const cdp = await context.newCDPSession(page);
        const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
        await cdp.detach();
        let closed = 0;
        let inside = 0;
        const count = (n) => { inside++; (n.children || []).forEach(count); };
        const walk = (n) => {
          for (const sr of n.shadowRoots || []) if (sr.shadowRootType === 'closed') { closed++; (sr.children || []).forEach(count); }
          (n.children || []).forEach(walk);
        };
        walk(root);
        record('[sandbox] 상자 방식 hit 영역·하이라이트는 닫힌 shadow root 안(페이지 DOM에서 안 보임)',
          fromPage.hosts > 0 && fromPage.visibleInside === 0 && closed > 0 && inside > 0, JSON.stringify({ fromPage, closedShadowRoots: closed, elementsInside: inside }));
      }
    }
    await page.close();
  }
  await boxModeCases();
}

/** 상자 방식의 정보 노출 줄이기: 단어 상자, 토큰 정리·수명. */
async function boxModeCases() {
  {
    // host가 단어 상자를 주지 않으면 글자 수 비율로 상자를 만들지 않고 줄 단위로만 선택
    const unit = await worker.evaluate(() => {
      const r = publicResult(-1, { lines: [{ text: 'aa bbbbbbbb c', x: 0.1, y: 0.2, w: 0.5, h: 0.1 }] });
      tokens.delete(r.token);
      return r.words;
    });
    await worker.evaluate(() => {
      globalThis.__origCallHost = callHost;
      callHost = async (...args) => {
        const r = await globalThis.__origCallHost(...args);
        if (r && Array.isArray(r.lines)) for (const l of r.lines) delete l.words;
        return r;
      };
    });
    let clip = 'not-ready';
    try {
      await writeClipboard('(비어 있음)');
      const { page, ready } = await openSandbox(`${PAGE_ORIGIN}/sbxnowords`);
      if (ready) {
        await page.waitForTimeout(1500);
        await sandboxDragCopy(page, ...PARTIAL);
        clip = await readClipboard();
      }
      await page.close();
    } finally {
      await worker.evaluate(() => { callHost = globalThis.__origCallHost; });
    }
    const oneBox = JSON.stringify(unit) === JSON.stringify([[{ x: 0.1, y: 0.2, w: 0.5, h: 0.1 }]]);
    record('[sandbox] 단어 상자가 없으면 글자 수로 상자를 만들지 않고 줄 단위로 선택·복사', oneBox && same(clip, LINE2),
      `콘텐츠 스크립트에 주는 단어 상자 ${JSON.stringify(unit)} | 한 줄 일부 드래그 후 클립보드 ${JSON.stringify(clip)} (기대 ${JSON.stringify(LINE2)})`);
  }
  {
    // 같은 높이에 줄이 둘(여러 단)이면 드래그한 쪽 줄을 골라야 함(host 결과를 고정해 확인)
    await worker.evaluate(() => {
      globalThis.__origCallHost = callHost;
      callHost = async () => ({
        lines: [['left one', 0.05, 0.14], ['right one', 0.55, 0.145], ['left two', 0.05, 0.42], ['right two', 0.55, 0.415]]
          .map(([text, x, y]) => ({ text, x, y, w: 0.3, h: 0.13 })),
      });
    });
    const clips = [];
    let ready = false;
    try {
      await writeClipboard('(비어 있음)');
      const opened = await openSandbox(`${PAGE_ORIGIN}/sbxcolumns`);
      ready = opened.ready;
      if (ready) {
        await opened.page.waitForTimeout(1500);
        for (const [x1, x2] of [[60, 300], [510, 750]]) {
          await sandboxDragCopy(opened.page, [x1, 66], [x2, 66]);
          clips.push(await readClipboard());
        }
      }
      await opened.page.close();
    } finally {
      await worker.evaluate(() => { callHost = globalThis.__origCallHost; });
    }
    record('[sandbox] 같은 높이에 줄이 여럿이면 드래그한 쪽 줄을 선택·복사', ready && clips[0] === 'left one' && clips[1] === 'right one', JSON.stringify({ ready, clips }));
  }
  {
    // 이미지가 사라져 상자 방식 entry가 제거되면 서비스 워커의 토큰도 지움
    const { page, ready } = await openSandbox(`${PAGE_ORIGIN}/sbxrelease`);
    await page.waitForTimeout(500);
    const before = await boxTokenCount();
    await page.evaluate(() => document.querySelector('img').remove());
    await page.waitForTimeout(2000);
    const after = await boxTokenCount();
    record('[sandbox] 상자 방식 entry가 제거되면 서비스 워커의 토큰도 지움', ready && after === before - 1, JSON.stringify({ ready, before, after }));
    await page.close();
  }
  {
    // 오래 쓰지 않은 상자 방식 토큰은 복사에 쓰이지 않고 지워짐 → 다시 마우스를 올리면 새로 만들어 복사됨
    await writeClipboard('(비어 있음)');
    const { page, ready } = await openSandbox(`${PAGE_ORIGIN}/sbxttl`);
    await page.waitForTimeout(1500);
    const aged = await worker.evaluate(() => {
      const old = Date.now() - 24 * 60 * 60 * 1000;
      const [key, v] = [...tokens].filter(([, t]) => t.boxMode).pop(); // 방금 만든 이 페이지의 토큰
      v.created = old;
      v.lastUsed = old;
      return key;
    });
    const s0 = await stats();
    await sandboxDragCopy(page, ...MULTI);
    const expiredClip = await readClipboard();
    const agedGone = await worker.evaluate((k) => !tokens.has(k), aged);
    // 다시 올리면(또는 이미 올려 둔 상태면 바로) 새로 만들어짐
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(p.x + 200, p.y + 300, { steps: 5 });
    await page.mouse.move(p.x, p.y, { steps: 30 });
    let again = false;
    for (let i = 0; i < 150 && !again; i++) {
      again = (await stats()).layers > s0.layers;
      if (!again) await page.waitForTimeout(100);
    }
    await page.waitForTimeout(1500);
    await sandboxDragCopy(page, ...MULTI);
    const clip = await readClipboard();
    record('[sandbox] 수명이 지난 상자 방식 토큰은 복사에 쓰이지 않고 지워지며, 다시 올리면 새로 만들어 복사됨',
      ready && expiredClip === '(비어 있음)' && agedGone && again && same(clip, TWO_LINES),
      JSON.stringify({ ready, expiredClip, agedTokenDeleted: agedGone, rebuilt: again, clip }));
    await page.close();
  }
}

/** 링크로 감싼 이미지에서 글자 위에 도착하자마자(대기 없이) 누르고 끌어도 링크·이미지 끌기 대신 글자 선택이 되어야 함. */
/** 화면 아래에 위쪽 일부만 보이는 캡처 이미지(linkpartial*)를 열고, 보이는 부분에 마우스를 올려 일부만 인식시킵니다. */
async function partialLayer(name) {
  const page = await openPage(name);
  const before = await stats();
  const p = await imagePoint(page, GLYPHS.blank.x, 40);
  await page.mouse.move(p.x + 100, p.y - 200);
  await page.mouse.move(p.x, p.y, { steps: 20 });
  const ready = await waitLayer(page, before.layers, 15000);
  await page.waitForTimeout(1200); // 글자층 프레임이 글자를 그리고 준비 신호를 보낼 시간
  return { page, ready };
}

/** 마우스를 이미지의 글자 없는 곳(이미지 좌표)에 옮겨 ms 동안 머뭅니다. */
async function restOn(page, ix, iy, ms) {
  const p = await imagePoint(page, ix, iy);
  await page.mouse.move(p.x - 30, p.y, { steps: 3 });
  await page.mouse.move(p.x, p.y, { steps: 5 });
  await page.waitForTimeout(ms);
}

async function recaptureCases() {
  {
    // 일부만 캡처한 글자층에서 글자를 선택 → 조금 스크롤(더 보이게) → 글자 없는 곳에 머묾 → Cmd+C 는 여전히 그 선택을 복사
    const { page, ready } = await partialLayer('linkpartialsel');
    let clip = 'not-ready';
    let caps = null;
    let selected = '';
    if (ready) {
      await page.evaluate(() => navigator.clipboard.writeText('(비어 있음)'));
      const a = await imagePoint(page, GLYPHS.line1.left + 1, GLYPHS.line1.midY);
      const b = await imagePoint(page, GLYPHS.line1.right + 40, GLYPHS.line1.midY);
      await page.mouse.move(a.x + 6, a.y, { steps: 3 });
      await page.mouse.move(a.x, a.y, { steps: 2 });
      await page.waitForTimeout(120);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 10 });
      await page.mouse.up();
      const mid = await stats();
      const lf = layerFrame(page);
      selected = lf ? await lf.evaluate(() => String(getSelection())) : 'no-frame';
      selected += ` | 누른 곳 맨 위 ${await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? el.tagName : 'none'; }, [a.x, a.y])}`;
      await page.evaluate(() => window.scrollBy(0, 150));
      await page.waitForTimeout(300);
      await restOn(page, GLYPHS.blank.x, 200, 2500);
      caps = { before: mid.capture, after: (await stats()).capture };
      await page.keyboard.press('ControlOrMeta+c');
      clip = await page.evaluate(() => navigator.clipboard.readText());
    }
    record('[재캡처] 선택해 둔 글자층은 스크롤 후 머물러도 다시 캡처로 없애지 않고 Cmd+C로 복사됨', ready && same(clip, LINE1),
      `기대 ${JSON.stringify(LINE1)} | 클립보드 ${JSON.stringify(clip)} | 캡처 횟수 ${JSON.stringify(caps)} | (진단) 스크롤 전 글자층 안 선택 ${JSON.stringify(selected)}`);
    await page.close();
  }
  {
    // 다시 캡처가 실패하면(서비스 워커가 거부) 이전 글자층이 그대로 남아 드래그·복사가 됨
    const { page, ready } = await partialLayer('linkpartialfail');
    let clip = 'not-ready';
    let attempts = 0;
    if (ready) {
      await worker.evaluate(() => {
        globalThis.__origOcrCapture = ocrCapture;
        globalThis.__failedCaptures = 0;
        ocrCapture = async () => { globalThis.__failedCaptures++; throw new OcrError('시험: 캡처 실패', 'capture-failed'); };
      });
      try {
        await page.evaluate(() => document.getElementById('target').scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(400);
        await restOn(page, GLYPHS.blank.x, GLYPHS.blank.y, 1500);
        attempts = await worker.evaluate(() => globalThis.__failedCaptures);
      } finally {
        await worker.evaluate(() => { ocrCapture = globalThis.__origOcrCapture; });
      }
      clip = (await dragCopy(page, [GLYPHS.line1.left + 1, GLYPHS.line1.midY], [GLYPHS.line1.right + 40, GLYPHS.line1.midY])).clipboard;
    }
    record('[재캡처] 다시 캡처가 실패해도 이전 글자층이 남아 복사됨', ready && attempts >= 1 && same(clip, LINE1),
      `실패한 재캡처 ${attempts}회 | 기대 ${JSON.stringify(LINE1)} | 클립보드 ${JSON.stringify(clip)}`);
    await page.close();
  }
}

async function quickPressCase() {
  const page = await openPage('linkquick');
  if (!(await recognized(page, '<a> 안 이미지(바로 누르기)'))) {
    await page.close();
    return;
  }
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    window.__drags = 0;
    document.addEventListener('dragstart', () => { window.__drags++; }, true);
  });
  const start = page.url();
  const clips = [];
  for (let i = 0; i < 3 && page.url() === start; i++) {
    await page.evaluate(() => navigator.clipboard.writeText('(비어 있음)')).catch(() => {});
    const blank = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    const a = await imagePoint(page, MULTI[0][0], MULTI[0][1]);
    const b = await imagePoint(page, MULTI[1][0], MULTI[1][1]);
    // 이전 회차의 선택 위를 누르면 선택 끌기가 되므로 글자층 안 선택을 먼저 지웁니다(시험 판정용 접근).
    const lf = layerFrame(page);
    if (lf) await lf.evaluate(() => getSelection().removeAllRanges()).catch(() => {});
    await page.mouse.move(blank.x, blank.y, { steps: 3 });
    await page.waitForTimeout(400);
    // 한 번에 글자 위로 옮기고, 응답을 기다리지 않고 바로 누른 뒤 끌어 놓습니다(사람이 빠르게 옮겨 누르는 경우).
    const cdp = await context.newCDPSession(page);
    const ev = (type, x, y, buttons) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: buttons || type !== 'mouseMoved' ? 'left' : 'none', buttons, clickCount: 1 });
    await Promise.all([ev('mouseMoved', a.x, a.y, 0), ev('mousePressed', a.x, a.y, 1)]);
    for (let k = 1; k <= 16; k++) await ev('mouseMoved', a.x + ((b.x - a.x) * k) / 16, a.y + ((b.y - a.y) * k) / 16, 1);
    await ev('mouseReleased', b.x, b.y, 0);
    await cdp.detach();
    await page.keyboard.press('ControlOrMeta+c');
    clips.push(await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `ERR ${e.message}`));
  }
  const drags = await page.evaluate(() => window.__drags).catch(() => 'navigated');
  record('<a> 안 이미지: 글자 위에 도착하자마자 눌러 끌어도 링크 끌기 대신 글자 선택(3회)',
    clips.length === 3 && clips.every((c) => same(c, TWO_LINES)) && drags === 0 && page.url() === start,
    JSON.stringify({ clips, dragstart: drags, url: page.url() }));
  await page.close();
}

/** 어두운 테마 페이지에서 글자층 프레임이 이미지를 가리지 않아야 함(불투명 배경 회귀). */
async function darkCase() {
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${PAGE_ORIGIN}/dark`);
  await page.waitForFunction(() => { const e = document.getElementById('target'); return e && e.complete && e.naturalWidth; });
  const scheme = await page.evaluate(() => ({
    prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
    used: getComputedStyle(document.documentElement).colorScheme,
  }));
  const r = await page.evaluate(() => document.getElementById('target').getBoundingClientRect().toJSON());
  const clip = { x: r.x, y: r.y, width: r.width, height: r.height };
  await page.mouse.move(r.x + r.width + 100, r.y + r.height + 200);
  await page.waitForTimeout(300);
  const shotBefore = await page.screenshot({ clip });
  const ok = await recognized(page, '[dark] 어두운 테마 페이지');
  await page.mouse.move(r.x + r.width + 100, r.y + r.height + 200, { steps: 5 });
  await page.waitForTimeout(500);
  const covers = await page.evaluate(([x, y, w, h]) => [...document.querySelectorAll('#__itx_root iframe')].some((f) => {
    const b = f.getBoundingClientRect();
    return b.left <= x + 1 && b.top <= y + 1 && b.right >= x + w - 1 && b.bottom >= y + h - 1;
  }), [r.x, r.y, r.width, r.height]);
  const shotAfter = await page.screenshot({ clip });
  // 두 스크린샷을 canvas로 풀어 픽셀을 비교: 원본에서 글자(어두운 픽셀)였던 곳이 그대로인지, 바뀐 픽셀이 거의 없는지
  const diff = await page.evaluate(async ([a, b]) => {
    const load = async (b64) => {
      const im = new Image();
      im.src = `data:image/png;base64,${b64}`;
      await im.decode();
      const c = document.createElement('canvas');
      c.width = im.naturalWidth;
      c.height = im.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(im, 0, 0);
      return ctx.getImageData(0, 0, c.width, c.height).data;
    };
    const [p, q] = [await load(a), await load(b)];
    let changed = 0;
    let ink = 0;
    let inkLost = 0;
    for (let i = 0; i < p.length; i += 4) {
      const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
      if (d > 24) changed++;
      if (p[i] + p[i + 1] + p[i + 2] < 300) {
        ink++;
        if (d > 24) inkLost++;
      }
    }
    return { pixels: p.length / 4, changed, ink, inkLost, sameSize: p.length === q.length };
  }, [shotBefore.toString('base64'), shotAfter.toString('base64')]);
  record('[dark] color-scheme dark 페이지에서 글자층 프레임이 이미지를 가리지 않음(스크린샷 픽셀 비교)',
    ok && scheme.prefersDark && covers && diff.sameSize && diff.ink > 1000 && diff.changed / diff.pixels < 0.002 && diff.inkLost === 0,
    JSON.stringify({ scheme, frameCoversImage: covers, ...diff }));
  await page.close();
}

try {
  if (process.env.SANDBOX_ONLY === '1') {
    await sandboxCases();
    throw new Error('SECURITY_ONLY');
  }
  await securityCases();
  if (process.env.SECURITY_ONLY === '1') throw new Error('SECURITY_ONLY');
  await sandboxCases();
  {
    const before = await stats();
    const page = await openPage('plain');
    if (await recognized(page, 'plain(교차 출처)')) {
      const after = await stats();
      record('plain: 서비스 워커 fetch 경로로 인식(캡처 아님)', after.url === before.url + 1 && after.capture === before.capture, JSON.stringify({ before, after }));
      checkCopy('plain: 한 줄 일부 드래그 → Cmd+C', await dragCopy(page, ...PARTIAL), 'Live Text 2026');
      checkCopy('plain: 여러 줄 드래그 → Cmd+C', await dragCopy(page, ...MULTI), TWO_LINES);
      // 글자 위: 페이지에서 보이는 맨 위 요소는 글자층 프레임, 그 프레임 안의 커서는 I-beam
      const live = await imagePoint(page, GLYPHS.live.x, GLYPHS.live.y);
      await page.mouse.move(live.x - 3, live.y);
      await page.mouse.move(live.x, live.y);
      await page.waitForTimeout(100);
      const onTop = await layerAtGlyph(page);
      const lf = layerFrame(page);
      const fr = await page.evaluate(() => document.querySelector('#__itx_root iframe').getBoundingClientRect().toJSON());
      const cursor = lf ? await lf.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? `${el.className}:${getComputedStyle(el).cursor}` : 'none'; }, [live.x - fr.x, live.y - fr.y]) : 'no-frame';
      record('글자 위에서 글자층이 마우스를 받고 커서가 I-beam(text)', onTop && /:text$/.test(cursor), `맨 위 프레임 ${onTop} | ${cursor}`);
      // 페이지 스크립트가 글자층 내용을 읽을 수 없음
      const leak = await page.evaluate(() => {
        const frameEl = document.querySelector('#__itx_root iframe');
        let doc = 'no-frame';
        try { doc = frameEl ? String(frameEl.contentDocument) : 'no-frame'; } catch (e) { doc = 'throws'; }
        return {
          frameDocument: doc,
          inTextContent: document.documentElement.textContent.includes('드래그해서'),
          inInnerText: document.documentElement.innerText.includes('드래그해서'),
          find: window.find('드래그해서'),
        };
      });
      record('페이지 스크립트가 글자층 내용을 읽을 수 없음(다른 출처 프레임)',
        (leak.frameDocument === 'null' || leak.frameDocument === 'throws') && !leak.inTextContent && !leak.inInnerText && !leak.find, JSON.stringify(leak));
      // 글자 없는 곳에서는 글자층이 마우스를 받지 않음(우클릭 대상이 이미지)
      const blankPt = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
      await page.mouse.move(blankPt.x, blankPt.y, { steps: 5 });
      await page.waitForTimeout(150);
      await page.evaluate(() => {
        window.__ctx = null;
        window.addEventListener('contextmenu', (e) => { e.preventDefault(); window.__ctx = e.target.tagName; }, { once: true, capture: true });
      });
      await page.mouse.click(blankPt.x, blankPt.y, { button: 'right' });
      await page.waitForTimeout(150);
      const ctxTarget = await page.evaluate(() => window.__ctx);
      record('글자 없는 곳 우클릭은 이미지가 받음(컨텍스트 메뉴)', ctxTarget === 'IMG', String(ctxTarget));
    }
    await page.close();
  }
  {
    // (a) 페이지가 만든 가짜 마우스 이벤트로는 OCR이 일어나지 않음
    const before = await stats();
    const page = await openPage('synthetic');
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.evaluate(async ([x, y]) => {
      const target = document.getElementById('target');
      for (let i = 0; i < 20; i++) {
        for (const t of [target, document, window]) {
          t.dispatchEvent(new MouseEvent('mousemove', { clientX: x + i, clientY: y, bubbles: true }));
          t.dispatchEvent(new MouseEvent('mouseover', { clientX: x + i, clientY: y, bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    }, [p.x, p.y]);
    await page.waitForTimeout(2500);
    const after = await stats();
    const layer = await layerAtGlyph(page);
    record('합성(isTrusted=false) 마우스 이벤트로는 OCR 안 함', !layer && after.url === before.url && after.capture === before.capture, JSON.stringify({ layer, before, after }));
    await page.close();
  }
  {
    const page = await openPage('link');
    if (await recognized(page, '<a> 안 이미지')) {
      const before = page.url();
      checkCopy('<a> 안 이미지: 여러 줄 드래그 → Cmd+C', await dragCopy(page, ...MULTI), TWO_LINES);
      record('<a> 안 이미지: 글자 드래그로 링크 이동 안 함', page.url() === before, page.url());
      const blank = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
      await Promise.all([page.waitForURL('**/navigated', { timeout: 5000 }).catch(() => {}), page.mouse.click(blank.x, blank.y)]);
      record('<a> 안 이미지: 글자 없는 곳 클릭은 링크 이동', page.url().endsWith('/navigated'), page.url());
    }
    await page.close();
  }
  {
    // 화면 캡처 경로 + 링크: 일부만 보일 때 인식한 뒤 스크롤해서 전체가 보이면, 다시 올렸을 때 나머지 줄도 인식해야 함
    const page = await openPage('linkpartial');
    const tabs = context.pages().length;
    const before = await stats();
    const top = await imagePoint(page, GLYPHS.blank.x, 40);
    await page.mouse.move(top.x + 100, top.y - 200);
    await page.mouse.move(top.x, top.y, { steps: 20 });
    const first = await waitLayer(page, before.layers, 15000);
    const visible = await page.evaluate(() => Math.round(innerHeight - document.getElementById('target').getBoundingClientRect().top));
    await page.evaluate(() => document.getElementById('target').scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(400);
    const mid = await stats();
    const ms = await hoverAndRecognize(page, 15000);
    const after = await stats();
    record(`<a> 안 캡처 이미지: 일부(${visible}px)만 보일 때 인식 → 스크롤 후 다시 올리면 전체를 다시 캡처`,
      first && ms >= 0 && after.capture === mid.capture + 1, JSON.stringify({ first, before, mid, after }));
    // 처음에 안 보이던 줄("Live") 위: 페이지의 맨 위 요소가 링크·이미지가 아니라 글자층 프레임이고, 그 안의 커서가 I-beam
    const live = await imagePoint(page, GLYPHS.live.x, GLYPHS.live.y);
    await page.mouse.move(live.x - 3, live.y);
    await page.mouse.move(live.x, live.y);
    await page.waitForTimeout(100);
    const hit = await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? `${el.tagName}${el.closest('a') ? ' in <a>' : ''}` : 'none'; }, [live.x, live.y]);
    const lf = page.frames().filter((f) => f.url().startsWith(`chrome-extension://${EXT_ID}/layer.html`)).pop();
    const fr = await page.evaluate(() => { const f = [...document.querySelectorAll('#__itx_root iframe')].pop(); return f ? f.getBoundingClientRect().toJSON() : null; });
    const cursor = lf && fr ? await lf.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? `${el.className}:${getComputedStyle(el).cursor}` : 'none'; }, [live.x - fr.x, live.y - fr.y]) : 'no-frame';
    record('<a> 안 캡처 이미지: 처음에 안 보이던 줄 위의 맨 위 요소는 글자층 프레임, 커서는 I-beam(text)',
      (await layerAtGlyph(page)) && /:text$/.test(cursor), `맨 위 ${hit} | 프레임 안 ${cursor}`);
    checkCopy('<a> 안 캡처 이미지: 처음에 안 보이던 줄도 드래그 → Cmd+C', await dragCopy(page, ...PARTIAL), 'Live Text 2026');
    record('<a> 안 캡처 이미지: 글자 드래그로 링크가 열리지 않음', context.pages().length === tabs && !page.url().endsWith('/navigated'), `탭 ${tabs} → ${context.pages().length}`);
    await page.close();
  }
  for (const [name, label] of [['linkpe', '<a> 안 pointer-events:none 이미지'], ['linkcover', '이미지를 덮은 <a>']]) {
    const page = await openPage(name);
    if (await recognized(page, label)) {
      checkCopy(`${label}: 여러 줄 드래그 → Cmd+C`, await dragCopy(page, ...MULTI), TWO_LINES);
      const blank = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
      await Promise.all([page.waitForURL('**/navigated', { timeout: 5000 }).catch(() => {}), page.mouse.click(blank.x, blank.y)]);
      record(`${label}: 글자 없는 곳 클릭은 링크 이동`, page.url().endsWith('/navigated'), page.url());
    }
    await page.close();
  }
  await recaptureCases();
  await quickPressCase();
  await darkCase();
  {
    const page = await openPage('noselect');
    if (await recognized(page, 'user-select:none + 선택/복사 차단 페이지')) {
      checkCopy('user-select:none + 선택/복사 차단 페이지: 한 줄 일부', await dragCopy(page, ...PARTIAL), 'Live Text 2026');
      checkCopy('user-select:none + 선택/복사 차단 페이지: 여러 줄', await dragCopy(page, ...MULTI), TWO_LINES);
    }
    await page.close();
  }
  {
    const page = await openPage('scroll');
    if (await recognized(page, '축소·object-fit:contain')) {
      await page.mouse.wheel(0, 180);
      await page.waitForTimeout(400);
      const y = await page.evaluate(() => window.scrollY);
      checkCopy(`축소·object-fit:contain + 스크롤(${y}px) 후: 한 줄 일부`, await dragCopy(page, ...PARTIAL), 'Live Text 2026');
      checkCopy('축소·object-fit:contain + 스크롤 후: 여러 줄', await dragCopy(page, ...MULTI), TWO_LINES);
    }
    await page.close();
  }
  {
    // 작은 이미지는 키워서, 큰 이미지는 그대로 host에 보냄(PNG 헤더의 너비·높이로 확인)
    const sizes = await worker.evaluate(async () => {
      const out = [];
      for (const [w, h] of [[300, 200], [100, 50], [900, 320]]) {
        const canvas = new OffscreenCanvas(w, h);
        canvas.getContext('2d');
        const b64 = await prepareImage(await canvas.convertToBlob({ type: 'image/png' }));
        const b = Uint8Array.from(atob(b64.slice(0, 64)), (c) => c.charCodeAt(0));
        out.push([(b[16] << 24) + (b[17] << 16) + (b[18] << 8) + b[19], (b[20] << 24) + (b[21] << 16) + (b[22] << 8) + b[23]].join('x'));
      }
      return out.join(' ');
    });
    record('작은 이미지는 키워서 OCR(300x200→1200x800, 100x50→400x200), 큰 이미지는 그대로', sizes === '1200x800 400x200 900x320', sizes);
  }
  {
    // 투명 PNG: host로 가는 PNG가 불투명(알파 없음)인지 + 실제 복사
    const header = await worker.evaluate(async (src) => {
      const blob = await (await fetch(src)).blob();
      const b64 = await prepareImage(blob);
      const bytes = Uint8Array.from(atob(b64.slice(0, 64)), (c) => c.charCodeAt(0));
      return { signature: Array.from(bytes.slice(1, 4)).map((c) => String.fromCharCode(c)).join(''), colorType: bytes[25] };
    }, `${IMG_ORIGIN}/ko-transparent.png`);
    record('투명 PNG → host에는 알파 없는 PNG(색 형식 2=RGB)로 보냄', header.signature === 'PNG' && header.colorType === 2, JSON.stringify(header));
    const page = await openPage('transparent');
    if (await recognized(page, '투명 배경 PNG')) {
      checkCopy('투명 배경 PNG: 여러 줄 드래그 → Cmd+C', await dragCopy(page, ...MULTI), TWO_LINES);
    }
    await page.close();
  }
  {
    // 쿠키가 있어야 보이는 이미지: 확장은 쿠키 없이 가져오므로 실패 → 화면 캡처로 대체
    const before = await stats();
    const page = await openPage('auth');
    if (await recognized(page, '인증(쿠키) 필요한 이미지')) {
      const after = await stats();
      record('인증 이미지: 쿠키 없는 fetch 실패 → 화면 캡처 경로로 인식', after.capture === before.capture + 1 && after.url === before.url, JSON.stringify({ before, after }));
      checkCopy('인증 이미지: 여러 줄 드래그 → Cmd+C', await dragCopy(page, ...MULTI), TWO_LINES);
    }
    await page.close();
  }
  {
    const before = await stats();
    const page = await openPage('blob');
    if (await recognized(page, 'blob: 이미지')) {
      const after = await stats();
      record('blob: 이미지: 화면 캡처(captureVisibleTab) 경로로 인식', after.capture === before.capture + 1, JSON.stringify({ before, after }));
      checkCopy('blob: 이미지: 여러 줄 드래그 → Cmd+C', await dragCopy(page, ...MULTI), TWO_LINES);
    }
    await page.close();
  }
  {
    const before = await stats();
    const page = await openPage('blobiframe');
    const ms = await hoverAndRecognize(page, 4000);
    const after = await stats();
    record('iframe이 겹친 영역은 화면 캡처하지 않음', ms < 0 && after.capture === before.capture, JSON.stringify({ layer: ms >= 0, before, after }));
    await page.close();
  }
  for (const [name, label] of [['hijack', '바로'], ['hijacklate', '준비된 뒤']]) {
    // 페이지가 글자층 프레임을 다른 곳으로 이동시키면 글자층 없이 끝내고(fail closed) 안내
    const page = await openPage(name);
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(p.x + 200, p.y + 300);
    await page.mouse.move(p.x, p.y, { steps: 30 });
    await page.waitForTimeout(8000);
    const state = await page.evaluate(() => ({
      frames: document.querySelectorAll('#__itx_root iframe').length,
      toast: (document.getElementById('__itx_toast') || {}).textContent || '',
    }));
    record(`[fail closed] 페이지가 글자층 프레임을 ${label} 다른 곳으로 이동 → 글자층 제거·안내`,
      state.frames === 0 && state.toast.includes('글자층을 띄울 수 없습니다'), JSON.stringify(state));
    await page.close();
  }
  {
    // (a) 글자층 프레임을 이동시킨 직후(아직 load 전) 그 자리를 캡처하게 해도 외부 문서 내용을 인식하지 않음
    const page = await openPage('framecap');
    const okLayer = await recognized(page, '[보안] framecap 준비(글자층)');
    await worker.evaluate(() => { recentTexts.length = 0; });
    const before = await stats();
    await page.evaluate(() => window.attack());
    await page.waitForTimeout(800);
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(p.x + 5, p.y + 200);
    await page.mouse.move(p.x, p.y, { steps: 20 });
    await page.waitForTimeout(5000);
    const after = await stats();
    const text = await worker.evaluate(() => recentTexts.join('\n'));
    record('[보안] 글자층 프레임을 이동시킨 직후 그 자리를 캡처하게 해도 외부 문서 내용을 인식하지 않음',
      okLayer && !text.includes('SECRET'), JSON.stringify({ before, after, secret: text.includes('SECRET') }));
    await page.close();
  }
  {
    // (b) 캡처 전 검사와 재검사 사이에 iframe을 넣었다 빼도 결과를 버림 (시험용으로 서비스 워커의 캡처를 붙잡아 둠)
    await worker.evaluate(() => {
      const orig = chrome.tabs.captureVisibleTab.bind(chrome.tabs);
      globalThis.__capHold = { waiting: false, release: null };
      chrome.tabs.captureVisibleTab = (...args) => new Promise((resolve, reject) => {
        globalThis.__capHold.waiting = true;
        globalThis.__capHold.release = () => orig(...args).then(resolve, reject);
      });
      globalThis.__capRestore = () => { chrome.tabs.captureVisibleTab = orig; };
    });
    const before = await stats();
    const page = await openPage('between');
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(p.x + 200, p.y + 300);
    await page.mouse.move(p.x, p.y, { steps: 30 });
    let waited = false;
    for (let i = 0; i < 100 && !waited; i++) {
      waited = await worker.evaluate(() => globalThis.__capHold.waiting);
      if (!waited) await page.waitForTimeout(100);
    }
    if (waited) await page.evaluate(() => window.flash());
    await worker.evaluate(() => { globalThis.__capRestore(); if (globalThis.__capHold.release) globalThis.__capHold.release(); });
    await page.waitForTimeout(4000);
    const after = await stats();
    record('[보안] 캡처 전 검사와 재검사 사이에 iframe을 넣었다 빼도 결과를 버림',
      waited && after.layers === before.layers && after.discarded === before.discarded + 1, JSON.stringify({ waited, before, after }));
    await page.close();
  }
  for (const mode of ['race', 'remove']) {
    // 페이지가 글자층 프레임과 같은 주소로 자기 프레임을 띄워도 글자를 받지 못함
    const page = await context.newPage();
    await page.goto(`${PAGE_ORIGIN}/steal?${mode}`);
    await page.waitForFunction(() => { const e = document.getElementById('target'); return e && e.complete && e.naturalWidth; });
    const p = await imagePoint(page, GLYPHS.blank.x, GLYPHS.blank.y);
    await page.mouse.move(p.x + 200, p.y + 300);
    await page.mouse.move(p.x, p.y, { steps: 30 });
    await page.waitForTimeout(9000);
    const pageFrames = [];
    const ourFrames = [];
    for (const f of page.frames()) {
      if (!f.url().startsWith(`chrome-extension://${EXT_ID}/`)) continue;
      const el = await f.frameElement().catch(() => null);
      const mine = el ? await el.evaluate((n) => !!n.dataset.mine).catch(() => false) : false;
      const text = await f.evaluate(() => document.body.innerText.trim()).catch((e) => `ERR ${e.message}`);
      (mine ? pageFrames : ourFrames).push(text);
    }
    const toast = await page.evaluate(() => (document.getElementById('__itx_toast') || {}).textContent || '');
    // 경합: 진짜 글자층은 글자를 받아야 함(결속이 통째로 고장 나도 '페이지 프레임이 비어 있음'만으로 통과하지 않게)
    const ok = pageFrames.length > 0 && pageFrames.every((t) => t === '')
      && (mode === 'race' ? ourFrames.some((t) => t.includes('드래그해서')) : toast.includes('글자층을 띄울 수 없습니다'));
    record(`[보안] 페이지가 글자층 프레임 주소로 자기 프레임을 띄워도 글자를 받지 못함(${mode === 'race' ? '경합' : '진짜 프레임 제거, 안내 표시'})`,
      ok, JSON.stringify({ pageFrames, ourFrames: ourFrames.map((t) => t.slice(0, 40)), toast }));
    await page.close();
  }
  {
    // 페이지가 #__itx_root 안에 넣은 다른 출처 프레임은 '우리 프레임'으로 취급하지 않음(캡처 거부)
    const page = await openPage('spoof');
    const okLayer = await recognized(page, '[보안] spoof 준비(첫 이미지)');
    await page.waitForFunction(() => document.getElementById('b').complete && document.getElementById('b').naturalWidth);
    await page.evaluate(() => window.attack());
    await worker.evaluate(() => { recentTexts.length = 0; });
    const before = await stats();
    const r = await page.evaluate(() => document.getElementById('b').getBoundingClientRect().toJSON());
    await page.mouse.move(r.x + 850, r.y + 300 + 200);
    await page.mouse.move(r.x + 850, r.y + 300, { steps: 30 });
    await page.waitForTimeout(4000);
    const after = await stats();
    // (페이지가 넣은 프레임 자체에 SECRET이 있으므로, 여기서는 확장이 인식한 글자만 봅니다)
    const text = await worker.evaluate(() => recentTexts.join('\n'));
    record('[보안] 페이지가 글자층 컨테이너에 넣은 다른 출처 프레임이 겹치면 캡처하지 않음',
      okLayer && after.capture === before.capture && !text.includes('SECRET'), JSON.stringify({ before, after, secret: text.includes('SECRET') }));
    await page.close();
  }
  {
    // (c) loopback·사설·link-local 주소와 http(s)·data 외 주소는 서비스 워커가 가져오지 않음
    const urls = [
      `http://127.0.0.1:${IMG_PORT}/ko.png`,
      `http://localhost:${IMG_PORT}/ko.png`,
      `http://[::1]:${IMG_PORT}/ko.png`,
      'http://10.0.0.1/a.png',
      'http://172.16.5.4/a.png',
      'http://192.168.0.1/a.png',
      'http://169.254.169.254/latest/meta-data',
      'http://[fe80::1]/a.png',
      'http://[::ffff:127.0.0.1]/a.png',
      'http://[::127.0.0.1]/a.png',
      'http://[64:ff9b::7f00:1]/a.png',
      'http://[2002:7f00:1::]/a.png',
      'http://[fec0::1]/a.png',
      'http://intranet/a.png',
      'http://printer.lan/a.png',
      'http://router.home.arpa/a.png',
      'http://svc.internal/a.png',
      'http://mac.local/a.png',
      'http://2130706433/a.png',
      'file:///etc/hosts',
      'chrome://settings',
    ];
    const codes = await worker.evaluate(async (list) => {
      const out = {};
      for (const u of list) out[u] = await ocrUrl(u).then(() => 'fetched', (e) => e.code);
      return out;
    }, urls);
    record('내부망·비 http(s) 주소는 fetch 차단(→ 캡처 경로로 넘김)', Object.values(codes).every((c) => c === 'need-capture'), JSON.stringify(codes));
  }
  if (!WIN) await missingHostCase(); // Windows는 host 등록이 프로필이 아니라 레지스트리에 있어 "미설치" 상태를 만들 수 없음
} catch (e) {
  if (e.message !== 'SECURITY_ONLY') record('시험 실행 중 오류', false, String(e && e.stack || e));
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
    args: launchArgs,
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
