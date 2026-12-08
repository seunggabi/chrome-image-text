# chrome-image-text Windows native messaging host 제거
#
# 사용법:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\uninstall.ps1 -RemoveLogs
#
# install.ps1이 만든 레지스트리 키(Chrome, Edge, Whale)와 %LOCALAPPDATA%\chrome-image-text\ 의 설치 파일을 지웁니다.
# 로그(host.log)는 -RemoveLogs를 줄 때만 지웁니다. 다른 파일이 있으면 폴더는 남겨 둡니다.

param(
    [switch]$RemoveLogs
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$HostName = 'com.seunggabi.image_text'
$RegistryKeys = @(
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts',
    'HKCU:\Software\Naver\Naver Whale\NativeMessagingHosts'
)
$InstallDir = Join-Path $env:LOCALAPPDATA 'chrome-image-text'

function Write-Step([string]$Text) { Write-Host ('[삭제] ' + $Text) }

foreach ($parent in $RegistryKeys) {
    $key = Join-Path $parent $HostName
    if (Test-Path -LiteralPath $key) {
        Remove-Item -LiteralPath $key -Force
        Write-Step ('레지스트리 삭제: {0}' -f ($key -replace '^HKCU:', 'HKEY_CURRENT_USER'))
    }
}

$files = @('host.ps1', 'host.bat', ($HostName + '.json'))
if ($RemoveLogs) { $files += @('host.log', 'host.log.1') }
foreach ($name in $files) {
    $path = Join-Path $InstallDir $name
    if (Test-Path -LiteralPath $path) {
        Remove-Item -LiteralPath $path -Force
        Write-Step ('파일 삭제: {0}' -f $path)
    }
}

if ((Test-Path -LiteralPath $InstallDir) -and -not (Get-ChildItem -LiteralPath $InstallDir -Force | Select-Object -First 1)) {
    Remove-Item -LiteralPath $InstallDir -Force
    Write-Step ('폴더 삭제: {0}' -f $InstallDir)
} elseif (Test-Path -LiteralPath $InstallDir) {
    Write-Step ('남은 파일이 있어 폴더를 남겨 둡니다(로그 등): {0}' -f $InstallDir)
}

Write-Step '완료. 브라우저에 떠 있는 host 프로세스는 확장을 다시 불러오거나 브라우저를 다시 시작하면 사라집니다.'
