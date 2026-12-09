# chrome-image-text Windows native messaging host (Windows PowerShell 5.1)
#
# Chrome/Edge/Whale이 host.bat을 통해 이 스크립트를 띄웁니다. 규약은 저장소 루트 PROTOCOL.md를 따릅니다.
# - stdin/stdout은 바이너리 스트림으로만 다룹니다. stdout에는 프레임된 응답 외에 아무것도 쓰지 않습니다.
# - 로그는 %LOCALAPPDATA%\chrome-image-text\host.log 에 남깁니다.
# - OCR 엔진은 Windows 내장 Windows.Media.Ocr.OcrEngine(WinRT)입니다. 첫 OCR/ping 요청 때 불러옵니다.

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'

$ScriptArgs = @($args)
$HostVersion = '1.0.0'
$MaxOutgoing = 1024 * 1024              # host -> 브라우저: 메시지 하나당 1 MB (Chrome 문서)
$MaxIncoming = 64 * 1024 * 1024 + 1024  # 브라우저 -> host: 64 MiB (Chrome 문서) + 여유
# 한글 OCR 결과가 글자 단위로 쪼개져 나올 때 붙일 간격 기준(줄 높이 대비 비율). 실제 띄어쓰기보다 좁아야 합니다.
# 측정값(맑은 고딕 56px): 단어 안 조각 간격 0.32, 실제 띄어쓰기 0.49 이상.
$CjkMergeGapRatio = 0.4
# 영문 단어를 영어 엔진 결과로 바꿀 때 두 box가 같은 단어라고 볼 최소 IoU
$LatinMatchIoU = 0.5
# PROTOCOL.md: PNG만 받고, 디코드 전에 헤더의 픽셀 크기를 확인해 한 변이 이 값을 넘으면 거부합니다.
$MaxPixelEdge = 8192
$PngSignature = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

# ---------------------------------------------------------------- 로그

$LogDir = $env:LOCALAPPDATA
if (-not $LogDir) { $LogDir = [System.IO.Path]::GetTempPath() }
$LogDir = Join-Path $LogDir 'chrome-image-text'
$LogFile = Join-Path $LogDir 'host.log'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Log([string]$Message) {
    try {
        if (-not (Test-Path -LiteralPath $LogDir)) { $null = New-Item -ItemType Directory -Path $LogDir -Force }
        if ((Test-Path -LiteralPath $LogFile) -and ((Get-Item -LiteralPath $LogFile).Length -gt 1MB)) {
            Move-Item -LiteralPath $LogFile -Destination ($LogFile + '.1') -Force
        }
        $line = '{0} [{1}] {2}{3}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $PID, $Message, [Environment]::NewLine
        [System.IO.File]::AppendAllText($LogFile, $line, $Utf8NoBom)
    } catch {
        # 로그 실패로 host가 죽으면 안 됩니다.
    }
}

# ---------------------------------------------------------------- JSON
# 요청: Windows PowerShell 5.1의 ConvertFrom-Json은 큰 문자열(수십 MB base64)에서 길이 제한에 걸릴 수 있어
#       JavaScriptSerializer(MaxJsonLength = int.MaxValue)로 읽습니다. 없으면(PowerShell 7) ConvertFrom-Json -AsHashtable.
# 응답: 출력 형식을 확실히 통제하려고 직접 직렬화합니다(ConvertTo-Json 5.1의 깊이·배열 풀림 문제 회피).

$script:Serializer = $null
try {
    Add-Type -AssemblyName System.Web.Extensions
    $script:Serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $script:Serializer.MaxJsonLength = [int]::MaxValue
    $script:Serializer.RecursionLimit = 64
} catch {
    $script:Serializer = $null
}

function ConvertFrom-JsonText([string]$Text) {
    if ($script:Serializer) { return $script:Serializer.DeserializeObject($Text) }
    return (ConvertFrom-Json -InputObject $Text -AsHashtable)
}

$Invariant = [System.Globalization.CultureInfo]::InvariantCulture

function Add-JsonValue([System.Text.StringBuilder]$Sb, $Value) {
    if ($Value -is [System.Management.Automation.PSObject]) { $Value = $Value.BaseObject }
    if ($null -eq $Value) { $null = $Sb.Append('null'); return }
    if ($Value -is [bool]) { if ($Value) { $null = $Sb.Append('true') } else { $null = $Sb.Append('false') }; return }
    if ($Value -is [string] -or $Value -is [char]) {
        $null = $Sb.Append('"')
        foreach ($c in ([string]$Value).ToCharArray()) {
            $n = [int]$c
            if ($c -eq '"') { $null = $Sb.Append('\"') }
            elseif ($c -eq '\') { $null = $Sb.Append('\\') }
            elseif ($n -lt 0x20 -or $n -eq 0x2028 -or $n -eq 0x2029) { $null = $Sb.Append(('\u{0:x4}' -f $n)) }
            else { $null = $Sb.Append($c) }
        }
        $null = $Sb.Append('"')
        return
    }
    if ($Value -is [double] -or $Value -is [single]) {
        $d = [double]$Value
        if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { $null = $Sb.Append('null') }
        else { $null = $Sb.Append($d.ToString('R', $Invariant)) }
        return
    }
    if ($Value -is [int] -or $Value -is [long] -or $Value -is [decimal] -or $Value -is [uint32] -or $Value -is [int16] -or $Value -is [byte] -or $Value -is [uint64]) {
        $null = $Sb.Append(([System.IFormattable]$Value).ToString($null, $Invariant))
        return
    }
    if ($Value -is [System.Collections.IDictionary]) {
        $null = $Sb.Append('{')
        $first = $true
        foreach ($key in $Value.Keys) {
            if (-not $first) { $null = $Sb.Append(',') }
            $first = $false
            Add-JsonValue $Sb ([string]$key)
            $null = $Sb.Append(':')
            Add-JsonValue $Sb $Value[$key]
        }
        $null = $Sb.Append('}')
        return
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        $null = $Sb.Append('[')
        $first = $true
        foreach ($item in $Value) {
            if (-not $first) { $null = $Sb.Append(',') }
            $first = $false
            Add-JsonValue $Sb $item
        }
        $null = $Sb.Append(']')
        return
    }
    Add-JsonValue $Sb ([string]$Value)
}

function ConvertTo-JsonText($Value) {
    $sb = New-Object System.Text.StringBuilder
    Add-JsonValue $sb $Value
    return $sb.ToString()
}

# ---------------------------------------------------------------- 프레임 입출력

$StdIn = [Console]::OpenStandardInput()
$StdOut = [Console]::OpenStandardOutput()

# 정확히 $Count 바이트를 읽습니다. 중간에 EOF면 $null.
function Read-Exact([int]$Count) {
    $buffer = New-Object byte[] $Count
    $offset = 0
    while ($offset -lt $Count) {
        $n = $StdIn.Read($buffer, $offset, $Count - $offset)
        if ($n -le 0) { return $null }
        $offset += $n
    }
    return , $buffer
}

function Write-Frame([byte[]]$Body) {
    $header = [BitConverter]::GetBytes([uint32]$Body.Length)  # Windows(x64/ARM64)는 little-endian = 호스트 바이트 순서
    $StdOut.Write($header, 0, 4)
    $StdOut.Write($Body, 0, $Body.Length)
    $StdOut.Flush()
}

function Send-Response($Response) {
    $bytes = $Utf8NoBom.GetBytes((ConvertTo-JsonText $Response))
    if ($bytes.Length -gt $MaxOutgoing -and $Response.Contains('lines')) {
        # words는 선택 항목이므로 먼저 빼 봅니다.
        foreach ($line in $Response['lines']) { $line.Remove('words') }
        $bytes = $Utf8NoBom.GetBytes((ConvertTo-JsonText $Response))
        Write-Log ('응답이 1MB를 넘어 words를 뺐습니다 ({0} bytes)' -f $bytes.Length)
    }
    if ($bytes.Length -gt $MaxOutgoing) {
        $err = [ordered]@{ id = $Response['id']; error = '인식 결과가 너무 큽니다(1MB 초과)' }
        $bytes = $Utf8NoBom.GetBytes((ConvertTo-JsonText $err))
    }
    Write-Frame $bytes
}

# ---------------------------------------------------------------- WinRT OCR

$script:OcrReady = $false
$script:Engine = $null
$script:LatinEngine = $null
$script:AsTaskGeneric = $null

function Initialize-Ocr {
    if ($script:OcrReady) { return }

    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Foundation.IAsyncOperation`1, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]

    # WindowsRuntimeSystemExtensions.AsTask<TResult>(IAsyncOperation<TResult>)
    foreach ($m in [System.WindowsRuntimeSystemExtensions].GetMethods()) {
        if ($m.Name -ne 'AsTask' -or -not $m.IsGenericMethodDefinition) { continue }
        $ps = $m.GetParameters()
        if ($ps.Count -eq 1 -and $ps[0].ParameterType.Name -eq 'IAsyncOperation`1') { $script:AsTaskGeneric = $m; break }
    }
    if (-not $script:AsTaskGeneric) { throw 'AsTask(IAsyncOperation) 메서드를 찾지 못했습니다' }

    $engine = $null
    $korean = New-Object Windows.Globalization.Language('ko')
    if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($korean)) {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($korean)
    }
    if ($engine) {
        Write-Log ('OCR 엔진: 한국어({0})' -f $engine.RecognizerLanguage.LanguageTag)
    } else {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        if (-not $engine) {
            foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
                $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
                if ($engine) { break }
            }
        }
        if (-not $engine) { throw '설치된 OCR 언어가 없습니다. windows\README.md의 "한국어 OCR 언어 설치"를 보세요' }
        Write-Log ('한국어 OCR 언어가 없어 {0} 엔진으로 대신합니다. 한글은 인식되지 않을 수 있습니다' -f $engine.RecognizerLanguage.LanguageTag)
    }
    $script:Engine = $engine

    # 한국어 엔진은 영문 l/I를 자주 틀립니다(HelIO, lmage). 영어 엔진이 있으면 한글 없는 단어만 다시 읽습니다.
    $script:LatinEngine = $null
    if (-not $engine.RecognizerLanguage.LanguageTag.StartsWith('en')) {
        $english = New-Object Windows.Globalization.Language('en-US')
        if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($english)) {
            $script:LatinEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($english)
        }
        if ($script:LatinEngine) { Write-Log ('영문 보조 엔진: {0}' -f $script:LatinEngine.RecognizerLanguage.LanguageTag) }
    }
    $script:OcrReady = $true
}

function Wait-WinRT($Operation, [Type]$ResultType) {
    $task = $script:AsTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    try {
        if (-not $task.Wait(60000)) { throw 'WinRT 작업이 60초 안에 끝나지 않았습니다' }
    } catch [System.AggregateException] {
        throw $_.Exception.InnerException
    }
    return $task.Result
}

function Test-Cjk([char]$c) {
    $n = [int]$c
    return (($n -ge 0xAC00 -and $n -le 0xD7A3) -or  # 한글 음절
            ($n -ge 0x1100 -and $n -le 0x11FF) -or  # 한글 자모
            ($n -ge 0x3130 -and $n -le 0x318F) -or  # 한글 호환 자모
            ($n -ge 0x3040 -and $n -le 0x30FF) -or  # 히라가나/가타카나
            ($n -ge 0x4E00 -and $n -le 0x9FFF))     # CJK 통합 한자
}

# 영문 글자가 있고 CJK 글자가 없는 단어
function Test-LatinWord([string]$Text) {
    if ($Text -cnotmatch '[A-Za-z]') { return $false }
    foreach ($c in $Text.ToCharArray()) { if (Test-Cjk $c) { return $false } }
    return $true
}

# 영어 엔진 단어 중 box가 $LatinMatchIoU 이상 겹치는 단어의 글자(공백 제거). 없으면 $null
function Find-LatinText($Rect, [object[]]$LatinWords) {
    $best = $null; $bestIoU = [double]$LatinMatchIoU
    foreach ($lw in $LatinWords) {
        $o = $lw.BoundingRect
        $ix = [Math]::Min($Rect.X + $Rect.Width, $o.X + $o.Width) - [Math]::Max($Rect.X, $o.X)
        $iy = [Math]::Min($Rect.Y + $Rect.Height, $o.Y + $o.Height) - [Math]::Max($Rect.Y, $o.Y)
        if ($ix -le 0 -or $iy -le 0) { continue }
        $inter = [double]$ix * $iy
        $iou = $inter / ($Rect.Width * $Rect.Height + $o.Width * $o.Height - $inter)
        if ($iou -ge $bestIoU) { $bestIoU = $iou; $best = ([string]$lw.Text) -replace '\s+', '' }
    }
    if ($best) { return $best }
    return $null
}

function New-Box([double]$X, [double]$Y, [double]$W, [double]$H, [double]$ImgW, [double]$ImgH) {
    $x0 = [Math]::Min(1.0, [Math]::Max(0.0, $X / $ImgW))
    $y0 = [Math]::Min(1.0, [Math]::Max(0.0, $Y / $ImgH))
    $x1 = [Math]::Min(1.0, [Math]::Max(0.0, ($X + $W) / $ImgW))
    $y1 = [Math]::Min(1.0, [Math]::Max(0.0, ($Y + $H) / $ImgH))
    return [ordered]@{
        x = [Math]::Round($x0, 5); y = [Math]::Round($y0, 5)
        w = [Math]::Round($x1 - $x0, 5); h = [Math]::Round($y1 - $y0, 5)
    }
}

function Invoke-Ocr([string]$Base64) {
    try {
        $bytes = [Convert]::FromBase64String($Base64)
    } catch {
        throw 'image(base64) 필드가 없거나 잘못되었습니다'
    }
    # PNG 시그니처(8바이트)와 첫 청크 IHDR(길이 4 + 'IHDR' 4 + 너비 4 + 높이 4, big-endian)를 디코드 전에 직접 확인합니다.
    if ($bytes.Length -lt 24) { throw 'PNG 이미지만 받습니다' }
    for ($i = 0; $i -lt 8; $i++) {
        if ($bytes[$i] -ne $PngSignature[$i]) { throw 'PNG 이미지만 받습니다' }
    }
    if ([System.Text.Encoding]::ASCII.GetString($bytes, 12, 4) -cne 'IHDR') { throw '이미지 크기를 읽지 못했습니다' }
    $pngW = ([uint32]$bytes[16] -shl 24) -bor ([uint32]$bytes[17] -shl 16) -bor ([uint32]$bytes[18] -shl 8) -bor [uint32]$bytes[19]
    $pngH = ([uint32]$bytes[20] -shl 24) -bor ([uint32]$bytes[21] -shl 16) -bor ([uint32]$bytes[22] -shl 8) -bor [uint32]$bytes[23]
    if ($pngW -eq 0 -or $pngH -eq 0) { throw '이미지 크기를 읽지 못했습니다' }
    if ($pngW -gt $MaxPixelEdge -or $pngH -gt $MaxPixelEdge) {
        throw ('이미지가 너무 큽니다(한 변 최대 {0}px)' -f $MaxPixelEdge)
    }

    try {
        Initialize-Ocr
    } catch {
        throw ('Windows OCR 엔진을 불러오지 못했습니다: {0}' -f $_.Exception.Message)
    }

    $memory = New-Object System.IO.MemoryStream(, $bytes)
    try {
        $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
        try {
            # PNG 디코더로만 엽니다(다른 형식의 디코더가 공격자 바이트를 해석하지 않도록).
            $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync([Windows.Graphics.Imaging.BitmapDecoder]::PngDecoderId, $stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        } catch {
            Write-Log ('디코딩 실패: {0}' -f $_.Exception.Message)
            throw '이미지를 디코딩하지 못했습니다'
        }

        # 헤더 값과 디코더 값이 다르면 변조된 파일로 보고 거부합니다.
        if ([uint32]$decoder.PixelWidth -ne $pngW -or [uint32]$decoder.PixelHeight -ne $pngH) { throw '이미지를 디코딩하지 못했습니다' }
        # PNG의 eXIf 방향도 반영된 크기를 기준으로 합니다.
        $width = [int]$decoder.OrientedPixelWidth
        $height = [int]$decoder.OrientedPixelHeight
        $rawW = [double]$decoder.PixelWidth
        $rawH = [double]$decoder.PixelHeight

        # OcrEngine.MaxImageDimension을 넘으면 비율을 유지해 줄입니다.
        # BitmapTransform의 ScaledWidth/Height는 회전 전(원본) 좌표계 기준입니다(Microsoft Learn: BitmapTransform).
        $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
        $maxDim = [double][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
        $longest = [Math]::Max($rawW, $rawH)
        if ($longest -gt $maxDim) {
            $scale = $maxDim / $longest
            $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($rawW * $scale))
            $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($rawH * $scale))
            $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
            Write-Log ('이미지 {0}x{1}가 MaxImageDimension {2}을 넘어 {3:N3}배로 줄입니다' -f $width, $height, $maxDim, $scale)
        }

        $bitmap = Wait-WinRT ($decoder.GetSoftwareBitmapAsync(
                [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
                [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
                $transform,
                [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
                [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    } finally {
        $memory.Dispose()
    }

    try {
        $result = Wait-WinRT ($script:Engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        # 영문 단어가 있을 때만 영어 엔진을 한 번 더 돌립니다(한글만 있는 이미지는 시간이 늘지 않음).
        $latinWords = @()
        if ($script:LatinEngine) {
            $needLatin = $false
            foreach ($ocrLine in $result.Lines) { foreach ($word in $ocrLine.Words) { if (Test-LatinWord ([string]$word.Text)) { $needLatin = $true } } }
            if ($needLatin) {
                $latin = Wait-WinRT ($script:LatinEngine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
                $latinWords = @(foreach ($ocrLine in $latin.Lines) { foreach ($word in $ocrLine.Words) { $word } })
            }
        }
        # 좌표는 OCR이 실제로 본 비트맵(줄였을 수 있음) 크기로 정규화합니다.
        $bmpW = [double]$bitmap.PixelWidth
        $bmpH = [double]$bitmap.PixelHeight
    } finally {
        $bitmap.Dispose()
    }

    $lines = New-Object System.Collections.Generic.List[object]
    foreach ($ocrLine in $result.Lines) {
        # 1) 단어 조각 모으기(내부 공백 제거)
        $tokens = New-Object System.Collections.Generic.List[object]
        foreach ($word in $ocrLine.Words) {
            $t = [string]$word.Text
            if ($null -eq $t) { continue }
            $t = $t -replace '\s+', ''
            if ($t.Length -eq 0) { continue }
            $r = $word.BoundingRect
            if (Test-LatinWord $t) {
                $better = Find-LatinText $r $latinWords
                if ($better) { $t = $better }
            }
            $tokens.Add(@{ text = $t; x0 = [double]$r.X; y0 = [double]$r.Y; x1 = [double]($r.X + $r.Width); y1 = [double]($r.Y + $r.Height) })
        }
        if ($tokens.Count -eq 0) { continue }

        # 2) 한글처럼 글자 단위로 쪼개져 나온 조각을 붙입니다: 앞 조각 끝 글자와 뒤 조각 첫 글자가 모두 CJK이고
        #    간격이 줄 높이의 $CjkMergeGapRatio 미만이면 같은 단어로 봅니다. 실제 띄어쓰기는 이보다 넓습니다.
        $lineH = 0.0
        foreach ($tk in $tokens) { $lineH = [Math]::Max($lineH, $tk.y1 - $tk.y0) }
        $merged = New-Object System.Collections.Generic.List[object]
        foreach ($tk in $tokens) {
            if ($merged.Count -gt 0) {
                $prev = $merged[$merged.Count - 1]
                $gap = $tk.x0 - $prev.x1
                if ((Test-Cjk ($prev.text[$prev.text.Length - 1])) -and (Test-Cjk ($tk.text[0])) -and $gap -lt ($lineH * $CjkMergeGapRatio)) {
                    $prev.text = $prev.text + $tk.text
                    $prev.x0 = [Math]::Min($prev.x0, $tk.x0); $prev.y0 = [Math]::Min($prev.y0, $tk.y0)
                    $prev.x1 = [Math]::Max($prev.x1, $tk.x1); $prev.y1 = [Math]::Max($prev.y1, $tk.y1)
                    continue
                }
            }
            $merged.Add(@{ text = $tk.text; x0 = $tk.x0; y0 = $tk.y0; x1 = $tk.x1; y1 = $tk.y1 })
        }

        # 3) 줄 text = 단어들을 " "로 이은 것(PROTOCOL.md), 줄 box = 단어 box의 합집합(OcrLine에는 box가 없음)
        $words = New-Object System.Collections.Generic.List[object]
        $texts = New-Object System.Collections.Generic.List[string]
        $lx0 = [double]::MaxValue; $ly0 = [double]::MaxValue; $lx1 = 0.0; $ly1 = 0.0
        foreach ($tk in $merged) {
            $box = New-Box $tk.x0 $tk.y0 ($tk.x1 - $tk.x0) ($tk.y1 - $tk.y0) $bmpW $bmpH
            $w = [ordered]@{ text = [string]$tk.text; x = $box.x; y = $box.y; w = $box.w; h = $box.h }
            $words.Add($w)
            $texts.Add([string]$tk.text)
            $lx0 = [Math]::Min($lx0, $tk.x0); $ly0 = [Math]::Min($ly0, $tk.y0)
            $lx1 = [Math]::Max($lx1, $tk.x1); $ly1 = [Math]::Max($ly1, $tk.y1)
        }
        $lbox = New-Box $lx0 $ly0 ($lx1 - $lx0) ($ly1 - $ly0) $bmpW $bmpH
        $line = [ordered]@{ text = [string]::Join(' ', $texts.ToArray()); x = $lbox.x; y = $lbox.y; w = $lbox.w; h = $lbox.h; words = $words.ToArray() }
        $lines.Add($line)
    }

    return [ordered]@{ width = $width; height = $height; lines = $lines.ToArray() }
}

# ---------------------------------------------------------------- 요청 처리

function Get-OcrLanguageTag {
    try {
        Initialize-Ocr
        $tag = [string]$script:Engine.RecognizerLanguage.LanguageTag
        if ($script:LatinEngine) { $tag += ',' + $script:LatinEngine.RecognizerLanguage.LanguageTag }
        return $tag
    } catch {
        Write-Log ('OCR 초기화 실패: {0}' -f $_.Exception.Message)
        return $null
    }
}

function Invoke-Request([byte[]]$Body) {
    $request = $null
    try {
        $request = ConvertFrom-JsonText ($Utf8NoBom.GetString($Body))
    } catch {
        $request = $null
    }
    if (-not ($request -is [System.Collections.IDictionary])) {
        return [ordered]@{ id = $null; error = '요청 JSON을 읽지 못했습니다' }
    }

    $id = $null
    if ($request.ContainsKey('id')) { $id = $request['id'] }

    if ($request.ContainsKey('ping') -and $request['ping'] -eq $true) {
        # ocrLanguage는 PROTOCOL.md의 선택 필드입니다. OCR 엔진을 만들지 못하면 넣지 않습니다.
        $pong = [ordered]@{ id = $id; pong = $true; version = $HostVersion; platform = 'windows' }
        $tag = Get-OcrLanguageTag
        if ($tag) { $pong['ocrLanguage'] = $tag }
        return $pong
    }

    if (-not ($request.ContainsKey('image') -and $request['image'] -is [string])) {
        return [ordered]@{ id = $id; error = 'image(base64) 필드가 없거나 잘못되었습니다' }
    }

    try {
        $started = Get-Date
        $response = Invoke-Ocr $request['image']
        $response.Insert(0, 'id', $id)
        Write-Log ('OCR id={0} {1}x{2} 줄 {3}개 {4:N0}ms' -f $id, $response['width'], $response['height'], $response['lines'].Count, ((Get-Date) - $started).TotalMilliseconds)
        return $response
    } catch {
        $message = $_.Exception.Message
        Write-Log ('OCR 오류 id={0}: {1}' -f $id, $message)
        return [ordered]@{ id = $id; error = $message }
    }
}

function Invoke-Main {
    Write-Log ('시작 v{0}, PowerShell {1}, 인자: {2}' -f $HostVersion, $PSVersionTable.PSVersion, ($ScriptArgs -join ' '))
    while ($true) {
        $header = Read-Exact 4
        if ($null -eq $header) { break }
        $length = [BitConverter]::ToUInt32($header, 0)
        if ($length -gt $MaxIncoming) {
            # 길이가 말이 안 되면 스트림 동기화가 깨진 것이므로 더 읽지 않고 끝냅니다.
            Write-Log ('메시지 길이 {0}이(가) 너무 큽니다. 종료합니다' -f $length)
            $script:ExitCode = 1
            return
        }
        if ($length -eq 0) {
            $body = New-Object byte[] 0
        } else {
            $body = Read-Exact ([int]$length)
            if ($null -eq $body) { break }
        }
        try {
            $response = Invoke-Request $body
        } catch {
            Write-Log ('처리 중 예외: {0}' -f $_.Exception.Message)
            $response = [ordered]@{ id = $null; error = '요청을 처리하지 못했습니다' }
        }
        Send-Response $response
    }
    Write-Log '입력이 닫혀 종료합니다'
    $script:ExitCode = 0
}

# 실수로 파이프라인에 나온 값·경고·Write-Host 등이 stdout을 더럽히지 않도록 모든 출력 스트림을 버립니다.
# 응답은 Write-Frame이 표준 출력 스트림에 직접 씁니다.
$script:ExitCode = 1
try {
    Invoke-Main *> $null
} catch {
    Write-Log ('치명적 오류: {0}' -f $_.Exception.Message)
    $script:ExitCode = 1
}
exit $script:ExitCode
