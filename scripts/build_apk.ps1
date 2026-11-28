# scripts/build_apk.ps1
# Build the Flutter Android release APK and copy it to release/android/.
# Usage: npm run build:flutter:apk

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\.."
$MobileDir = Join-Path $RepoRoot "mobile"

$Flutter = Get-Command flutter -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $Flutter) {
    $Candidate = Join-Path $env:USERPROFILE "flutter\bin\flutter.bat"
    if (Test-Path $Candidate) {
        $Flutter = $Candidate
    } else {
        Write-Error "Flutter not found on PATH or at $Candidate. Install Flutter or add it to PATH."
    }
}

Write-Host "Using Flutter: $Flutter"
Push-Location $MobileDir
try {
    & $Flutter pub get
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    & $Flutter build apk --release
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

$BuiltApk = Join-Path $MobileDir "build\app\outputs\flutter-apk\app-release.apk"
if (-not (Test-Path $BuiltApk)) {
    Write-Error "Expected APK not found at $BuiltApk"
}

$OutDir = Join-Path $RepoRoot "release\android"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutApk = Join-Path $OutDir "Lumina-Notes-android.apk"
Copy-Item -Force $BuiltApk $OutApk

$SizeMb = [math]::Round((Get-Item $OutApk).Length / 1MB, 2)
Write-Host ""
Write-Host "Done. Android APK: $OutApk ($SizeMb MB)"
