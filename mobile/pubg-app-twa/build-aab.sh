#!/usr/bin/env bash
set -euo pipefail

# MRI 배그코치 (gg.mriacademy.pubgapp) Google Play TWA AAB 1줄 빌드 스크립트 (Linux/macOS/CI)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "=== [1/3] Node 확인 ==="
node -v

if [ ! -f "app/build.gradle" ] || [ "${1:-}" = "--update" ]; then
  echo "=== [2/3] TWA Android 프로젝트 생성/동기화 ==="
  npx --yes @bubblewrap/cli update --skipPwaValidation=false
fi

echo "=== [3/3] Google Play AAB 빌드 ==="
npx --yes @bubblewrap/cli build

echo ""
echo "[OK] 빌드 완료! 생성된 .aab 파일을 Google Play Console에 업로드한 뒤,"
echo "     Play App Signing SHA-256 지문을 아래 명령으로 반영하세요:"
echo "     node mobile/pubg-app-twa/sync-assetlinks.cjs <PLAY_APP_SIGNING_SHA256>"
