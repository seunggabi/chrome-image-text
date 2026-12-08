# Image Text

![데모: 이미지 위에 마우스를 올리고 글자를 드래그해 복사한 뒤 붙여넣기](docs/demo.gif)

웹페이지 **이미지 안의 글자를 마우스로 드래그해 선택하고 복사**하는 Chrome 확장입니다(Manifest V3).
macOS의 Live Text처럼 동작하며, 글자 인식(OCR)은 이 컴퓨터 안에서만 합니다. macOS에서는 Apple Vision을,
Windows에서는 `windows/` 폴더의 도우미를 씁니다. 이미지를 외부 서버로 보내지 않습니다.

## 설치 (macOS)

1. 저장소를 내려받고 OCR 도우미(native messaging host)를 설치합니다. Xcode Command Line Tools(`swiftc`)가 필요합니다.
   ```sh
   git clone https://github.com/seunggabi/chrome-image-text.git
   cd chrome-image-text
   ./install.sh
   ```
   도우미는 `~/Library/Application Support/chrome-image-text/`에 설치되고, 설치된 Chromium 계열 브라우저마다
   `NativeMessagingHosts/com.seunggabi.image_text.json` 이 등록됩니다(아래 “지원 브라우저” 참고).
2. `chrome://extensions` → 오른쪽 위 **개발자 모드** 켜기 → **압축해제된 확장 프로그램을 로드합니다** → 저장소의 `extension` 폴더 선택.

확장 ID는 `manifest.json`의 `key`로 고정되어 있어(`extension-id.txt`) 압축 해제 설치에서도 바뀌지 않습니다.
제거는 `./uninstall.sh`.

### 설치 (Windows)

[windows/README.md](windows/README.md)를 보세요(`windows\install.ps1`).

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
| Naver Whale | `Naver/Whale/NativeMessagingHosts` | 공식 문서 **미확인**. Whale 바이너리에 이 경로 문자열이 있고 폴더가 실제로 존재함 |
| Brave | `BraveSoftware/Brave-Browser/NativeMessagingHosts` | 공식 문서 미확인(커뮤니티 정보) |
| Vivaldi | `Vivaldi/NativeMessagingHosts` | 미확인(프로필 위치에서 추정) |
| Arc | `Arc/User Data/NativeMessagingHosts` | 미확인(커뮤니티 정보) |

특정 브라우저에만 등록하려면 `./install.sh chrome whale` 처럼 이름을 적습니다.

**Whale**: Whale의 확장 API에서 `chrome.runtime.connectNative`(native messaging)를 지원한다는 공식 문서는
**확인하지 못했습니다(미확인)**. 이 저장소의 자동 시험은 Chrome for Testing에서만 돌렸고 Whale에서는 돌리지 않았습니다.

## 동작 방식

- **콘텐츠 스크립트** (`extension/content.js`): 마우스를 올린 이미지를 서비스 워커에 OCR 요청하고, 결과로
  투명한 글자 레이어를 만듭니다. 레이어는 `<img>`를 감싸지 않고 `<html>` 아래 컨테이너에 두며,
  스크롤·리사이즈·이미지 크기 변화와 `object-fit`에 맞춰 위치를 유지합니다. PDF.js 텍스트 레이어처럼 글자 상자
  높이로 글자 크기를 정하고 `scaleX`로 너비를 맞추며, 단어마다 상자를 둡니다. 페이지가 `user-select: none`이거나
  선택·복사를 막아도 글자 레이어는 선택·복사됩니다.
- **서비스 워커** (`extension/background.js`): 이미지를 `<all_urls>` 권한으로 직접 가져와(교차 출처 이미지도 가능)
  도우미에 보냅니다. `blob:` 이미지·canvas·CSS 배경처럼 가져올 수 없는 것은 `captureVisibleTab`으로 화면의 그 영역을
  잘라 보냅니다. 도우미와는 `connectNative` 포트 하나를 계속 유지하고, 끊기면 다시 연결합니다. 이미지 주소별
  결과 캐시와 동시 실행 제한(2개)이 있습니다. 도우미에는 원본 형식과 상관없이 흰 배경에 합성한 불투명 PNG로 다시
  인코딩해 보냅니다.
- **보안**(악의적인 페이지를 전제로 함)
  - 이미지는 쿠키·인증 정보 없이(`credentials: 'omit'`) `http(s)`·`data:` 주소만 가져오고, loopback·사설·link-local
    주소(127.0.0.1, localhost, 10/8, 172.16/12, 192.168/16, 169.254/16, ::1, fc00::/7, fe80::/10 등)는 가져오지 않습니다.
    로그인해야 보이는 이미지는 가져오기가 실패하므로 화면 캡처로 인식합니다.
  - 화면 캡처는 최상위 프레임의 요청만 받고, 캡처 직전에 그 탭이 여전히 같은 창의 활성 탭이고 같은 출처인지
    확인합니다. 캡처 영역에 iframe 등 다른 문서가 겹치면 캡처하지 않습니다.
  - 인식한 글자는 닫힌(closed) shadow root 안에만 두어 페이지 스크립트가 DOM으로 읽을 수 없습니다.
  - 페이지가 만든 가짜 마우스 이벤트(`isTrusted`가 false)로는 OCR이 시작되지 않습니다.
  - 도우미는 PNG만, 한 변 8192px 이하만 받습니다(디코드 전에 확인).
- **크기 제한**: [Chrome 문서](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)에 따르면
  도우미 → Chrome 메시지는 최대 1 MB, Chrome → 도우미 메시지는 최대 64 MiB입니다. 확장은 긴 변을 4096px 이하로,
  base64 길이를 48 MiB 이하로 줄여 보냅니다.
- **도우미** (`host/main.swift`): Apple Vision(`VNRecognizeTextRequest`, 한국어·영어, 정확도 우선)으로 인식하고
  줄·단어 상자를 돌려줍니다. 메시지 형식은 [PROTOCOL.md](PROTOCOL.md).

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
서버 두 개로 교차 출처 페이지를 만들고, 한 줄 일부·여러 줄 드래그 결과를 `getSelection().toString()`과 클립보드
양쪽에서 기대 문자열과 비교합니다. `<a>` 안 이미지, `user-select:none` 페이지, 축소·`object-fit`·스크롤,
`blob:` 이미지(화면 캡처 경로), 도우미 미설치 안내도 시험합니다. `HEADED=1 npm test`로 창을 띄워 볼 수 있습니다
(headless 실행 뒤 macOS 시스템 클립보드가 바뀌지 않은 것은 확인했고, 창을 띄운 실행에서는 바뀔 수 있습니다).
시험은 `--host-resolver-rules`로 `*.site.test`를 127.0.0.1로 돌려 교차 출처 서버를 흉내 냅니다(확장은 loopback
주소를 직접 가져오지 않으므로). 제품 코드에는 시험용 예외가 없습니다.

웹 스토어 등록용 문구는 [docs/store-listing.md](docs/store-listing.md), 개인정보 처리방침은 [docs/privacy.md](docs/privacy.md).

### 확장 ID

`extension-id.txt`에는 한 줄에 확장 ID 하나씩 여러 개를 적을 수 있습니다(개발용 고정 ID, 웹 스토어가 부여한 ID 등).
설치 스크립트는 적힌 ID를 모두 도우미의 `allowed_origins`에 넣습니다. 웹 스토어 ID가 정해지면 한 줄 추가하고
설치 스크립트를 다시 실행하세요.

## 알려진 한계

- `overflow: hidden` 등으로 잘린 이미지에서도 글자 레이어는 잘리지 않습니다.
- 회전된 글자, 세로쓰기는 고려하지 않습니다(상자는 수평으로 둡니다).
- iframe 안의 `blob:`·canvas·CSS 배경 이미지는 화면 캡처를 쓸 수 없어 인식하지 않습니다(일반 이미지 주소는 됩니다).
- 화면 캡처 경로는 화면에 보이는 부분만 인식합니다.
- 내부망 차단은 주소에 적힌 호스트 이름(IP 문자열·localhost)으로만 판단합니다. 공개 도메인이 사설 IP로 풀리는
  경우(DNS rebinding)는 막지 못합니다(쿠키는 보내지 않음).
- 사용자가 글자를 드래그해 선택하면, 그 선택된 글자는 페이지도 `window.getSelection()`으로 읽을 수 있습니다
  (일반 텍스트 선택과 같음). 선택하지 않은 글자는 읽을 수 없습니다. 페이지는 글자 상자의 위치(어디에 글자가
  있는지)는 마우스 판정으로 알 수 있습니다.

## 라이선스

[MIT](LICENSE) © 2026 seunggabi
