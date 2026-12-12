# Chrome 웹 스토어 등록 문구

업로드 파일: `npm run package` → `dist/image-text-<버전>.zip` (manifest의 `key` 필드를 뺀 것).

> `key` 처리 근거: [manifest key 문서](https://developer.chrome.com/docs/extensions/reference/manifest/key)는 개발용으로 ID를 고정하는 방법만 설명하며, 업로드본에서 빼야 한다는 문장은 공식 문서에서 **확인하지 못했습니다**. 첫 업로드 때 "key field is not allowed in manifest." 로 거부되었다는 보고([chromium-extensions 그룹](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/x_NBS6_-NKs))가 있어 안전하게 업로드본에서는 뺍니다. 스토어가 부여한 ID는 개발용 ID와 다르므로, 게시 후 그 ID를 `extension-id.txt`에 한 줄 추가해야 도우미가 스토어 버전을 허용합니다.

## 이름

Image Text

## 짧은 설명 (manifest `description`, 132자 이내)

웹페이지 이미지 안의 글자를 드래그해 선택하고 복사합니다. macOS의 Live Text처럼, 글자 인식은 기기 안에서만 합니다.

## 상세 설명 (한국어)

웹페이지 이미지 안의 글자를 일반 텍스트처럼 마우스로 드래그해 선택하고 Cmd+C / Ctrl+C로 복사할 수 있습니다. macOS의 Live Text처럼 동작합니다.

- 이미지 위에 마우스를 잠시 올려 두면 그 이미지의 글자를 인식합니다. 페이지의 모든 이미지를 미리 인식하지 않습니다.
- 여러 줄을 선택하면 줄바꿈과 읽기 순서가 그대로 복사됩니다.
- 링크가 걸린 이미지에서도 글자는 드래그로 선택되고, 글자가 없는 곳을 클릭하면 원래대로 링크가 열립니다.
- 선택을 막아 둔 페이지(user-select: none)에서도 이미지 글자는 선택·복사됩니다.
- 툴바 아이콘으로 사이트별로 켜고 끌 수 있습니다.

글자 인식은 이 컴퓨터 안에서만 이루어집니다(macOS의 Apple Vision, Windows의 내장 OCR). 이미지를 외부 서버로 보내지 않으며, 인식한 글자는 확장 안의 글자층에만 있어 방문한 웹페이지가 읽을 수 없습니다.

※ macOS와 Windows 11에서 동작합니다.

※ 이 확장은 글자 인식을 위해 컴퓨터에 작은 도우미 프로그램(native messaging host)이 필요합니다. 설치 후 안내 화면에 나오는 방법(https://github.com/seunggabi/chrome-image-text )으로 한 번 설치하세요. 무료·오픈소스(MIT)입니다.

## Detailed description (English)

Select text inside images on any web page by dragging with the mouse, then copy it with Cmd+C / Ctrl+C — like Live Text on macOS.

- Hover over an image for a moment and its text is recognized. Images are not scanned in advance.
- Multi-line selections keep line breaks and reading order.
- Works on linked images: dragging selects text, while clicking an empty area still follows the link.
- Works even on pages that disable text selection.
- Turn it on or off per site from the toolbar icon.

Text recognition runs entirely on your computer (Apple Vision on macOS, the built-in OCR on Windows). The extension does not send images to any server, and the recognized text lives only in the extension's own text layer, which the web page cannot read.

Works on macOS and Windows 11.

Note: a small local helper (native messaging host) is required for OCR. The options page links to the install instructions (https://github.com/seunggabi/chrome-image-text ). Free and open source (MIT).

## 단일 목적 설명 (Single purpose)

웹페이지 이미지 안의 글자를 기기 안에서 인식해, 사용자가 마우스로 드래그해 선택하고 복사할 수 있게 합니다.

(EN) Let users select and copy text inside web page images by recognizing the text locally on their device.

## 권한 사용 사유

manifest의 권한은 `nativeMessaging`, `storage`, `offscreen`, `clipboardWrite`, 호스트 권한 `<all_urls>`, 그리고 모든 URL에 대한 콘텐츠 스크립트입니다.

| 권한 | 사유 |
|---|---|
| `nativeMessaging` | 글자 인식(OCR)을 기기 안의 도우미 프로그램(macOS Apple Vision 등)에 맡기기 위해 씁니다. 이미지를 외부 서버로 보내지 않기 위한 방식입니다. |
| `storage` | 사용자가 꺼 둔 사이트 목록을 기기에 저장합니다. |
| `offscreen`, `clipboardWrite` | 보안 설정(sandbox) 때문에 글자층 프레임을 쓸 수 없는 페이지(예: 이미지를 새 탭에서 직접 연 경우)에서, 사용자가 선택하고 Cmd+C를 누른 글자를 클립보드에 쓰기 위해서만 씁니다. 인식한 글자를 웹페이지에 넣지 않으려고 확장의 보이지 않는 문서에서 복사합니다. |
| 호스트 권한 `<all_urls>` | (1) 사용자가 마우스를 올린 이미지의 원본 바이트를 서비스 워커에서 쿠키 없이 가져오기 위해 씁니다(주소에 적힌 호스트가 IP 문자열·로컬 이름 등 내부망이면 가져오지 않음). 이미지는 대부분 페이지와 다른 출처(CDN)에 있어, 페이지 안 canvas로는 교차 출처 제한 때문에 읽을 수 없습니다. (2) `blob:`·canvas·CSS 배경, 로그인해야 보이는 이미지처럼 주소로 가져올 수 없는 이미지는 `chrome.tabs.captureVisibleTab`으로 화면의 그 영역만 잘라 인식하는데, 이 API에 호스트 권한이 필요합니다. (3) 어느 사이트의 이미지에서든 글자 레이어를 띄우기 위해 콘텐츠 스크립트를 모든 페이지에 넣습니다. 이미지 가져오기·캡처는 사용자가 이미지 위에 마우스를 올렸을 때 그 이미지 하나에 대해서만 합니다. |

(EN)
- `nativeMessaging`: OCR is performed by a local helper program (Apple Vision on macOS) so the extension does not send images off the device.
- `storage`: stores the list of sites where the user turned the extension off.
- `offscreen`, `clipboardWrite`: on pages whose security settings (sandbox) block the extension's text-layer frame (for example an image opened directly in its own tab), copy the text the user selected and copied with Cmd+C to the clipboard from an extension offscreen document, so the recognized text never enters the web page.
- `<all_urls>` host permission: (1) fetch the bytes of the image the user hovers, from the service worker, without cookies/credentials (URLs whose host is a private/loopback IP literal or a local name are not fetched) — most images are served from other origins (CDNs), and canvas access in the page is blocked by cross-origin rules; (2) `chrome.tabs.captureVisibleTab` for images that cannot be fetched (blob:, canvas, CSS backgrounds, and images that require the user to be logged in, since the extension fetches without cookies), cropping only that image's area; (3) run the overlay content script on any site. Fetch/capture happens only for the single image the user hovers.

## 원격 코드 사용 여부

아니요. 모든 코드는 확장 패키지 안에 있으며, 원격 스크립트를 불러오거나 `eval` 등으로 실행하지 않습니다.

(EN) No, I am not using remote code. All JavaScript is bundled in the package; nothing is fetched and executed at runtime.

## 데이터 사용 고지

- 수집하는 데이터 유형: **없음** (모든 체크박스 해제). 이미지와 인식한 글자는 기기 안에서만 처리하고 개발자나 제3자에게 보내지 않습니다.
- 다음 세 가지 준수 항목에 모두 체크:
  - 승인된 사용 사례 외의 목적으로 사용자 데이터를 제3자에게 판매하거나 전송하지 않습니다.
  - 단일 목적과 관련 없는 목적으로 사용자 데이터를 사용하거나 전송하지 않습니다.
  - 신용도 판단이나 대출 목적으로 사용자 데이터를 사용하거나 전송하지 않습니다.
- 개인정보 처리방침 URL: `docs/privacy.md` 를 공개 주소로 올린 것 (예: https://github.com/seunggabi/chrome-image-text/blob/main/docs/privacy.md )

## 이미지 규격과 준비물

출처: [Store listing 문서](https://developer.chrome.com/docs/webstore/cws-dashboard-listing), [Supplying images](https://developer.chrome.com/docs/webstore/images)

| 항목 | 규격(공식 문서) | 이 저장소 |
|---|---|---|
| 아이콘 | 128x128 PNG, 확장 zip 안에 포함 | `extension/icons/icon128.png` (16/32/48도 포함) |
| 스크린샷 | 1280x800 또는 640x400, 최소 1장·최대 5장 ("At least one 1280x800 px or 640x400 px screenshot, up to 5 total.") | `docs/store/screenshot-1.png`, `screenshot-2.png` (1280x800 PNG) |
| 작은 프로모 타일(선택) | 440x280 PNG 또는 JPEG | 만들지 않음 |
| 마키 프로모 타일(선택) | 1400x560 PNG 또는 JPEG | 만들지 않음 |

- 스크린샷 파일 형식(PNG/JPEG 등)과 GIF 허용 여부는 공식 문서에 적혀 있지 않아 **미확인**입니다. 그래서 스크린샷은 PNG로 만들었고, 움직이는 데모(`docs/demo.gif`)는 README용입니다.
- 스크린샷·GIF는 `npm run demo`로 실제 확장 동작을 녹화해 다시 만들 수 있습니다.
