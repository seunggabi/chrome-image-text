# Image Text

[English](README.md) · 한국어

**[Chrome 웹 스토어](https://chromewebstore.google.com/detail/image-text/mhgilciemehphbkbpbnhbohjdflpbcld)** · **[웨일 스토어](https://store.whale.naver.com/detail/hakcmknfpjaejaklnamaflcmijceolmi)** · [후원](https://github.com/sponsors/seunggabi)

![데모: 이미지 위에 마우스를 올리고 글자를 드래그해 복사한 뒤 붙여넣기](docs/demo.gif)

실제 사이트 예시 — LinkedIn 프로필 배경 사진 속 글자를 드래그해 복사하고 검색창에 붙여넣기:

![LinkedIn 프로필 배경 사진의 글자를 드래그해 복사한 뒤 검색창에 붙여넣는 화면](docs/demo-linkedin.gif)

웹페이지 **이미지 안의 글자를 마우스로 드래그해 선택하고 복사**하는 Chrome 확장입니다(Manifest V3).
macOS의 Live Text처럼 동작하며, 글자 인식(OCR)은 이 컴퓨터 안에서만 합니다(macOS: Apple Vision, Windows: Windows에 들어 있는 OCR).
이미지를 외부 서버로 보내지 않습니다.

## 설치 (macOS)

글자 인식에는 컴퓨터에 작은 OCR 도우미(native messaging host)가 필요해서 두 단계로 설치합니다.

1. 브라우저에 확장을 추가합니다.
   - Chrome·Edge·Brave 등 Chromium 계열 브라우저: [Chrome 웹 스토어](https://chromewebstore.google.com/detail/image-text/mhgilciemehphbkbpbnhbohjdflpbcld)
   - Whale: [웨일 스토어](https://store.whale.naver.com/detail/hakcmknfpjaejaklnamaflcmijceolmi)
2. 터미널을 열고 아래 명령을 실행합니다. 저장소를 내려받고 OCR 도우미를 설치합니다. 도우미는 이 Mac에서 빌드하므로 Xcode Command Line Tools(`swiftc`)가 필요합니다. 첫 줄이 그것을 설치하며, 이미 있으면 건너뛰어도 됩니다.
   ```sh
   xcode-select --install   # Xcode Command Line Tools가 아직 없을 때만
   git clone https://github.com/seunggabi/chrome-image-text.git
   cd chrome-image-text
   ./install.sh
   ```
   도우미는 `~/Library/Application Support/chrome-image-text/`에 설치되고, 설치된 Chromium 계열 브라우저마다
   `NativeMessagingHosts/com.seunggabi.image_text.json` 이 등록됩니다(아래 “지원 브라우저” 참고).

도우미 제거는 `./uninstall.sh`.

### 압축 해제 설치 (개발용)

1번 대신 저장소에서 직접 불러올 수도 있습니다: `chrome://extensions` → 오른쪽 위 **개발자 모드** 켜기 → **압축해제된 확장 프로그램을 로드합니다** → 저장소의 `extension` 폴더 선택.

압축 해제로 설치한 확장의 ID는 `manifest.json`의 `key`로 고정되어 있어(`extension-id.txt`에 적혀 있음) 설치할 때마다 바뀌지 않습니다. 스토어 설치본은 ID가 따로 있습니다(아래 “확장 ID” 참고).

### 설치 (Windows)

1. [Chrome 웹 스토어](https://chromewebstore.google.com/detail/image-text/mhgilciemehphbkbpbnhbohjdflpbcld)나 [웨일 스토어](https://store.whale.naver.com/detail/hakcmknfpjaejaklnamaflcmijceolmi)에서 브라우저에 확장을 추가합니다.
2. PowerShell을 열고 아래 명령을 실행합니다. 컴파일러나 별도 런타임이 필요 없고 관리자 권한도 필요 없습니다.
   ```powershell
   git clone https://github.com/seunggabi/chrome-image-text.git
   cd chrome-image-text
   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1
   ```
   Git이 없으면 이 페이지의 초록색 **Code** 버튼에서 ZIP을 내려받아 압축을 풀고, 그 폴더에서 마지막 줄만 실행합니다.

도우미 제거는 `powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1`.

Windows에서는 도우미가 Windows에 들어 있는 OCR을 쓰는 PowerShell 스크립트입니다. 자세한 내용은 [windows/README.ko.md](windows/README.ko.md)를 보세요. Windows 11의 Chrome과 Whale에서 확장과 함께 동작하는 것을 확인했습니다. 도우미 자가 시험(`windows\test.ps1`)은 한국어·영어 OCR 언어가 설치된 Windows 11 PC에서 한글·한영 혼합 항목까지 통과했고, GitHub Actions의 `windows-latest`에서도 설치·삭제와 함께 통과했습니다(runner에는 한국어 OCR 언어가 없어 영어만). 다른 Windows 버전과 다른 브라우저는 확인하지 않았습니다.

## 사용법

1. 이미지 위에 마우스를 올리고 잠시(약 0.3초) 기다립니다. 그때 그 이미지 하나만 인식합니다.
   - 한 변이 80px보다 작은 이미지는 건너뜁니다.
   - 도우미가 처음 실행될 때는 인식 모델을 불러오느라 수십 초 걸릴 수 있습니다. 그다음부터는 1초 안팎입니다.
2. 글자 위에서는 커서가 I-beam으로 바뀝니다. 드래그해서 선택하고 `Cmd+C`(Windows `Ctrl+C`)로 복사합니다.
   여러 줄을 선택하면 줄바꿈이 그대로 복사됩니다.
3. 글자가 없는 곳을 클릭하면 원래대로 이미지·링크가 클릭됩니다.
4. 툴바 아이콘을 누르면 **현재 사이트에서** 켜고 끌 수 있습니다(꺼진 사이트는 아이콘에 `OFF`).
   도우미가 설치되어 있지 않으면 아이콘을 눌렀을 때 설치 안내 화면이 열립니다.

## 지원 브라우저 (macOS)

`install.sh`는 아래 브라우저 중 사용자 데이터 폴더가 있는 곳(Chrome은 항상)에 host를 등록합니다.
Chromium은 사용자 데이터 폴더 아래 `NativeMessagingHosts/`에서 host manifest를 찾습니다
([chrome_paths.cc](https://chromium.googlesource.com/chromium/src/+/lkgr/chrome/common/chrome_paths.cc)).

| 브라우저 | 위치(`~/Library/Application Support/` 아래) | 근거 |
|---|---|---|
| Google Chrome | `Google/Chrome/NativeMessagingHosts` | [Chrome 문서](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) |
| Chromium | `Chromium/NativeMessagingHosts` | Chrome 문서 |
| Chrome for Testing | `Google/Chrome for Testing/NativeMessagingHosts` | 이 기기의 기본 사용자 데이터 폴더 이름 확인 |
| Microsoft Edge (Beta/Dev/Canary) | `Microsoft Edge[ 채널]/NativeMessagingHosts` | [Edge 문서](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging) |
| Naver Whale | `Naver/Whale/NativeMessagingHosts` | 공식 문서는 찾지 못함. Whale 바이너리에 이 경로 문자열이 있고 폴더가 실제로 존재함. 실측은 아래 참고 |
| Brave | `BraveSoftware/Brave-Browser/NativeMessagingHosts` | 공식 문서 미확인(커뮤니티 정보) |
| Vivaldi | `Vivaldi/NativeMessagingHosts` | 미확인(프로필 위치에서 추정) |
| Arc | `Arc/User Data/NativeMessagingHosts` | 미확인(커뮤니티 정보) |

특정 브라우저에만 등록하려면 `./install.sh chrome whale` 처럼 이름을 적습니다.

**Whale**: `chrome.runtime.connectNative`(native messaging) 지원은 **확인됨(headless)**. Naver Whale 5.41(Chromium 156)에서
별도 프로필·headless로 확장 로드, native host 연결, 교차 출처 이미지 드래그·복사, 화면 캡처 경로를 확인했습니다. 창이 뜨는
일반 모드와 시스템 클립보드 복사는 자동 시험으로 확인하지 않았습니다. `npm test`는 Chrome for Testing에서 돌며, 브랜드
Chrome은 자동 시험하지 않습니다.

## 동작 방식

- **콘텐츠 스크립트** (`extension/content.js`): 사용자가 실제로 마우스를 올린 이미지만 서비스 워커에 OCR 요청합니다.
  돌려받는 것은 **글자가 아니라** 줄 상자 위치와 일회용 토큰뿐이고, 토큰은 메모리에만 둡니다(페이지 문서에 넣지 않음).
  확장 출처의 빈 글자층 프레임(`extension/layer.html`, 주소에 비밀 없음)을 이미지 위에 겹치며, `<img>`를 감싸지 않고 `<html>` 아래 컨테이너에 두어 스크롤·리사이즈·
  이미지 크기 변화와 `object-fit`에 맞춰 위치를 유지합니다. 글자층 프레임에는 줄 상자 근처(12px 여유)만 남기는
  `clip-path`를 걸어, 준비된 뒤로는 그 영역에서만 늘 마우스를 받습니다. 그래서 글자 위에 도착하자마자 눌러도 글자 선택이
  되고(링크로 감싼 이미지 포함), 글자가 없는 곳의 클릭·우클릭은 원래대로 이미지·링크로 갑니다. 글자층 안에서 누르고 있는
  동안에는 글자층이 알려 주는 신호(`itx-press`)로 `clip-path`를 풀어 이미지 전체에서 마우스를 받고(줄 끝 너머로 끌어도
  선택이 이어지게), 떼면 되돌립니다.
- **글자층** (`extension/layer.js`): 임의의 nonce로 서비스 워커에 인사하고 같은 nonce를 부모에게 알립니다. 콘텐츠
  스크립트는 자기가 만든 프레임(`e.source`와 확장 출처 확인)에서 온 nonce만 자기 토큰과 함께 서비스 워커에 넘기고,
  서비스 워커는 같은 탭이고 토큰이 그 탭 것이면 인사를 보낸 바로 그 프레임에만 글자로 답합니다. 글자층은 그렇게 한 번 받은 글자로 PDF.js 텍스트 레이어처럼 줄 상자 높이로
  글자 크기를 정하고 `scaleX`로 너비를 맞춰 단어마다 투명 글자를 그립니다. 선택·하이라이트·복사(`Cmd+C`)는 이 프레임
  안에서 일어나므로 페이지의 `user-select: none`이나 복사 차단과 상관없이 동작합니다.
- **서비스 워커** (`extension/background.js`): 이미지를 `<all_urls>` 권한으로 직접 가져와(교차 출처 이미지도 가능)
  도우미에 보냅니다. `blob:` 이미지·canvas·CSS 배경·로그인해야 보이는 이미지처럼 가져올 수 없는 것은
  `captureVisibleTab`으로 화면의 그 영역을 잘라 보냅니다. 도우미에는 원본 형식과 상관없이 흰 배경에 합성한 불투명
  PNG로 다시 인코딩해 보냅니다. 도우미와는 `connectNative` 포트 하나를 유지하고(끊기면 다시 연결, 5분 쓰지 않으면 끊어
  도우미 종료), 이미지 주소별 결과 캐시(긴 `data:` 주소는 SHA-256 해시 키)와 동시 실행 제한(2개)이 있습니다.
- **크기 제한**: [Chrome 문서](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)에 따르면
  도우미 → Chrome 메시지는 최대 1 MB, Chrome → 도우미 메시지는 최대 64 MiB입니다. 확장은 긴 변을 4096px 이하로,
  base64 길이를 48 MiB 이하로 줄여 보냅니다. 긴 변이 600px보다 작은 이미지는 글자가 너무 작아 잘못 읽거나 놓치므로
  키워서(긴 변 1200px까지, 최대 4배) 보냅니다. 도우미는 응답이 1,000,000바이트를 넘으면 단어별 상자를 빼고,
  그래도 넘으면 오류를 돌려줍니다.
- **도우미** (`host/main.swift`): Apple Vision(`VNRecognizeTextRequest`, 한국어·영어, 정확도 우선)으로 인식하고
  줄·단어 상자를 돌려줍니다. 메시지 형식은 [PROTOCOL.ko.md](PROTOCOL.ko.md).

## 보안 (악의적인 페이지를 전제로 함)

각 항목 끝에 `npm test`로 확인했는지 적었습니다(시험 = 자동 시험으로 확인, 미시험 = 구현만 함).

- **인식한 글자는 페이지 문서에 들어가지 않습니다.** 글자는 확장 출처(다른 출처)의 글자층 프레임 안에만 있어,
  페이지 스크립트는 DOM·`window.find`·`Selection.modify`·`getSelection()`으로 읽지 못합니다(사용자가 드래그로 선택한
  글자도 페이지의 `getSelection()`에는 나타나지 않음). 콘텐츠 스크립트도 글자를 받지 않습니다. (시험)
- **글자층 토큰**은 추측할 수 없는 일회용 값으로 콘텐츠 스크립트 메모리에만 있고(프레임 주소·DOM에 없음), 요청한 탭에
  묶여 있습니다. 페이지가 글자층 프레임과 같은 주소로 자기 프레임을 띄워도 글자를 받지 못하고(시험: 경합, 진짜 프레임을
  없앤 경우 — 이때는 글자층을 정리하고 안내). 글자층은 주소를 읽지 않으므로 주소에 토큰을 붙여 embed 해도 소용이 없고,
  다른 페이지가 띄운 `layer.html`은 그 탭의 콘텐츠 스크립트가 자기 프레임으로 결속하지 않는 한 글자를 받지 못합니다(시험).
  글자층에는 `message` 수신 코드가 없어 부모 페이지의 `postMessage`를 받지 않습니다(미시험).
- **글자층을 건드리는 페이지**: 페이지가 글자층 프레임을 다른 곳으로 이동시키면 글자층을 없애고 안내합니다(시험).
  5초 안에 준비되지 않거나 오류를 알리면 같은 방식으로 끝냅니다(fail closed). 페이지가 글자층 컨테이너 안에 자기
  프레임을 넣어도 확장이 만든 프레임으로 취급하지 않습니다(시험).
- **가짜 이벤트**: 페이지가 만든 마우스 이벤트(`isTrusted`가 false)로는 OCR이 시작되지 않습니다(시험).
- **이미지 가져오기**: 쿠키·인증 정보 없이(`credentials: 'omit'`), 리디렉션을 따르지 않고(`redirect: 'error'` —
  `redirect: 'manual'`로는 `Location`을 읽을 수 없음을 확인함), `http(s)`·`data:` 주소만 가져옵니다(시험: 리디렉션, 쿠키).
  20초 시간 제한과 50 MB 크기 제한(`Content-Length`와 실제 받은 양), 디코드 전 헤더(PNG·GIF·JPEG·WebP)로 본 크기가
  한 변 20000px 또는 6천만 픽셀을 넘으면 거부하는 제한도 있습니다(미시험).
  주소에 적힌 호스트가 IP 문자열(127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, ::1, IPv4 매핑·호환,
  64:ff9b::/96, 2002::/16, fc00::/7, fe80::/10, fec0::/10 등)이거나 점 없는 이름, `localhost`·`.local`·`.lan`·
  `.home.arpa`·`.internal` 등 로컬 이름이면 가져오지 않고 화면 캡처로 넘깁니다(시험: 대표 주소 목록).
  **한계: 공개 도메인이 DNS로 사설 주소에 풀리는 경우(DNS rebinding 포함)는 막지 못합니다**(이때도 쿠키는 보내지 않음).
- **화면 캡처**: 최상위 프레임의 요청만, 캡처 직전에 그 탭이 여전히 같은 창의 활성 탭이고 같은 출처일 때만 합니다.
  대기열을 거치지 않고 즉시 캡처합니다. 캡처할 때는 우리 글자층도 믿지 않아, 그 영역에 걸친 글자층은 먼저 없애고
  프레임 계열 요소(iframe·frame·embed·object 등)가 하나라도 겹치면 캡처하지 않습니다(시험: 페이지가 글자층 프레임을
  이동시킨 직후 그 자리를 캡처하게 하는 경우). 첫 검사부터 캡처 직후 재검사까지 문서 변화를 계속 감시해, 그 사이 프레임
  계열 요소가 추가·변경되었거나 대상 요소의 위치·크기가 달라졌으면 결과를 버립니다(시험: 캡처를 늦춘 뒤 다른 출처 문서를
  덮는 경우, 두 검사 사이에만 iframe을 넣었다 빼는 경우). 캡처 직후 탭이 여전히 같은 창의 활성 탭인지 다시 확인합니다(미시험).
  검사 중 예외가 나면 겹친 것으로 보고 버립니다. 모든 시험 페이지에는 인라인 SVG와 MathML이 있습니다.
  **한계**: 겹침 검사는 요소 상자 기준이라 `-webkit-box-reflect`·`transform` 등으로 다른 문서를 그 위치에 그리는 경우까지
  막는다고 확인하지 않았습니다. 다만 그렇게 인식된 글자도 위와 같이 페이지가 읽을 수는 없습니다.
- **도우미 입력**: PNG만, 한 변 8192px 이하만 받습니다(디코드 전에 확인, 미시험). 응답 1 MB 제한 처리는 한도를 낮춘 빌드로 손으로 확인했습니다(단어 상자 제거 → 그래도 크면 오류).

## 개발

```sh
npm install
npx playwright install chromium   # 처음 한 번
npm test          # 종단 시험(실제 확장 + 실제 도우미, 실제 마우스 드래그·복사)
npm run demo      # docs/demo.gif, docs/store/screenshot-*.png 다시 만들기 (ffmpeg 필요)
npm run package   # 웹 스토어 업로드용 dist/image-text-<버전>.zip (manifest의 key 제거)
npm run icons     # extension/icons/*.png 다시 그리기
```

`npm test`는 Playwright의 Chrome for Testing을 `launchPersistentContext` + `--load-extension`으로 띄우고, 도우미를
시험용 프로필의 `NativeMessagingHosts/`에만 등록합니다(사용자 브라우저 설정은 건드리지 않음). 포트가 다른 로컬
서버 두 개로 교차 출처 페이지를 만들고, 한 줄 일부·여러 줄을 실제 마우스로 드래그한 뒤 `Cmd+C` 한 클립보드 내용을
기대 문자열과 비교합니다. `<a>` 안 이미지(글자 위에 도착하자마자 눌러 끌기 포함), 어두운 테마(`color-scheme: dark`) 페이지에서 글자층이 이미지를
가리지 않는지(스크린샷 픽셀 비교), `user-select:none`·복사 차단 페이지, 엄격한 CSP(`frame-src 'none'`) 페이지,
축소·`object-fit`·스크롤, 투명 PNG, 로그인 필요한 이미지와 `blob:` 이미지(화면 캡처 경로), 도우미 미설치 안내,
그리고 위 보안 동작(`[보안]` 항목)도 시험합니다. `HEADED=1 npm test`로 창을 띄워 볼 수 있습니다
(headless 실행 뒤 macOS 시스템 클립보드가 바뀌지 않은 것은 확인했고, 창을 띄운 실행에서는 바뀔 수 있습니다).
시험은 `--host-resolver-rules`로 `*.site.test`를 127.0.0.1로 돌려 교차 출처 서버를 흉내 냅니다(확장은 loopback
주소를 직접 가져오지 않으므로). 제품 코드에는 시험용 예외가 없습니다. 다만 서비스 워커는 시험 판정용으로 최근 인식
결과 20개를 메모리에만 들고 있습니다(`recentTexts`, 저장·전송하지 않음, 서비스 워커가 끝나면 사라짐).

웹 스토어 등록용 문구는 [docs/store-listing.md](docs/store-listing.md), 개인정보 처리방침은 [docs/privacy.md](docs/privacy.md).

### 확장 ID

`extension-id.txt`에는 한 줄에 확장 ID 하나씩 여러 개를 적을 수 있습니다(개발용 고정 ID, 웹 스토어가 부여한 ID 등).
설치 스크립트는 적힌 ID를 모두 도우미의 `allowed_origins`에 넣습니다. 지금은 개발용 고정 ID(`dpikobefnfnbdecpifpaaokajlbbcodf`),
Chrome 웹 스토어 ID(`mhgilciemehphbkbpbnhbohjdflpbcld`), 웨일 스토어 ID(`hakcmknfpjaejaklnamaflcmijceolmi`)가 적혀 있습니다.
ID를 더 추가했다면 설치 스크립트를 다시 실행하세요.

## 알려진 한계

- `overflow: hidden` 등으로 잘린 이미지에서도 글자 레이어는 잘리지 않습니다.
- 회전된 글자, 세로쓰기는 고려하지 않습니다(상자는 수평으로 둡니다).
- iframe 안의 `blob:`·canvas·CSS 배경 이미지는 화면 캡처를 쓸 수 없어 인식하지 않습니다(일반 이미지 주소는 됩니다).
- 화면 캡처 경로는 화면에 보이는 부분만 인식합니다.
- 내부망 차단의 한계, 화면 캡처 겹침 검사의 한계는 위 “보안” 절 참고.
- 페이지는 글자의 내용은 읽지 못하지만 다음은 알 수 있습니다: 글자층이 생겼는지·실패했는지(= 그 이미지에 글자가
  있는지), 줄 상자 위치(글자층 프레임의 `clip-path` 스타일로 바로 읽힘), 마우스가 줄 상자 위에 있는지(그동안 페이지에
  마우스 이벤트가 가지 않으므로), 글자 위에서 누르고 뗀 때(글자층이 부모에게 보내는 `itx-press` 신호와 `clip-path` 변화),
  글자층 프레임과 그 nonce.
- 누름·뗌에 따른 `clip-path` 풀기·되돌리기는 메시지 왕복과 화면 갱신 뒤에 반영됩니다. 그래서 누르자마자 줄 끝 너머로
  아주 빠르게 끌면 끝부분이 선택되지 않거나, 뗀 직후 글자 없는 곳을 바로 누르면 그 클릭이 링크 대신 글자층으로 갈 수
  있습니다(둘 다 미시험).
- 줄 상자에서 12px 안쪽의 클릭은 글자가 없어도 링크·이미지 대신 글자층이 받습니다. 페이지는 자기 문서 안에 있는 글자층
  프레임의 스타일(`clip-path`·`pointer-events`)을 바꿔 글자층이 마우스를 더 넓게 받거나 못 받게 할 수 있습니다. 그래도
  글자층은 다른 출처 문서라 페이지가 글자나 그 안의 선택을 읽게 되지는 않습니다(미시험: 페이지가 스타일을 바꾸는 경우).
- 페이지는 글자층 프레임을 없애거나 옮겨 글자층을 못 쓰게 할 수 있습니다(이때 글자층을 정리하고 안내).
- 페이지의 보안 정책 때문에 글자층이 막히는 경우는 재현하지 못했습니다(`frame-src 'none'` 페이지에서도 글자층이 정상으로
  떴습니다). 막히면 위의 fail closed 처리(5초 뒤 제거·안내)를 따르며, 이 처리 자체는 프레임 이동으로 시험했습니다.
- 캡처 구간 감시는 문서의 DOM 변화(MutationObserver)로 합니다. MutationObserver는 shadow root(열린 것·닫힌 것 모두) 안의
  변화를 보지 못합니다. shadow root 안에 넣은 프레임, 프레임이 아닌 조상 요소의
  스타일 변화로 잠깐 보였다가 다시 숨겨진 프레임처럼 감시가 보지 못하는 변화는 재검사 시점의 전수 조사로만 잡으므로,
  두 검사 사이에만 나타났다 사라지면 놓칠 수 있습니다. 감시 중에 다른 이미지의 글자층이 생겨도 안전하게 결과를 버립니다.
- 사이트별 끄기는 하위 프레임에도 최상위 페이지 기준으로 적용하고, 긴 `data:` 주소는 해시로 캐시하며, 5분 동안 쓰지 않으면
  도우미 연결을 끊습니다(모두 미시험).
- **sandbox 문서(상자 방식)**: CSP `sandbox`가 붙은 문서(예: raw.githubusercontent.com에서 이미지를 직접 연 탭)는 하위
  프레임도 sandbox를 물려받아 글자층 프레임의 스크립트가 돌지 않습니다. 출처가 opaque인 문서에서는 프레임 대신 글자 없는 상자만으로 선택을 그리는 상자 방식으로 씁니다(시험: sandbox 이미지
  문서, sandbox HTML, `sandbox allow-scripts`). 이때 콘텐츠 스크립트는 글자 없이 줄·단어 상자만 갖고, `Cmd+C`를 누르면
  선택 범위(줄·단어 번호)만 서비스 워커에 보내 서비스 워커가 offscreen 문서로 클립보드에 씁니다. 페이지의 `copy` 이벤트를
  거치지 않으며 글자는 페이지 문서에 들어가지 않습니다(시험: `window.find`+`modify`, `getSelection`, DOM·속성 전수).
  한계:
  - 선택은 단어 단위입니다(글자 단위 아님). 단어 상자는 도우미가 준 실제 단어 상자만 쓰고, 없으면(예: 응답이 커서
    도우미가 단어 상자를 뺀 경우) 글자 수로 상자를 만들지 않고 줄 단위로만 선택합니다(시험). 오른쪽 클릭 메뉴의 "복사"는
    지원하지 않고 `Cmd+C`/`Ctrl+C`만 됩니다.
  - hit 영역과 하이라이트는 닫힌 shadow root 안에 있어 페이지 스크립트가 DOM으로는 찾지 못합니다(시험: 페이지 DOM에는
    host 요소만 보임). 이것은 노출면을 줄일 뿐 기밀 경계가 아닙니다. 페이지는 host 요소(이미지 위치·크기)를 보고,
    `elementFromPoint` 등으로 마우스를 받는 줄 상자 위치를 알아낼 수 있으며, `Cmd+C`를 눌렀다는 것도 알 수 있습니다
    (무엇이 복사됐는지는 모름). 또 상자 방식의 드래그는 페이지 문서 안에서 일어나므로 페이지는 누른 곳·끈 곳·뗀 곳의
    좌표를 그대로 받고, 그것으로 선택 범위(어느 줄의 어디쯤)를 추정할 수 있습니다. 단어 상자 경계를 그 밖의 경로로 알아낼
    수 없는지는 미시험입니다.
  - 출처가 있는 문서에서 글자층 프레임이 1.5초 안에 인사하지 않으면 상자 방식으로 낮추지 않고 글자층을 닫습니다
    (`sandbox allow-same-origin`만 붙은 문서 등은 지원하지 않음, 미시험).
  - 상자 방식의 복사용 토큰은 그 탭의 서비스 워커 메모리에만 있고(최대 100개), 이미지가 사라지는 등으로 콘텐츠
    스크립트가 그 상자를 없애면 바로 지웁니다(시험). 마지막으로 쓴(만든·복사한) 뒤 5분이 지나면 복사에 쓸 수 없고, 다음
    정리(새 인식·상자 방식 요청) 때 지워집니다(시험: 시각을 앞당겨 확인). 수명은 복사할 때만 늘어나며 드래그(선택)로는
    늘어나지 않습니다. 5분은 도우미 연결을 끊는 시간과 같습니다. 읽고 고르고 복사하는 데 1분
    (글자층 토큰 수명)으론 모자라고, 더 길게 두어도 쉬는 서비스 워커는 브라우저가 끝낼 수 있어 그 시간만큼 남는다고 볼 수
    없기 때문입니다(서비스 워커가 도우미 연결 동안 유지된다는 점은 미시험). 수명이 지난 뒤 첫 `Cmd+C`는 복사되지 않으며, 그 상자는 없어지고 다시 마우스를 올리면 새로 만듭니다(시험).
    탭을 닫거나 다른 페이지로 이동하면 알림이 없으므로, 그 토큰은 수명이 지난 뒤 다음 정리(새 인식·상자 방식 요청) 때까지
    메모리에 남습니다(미시험).

## 후원

Image Text가 도움이 되었다면 [GitHub Sponsors](https://github.com/sponsors/seunggabi)로 개발을 후원할 수 있습니다.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=seunggabi/chrome-image-text&type=Date)](https://star-history.com/#seunggabi/chrome-image-text&Date)

## 라이선스

[MIT](LICENSE) © 2026 seunggabi
