# Windows native messaging host

[English](README.md) · 한국어

Chrome·Edge·Whale 확장이 이미지 속 글자를 읽을 때 쓰는 Windows용 host입니다. OCR은 Windows에 들어 있는 `Windows.Media.Ocr.OcrEngine`(WinRT)으로 합니다. 클라우드나 Tesseract는 쓰지 않습니다.

메시지 형식은 저장소 루트 [`PROTOCOL.ko.md`](../PROTOCOL.ko.md)를 따릅니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `host.ps1` | host 본체(Windows PowerShell 5.1). stdin/stdout 바이너리 프레임, OCR, 로그 |
| `host.bat` | 브라우저가 실행하는 래퍼. `powershell.exe -ExecutionPolicy Bypass -File host.ps1` |
| `install.ps1` | host 설치: 파일 복사, manifest 작성, 레지스트리 등록, OCR 언어 확인 |
| `uninstall.ps1` | host 제거 |
| `test.ps1` | 자가 시험. 시험 이미지를 그려 실제 프레임으로 host에 보내고 결과를 확인 |
| `ci-windows.yml.example` | GitHub Actions `windows-latest`에서 자가 시험을 돌리는 workflow 초안 |

## 왜 PowerShell 스크립트인가

- Windows 10/11에는 Windows PowerShell 5.1(.NET Framework 4.x)이 항상 들어 있습니다. 이걸로 WinRT를 부를 수 있어서 컴파일러, .NET SDK, 별도 런타임을 설치하지 않아도 됩니다.
- .NET 5부터 WinRT 기본 지원이 빠져서(Microsoft Learn "Built-in support for WinRT is removed from .NET") .NET 위에서 도는 PowerShell 7(`pwsh`)은 이 방식으로 WinRT를 부를 수 없습니다. 그래서 `host.bat`은 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`(5.1)를 직접 지정합니다.
- Chrome은 `.exe`가 아닌 host를 `%COMSPEC% /d /s /c "<host.bat> <origin> --parent-window=N" < 입력파이프 > 출력파이프`로 실행합니다(Chromium 소스 `chrome/browser/extensions/api/messaging/launch_context_win.cc`). 그래서 `.bat` 래퍼가 그대로 동작합니다.
- 단점: 처음 뜰 때 PowerShell과 WinRT를 불러오느라 1~2초쯤 걸립니다. 확장이 `connectNative` 포트를 열어 두므로 처음 한 번만 기다리면 됩니다.

## 설치

1. 확장을 브라우저에 먼저 설치하고 확장 ID를 확인합니다(`chrome://extensions`, `edge://extensions`, `whale://extensions`).
2. 저장소 루트 `extension-id.txt`에 ID를 한 줄에 하나씩 적습니다. 빈 줄은 건너뛰고, `#` 뒤는 주석으로 보고 무시합니다(PROTOCOL.md). 웹 스토어 ID와 개발용(압축 해제) ID를 모두 적어도 됩니다.
3. 저장소 폴더에서 PowerShell을 열고 실행합니다(관리자 권한은 필요 없음).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1
# extension-id.txt 없이 ID를 직접 줄 때(여러 개는 쉼표로)
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1 -ExtensionId abcdefghijklmnopabcdefghijklmnop
```

설치 스크립트가 하는 일:

- `host.ps1`, `host.bat`을 `%LOCALAPPDATA%\chrome-image-text\`로 복사합니다. 저장소 폴더를 옮기거나 지워도 host는 동작합니다. 대신 host를 고쳤다면 다시 설치해야 합니다.
- 같은 폴더에 `com.seunggabi.image_text.json` manifest를 씁니다. `allowed_origins`는 ID마다 `chrome-extension://<ID>/` 하나씩입니다(Chrome 문서상 와일드카드는 쓸 수 없음).
- 아래 레지스트리 키의 기본값에 manifest 경로를 적습니다(HKCU라서 관리자 권한이 필요 없음).

| 브라우저 | 키 | 근거 |
| --- | --- | --- |
| Chrome | `HKEY_CURRENT_USER\Software\Google\Chrome\NativeMessagingHosts\com.seunggabi.image_text` | Chrome 공식 문서 |
| Edge | `HKEY_CURRENT_USER\Software\Microsoft\Edge\NativeMessagingHosts\com.seunggabi.image_text` | Microsoft Learn. Edge는 자기 키가 없으면 Chrome 키도 읽습니다 |
| Whale | `HKEY_CURRENT_USER\Software\Naver\Naver Whale\NativeMessagingHosts\com.seunggabi.image_text` | **미확인**(아래 참고) |

- 끝으로 이 PC에 설치된 OCR 언어를 보여 주고, 한국어가 없으면 설치 방법을 안내합니다.

설치한 뒤에는 확장을 다시 불러오거나 브라우저를 다시 시작하세요.

### Whale 레지스트리 경로가 미확인인 이유

Naver Whale의 native messaging 문서를 찾지 못했습니다(developers.whale.naver.com은 자동으로 열람할 수 없었고, 검색으로도 나오지 않았습니다). 그래서 두 가지에 기대어 등록합니다.

1. **Chrome 키**: Chromium 원본 코드(`launch_context_win.cc`)는 `SOFTWARE\Google\Chrome\NativeMessagingHosts`를 고정으로 읽습니다. Chromium 브랜딩 빌드만 `SOFTWARE\Chromium\...`을 먼저 봅니다. Whale이 이 부분을 바꾸지 않았다면 Chrome 키로 충분합니다. 이 키는 늘 등록하므로 이 경우는 이미 해결됩니다.
2. **`Software\Naver\Naver Whale\NativeMessagingHosts`(추정)**: Edge처럼 제조사 키로 바꿨을 경우를 대비한 것입니다. Chrome은 제품 키(`Software\Google\Chrome`), 정책 키(`Software\Policies\Google\Chrome`), 설치 폴더(`Google\Chrome`)가 같은 이름을 씁니다. Whale은 정책 키가 `SOFTWARE\Policies\Naver\Naver Whale`, 설치 폴더가 `Naver\Naver Whale\Application`인 것으로 알려져 있어, 같은 규칙을 따랐다고 보고 이 경로를 골랐습니다.

Whale에서 "Specified native messaging host not found" 같은 오류가 나면 위 가정이 틀린 것입니다. Process Monitor로 `whale.exe`가 여는 `NativeMessagingHosts` 레지스트리 경로를 확인한 뒤 알려 주세요.

## 삭제

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1
# 로그까지 지우려면
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1 -RemoveLogs
```

위 세 레지스트리 키와 `%LOCALAPPDATA%\chrome-image-text\`의 설치 파일(`host.ps1`, `host.bat`, manifest)을 지웁니다. 폴더가 비면 폴더도 지웁니다.

## 자가 시험

```powershell
# 저장소의 host를 바로 시험(설치 불필요)
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1
# 설치된 host 시험
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1 -Installed
# 한국어 OCR이 없으면 실패로 처리
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1 -RequireKorean
```

host를 브라우저와 같은 방식(`cmd.exe /d /s /c`)으로 띄우고, 프로세스 하나에 다음 요청을 차례로 보냅니다.

1. ping: `pong`, `version`, `platform: "windows"`, OCR 엔진 언어를 확인합니다.
2. 오류 처리와 입력 검사: 오류 응답이 오고 `id`가 그대로 돌아오는지 확인합니다.
   - 깨진 JSON, 이미지가 아닌 바이트
   - JPEG(PNG가 아니므로 거부)
   - 실제 8193×8 PNG(한 변 8192px 초과로 거부)
   - 헤더만 있고 100000×100000이라고 주장하는 PNG(디코드 전에 거부)
   - 헤더만 있고 데이터가 잘린 PNG
3. 영문 이미지(Arial): 글자, 단어 수, 줄 box 위치를 그린 위치와 비교합니다.
4. 한글 줄과 한영 혼합 줄(맑은 고딕): 글자, 띄어쓰기, box를 확인합니다. 한국어 OCR이나 글꼴이 없으면 SKIP합니다.
5. 8000px 너비 이미지: 상한(8192px) 안이면서 `OcrEngine.MaxImageDimension`보다 크면 축소 경로를 탑니다. 그래도 `width`/`height`가 원본 크기이고 좌표가 맞는지 봅니다. `MaxImageDimension`이 8000 이상인 PC에서는 축소가 일어나지 않으며, 축소 여부는 host 로그에 남습니다.
6. 약 13MB짜리 요청: 큰 프레임과 JSON 길이 제한을 확인합니다.
7. ping을 한 번 더 보낸 뒤 stdin을 닫고 exit 0으로 끝나는지 확인합니다.

모든 응답에 대해 좌표가 0~1 범위인지, `words`의 `text`를 `" "`로 이으면 줄 `text`와 같은지 검사합니다. 실패가 하나라도 있으면 종료 코드가 1입니다.

## 인식 언어와 한영 혼합

- host는 한국어 OCR 언어(`ko`)가 설치돼 있으면 한국어 엔진을 씁니다. 없으면 `TryCreateFromUserProfileLanguages()`(사용자 프로필 언어 중 OCR이 되는 첫 언어)를 쓰고, 그것도 없으면 설치된 아무 OCR 언어나 씁니다. 어떤 엔진을 썼는지는 로그에 남고, ping 응답의 `ocrLanguage`(PROTOCOL.md의 선택 필드)에도 실립니다. 엔진을 만들지 못하면 `ocrLanguage`를 넣지 않습니다.
- **영문 보조 엔진.** 기본 엔진이 영어가 아니고 영어 OCR 언어(`en-US`)가 설치돼 있으면, 영어 엔진을 보조로 씁니다. 이때 ping 응답의 `ocrLanguage`는 `ko,en-US`가 됩니다.
  - 한국어 엔진은 영문 단어의 box는 정확하지만 글자는 자주 틀립니다(실측: `Hello`를 `HelIO`로, `Image`를 `lmage`로 읽음). 영어 엔진은 같은 box에서 정확히 읽습니다.
  - 기본 엔진 결과에 한글·한자·가나가 없고 영문 글자가 있는 단어가 있을 때만 영어 엔진을 한 번 더 돌립니다. 한글만 있는 이미지는 시간이 늘지 않습니다.
  - 그런 단어마다 영어 엔진 단어 중 box가 IoU 0.5(`host.ps1`의 `$LatinMatchIoU`) 이상 겹치는 단어의 글자로 바꿉니다. 단어 box와 줄 구성은 기본 엔진 것을 그대로 씁니다.
- **줄 text 조립.** `OcrLine.Text`를 쓰지 않고 단어(`OcrWord`)를 `" "`로 이어 만듭니다. 그래야 PROTOCOL.md의 "words를 이으면 text" 규약이 항상 지켜집니다. 단어 안에 공백이 있으면 지웁니다.
- **글자 단위로 나온 한글 붙이기.** CJK 엔진은 결과를 글자 하나씩 단어로 줄 수 있습니다. 그래서 다음 세 조건을 모두 만족하면 두 조각을 한 단어로 붙이고 box를 합칩니다.
  - 앞 조각의 끝 글자가 한글·한자·가나입니다.
  - 뒤 조각의 첫 글자도 한글·한자·가나입니다.
  - 두 조각 사이 간격이 줄 높이의 40%(`host.ps1`의 `$CjkMergeGapRatio`)보다 좁습니다.

  실측(맑은 고딕 56px)에서 단어 안 조각 간격은 줄 높이의 0.32, 실제 띄어쓰기는 0.49 이상이었습니다. 경험적 값이며 `test.ps1`의 "띄어쓰기" 항목으로 확인합니다.
- **줄 box**: `OcrLine`에는 box가 없으므로 단어 box의 합집합으로 만듭니다.

## 한국어 OCR 언어 설치

`install.ps1`이 "한국어 OCR 언어가 없습니다"라고 하면 다음 중 하나로 설치하세요.

**방법 1: 관리자 권한 PowerShell**

```powershell
Add-WindowsCapability -Online -Name "Language.Basic~~~ko-KR~0.0.1.0"
Add-WindowsCapability -Online -Name "Language.OCR~~~ko-KR~0.0.1.0"
# 확인
Get-WindowsCapability -Online -Name "Language.OCR~~~ko-KR*"
```

이름 규칙(`Language.OCR~~~<언어>~0.0.1.0`)과 "OCR은 같은 언어의 Basic에 의존한다"는 내용은 Microsoft Learn의 "Language and region Features on Demand"에서 확인했습니다. 다만 그 문서의 예시는 `fr-FR`입니다. `ko-KR` 이름은 그 규칙을 따라 만든 것입니다. 정확한 이름은 `Get-WindowsCapability -Online | Where-Object Name -like 'Language.OCR*'`로 볼 수 있습니다.

**방법 2: 설정 앱**

- Windows 11: 설정 > 시간 및 언어 > 언어 및 지역 > 언어 추가 > 한국어
- Windows 10: 설정 > 시간 및 언어 > 언어 > 기본 설정 언어 추가 > 한국어

표시 언어로 바꿀 필요는 없습니다. 언어를 추가할 때 함께 설치되는 기능에 OCR(광학 문자 인식)이 들어 있습니다. 메뉴 이름은 Windows 버전에 따라 조금 다를 수 있습니다.

설치한 뒤에는 브라우저를 다시 시작하세요. host가 새로 떠야 새 언어를 씁니다.

## 문제 해결

### 실행 정책 때문에 스크립트가 막힐 때

- "이 시스템에서 스크립트를 실행할 수 없으므로…"라는 오류가 나면 위 예시처럼 `powershell -ExecutionPolicy Bypass -File ...`로 실행하세요. 이 방법은 시스템 설정을 바꾸지 않습니다.
- 계속 쓰려면 현재 사용자에게만 허용해도 됩니다: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`
- 인터넷에서 받은 zip이면 파일에 "인터넷에서 받음" 표시가 붙어 있을 수 있습니다. 그럴 땐 `Get-ChildItem .\windows | Unblock-File`을 실행하세요. `install.ps1`은 복사한 host 파일의 표시를 스스로 풉니다.
- 브라우저가 띄우는 host는 `host.bat`이 `-ExecutionPolicy Bypass`로 실행하므로 보통 실행 정책의 영향을 받지 않습니다. 그래도 회사 PC처럼 그룹 정책(MachinePolicy/UserPolicy)으로 실행 정책을 강제하면 Bypass가 무시되어 host가 뜨지 않습니다. `Get-ExecutionPolicy -List`로 확인하세요.

### 로그

- host 로그: `%LOCALAPPDATA%\chrome-image-text\host.log`. 1MB를 넘으면 `host.log.1`로 넘깁니다.
- PROTOCOL.md는 "로그는 stderr"라고 하지만, Windows의 브라우저는 보통 host의 stderr를 어디에도 보여 주지 않습니다. 그래서 파일에 남깁니다. stdout에는 프레임만 쓴다는 규칙은 같습니다.
- 로그에는 시작, OCR 엔진 언어, 요청마다 처리 시간과 줄 수, 오류가 남습니다. 이미지 내용과 인식한 글자는 남기지 않습니다.
- 브라우저 쪽 오류는 확장의 service worker 콘솔(`chrome://extensions` > 확장 > service worker)에서 `chrome.runtime.lastError`로 볼 수 있습니다. host 실행 과정을 자세히 보려면 Chrome을 `--enable-logging --v=1`로 실행하세요.

### 자주 보는 오류

| 증상 | 확인할 것 |
| --- | --- |
| `Specified native messaging host not found.` | `install.ps1`을 실행했는지, 레지스트리 키의 기본값이 manifest 경로를 가리키는지(`regedit`) |
| `Access to the specified native messaging host is forbidden.` | 확장 ID가 manifest `allowed_origins`에 있는지. `extension-id.txt`를 고친 뒤 `install.ps1`을 다시 실행 |
| `Native host has exited.` / `Error when communicating with the native messaging host.` | `host.log` 확인. `test.ps1`로 host만 따로 시험 |
| 한글이 안 읽히거나 이상한 영문으로 나옴 | ping 응답이나 로그의 OCR 엔진 언어가 `ko`인지. 아니면 한국어 OCR 언어 설치 |
| `Windows OCR 엔진을 불러오지 못했습니다` | Windows 10 이상인지, `powershell.exe`(5.1)로 실행되는지 |

## 알려진 제한과 미확인 사항

- **확인한 범위.** Windows 11의 Chrome과 Whale에서 확장과 함께 쓰는 것을 확인했습니다. 자가 시험(`test.ps1`)은 한국어·영어 OCR 언어가 설치된 Windows 11 PC와 GitHub Actions `windows-latest`(영어만)에서 통과했습니다. 다른 Windows 버전과 다른 브라우저(Edge 등)는 확인하지 않았습니다. 처음 쓸 때 `test.ps1`을 먼저 돌려 주세요.
- **패키지 ID 요구.** Microsoft Learn의 `Windows.Media.Ocr` 네임스페이스 문서에는 "패키지 ID(MSIX)가 있는 데스크톱 앱에서만 지원"한다는 문구가 있습니다. 이 host는 패키지 없이 PowerShell에서 부릅니다. 위의 `test.ps1` 실행(Windows 11 PC, `windows-latest`)에서는 동작했고, 다른 Windows 버전은 확인하지 않았습니다. 동작하지 않으면 패키지된 실행 파일로 바꿔야 합니다.
- **PNG만 받습니다(PROTOCOL.md).** 확장은 원본 형식과 상관없이 픽셀을 PNG로 다시 인코딩해 보냅니다. host는 디코드하기 전에 다음 순서로 검사하고, 어긋나면 `{id, error}`로 거부합니다.
  1. 첫 8바이트가 PNG 시그니처인지 봅니다. 아니면 "PNG 이미지만 받습니다".
  2. 첫 청크가 `IHDR`인지 보고, 거기서 너비·높이를 읽습니다. 크기가 0이면 "이미지 크기를 읽지 못했습니다".
  3. 한 변이 8192px를 넘으면 "이미지가 너무 큽니다(한 변 최대 8192px)".
  4. 디코더는 `BitmapDecoder.CreateAsync(BitmapDecoder.PngDecoderId, stream)`으로 PNG 디코더만 씁니다. 형식을 자동으로 판별하지 않으므로 다른 디코더가 바이트를 해석하는 일이 없습니다.
  5. 디코더가 읽은 크기가 헤더 값과 다르면 거부합니다.
- **투명 배경.** PROTOCOL.md에 따라 확장은 흰 배경에 합성한 불투명 PNG를 보내므로 보통은 문제가 없습니다. host는 따로 흰 배경 합성을 하지 않습니다. 그래서 규약을 어기고 알파가 남은 PNG가 오면, 미리 곱한(premultiplied) BGRA로 디코딩되어 투명한 부분이 검게 보입니다. 이때 투명 배경 위의 검은 글자는 읽히지 않을 수 있습니다.
- **기울어진 글자.** Microsoft Learn은 `OcrWord.BoundingRect`가 "`TextAngle`이 0일 때" 이미지 왼쪽 위 기준 픽셀 위치라고 설명합니다. 글자가 기울어 `TextAngle`이 0이 아니면 box가 어긋날 수 있습니다. 이 host는 따로 보정하지 않습니다.
- **1MB 응답 제한.** host → 브라우저 메시지는 1MB를 넘을 수 없습니다(Chrome 문서, PROTOCOL.md). 결과가 너무 크면 먼저 `words`를 빼고 보냅니다. PROTOCOL.md에서 `words`는 선택 항목이고, 없으면 확장이 줄 box를 글자 수 비율로 나눠 씁니다. 그래도 크면 오류를 돌려줍니다.
