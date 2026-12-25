# Downloads Node.js for Windows into .immersive\, checked by its SHA-256. Only
# what every Windows PowerShell has is used: no module is loaded.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Stop-With([string]$words) {
  [Console]::Error.WriteLine("immersive: $words")
  exit 1
}

$here = [IO.Path]::GetDirectoryName($PSScriptRoot)
$lines = [IO.File]::ReadAllLines("$PSScriptRoot\node.txt")
$version = $lines[0].Trim()
$machine = $env:PROCESSOR_ARCHITEW6432
if (-not $machine) { $machine = $env:PROCESSOR_ARCHITECTURE }
$cpu = @{ AMD64 = 'x64'; ARM64 = 'arm64' }[$machine]
if (-not $cpu) { Stop-With "there is no ready Node.js for the processor ${machine}: install Node.js 22.21 or newer yourself" }
$sum = ($lines | Where-Object { $_.StartsWith("win-$cpu.zip ") }).Split(' ')[1].Trim()
$name = "node-$version-win-$cpu"
$from = $env:NODEJS_ORG_MIRROR
if (-not $from) { $from = 'https://nodejs.org/dist' }
$url = "$from/$version/$name.zip"
$own = "$here\.immersive\node-$version"
$part = "$here\.immersive\part." + [Guid]::NewGuid().ToString('N')

try {
  [void][IO.Directory]::CreateDirectory($part)
  [Console]::Error.WriteLine("immersive: the first run: downloading Node.js $version ($url), 35 MB, once")
  try {
    # curl, part of Windows 10 and 11, goes through the proxy the environment names.
    $curl = "$env:SystemRoot\System32\curl.exe"
    $done = $false
    if (Test-Path $curl) {
      & $curl -fsSL --retry 3 --connect-timeout 30 -o "$part\node.zip" $url
      $done = $LASTEXITCODE -eq 0
    }
    if (-not $done) {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      (New-Object Net.WebClient).DownloadFile($url, "$part\node.zip")
    }
  } catch {
    Stop-With "Node.js could not be downloaded from $url ($($_.Exception.Message)). Allow the network to nodejs.org and registry.npmjs.org, or install Node.js 22.21 or newer"
  }
  $file = [IO.File]::OpenRead("$part\node.zip")
  try { $got = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($file)).Replace('-', '').ToLower() } finally { $file.Close() }
  if ($got -ne $sum) { Stop-With 'the downloaded Node.js is not the one expected (its SHA-256 differs): run the command again' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead("$part\node.zip")
  try {
    [void][IO.Directory]::CreateDirectory("$part\node")
    foreach ($entry in $zip.Entries) {
      if ($entry.FullName -eq "$name/node.exe" -or $entry.FullName -eq "$name/LICENSE") {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, "$part\node\$($entry.Name)")
      }
    }
  } finally { $zip.Dispose() }
  # Another command may have put it there meanwhile.
  if (-not (Test-Path "$own\node.exe")) {
    try { [IO.Directory]::Move("$part\node", $own) } catch { if (-not (Test-Path "$own\node.exe")) { throw } }
  }
} catch {
  Stop-With "Node.js could not be set up in $here\.immersive: $($_.Exception.Message)"
} finally {
  if (Test-Path $part) { [IO.Directory]::Delete($part, $true) }
}
exit 0
