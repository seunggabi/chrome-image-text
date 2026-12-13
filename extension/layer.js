// 글자층(확장 출처 프레임). 콘텐츠 스크립트가 이미지 위에 이 프레임을 겹쳐 놓습니다.
// - 글자는 서비스 워커에서 한 번만 받아 옵니다. 이 프레임이 서비스 워커에 임의의 nonce로 인사(layer-hello)하고 같은 nonce를
//   부모에게 알리면, 이 프레임을 만든 콘텐츠 스크립트가 그 nonce와 자기 토큰을 서비스 워커에 넘겨 묶습니다. 서비스 워커는
//   인사를 보낸 바로 이 프레임에만 글자로 답합니다. 주소에는 비밀이 없고, 부모(페이지)가 보내는 postMessage는 받지 않습니다.
// - 페이지는 다른 출처인 이 문서의 글자·선택을 읽을 수 없습니다. 복사(Cmd+C)도 이 문서 안에서 일어납니다.
// - 부모에게는 비밀이 아닌 신호만 보냅니다: 인사(itx-hello, nonce), 준비됨(itx-layer-ready), 누름·뗌(itx-press), 선택 있음·없음(itx-selection),
//   실패(itx-layer-error). 이 프레임이 마우스를 받는 영역은 부모(콘텐츠 스크립트)가 줄 상자 위치로 정한 clip-path이고,
//   여기서 누른 동안에는 부모가 clip-path를 풀어 줄 끝 너머로 끌어도 이 프레임이 계속 받습니다.
// - PDF.js 텍스트 레이어처럼 줄 상자 높이로 글자 크기를 정하고 scaleX로 너비를 맞추며, 줄 끝에 <br>을 넣어
//   복사 결과가 줄 단위로 나뉘게 합니다.

(() => {
  const FONT_RATIO = 0.85; // 줄 높이 대비 글자 크기
  let lines = null;
  let dragging = false;
  let measureCtx = null;

  function tell(type, extra) {
    if (window.parent !== window) window.parent.postMessage({ type, ...extra }, '*');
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

  function render() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    document.body.textContent = '';
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    for (const line of lines) {
      const words = wordsOf(line);
      const top = line.y * H;
      const height = Math.max(1, line.h * H);
      const left = words[0].x * W;
      const fontSize = Math.max(1, height * FONT_RATIO);
      measureCtx.font = `${fontSize}px sans-serif`;

      const div = document.createElement('div');
      div.className = 'itx-line';
      Object.assign(div.style, {
        left: `${left}px`,
        top: `${top}px`,
        // 줄 끝 너머로 드래그해도 그 줄 끝에서 선택이 멈추도록 프레임 오른쪽 끝까지 넓힙니다.
        width: `${Math.max(0, W - left)}px`,
        height: `${height}px`,
        lineHeight: `${height}px`,
        fontSize: `${fontSize}px`,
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
          // 단어와 같은 방식(scaleX + margin)으로 공백 하나를 사이 너비에 맞춥니다. 고정 너비 상자를 쓰면 공백 글자의
          // 선택 영역이 옆 단어와 겹쳐 하이라이트가 진하게 겹쳐 보입니다.
          const spaceW = measureCtx.measureText(' ').width || 1;
          Object.assign(gap.style, { height: `${height}px`, transform: `scaleX(${gw / spaceW})`, marginRight: `${gw - spaceW}px` });
          div.appendChild(gap);
          cursor += gw;
        }
        const span = document.createElement('span');
        span.className = 'itx-word';
        span.textContent = word.text;
        const natural = measureCtx.measureText(word.text).width || 1;
        Object.assign(span.style, {
          height: `${height}px`,
          transform: `scaleX(${w / natural})`,
          // transform은 레이아웃에 반영되지 않으므로 margin으로 차지하는 너비를 w에 맞춥니다.
          marginRight: `${w - natural}px`,
        });
        div.appendChild(span);
        cursor += w;
      });
      div.appendChild(document.createElement('br'));
      document.body.appendChild(div);
    }
  }

  // 드래그 중에는 크기가 바뀌어도 다시 그리지 않습니다(선택이 풀리지 않게).
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    tell('itx-press', { pressed: true });
  }, true);
  document.addEventListener('mouseup', () => {
    dragging = false;
    tell('itx-press', { pressed: false });
  }, true);
  // 이 문서 안에 선택이 있는지(글자 없이 참·거짓만) 부모에게 알립니다. 선택해 둔 글자층을 다시 인식하느라 없애지 않게 합니다.
  let selected = false;
  document.addEventListener('selectionchange', () => {
    const now = !!String(window.getSelection());
    if (now === selected) return;
    selected = now;
    tell('itx-selection', { selected });
  });
  // 포커스가 페이지로 넘어가면 부모는 이 선택을 더 쓰지 않는 것으로 봅니다. 돌아와 선택을 바꾸면 다시 알리도록 맞춥니다.
  window.addEventListener('blur', () => { selected = false; });
  // 이미지처럼 끌어 옮겨지지 않게
  document.addEventListener('dragstart', (e) => e.preventDefault(), true);

  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  chrome.runtime.sendMessage({ type: 'layer-hello', nonce }, (res) => {
    if (chrome.runtime.lastError || !res || !res.ok || !Array.isArray(res.lines)) {
      tell('itx-layer-error');
      return;
    }
    lines = res.lines;
    render();
    window.addEventListener('resize', () => {
      if (!dragging && !String(window.getSelection())) render();
    });
    tell('itx-layer-ready');
  });
  tell('itx-hello', { nonce });
})();
