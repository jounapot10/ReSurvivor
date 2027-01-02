param(
    [string]$CommitMessage
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

Write-Host "================================================"
Write-Host " Upload aktualizaci programu na GitHub"
Write-Host "================================================"
Write-Host ""

& git rev-parse --is-inside-work-tree *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Toto neni Git repository."
    exit 1
}

if ([string]::IsNullOrWhiteSpace($CommitMessage)) {
    $CommitMessage = Read-Host "Zadej commit message"
}
$CommitMessage = $CommitMessage.Trim()
if ([string]::IsNullOrWhiteSpace($CommitMessage)) {
    $CommitMessage = "Update PSX Local Station"
}

Write-Host "Stageuji aktualizovane programove soubory..."
& git -c filter.lfs.process= -c filter.lfs.clean=cat add -u -- . ":(exclude)games/*.chd"
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] git add selhal."
    exit 1
}

$Untracked = & git ls-files --others --exclude-standard
foreach ($Path in $Untracked) {
    if ($Path -eq "debug.txt" -or $Path -eq "games/.gitattributes" -or $Path -like "games/*.chd" -or $Path -like "__pycache__/*") {
        continue
    }
    & git add -- $Path
    if ($LASTEXITCODE -ne 0) {
        Write-Error "[CHYBA] git add selhal pro $Path."
        exit 1
    }
}

& git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
    Write-Host "[INFO] Neni co commitnout. Aktualizovane programove soubory nejsou."
    exit 0
}

& git commit -m $CommitMessage -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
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
Write-Host "Pushuji commit na GitHub origin/$Branch..."
& git push origin $Branch
if ($LASTEXITCODE -eq 0) {
    Write-Host ""
    Write-Host "Hotovo: aktualizace jsou na GitHub origin/$Branch."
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
& git push origin $Branch
if ($LASTEXITCODE -ne 0) {
    Write-Error "[CHYBA] Git push po rebase selhal."
    exit 1
}

Write-Host ""
Write-Host "Hotovo: aktualizace jsou na GitHub origin/$Branch."
