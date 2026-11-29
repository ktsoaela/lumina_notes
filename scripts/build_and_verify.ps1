# scripts/build_and_verify.ps1
# End-to-end gated build & verification pipeline for Lumina Notes:
#   1. Build Windows app + PyInstaller backend + NSIS Setup .exe installer
#   2. Smoke-test the built frozen backend (LuminaApi.exe -> GET /health) & verify Setup .exe
#   3. Run all automated tests (TypeScript lint, Vitest, Python unittest, Flutter test, optional E2E)
#   4. Only if Steps 1-3 all pass, build the Android release APK
#
# Usage:
#   npm run build:verify
#   npm run build:verify -- -RunE2E
#   npm run build:verify -- -SkipWinBuild -SkipApk   # (alias: npm run test:all)

param(
    [switch]$SkipWinBuild,
    [switch]$SkipApk,
    [switch]$SkipFlutterTests,
    [switch]$RunE2E
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\.."
Set-Location $RepoRoot

function Invoke-Step {
    param(
        [string]$Title,
        [scriptblock]$Action
    )
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host " $Title" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Step failed ($Title) with exit code $LASTEXITCODE."
    }
}

$Pkg = Get-Content (Join-Path $RepoRoot "package.json") -Raw | ConvertFrom-Json
$Version = [string]$Pkg.version
$SetupExe = Join-Path $RepoRoot "release\electron\Lumina-Notes-Setup-$Version.exe"
$UnpackedExe = Join-Path $RepoRoot "release\electron\win-unpacked\Lumina Notes.exe"
$BackendExe = Join-Path $RepoRoot "release\LuminaApi\LuminaApi.exe"

# 1. Build Windows app & Setup .exe installer
if (-not $SkipWinBuild) {
    Invoke-Step "1/4 Building Windows app, frozen backend, and Setup .exe ($Version)" {
        $env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
        npm run build:win
    }

    if (-not (Test-Path $SetupExe)) {
        Write-Error "Expected Windows Setup installer not found at $SetupExe"
    }
    if (-not (Test-Path $UnpackedExe)) {
        Write-Error "Expected unpacked desktop app not found at $UnpackedExe"
    }
    if (-not (Test-Path $BackendExe)) {
        Write-Error "Expected frozen backend binary not found at $BackendExe"
    }

    # 2. Smoke-test the built frozen backend on an isolated temp DB & port
    Invoke-Step "2/4 Smoke-testing built frozen backend (LuminaApi.exe /health)" {
        $TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("lumina-smoke-" + [guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
        $SmokeDb = Join-Path $TempDir "smoke.sqlite"
        $SmokePort = 59888

        $PrevPort = $env:PORT
        $PrevHost = $env:LUMINA_HOST
        $PrevDb = $env:LUMINA_DB_PATH
        $Proc = $null
        try {
            $env:PORT = "$SmokePort"
            $env:LUMINA_HOST = "127.0.0.1"
            $env:LUMINA_DB_PATH = $SmokeDb

            $Proc = Start-Process -FilePath $BackendExe -WorkingDirectory (Split-Path $BackendExe) -PassThru -WindowStyle Hidden
            $Healthy = $false
            for ($i = 0; $i -lt 45; $i++) {
                if ($Proc.HasExited) {
                    Write-Error "LuminaApi.exe exited prematurely with code $($Proc.ExitCode)."
                }
                try {
                    $Resp = Invoke-WebRequest -Uri "http://127.0.0.1:$SmokePort/health" -UseBasicParsing -TimeoutSec 2
                    if ($Resp.StatusCode -eq 200) {
                        $Healthy = $true
                        Write-Host "Frozen backend responded HTTP 200 on /health." -ForegroundColor Green
                        break
                    }
                } catch {
                    Start-Sleep -Seconds 1
                }
            }
            if (-not $Healthy) {
                Write-Error "Frozen backend did not become healthy on http://127.0.0.1:$SmokePort/health within 45s."
            }
        } finally {
            if ($Proc -and -not $Proc.HasExited) {
                Stop-Process -Id $Proc.Id -Force -ErrorAction SilentlyContinue
                $Proc.WaitForExit(5000) | Out-Null
            }
            $env:PORT = $PrevPort
            $env:LUMINA_HOST = $PrevHost
            $env:LUMINA_DB_PATH = $PrevDb
            Remove-Item -Recurse -Force $TempDir -ErrorAction SilentlyContinue
        }
        $global:LASTEXITCODE = 0
    }
}

# 3. Run all automated test suites
Invoke-Step "3/4 Running TypeScript lint (tsc --noEmit)" {
    npm run lint
}

Invoke-Step "3/4 Running Frontend unit tests (Vitest)" {
    npm test
}

Invoke-Step "3/4 Running Python unit tests (unittest)" {
    python -m unittest discover -s tests -p "test_*.py" -v
}

if (-not $SkipFlutterTests) {
    $Flutter = Get-Command flutter -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
    if (-not $Flutter) {
        $Candidate = Join-Path $env:USERPROFILE "flutter\bin\flutter.bat"
        if (Test-Path $Candidate) { $Flutter = $Candidate }
    }
    if (-not $Flutter) {
        Write-Error "Flutter not found on PATH or at $env:USERPROFILE\flutter\bin\flutter.bat."
    }

    Invoke-Step "3/4 Running Flutter mobile tests (flutter test)" {
        Push-Location (Join-Path $RepoRoot "mobile")
        try {
            & $Flutter test
        } finally {
            Pop-Location
        }
    }
}

if ($RunE2E) {
    Invoke-Step "3/4 Running Playwright E2E tests" {
        npm run test:e2e
    }
}

# 4. Gate: Build Android APK only after all builds & tests pass
if (-not $SkipApk) {
    Invoke-Step "4/4 All tests passed — building Android release APK" {
        powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot "scripts\build_apk.ps1")
    }
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host " ALL CHECKS PASSED!" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
if (Test-Path $SetupExe) {
    $WinMb = [math]::Round((Get-Item $SetupExe).Length / 1MB, 2)
    Write-Host "  Windows Setup: $SetupExe ($WinMb MB)"
}
$ApkPath = Join-Path $RepoRoot "release\android\Lumina-Notes-android.apk"
if (Test-Path $ApkPath) {
    $ApkMb = [math]::Round((Get-Item $ApkPath).Length / 1MB, 2)
    Write-Host "  Android APK:   $ApkPath ($ApkMb MB)"
}
