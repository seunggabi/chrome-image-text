// 서비스 워커: 이미지를 native host(OCR)에 보내고, 인식한 글자를 확장 출처의 글자층(layer.html)에만 넘깁니다.
//
// 보안 원칙(악의적인 페이지를 전제로 함)
// - 인식한 글자는 페이지 문서에 넣지 않습니다. 콘텐츠 스크립트에는 글자 없이 줄 상자 위치와 일회용 토큰만 주고,
//   글자는 그 토큰을 가진 같은 탭의 layer.html 프레임(확장 출처, 페이지가 읽을 수 없음)에만 한 번 넘깁니다.
// - 이미지는 쿠키 없이(credentials: 'omit'), 리디렉션 없이(redirect: 'error'), 시간·크기 제한을 두고 가져옵니다.
//   주소에 적힌 호스트 이름이 loopback·사설·link-local 등 내부망을 가리키면 가져오지 않습니다.
//   (공개 도메인이 DNS로 사설 주소에 풀리는 경우는 막지 못합니다.)
// - 가져올 수 없는 이미지(blob:, canvas, CSS 배경, 로그인해야 보이는 이미지 등)는 captureVisibleTab으로 화면의
//   그 영역을 잘라 씁니다. 캡처는 최상위 프레임 요청만, 그 탭이 여전히 활성 탭일 때만, 대기열을 거치지 않고 즉시 하며,
//   캡처 직후 콘텐츠 스크립트에 다른 프레임이 겹치지 않았는지 다시 확인해 달라졌으면 결과를 버립니다.
// - host에는 항상 흰 배경에 합성한 불투명 PNG로 다시 인코딩해 보냅니다.
// - host와는 connectNative 포트 하나를 유지하고, 끊기면 다음 요청 때 다시 연결합니다. 오래 쓰지 않으면 끊어 host를 끝냅니다.

const HOST_NAME = 'com.seunggabi.image_text';

// Chrome 공식 문서(native messaging): Chrome → host 메시지는 최대 64 MiB, host → Chrome은 최대 1 MB.
// base64는 4/3배로 커지고 JSON 포장도 붙으므로 여유를 두어 48 MiB 아래로 맞춥니다.
const MAX_BASE64_LENGTH = 48 * 1024 * 1024;
// Vision 인식에 이보다 큰 해상도는 필요 없고 시간만 오래 걸리므로 긴 변을 줄입니다(host는 8192px까지 받음).
const MAX_EDGE = 4096;
// 작은 이미지(썸네일)는 글자가 몇 px뿐이라 OCR이 놓치거나 틀리게 읽습니다. 긴 변이 SMALL_EDGE보다 작으면 키워서 보냅니다.
// 상자 좌표는 0~1 비율이라 배율과 무관합니다.
// ponytail: 엔진 구분 없는 고정 기준(긴 변 600px 미만 → 1200px, 최대 4배). 엔진마다 다르게 하려면 host가 알려 주는 platform으로 나누기.
const SMALL_EDGE = 600;
const UPSCALE_EDGE = 1200;
const MAX_UPSCALE = 4;
// 첫 요청은 Vision 모델을 불러오느라 30초 가까이 걸릴 수 있습니다.
const OCR_TIMEOUT_MS = 120000;
const PING_TIMEOUT_MS = 10000;
const FETCH_TIMEOUT_MS = 20000;
const MAX_FETCH_BYTES = 50 * 1024 * 1024;
const HOST_IDLE_MS = 5 * 60 * 1000;
const MAX_CONCURRENT = 2;
const CACHE_LIMIT = 200;
const TOKEN_TTL_MS = 60000;
// 상자 방식 복사 토큰의 수명: 마지막으로 쓴(만든·복사한) 뒤 이만큼 쓰지 않으면 지웁니다. 글자층 토큰(TOKEN_TTL_MS)은
// 만들자마자 한 번 쓰고 끝나지만, 상자 방식은 마우스를 올린 뒤 읽고 고르고 복사하기까지 수 분이 걸릴 수 있어 더 깁니다.
// 도우미 연결을 끊는 시간(HOST_IDLE_MS)과 같게 둡니다. 그보다 길게 두어도 쉬는 서비스 워커는 브라우저가 끝낼 수 있어
// 메모리의 토큰이 지켜진다고 볼 수 없습니다.
const BOX_TOKEN_IDLE_MS = HOST_IDLE_MS;

// 시험·진단용 기록. 확장 안에만 있으며 페이지에서는 읽을 수 없습니다.
const stats = { url: 0, capture: 0, layers: 0, discarded: 0 };
const recentTexts = []; // 최근 인식 결과 글자(최대 20개, 메모리에만)

class OcrError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// native host 연결

let port = null;
let nextId = 1;
const pending = new Map();
let idleTimer = 0;

function errorCodeFor(message) {
  if (/not found/i.test(message)) return 'host-missing';
  if (/forbidden/i.test(message)) return 'host-forbidden';
  return 'host-disconnected';
}

function scheduleIdleDisconnect() {
  clearTimeout(idleTimer);
  if (pending.size) return;
  idleTimer = setTimeout(() => {
    if (port && !pending.size) {
      port.disconnect(); // host는 stdin이 닫히면 끝납니다
      port = null;
    }
  }, HOST_IDLE_MS);
}

function connect() {
  const p = chrome.runtime.connectNative(HOST_NAME);
  p.onMessage.addListener((msg) => {
    const entry = pending.get(msg && msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) entry.reject(new OcrError(msg.error, 'host-error'));
    else entry.resolve(msg);
    scheduleIdleDisconnect();
  });
  p.onDisconnect.addListener(() => {
    const message = (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'native host 연결이 끊겼습니다';
    if (port === p) port = null;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new OcrError(message, errorCodeFor(message)));
    }
    pending.clear();
  });
  return p;
}

function callHost(message, timeoutMs) {
  clearTimeout(idleTimer);
  if (!port) port = connect();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      scheduleIdleDisconnect();
      reject(new OcrError('native host 응답 시간 초과', 'timeout'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      port.postMessage({ ...message, id });
    } catch (e) {
      pending.delete(id);
      clearTimeout(timer);
      port = null;
      reject(new OcrError(String(e && e.message || e), 'host-disconnected'));
    }
  });
}

// ---------------------------------------------------------------------------
// 동시 실행 제한(주소로 가져오는 이미지에만 적용. 화면 캡처는 즉시 실행)

let running = 0;
const queue = [];

function limited(task) {
  return new Promise((resolve, reject) => {
    queue.push({ task, resolve, reject });
    pump();
  });
}

function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const { task, resolve, reject } = queue.shift();
    running++;
    task().then(resolve, reject).finally(() => {
      running--;
      pump();
    });
  }
}

// ---------------------------------------------------------------------------
// 이미지 준비

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function blobToBase64(blob) {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

async function encodePng(bitmap, scale) {
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  // 알파 없는 캔버스에 흰 배경을 깔고 그려 불투명 PNG를 만듭니다
  // (투명 부분을 검게 처리하는 OCR 엔진에서 검은 글자가 사라지지 않도록).
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.convertToBlob({ type: 'image/png' });
}

const MAX_DECODE_EDGE = 20000;
const MAX_DECODE_PIXELS = 60_000_000; // RGBA 약 240 MB

function tooLarge(w, h) {
  return w > MAX_DECODE_EDGE || h > MAX_DECODE_EDGE || w * h > MAX_DECODE_PIXELS;
}

/** PNG·GIF·JPEG·WebP 헤더에서 크기를 읽습니다. 모르면 null. */
function imageSize(b) {
  const u16be = (i) => (b[i] << 8) | b[i + 1];
  const u16le = (i) => b[i] | (b[i + 1] << 8);
  const u32be = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { width: u32be(16), height: u32be(20) };
  }
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    return { width: u16le(6), height: u16le(8) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      // SOF0~SOF15 (DHT·JPG·DAC 제외)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: u16be(i + 7), height: u16be(i + 5) };
      }
      i += 2 + u16be(i + 2);
    }
    return null;
  }
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === 'VP8X') return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (chunk === 'VP8 ') return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

/** host로 보낼 base64 PNG를 만듭니다. 브라우저가 디코드한 픽셀을 항상 PNG로 다시 인코딩하고, 너무 크면 줄입니다. */
async function prepareImage(blob) {
  if (/svg/i.test(blob.type)) throw new OcrError('SVG는 화면 캡처로 처리합니다', 'need-capture');
  // 디코드 전에 헤더의 크기로 초대형 이미지를 거릅니다(메모리 보호). 형식을 모르면 디코드 직후 확인합니다.
  const size = imageSize(new Uint8Array(await blob.arrayBuffer()));
  if (size && tooLarge(size.width, size.height)) throw new OcrError('이미지가 너무 큽니다', 'too-large');
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (e) {
    throw new OcrError('이미지를 디코딩하지 못했습니다', 'need-capture');
  }
  try {
    if (tooLarge(bitmap.width, bitmap.height)) throw new OcrError('이미지가 너무 큽니다', 'too-large');
    const edge = Math.max(bitmap.width, bitmap.height);
    let scale = edge < SMALL_EDGE ? Math.min(MAX_UPSCALE, UPSCALE_EDGE / edge) : Math.min(1, MAX_EDGE / edge);
    for (;;) {
      const png = await encodePng(bitmap, scale);
      if (png.size * 4 / 3 <= MAX_BASE64_LENGTH) return blobToBase64(png);
      scale *= 0.7;
    }
  } finally {
    bitmap.close();
  }
}

/** 위→아래, 같은 줄 높이면 왼→오른쪽 순서로 정렬하고 형식을 정리합니다. */
function orderLines(lines) {
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const sorted = (Array.isArray(lines) ? lines : [])
    .filter((l) => l && typeof l.text === 'string' && l.text.trim() && l.w > 0 && l.h > 0)
    .map((l) => ({
      text: l.text,
      x: num(l.x), y: num(l.y), w: num(l.w), h: num(l.h),
      words: Array.isArray(l.words)
        ? l.words.filter((w) => w && typeof w.text === 'string').map((w) => ({ text: w.text, x: num(w.x), y: num(w.y), w: num(w.w), h: num(w.h) }))
        : undefined,
    }))
    .sort((a, b) => a.y - b.y);
  const rows = [];
  for (const line of sorted) {
    const center = line.y + line.h / 2;
    const row = rows[rows.length - 1];
    if (row && Math.abs(center - row.center) < Math.min(row.h, line.h) / 2) row.items.push(line);
    else rows.push({ center, h: line.h, items: [line] });
  }
  return rows.flatMap((r) => r.items.sort((a, b) => a.x - b.x));
}

async function ocrBlob(blob) {
  const raw = await callHost({ image: await prepareImage(blob) }, OCR_TIMEOUT_MS);
  const lines = orderLines(raw.lines);
  recentTexts.push(lines.map((l) => l.text).join('\n'));
  while (recentTexts.length > 20) recentTexts.shift();
  return { lines };
}

// ---------------------------------------------------------------------------
// 주소 검사

function parseIPv4(h) {
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  return m ? m.slice(1).map(Number) : null;
}

/** IPv6 문자열 → 16바이트 배열(못 읽으면 null). URL 파서가 정규화한 형태를 받습니다. */
function parseIPv6(h) {
  let s = h;
  let tail = [];
  const v4 = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const b = parseIPv4(v4[2]);
    if (!b) return null;
    tail = [(b[0] << 8) | b[1], (b[2] << 8) | b[3]];
    s = v4[1].endsWith('::') ? v4[1] : v4[1].slice(0, -1);
  }
  const parts = s.split('::');
  if (parts.length > 2) return null;
  const parse = (part) => (part ? part.split(':').map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN)) : []);
  const a = parse(parts[0]);
  let groups;
  if (parts.length === 2) {
    const b = [...parse(parts[1]), ...tail];
    const fill = 8 - a.length - b.length;
    if (fill < 0) return null;
    groups = [...a, ...new Array(fill).fill(0), ...b];
  } else {
    groups = [...a, ...tail];
  }
  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;
  return groups.flatMap((g) => [g >> 8, g & 0xff]);
}

function isInternalIPv4([a, b]) {
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

function isInternalIPv6(bytes) {
  const zero = (from, to) => bytes.slice(from, to).every((x) => x === 0);
  if (zero(0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) return isInternalIPv4(bytes.slice(12)); // ::ffff:a.b.c.d
  if (zero(0, 12)) return true; // ::, ::1, IPv4 호환 ::a.b.c.d
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) return true; // 64:ff9b::/96 (NAT64)
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return true; // 2002::/16 (6to4)
  if ((bytes[0] & 0xfe) === 0xfc) return true; // fc00::/7 (고유 로컬)
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 (link-local)
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true; // fec0::/10 (site-local, 폐기됨)
  if (bytes[0] === 0xff) return true; // 멀티캐스트
  return false;
}

/** 주소에 적힌 호스트 이름이 내부망(loopback·사설·link-local·로컬 이름 등)을 가리키는지. */
function isInternalHost(hostname) {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (h.includes(':')) {
    const bytes = parseIPv6(h);
    return !bytes || isInternalIPv6(bytes);
  }
  const v4 = parseIPv4(h);
  if (v4) return isInternalIPv4(v4);
  if (!h.includes('.')) return true; // 점 없는 이름(사내 이름 등)
  return /(^|\.)(localhost|localdomain|local|lan|internal|intranet|home\.arpa|home|corp|private)$/.test(h);
}

/** 서비스 워커가 직접 가져와도 되는 주소인지. 안 되면 화면 캡처로 처리합니다. */
function checkFetchable(src) {
  let url;
  try {
    url = new URL(src);
  } catch (e) {
    throw new OcrError('잘못된 이미지 주소', 'need-capture');
  }
  if (url.protocol === 'data:') return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new OcrError('가져올 수 없는 주소 형식', 'need-capture');
  if (isInternalHost(url.hostname)) throw new OcrError('내부망 주소는 가져오지 않습니다', 'need-capture');
}

/** 시간·크기 제한을 두고 쿠키 없이 가져옵니다. 리디렉션은 따라가지 않습니다(목적지를 확인할 수 없으므로). */
async function fetchImage(src) {
  let response;
  try {
    response = await fetch(src, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    throw new OcrError('이미지를 가져오지 못했습니다', 'need-capture');
  }
  if (!response.ok) throw new OcrError(`이미지를 가져오지 못했습니다 (HTTP ${response.status})`, 'need-capture');
  const declared = Number(response.headers.get('content-length'));
  if (declared > MAX_FETCH_BYTES) throw new OcrError('이미지가 너무 큽니다', 'need-capture');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_FETCH_BYTES) {
        reader.cancel().catch(() => {});
        throw new OcrError('이미지가 너무 큽니다', 'need-capture');
      }
      chunks.push(value);
    }
  } catch (e) {
    throw e instanceof OcrError ? e : new OcrError('이미지를 가져오지 못했습니다', 'need-capture');
  }
  return new Blob(chunks, { type: response.headers.get('content-type') || '' });
}

// ---------------------------------------------------------------------------
// 주소별 결과 캐시(긴 data: 주소는 해시로)

const cache = new Map();

async function cacheKey(src) {
  if (src.length <= 2048) return src;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src));
  return `sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function cached(key, make) {
  if (cache.has(key)) {
    const value = cache.get(key);
    cache.delete(key);
    cache.set(key, value); // 최근 사용으로 이동
    return value;
  }
  const promise = make();
  cache.set(key, promise);
  promise.catch(() => cache.delete(key)); // 실패는 캐시하지 않음
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return promise;
}

async function ocrUrl(src) {
  checkFetchable(src);
  return cached(await cacheKey(src), () => limited(async () => {
    const result = await ocrBlob(await fetchImage(src));
    stats.url++;
    return result;
  }));
}

// ---------------------------------------------------------------------------
// 화면 캡처

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch (e) {
    return null;
  }
}

/** 보이는 탭 화면에서 rect(CSS px, 뷰포트 기준) 영역을 잘라 OCR 합니다. 대기열을 거치지 않고 즉시 캡처합니다. */
async function ocrCapture(sender, rect, viewportWidth, checkId) {
  // 최상위 프레임의 요청만, 그리고 캡처 직전에 그 탭이 여전히 같은 창의 활성 탭이고 같은 출처인지 확인합니다.
  const tab = sender.tab;
  if (!tab || sender.frameId !== 0) throw new OcrError('최상위 프레임에서만 캡처합니다', 'capture-failed');
  const current = await chrome.tabs.get(tab.id).catch(() => null);
  if (!current || !current.active || current.windowId !== tab.windowId || originOf(current.url) !== originOf(sender.url)) {
    throw new OcrError('탭이 바뀌어 캡처하지 않습니다', 'capture-failed');
  }
  const win = await chrome.windows.get(tab.windowId).catch(() => null);
  if (win && win.state === 'minimized') throw new OcrError('창이 최소화되어 있습니다', 'capture-failed');
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    throw new OcrError(`화면을 캡처하지 못했습니다: ${e.message || e}`, 'capture-failed');
  }
  // 캡처 직후에도 그 탭이 여전히 같은 창의 활성 탭이고 같은 출처인지 다시 확인합니다.
  const after = await chrome.tabs.get(tab.id).catch(() => null);
  if (!after || !after.active || after.windowId !== tab.windowId || originOf(after.url) !== originOf(sender.url)) {
    stats.discarded++;
    throw new OcrError('캡처하는 동안 탭이 바뀌어 결과를 버렸습니다', 'capture-failed');
  }
  // 캡처 직후, 그 사이 다른 프레임이 겹치거나 요소가 움직이지 않았는지 콘텐츠 스크립트에 다시 확인합니다.
  const recheck = await chrome.tabs.sendMessage(tab.id, { type: 'itx-recheck', id: checkId }, { frameId: 0 }).catch(() => null);
  if (!recheck || recheck.ok !== true) {
    stats.discarded++;
    throw new OcrError('캡처하는 동안 화면이 바뀌어 결과를 버렸습니다', 'capture-failed');
  }
  const shot = await createImageBitmap(await (await fetch(dataUrl)).blob());
  let blob;
  try {
    const scale = shot.width / viewportWidth;
    const sx = Math.max(0, Math.round(rect.left * scale));
    const sy = Math.max(0, Math.round(rect.top * scale));
    const sw = Math.min(shot.width - sx, Math.round(rect.width * scale));
    const sh = Math.min(shot.height - sy, Math.round(rect.height * scale));
    if (sw < 4 || sh < 4) throw new OcrError('캡처 영역이 너무 작습니다', 'capture-failed');
    const canvas = new OffscreenCanvas(sw, sh);
    canvas.getContext('2d').drawImage(shot, sx, sy, sw, sh, 0, 0, sw, sh);
    blob = await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    shot.close();
  }
  const result = await ocrBlob(blob);
  stats.capture++;
  return result;
}

// ---------------------------------------------------------------------------
// 글자층 토큰: 글자는 같은 탭의 layer.html 프레임이 토큰으로 한 번만 받아 갑니다.

const tokens = new Map();
const LAYER_URL = chrome.runtime.getURL('layer.html');

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function tokenExpired(v, now = Date.now()) {
  return v.boxMode ? now - v.lastUsed > BOX_TOKEN_IDLE_MS : now - v.created > TOKEN_TTL_MS;
}

function sweepTokens() {
  const now = Date.now();
  for (const [k, v] of tokens) if (tokenExpired(v, now)) tokens.delete(k);
}

function issueToken(tabId, result) {
  const now = Date.now();
  sweepTokens();
  const token = randomToken();
  tokens.set(token, { tabId, lines: result.lines, created: now });
  return token;
}

/**
 * 상자 방식의 선택 단위: host가 준 실제 단어 상자가 있으면 그것, 없으면 줄 전체 하나.
 * 글자 수 비율로 단어 상자를 만들어 내보내면 페이지가 상자 크기로 단어 수·길이를 추정할 수 있으므로 만들지 않습니다.
 * publicResult(상자)와 rangeText(글자)가 같은 규칙을 써야 번호가 맞습니다.
 */
function unitsOfLine(line) {
  if (Array.isArray(line.words) && line.words.length) return line.words;
  return [{ text: line.text, x: line.x, y: line.y, w: line.w, h: line.h }];
}

/** 콘텐츠 스크립트에 주는 값: 글자 없이 줄·단어 상자 위치(clip-path·상자 방식 선택용)와 토큰. */
function publicResult(tabId, result) {
  if (!result.lines.length) return { boxes: [], words: [], token: null };
  return {
    boxes: result.lines.map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.h })),
    words: result.lines.map((l) => unitsOfLine(l).map((w) => ({ x: w.x, y: w.y, w: w.w, h: w.h }))),
    token: issueToken(tabId, result),
  };
}

const MAX_BOX_TOKENS = 100;

/** 상자 방식 글자층: 토큰을 그 탭의 복사용으로 남겨 둡니다(글자는 내보내지 않음). */
function keepForBoxMode(token, tabId) {
  const entry = typeof token === 'string' ? tokens.get(token) : null;
  if (!entry || entry.tabId !== tabId || entry.boxMode || Date.now() - entry.created > TOKEN_TTL_MS) return false;
  entry.boxMode = true;
  entry.lastUsed = Date.now();
  const kept = [...tokens].filter(([, v]) => v.boxMode);
  for (const [k] of kept.slice(0, Math.max(0, kept.length - MAX_BOX_TOKENS))) tokens.delete(k);
  stats.layers++;
  return true;
}

/** 상자 방식 선택 범위([줄, 단어] ~ [줄, 단어])의 글자. */
function rangeText(lines, from, to) {
  const ok = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isInteger);
  if (!ok(from) || !ok(to) || from[0] < 0 || to[0] >= lines.length || from[0] > to[0]) return null;
  const out = [];
  for (let li = from[0]; li <= to[0]; li++) {
    const words = unitsOfLine(lines[li]).map((w) => w.text);
    const a = li === from[0] ? from[1] : 0;
    const b = li === to[0] ? to[1] : words.length - 1;
    if (a < 0 || b >= words.length || a > b) return null;
    out.push(words.slice(a, b + 1).join(' '));
  }
  return out.join('\n');
}

/** 클립보드에 씁니다. 서비스 워커에는 클립보드 API가 없어 offscreen 문서를 거칩니다. */
async function writeClipboard(text) {
  const url = chrome.runtime.getURL('offscreen.html');
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (!existing.length) {
    await chrome.offscreen.createDocument({ url, reasons: ['CLIPBOARD'], justification: '사용자가 선택한 이미지 속 글자를 복사' });
  }
  const res = await chrome.runtime.sendMessage({ type: 'offscreen-copy', text });
  if (!res || !res.ok) throw new Error('클립보드에 쓰지 못했습니다');
}

function takeToken(token, tabId) {
  const entry = typeof token === 'string' ? tokens.get(token) : null;
  if (!entry) return null;
  // 같은 탭에서만, 한 번만, 유효 시간 안에만
  if (tabId !== entry.tabId) return null;
  tokens.delete(token);
  if (Date.now() - entry.created > TOKEN_TTL_MS) return null;
  stats.layers++;
  return entry.lines;
}

/**
 * 글자층 프레임의 인사(hello)와 콘텐츠 스크립트의 묶기(bind)를 nonce로 맞춥니다. 둘 다 오면 같은 탭인지, 토큰이 그 탭 것인지
 * 확인하고 인사를 보낸 그 프레임에만 글자로 답합니다. 한쪽만 오면 LAYER_MEET_MS 뒤 실패로 답합니다.
 */
const meets = new Map();
const LAYER_MEET_MS = 10000;

function layerMeet(nonce, kind, part) {
  let m = meets.get(nonce);
  if (!m) {
    m = {};
    m.timer = setTimeout(() => {
      meets.delete(nonce);
      if (m.hello) m.hello.respond({ ok: false });
      if (m.bind) m.bind.respond({ ok: false });
    }, LAYER_MEET_MS);
    meets.set(nonce, m);
  }
  if (m[kind]) {
    // 같은 nonce로 같은 쪽이 두 번 오면 이 nonce의 대기 중인 요청을 모두 거부하고 버립니다.
    clearTimeout(m.timer);
    meets.delete(nonce);
    for (const p of [m.hello, m.bind, part]) if (p) p.respond({ ok: false });
    return;
  }
  m[kind] = part;
  if (!m.hello || !m.bind) return;
  clearTimeout(m.timer);
  meets.delete(nonce);
  const lines = m.hello.tabId === m.bind.tabId ? takeToken(m.bind.token, m.bind.tabId) : null;
  m.hello.respond(lines ? { ok: true, lines } : { ok: false });
  m.bind.respond({ ok: !!lines });
}

// ---------------------------------------------------------------------------
// 상태 확인 · 사이트별 켜기/끄기

async function hostStatus() {
  const { os } = await chrome.runtime.getPlatformInfo();
  try {
    const pong = await callHost({ ping: true }, PING_TIMEOUT_MS);
    scheduleIdleDisconnect();
    return { ok: true, os, version: pong.version, platform: pong.platform, ocrLanguage: pong.ocrLanguage };
  } catch (e) {
    return { ok: false, os, error: e.message, code: e.code };
  }
}

function siteOf(url) {
  try {
    const u = new URL(url);
    return u.hostname || u.protocol;
  } catch (e) {
    return null;
  }
}

async function disabledSites() {
  const { disabledSites: list } = await chrome.storage.local.get('disabledSites');
  return Array.isArray(list) ? list : [];
}

async function updateBadge(tabId, url) {
  const site = siteOf(url);
  if (!site) return;
  const off = (await disabledSites()).includes(site);
  await chrome.action.setBadgeText({ tabId, text: off ? 'OFF' : '' });
  await chrome.action.setTitle({
    tabId,
    title: off ? `Image Text: ${site}에서 꺼짐 (클릭해서 켜기)` : `Image Text: ${site}에서 켜짐 (클릭해서 끄기)`,
  });
}

chrome.action.onClicked.addListener(async (tab) => {
  const status = await hostStatus();
  if (!status.ok && (status.code === 'host-missing' || status.code === 'host-forbidden')) {
    chrome.runtime.openOptionsPage();
    return;
  }
  const site = siteOf(tab.url);
  if (!site) return;
  const list = await disabledSites();
  const next = list.includes(site) ? list.filter((s) => s !== site) : [...list, site];
  await chrome.storage.local.set({ disabledSites: next });
  await updateBadge(tab.id, tab.url);
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab && tab.url) updateBadge(tabId, tab.url);
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url || info.status === 'complete') updateBadge(tabId, tab.url || '');
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== 'install') return;
  const status = await hostStatus();
  if (!status.ok && (status.code === 'host-missing' || status.code === 'host-forbidden')) chrome.runtime.openOptionsPage();
});

// ---------------------------------------------------------------------------
// 메시지

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'layer-hello') {
    // 확장 글자층 프레임의 인사: 묶일 때까지(또는 시간 초과) 답을 미룹니다.
    if (typeof msg.nonce !== 'string' || !sender.tab || !sender.url || !sender.url.startsWith(LAYER_URL)) {
      sendResponse({ ok: false });
      return false;
    }
    layerMeet(msg.nonce, 'hello', { tabId: sender.tab.id, respond: sendResponse });
    return true;
  }
  if (msg.type === 'layer-fallback' || msg.type === 'copy-range' || msg.type === 'layer-release') {
    const EXT_ORIGIN = new URL(LAYER_URL).origin;
    const senderOrigin = sender.origin || originOf(sender.url);
    const fromContentScript = sender.id === chrome.runtime.id && !!sender.tab && typeof senderOrigin === 'string'
      && senderOrigin !== EXT_ORIGIN && !senderOrigin.startsWith('chrome-extension:');
    if (!fromContentScript || typeof msg.token !== 'string') {
      sendResponse({ ok: false });
      return false;
    }
    sweepTokens();
    if (msg.type === 'layer-fallback') {
      sendResponse({ ok: keepForBoxMode(msg.token, sender.tab.id) });
      return false;
    }
    const entry = tokens.get(msg.token);
    const mine = !!entry && entry.boxMode && entry.tabId === sender.tab.id;
    if (msg.type === 'layer-release') {
      // 콘텐츠 스크립트가 상자 방식 entry를 없앰 → 토큰도 지움
      if (mine) tokens.delete(msg.token);
      sendResponse({ ok: mine });
      return false;
    }
    const text = mine ? rangeText(entry.lines, msg.from, msg.to) : null;
    if (!text) {
      sendResponse({ ok: false });
      return false;
    }
    entry.lastUsed = Date.now();
    writeClipboard(text).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'layer-bind') {
    // 콘텐츠 스크립트가 자기가 만든 프레임의 nonce와 토큰을 묶음. 허용 목록: 이 확장의 콘텐츠 스크립트(탭 안, 웹 출처)만.
    const EXT_ORIGIN = new URL(LAYER_URL).origin;
    const senderOrigin = sender.origin || originOf(sender.url);
    const fromContentScript = sender.id === chrome.runtime.id && !!sender.tab && typeof senderOrigin === 'string'
      && senderOrigin !== EXT_ORIGIN && !senderOrigin.startsWith('chrome-extension:');
    if (typeof msg.nonce !== 'string' || typeof msg.token !== 'string' || !fromContentScript) {
      sendResponse({ ok: false });
      return false;
    }
    layerMeet(msg.nonce, 'bind', { tabId: sender.tab.id, token: msg.token, respond: sendResponse });
    return true;
  }
  if (msg.type === 'open-options') {
    chrome.runtime.openOptionsPage();
    return false;
  }

  let work;
  const tabId = sender.tab && sender.tab.id;
  const validRect = msg.rect && ['left', 'top', 'width', 'height'].every((k) => Number.isFinite(msg.rect[k]));
  if (msg.type === 'ocr-url' && typeof msg.src === 'string' && tabId !== undefined) {
    work = ocrUrl(msg.src).then((r) => publicResult(tabId, r));
  } else if (msg.type === 'ocr-capture' && tabId !== undefined && validRect && Number.isFinite(msg.viewportWidth) && msg.viewportWidth > 0
    && typeof msg.checkId === 'string') {
    work = ocrCapture(sender, msg.rect, msg.viewportWidth, msg.checkId).then((r) => publicResult(tabId, r));
  } else if (msg.type === 'status') {
    work = hostStatus();
  } else {
    return false;
  }

  work.then(
    (result) => sendResponse(msg.type === 'status' ? result : { ok: true, result }),
    async (e) => {
      const { os } = await chrome.runtime.getPlatformInfo();
      sendResponse({ ok: false, error: e.message, code: e.code || 'error', os });
    },
  );
  return true;
});
