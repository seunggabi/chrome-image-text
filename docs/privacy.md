# Image Text Privacy Policy

English · [한국어](#한국어)

Last modified: 2026-12-09

Image Text (the "Extension") does not collect users' personal information.

## Data processed and how

- **Images**: When the user rests the mouse pointer over an image, the Extension performs text recognition (OCR) on that one image.
  - If the image has an address, the Extension downloads the image directly from that address. This means downloading again, from the same server, the same image that the browser already received while displaying the page; no cookies or authentication information are sent when doing so.
  - For images that cannot be fetched by address (blob:, canvas, CSS backgrounds, images visible only when logged in), the Extension captures the current screen and crops out only that image's area. The captured screen is used only for recognition and is not stored.
  - Images are passed only to a helper program installed on the user's computer (macOS: Apple Vision) and are recognized within the computer.
- **Recognized text**: Used only to display it in the Extension's own transparent text layer overlaid on the image (a frame from the Extension's origin that the visited page cannot read). To avoid recognizing the same image again, it is kept briefly, in memory only, while the browser is running, and is not saved to disk.
- **Settings**: The list of names of sites on which the user has turned the Extension off is stored in the browser's extension storage (`chrome.storage.local`). This list does not leave the device.

## Transmission and sharing

- No data of any kind, including images, recognized text, and information about visited pages, is sent to the servers of the developer or any third party.
- The Extension does not use analytics tools, advertising, or tracking code.
- The Extension does not load and execute remote code.

## Contact

https://github.com/seunggabi/chrome-image-text/issues

---

## 한국어

**Image Text 개인정보 처리방침**

최종 수정: 2026-12-09

Image Text(이하 “확장”)는 사용자의 개인정보를 수집하지 않습니다.

## 처리하는 데이터와 방법

- **이미지**: 사용자가 이미지 위에 마우스를 올려 둘 때 그 이미지 하나를 글자 인식(OCR)합니다.
  - 이미지 주소가 있으면 확장이 그 주소에서 이미지를 직접 내려받습니다. 이것은 브라우저가 페이지를 표시하며 이미 받은 것과 같은 이미지를 같은 서버에서 다시 받는 것이며, 이때 쿠키·인증 정보는 보내지 않습니다.
  - 주소로 받을 수 없는 이미지(blob:, canvas, CSS 배경, 로그인해야 보이는 이미지)는 현재 화면을 캡처해 그 이미지 영역만 잘라 씁니다. 캡처한 화면은 인식에만 쓰고 저장하지 않습니다.
  - 이미지는 사용자 컴퓨터에 설치된 도우미 프로그램(macOS: Apple Vision)으로만 전달되어 컴퓨터 안에서 인식됩니다.
- **인식한 글자**: 이미지 위에 겹친 확장 자체의 투명 글자층(방문한 페이지가 읽을 수 없는 확장 출처 프레임)에 표시하는 데만 쓰입니다. 같은 이미지를 다시 인식하지 않도록 브라우저가 켜져 있는 동안 메모리에만 잠시 보관하며, 디스크에 저장하지 않습니다.
- **설정**: 사용자가 확장을 꺼 둔 사이트 이름 목록을 브라우저의 확장 저장소(`chrome.storage.local`)에 저장합니다. 이 목록은 기기 밖으로 나가지 않습니다.

## 전송·공유

- 이미지, 인식한 글자, 방문한 페이지 정보 등 어떤 데이터도 개발자나 제3자의 서버로 보내지 않습니다.
- 분석 도구, 광고, 추적 코드를 쓰지 않습니다.
- 원격 코드를 불러와 실행하지 않습니다.

## 문의

https://github.com/seunggabi/chrome-image-text/issues
