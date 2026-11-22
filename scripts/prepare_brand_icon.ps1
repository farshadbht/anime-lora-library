param(
    [Parameter(Mandatory = $true)]
    [string]$InputPath,

    [Parameter(Mandatory = $true)]
    [string]$OutputPath
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class AnimeLoRAIconNativeMethods
{
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool DestroyIcon(IntPtr handle);
}
"@

$sourcePath = (Resolve-Path -LiteralPath $InputPath).Path
$outputDirectory = Split-Path -Parent $OutputPath
if ($outputDirectory -and !(Test-Path -LiteralPath $outputDirectory)) {
    New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
}

$source = [System.Drawing.Bitmap]::FromFile($sourcePath)
$canvas = $null
$graphics = $null
$icon = $null
$stream = $null
$iconHandle = [IntPtr]::Zero

try {
    $canvas = [System.Drawing.Bitmap]::new(
        256,
        256,
        [System.Drawing.Imaging.PixelFormat]::Format32bppArgb
    )
    $graphics = [System.Drawing.Graphics]::FromImage($canvas)
    $graphics.Clear([System.Drawing.Color]::Transparent)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

    # Fit the complete wide artwork inside a square with a small transparent margin.
    $available = 232.0
    $scale = [Math]::Min($available / $source.Width, $available / $source.Height)
    $width = [Math]::Max(1, [int][Math]::Round($source.Width * $scale))
    $height = [Math]::Max(1, [int][Math]::Round($source.Height * $scale))
    $left = [int][Math]::Floor((256 - $width) / 2.0)
    $top = [int][Math]::Floor((256 - $height) / 2.0)

    $destination = [System.Drawing.Rectangle]::new($left, $top, $width, $height)
    $graphics.DrawImage($source, $destination)

    $iconHandle = $canvas.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($iconHandle)
    $stream = [System.IO.File]::Create($OutputPath)
    $icon.Save($stream)
    $stream.Flush()

    Write-Host "Created Windows icon: $OutputPath"
    Write-Host "Source artwork preserved proportionally on a transparent 256x256 canvas."
}
finally {
    if ($stream) { $stream.Dispose() }
    if ($icon) { $icon.Dispose() }
    if ($iconHandle -ne [IntPtr]::Zero) {
        [AnimeLoRAIconNativeMethods]::DestroyIcon($iconHandle) | Out-Null
    }
    if ($graphics) { $graphics.Dispose() }
    if ($canvas) { $canvas.Dispose() }
    if ($source) { $source.Dispose() }
}
