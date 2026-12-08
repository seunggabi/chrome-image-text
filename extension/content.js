// 콘텐츠 스크립트: 마우스를 올린 이미지를 OCR 하고, 그 위에 투명한 글자 레이어를 겹쳐
// 드래그로 선택하고 Cmd+C(Ctrl+C)로 복사할 수 있게 합니다.
//
// - 페이지 로드 때 모든 이미지를 OCR 하지 않습니다. 마우스를 올리고 잠시 머물 때만 OCR 합니다.
// - 글자 레이어는 <img>를 감싸지 않고 <html> 바로 아래 컨테이너(#__itx_root)에 둡니다.
//   스크롤·리사이즈·이미지 크기 변화에 맞춰 위치를 다시 잡습니다.
// - 보안: 인식한 글자는 닫힌(closed) shadow root 안에만 두어 페이지 스크립트가 읽을 수 없게 하고,
//   페이지가 만든 가짜(isTrusted가 아닌) 마우스 이벤트로는 OCR이 시작되지 않게 합니다.
// - PDF.js 텍스트 레이어처럼 글자 상자 높이로 font-size를 정하고 scaleX로 너비를 맞춥니다.
// - 줄마다 끝에 <br>을 넣어 복사 결과가 줄 단위로 나뉘게 합니다.

(() => {
  if (window.__itxLoaded) return;
  window.__itxLoaded = true;

  const MIN_SIZE = 80; // 한 변이 이보다 작은 이미지는 건너뜀(아이콘 등)
  const HOVER_DELAY_MS = 300; // 마우스를 이만큼 머물러야 OCR 시작
  const MOVE_THROTTLE_MS = 100;
  const MAX_LAYERS = 40;
  const FONT_RATIO = 0.85; // 줄 높이 대비 글자 크기
  const FULL = { x: 0, y: 0, w: 1, h: 1 };

  const site = location.hostname || location.protocol;
  let enabled = true;
  let root = null; // 페이지 DOM에 붙는 호스트 요소(#__itx_root)
  let shadow = null; // root의 closed shadow root — 페이지 스크립트는 접근할 수 없음
  let container = null; // shadow 안에서 레이어들을 담는 요소
  const entries = new Map(); // 대상 요소 -> { el, layer, lines, frac, w, h }
  const inflight = new Set();
  let measureCtx = null;
  let toastShown = false;

  // ---------------------------------------------------------------------------
  // 켜기/끄기(사이트별)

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
  // 레이어 컨테이너

  // shadow 안 스타일(페이지 CSS는 shadow 안으로 들어오지 못하므로 여기서 모두 정함)
  const SHADOW_CSS = `
    :host { all: initial; }
    *, :host { -webkit-user-select: text !important; user-select: text !important; }
    .itx-layer { position: absolute; margin: 0; padding: 0; overflow: visible; pointer-events: none; }
    .itx-line {
      position: absolute; margin: 0; padding: 0; white-space: pre; color: transparent;
      font-family: sans-serif; font-weight: normal; font-style: normal; letter-spacing: normal;
      word-spacing: normal; text-transform: none; text-indent: 0; text-align: left; pointer-events: none;
    }
    .itx-word, .itx-gap {
      display: inline-block; margin-top: 0; margin-bottom: 0; padding: 0; color: transparent;
      transform-origin: 0 0; pointer-events: auto; cursor: text; vertical-align: top; white-space: pre;
    }
    /* 드래그 중에는 레이어 전체가 마우스를 받아, 글자 사이·줄 끝 너머로 끌어도 선택이 이어지게 합니다. */
    .itx-layer.itx-dragging, .itx-layer.itx-dragging .itx-line { pointer-events: auto; cursor: text; }
    ::selection { background: rgba(0, 110, 255, 0.35); color: transparent; }
  `;

  function ensureRoot() {
    if (root && root.isConnected) return root;
    if (!root) {
      root = document.createElement('div');
      root.id = '__itx_root';
      shadow = root.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = SHADOW_CSS;
      container = document.createElement('div');
      shadow.append(style, container);
    }
    document.documentElement.appendChild(root);
    return root;
  }

  /** 이벤트 대상(shadow 밖에서는 root로 보임) 또는 shadow 안 노드인지. */
  function inRoot(node) {
    return !!(root && node instanceof Node && (node === root || (container && container.contains(node))));
  }

  function removeEntry(el) {
    const entry = entries.get(el);
    if (!entry) return;
    entry.layer.remove();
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

  function findTarget(event) {
    const t = event.target;
    if (!(t instanceof Element) || inRoot(t)) return null;
    if (isMedia(t)) return t;
    // 투명한 요소가 이미지를 덮고 있는 경우가 많아, 그 지점 아래에 있는 이미지도 찾습니다.
    const stack = document.elementsFromPoint(event.clientX, event.clientY).slice(0, 6);
    for (const el of stack) {
      if (inRoot(el)) continue;
      if (isMedia(el)) return el;
    }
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
    let scaleX;
    let scaleY;
    switch (cs.objectFit) {
      case 'contain': scaleX = scaleY = contain; break;
      case 'cover': scaleX = scaleY = Math.max(box.width / nw, box.height / nh); break;
      case 'none': scaleX = scaleY = 1; break;
      case 'scale-down': scaleX = scaleY = Math.min(1, contain); break;
      default: return box; // fill
    }
    const w = nw * scaleX;
    const h = nh * scaleY;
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
    const left = r.left + px(cs.borderLeftWidth);
    const top = r.top + px(cs.borderTopWidth);
    return {
      left,
      top,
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
      const sr = chrome.dom && chrome.dom.openOrClosedShadowRoot ? chrome.dom.openOrClosedShadowRoot(el) : el.shadowRoot;
      if (sr && sr !== shadow) yield* allElements(sr);
    }
  }

  /** 캡처 영역에 iframe 등 다른 문서를 그리는 요소가 겹치면 true(다른 출처의 화면을 읽지 않기 위해). */
  function framesOverlap(rect) {
    for (const el of allElements(document)) {
      if (!/^(IFRAME|FRAME|EMBED|OBJECT|PORTAL|FENCEDFRAME)$/.test(el.tagName)) continue;
      for (const r of el.getClientRects()) {
        if (r.width && r.height && r.left < rect.left + rect.width && r.right > rect.left && r.top < rect.top + rect.height && r.bottom > rect.top) return true;
      }
    }
    return false;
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
    if (framesOverlap(rect)) {
      return { ok: false, error: '다른 프레임이 겹친 영역은 캡처하지 않습니다', code: 'capture-unavailable' };
    }
    const res = await send({ type: 'ocr-capture', rect, viewportWidth: window.innerWidth });
    if (!res.ok) return res;
    const frac = {
      x: (left - base.left) / base.width,
      y: (top - base.top) / base.height,
      w: rect.width / base.width,
      h: rect.height / base.height,
    };
    return { ok: true, result: res.result, frac };
  }

  async function recognize(el) {
    if (el instanceof HTMLImageElement) {
      const src = el.currentSrc || el.src;
      if (/^(https?|data):/i.test(src)) {
        const res = await send({ type: 'ocr-url', src });
        if (res.ok) return { ok: true, result: res.result, frac: FULL };
        if (res.code !== 'need-capture') return res;
      }
    }
    // blob:, canvas, CSS 배경, 가져오기 실패한 이미지 → 화면 캡처
    return recognizeByCapture(el);
  }

  async function activate(el) {
    if (!enabled || entries.has(el) || inflight.has(el) || !el.isConnected) return;
    const box = baseBox(el);
    if (box.width < MIN_SIZE || box.height < MIN_SIZE) return;
    if (el instanceof HTMLImageElement && !(el.complete && el.naturalWidth)) return;
    inflight.add(el);
    try {
      const res = await recognize(el);
      if (!res.ok) {
        if (res.code === 'host-missing' || res.code === 'host-forbidden') showInstallToast(res.os, res.code);
        return;
      }
      if (!enabled || !el.isConnected) return;
      addEntry(el, res.result, res.frac);
    } finally {
      inflight.delete(el);
    }
  }

  // ---------------------------------------------------------------------------
  // 글자 레이어 만들기

  /** 위→아래, 같은 줄 높이면 왼→오른쪽 순서로 정렬합니다. */
  function orderLines(lines) {
    const sorted = lines
      .filter((l) => l && typeof l.text === 'string' && l.text.trim() && l.w > 0 && l.h > 0)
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

  /** host가 단어별 상자를 주지 않았으면 줄 상자를 글자 수 비율로 나눕니다. */
  function wordsOf(line) {
    if (Array.isArray(line.words) && line.words.length) return line.words;
    const parts = line.text.trim().split(/\s+/);
    const total = parts.reduce((n, p) => n + p.length, 0) + (parts.length - 1);
    const unit = line.w / Math.max(1, total);
    let x = line.x;
    return parts.map((text) => {
      const word = { text, x, y: line.y, w: unit * text.length, h: line.h };
      x += unit * (text.length + 1);
      return word;
    });
  }

  function setImportant(el, styles) {
    for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v, 'important');
  }

  function render(entry, box) {
    const { layer } = entry;
    layer.textContent = '';
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    const W = box.width;
    const H = box.height;
    for (const line of entry.lines) {
      const words = wordsOf(line);
      const top = line.y * H;
      const height = Math.max(1, line.h * H);
      const left = words[0].x * W;
      const fontSize = Math.max(1, height * FONT_RATIO);
      measureCtx.font = `${fontSize}px sans-serif`;

      const div = document.createElement('div');
      div.className = 'itx-line';
      setImportant(div, {
        left: `${left}px`,
        top: `${top}px`,
        // 줄 끝 너머로 드래그해도 그 줄 끝에서 선택이 멈추도록 이미지 오른쪽 끝까지 넓힙니다.
        width: `${Math.max(0, W - left)}px`,
        height: `${height}px`,
        'line-height': `${height}px`,
        'font-size': `${fontSize}px`,
      });

      let cursor = left; // 레이아웃상 현재 x
      words.forEach((word, i) => {
        const x = word.x * W;
        const w = Math.max(1, word.w * W);
        if (i > 0) {
          const gap = document.createElement('span');
          gap.className = 'itx-gap';
          gap.textContent = ' ';
          const gw = Math.max(0, x - cursor);
          setImportant(gap, { width: `${gw}px`, height: `${height}px`, 'margin-left': '0px', 'margin-right': '0px' });
          div.appendChild(gap);
          cursor += gw;
        }
        const span = document.createElement('span');
        span.className = 'itx-word';
        span.textContent = word.text;
        const natural = measureCtx.measureText(word.text).width || 1;
        setImportant(span, {
          height: `${height}px`,
          transform: `scaleX(${w / natural})`,
          'margin-left': '0px',
          // transform은 레이아웃에 반영되지 않으므로 margin으로 차지하는 너비를 w에 맞춥니다.
          'margin-right': `${w - natural}px`,
        });
        div.appendChild(span);
        cursor += w;
      });
      div.appendChild(document.createElement('br'));
      layer.appendChild(div);
    }
  }

  function place(entry, force) {
    const el = entry.el;
    if (!el.isConnected) {
      removeEntry(el);
      return;
    }
    const box = textBox(entry);
    const visible = box.width > 0 && box.height > 0 && el.getClientRects().length > 0;
    entry.layer.style.setProperty('display', visible ? 'block' : 'none', 'important');
    if (!visible) return;
    const rootRect = ensureRoot().getBoundingClientRect();
    setImportant(entry.layer, {
      left: `${box.left - rootRect.left}px`,
      top: `${box.top - rootRect.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    if (force || Math.abs(box.width - entry.w) > 0.5 || Math.abs(box.height - entry.h) > 0.5) {
      entry.w = box.width;
      entry.h = box.height;
      render(entry, box);
    }
  }

  function addEntry(el, result, frac) {
    if (entries.has(el)) return;
    while (entries.size >= MAX_LAYERS) removeEntry(entries.keys().next().value);
    const layer = document.createElement('div');
    layer.className = 'itx-layer';
    const entry = { el, layer, lines: orderLines(result.lines || []), frac, w: 0, h: 0 };
    entries.set(el, entry);
    ensureRoot();
    container.appendChild(layer);
    resizeObserver.observe(el);
    place(entry, true);
  }

  // ---------------------------------------------------------------------------
  // 위치 유지

  let frame = 0;
  function scheduleUpdate() {
    if (frame || !entries.size) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      for (const entry of [...entries.values()]) place(entry, false);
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
  // 마우스 올리기 → OCR

  let hoverTarget = null;
  let hoverTimer = 0;
  let lastMove = 0;
  let pendingMove = null;
  let moveTimer = 0;

  function onHoverMove(e) {
    if (!enabled || dragging) return;
    if (inRoot(e.target)) return; // 글자 위에 있으면 대상 유지
    const target = findTarget(e);
    if (target === hoverTarget) return;
    hoverTarget = target;
    clearTimeout(hoverTimer);
    if (target && !entries.has(target)) {
      hoverTimer = setTimeout(() => {
        if (hoverTarget === target) activate(target);
      }, HOVER_DELAY_MS);
    }
  }

  // 너무 자주 계산하지 않도록 줄이되, 마지막 위치는 반드시 처리합니다(마우스가 멈춘 곳이 기준).
  window.addEventListener('mousemove', (e) => {
    if (!e.isTrusted) return; // 페이지가 만든 가짜 이벤트로는 OCR하지 않음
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
  // 선택·드래그 보호
  // 글자 레이어 위의 이벤트는 페이지 스크립트(링크 이동, 이미지 확대, 선택 막기 등)에 전달하지 않습니다.
  // 레이어는 <img>·<a> 바깥에 있으므로 글자 위 클릭은 링크로 가지 않고,
  // 글자가 없는 곳은 레이어가 마우스를 받지 않아 원래대로 이미지/링크가 클릭됩니다.

  let dragging = null;

  function endDrag() {
    if (dragging) dragging.classList.remove('itx-dragging');
    dragging = null;
  }

  function guard(e) {
    if (!e.isTrusted) return;
    if (e.type === 'mouseup') endDrag();
    if (!inRoot(e.target)) return;
    if (e.type === 'mousedown' && e.button === 0) {
      // closed shadow 밖(window)에서는 대상이 root로 보이므로, 그 지점의 실제 요소를 shadow에서 찾습니다.
      const hit = shadow.elementFromPoint(e.clientX, e.clientY);
      const layer = hit && hit.closest('.itx-layer');
      if (layer) {
        dragging = layer;
        layer.classList.add('itx-dragging');
      }
    }
    if (e.type === 'dragstart') e.preventDefault();
    e.stopImmediatePropagation();
  }

  for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'auxclick', 'selectstart', 'dragstart']) {
    window.addEventListener(type, guard, true);
  }
  window.addEventListener('blur', endDrag);

  // 페이지가 복사를 막아도 글자 레이어 선택은 복사되게 합니다.
  window.addEventListener('copy', (e) => {
    if (!shadow) return;
    // closed shadow 안의 선택은 ShadowRoot.getSelection()(Chromium)으로 읽습니다.
    const sel = typeof shadow.getSelection === 'function' ? shadow.getSelection() : window.getSelection();
    if (!sel || !sel.rangeCount || !inRoot(sel.anchorNode) || !inRoot(sel.focusNode)) return;
    const text = sel.toString();
    if (!text || !e.clipboardData) return;
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  // ---------------------------------------------------------------------------
  // native host 미설치 안내

  function showInstallToast(os, code) {
    if (toastShown || window.top !== window) return;
    toastShown = true;
    const how = code === 'host-forbidden'
      ? '도우미가 이 확장의 ID를 허용하지 않습니다. 설정 화면에 나온 ID를 extension-id.txt에 추가하고 설치 스크립트를 다시 실행하세요.'
      : os === 'win'
      ? '저장소를 내려받아 PowerShell에서 windows\\install.ps1 을 실행하세요.'
      : '저장소를 내려받아 터미널에서 ./install.sh 를 실행하세요.';
    const toast = document.createElement('div');
    toast.id = '__itx_toast';
    const head = code === 'host-forbidden' ? 'OCR 도우미(native host)에 연결할 수 없습니다.' : 'OCR 도우미(native host)가 설치되어 있지 않습니다.';
    toast.textContent = `Image Text: ${head}\n${how}\n(눌러서 설치 안내 열기)`;
    toast.addEventListener('click', () => {
      send({ type: 'open-options' });
      toast.remove();
    });
    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), 12000);
  }
})();
