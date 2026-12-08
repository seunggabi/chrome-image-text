// 서비스 워커: 이미지 바이트를 가져와 native host(OCR)에 보내고 결과를 콘텐츠 스크립트에 돌려줍니다.
// - 콘텐츠 스크립트의 canvas는 교차 출처 이미지에서 오염되므로, 이미지는 여기서 <all_urls> 권한으로 fetch 합니다.
//   보안: 악의적인 페이지가 임의 주소를 요청할 수 있다고 가정합니다. 그래서 쿠키 없이(credentials: 'omit')
//   http(s)·data: 주소만 가져오고, loopback·사설·link-local 주소는 가져오지 않습니다.
// - fetch할 수 없는 경우(blob:, canvas, CSS 배경, 인증이 필요한 이미지 등)는 captureVisibleTab으로
//   화면의 해당 영역을 잘라 씁니다. 캡처는 최상위 프레임이 요청했고 그 탭이 여전히 활성 탭일 때만 합니다.
// - host에는 항상 PNG로 다시 인코딩해서 보냅니다(host가 공격자가 만든 원본 바이트를 직접 디코드하지 않게).
// - host와는 connectNative 포트 하나를 계속 유지하고, 끊기면 다음 요청 때 다시 연결합니다.

const HOST_NAME = 'com.seunggabi.image_text';

// Chrome 공식 문서(native messaging): Chrome → host 메시지는 최대 64 MiB, host → Chrome은 최대 1 MB.
// base64는 4/3배로 커지고 JSON 포장도 붙으므로 여유를 두어 48 MiB 아래로 맞춥니다.
const MAX_BASE64_LENGTH = 48 * 1024 * 1024;
// Vision 인식에 이보다 큰 해상도는 필요 없고 시간만 오래 걸리므로 긴 변을 줄입니다(host는 8192px까지 받음).
const MAX_EDGE = 4096;
// 첫 요청은 Vision 모델을 불러오느라 30초 가까이 걸릴 수 있습니다.
const OCR_TIMEOUT_MS = 120000;
const PING_TIMEOUT_MS = 10000;
const MAX_CONCURRENT = 2;
const CACHE_LIMIT = 200;

// 시험·진단용 성공 횟수(어느 경로로 인식했는지). 페이지에서는 읽을 수 없습니다.
const stats = { url: 0, capture: 0 };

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

function errorCodeFor(message) {
  if (/not found/i.test(message)) return 'host-missing';
  if (/forbidden/i.test(message)) return 'host-forbidden';
  return 'host-disconnected';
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
  if (!port) port = connect();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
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
// 동시 실행 제한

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

/** host로 보낼 base64 PNG를 만듭니다. 브라우저가 디코드한 픽셀을 항상 PNG로 다시 인코딩하고, 너무 크면 줄입니다. */
async function prepareImage(blob) {
  if (/svg/i.test(blob.type)) throw new OcrError('SVG는 화면 캡처로 처리합니다', 'need-capture');
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (e) {
    throw new OcrError('이미지를 디코딩하지 못했습니다', 'need-capture');
  }
  try {
    let scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    for (;;) {
      const png = await encodePng(bitmap, scale);
      if (png.size * 4 / 3 <= MAX_BASE64_LENGTH) return blobToBase64(png);
      scale *= 0.7;
    }
  } finally {
    bitmap.close();
  }
}

async function ocrBlob(blob) {
  return callHost({ image: await prepareImage(blob) }, OCR_TIMEOUT_MS);
}

/** loopback·사설·link-local 등 내부망 주소인지(호스트 이름이 IP 문자열이거나 localhost인 경우). */
function isInternalHost(hostname) {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '') return true;
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (h.includes(':')) {
    // IPv6: ::, ::1, fc00::/7(고유 로컬), fe80::/10(link-local), ::ffff:IPv4(매핑 주소)
    if (h === '::' || h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:')) return true;
  }
  return false;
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

function clean(result) {
  return { width: result.width, height: result.height, lines: Array.isArray(result.lines) ? result.lines : [] };
}

// ---------------------------------------------------------------------------
// src별 결과 캐시

const cache = new Map();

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

function ocrUrl(src) {
  try {
    checkFetchable(src);
  } catch (e) {
    return Promise.reject(e);
  }
  return cached(src, () => limited(async () => {
    let response;
    try {
      // 쿠키·인증 정보 없이 가져옵니다. 인증이 필요한 이미지는 실패하고 화면 캡처로 처리됩니다.
      response = await fetch(src, { credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer' });
    } catch (e) {
      throw new OcrError('이미지를 가져오지 못했습니다', 'need-capture');
    }
    if (!response.ok) throw new OcrError(`이미지를 가져오지 못했습니다 (HTTP ${response.status})`, 'need-capture');
    // 리디렉션 끝 주소도 같은 규칙으로 확인합니다.
    if (response.url) checkFetchable(response.url);
    const result = clean(await ocrBlob(await response.blob()));
    stats.url++;
    return result;
  }));
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch (e) {
    return null;
  }
}

/** 보이는 탭 화면에서 rect(CSS px, 뷰포트 기준) 영역을 잘라 OCR 합니다. */
function ocrCapture(sender, rect, viewportWidth) {
  return limited(async () => {
    // 최상위 프레임의 요청만, 그리고 캡처 직전에 그 탭이 여전히 같은 창의 활성 탭이고 같은 출처인지 확인합니다
    // (다른 탭·다른 사이트의 화면을 캡처하지 않기 위해).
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
    const shot = await createImageBitmap(await (await fetch(dataUrl)).blob());
    try {
      const scale = shot.width / viewportWidth;
      const sx = Math.max(0, Math.round(rect.left * scale));
      const sy = Math.max(0, Math.round(rect.top * scale));
      const sw = Math.min(shot.width - sx, Math.round(rect.width * scale));
      const sh = Math.min(shot.height - sy, Math.round(rect.height * scale));
      if (sw < 4 || sh < 4) throw new OcrError('캡처 영역이 너무 작습니다', 'capture-failed');
      const canvas = new OffscreenCanvas(sw, sh);
      canvas.getContext('2d').drawImage(shot, sx, sy, sw, sh, 0, 0, sw, sh);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const result = clean(await ocrBlob(blob));
      stats.capture++;
      return result;
    } finally {
      shot.close();
    }
  });
}

// ---------------------------------------------------------------------------
// 상태 확인 · 사이트별 켜기/끄기

async function hostStatus() {
  const { os } = await chrome.runtime.getPlatformInfo();
  try {
    const pong = await callHost({ ping: true }, PING_TIMEOUT_MS);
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
// 콘텐츠 스크립트 · 옵션 화면과의 메시지

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  let work;
  const validRect = msg && msg.rect && ['left', 'top', 'width', 'height'].every((k) => Number.isFinite(msg.rect[k]));
  if (msg && msg.type === 'ocr-url' && typeof msg.src === 'string') work = ocrUrl(msg.src);
  else if (msg && msg.type === 'ocr-capture' && sender.tab && validRect && Number.isFinite(msg.viewportWidth) && msg.viewportWidth > 0) {
    work = ocrCapture(sender, msg.rect, msg.viewportWidth);
  }
  else if (msg && msg.type === 'status') work = hostStatus();
  else if (msg && msg.type === 'open-options') {
    chrome.runtime.openOptionsPage();
    return false;
  } else return false;

  work.then(
    (result) => sendResponse(msg.type === 'status' ? result : { ok: true, result }),
    async (e) => {
      const { os } = await chrome.runtime.getPlatformInfo();
      sendResponse({ ok: false, error: e.message, code: e.code || 'error', os });
    },
  );
  return true;
});
