# Native messaging protocol

English · [한국어](PROTOCOL.ko.md)

Message format between the extension and the native host (macOS: Swift + Apple Vision, Windows: `windows/`).

- Host name: `com.seunggabi.image_text`
- Extension ID: `extension-id.txt`. **One ID per line; multiple lines allowed** (a fixed ID for development, the ID assigned by the Chrome Web Store, etc.). Blank lines and comments after `#` are ignored. The install script puts every ID into the host manifest's `allowed_origins` as `chrome-extension://<ID>/`. The first line is the development ID, fixed by the `key` in `extension/manifest.json`.
- Transport: standard Chrome native messaging. Each message is a 4-byte length (host byte order; little-endian on both macOS and Windows) + UTF-8 JSON.
- Size limits (official Chrome documentation https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging ):
  - host → Chrome: at most 1 MB per message
  - Chrome → host: at most 64 MiB per message
  - The extension shrinks the image before sending so that the base64 string length does not exceed about 48 MiB and the long side does not exceed 4096px.
- The host is not launched fresh for each request. The extension keeps a single `connectNative` port open, so the host stays alive until stdin is closed (EOF) and must handle multiple requests in turn.
- Responses may come in a different order than the requests. The extension matches them by `id`.
- Nothing other than framed messages may be written to stdout (logs go to stderr).

## Requests

### OCR

```json
{ "id": 1, "image": "<base64-encoded PNG file bytes>" }
```

- **Only opaque PNGs are accepted.** The extension composites the image onto a white background to remove alpha and sends an opaque PNG (no alpha channel) (because some OCR engines render transparent areas as black and then cannot read black text). If alpha is still present, the host may treat it as a white background when processing.
- **Only PNG is allowed.** Regardless of the original format, the extension always re-encodes the pixels decoded by the browser as PNG before sending. So that the host never directly decodes original bytes crafted by an attacker, the host must reject the file with `{id, error}` if its format is not PNG (macOS: `CGImageSourceGetType` ≠ `public.png`). **The Windows host must follow the same rule.**
- **Size cap:** Before decoding, check the pixel dimensions in the header and reject the image if either side exceeds 8192px. The extension shrinks the long side to 4096px or less before sending.

### Connection check (ping)

```json
{ "id": 2, "ping": true }
```

## Responses

### OCR success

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

- `width`, `height`: pixel dimensions of the decoded image.
- `x, y, w, h`: normalized 0–1 coordinates, **top-left origin** (Vision uses a bottom-left origin, so the host flips Y).
- `lines`: recognized lines. Their order has no meaning (the extension re-sorts them top to bottom, left to right).
- `words`: optional. In the same order as the words obtained by splitting the line's `text` on spaces; joining the words with `" "` must equal the line's `text`. Omit it if per-word boxes cannot be obtained (inside the text-layer frame, the extension splits the line box in proportion to character count; in the box mode for sandbox documents, it selects only by whole line).
- If there is no text, `"lines": []`.
- **Response size:** Chrome accepts host → Chrome messages of up to 1 MB only. The host checks the serialized size of the response; if it exceeds 1,000,000 bytes, it removes `words` from every line and checks again, and if it still exceeds the limit, it returns `{id, error}` (e.g. "인식 결과가 너무 큽니다" ("The recognition result is too large")). The Windows host works the same way.

### ping response

```json
{ "id": 2, "pong": true, "version": "1.0.0", "platform": "mac", "ocrLanguage": "ko-KR,en-US" }
```

`platform` is `"mac"` or `"windows"`. `ocrLanguage` is an **optional field** giving the recognition languages the host actually uses (comma-separated). The extension works even without this field.

### Error

```json
{ "id": 1, "error": "이미지를 디코딩하지 못했습니다" }
```

If the request's `id` cannot be read, `"id": null`.
