# Wukong Algo sync — copy live CSV(s) -> rebuild data.json -> commit & push.
# Intended to be run by a scheduled task (hourly, weekdays). Safe to run by hand.
#
# Publishes when EITHER:
#   (a) a live trade CSV changed (new live fills), OR
#   (b) data.json's substantive content changed — e.g. a strategy's active-version
#       backtest summary was updated in the sibling ../trading-strategies repo
#       (build.js reads those at build time; they never touch data\ here).
# data.json carries a "generated" timestamp and live clock fields (daysLive, monthsLive,
# profitPerMonth: the record runs first fill -> now) that change every build. datachanged.js
# compares data.json to the committed copy with those ignored — otherwise every run would push
# a no-op commit (it did, hourly, until 2026-12-16). The page re-derives the clock fields when viewed.
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$env:Path += ";C:\Users\Administrator\tools\bin"   # gh on PATH for git auth
Set-Location $repo

# This runs in a hidden window, where nobody can answer a prompt. On 2026-12-14..16 git's automatic
# cleanup (gc/repack, started by every `git commit`) hung waiting on one; the 10-minute task limit then
# killed each run after the commit and before the push, so 38 commits never reached GitHub and the site
# froze at 2026-12-11. So: git must fail instead of asking, never start cleanup on its own (run
# `git gc` by hand if the repo ever needs it), and every git step that publishes is checked.
$env:GIT_ASK_YESNO = 'false'
$env:GIT_TERMINAL_PROMPT = '0'
git config gc.auto 0
git config maintenance.auto false
function Invoke-Git { git @args; if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed (exit $LASTEXITCODE)" } }

# Map each strategy's live NinjaTrader CSV -> its file under data\.
# Follow940, CCORB and CCORB-MGC were taken off the site 2026-11-24 (paper only since Oct 2026).
# Do not map them back: their CSVs carry no account column, so Sim fills would be published as live.
$sources = @{}
# NoiseMom writes one trades.csv per NinjaTrader account (NoiseMomX1Active\<account>\trades.csv). Publish only the
# real account's file: Sim*/Playback*/Backtest folders hold paper fills and must never reach data\. The account is
# found here rather than named, so no account number is published. More than one real-account folder is ambiguous
# and stops the sync.
$nmRoot = "C:\Users\Administrator\Documents\NinjaTrader 8\NoiseMomX1Active"
$nmLive = @(Get-ChildItem $nmRoot -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -notmatch '^(Sim|Playback|Backtest)' })
if ($nmLive.Count -gt 1) { throw "NoiseMom: more than one real-account folder under $nmRoot; refusing to guess." }
if ($nmLive.Count -eq 1) { $sources[(Join-Path $nmLive[0].FullName 'trades.csv')] = "data\noisemom.csv" }
else { Write-Warning "NoiseMom: no real-account folder under $nmRoot yet" }
# IBS Mean Reversion: same layout and same rule (IBSMeanRevActive\<account>\trades.csv; real account only).
$ibsRoot = "C:\Users\Administrator\Documents\NinjaTrader 8\IBSMeanRevActive"
$ibsLive = @(Get-ChildItem $ibsRoot -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -notmatch '^(Sim|Playback|Backtest)' })
if ($ibsLive.Count -gt 1) { throw "IBSMeanRev: more than one real-account folder under $ibsRoot; refusing to guess." }
if ($ibsLive.Count -eq 1) { $sources[(Join-Path $ibsLive[0].FullName 'trades.csv')] = "data\ibsmeanrev.csv" }
else { Write-Warning "IBSMeanRev: no real-account folder under $ibsRoot yet" }

foreach ($src in $sources.Keys) {
  if (Test-Path $src) {
    Copy-Item $src (Join-Path $repo $sources[$src]) -Force
  } else {
    Write-Warning "Live CSV not found: $src"
  }
}

# Paused strategies ("status": "paused" + "pausedOn" in strategies.config.json) keep running on a
# NinjaTrader Sim account after pausedOn. Their live CSV has no account column, so a sim fill looks
# exactly like a live one: keep only rows dated BEFORE pausedOn, so sim fills never reach data\ (or
# the public repo). Date is column 2, "dd MMM yyyy". UTF-8 without BOM and LF endings are preserved
# (the Reason column carries emoji; PowerShell 5.1's Get-/Set-Content would mangle them). An
# unparseable date throws, and that stops the sync before anything is published.
$utf8 = New-Object System.Text.UTF8Encoding($false)
$inv  = [Globalization.CultureInfo]::InvariantCulture
$config = [IO.File]::ReadAllText((Join-Path $repo 'strategies.config.json'), $utf8) | ConvertFrom-Json
foreach ($s in $config.strategies) {
  if ($s.status -ne 'paused' -or -not $s.pausedOn -or -not $s.csv) { continue }
  $dst = Join-Path $repo (Join-Path 'data' $s.csv)
  if (-not (Test-Path $dst)) { continue }
  $cut   = [datetime]::ParseExact($s.pausedOn, 'yyyy-MM-dd', $inv)
  $lines = [IO.File]::ReadAllLines($dst, $utf8)
  $keep  = @($lines[0]) + @($lines | Select-Object -Skip 1 | Where-Object {
    $_ -ne '' -and [datetime]::ParseExact(($_ -split ',')[1].Trim(), 'dd MMM yyyy', $inv) -lt $cut
  })
  [IO.File]::WriteAllText($dst, (($keep -join "`n") + "`n"), $utf8)
  Write-Host ("Paused {0}: kept {1} of {2} rows dated before {3}" -f $s.id, ($keep.Count - 1), ($lines.Count - 1), $s.pausedOn)
}

# Rebuild first so backtest-summary changes (sourced from ../trading-strategies)
# are reflected in data.json before we decide whether to publish.
node build.js
if ($LASTEXITCODE -ne 0) { throw "build.js failed (exit $LASTEXITCODE); nothing published" }

$csvChanged = git status --porcelain -- data           # live fills changed?

# Substantive data.json change = anything other than the build timestamp and the live clock fields.
# datachanged.js exits 1 when changed, 0 when not; anything else is an error.
node datachanged.js
$jsonChanged = switch ($LASTEXITCODE) { 0 { $false } 1 { $true } default { throw "datachanged.js failed (exit $LASTEXITCODE)" } }

if (-not $csvChanged -and -not $jsonChanged) {
  # Only the build timestamp / clock fields moved — discard the churn. Still push any commits an earlier run made but
  # failed to publish, so one failed push heals itself on the next run instead of waiting for new fills.
  git checkout -- data.json
  $unpushed = [int](git rev-list --count origin/main..main)
  if ($unpushed -gt 0) {
    Invoke-Git push origin main
    Write-Host "No new changes; pushed $unpushed commit(s) an earlier run left unpublished."
  } else {
    Write-Host "No live or backtest changes; nothing to publish."
  }
  exit 0
}

# Real change -> publish.
$reason = if ($csvChanged) { if ($jsonChanged) { "live + backtest" } else { "live trades" } } else { "backtest update" }
Invoke-Git add data data.json
Invoke-Git commit -q -m ("data: auto-update ({0}) {1:yyyy-MM-dd HH:mm} ET" -f $reason, (Get-Date))
Invoke-Git push origin main
Write-Host "Pushed updated performance data ($reason)."
