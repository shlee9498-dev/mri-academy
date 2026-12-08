<#
.SYNOPSIS
  MRI 배그코치 (gg.mriacademy.pubgapp) Google Play TWA AAB 1줄 빌드 스크립트 (Windows)
.EXAMPLE
  pwsh mobile/pubg-app-twa/build-aab.ps1
#>
param(
  [switch]$UpdateManifest
)

$ErrorActionPreference = "Stop"
$twaDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $twaDir

try {
  Write-Host "=== [1/3] 환경 확인 (Node · Bubblewrap) ===" -ForegroundColor Cyan
  node -v

  if (-not (Test-Path "app\build.gradle")) {
    Write-Host "=== [2/3] 최초 TWA Android 프로젝트 생성 (twa-manifest.json 기준) ===" -ForegroundColor Cyan
    npx --yes @bubblewrap/cli update --skipPwaValidation=false
  } elseif ($UpdateManifest) {
    Write-Host "=== [2/3] twa-manifest.json 최신 동기화 ===" -ForegroundColor Cyan
    npx --yes @bubblewrap/cli update --skipPwaValidation=false
  }

  Write-Host "=== [3/3] 서명된 Google Play AAB 빌드 ===" -ForegroundColor Cyan
  npx --yes @bubblewrap/cli build

  $aab = Get-ChildItem -Filter "*.aab" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($aab) {
    Write-Host ""
    Write-Host "[OK] AAB 생성 완료: $($aab.FullName)" -ForegroundColor Green
    Write-Host "다음 단계: Google Play Console 업로드 → 앱 서명 SHA-256 복사 →" -ForegroundColor Yellow
    Write-Host "  node mobile/pubg-app-twa/sync-assetlinks.cjs <PLAY_APP_SIGNING_SHA256>" -ForegroundColor Yellow
  }
} finally {
  Pop-Location
}
