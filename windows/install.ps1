# chrome-image-text Windows native messaging host 설치 (관리자 권한 불필요)
#
# 사용법(PowerShell 창에서):
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1 -ExtensionId abcdefghijklmnopabcdefghijklmnop
#
# 하는 일:
#   1. host.ps1, host.bat을 %LOCALAPPDATA%\chrome-image-text\ 로 복사
#   2. 같은 폴더에 host manifest(com.seunggabi.image_text.json)를 씀
#      allowed_origins = 저장소 루트 extension-id.txt의 모든 ID(한 줄에 하나, 빈 줄과 # 뒤 주석 무시) + -ExtensionId 인자
#   3. HKCU 레지스트리에 manifest 경로 등록: Chrome, Edge, Whale
#   4. 이 PC의 OCR 언어를 확인하고 한국어가 없으면 설치 방법 안내

param(
    [string[]]$ExtensionId = @()
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$HostName = 'com.seunggabi.image_text'
$RegistryKeys = @(
    # Chrome: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
    # Edge: https://learn.microsoft.com/microsoft-edge/extensions/developer-guide/native-messaging
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts',
    # Whale: 공식 문서를 찾지 못한 추정 경로(미확인). Whale이 Chromium 기본 동작을 따른다면 위 Chrome 키를 읽습니다.
    'HKCU:\Software\Naver\Naver Whale\NativeMessagingHosts'
)

$SourceDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent $SourceDir
$InstallDir = Join-Path $env:LOCALAPPDATA 'chrome-image-text'
$ManifestPath = Join-Path $InstallDir ($HostName + '.json')
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Step([string]$Text) { Write-Host ('[설치] ' + $Text) }

# ---------------------------------------------------------------- 확장 ID

$ids = New-Object System.Collections.Generic.List[string]
foreach ($id in $ExtensionId) {
    foreach ($part in ($id -split '[,\s]+')) { if ($part) { $ids.Add($part.Trim()) } }
}
$idFile = Join-Path $RepoRoot 'extension-id.txt'
if (Test-Path -LiteralPath $idFile) {
    foreach ($line in [System.IO.File]::ReadAllLines($idFile)) {
        # PROTOCOL.md: 한 줄에 ID 하나, 빈 줄과 '#' 뒤의 주석은 무시
        $t = $line.TrimStart([char]0xFEFF)
        $hash = $t.IndexOf('#')
        if ($hash -ge 0) { $t = $t.Substring(0, $hash) }
        $t = $t.Trim()
        if ($t.Length -eq 0) { continue }
        $ids.Add($t)
    }
} else {
    Write-Step ('{0} 파일이 없습니다. -ExtensionId 인자만 사용합니다.' -f $idFile)
}

$origins = New-Object System.Collections.Generic.List[string]
foreach ($id in $ids) {
    if ($id -cnotmatch '^[a-p]{32}$') {
        throw ('확장 ID 형식이 아닙니다: "{0}" (a~p 소문자 32자여야 합니다)' -f $id)
    }
    $origin = 'chrome-extension://' + $id + '/'
    if (-not $origins.Contains($origin)) { $origins.Add($origin) }
}
if ($origins.Count -eq 0) {
    throw '확장 ID가 없습니다. 저장소 루트 extension-id.txt에 ID를 적거나 -ExtensionId 로 넘기세요. (chrome://extensions 에서 확인)'
}

# ---------------------------------------------------------------- 파일 복사

if (-not (Test-Path -LiteralPath $InstallDir)) { $null = New-Item -ItemType Directory -Path $InstallDir -Force }
foreach ($name in @('host.ps1', 'host.bat')) {
    $src = Join-Path $SourceDir $name
    if (-not (Test-Path -LiteralPath $src)) { throw ('{0} 이(가) 없습니다' -f $src) }
    Copy-Item -LiteralPath $src -Destination (Join-Path $InstallDir $name) -Force
    # 인터넷에서 받은 zip이면 Zone.Identifier가 붙어 실행 정책에 막힐 수 있으므로 풀어 둡니다.
    Unblock-File -LiteralPath (Join-Path $InstallDir $name)
}
Write-Step ('host 파일 복사: {0}' -f $InstallDir)

# ---------------------------------------------------------------- manifest

$manifest = [ordered]@{
    name            = $HostName
    description     = 'chrome-image-text OCR host (Windows.Media.Ocr)'
    path            = (Join-Path $InstallDir 'host.bat')
    type            = 'stdio'
    allowed_origins = $origins.ToArray()
}
$json = ConvertTo-Json -InputObject $manifest -Depth 4
[System.IO.File]::WriteAllText($ManifestPath, $json, $Utf8NoBom)
Write-Step ('manifest 작성: {0}' -f $ManifestPath)
foreach ($o in $origins) { Write-Step ('  허용: {0}' -f $o) }

# ---------------------------------------------------------------- 레지스트리

foreach ($parent in $RegistryKeys) {
    $key = Join-Path $parent $HostName
    if (-not (Test-Path -LiteralPath $key)) { $null = New-Item -Path $key -Force }
    Set-ItemProperty -LiteralPath $key -Name '(default)' -Value $ManifestPath
    Write-Step ('레지스트리 등록: {0}' -f ($key -replace '^HKCU:', 'HKEY_CURRENT_USER'))
}

# ---------------------------------------------------------------- OCR 언어 확인

$hasKorean = $false
$languages = @()
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
    $languages = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
    $hasKorean = [Windows.Media.Ocr.OcrEngine]::IsLanguageSupported((New-Object Windows.Globalization.Language('ko')))
    Write-Step ('설치된 OCR 언어: {0}' -f ($(if ($languages.Count) { $languages -join ', ' } else { '(없음)' })))
} catch {
    Write-Warning ('Windows OCR(Windows.Media.Ocr)을 불러오지 못했습니다: {0}' -f $_.Exception.Message)
}

if (-not $hasKorean) {
    Write-Host ''
    Write-Host '한국어 OCR 언어가 없습니다. 지금은 다른 언어 엔진으로 동작하며 한글은 인식되지 않을 수 있습니다.' -ForegroundColor Yellow
    Write-Host '다음 중 하나로 설치한 뒤 브라우저를 다시 시작하세요.'
    Write-Host ''
    Write-Host '  방법 1) 관리자 권한 PowerShell에서:'
    Write-Host '    Add-WindowsCapability -Online -Name "Language.Basic~~~ko-KR~0.0.1.0"'
    Write-Host '    Add-WindowsCapability -Online -Name "Language.OCR~~~ko-KR~0.0.1.0"'
    Write-Host '    (확인) Get-WindowsCapability -Online -Name "Language.OCR~~~ko-KR*"'
    Write-Host ''
    Write-Host '  방법 2) 설정 앱:'
    Write-Host '    설정 > 시간 및 언어 > 언어 및 지역 > 언어 추가 > 한국어'
    Write-Host '    (Windows 10: 설정 > 시간 및 언어 > 언어 > 기본 설정 언어 추가 > 한국어)'
    Write-Host '    표시 언어로 바꿀 필요는 없습니다. 언어 기능을 설치하면 OCR(광학 문자 인식)도 함께 들어옵니다.'
}

Write-Host ''
Write-Step '완료. 확인하려면: powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1 -Installed'
Write-Step '브라우저가 이미 host를 띄워 두었다면 확장을 다시 불러오거나 브라우저를 다시 시작하세요.'
