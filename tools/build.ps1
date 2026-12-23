param([switch]$Test, [switch]$Preview)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$local = Join-Path $PWD '.tools'
if (Test-Path -LiteralPath "$local\cargo\bin\cargo.exe") {
    $env:CARGO_HOME = "$local\cargo"
    $env:RUSTUP_HOME = "$local\rustup"
    $env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
    $env:LIBRARY_PATH = "$local\lib"
}
function Assert-BuildStep {
    if ($LASTEXITCODE -ne 0) { throw "Команда завершилась с кодом $LASTEXITCODE" }
}
$gh = Join-Path $local 'github'
if (!(Test-Path -LiteralPath "$gh\bin\gh.exe")) {
    New-Item -ItemType Directory -Force -Path $local | Out-Null
    Invoke-WebRequest -Uri 'https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_windows_amd64.zip' -OutFile "$local\gh.zip"
    if ((Get-FileHash "$local\gh.zip").Hash -ne 'fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7') { throw 'GitHub CLI checksum failed' }
    Expand-Archive -LiteralPath "$local\gh.zip" -DestinationPath $gh -Force
}
pnpm install --frozen-lockfile
Assert-BuildStep
if ($Test) {
    pnpm test
    Assert-BuildStep
    cargo test --release --locked --manifest-path src-tauri/Cargo.toml
    Assert-BuildStep
}
pnpm build
Assert-BuildStep
if ($Preview) {
    $previousConfig=$env:TAURI_CONFIG
    $env:TAURI_CONFIG='{"identifier":"dev.wittera.preview"}'
    cargo build --release --locked --features preview --manifest-path src-tauri/Cargo.toml
    Assert-BuildStep
    $env:TAURI_CONFIG=$previousConfig
    $oldArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
    try {
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion --disable-gpu'
        & "$PWD\src-tauri\target\release\wittera.exe" | Out-Null
        Assert-BuildStep
        & "$PWD\src-tauri\target\release\wittera.exe" --test-chat | Out-Null
        Assert-BuildStep
    } finally { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $oldArgs }
}
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
Assert-BuildStep
$bin = "$PWD\src-tauri\target\release"
$out = "$PWD\release\Wittera-0.4.0\Wittera"
New-Item -ItemType Directory -Force -Path $out | Out-Null
Copy-Item -LiteralPath "$bin\wittera.exe" -Destination "$out\Wittera.exe" -Force
if (Test-Path -LiteralPath "$bin\WebView2Loader.dll") {
    Copy-Item -LiteralPath "$bin\WebView2Loader.dll" -Destination $out -Force
}
Copy-Item -LiteralPath "$gh\bin\gh.exe" -Destination "$out\gh.exe" -Force
Copy-Item -LiteralPath "$gh\LICENSE" -Destination "$out\GitHub-CLI-LICENSE.txt" -Force
Copy-Item -LiteralPath "$PWD\example\mcp.mjs" -Destination "$out\mcp-example.mjs" -Force
Copy-Item -LiteralPath "$PWD\README.md" -Destination $out -Force
Compress-Archive -LiteralPath $out -DestinationPath "$PWD\release\Wittera-0.4.0-Windows-x64.zip" -Force
Write-Output "$out\Wittera.exe"
