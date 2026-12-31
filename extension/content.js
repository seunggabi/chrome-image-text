// 콘텐츠 스크립트: 마우스를 올린 이미지를 OCR 요청하고, 그 위에 확장 출처의 글자층 프레임(layer.html)을 겹칩니다.
//
// - 페이지 로드 때 모든 이미지를 OCR 하지 않습니다. 사용자가 실제로 마우스를 올리고 잠시 머물 때만 합니다.
//   페이지가 만든 가짜(isTrusted가 아닌) 마우스 이벤트로는 시작하지 않습니다.
// - 보안: 인식한 글자는 이 스크립트에도, 페이지 문서에도 들어오지 않습니다. 이 스크립트는 줄 상자 위치와
//   일회용 토큰만 받아 메모리에만 둡니다(프레임 주소·DOM에 넣지 않음). 빈 글자층 프레임이 서비스 워커에 nonce로
//   인사하고 그 nonce를 알려 오면(e.source가 우리 프레임인지 확인), 이 스크립트가 nonce와 토큰을 서비스 워커에 넘기고,
//   서비스 워커는 인사를 보낸 그 프레임에만 글자를 줍니다. 글자층은 다른 출처의 문서라 페이지 스크립트가 글자·선택을
//   읽을 수 없습니다. 페이지는 글자층의 생성·실패 여부, 줄 상자 위치, nonce는 알 수 있습니다.
// - sandbox 문서(출처 opaque)에서는 글자 없는 상자 방식(addBoxEntry)을 씁니다. 선택은 줄·단어 상자로 그리고(단어 상자는
//   host가 준 것만, 없으면 줄 단위), 그 상자들은 닫힌 shadow root 안에 둡니다. 복사는 선택 범위만 서비스 워커에 보내
//   서비스 워커가 클립보드에 씁니다. entry를 없애면 서비스 워커의 토큰도 지웁니다.
// - 화면 캡처 검사(겹친 프레임, 검사 구간의 DOM 변화)는 예외가 나면 "바뀜/겹침"으로 처리합니다. MutationObserver는
//   shadow root 안의 변화를 보지 못하므로 재검사 때 shadow root까지 전수 조사로 보완합니다.
// - 글자층 프레임은 줄 상자(약간의 여유 포함)만 남기는 clip-path를 갖고, 준비된 뒤에는 늘 마우스를 받습니다.
//   clip-path 밖은 프레임이 마우스를 받지 않으므로 글자가 없는 곳의 클릭·우클릭은 원래대로 이미지·링크에 갑니다.
//   마우스 위치에 따라 pointer-events를 바꾸지 않으므로, 글자 위에 도착하자마자 눌러도 글자층이 받습니다.
//   글자층 안에서 누른 동안(itx-press)에는 clip-path를 풀어, 줄 끝 너머로 끌어도 선택이 이어지게 합니다.
// - 글자층은 <img>를 감싸지 않고 <html> 바로 아래 컨테이너(#__itx_root)에 두며, 스크롤·리사이즈·이미지 크기 변화와
//   object-fit에 맞춰 위치를 다시 잡습니다.

(() => {
  if (window.__itxLoaded) return;
  window.__itxLoaded = true;

  const MIN_SIZE = 80; // 한 변이 이보다 작은 이미지는 건너뜀(아이콘 등)
  const HOVER_DELAY_MS = 300; // 마우스를 이만큼 머물러야 OCR 시작
  const MOVE_THROTTLE_MS = 100;
  const LAYER_READY_TIMEOUT_MS = 5000;
  const LAYER_HELLO_TIMEOUT_MS = 1500;
  // sandbox 문서(CSP sandbox, sandbox iframe)는 출처가 opaque("null")입니다.
  const SANDBOXED = self.origin === 'null';
  const MAX_LAYERS = 40;
  // 글자층이 마우스를 받는 영역(clip-path)을 줄 상자보다 이만큼(px) 넓힙니다(글자 첫머리에서 드래그를 시작하기 쉽게).
  const BOX_PAD = 12;
  const FULL = { x: 0, y: 0, w: 1, h: 1 };
  const LAYER_URL = chrome.runtime.getURL('layer.html');
  const EXT_ORIGIN = new URL(LAYER_URL).origin;

  // 사이트별 켜기/끄기는 최상위 페이지의 호스트 이름 기준(하위 프레임에도 적용)
  const site = (() => {
    const ancestors = location.ancestorOrigins;
    if (ancestors && ancestors.length) {
      try {
        const top = new URL(ancestors[ancestors.length - 1]);
        return top.hostname || top.protocol;
      } catch (e) {
        // 아래로
      }
    }
    return location.hostname || location.protocol;
  })();

  let enabled = true;
  let root = null;
  const entries = new Map(); // 대상 요소 -> { el, frame, boxes, frac, token, ready, w, h, ... }
  const inflight = new Set();
  const recapturedAt = new WeakMap(); // 요소 -> 마지막으로 다시 인식(재캡처)을 시작한 시각
  const RECAPTURE_COOLDOWN_MS = 2000; // 같은 요소는 이보다 자주 다시 캡처하지 않음(페이지가 조금씩 스크롤해 캡처를 반복시키는 것 방지)
  const pendingChecks = new Map(); // 캡처 재확인 id -> { el, rect, base }
  const frameEntries = new WeakMap(); // 우리가 만든 글자층 프레임 -> entry
  const shownToasts = new Set();

  // ---------------------------------------------------------------------------
  // 켜기/끄기

  function applyDisabledList(list) {
    const next = !(Array.isArray(list) && list.includes(site));
    if (enabled && !next) removeAll();
    enabled = next;
  }

  try {
    chrome.storage.local.get('disabledSites').then((v) => applyDisabledList(v.disabledSites), () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.disabledSites) applyDisabledList(changes.disabledSites.newValue);
    });
  } catch (e) {
    // 확장이 다시 로드되어 컨텍스트가 무효화된 경우
  }

  // ---------------------------------------------------------------------------
  // 컨테이너

  function ensureRoot() {
    if (!root) {
      root = document.createElement('div');
      root.id = '__itx_root';
    }
    if (!root.isConnected) document.documentElement.appendChild(root);
    return root;
  }

  /**
   * 우리가 만든 글자층 프레임인지(마우스 대상 판단용). 컨테이너가 페이지 문서 안에 있어 페이지도 그 안에 자기 프레임을
   * 넣을 수 있으므로 DOM 위치가 아니라 직접 만든 프레임 목록으로 판단합니다. 화면 캡처 경로에서는 쓰지 않습니다
   * (캡처할 때는 우리 글자층도 다른 문서로 취급).
   */
  function isOurFrame(el) {
    const entry = el instanceof HTMLIFrameElement ? frameEntries.get(el) : null;
    return !!entry && entries.get(entry.el) === entry;
  }

  /** 글자층을 띄우지 못했거나 페이지가 건드린 경우: 글자층 없이 끝내고 알립니다(fail closed). */
  function failLayer(entry, message) {
    if (entries.get(entry.el) !== entry) return;
    removeEntry(entry.el);
    showToast(message || 'Image Text: 이 페이지에서는 글자층을 띄울 수 없습니다(페이지 보안 정책 등).');
  }

  function removeEntry(el) {
    const entry = entries.get(el);
    if (!entry) return;
    clearTimeout(entry.readyTimer);
    clearTimeout(entry.helloTimer);
    if (boxDrag === entry) boxDrag = null;
    if (pressedEntry === entry) pressedEntry = null;
    if (entry.boxMode && entry.token) send({ type: 'layer-release', token: entry.token });
    if (entry.srcObserver) entry.srcObserver.disconnect();
    entry.frame.remove();
    entries.delete(el);
    resizeObserver.unobserve(el);
  }

  function removeAll() {
    for (const el of [...entries.keys()]) removeEntry(el);
  }

  // ---------------------------------------------------------------------------
  // 대상 찾기

  function backgroundUrl(el) {
    if (!(el instanceof Element)) return null;
    const bg = getComputedStyle(el).backgroundImage;
    return bg && bg.includes('url(') ? bg : null;
  }

  function isMedia(el) {
    return el instanceof HTMLImageElement || el instanceof HTMLCanvasElement;
  }

  function findTarget(move) {
    const t = move.target;
    if (!(t instanceof Element) || isOurFrame(t)) return null;
    if (isMedia(t)) return t;
    // 투명한 요소가 이미지를 덮고 있는 경우가 많아, 그 지점 아래에 있는 이미지도 찾습니다.
    for (const el of document.elementsFromPoint(move.clientX, move.clientY).slice(0, 6)) {
      if (isOurFrame(el)) continue;
      if (isMedia(el)) return el;
    }
    // pointer-events: none 인 이미지(저장 방지용)는 위 조사에 나오지 않습니다. 마우스 대상을 감싼 링크 안에서
    // 그 지점을 덮은, 보이는 이미지를 찾습니다. 겹쳐 있으면 문서에서 뒤에 오는 것(보통 위에 그려짐)을 고릅니다.
    // ponytail: 링크(<a>) 안만 조사(조사 범위를 작게). 링크 밖 pointer-events: none 이미지도 필요해지면 범위를 넓히기.
    const link = t.closest('a');
    let found = null;
    for (const el of link ? link.querySelectorAll('img, canvas') : []) {
      const r = el.getBoundingClientRect();
      if (move.clientX < r.left || move.clientX >= r.right || move.clientY < r.top || move.clientY >= r.bottom) continue;
      if (getComputedStyle(el).pointerEvents === 'none' && el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) found = el;
    }
    if (found) return found;
    for (let el = t, i = 0; el && i < 3 && el !== document.body && el !== document.documentElement; el = el.parentElement, i++) {
      if (backgroundUrl(el)) return el;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 화면상 위치 계산

  function px(v) {
    return parseFloat(v) || 0;
  }

  /** 요소의 content box(뷰포트 좌표). */
  function contentBox(el, cs) {
    const r = el.getBoundingClientRect();
    const left = r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft);
    const top = r.top + px(cs.borderTopWidth) + px(cs.paddingTop);
    const right = r.right - px(cs.borderRightWidth) - px(cs.paddingRight);
    const bottom = r.bottom - px(cs.borderBottomWidth) - px(cs.paddingBottom);
    return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }

  function positionOffset(token, free) {
    if (!token) return free / 2;
    if (token.endsWith('%')) return (free * parseFloat(token)) / 100;
    return px(token);
  }

  /** 이미지가 실제로 그려진 영역(object-fit / object-position 반영). */
  function imageBox(img) {
    const cs = getComputedStyle(img);
    const box = contentBox(img, cs);
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh || !box.width || !box.height) return box;
    const contain = Math.min(box.width / nw, box.height / nh);
    let scale;
    switch (cs.objectFit) {
      case 'contain': scale = contain; break;
      case 'cover': scale = Math.max(box.width / nw, box.height / nh); break;
      case 'none': scale = 1; break;
      case 'scale-down': scale = Math.min(1, contain); break;
      default: return box; // fill
    }
    const w = nw * scale;
    const h = nh * scale;
    const [posX, posY] = (cs.objectPosition || '50% 50%').split(/\s+/);
    return {
      left: box.left + positionOffset(posX, box.width - w),
      top: box.top + positionOffset(posY, box.height - h),
      width: w,
      height: h,
    };
  }

  function baseBox(el) {
    if (el instanceof HTMLImageElement) return imageBox(el);
    const cs = getComputedStyle(el);
    if (el instanceof HTMLCanvasElement) return contentBox(el, cs);
    // CSS 배경: padding box
    const r = el.getBoundingClientRect();
    return {
      left: r.left + px(cs.borderLeftWidth),
      top: r.top + px(cs.borderTopWidth),
      width: Math.max(0, r.width - px(cs.borderLeftWidth) - px(cs.borderRightWidth)),
      height: Math.max(0, r.height - px(cs.borderTopWidth) - px(cs.borderBottomWidth)),
    };
  }

  /** OCR 결과 좌표계(0~1)가 가리키는 화면 영역. 캡처한 경우 요소의 일부일 수 있습니다. */
  function textBox(entry) {
    const b = baseBox(entry.el);
    const f = entry.frac;
    return { left: b.left + f.x * b.width, top: b.top + f.y * b.height, width: f.w * b.width, height: f.h * b.height };
  }

  // ---------------------------------------------------------------------------
  // OCR 요청

  function send(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message, code: 'extension' });
          else resolve(response || { ok: false, error: '응답 없음', code: 'extension' });
        });
      } catch (e) {
        resolve({ ok: false, error: String(e && e.message || e), code: 'extension' });
      }
    });
  }

  /** 문서(열린·닫힌 shadow root 포함) 안의 모든 요소를 돕니다. */
  function* allElements(scope) {
    for (const el of scope.querySelectorAll('*')) {
      yield el;
      // chrome.dom.openOrClosedShadowRoot는 HTMLElement만 받습니다(SVG·MathML 요소는 TypeError).
      const sr = el instanceof HTMLElement && chrome.dom && chrome.dom.openOrClosedShadowRoot
        ? chrome.dom.openOrClosedShadowRoot(el) : el.shadowRoot;
      if (sr) yield* allElements(sr);
    }
  }

  const FRAME_TAGS = /^(IFRAME|FRAME|EMBED|OBJECT|PORTAL|FENCEDFRAME)$/;

  function rectsOverlap(r, rect) {
    return r.width && r.height && r.left < rect.left + rect.width && r.right > rect.left && r.top < rect.top + rect.height && r.bottom > rect.top;
  }

  /**
   * 캡처 영역에 iframe 등 다른 문서를 그리는 요소가 겹치면 true. 우리 글자층 프레임도 예외 없이 셉니다.
   * 조사 중 예외가 나면 겹친 것으로 봅니다(fail closed).
   */
  function framesOverlap(rect) {
    try {
      for (const el of allElements(document)) {
        if (!FRAME_TAGS.test(el.tagName)) continue;
        for (const r of el.getClientRects()) {
          if (rectsOverlap(r, rect)) return true;
        }
      }
      return false;
    } catch (e) {
      return true;
    }
  }

  /** 추가된 노드가 프레임 계열 요소이거나 그런 요소를 담고 있는지. */
  function hasFrame(node) {
    try {
      if (!(node instanceof Element)) return false;
      if (FRAME_TAGS.test(node.tagName)) return true;
      for (const el of allElements(node)) if (FRAME_TAGS.test(el.tagName)) return true;
      return false;
    } catch (e) {
      return true; // 알 수 없으면 바뀐 것으로
    }
  }

  function framesChanged(records) {
    try {
      return records.some((m) => (m.type === 'attributes' ? FRAME_TAGS.test(m.target.tagName) : [...m.addedNodes].some(hasFrame)));
    } catch (e) {
      return true;
    }
  }

  function sameBox(a, b) {
    return Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
  }

  async function recognizeByCapture(el) {
    if (window.top !== window) return { ok: false, error: '프레임 안의 요소는 화면 캡처를 쓸 수 없습니다', code: 'capture-unavailable' };
    const base = baseBox(el);
    const left = Math.max(0, base.left);
    const top = Math.max(0, base.top);
    const right = Math.min(window.innerWidth, base.left + base.width);
    const bottom = Math.min(window.innerHeight, base.top + base.height);
    if (right - left < 8 || bottom - top < 8 || !base.width || !base.height) {
      return { ok: false, error: '요소가 화면에 보이지 않습니다', code: 'capture-unavailable' };
    }
    const rect = { left, top, width: right - left, height: bottom - top };
    // 캡처할 때는 우리 글자층도 믿지 않습니다: 그 영역에 걸친 글자층은 먼저 없앤 뒤, 남은 프레임이 하나라도 겹치면 거부.
    // 다시 인식하는 바로 그 요소의 글자층만은 없애지 않고 캡처하는 동안 숨겼다가 되살립니다(실패해도 이전 글자층이 남도록).
    const hidden = [];
    for (const entry of [...entries.values()]) {
      if (![...entry.frame.getClientRects()].some((r) => rectsOverlap(r, rect))) continue;
      if (entry.el === el) {
        entry.hidden = true;
        entry.frame.style.setProperty('display', 'none', 'important');
        hidden.push(entry);
      } else {
        removeEntry(entry.el);
      }
    }
    // 캡처가 끝나면(재확인에 답한 뒤) 바로 되살립니다. OCR이 도는 동안에는 이전 글자층을 계속 쓸 수 있습니다.
    const restore = () => {
      for (const entry of hidden.splice(0)) {
        entry.hidden = false;
        if (entries.get(entry.el) === entry) place(entry);
      }
    };
    try {
      return await captureRect(el, rect, base, left, top, restore);
    } finally {
      restore();
    }
  }

  async function captureRect(el, rect, base, left, top, restore) {
    if (framesOverlap(rect)) {
      return { ok: false, error: '다른 프레임이 겹친 영역은 캡처하지 않습니다', code: 'capture-unavailable' };
    }
    // 첫 검사부터 재검사까지 문서 변화를 계속 감시합니다. 그 사이 프레임 계열 요소가 추가·변경되었으면 결과를 버립니다.
    const check = { el, rect, base, restore, changed: false };
    check.observer = new MutationObserver((records) => {
      if (framesChanged(records)) check.changed = true;
    });
    check.observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcdoc', 'data', 'style', 'class', 'hidden'] });
    const checkId = crypto.randomUUID();
    pendingChecks.set(checkId, check);
    try {
      const res = await send({ type: 'ocr-capture', rect, viewportWidth: window.innerWidth, checkId });
      if (!res.ok) return res;
      const frac = {
        x: (left - base.left) / base.width,
        y: (top - base.top) / base.height,
        w: rect.width / base.width,
        h: rect.height / base.height,
      };
      return { ok: true, result: res.result, frac };
    } finally {
      check.observer.disconnect();
      pendingChecks.delete(checkId);
    }
  }

  // 서비스 워커가 캡처 직후 묻는 재확인: 그 사이 다른 프레임이 겹치거나 요소가 움직였으면 결과를 버리게 합니다.
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'itx-recheck' || sender.id !== chrome.runtime.id) return false;
    const check = pendingChecks.get(msg.id);
    // 감시가 놓친 경우(닫힌 shadow root 안 삽입 등)는 지금 시점의 전수 조사로 보완
    const ok = !!check && !framesChanged(check.observer.takeRecords())
      && !check.changed && check.el.isConnected && !framesOverlap(check.rect) && sameBox(baseBox(check.el), check.base);
    sendResponse({ ok });
    if (check) check.restore(); // 화면은 이미 찍혔으므로 숨겨 둔 글자층을 되살림
    return false;
  });

  async function recognize(el) {
    if (el instanceof HTMLImageElement) {
      const src = el.currentSrc || el.src;
      if (/^(https?|data):/i.test(src)) {
        const res = await send({ type: 'ocr-url', src });
        if (res.ok) return { ok: true, result: res.result, frac: FULL };
        if (res.code !== 'need-capture') return res;
      }
    }
    // blob:, canvas, CSS 배경, 가져오지 못한 이미지 → 화면 캡처
    return recognizeByCapture(el);
  }

  /**
   * 화면 캡처로 요소의 일부만 인식했는데(그때 화면에 보이던 부분), 지금은 그 밖의 부분도 화면에 보이는지(스크롤 등).
   * 그러면 다시 올렸을 때 지금 보이는 영역으로 다시 인식합니다.
   */
  function needsRecapture(el) {
    const entry = entries.get(el);
    if (!entry || window.top !== window || inUse(entry)) return false;
    if (Date.now() - (recapturedAt.get(el) || 0) < RECAPTURE_COOLDOWN_MS) return false;
    const cap = textBox(entry);
    const b = baseBox(el);
    const pad = 8;
    return Math.max(0, b.left) < cap.left - pad || Math.max(0, b.top) < cap.top - pad
      || Math.min(window.innerWidth, b.left + b.width) > cap.left + cap.width + pad
      || Math.min(window.innerHeight, b.top + b.height) > cap.top + cap.height + pad;
  }

  /** 사용자가 이 글자층을 쓰는 중인지(누르고 있음, 상자 방식 선택·드래그, 글자층 프레임 안에 선택이 있음). */
  function inUse(entry) {
    return pressedEntry === entry || boxDrag === entry || !!entry.sel || entry.layerSelected === true;
  }

  async function activate(el) {
    // 일부만 캡처한 글자층을 다시 인식할 때는 새 결과를 받을 때까지 이전 글자층을 그대로 둡니다.
    const old = needsRecapture(el) ? entries.get(el) : null;
    if (!enabled || (entries.has(el) && !old) || inflight.has(el) || !el.isConnected) return;
    const box = baseBox(el);
    if (box.width < MIN_SIZE || box.height < MIN_SIZE) return;
    if (el instanceof HTMLImageElement && !(el.complete && el.naturalWidth)) return;
    if (old) recapturedAt.set(el, Date.now());
    inflight.add(el);
    try {
      // 다시 인식하는 요소는 이미 주소로 가져오지 못한 것이므로 바로 화면 캡처로 갑니다.
      const res = await (old ? recognizeByCapture(el) : recognize(el));
      if (!res.ok) {
        if (res.code === 'host-missing' || res.code === 'host-forbidden') showInstallToast(res.os, res.code);
        return;
      }
      if (!enabled || !el.isConnected || !res.result.token) return;
      if (old && entries.get(el) === old) {
        // 인식하는 사이에 사용자가 이 글자층을 쓰기 시작했으면 바꾸지 않습니다.
        if (inUse(old)) return;
        removeEntry(el);
      }
      addEntry(el, res.result, res.frac);
    } finally {
      inflight.delete(el);
    }
  }

  // ---------------------------------------------------------------------------
  // 글자층 프레임

  function setImportant(el, styles) {
    for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v, 'important');
  }

  /**
   * 글자층 프레임 중 마우스를 받을 영역: 줄 상자(BOX_PAD 여유)들의 합집합(프레임 안 px 좌표의 path).
   * 브라우저는 clip-path 밖의 점을 이 프레임에 보내지 않으므로, 글자가 없는 곳은 아래의 이미지·링크가 받습니다.
   */
  function lineClip(boxes, w, h) {
    const n = (v) => v.toFixed(1);
    const d = boxes.map((r) => {
      const x1 = Math.max(0, r.x * w - BOX_PAD);
      const y1 = Math.max(0, r.y * h - BOX_PAD);
      const x2 = Math.min(w, (r.x + r.w) * w + BOX_PAD);
      const y2 = Math.min(h, (r.y + r.h) * h + BOX_PAD);
      return `M${n(x1)} ${n(y1)}H${n(x2)}V${n(y2)}H${n(x1)}Z`;
    }).join('');
    return d ? `path('${d}')` : 'inset(50%)';
  }

  let pressedEntry = null; // 글자층 안에서 마우스를 누르고 있는 entry(그동안 clip-path를 풂)

  function applyClip(entry) {
    entry.frame.style.setProperty('clip-path', pressedEntry === entry ? 'none' : lineClip(entry.boxes, entry.w, entry.h), 'important');
  }

  function setPressed(entry, on) {
    const prev = pressedEntry;
    pressedEntry = on ? entry : (pressedEntry === entry ? null : pressedEntry);
    if (prev && prev !== pressedEntry) applyClip(prev);
    if (pressedEntry) applyClip(pressedEntry);
  }

  function addEntry(el, result, frac) {
    if (entries.has(el)) return;
    while (entries.size >= MAX_LAYERS) removeEntry(entries.keys().next().value);
    // sandbox 문서(출처가 opaque)에서는 하위 프레임도 sandbox를 물려받아 글자층 프레임의 스크립트가 돌지 않습니다.
    if (SANDBOXED) {
      addBoxEntry(el, result, frac);
      return;
    }
    const frame = document.createElement('iframe');
    // 주소에는 비밀을 넣지 않습니다. 토큰은 이 스크립트만 들고 있다가, 이 프레임이 보낸 인사(nonce)와 함께
    // 서비스 워커에 넘겨 그 프레임에만 글자가 가게 합니다.
    frame.src = LAYER_URL;
    frame.setAttribute('scrolling', 'no');
    frame.setAttribute('title', 'Image Text');
    setImportant(frame, {
      position: 'absolute',
      border: '0',
      margin: '0',
      padding: '0',
      background: 'transparent',
      'color-scheme': 'only light',
      'pointer-events': 'none',
      display: 'block',
      'z-index': '2147483646',
      'max-width': 'none',
      'max-height': 'none',
      'min-width': '0',
      'min-height': '0',
      opacity: '1',
      visibility: 'visible',
      transform: 'none',
    });
    const entry = { el, frame, boxes: result.boxes, frac, token: result.token, ready: false, w: 0, h: 0, readyTimer: 0, loads: 0 };
    entries.set(el, entry);
    frameEntries.set(frame, entry);
    // 글자층 프레임은 스스로 다른 곳으로 이동하지 않습니다. 처음 이후의 load나 src 변경은 페이지가 건드린 것이므로 버립니다.
    frame.addEventListener('load', () => {
      entry.loads++;
      if (entry.loads > 1) failLayer(entry);
    });
    entry.srcObserver = new MutationObserver(() => failLayer(entry));
    entry.srcObserver.observe(frame, { attributes: true, attributeFilter: ['src', 'srcdoc', 'name', 'sandbox'] });
    ensureRoot().appendChild(frame);
    resizeObserver.observe(el);
    place(entry);
    // 페이지의 보안 정책 등으로 글자층이 뜨지 않으면 글자층 없이 끝냅니다(fail closed).
    entry.readyTimer = setTimeout(() => {
      if (!entry.ready) failLayer(entry);
    }, LAYER_READY_TIMEOUT_MS);
    // 글자층 프레임은 보통 바로 인사합니다. 출처가 있는 문서에서 인사가 없으면 상자 방식으로 낮추지 않고 닫습니다.
    // (페이지가 프레임을 방해해 상자 방식을 강제하지 못하게 함. 상자 방식은 출처가 opaque인 문서에서만 씁니다.)
    entry.helloTimer = setTimeout(() => {
      if (entries.get(el) !== entry || entry.helloSeen) return;
      failLayer(entry, 'Image Text: 이 페이지의 보안 설정 때문에 글자층을 띄울 수 없습니다.');
    }, LAYER_HELLO_TIMEOUT_MS);
  }

  // ---------------------------------------------------------------------------
  // 상자 방식 글자층(대체 경로): 프레임을 쓸 수 없는 문서용. 글자 없이 줄·단어 상자만으로 선택을 그리고,
  // 복사할 때는 선택 범위(줄·단어 번호)만 서비스 워커에 보내 서비스 워커가 클립보드에 씁니다.
  // 글자는 이 스크립트에도, 페이지 문서에도 들어오지 않습니다. hit 영역·하이라이트는 닫힌 shadow root 안에 둡니다
  // (페이지 스크립트가 DOM으로 바로 찾지 못하게 하는 노출 축소일 뿐, 화면 위치는 elementFromPoint 등으로 알 수 있음).

  const SELECT_COLOR = 'rgba(0, 110, 255, 0.35)';
  let boxDrag = null; // 드래그 중인 상자 방식 entry
  const boxHosts = new WeakMap(); // 상자 방식 shadow host -> entry (닫힌 shadow root 밖에서는 이벤트 대상이 host로 보임)

  function pct(v) {
    return `${(v * 100).toFixed(4)}%`;
  }

  function addBoxEntry(el, result, frac) {
    const words = Array.isArray(result.words) ? result.words : [];
    if (!result.token || words.length !== result.boxes.length) return;
    const node = document.createElement('div');
    setImportant(node, { position: 'absolute', margin: '0', padding: '0', border: '0', 'pointer-events': 'none', 'z-index': '2147483646', display: 'block' });
    const shadow = node.attachShadow({ mode: 'closed' });
    const hl = document.createElement('div');
    setImportant(hl, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', 'pointer-events': 'none' });
    shadow.appendChild(hl);
    const entry = { el, frame: node, boxMode: true, hl, boxes: result.boxes, words, frac, token: result.token, sel: null, ready: false };
    result.boxes.forEach((b) => {
      const hit = document.createElement('div');
      setImportant(hit, {
        position: 'absolute', left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h),
        cursor: 'text', 'pointer-events': 'auto', background: 'transparent', margin: '0', padding: '0', border: '0',
      });
      shadow.appendChild(hit);
    });
    boxHosts.set(node, entry);
    entries.set(el, entry);
    ensureRoot().appendChild(node);
    resizeObserver.observe(el);
    place(entry);
    send({ type: 'layer-fallback', token: entry.token }).then((res) => {
      if (!res.ok) failLayer(entry, 'Image Text: 이 페이지의 보안 설정 때문에 글자층을 띄울 수 없습니다.');
      else entry.ready = true;
    });
  }

  /** 상자 방식 entry에서 뷰포트 좌표에 가장 가까운 [줄, 단어]. */
  function wordAt(entry, x, y) {
    const b = entry.box;
    const fx = (x - b.left) / b.width;
    const fy = (y - b.top) / b.height;
    let li = 0;
    let best = Infinity;
    entry.boxes.forEach((r, i) => {
      const d = fy < r.y ? r.y - fy : fy > r.y + r.h ? fy - r.y - r.h : 0;
      if (d < best) { best = d; li = i; }
    });
    // 같은 높이에 줄 상자가 여럿이면(여러 단, host가 한 줄을 나눠 준 경우) 가로로 가장 가까운 것을 고릅니다.
    // 같은 높이인지는 서비스 워커의 orderLines와 같은 기준으로 봅니다.
    const row = entry.boxes[li];
    best = Infinity;
    entry.boxes.forEach((r, i) => {
      if (Math.abs(r.y + r.h / 2 - row.y - row.h / 2) >= Math.min(r.h, row.h) / 2) return;
      const d = fx < r.x ? r.x - fx : fx > r.x + r.w ? fx - r.x - r.w : 0;
      if (d < best) { best = d; li = i; }
    });
    const ws = entry.words[li];
    let wi = 0;
    best = Infinity;
    ws.forEach((w, i) => {
      const d = fx < w.x ? w.x - fx : fx > w.x + w.w ? fx - w.x - w.w : 0;
      if (d < best) { best = d; wi = i; }
    });
    return [li, wi];
  }

  function orderedSel(sel) {
    const [a, b] = [sel.a, sel.b];
    return a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  }

  function drawSelection(entry) {
    entry.hl.replaceChildren();
    if (!entry.sel) return;
    const [a, b] = orderedSel(entry.sel);
    for (let li = a[0]; li <= b[0]; li++) {
      const ws = entry.words[li];
      const from = ws[li === a[0] ? a[1] : 0];
      const to = ws[li === b[0] ? b[1] : ws.length - 1];
      const line = entry.boxes[li];
      const div = document.createElement('div');
      setImportant(div, {
        position: 'absolute', left: pct(from.x), top: pct(line.y), width: pct(to.x + to.w - from.x), height: pct(line.h),
        background: SELECT_COLOR, 'pointer-events': 'none',
      });
      entry.hl.appendChild(div);
    }
  }

  function clearBoxSelections(except) {
    for (const entry of entries.values()) {
      if (entry.boxMode && entry !== except && entry.sel) {
        entry.sel = null;
        drawSelection(entry);
      }
    }
  }

  window.addEventListener('mousedown', (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    const entry = boxHosts.get(e.target);
    clearBoxSelections(entry);
    // 페이지를 누르면 글자층 프레임 안의 선택은 더 쓰이지 않지만 프레임은 그 변화를 알리지 않습니다.
    for (const other of entries.values()) other.layerSelected = false;
    if (!entry || !entry.ready || entries.get(entry.el) !== entry) return;
    e.preventDefault(); // 페이지 글자 선택·이미지 끌기 대신 글자층 선택
    const w = wordAt(entry, e.clientX, e.clientY);
    entry.sel = { a: w, b: w };
    boxDrag = entry;
    drawSelection(entry);
  }, true);

  window.addEventListener('mouseup', (e) => {
    if (!e.isTrusted) return;
    boxDrag = null;
    // 글자층 밖에서 뗀 경우(뗌 신호가 오지 않음)에도 clip-path를 되돌립니다.
    if (pressedEntry) setPressed(pressedEntry, false);
  }, true);

  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'c') return;
    for (const entry of entries.values()) {
      if (!entry.boxMode || !entry.sel) continue;
      const [a, b] = orderedSel(entry.sel);
      e.preventDefault();
      e.stopImmediatePropagation();
      send({ type: 'copy-range', token: entry.token, from: a, to: b }).then((res) => {
        // 토큰 수명이 지났거나 서비스 워커가 다시 시작되어 토큰이 없으면 이 entry를 없애, 다음에 마우스를 올리면 새로 만듭니다.
        if (!res.ok && entries.get(entry.el) === entry) {
          removeEntry(entry.el);
          if (hoverTarget === entry.el) hoverTarget = null;
        }
      });
      return;
    }
  }, true);

  function place(entry) {
    const el = entry.el;
    if (!el.isConnected) {
      removeEntry(el);
      return;
    }
    if (!entry.frame.isConnected) {
      // 페이지가 글자층 프레임을 없앰
      failLayer(entry);
      return;
    }
    if (entry.hidden) return; // 다시 캡처하는 동안 숨겨 둔 글자층
    const box = textBox(entry);
    const visible = box.width > 0 && box.height > 0 && el.getClientRects().length > 0;
    entry.frame.style.setProperty('display', visible ? 'block' : 'none', 'important');
    if (!visible) return;
    const rootRect = ensureRoot().getBoundingClientRect();
    entry.box = box;
    setImportant(entry.frame, {
      left: `${box.left - rootRect.left}px`,
      top: `${box.top - rootRect.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    if (!entry.boxMode && (entry.w !== box.width || entry.h !== box.height)) {
      entry.w = box.width;
      entry.h = box.height;
      applyClip(entry);
    }
  }

  // 글자층 프레임이 보내는 신호(비밀 아님). 우리 프레임에서 온 것만 받습니다.
  window.addEventListener('message', (e) => {
    if (e.origin !== EXT_ORIGIN || !e.data || typeof e.data.type !== 'string') return;
    for (const entry of entries.values()) {
      if (e.source !== entry.frame.contentWindow) continue;
      if (e.data.type === 'itx-hello' && typeof e.data.nonce === 'string' && entry.token) {
        clearTimeout(entry.helloTimer);
        // 우리 프레임(e.source 확인)이 서비스 워커에 보낸 인사와 토큰을 묶습니다. 토큰은 한 번만 씁니다.
        const token = entry.token;
        entry.token = null;
        send({ type: 'layer-bind', nonce: e.data.nonce, token }).then((res) => {
          if (!res.ok) failLayer(entry);
        });
      } else if (e.data.type === 'itx-layer-ready') {
        entry.ready = true;
        clearTimeout(entry.readyTimer);
        // 이제부터 clip-path(줄 상자) 안에서는 늘 글자층이 마우스를 받습니다.
        entry.frame.style.setProperty('pointer-events', 'auto', 'important');
      } else if (e.data.type === 'itx-selection') {
        entry.layerSelected = e.data.selected === true;
      } else if (e.data.type === 'itx-press') {
        setPressed(entry, e.data.pressed === true);
      } else if (e.data.type === 'itx-layer-error') {
        failLayer(entry);
      }
      return;
    }
  });

  // ---------------------------------------------------------------------------
  // 위치 유지

  let frame = 0;
  function scheduleUpdate() {
    if (frame || !entries.size) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      for (const entry of [...entries.values()]) place(entry);
    });
  }

  const resizeObserver = new ResizeObserver(scheduleUpdate);
  window.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true });
  window.addEventListener('resize', scheduleUpdate, { passive: true });
  // 스크롤·리사이즈 없이 레이아웃이 바뀌는 경우(위쪽 콘텐츠가 늦게 로드되는 등)에 대비한 가벼운 점검
  setInterval(scheduleUpdate, 700);

  // 이미지 주소가 바뀌어 새로 로드되면 이전 결과는 버립니다(다음에 마우스를 올리면 다시 OCR).
  document.addEventListener('load', (e) => {
    if (entries.has(e.target)) removeEntry(e.target);
  }, true);

  // ---------------------------------------------------------------------------
  // 마우스: 이미지에 머물면 OCR, 상자 방식 드래그

  let hoverTarget = null;
  let hoverTimer = 0;
  let lastMove = 0;
  let pendingMove = null;
  let moveTimer = 0;

  function onHoverMove(move) {
    if (!enabled) return;
    if (isOurFrame(move.target)) return;
    const target = findTarget(move);
    const again = !!target && needsRecapture(target);
    if (target === hoverTarget && !again) return;
    hoverTarget = target;
    clearTimeout(hoverTimer);
    if (target && (!entries.has(target) || again)) {
      hoverTimer = setTimeout(() => {
        if (hoverTarget === target) activate(target);
      }, HOVER_DELAY_MS);
    }
  }

  window.addEventListener('mousemove', (e) => {
    if (!e.isTrusted) return; // 페이지가 만든 가짜 이벤트는 무시
    if (pressedEntry && e.buttons === 0) setPressed(pressedEntry, false); // 뗌 신호를 놓친 경우
    const entry = boxDrag;
    if (entry && e.buttons & 1 && entry.box) {
      entry.sel.b = wordAt(entry, e.clientX, e.clientY);
      drawSelection(entry);
    }
    // OCR 대상 판단은 너무 자주 하지 않되, 마지막 위치는 반드시 처리합니다(마우스가 멈춘 곳이 기준).
    pendingMove = { target: e.target, clientX: e.clientX, clientY: e.clientY };
    if (moveTimer) return;
    const wait = Math.max(0, MOVE_THROTTLE_MS - (Date.now() - lastMove));
    moveTimer = setTimeout(() => {
      moveTimer = 0;
      lastMove = Date.now();
      const move = pendingMove;
      pendingMove = null;
      if (move) onHoverMove(move);
    }, wait);
  }, { capture: true, passive: true });

  // ---------------------------------------------------------------------------
  // 안내

  function showToast(text, onClick) {
    if (shownToasts.has(text) || window.top !== window) return;
    shownToasts.add(text);
    const toast = document.createElement('div');
    toast.id = '__itx_toast';
    toast.textContent = text;
    toast.addEventListener('click', () => {
      if (onClick) onClick();
      toast.remove();
    });
    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), 12000);
  }

  function showInstallToast(os, code) {
    let how;
    if (code === 'host-forbidden') {
      how = '도우미가 이 확장의 ID를 허용하지 않습니다. 저장소를 최신으로 내려받아 설치 스크립트를 다시 실행하세요.';
    } else if (os === 'win') {
      how = '저장소를 내려받아 PowerShell에서 windows\\install.ps1 을 실행하세요.';
    } else {
      how = '저장소를 내려받아 터미널에서 ./install.sh 를 실행하세요.';
    }
    const head = code === 'host-forbidden' ? 'OCR 도우미(native host)에 연결할 수 없습니다.' : 'OCR 도우미(native host)가 설치되어 있지 않습니다.';
    showToast(`Image Text: ${head}\n${how}\n(눌러서 설치 안내 열기)`, () => send({ type: 'open-options' }));
  }
})();
