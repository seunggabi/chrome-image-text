# Native messaging 규약

[English](PROTOCOL.md) · 한국어

확장 프로그램과 native host(macOS: Swift + Apple Vision, Windows: `windows/`) 사이의 메시지 형식입니다.

- host 이름: `com.seunggabi.image_text`
- 확장 ID: `extension-id.txt`. **한 줄에 ID 하나씩, 여러 줄 가능**(개발용 고정 ID, Chrome 웹 스토어가 부여한 ID 등). 빈 줄과 `#` 뒤의 주석은 무시합니다. 설치 스크립트는 모든 ID를 host manifest의 `allowed_origins`에 `chrome-extension://<ID>/` 로 넣습니다. 첫 줄은 `extension/manifest.json`의 `key`로 고정되는 개발용 ID입니다.
- 전송: Chrome native messaging 표준. 각 메시지는 4바이트 길이(호스트 바이트 순서, macOS/Windows 모두 little-endian) + UTF-8 JSON.
- 크기 제한(Chrome 공식 문서 https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging ):
  - host → Chrome: 메시지 하나당 최대 1 MB
  - Chrome → host: 메시지 하나당 최대 64 MiB
  - 확장은 base64 문자열 길이가 약 48 MiB를 넘지 않도록, 그리고 긴 변이 4096px를 넘지 않도록 이미지를 줄여서 보냅니다.
- host는 요청마다 새로 뜨지 않습니다. 확장이 `connectNative` 포트 하나를 계속 열어 두므로, host는 stdin이 닫힐(EOF) 때까지 살아 있으며 여러 요청을 차례로 처리해야 합니다.
- 응답 순서는 요청 순서와 달라도 됩니다. 확장은 `id`로 짝을 맞춥니다.
- stdout에는 프레임된 메시지 외에 아무것도 쓰면 안 됩니다(로그는 stderr).

## 요청

### OCR

```json
{ "id": 1, "image": "<base64 인코딩된 PNG 파일 바이트>" }
```

- **불투명 PNG만 받습니다.** 확장은 이미지를 흰 배경 위에 합성해 알파를 없앤 불투명 PNG(알파 채널 없음)로 보냅니다(일부 OCR 엔진은 투명 부분을 검게 처리해 검은 글자를 못 읽기 때문). host는 알파가 남아 있어도 흰 배경으로 간주해 처리해도 됩니다.
- **PNG만 허용합니다.** 확장은 원본 형식과 상관없이 브라우저가 디코드한 픽셀을 항상 PNG로 다시 인코딩해 보냅니다. host는 공격자가 만든 원본 바이트를 직접 디코드하지 않도록, 파일 형식이 PNG가 아니면(macOS: `CGImageSourceGetType` ≠ `public.png`) `{id, error}`로 거부해야 합니다. **Windows host도 같은 규칙을 따라야 합니다.**
- **크기 상한:** 디코드하기 전에 헤더의 픽셀 크기를 확인해 한 변이 8192px를 넘으면 거부합니다. 확장은 긴 변을 4096px 이하로 줄여 보냅니다.

### 연결 확인(ping)

```json
{ "id": 2, "ping": true }
```

## 응답

### OCR 성공

```json
{
  "id": 1,
  "width": 900,
  "height": 320,
  "lines": [
    {
      "text": "Live Text 2026 테스트 문장입니다",
      "x": 0.044, "y": 0.36, "w": 0.62, "h": 0.15,
      "words": [
        { "text": "Live", "x": 0.044, "y": 0.36, "w": 0.08, "h": 0.15 }
      ]
    }
  ]
}
```

- `width`, `height`: 디코딩한 이미지의 픽셀 크기.
- `x, y, w, h`: 0~1 정규화 좌표, **왼쪽 위 원점**(Vision은 왼쪽 아래 원점이므로 host가 Y를 뒤집음).
- `lines`: 인식된 줄. 순서는 의미 없음(확장이 위→아래, 왼→오른쪽 순으로 다시 정렬).
- `words`: 선택 사항. 줄의 `text`를 공백으로 나눈 단어 순서 그대로이며, 단어들을 `" "`로 이으면 줄의 `text`와 같아야 합니다. 단어별 box를 구할 수 없으면 생략합니다(확장은 글자층 프레임 안에서는 줄 box를 글자 수 비율로 나눠 쓰고, sandbox 문서의 상자 방식에서는 줄 단위로만 선택함).
- 글자가 없으면 `"lines": []`.
- **응답 크기:** Chrome은 host → Chrome 메시지를 1 MB까지만 받습니다. host는 응답을 직렬화한 크기를 확인해 1,000,000바이트를 넘으면 모든 줄에서 `words`를 빼고 다시 확인하며, 그래도 넘으면 `{id, error}`(예: "인식 결과가 너무 큽니다")를 돌려줍니다. Windows host도 같은 방식입니다.

### ping 응답

```json
{ "id": 2, "pong": true, "version": "1.0.0", "platform": "mac", "ocrLanguage": "ko-KR,en-US" }
```

`platform`은 `"mac"` 또는 `"windows"`. `ocrLanguage`는 **선택 필드**로, host가 실제로 쓰는 인식 언어(쉼표로 구분)입니다. 확장은 이 필드가 없어도 동작합니다.

### 오류

```json
{ "id": 1, "error": "이미지를 디코딩하지 못했습니다" }
```

`id`를 읽을 수 없는 요청이면 `"id": null`.
