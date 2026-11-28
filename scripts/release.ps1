# scripts/release.ps1
# One-command GitHub release: bumps version in package.json + mobile/pubspec.yaml,
# commits, tags v<version>, and pushes branch + tag so GitHub Actions builds the
# Windows .exe installer, macOS .dmg/.zip, and Android .apk and attaches them to a Release.
#
# Usage:
#   npm run release -- 1.3.1
#   .\scripts\release.ps1 1.3.1

param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Version
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\.."
Set-Location $RepoRoot

$CleanVersion = $Version.TrimStart("v")
if ($CleanVersion -notmatch '^\d+\.\d+\.\d+$') {
    Write-Error "Invalid version '$Version'. Expected semantic version like 1.3.1 (or v1.3.1)."
}
$Tag = "v$CleanVersion"

$Dirty = git status --porcelain
if ($Dirty) {
    Write-Error "Working tree has uncommitted changes. Commit or stash them before running release."
}

$ExistingTag = git tag -l $Tag
if ($ExistingTag) {
    Write-Error "Tag $Tag already exists locally."
}

# 1. Bump package.json and package-lock.json
Write-Host "Bumping package.json -> $CleanVersion"
npm version $CleanVersion --no-git-tag-version | Out-Null
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 2. Bump mobile/pubspec.yaml and mobile/lib/version.dart (increment +buildNumber)
$PubspecPath = Join-Path $RepoRoot "mobile\pubspec.yaml"
$VersionDartPath = Join-Path $RepoRoot "mobile\lib\version.dart"
if (Test-Path $PubspecPath) {
    $Pubspec = Get-Content $PubspecPath -Raw
    if ($Pubspec -match '(?m)^version:\s*\d+\.\d+\.\d+\+(\d+)') {
        $NextBuild = [int]$Matches[1] + 1
        $Pubspec = [regex]::Replace($Pubspec, '(?m)^version:\s*\d+\.\d+\.\d+\+\d+', "version: $CleanVersion+$NextBuild")
        Set-Content -Path $PubspecPath -Value $Pubspec -NoNewline
        Write-Host "Bumping mobile/pubspec.yaml -> $CleanVersion+$NextBuild"

        if (Test-Path $VersionDartPath) {
            $VersionDart = Get-Content $VersionDartPath -Raw
            $VersionDart = [regex]::Replace($VersionDart, "(?m)^const appVersion = '[^']+';", "const appVersion = '$CleanVersion';")
            $VersionDart = [regex]::Replace($VersionDart, "(?m)^const appBuild = \d+;", "const appBuild = $NextBuild;")
            Set-Content -Path $VersionDartPath -Value $VersionDart -NoNewline
            Write-Host "Bumping mobile/lib/version.dart -> $CleanVersion (build $NextBuild)"
        }
    }
}

# 3. Commit, tag, and push
$Branch = (git rev-parse --abbrev-ref HEAD).Trim()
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
Write-Host "GitHub Actions is now building the Windows .exe, macOS app, and Android .apk."
Write-Host "Track progress: https://github.com/ktsoaela/lumina_notes/actions"
Write-Host "Release page:   https://github.com/ktsoaela/lumina_notes/releases/tag/$Tag"
