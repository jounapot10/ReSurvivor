param(
    [string]$FileName
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

Write-Host "================================================"
Write-Host " Upload CHD do GitHub pres Git LFS"
Write-Host "================================================"
Write-Host ""

if ([string]::IsNullOrWhiteSpace($FileName)) {
    $FileName = Read-Host "Zadej nazev CHD souboru vcetne pripony .chd"
}

$FileName = $FileName.Trim()
if ([string]::IsNullOrWhiteSpace($FileName)) {
    Write-Error "[CHYBA] Nazev souboru nebyl zadany."
    exit 1
}
if (-not $FileName.EndsWith(".chd", [System.StringComparison]::OrdinalIgnoreCase)) {
    $FileName += ".chd"
}

$ChdPath = Join-Path -Path $PSScriptRoot -ChildPath ("games\" + $FileName)
if (-not (Test-Path -LiteralPath $ChdPath -PathType Leaf)) {
    Write-Error "[CHYBA] Soubor nebyl nalezen: $ChdPath"
    exit 1
}

& git rev-parse --is-inside-work-tree *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Toto neni Git repository."
    exit 1
}

& git lfs version *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Git LFS neni dostupne."
    exit 1
}

$CheckAttr = & git check-attr filter -- ("games/" + $FileName)
if ($CheckAttr -notmatch "filter:\s*lfs") {
    Write-Host "Zajistuji Git LFS tracking pro games\*.chd..."
    & git lfs track "games/*.chd"
    if ($LASTEXITCODE -ne 0) {
        Write-Error "[CHYBA] Git LFS tracking se nepodarilo nastavit."
        exit 1
    }
    & git add -- .gitattributes
    if ($LASTEXITCODE -ne 0) {
        Write-Error "[CHYBA] .gitattributes se nepodarilo stageovat."
        exit 1
    }
}

& git add -- ("games/" + $FileName)
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] git add selhal."
    exit 1
}

& git diff --cached --quiet -- ("games/" + $FileName) ".gitattributes"
$DiffExit = $LASTEXITCODE
if ($DiffExit -eq 0) {
    Write-Host "[INFO] Soubor je uz stejny jako v poslednim commitu. Neni co uploadovat."
    exit 0
}
if ($DiffExit -gt 1) {
    Write-Error "[CHYBA] git diff --cached selhal."
    exit 1
}

& git commit -m ("Update CHD via Git LFS: " + $FileName) -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Commit se nepodaril."
    exit 1
}

$Branch = (& git branch --show-current).Trim()
if ([string]::IsNullOrWhiteSpace($Branch)) {
    Write-Error "[CHYBA] Nelze urcit aktualni branch."
    exit 1
}

Write-Host ""
Write-Host "Uploaduji Git LFS objekty na origin/$Branch..."
& git lfs push origin $Branch
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Git LFS upload selhal."
    exit 1
}

Write-Host ""
Write-Host "Pushuji commit na GitHub..."
& git push origin $Branch
if ($LASTEXITCODE -eq 0) {
    Write-Host ""
    Write-Host "Hotovo: $FileName je nahrany pres Git LFS na GitHub origin/$Branch."
    exit 0
}

Write-Host "[INFO] Remote obsahuje novejsi commit. Provadim fetch + rebase..."
& git fetch origin $Branch
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] git fetch selhal."
    exit 1
}
& git rebase ("origin/" + $Branch)
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Rebase selhal. Vyres konflikty a spust batch znovu."
    exit 1
}
& git lfs push origin $Branch
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Git LFS upload po rebase selhal."
    exit 1
}
& git push origin $Branch
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Git push po rebase selhal."
    exit 1
}

Write-Host ""
Write-Host "Hotovo: $FileName je nahrany pres Git LFS na GitHub origin/$Branch."
