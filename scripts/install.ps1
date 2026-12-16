# Installs Open Council on Windows. No coding, and no WSL.
# INSTALL_DRY_RUN=1 prints the plan and does not download or write anything.
$ErrorActionPreference = 'Stop'

$Prefix = if ($env:PREFIX) { $env:PREFIX } else { Join-Path $env:LOCALAPPDATA 'OpenCouncil' }
$PackageName = 'open-council-cli'
$Repo = 'https://github.com/goshtasb/OpenCouncil.git'

function Say($Message) { Write-Host $Message }

function Install-FromSource {
  Say "Building the current GitHub source instead."
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "git is not installed, so the source could not be downloaded. Install git and run this again."
  }
  $src = Join-Path $env:TEMP ("opencouncil-" + [guid]::NewGuid().ToString('n'))
  & git clone --depth 1 $Repo $src
  if ($LASTEXITCODE -ne 0) { throw "Could not clone $Repo." }
  Push-Location $src
  try {
    & npm ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci did not finish." }
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw "The build did not finish. council was not installed." }
    & npm install -g .
    if ($LASTEXITCODE -ne 0) { throw "The local install did not finish. council was not installed." }
  } finally {
    Pop-Location
    Remove-Item -Recurse -Force $src -ErrorAction SilentlyContinue
  }
}

function Node-Major {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return 0 }
  $raw = & node -p "process.versions.node.split('.')[0]"
  if ($LASTEXITCODE -ne 0) { return 0 }
  return [int]$raw
}

if ($env:INSTALL_DRY_RUN -eq '1') {
  Say "Open Council installer (dry run). Nothing was downloaded or installed."
  if ((Node-Major) -ge 18) {
    Say "Node.js is already installed. Open Council needs 18 or newer."
  } else {
    Say "Would install Node.js 22 LTS with: winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements"
    Say "If winget is missing, would download the Node.js 22 Windows zip from https://nodejs.org/dist/latest-v22.x/ into $Prefix."
  }
  Say "Would install the published latest of $PackageName with: npm install -g $PackageName"
  Say "If that package cannot be installed from npm, would clone $Repo, build it, and install that."
  Say "Next, run: council setup"
  exit 0
}

if ((Node-Major) -lt 18) {
  Say "Node.js 18 or newer is not installed."
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    Say "Installing Node.js 22 LTS with winget."
    & winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { Say "winget did not install Node.js. Trying the Node.js zip instead." }
  }
  if ((Node-Major) -lt 18) {
    Say "Downloading Node.js 22 into $Prefix."
    $sums = & curl.exe -fsSL "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt"
    if ($LASTEXITCODE -ne 0) { throw "Could not read the Node.js 22 file list." }
    $arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'x86' }
    $file = ($sums -split "`n" | Where-Object { $_ -match "node-v.*-win-$arch.zip" } | Select-Object -First 1)
    if (-not $file) { throw "The Node.js 22 file list had no Windows zip." }
    $name = ($file -split '\s+')[-1].Trim()
    New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
    $zip = Join-Path $env:TEMP $name
    & curl.exe -fsSL "https://nodejs.org/dist/latest-v22.x/$name" -o $zip
    if ($LASTEXITCODE -ne 0) { throw "Could not download Node.js." }
    $dest = Join-Path $Prefix 'node'
    if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
    Expand-Archive -Path $zip -DestinationPath $Prefix -Force
    $unpacked = Get-ChildItem $Prefix -Directory | Where-Object { $_.Name -like 'node-v*-win-*' } | Select-Object -First 1
    if (-not $unpacked) { throw "The Node.js zip did not contain the expected folder." }
    Rename-Item $unpacked.FullName $dest
    $env:Path = "$dest;" + $env:Path
  }
  $env:Path = [System.Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path
  if ((Node-Major) -lt 18) { throw "Node.js was installed but this window still cannot run node. Open a new PowerShell window and run this installer again." }
  Say "Node.js $(node -v) is installed."
} else {
  Say "Node.js $(node -v) is already installed."
}

Say "Installing the council command."
$published = ''
try {
  $lines = @(& npm view $PackageName version 2>$null)
  if ($LASTEXITCODE -eq 0 -and $lines) {
    $published = @($lines | ForEach-Object { "$_".Trim() } | Where-Object { $_ -ne '' }) | Select-Object -Last 1
  }
} catch {
  $published = ''
}
if ($published -match '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$') {
  Say "npm latest is ${PackageName}@${published}."
  & npm install -g "${PackageName}@${published}"
  if ($LASTEXITCODE -ne 0) {
    Say "npm could not install ${PackageName}@${published}."
    Install-FromSource
  }
} else {
  Say "Could not read a published $PackageName version from npm."
  Install-FromSource
}

Say ""
Say "Open Council is installed."
Say "If council is not found, close this window, open a new PowerShell window, and try again."
$help = & council vet --help 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -and $help -match 'WSL|needs macOS or Linux|needs a POSIX shell') {
  Say "This copy of council still refuses idea commands on Windows. Use the version from main after Windows support is merged, or run council inside WSL until then."
  exit 1
}
Say ""
Say "Next, run:"
Say "  council setup"
Say "It asks whether to use the three apps (Claude, Gemini, and Grok) or one OpenRouter key, then runs a short check."
