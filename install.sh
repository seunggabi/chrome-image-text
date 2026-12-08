#!/bin/bash
# macOS용 OCR 도우미(native messaging host)를 컴파일해 설치하고, 브라우저에 등록합니다.
#
# 사용법:
#   ./install.sh                  설치된 Chromium 계열 브라우저(Chrome, Whale, Edge, Brave, Chromium 등)에 모두 등록
#   ./install.sh chrome whale     지정한 브라우저에만 등록 (이름은 아래 BROWSERS 표 참고)
#   ./install.sh --dir <폴더>     지정한 NativeMessagingHosts 폴더에만 등록 (시험용)
set -euo pipefail

HOST_NAME="com.seunggabi.image_text"
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_SUPPORT="$HOME/Library/Application Support"
INSTALL_DIR="${ITX_INSTALL_DIR:-$APP_SUPPORT/chrome-image-text}" # 시험 때는 ITX_INSTALL_DIR로 바꿀 수 있음
HOST_BIN="$INSTALL_DIR/image-text-host"

# 이름|사용자 데이터 폴더(~/Library/Application Support 기준). host manifest는 그 아래 NativeMessagingHosts/ 에 둡니다.
BROWSERS=(
  "chrome|Google/Chrome"
  "chrome-beta|Google/Chrome Beta"
  "chrome-canary|Google/Chrome Canary"
  "chrome-for-testing|Google/Chrome for Testing"
  "chromium|Chromium"
  "whale|Naver/Whale"
  "edge|Microsoft Edge"
  "edge-beta|Microsoft Edge Beta"
  "edge-dev|Microsoft Edge Dev"
  "edge-canary|Microsoft Edge Canary"
  "brave|BraveSoftware/Brave-Browser"
  "vivaldi|Vivaldi"
  "arc|Arc/User Data"
)

if [[ "$(uname)" != "Darwin" ]]; then
  echo "이 스크립트는 macOS 전용입니다. Windows는 windows/install.ps1 을 쓰세요." >&2
  exit 1
fi
if ! command -v swiftc >/dev/null 2>&1; then
  echo "swiftc가 없습니다. 'xcode-select --install' 로 Command Line Tools를 설치하세요." >&2
  exit 1
fi

# extension-id.txt: 한 줄에 확장 ID 하나(개발용 고정 ID, 웹 스토어 ID 등). 빈 줄과 # 주석은 무시.
ORIGINS=""
while IFS= read -r line || [[ -n "$line" ]]; do
  id="$(echo "${line%%#*}" | tr -d '[:space:]')"
  [[ -z "$id" ]] && continue
  if [[ ! "$id" =~ ^[a-p]{32}$ ]]; then
    echo "extension-id.txt 의 ID 형식이 잘못되었습니다: $id" >&2
    exit 1
  fi
  ORIGINS+="${ORIGINS:+,
}    \"chrome-extension://$id/\""
done < "$ROOT/extension-id.txt"
if [[ -z "$ORIGINS" ]]; then
  echo "extension-id.txt 에 확장 ID가 없습니다." >&2
  exit 1
fi

echo "OCR 도우미를 컴파일합니다…"
mkdir -p "$ROOT/build" "$INSTALL_DIR"
swiftc -O "$ROOT/host/main.swift" -o "$ROOT/build/image-text-host"
cp "$ROOT/build/image-text-host" "$HOST_BIN.tmp"
mv -f "$HOST_BIN.tmp" "$HOST_BIN"
chmod 755 "$HOST_BIN"
echo "  설치: $HOST_BIN"

# JSON 문자열 안에 넣을 수 있게 \ 와 " 를 이스케이프합니다(경로에 따옴표 등이 있어도 manifest가 깨지지 않게).
json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}
HOST_BIN_JSON="$(json_escape "$HOST_BIN")"

write_manifest() {
  local dir="$1"
  mkdir -p "$dir"
  cat > "$dir/$HOST_NAME.json" <<JSON
{
  "name": "$HOST_NAME",
  "description": "Image Text - Apple Vision OCR 도우미",
  "path": "$HOST_BIN_JSON",
  "type": "stdio",
  "allowed_origins": [
$ORIGINS
  ]
}
JSON
  echo "  등록: $dir/$HOST_NAME.json"
}

if [[ "${1:-}" == "--dir" ]]; then
  [[ -n "${2:-}" ]] || { echo "--dir 다음에 폴더를 지정하세요." >&2; exit 1; }
  write_manifest "$2"
  exit 0
fi

registered=0
for entry in "${BROWSERS[@]}"; do
  name="${entry%%|*}"
  data_dir="$APP_SUPPORT/${entry#*|}"
  if [[ $# -gt 0 ]]; then
    [[ " $* " == *" $name "* ]] || continue
  elif [[ "$name" != "chrome" && ! -d "$data_dir" ]]; then
    continue # 설치(실행)된 적 없는 브라우저는 건너뜀
  fi
  write_manifest "$data_dir/NativeMessagingHosts"
  registered=$((registered + 1))
done

if [[ $registered -eq 0 ]]; then
  echo "등록할 브라우저를 찾지 못했습니다. 이름을 확인하세요: $(printf '%s ' "${BROWSERS[@]%%|*}")" >&2
  exit 1
fi
echo "완료. 브라우저의 확장 설정 화면에서 '다시 확인'을 누르거나 이미지 위에 마우스를 올려 보세요."
