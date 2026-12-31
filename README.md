# Image Text

English · [한국어](README.ko.md)

[![GitHub Stars](https://img.shields.io/github/stars/seunggabi/chrome-image-text?style=social)](https://github.com/seunggabi/chrome-image-text/stargazers)
[![Latest Release](https://img.shields.io/github/v/release/seunggabi/chrome-image-text?color=blue)](https://github.com/seunggabi/chrome-image-text/releases/latest)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/seunggabi)

**[Chrome Web Store](https://chromewebstore.google.com/detail/image-text/mhgilciemehphbkbpbnhbohjdflpbcld)** · **[Whale Store](https://store.whale.naver.com/detail/hakcmknfpjaejaklnamaflcmijceolmi)** · [Sponsor](https://github.com/sponsors/seunggabi)

Drag to select and copy the text inside images on any web page.

![Demo: hover over an image, drag across its text to copy it, then paste](docs/demo.gif)

A real site — dragging over the text in a LinkedIn profile background photo, copying it and pasting it into the search box:

![Dragging over the text in a LinkedIn profile background photo, copying it and pasting it into the search box](docs/demo-linkedin.gif)

Image Text is a Chrome extension (Manifest V3) that lets you **select the text inside an image by dragging with the mouse, and copy it**.
It behaves like Live Text on macOS, and text recognition (OCR) runs only on this computer (macOS: Apple Vision, Windows: the OCR built into Windows).
Images are not sent to any external server.

## Install (macOS)

The extension needs a small local OCR helper (a native messaging host), so there are two steps.

1. Add the extension to your browser.
   - Chrome, Edge, Brave and other Chromium browsers: [Chrome Web Store](https://chromewebstore.google.com/detail/image-text/mhgilciemehphbkbpbnhbohjdflpbcld)
   - Whale: [Whale Store](https://store.whale.naver.com/detail/hakcmknfpjaejaklnamaflcmijceolmi)
2. Open Terminal and run the commands below. They download this repository and install the OCR helper. The helper is built on your Mac, which needs the Xcode Command Line Tools (`swiftc`); the first line installs them and can be skipped if you already have them.
   ```sh
   xcode-select --install   # only if the Xcode Command Line Tools are not installed yet
   git clone https://github.com/seunggabi/chrome-image-text.git
   cd chrome-image-text
   ./install.sh
   ```
   The helper is installed in `~/Library/Application Support/chrome-image-text/`, and
   `NativeMessagingHosts/com.seunggabi.image_text.json` is registered for each installed Chromium-based browser (see "Supported browsers" below).

To remove the helper, run `./uninstall.sh`.

### Load unpacked (development)

Instead of step 1, you can load the extension from this repository: `chrome://extensions` → turn on **Developer mode** (top right) → **Load unpacked** → pick the `extension` folder of the repository.

The ID of the unpacked extension is fixed by the `key` in `manifest.json` (it is listed in `extension-id.txt`), so it does not change between unpacked installs. The store builds have their own IDs; see "Extension IDs" below.

### Install (Windows)

1. Add the extension to your browser from the [Chrome Web Store](https://chromewebstore.google.com/detail/image-text/mhgilciemehphbkbpbnhbohjdflpbcld) or the [Whale Store](https://store.whale.naver.com/detail/hakcmknfpjaejaklnamaflcmijceolmi).
2. Open PowerShell and run the commands below. No compiler or extra runtime is needed, and administrator rights are not required.
   ```powershell
   git clone https://github.com/seunggabi/chrome-image-text.git
   cd chrome-image-text
   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1
   ```
   Without Git, download the ZIP from the green **Code** button on this page, unzip it, and run the last line inside that folder.

To remove the helper, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1`.

On Windows the helper is a PowerShell script that uses the OCR built into Windows; details are in [windows/README.md](windows/README.md). It was verified on Windows 11 with the extension in Chrome and in Whale. The helper's self-test (`windows\test.ps1`) passed on a Windows 11 PC with the Korean and English OCR languages installed, including the Korean and mixed Korean/English cases, and on GitHub Actions `windows-latest` together with install and uninstall (English only, because the runner has no Korean OCR language). Other Windows versions and other browsers have not been checked.

## Usage

1. Hover over an image and wait a moment (about 0.3 seconds). Only that one image is recognized, at that time.
   - Images with a side shorter than 80px are skipped.
   - The first time the helper runs, loading the recognition model can take tens of seconds. After that it takes about a second.
2. Over text, the cursor changes to an I-beam. Drag to select, then copy with `Cmd+C` (`Ctrl+C` on Windows).
   If you select several lines, the line breaks are copied as they are.
3. Clicking where there is no text clicks the image or link as usual.
4. Click the toolbar icon to turn the extension on or off **for the current site** (the icon shows `OFF` on sites where it is off).
   If the helper is not installed, clicking the icon opens the install instructions.

## Supported browsers (macOS)

`install.sh` registers the host for each of the browsers below whose user data folder exists (always for Chrome).
Chromium looks for the host manifest in `NativeMessagingHosts/` under the user data folder
([chrome_paths.cc](https://chromium.googlesource.com/chromium/src/+/lkgr/chrome/common/chrome_paths.cc)).

| Browser | Location (under `~/Library/Application Support/`) | Basis |
|---|---|---|
| Google Chrome | `Google/Chrome/NativeMessagingHosts` | [Chrome documentation](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) |
| Chromium | `Chromium/NativeMessagingHosts` | Chrome documentation |
| Chrome for Testing | `Google/Chrome for Testing/NativeMessagingHosts` | Checked the default user data folder name on this machine |
| Microsoft Edge (Beta/Dev/Canary) | `Microsoft Edge[ channel]/NativeMessagingHosts` | [Edge documentation](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging) |
| Naver Whale | `Naver/Whale/NativeMessagingHosts` | No official documentation found. The Whale binary contains this path string and the folder actually exists. See the measurement below |
| Brave | `BraveSoftware/Brave-Browser/NativeMessagingHosts` | Official documentation not checked (community information) |
| Vivaldi | `Vivaldi/NativeMessagingHosts` | Not verified (inferred from the profile location) |
| Arc | `Arc/User Data/NativeMessagingHosts` | Not verified (community information) |

To register for specific browsers only, name them: `./install.sh chrome whale`.

**Whale**: support for `chrome.runtime.connectNative` (native messaging) is **verified (headless)**. On Naver Whale 5.41 (Chromium 156),
with a separate profile in headless mode, we verified loading the extension, connecting to the native host, dragging and copying on a
cross-origin image, and the screen capture path. Normal mode with a visible window and copying to the system clipboard were not verified
by automated tests. `npm test` runs on Chrome for Testing; branded Chrome is not tested automatically.

## How it works

- **Content script** (`extension/content.js`): sends an OCR request to the service worker only for the image the user actually hovered.
  What comes back is **not the text** but only the line box positions and a one-time token, and the token is kept in memory only (never put in the page document).
  It overlays an empty text-layer frame of the extension origin (`extension/layer.html`, no secret in its URL) on the image. The frame does not wrap the `<img>`; it lives in a container under `<html>` and keeps its position across scrolling, resizing,
  image size changes and `object-fit`. A `clip-path` on the text-layer frame leaves only the area near the line boxes (12px margin),
  so once it is ready it always receives the mouse in that area only. That is why pressing as soon as you arrive on text selects text
  (including images wrapped in a link), while clicks and right-clicks where there is no text go to the image or link as usual. While the
  mouse is held down inside the text layer, a signal from the text layer (`itx-press`) lifts the `clip-path` so the whole image receives
  the mouse (so the selection continues when you drag past the end of a line), and it is restored on release.
- **Text layer** (`extension/layer.js`): greets the service worker with a random nonce and tells the parent the same nonce. The content
  script hands the service worker only a nonce that came from the frame it created itself (checking `e.source` and the extension origin), together with its token,
  and the service worker replies with the text only to the very frame that sent the greeting, if it is the same tab and the token belongs to that tab. With the text it receives that one time, the text layer sets the font size from the line box height,
  like the PDF.js text layer, fits the width with `scaleX`, and draws transparent text word by word. Selection, highlighting and copying (`Cmd+C`) happen inside this frame,
  so they work regardless of the page's `user-select: none` or copy blocking.
- **Service worker** (`extension/background.js`): fetches the image directly with the `<all_urls>` permission (cross-origin images too)
  and sends it to the helper. For things that cannot be fetched, such as `blob:` images, canvas, CSS backgrounds and images that are only visible when logged in,
  it crops that area of the screen with `captureVisibleTab` and sends that. Whatever the original format, the image is re-encoded as an opaque
  PNG composited on a white background before it goes to the helper. It keeps a single `connectNative` port to the helper (reconnects if it drops, and disconnects after 5 minutes of no use so
  the helper exits), and it has a result cache per image URL (long `data:` URLs are keyed by SHA-256 hash) and a concurrency limit (2).
- **Size limits**: according to the [Chrome documentation](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging),
  a helper → Chrome message is at most 1 MB and a Chrome → helper message is at most 64 MiB. The extension shrinks the long side to 4096px or less and
  the base64 length to 48 MiB or less before sending. Images whose long side is under 600px are enlarged first (long side up to 1200px, at most 4x), because
  text only a few pixels high is misread or missed. If its response exceeds 1,000,000 bytes, the helper drops the per-word boxes,
  and if it is still too large it returns an error.
- **Helper** (`host/main.swift`): recognizes text with Apple Vision (`VNRecognizeTextRequest`, Korean and English, accuracy first) and
  returns line and word boxes. The message format is in [PROTOCOL.md](PROTOCOL.md).

## Security (assumes a malicious page)

Each item ends with whether it was checked by `npm test` (tested = checked by an automated test, untested = implemented only).

- **Recognized text never enters the page document.** The text exists only inside the text-layer frame of the extension origin (a different origin),
  so page scripts cannot read it through the DOM, `window.find`, `Selection.modify` or `getSelection()` (text the user selected by dragging
  does not show up in the page's `getSelection()` either). The content script does not receive the text either. (tested)
- **The text-layer token** is an unguessable one-time value that exists only in the content script's memory (not in the frame URL or the DOM) and is bound
  to the tab that requested it. If the page opens its own frame with the same URL as the text-layer frame, it does not get the text (tested: a race, and the case where the real frame
  is removed — in that case the text layer is cleaned up and a notice is shown). The text layer does not read its URL, so embedding it with a token appended to the URL is useless, and
  a `layer.html` opened by another page gets no text unless that tab's content script binds it as its own frame (tested).
  The text layer has no `message` listener, so it does not accept `postMessage` from the parent page (untested).
- **Pages that tamper with the text layer**: if the page moves the text-layer frame somewhere else, the text layer is removed and a notice is shown (tested).
  If it is not ready within 5 seconds or reports an error, it ends the same way (fail closed). If the page puts its own
  frame inside the text-layer container, it is not treated as a frame created by the extension (tested).
- **Fake events**: mouse events created by the page (`isTrusted` is false) do not start OCR (tested).
- **Fetching images**: without cookies or credentials (`credentials: 'omit'`), without following redirects (`redirect: 'error'` —
  we confirmed that `Location` cannot be read with `redirect: 'manual'`), and only `http(s)` and `data:` URLs (tested: redirects, cookies).
  There is also a 20-second timeout, a 50 MB size limit (`Content-Length` and the amount actually received), and a limit that rejects an image whose size, read from the header before decoding (PNG, GIF, JPEG, WebP),
  exceeds 20000px on a side or 60 million pixels (untested).
  If the host written in the URL is an IP literal (127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, ::1, IPv4-mapped and IPv4-compatible,
  64:ff9b::/96, 2002::/16, fc00::/7, fe80::/10, fec0::/10 and so on), a name without a dot, or a local name such as `localhost`, `.local`, `.lan`,
  `.home.arpa` or `.internal`, the image is not fetched and the screen capture path is used instead (tested: a list of representative addresses).
  **Limitation: it cannot stop a public domain that resolves to a private address through DNS (including DNS rebinding)** (cookies are still not sent in that case).
- **Screen capture**: only for requests from the top-level frame, and only if, right before capturing, that tab is still the active tab of the same window and has the same origin.
  It captures immediately without going through the queue. When capturing, our own text layers are not trusted either: text layers overlapping that area are removed first, and
  if even one frame-like element (iframe, frame, embed, object and so on) overlaps, nothing is captured (tested: making it capture that spot right after the page
  moved the text-layer frame). Document changes are watched continuously from the first check until the re-check right after the capture, and if a frame-like
  element was added or changed in between, or the position or size of the target element changed, the result is discarded (tested: covering the area with a document of another origin
  after delaying the capture, and inserting and removing an iframe only between the two checks). Right after the capture it checks again that the tab is still the active tab of the same window (untested).
  If an exception occurs during the checks, it is treated as an overlap and discarded. Every test page contains inline SVG and MathML.
  **Limitation**: the overlap check is based on element boxes, so we have not confirmed that it stops cases where another document is drawn at that position with `-webkit-box-reflect`, `transform` and the like.
  Even so, text recognized that way cannot be read by the page, as described above.
- **Helper input**: accepts PNG only, with a side of 8192px or less (checked before decoding, untested). Handling of the 1 MB response limit was checked by hand with a build that lowered the limit (word boxes removed → an error if still too large).

## Development

```sh
npm install
npx playwright install chromium   # first time only
npm test          # end-to-end tests (real extension + real helper, real mouse drag and copy)
npm run demo      # regenerate docs/demo.gif and docs/store/screenshot-*.png (needs ffmpeg)
npm run package   # dist/image-text-<version>.zip for uploading to the web store (removes the key from the manifest)
npm run icons     # redraw extension/icons/*.png
```

`npm test` launches Playwright's Chrome for Testing with `launchPersistentContext` + `--load-extension`, and registers the helper
only in the `NativeMessagingHosts/` of the test profile (it does not touch the user's browser settings). It creates cross-origin pages with two local
servers on different ports, drags over part of a line and over several lines with the real mouse, and compares the clipboard contents after `Cmd+C`
with the expected string. It also tests images inside `<a>` (including pressing and dragging as soon as the mouse arrives on text), that the text layer does not
cover the image on a dark theme (`color-scheme: dark`) page (screenshot pixel comparison), pages with `user-select:none` and copy blocking, a strict CSP (`frame-src 'none'`) page,
downscaling, `object-fit` and scrolling, transparent PNGs, images that need a login and `blob:` images (the screen capture path), the notice when the helper is not installed,
and the security behavior above (the `[보안]` items). Use `HEADED=1 npm test` to watch it in a window
(we confirmed that the macOS system clipboard is unchanged after a headless run; it can change in a run with a window).
The tests use `--host-resolver-rules` to point `*.site.test` at 127.0.0.1 to imitate cross-origin servers (because the extension does not fetch loopback
addresses directly). The product code has no test-only exceptions. However, the service worker keeps the 20 most recent recognition
results in memory only, for test assertions (`recentTexts`; not stored or sent, and gone when the service worker ends).

The store listing text is in [docs/store-listing.md](docs/store-listing.md), and the privacy policy is in [docs/privacy.md](docs/privacy.md).

### Extension IDs

`extension-id.txt` can list several extension IDs, one per line (the fixed development ID, the IDs assigned by the stores, and so on).
The install scripts put every listed ID into the helper's `allowed_origins`. The file already lists the fixed development ID
(`dpikobefnfnbdecpifpaaokajlbbcodf`), the Chrome Web Store ID (`mhgilciemehphbkbpbnhbohjdflpbcld`) and the Whale Store ID
(`hakcmknfpjaejaklnamaflcmijceolmi`). If you add another ID, run the install script again.

## Known limitations

- Even for an image clipped by `overflow: hidden` or similar, the text layer is not clipped.
- Rotated text and vertical writing are not handled (boxes are kept horizontal).
- `blob:` images, canvas and CSS background images inside an iframe are not recognized, because screen capture cannot be used there (ordinary image URLs work).
- The screen capture path recognizes only the part visible on screen.
- For the limits of the internal network blocking and of the screen capture overlap check, see "Security" above.
- The page cannot read the contents of the text, but it can learn the following: whether a text layer appeared or failed (= whether that image has
  text), the line box positions (readable directly from the `clip-path` style of the text-layer frame), whether the mouse is over a line box (because the page
  receives no mouse events meanwhile), when the mouse was pressed and released over text (the `itx-press` signal the text layer sends to the parent, and the `clip-path` change),
  and the text-layer frame and its nonce.
- Lifting and restoring the `clip-path` on press and release takes effect after a message round trip and a screen update. So if you drag very fast
  past the end of a line right after pressing, the end may not be selected, and if you press where there is no text right after releasing, that click may go to the
  text layer instead of the link (both untested).
- A click within 12px of a line box is received by the text layer instead of the link or image, even where there is no text. The page can change the style
  (`clip-path`, `pointer-events`) of the text-layer frame in its own document to make the text layer receive the mouse more widely or not at all. Even so,
  the text layer is a document of another origin, so the page does not get to read the text or the selection inside it (untested: the case where the page changes the style).
- The page can remove or move the text-layer frame to make the text layer unusable (in that case the text layer is cleaned up and a notice is shown).
- We could not reproduce a case where the page's security policy blocks the text layer (the text layer came up normally even on a `frame-src 'none'` page).
  If it is blocked, the fail closed handling above applies (removal and a notice after 5 seconds); that handling itself was tested by moving the frame.
- The capture interval is watched through DOM changes of the document (MutationObserver). MutationObserver does not see changes inside a shadow root (open or closed).
  Changes the watch cannot see, such as a frame placed inside a shadow root, or a frame that was briefly shown and hidden again through a style change of
  a non-frame ancestor element, are caught only by the full scan at re-check time, so
  they can be missed if they appear and disappear only between the two checks. If a text layer for another image appears during the watch, the result is safely discarded.
- Turning the extension off per site applies to subframes based on the top-level page, long `data:` URLs are cached by hash, and the helper
  connection is dropped after 5 minutes of no use (all untested).
- **Sandboxed documents (box mode)**: in a document with CSP `sandbox` (for example a tab that opened an image directly from raw.githubusercontent.com), subframes
  inherit the sandbox too, so the script of the text-layer frame does not run. In documents with an opaque origin, the extension uses box mode instead of a frame: the selection is drawn with boxes only, without text (tested: a sandboxed image
  document, sandboxed HTML, `sandbox allow-scripts`). In this mode the content script has only the line and word boxes, without text, and when you press `Cmd+C`
  it sends only the selection range (line and word numbers) to the service worker, which writes to the clipboard through an offscreen document. It does not go through the page's `copy` event,
  and the text does not enter the page document (tested: `window.find` + `modify`, `getSelection`, a full scan of the DOM and attributes).
  Limitations:
  - Selection is per word (not per character). Word boxes are only the real word boxes given by the helper; if there are none (for example when the response was so large
    that the helper dropped the word boxes), boxes are not made up from character counts and selection is per line only (tested). "Copy" in the right-click menu is
    not supported; only `Cmd+C`/`Ctrl+C` works.
  - The hit areas and highlights are inside a closed shadow root, so page scripts cannot find them through the DOM (tested: only the host element
    is visible in the page DOM). This only reduces the exposed surface; it is not a confidentiality boundary. The page can see the host element (the image position and size),
    can find the positions of the line boxes that receive the mouse with `elementFromPoint` and the like, and can also tell that `Cmd+C` was pressed
    (not what was copied). Also, dragging in box mode happens inside the page document, so the page receives the coordinates where the mouse was pressed, dragged and released
    as they are, and can estimate the selection range (roughly where in which line) from them. Whether word box boundaries can be learned through some other path
    is untested.
  - In a document that has an origin, if the text-layer frame does not greet within 1.5 seconds, the text layer is closed instead of falling back to box mode
    (documents with only `sandbox allow-same-origin` and the like are not supported; untested).
  - The copy token for box mode exists only in the service worker's memory for that tab (at most 100), and it is deleted right away when the content
    script removes that box, for example because the image disappeared (tested). Once 5 minutes have passed since it was last used (created or copied), it cannot be used for copying, and it is deleted at the next
    cleanup (a new recognition or box mode request) (tested: checked by moving the clock forward). The lifetime is extended only by copying, not by dragging (selecting).
    5 minutes is the same as the time after which the helper connection is dropped. One minute (the lifetime of the text-layer token)
    is not enough to read, choose and copy, and even with a longer time, the browser can end an idle service worker, so it cannot be assumed to last
    that long (that the service worker stays alive during the helper connection is untested). The first `Cmd+C` after the lifetime has passed does not copy; that box is removed and a new one is made when you hover again (tested).
    Closing the tab or navigating to another page gives no notification, so that token stays in memory after its lifetime has passed until the next cleanup (a new recognition or box mode request)
    (untested).

## Sponsor

If Image Text is useful to you, you can support its development through [GitHub Sponsors](https://github.com/sponsors/seunggabi).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=seunggabi/chrome-image-text&type=Date)](https://star-history.com/#seunggabi/chrome-image-text&Date)

## License

[MIT](LICENSE) © 2026 seunggabi
