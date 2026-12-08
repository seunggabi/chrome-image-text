// 서비스 워커: 이미지 바이트를 가져와 native host(OCR)에 보내고 결과를 콘텐츠 스크립트에 돌려줍니다.
// - 콘텐츠 스크립트의 canvas는 교차 출처 이미지에서 오염되므로, 이미지는 여기서 <all_urls> 권한으로 fetch 합니다.
// - fetch할 수 없는 경우(blob:, canvas, CSS 배경 등)는 captureVisibleTab으로 화면의 해당 영역을 잘라 씁니다.
// - host와는 connectNative 포트 하나를 계속 유지하고, 끊기면 다음 요청 때 다시 연결합니다.

const HOST_NAME = 'com.seunggabi.image_text';

// Chrome 공식 문서(native messaging): Chrome → host 메시지는 최대 64 MiB, host → Chrome은 최대 1 MB.
// base64는 4/3배로 커지고 JSON 포장도 붙으므로 여유를 두어 48 MiB 아래로 맞춥니다.
const MAX_BASE64_LENGTH = 48 * 1024 * 1024;
// Vision 인식에 이보다 큰 해상도는 필요 없고 시간만 오래 걸리므로 긴 변을 줄입니다.
const MAX_EDGE = 4096;
// 첫 요청은 Vision 모델을 불러오느라 30초 가까이 걸릴 수 있습니다.
const OCR_TIMEOUT_MS = 120000;
const PING_TIMEOUT_MS = 10000;
const MAX_CONCURRENT = 2;
const CACHE_LIMIT = 200;
// host가 바로 읽을 수 있는 형식. 그 밖의 형식은 PNG로 다시 인코딩해서 보냅니다.
const PASS_THROUGH_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/tiff', 'image/heic', 'image/heif']);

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

async function encodeBitmap(bitmap, scale) {
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // 투명 배경은 흰색으로(검은 글자가 투명 위에 있으면 인식이 어려움)
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  let out = await canvas.convertToBlob({ type: 'image/png' });
  if (out.size * 4 / 3 > MAX_BASE64_LENGTH) out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  return out;
}

/** host로 보낼 base64 문자열을 만듭니다. 너무 크면 줄이고, 그대로 못 읽는 형식은 PNG로 바꿉니다. */
async function prepareImage(blob, forceReencode) {
  if (/svg/i.test(blob.type)) throw new OcrError('SVG는 화면 캡처로 처리합니다', 'need-capture');
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (e) {
    throw new OcrError('이미지를 디코딩하지 못했습니다', 'need-capture');
  }
  try {
    const edge = Math.max(bitmap.width, bitmap.height);
    const fits = edge <= MAX_EDGE && blob.size * 4 / 3 <= MAX_BASE64_LENGTH;
    if (fits && !forceReencode && PASS_THROUGH_TYPES.has(blob.type)) return blobToBase64(blob);
    const scale = Math.min(1, MAX_EDGE / edge);
    return blobToBase64(await encodeBitmap(bitmap, scale));
  } finally {
    bitmap.close();
  }
}

async function ocrBlob(blob) {
  const image = await prepareImage(blob, false);
  try {
    return await callHost({ image }, OCR_TIMEOUT_MS);
  } catch (e) {
    // host가 원본 형식을 못 읽으면 PNG로 다시 인코딩해 한 번 더 시도합니다.
    if (e.code !== 'host-error') throw e;
    return callHost({ image: await prepareImage(blob, true) }, OCR_TIMEOUT_MS);
  }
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
  return cached(src, () => limited(async () => {
    let response;
    try {
      response = await fetch(src, { credentials: 'include' });
    } catch (e) {
      throw new OcrError('이미지를 가져오지 못했습니다', 'need-capture');
    }
    if (!response.ok) throw new OcrError(`이미지를 가져오지 못했습니다 (HTTP ${response.status})`, 'need-capture');
    return clean(await ocrBlob(await response.blob()));
  }));
}

/** 보이는 탭 화면에서 rect(CSS px, 뷰포트 기준) 영역을 잘라 OCR 합니다. */
function ocrCapture(tab, rect, viewportWidth) {
  return limited(async () => {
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
      return clean(await callHost({ image: await prepareImage(blob, false) }, OCR_TIMEOUT_MS));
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
    return { ok: true, os, version: pong.version, platform: pong.platform };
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
  if (msg && msg.type === 'ocr-url') work = ocrUrl(msg.src);
  else if (msg && msg.type === 'ocr-capture' && sender.tab) work = ocrCapture(sender.tab, msg.rect, msg.viewportWidth);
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
