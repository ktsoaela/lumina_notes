# scripts/release.ps1
# One-command automated release:
#   1. Pulls & rebases latest remote commits
#   2. Runs pre-flight checks (npm run lint + npm test)
#   3. Bumps version in package.json, package-lock.json, mobile/pubspec.yaml, and mobile/lib/version.dart
#   4. Commits, tags v<version>, and pushes branch + tag to GitHub
#   5. GitHub Actions builds Windows .exe, macOS .dmg/.zip, and Android .apk and publishes the Release
#
# Usage:
#   npm run release                  # auto-bump patch (e.g. 1.4.0 -> 1.4.1)
#   npm run release -- minor         # auto-bump minor (e.g. 1.4.0 -> 1.5.0)
#   npm run release -- major         # auto-bump major (e.g. 1.4.0 -> 2.0.0)
#   npm run release -- 1.5.0         # explicit version
#   npm run release -- patch -Watch  # also watch GitHub Actions until done
#   npm run release -- 1.4.1 -SkipChecks

param(
    [Parameter(Position = 0)]
    [string]$Version = "patch",
    [switch]$SkipChecks,
    [switch]$Watch
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\.."
Set-Location $RepoRoot

$Dirty = git status --porcelain
if ($Dirty) {
    Write-Error "Working tree has uncommitted changes. Commit or stash them before running release."
}

$Branch = (git rev-parse --abbrev-ref HEAD).Trim()

# 1. Sync with origin so pushes never fail on diverged branches
Write-Host "Syncing $Branch with origin/$Branch..."
git pull --rebase origin $Branch
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 2. Pre-flight lint & tests before bumping/tagging
if (-not $SkipChecks) {
    Write-Host "Running pre-flight checks (lint + unit tests)..."
    npm run lint
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    npm test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 3. Resolve target version (patch | minor | major | X.Y.Z)
$Pkg = Get-Content (Join-Path $RepoRoot "package.json") -Raw | ConvertFrom-Json
$Current = [string]$Pkg.version
if ($Current -notmatch '^(\d+)\.(\d+)\.(\d+)$') {
    Write-Error "Could not parse current version '$Current' in package.json."
}
$Maj = [int]$Matches[1]; $Min = [int]$Matches[2]; $Pat = [int]$Matches[3]

switch ($Version.ToLowerInvariant()) {
    "patch" { $CleanVersion = "$Maj.$Min.$($Pat + 1)" }
    "minor" { $CleanVersion = "$Maj.$($Min + 1).0" }
    "major" { $CleanVersion = "$($Maj + 1).0.0" }
    default {
        $CleanVersion = $Version.TrimStart("v")
        if ($CleanVersion -notmatch '^\d+\.\d+\.\d+$') {
            Write-Error "Invalid version '$Version'. Use patch, minor, major, or X.Y.Z (e.g. 1.4.1)."
        }
    }
}

$Tag = "v$CleanVersion"
if (git tag -l $Tag) {
    Write-Error "Tag $Tag already exists locally."
}

# 4. Bump package.json, package-lock.json, mobile/pubspec.yaml, and mobile/lib/version.dart
Write-Host "Bumping version: $Current -> $CleanVersion"
npm version $CleanVersion --no-git-tag-version | Out-Null
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$PubspecPath = Join-Path $RepoRoot "mobile\pubspec.yaml"
$VersionDartPath = Join-Path $RepoRoot "mobile\lib\version.dart"
if (Test-Path $PubspecPath) {
    $Pubspec = Get-Content $PubspecPath -Raw
    if ($Pubspec -match '(?m)^version:\s*\d+\.\d+\.\d+\+(\d+)') {
        $NextBuild = [int]$Matches[1] + 1
        $Pubspec = [regex]::Replace($Pubspec, '(?m)^version:\s*\d+\.\d+\.\d+\+\d+', "version: $CleanVersion+$NextBuild")
        Set-Content -Path $PubspecPath -Value $Pubspec -NoNewline
        Write-Host "  mobile/pubspec.yaml -> $CleanVersion+$NextBuild"

        if (Test-Path $VersionDartPath) {
            $VersionDart = Get-Content $VersionDartPath -Raw
            $VersionDart = [regex]::Replace($VersionDart, "(?m)^const appVersion = '[^']+';", "const appVersion = '$CleanVersion';")
            $VersionDart = [regex]::Replace($VersionDart, "(?m)^const appBuild = \d+;", "const appBuild = $NextBuild;")
            Set-Content -Path $VersionDartPath -Value $VersionDart -NoNewline
            Write-Host "  mobile/lib/version.dart -> $CleanVersion (build $NextBuild)"
        }
    }
}

# 5. Commit, tag, and push
git add package.json package-lock.json mobile/pubspec.yaml mobile/lib/version.dart
git commit -m "Release $CleanVersion"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

git tag -a $Tag -m "Release $Tag"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Pushing $Branch and tag $Tag to origin..."
git push origin $Branch
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

git push origin $Tag
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "Release $Tag pushed!"
Write-Host "GitHub Actions is building Windows .exe, macOS app, and Android .apk."
Write-Host "Track progress: https://github.com/ktsoaela/lumina_notes/actions"
Write-Host "Release page:   https://github.com/ktsoaela/lumina_notes/releases/tag/$Tag"

if ($Watch -and (Get-Command gh -ErrorAction SilentlyContinue)) {
    Write-Host ""
    Write-Host "Waiting for GitHub Actions workflow run to start..."
    Start-Sleep -Seconds 6
    $RunId = (gh run list --workflow=desktop-release.yml --limit 1 --json databaseId --jq '.[0].databaseId').Trim()
    if ($RunId) {
        gh run watch $RunId
    }
}
