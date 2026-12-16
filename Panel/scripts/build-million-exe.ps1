$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing

$panelDir = Split-Path -Parent $PSScriptRoot
$orbitDir = Split-Path -Parent $panelDir
$logoPng = Join-Path $orbitDir "shared\logos\orbit-pwa-192.png"
$icoPath = Join-Path $PSScriptRoot "million-assistant.ico"
$scriptPath = Join-Path $panelDir "public\million-assistant.ps1"
$launcherCs = Join-Path $PSScriptRoot "MillionAssistantLauncher.cs"
$outExe = Join-Path $panelDir "public\MillionAssistant.exe"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path $csc)) {
    throw "csc.exe not found at $csc"
}
if (-not (Test-Path $logoPng)) {
    throw "Source logo not found at $logoPng"
}

# Build red & white Orbit bitmap from orbit-pwa-192.png
$src = [System.Drawing.Bitmap]::FromFile($logoPng)
$redBmp = New-Object System.Drawing.Bitmap($src.Width, $src.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
for ($y = 0; $y -lt $src.Height; $y++) {
    for ($x = 0; $x -lt $src.Width; $x++) {
        $p = $src.GetPixel($x, $y)
        if ($p.A -eq 0) {
            $redBmp.SetPixel($x, $y, [System.Drawing.Color]::Transparent)
        } else {
            $t = ([double]$p.R + $p.G + $p.B) / (3.0 * 255.0)
            $r = [int](220 + (255 - 220) * $t)
            $g = [int](38 + (255 - 38) * $t)
            $b = [int](38 + (255 - 38) * $t)
            $redBmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($p.A, $r, $g, $b))
        }
    }
}
$src.Dispose()

# Write multi-size PNG-encoded .ico (256, 64, 48, 32, 16)
$sizes = @(256, 64, 48, 32, 16)
$frames = @()
foreach ($sz in $sizes) {
    $resized = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($resized)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.DrawImage($redBmp, 0, 0, $sz, $sz)
    $g.Dispose()

    $ms = New-Object System.IO.MemoryStream
    $resized.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $resized.Dispose()
    $frames += ,@($sz, $ms.ToArray())
    $ms.Dispose()
}
$redBmp.Dispose()

$icoStream = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($icoStream)
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$frames.Count)

$offset = 6 + (16 * $frames.Count)
foreach ($f in $frames) {
    $sz = $f[0]
    $bytes = $f[1]
    $bw.Write([byte]$(if ($sz -eq 256) { 0 } else { $sz }))
    $bw.Write([byte]$(if ($sz -eq 256) { 0 } else { $sz }))
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]32)
    $bw.Write([uint32]$bytes.Length)
    $bw.Write([uint32]$offset)
    $offset += $bytes.Length
}
foreach ($f in $frames) {
    $bw.Write([byte[]]$f[1])
}
$bw.Flush()
$bw.Close()
$icoStream.Dispose()

$smaDll = [System.Management.Automation.PowerShell].Assembly.Location
& $csc /nologo /optimize+ /target:winexe /win32icon:$icoPath /reference:$smaDll /reference:System.Windows.Forms.dll /out:$outExe /resource:$scriptPath,million-assistant.ps1 $launcherCs
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

Write-Host "Built standalone executable with icon: $outExe"
