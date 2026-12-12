# Windows native messaging host

English · [한국어](README.ko.md)

This is the Windows host that the Chrome, Edge and Whale extension uses to read text in images. OCR is done with `Windows.Media.Ocr.OcrEngine` (WinRT), which ships with Windows. No cloud service or Tesseract is used.

The message format follows [`PROTOCOL.md`](../PROTOCOL.md) in the repository root.

## Files

| File | Role |
| --- | --- |
| `host.ps1` | The host itself (Windows PowerShell 5.1). stdin/stdout binary frames, OCR, logging |
| `host.bat` | Wrapper that the browser runs. `powershell.exe -ExecutionPolicy Bypass -File host.ps1` |
| `install.ps1` | Installs the host: copies files, writes the manifest, registers registry keys, checks OCR languages |
| `uninstall.ps1` | Removes the host |
| `test.ps1` | Self-test. Draws test images, sends them to the host as real frames, and checks the results |
| `ci-windows.yml.example` | Draft workflow that runs the self-test on GitHub Actions `windows-latest` |

## Why a PowerShell script

- Windows 10/11 always include Windows PowerShell 5.1 (.NET Framework 4.x). It can call WinRT, so no compiler, .NET SDK or separate runtime needs to be installed.
- Built-in WinRT support was removed starting with .NET 5 (Microsoft Learn "Built-in support for WinRT is removed from .NET"), so PowerShell 7 (`pwsh`), which runs on .NET, cannot call WinRT this way. For that reason `host.bat` points directly at `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` (5.1).
- Chrome runs a host that is not an `.exe` as `%COMSPEC% /d /s /c "<host.bat> <origin> --parent-window=N" < input pipe > output pipe` (Chromium source `chrome/browser/extensions/api/messaging/launch_context_win.cc`). So a `.bat` wrapper works as is.
- Downside: the first start takes about 1-2 seconds to load PowerShell and WinRT. The extension keeps the `connectNative` port open, so you only wait the first time.

## Install

1. Install the extension in the browser first and find its extension ID (`chrome://extensions`, `edge://extensions`, `whale://extensions`).
2. Write the IDs in `extension-id.txt` in the repository root, one per line. Empty lines are skipped, and anything after `#` is treated as a comment and ignored (PROTOCOL.md). You can list both the web store ID and the development (unpacked) ID.
3. Open PowerShell in the repository folder and run the following (administrator rights are not needed).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1
# pass the ID directly, without extension-id.txt (separate several with commas)
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1 -ExtensionId abcdefghijklmnopabcdefghijklmnop
```

What the install script does:

- Copies `host.ps1` and `host.bat` to `%LOCALAPPDATA%\chrome-image-text\`. The host keeps working even if you move or delete the repository folder. However, if you change the host, you need to install it again.
- Writes the `com.seunggabi.image_text.json` manifest to the same folder. `allowed_origins` has one `chrome-extension://<ID>/` entry per ID (according to the Chrome documentation, wildcards are not allowed).
- Writes the manifest path to the default value of the registry keys below (they are under HKCU, so administrator rights are not needed).

| Browser | Key | Source |
| --- | --- | --- |
| Chrome | `HKEY_CURRENT_USER\Software\Google\Chrome\NativeMessagingHosts\com.seunggabi.image_text` | Official Chrome documentation |
| Edge | `HKEY_CURRENT_USER\Software\Microsoft\Edge\NativeMessagingHosts\com.seunggabi.image_text` | Microsoft Learn. If its own key is missing, Edge also reads the Chrome key |
| Whale | `HKEY_CURRENT_USER\Software\Naver\Naver Whale\NativeMessagingHosts\com.seunggabi.image_text` | **Not verified** (see below) |

- Finally, it shows the OCR languages installed on this PC, and if Korean is missing, it explains how to install it.

After installing, reload the extension or restart the browser.

### Why the Whale registry path is not verified

I could not find Naver Whale documentation for native messaging (developers.whale.naver.com could not be opened automatically, and it did not show up in searches either). So registration relies on two things.

1. **Chrome key**: The upstream Chromium code (`launch_context_win.cc`) reads `SOFTWARE\Google\Chrome\NativeMessagingHosts` as a fixed path. Only Chromium-branded builds check `SOFTWARE\Chromium\...` first. If Whale did not change this part, the Chrome key is enough. This key is always registered, so this case is already covered.
2. **`Software\Naver\Naver Whale\NativeMessagingHosts` (assumed)**: This covers the case where Whale switched to a vendor key, as Edge did. In Chrome, the product key (`Software\Google\Chrome`), the policy key (`Software\Policies\Google\Chrome`) and the install folder (`Google\Chrome`) use the same name. Whale is known to use `SOFTWARE\Policies\Naver\Naver Whale` as its policy key and `Naver\Naver Whale\Application` as its install folder, so this path was chosen on the assumption that it follows the same pattern.

If Whale shows an error such as "Specified native messaging host not found", the assumptions above are wrong. Please use Process Monitor to check which `NativeMessagingHosts` registry path `whale.exe` opens, and report it.

## Uninstall

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1
# to delete the logs as well
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1 -RemoveLogs
```

Removes the three registry keys above and the installed files in `%LOCALAPPDATA%\chrome-image-text\` (`host.ps1`, `host.bat`, manifest). If the folder becomes empty, the folder is removed too.

## Self-test

```powershell
# test the host in the repository directly (no install needed)
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1
# test the installed host
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1 -Installed
# treat a missing Korean OCR language as a failure
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1 -RequireKorean
```

It starts the host the same way the browser does (`cmd.exe /d /s /c`) and sends the following requests in order to a single process.

1. ping: checks `pong`, `version`, `platform: "windows"` and the OCR engine language.
2. Error handling and input validation: checks that an error response comes back and that `id` is returned unchanged.
   - Broken JSON, bytes that are not an image
   - JPEG (rejected because it is not PNG)
   - A real 8193×8 PNG (rejected because one side exceeds 8192px)
   - A header-only PNG that claims to be 100000×100000 (rejected before decoding)
   - A PNG with only a header and truncated data
3. English image (Arial): compares the text, word count and line box positions with where they were drawn.
4. A Korean line and a mixed Korean-English line (Malgun Gothic): checks the text, word spacing and boxes. SKIPs if Korean OCR or the font is not available.
5. 8000px-wide image: if it is within the limit (8192px) but larger than `OcrEngine.MaxImageDimension`, it goes through the downscaling path. It checks that `width`/`height` are still the original size and that coordinates are correct. On a PC where `MaxImageDimension` is 8000 or more, no downscaling happens; whether downscaling happened is recorded in the host log.
6. A request of about 13MB: checks large frames and the JSON length limit.
7. Sends one more ping, then closes stdin and checks that the host exits with exit 0.

For every response, it checks that coordinates are in the 0-1 range and that joining the `text` of `words` with `" "` equals the line `text`. If anything fails, the exit code is 1.

## Recognition language and mixed Korean-English

- If the Korean OCR language (`ko`) is installed, the host uses the Korean engine. If not, it uses `TryCreateFromUserProfileLanguages()` (the first user profile language that supports OCR), and if that is not available either, it uses any installed OCR language. Which engine was used is recorded in the log and is also included in `ocrLanguage` in the ping response (an optional field in PROTOCOL.md). If no engine can be created, `ocrLanguage` is omitted.
- **Secondary English engine.** If the primary engine is not English and the English OCR language (`en-US`) is installed, the English engine is used as a secondary engine. In that case `ocrLanguage` in the ping response becomes `ko,en-US`.
  - The Korean engine gets the boxes of English words right but often gets the letters wrong (measured: it read `Hello` as `HelIO` and `Image` as `lmage`). The English engine reads the same boxes correctly.
  - The English engine is run one more time only when the primary engine's result contains a word that has Latin letters and no Hangul, Hanja (CJK ideographs) or Kana. Images with only Korean do not take longer.
  - For each such word, its text is replaced with the text of the English engine word whose box overlaps it with an IoU of 0.5 (`$LatinMatchIoU` in `host.ps1`) or more. The word boxes and line structure from the primary engine are kept as is.
- **Building line text.** Instead of using `OcrLine.Text`, the line text is built by joining the words (`OcrWord`) with `" "`. This guarantees that the PROTOCOL.md rule "joining words gives text" always holds. Spaces inside a word are removed.
- **Joining Korean returned one character at a time.** A CJK engine can return its result as one word per character. So when all three conditions below are met, the two pieces are joined into one word and their boxes are merged.
  - The last character of the first piece is Hangul, Hanja or Kana.
  - The first character of the second piece is also Hangul, Hanja or Kana.
  - The gap between the two pieces is narrower than 40% of the line height (`$CjkMergeGapRatio` in `host.ps1`).

  In measurements (Malgun Gothic 56px), the gap between pieces within a word was 0.32 of the line height, and real word spaces were 0.49 or more. This is an empirical value and is checked by the "띄어쓰기" (word spacing) items in `test.ps1`.
- **Line box**: `OcrLine` has no box, so it is built as the union of the word boxes.

## Installing the Korean OCR language

If `install.ps1` says "한국어 OCR 언어가 없습니다" (the Korean OCR language is not installed), install it with one of the following.

**Option 1: PowerShell with administrator rights**

```powershell
Add-WindowsCapability -Online -Name "Language.Basic~~~ko-KR~0.0.1.0"
Add-WindowsCapability -Online -Name "Language.OCR~~~ko-KR~0.0.1.0"
# check
Get-WindowsCapability -Online -Name "Language.OCR~~~ko-KR*"
```

The naming pattern (`Language.OCR~~~<language>~0.0.1.0`) and the statement "OCR depends on Basic for the same language" were checked against Microsoft Learn's "Language and region Features on Demand". However, the example in that document is `fr-FR`. The `ko-KR` name was built by following that pattern. You can see the exact names with `Get-WindowsCapability -Online | Where-Object Name -like 'Language.OCR*'`.

**Option 2: Settings app**

- Windows 11: Settings > Time & language > Language & region > Add a language > Korean
- Windows 10: Settings > Time & Language > Language > Add a preferred language > Korean

You do not need to make it the display language. The features installed together when you add a language include OCR (optical character recognition). Menu names may differ slightly depending on the Windows version.

After installing, restart the browser. The host has to start again to use the new language.

## Troubleshooting

### When scripts are blocked by the execution policy

- If you get an error like "이 시스템에서 스크립트를 실행할 수 없으므로…" (running scripts is disabled on this system), run it as `powershell -ExecutionPolicy Bypass -File ...` as in the examples above. This does not change system settings.
- To keep using scripts, you can allow them for the current user only: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`
- If you downloaded a zip from the internet, the files may carry a "downloaded from the internet" mark. In that case run `Get-ChildItem .\windows | Unblock-File`. `install.ps1` removes the mark from the host files it copies by itself.
- The host that the browser starts is run by `host.bat` with `-ExecutionPolicy Bypass`, so it is usually not affected by the execution policy. However, if the execution policy is enforced through Group Policy (MachinePolicy/UserPolicy), as on a company PC, Bypass is ignored and the host does not start. Check with `Get-ExecutionPolicy -List`.

### Logs

- Host log: `%LOCALAPPDATA%\chrome-image-text\host.log`. When it exceeds 1MB, it is rolled over to `host.log.1`.
- PROTOCOL.md says "logs go to stderr", but on Windows the browser usually does not show the host's stderr anywhere. So logs are written to a file. The rule that only frames are written to stdout is the same.
- The log records startup, the OCR engine language, the processing time and line count for each request, and errors. Image content and recognized text are not logged.
- Browser-side errors can be seen as `chrome.runtime.lastError` in the extension's service worker console (`chrome://extensions` > extension > service worker). To see the host launch process in detail, run Chrome with `--enable-logging --v=1`.

### Common errors

| Symptom | What to check |
| --- | --- |
| `Specified native messaging host not found.` | Whether you ran `install.ps1`, and whether the registry key's default value points to the manifest path (`regedit`) |
| `Access to the specified native messaging host is forbidden.` | Whether the extension ID is in the manifest's `allowed_origins`. After editing `extension-id.txt`, run `install.ps1` again |
| `Native host has exited.` / `Error when communicating with the native messaging host.` | Check `host.log`. Test the host on its own with `test.ps1` |
| Korean is not read, or comes out as odd English text | Whether the OCR engine language in the ping response or log is `ko`. If not, install the Korean OCR language |
| `Windows OCR 엔진을 불러오지 못했습니다` (could not load the Windows OCR engine) | Whether it is Windows 10 or later, and whether it runs with `powershell.exe` (5.1) |

## Known limitations and unverified items

- **Verified range.** Use together with the extension was verified on Windows 11 in Chrome and in Whale. The self-test (`test.ps1`) passed on a Windows 11 PC with the Korean and English OCR languages installed and on GitHub Actions `windows-latest` (English only). Other Windows versions and other browsers (Edge and so on) have not been checked. When you first use it, please run `test.ps1` first.
- **Package identity requirement.** The Microsoft Learn documentation for the `Windows.Media.Ocr` namespace says it is "supported only in desktop apps with package identity (MSIX)". This host calls it from PowerShell without a package. It worked in the `test.ps1` runs above (a Windows 11 PC and `windows-latest`); other Windows versions have not been checked. If it does not work, it has to be changed to a packaged executable.
- **Only PNG is accepted (PROTOCOL.md).** The extension re-encodes the pixels as PNG before sending, regardless of the original format. Before decoding, the host checks the following in order and rejects with `{id, error}` if anything does not match.
  1. Checks whether the first 8 bytes are the PNG signature. If not, "PNG 이미지만 받습니다" (only PNG images are accepted).
  2. Checks whether the first chunk is `IHDR` and reads the width and height from it. If a size is 0, "이미지 크기를 읽지 못했습니다" (could not read the image size).
  3. If a side exceeds 8192px, "이미지가 너무 큽니다(한 변 최대 8192px)" (the image is too large, max 8192px per side).
  4. The decoder uses only the PNG decoder, via `BitmapDecoder.CreateAsync(BitmapDecoder.PngDecoderId, stream)`. It does not detect the format automatically, so no other decoder interprets the bytes.
  5. If the size read by the decoder differs from the header values, it is rejected.
- **Transparent background.** Per PROTOCOL.md, the extension sends an opaque PNG composited onto a white background, so this is usually not a problem. The host does not do its own white-background compositing. So if a PNG that breaks the protocol and still has alpha arrives, it is decoded as premultiplied BGRA and transparent areas appear black. In that case, black text on a transparent background may not be read.
- **Rotated text.** Microsoft Learn describes `OcrWord.BoundingRect` as the pixel position from the top-left of the image "when `TextAngle` is 0". If the text is rotated and `TextAngle` is not 0, the boxes may be off. This host does not correct for this.
- **1MB response limit.** A host → browser message cannot exceed 1MB (Chrome documentation, PROTOCOL.md). If the result is too large, it is first sent without `words`. In PROTOCOL.md `words` is optional, and when it is missing the extension splits the line box in proportion to character count. If it is still too large, an error is returned.
