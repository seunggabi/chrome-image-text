#!/bin/bash
# install.sh 가 설치한 OCR 도우미와 브라우저 등록을 제거합니다.
#   ./uninstall.sh               모든 브라우저에서 제거
#   ./uninstall.sh --dir <폴더>  지정한 NativeMessagingHosts 폴더에서만 제거 (시험용)
set -euo pipefail

HOST_NAME="com.seunggabi.image_text"
APP_SUPPORT="$HOME/Library/Application Support"
INSTALL_DIR="${ITX_INSTALL_DIR:-$APP_SUPPORT/chrome-image-text}" # install.sh와 같은 환경 변수

BROWSER_DIRS=(
  "Google/Chrome"
  "Google/Chrome Beta"
  "Google/Chrome Canary"
  "Google/Chrome for Testing"
  "Chromium"
  "Naver/Whale"
  "Microsoft Edge"
  "Microsoft Edge Beta"
  "Microsoft Edge Dev"
  "Microsoft Edge Canary"
  "BraveSoftware/Brave-Browser"
  "Vivaldi"
  "Arc/User Data"
)

remove_manifest() {
  local file="$1/$HOST_NAME.json"
  if [[ -f "$file" ]]; then
    rm -f "$file"
    echo "  제거: $file"
  fi
}

if [[ "${1:-}" == "--dir" ]]; then
  [[ -n "${2:-}" ]] || { echo "--dir 다음에 폴더를 지정하세요." >&2; exit 1; }
  remove_manifest "$2"
  exit 0
fi

for d in "${BROWSER_DIRS[@]}"; do
  remove_manifest "$APP_SUPPORT/$d/NativeMessagingHosts"
done

if [[ -f "$INSTALL_DIR/image-text-host" ]]; then
  rm -f "$INSTALL_DIR/image-text-host"
  rmdir "$INSTALL_DIR" 2>/dev/null || true
  echo "  제거: $INSTALL_DIR/image-text-host"
fi
echo "완료."
