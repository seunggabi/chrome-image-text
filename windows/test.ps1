# chrome-image-text Windows host 자가 시험
#
# 사용법:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1              # 저장소의 windows\host.bat 시험
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\test.ps1 -Installed   # install.ps1이 설치한 host 시험
#   ... -RequireKorean   # 한국어 OCR이 없으면 SKIP 대신 FAIL
#
# 하는 일: System.Drawing으로 시험 이미지를 그려 host를 브라우저처럼(cmd.exe /d /s /c) 띄우고,
# 실제 native messaging 프레임(4바이트 little-endian 길이 + UTF-8 JSON)으로 요청을 보내 응답을 확인합니다.
# 한 프로세스에 여러 요청을 차례로 보낸 뒤 stdin을 닫아 정상 종료(exit 0)까지 확인합니다.

param(
    [switch]$Installed,
    [switch]$RequireKorean,
    [string]$HostPath,
    [int]$TimeoutSeconds = 60
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not $HostPath) {
    if ($Installed) { $HostPath = Join-Path $env:LOCALAPPDATA 'chrome-image-text\host.bat' }
    else { $HostPath = Join-Path $PSScriptRoot 'host.bat' }
}
if (-not (Test-Path -LiteralPath $HostPath)) { throw ('host를 찾지 못했습니다: {0}' -f $HostPath) }

$script:Pass = 0; $script:Fail = 0; $script:Skip = 0
function Report([string]$Status, [string]$Name, [string]$Detail = '') {
    switch ($Status) {
        'PASS' { $script:Pass++; $color = 'Green' }
        'FAIL' { $script:Fail++; $color = 'Red' }
        default { $script:Skip++; $color = 'Yellow' }
    }
    $msg = '[{0}] {1}' -f $Status, $Name
    if ($Detail) { $msg += ' - ' + $Detail }
    Write-Host $msg -ForegroundColor $color
}
function Check([bool]$Ok, [string]$Name, [string]$Detail = '') {
    if ($Ok) { Report 'PASS' $Name $Detail } else { Report 'FAIL' $Name $Detail }
}

# ---------------------------------------------------------------- JSON

$Serializer = $null
try {
    Add-Type -AssemblyName System.Web.Extensions
    $Serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $Serializer.MaxJsonLength = [int]::MaxValue
} catch { $Serializer = $null }
function From-Json([string]$s) {
    if ($Serializer) { return $Serializer.DeserializeObject($s) }
    return (ConvertFrom-Json -InputObject $s -AsHashtable)
}
function To-Json($v) {
    # 응답 표시용
    try {
        if ($Serializer) { return $Serializer.Serialize($v) }
        return (ConvertTo-Json -InputObject $v -Depth 10 -Compress)
    } catch { return [string]$v }
}

# ---------------------------------------------------------------- host 프로세스

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $env:COMSPEC
# Chrome과 같은 방식: %COMSPEC% /d /s /c ""host.bat" <origin> --parent-window=0"
$psi.Arguments = '/d /s /c ""{0}" chrome-extension://test/ --parent-window=0"' -f $HostPath
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $false
$psi.CreateNoWindow = $true
# 콘솔 입력 코드 페이지가 UTF-8(65001)이면 .NET Framework가 StandardInput을 만들면서 BOM(EF BB BF)을
# host의 stdin에 먼저 써 넣습니다. host는 이를 메시지 길이로 읽어 바로 종료합니다(브라우저는 BOM을 보내지 않음).
# BOM 없는 UTF-8 인코딩으로 바꿔 두면 써 넣지 않습니다. 코드 페이지 자체는 그대로입니다.
try {
    if ([Console]::InputEncoding.CodePage -eq 65001) { [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false) }
} catch { }
$proc = [System.Diagnostics.Process]::Start($psi)
$inStream = $proc.StandardInput.BaseStream
$outStream = $proc.StandardOutput.BaseStream
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Read-Exact([int]$Count) {
    $buf = New-Object byte[] $Count
    $off = 0
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ($off -lt $Count) {
        $left = [int]($deadline - (Get-Date)).TotalMilliseconds
        if ($left -le 0) { throw ('응답 대기 시간 초과({0}초)' -f $TimeoutSeconds) }
        $task = $outStream.ReadAsync($buf, $off, $Count - $off)
        if (-not $task.Wait($left)) { throw ('응답 대기 시간 초과({0}초)' -f $TimeoutSeconds) }
        if ($task.Result -le 0) { throw 'host가 응답 도중 stdout을 닫았습니다' }
        $off += $task.Result
    }
    return , $buf
}

function Send-Raw([byte[]]$Body) {
    $inStream.Write([BitConverter]::GetBytes([uint32]$Body.Length), 0, 4)
    $inStream.Write($Body, 0, $Body.Length)
    $inStream.Flush()
}

function Receive {
    $len = [BitConverter]::ToUInt32((Read-Exact 4), 0)
    if ($len -gt 1MB) { throw ('응답이 1MB를 넘습니다: {0}' -f $len) }
    $body = Read-Exact ([int]$len)
    $text = $utf8.GetString($body)
    if ($text.Length -gt 0 -and $text[0] -eq [char]0xFEFF) { throw '응답에 BOM이 붙어 있습니다' }
    return (From-Json $text)
}

# 요청 JSON은 직접 만듭니다(값이 정수 id, 단순 문자열 id, base64뿐이라 이스케이프가 필요 없음).
function Call($Id, [string]$Image, [switch]$Ping) {
    if ($Id -is [string]) { $idJson = '"' + $Id + '"' } else { $idJson = [string]$Id }
    if ($Ping) { $json = '{"id":' + $idJson + ',"ping":true}' }
    else { $json = '{"id":' + $idJson + ',"image":"' + $Image + '"}' }
    Send-Raw ($utf8.GetBytes($json))
    return (Receive)
}

# ---------------------------------------------------------------- 이미지 그리기

function New-TextImage([int]$Width, [int]$Height, [object[]]$Items) {
    # $Items: @{ text; font; size; x; y }. 반환: @{ base64; boxes(정규화 기대 box 목록); fontOk }
    $bmp = New-Object System.Drawing.Bitmap($Width, $Height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::White)
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $fmt = [System.Drawing.StringFormat]::GenericTypographic
    $boxes = @()
    $fontOk = $true
    foreach ($it in $Items) {
        $font = New-Object System.Drawing.Font($it.font, [single]$it.size, [System.Drawing.GraphicsUnit]::Pixel)
        # Font.Name은 UI 언어로 현지화될 수 있으므로(예: 맑은 고딕) 영어(1033) 이름으로 비교합니다.
        if ($font.FontFamily.GetName(1033) -ne $it.font) { $fontOk = $false }
        $g.DrawString($it.text, $font, [System.Drawing.Brushes]::Black, [single]$it.x, [single]$it.y, $fmt)
        $sz = $g.MeasureString($it.text, $font, (New-Object System.Drawing.PointF(0, 0)), $fmt)
        $boxes += , @{ x = $it.x / $Width; y = $it.y / $Height; w = $sz.Width / $Width; h = $sz.Height / $Height }
        $font.Dispose()
    }
    $g.Dispose()
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    return @{ base64 = [Convert]::ToBase64String($ms.ToArray()); boxes = $boxes; fontOk = $fontOk }
}

function Squash([string]$s) { return ($s -replace '\s+', '').ToLowerInvariant() }

# 응답 공통 형식 검사: width/height, 좌표 0~1, words를 " "로 이으면 text
function Test-Shape($Resp, [int]$W, [int]$H, [string]$Name) {
    if ($Resp.ContainsKey('error')) { Check $false $Name ('error: ' + $Resp['error']); return $false }
    $ok = ([int]$Resp['width'] -eq $W) -and ([int]$Resp['height'] -eq $H)
    Check $ok ($Name + ': width/height') ('{0}x{1}' -f $Resp['width'], $Resp['height'])
    $bad = @()
    foreach ($l in $Resp['lines']) {
        $boxes = @($l) + @($(if ($l.ContainsKey('words')) { $l['words'] } else { @() }))
        foreach ($b in $boxes) {
            $x = [double]$b['x']; $y = [double]$b['y']; $bw = [double]$b['w']; $bh = [double]$b['h']
            if ($x -lt 0 -or $y -lt 0 -or $bw -lt 0 -or $bh -lt 0 -or ($x + $bw) -gt 1.0001 -or ($y + $bh) -gt 1.0001) { $bad += $b['text'] }
        }
        if ($l.ContainsKey('words')) {
            $joined = [string]::Join(' ', @($l['words'] | ForEach-Object { [string]$_['text'] }))
            if ($joined -cne [string]$l['text']) { $bad += ('words≠text: "{0}" vs "{1}"' -f $joined, $l['text']) }
        }
    }
    Check ($bad.Count -eq 0) ($Name + ': 좌표 범위·words 규약') ($bad -join '; ')
    return $true
}

function Find-Line($Resp, [string]$Expected) {
    foreach ($l in $Resp['lines']) { if ((Squash $l['text']) -eq (Squash $Expected)) { return $l } }
    return $null
}

function Test-Box($Line, $Box, [string]$Name) {
    $cx = [double]$Line['x'] + [double]$Line['w'] / 2
    $cy = [double]$Line['y'] + [double]$Line['h'] / 2
    $inside = $cx -ge $Box.x -and $cx -le ($Box.x + $Box.w) -and $cy -ge $Box.y -and $cy -le ($Box.y + $Box.h)
    $ratio = [double]$Line['w'] / $Box.w
    $detail = '응답 x={0:N3} y={1:N3} w={2:N3} h={3:N3} / 기대 x={4:N3} y={5:N3} w={6:N3} h={7:N3}' -f [double]$Line['x'], [double]$Line['y'], [double]$Line['w'], [double]$Line['h'], $Box.x, $Box.y, $Box.w, $Box.h
    Check ($inside -and $ratio -gt 0.6 -and $ratio -lt 1.4) ($Name + ': 줄 box 위치') $detail
}

function Text-Of($Resp) { return (@($Resp['lines'] | ForEach-Object { '"' + $_['text'] + '"' }) -join ', ') }

# ---------------------------------------------------------------- 시험

Write-Host ('host: {0}' -f $HostPath)
try {
    # 1. ping
    $r = Call 1 -Ping
    Check ($r['id'] -eq 1 -and $r['pong'] -eq $true -and $r['platform'] -eq 'windows' -and $r['version'] -eq '1.0.0') 'ping' (To-Json $r)
    $lang = $null
    if ($r.ContainsKey('ocrLanguage')) { $lang = $r['ocrLanguage'] }
    Check ($null -ne $lang) 'OCR 엔진 초기화' ('ocrLanguage=' + $lang)
    $korean = ($null -ne $lang) -and ([string]$lang).StartsWith('ko')

    # 2. 오류 처리: 깨진 JSON, 깨진 이미지 (id가 그대로 돌아와야 함)
    Send-Raw ($utf8.GetBytes('{not json'))
    $r = Receive
    Check ($null -eq $r['id'] -and $r.ContainsKey('error')) '깨진 JSON → id null 오류' (To-Json $r)
    $r = Call 'bad-image' ([Convert]::ToBase64String([byte[]](1, 2, 3, 4, 5, 6, 7, 8)))
    Check ($r['id'] -eq 'bad-image' -and $r.ContainsKey('error')) '이미지가 아닌 바이트 → 오류' (To-Json $r)

    # 2-1. PNG가 아닌 형식(JPEG)은 거부 (PROTOCOL.md: PNG만 허용)
    $bmp = New-Object System.Drawing.Bitmap(64, 32)
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $bmp.Dispose()
    $r = Call 'jpeg' ([Convert]::ToBase64String($ms.ToArray()))
    Check ($r['id'] -eq 'jpeg' -and $r.ContainsKey('error') -and ([string]$r['error']).Contains('PNG')) 'JPEG → PNG만 받는다는 오류' (To-Json $r)

    # 2-2. 한 변이 8192px를 넘는 PNG는 거부 (실제 8193x8 PNG)
    $bmp = New-Object System.Drawing.Bitmap(8193, 8)
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    $r = Call 'too-wide' ([Convert]::ToBase64String($ms.ToArray()))
    Check ($r['id'] -eq 'too-wide' -and $r.ContainsKey('error') -and ([string]$r['error']).Contains('8192')) '8193px PNG → 크기 초과 오류' (To-Json $r)

    # 2-3. 헤더만 있고 100000x100000이라고 주장하는 PNG도 디코드 전에 거부
    $hdr = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 1, 0x86, 0xA0, 0, 1, 0x86, 0xA0, 8, 2, 0, 0, 0)
    $r = Call 'fake-huge' ([Convert]::ToBase64String($hdr))
    Check ($r['id'] -eq 'fake-huge' -and $r.ContainsKey('error') -and ([string]$r['error']).Contains('8192')) '100000px라고 주장하는 PNG 헤더 → 크기 초과 오류' (To-Json $r)

    # 2-4. 헤더는 정상이지만 데이터가 잘린 PNG는 디코딩 오류
    $r = Call 'truncated' ([Convert]::ToBase64String([byte[]]($hdr[0..15] + [byte[]](0, 0, 0, 100, 0, 0, 0, 100, 8, 2, 0, 0, 0))))
    Check ($r['id'] -eq 'truncated' -and $r.ContainsKey('error')) '잘린 PNG → 오류' (To-Json $r)

    # 3. 영문
    $W = 900; $H = 200
    $img = New-TextImage $W $H @(@{ text = 'Hello World 2026'; font = 'Arial'; size = 56; x = 60; y = 60 })
    $r = Call 3 $img.base64
    if (Test-Shape $r $W $H '영문') {
        $line = Find-Line $r 'Hello World 2026'
        Check ($null -ne $line) '영문: 글자' ('인식: ' + (Text-Of $r))
        if ($line) {
            Test-Box $line $img.boxes[0] '영문'
            Check (@($line['words']).Count -eq 3) '영문: 단어 3개' ([string]$line['text'])
        }
    }

    # 4. 한글 / 한영 혼합 (한국어 엔진과 '맑은 고딕' 글꼴이 있을 때만)
    $W = 1000; $H = 320
    $img = New-TextImage $W $H @(
        @{ text = '안녕하세요 반갑습니다'; font = 'Malgun Gothic'; size = 56; x = 50; y = 50 },
        @{ text = 'Live Text 2026 테스트 문장입니다'; font = 'Malgun Gothic'; size = 56; x = 50; y = 190 })
    if (-not $korean -or -not $img.fontOk) {
        $why = $(if (-not $korean) { '한국어 OCR 언어 없음(ocrLanguage=' + $lang + ')' } else { 'Malgun Gothic 글꼴 없음' })
        if ($RequireKorean) { Report 'FAIL' '한글' $why } else { Report 'SKIP' '한글·한영 혼합' $why }
    } else {
        $r = Call 4 $img.base64
        if (Test-Shape $r $W $H '한글') {
            $line = Find-Line $r '안녕하세요 반갑습니다'
            Check ($null -ne $line) '한글: 글자' ('인식: ' + (Text-Of $r))
            if ($line) {
                Test-Box $line $img.boxes[0] '한글'
                Check ([string]$line['text'] -ceq '안녕하세요 반갑습니다') '한글: 띄어쓰기' ('"' + $line['text'] + '"')
            }
            $line = Find-Line $r 'Live Text 2026 테스트 문장입니다'
            Check ($null -ne $line) '한영 혼합: 글자' ('인식: ' + (Text-Of $r))
            if ($line) {
                Test-Box $line $img.boxes[1] '한영 혼합'
                Check ([string]$line['text'] -ceq 'Live Text 2026 테스트 문장입니다') '한영 혼합: 띄어쓰기' ('"' + $line['text'] + '"')
            }
        }
    }

    # 5. 상한(8192px) 안에서 큰 이미지. OcrEngine.MaxImageDimension보다 크면 축소 경로를 탑니다.
    #    응답 width/height는 원본 크기, 좌표는 원본 기준 정규화여야 함
    $W = 8000; $H = 600
    $img = New-TextImage $W $H @(@{ text = 'Wide Image Test'; font = 'Arial'; size = 120; x = 3000; y = 200 })
    $r = Call 5 $img.base64
    Write-Host ('  (OcrEngine.MaxImageDimension은 host 로그에 축소 여부로 남습니다)')
    if (Test-Shape $r $W $H '큰 이미지') {
        $line = Find-Line $r 'Wide Image Test'
        Check ($null -ne $line) '큰 이미지: 글자' ('인식: ' + (Text-Of $r))
        if ($line) { Test-Box $line $img.boxes[0] '큰 이미지' }
    }

    # 6. 수 MB 요청(프레이밍·JSON 길이 제한 확인). 잡음 이미지라 글자는 보지 않고 오류 없이 응답하는지만 봅니다.
    $bmp = New-Object System.Drawing.Bitmap(1600, 1600, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $rect = New-Object System.Drawing.Rectangle(0, 0, 1600, 1600)
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, $bmp.PixelFormat)
    $noise = New-Object byte[] ($data.Stride * 1600)
    (New-Object System.Random(42)).NextBytes($noise)
    for ($i = 3; $i -lt $noise.Length; $i += 4) { $noise[$i] = 255 }
    [System.Runtime.InteropServices.Marshal]::Copy($noise, 0, $data.Scan0, $noise.Length)
    $bmp.UnlockBits($data)
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    $b64 = [Convert]::ToBase64String($ms.ToArray())
    $r = Call 6 $b64
    Check ($r['id'] -eq 6 -and -not $r.ContainsKey('error') -and [int]$r['width'] -eq 1600) ('큰 요청 {0:N1}MB' -f ($b64.Length / 1MB)) $(if ($r.ContainsKey('error')) { $r['error'] } else { '줄 ' + @($r['lines']).Count + '개' })

    # 7. 같은 프로세스에서 ping 한 번 더, 그다음 stdin을 닫으면 정상 종료
    $r = Call 7 -Ping
    Check ($r['id'] -eq 7 -and $r['pong'] -eq $true) '여러 요청 뒤 ping'
    $inStream.Close()
    $exited = $proc.WaitForExit(15000)
    Check ($exited -and $proc.ExitCode -eq 0) 'stdin 닫으면 종료(exit 0)' $(if ($exited) { 'exit ' + $proc.ExitCode } else { '종료 안 됨' })
} catch {
    Report 'FAIL' '시험 중단' $_.Exception.Message
} finally {
    if (-not $proc.HasExited) { $proc.Kill() }
}

$logFile = Join-Path $env:LOCALAPPDATA 'chrome-image-text\host.log'
Write-Host ''
Write-Host ('결과: 통과 {0}, 실패 {1}, 건너뜀 {2}' -f $script:Pass, $script:Fail, $script:Skip)
Write-Host ('host 로그: {0}' -f $logFile)
if ($script:Fail -gt 0) { exit 1 }
exit 0
