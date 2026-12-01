# Space Mango — Standalone Windows Local App Installer
# Builds Space Mango locally and creates Desktop & Start Menu shortcuts that launch
# the local server in app-only mode (bypassing the public marketing website).

param(
  [int]$Port = 3000
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir "..\..")).Path
$InstallDir = Join-Path $env:LOCALAPPDATA "SpaceMango"
$LauncherScript = Join-Path $InstallDir "launch-space-mango.ps1"

Write-Host "==> Space Mango Local Windows Installer" -ForegroundColor Cyan
Write-Host "    Workspace: $RepoRoot"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20+ is required. Download it from https://nodejs.org/ and re-run this installer."
}

$NodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($NodeMajor -lt 20) {
  throw "Node.js 20+ is required (detected $(node -v))."
}

Write-Host "==> Installing dependencies and building Space Mango..." -ForegroundColor Cyan
Push-Location $RepoRoot
try {
  npm install
  npm run build
} finally {
  Pop-Location
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

@"
`$ErrorActionPreference = "SilentlyContinue"
`$RepoRoot = "$RepoRoot"
`$Port = $Port
`$HealthUrl = "http://127.0.0.1:`$Port/api/health"
`$AppUrl = "http://127.0.0.1:`$Port/?view=apps"

function Test-ServerReady {
  try {
    `$resp = Invoke-WebRequest -Uri `$HealthUrl -UseBasicParsing -TimeoutSec 2
    return `$resp.StatusCode -eq 200
  } catch {
    return `$false
  }
}

if (-not (Test-ServerReady)) {
  `$env:HOST = "127.0.0.1"
  `$env:PORT = "`$Port"
  `$env:SPACE_MANGO_APP_ONLY = "1"
  Start-Process -FilePath "node" -ArgumentList "apps/fluid-workspace/server.js" -WorkingDirectory `$RepoRoot -WindowStyle Hidden
  for (`$i = 0; `$i -lt 40; `$i++) {
    if (Test-ServerReady) { break }
    Start-Sleep -Milliseconds 250
  }
}

`$Edge = "`$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe"
`$Chrome = "`$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
if (Test-Path `$Edge) {
  Start-Process `$Edge -ArgumentList "--app=`$AppUrl"
} elseif (Test-Path `$Chrome) {
  Start-Process `$Chrome -ArgumentList "--app=`$AppUrl"
} else {
  Start-Process `$AppUrl
}
"@ | Set-Content -Path $LauncherScript -Encoding UTF8

$WshShell = New-Object -ComObject WScript.Shell
$DesktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "Space Mango.lnk"
$StartMenuShortcut = Join-Path ([Environment]::GetFolderPath("Programs")) "Space Mango.lnk"

foreach ($ShortcutPath in @($DesktopShortcut, $StartMenuShortcut)) {
  $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
  $Shortcut.TargetPath = "powershell.exe"
  $Shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$LauncherScript`""
  $Shortcut.WorkingDirectory = $RepoRoot
  $Shortcut.Description = "Launch Space Mango Local App"
  $Shortcut.Save()
}

Write-Host "==> Installed! Use the 'Space Mango' shortcut on your Desktop or Start Menu." -ForegroundColor Green
Write-Host "    Launches directly into http://127.0.0.1:$Port/?view=apps (separated from the website)."
