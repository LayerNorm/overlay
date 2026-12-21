$ErrorActionPreference = 'Stop'
$installer = Get-Item dist/*.exe
$setup = Start-Process $installer.FullName -ArgumentList '/S' -Wait -PassThru
if ($setup.ExitCode) { throw "Installer exited with $($setup.ExitCode)" }
$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Filter Overlay.exe -Recurse | Select-Object -First 1
if (!$exe) { throw 'Overlay.exe was not installed' }
$app = Start-Process $exe.FullName -PassThru
try {
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    $app.Refresh()
    if ($app.HasExited) { throw "Overlay exited with $($app.ExitCode)" }
    if ($app.MainWindowTitle -like '*Overlay*') { break }
  }
  if ($app.MainWindowTitle -notlike '*Overlay*') { throw 'No visible Overlay window' }
  $command = (Get-Item 'HKCU:\Software\Classes\overlay\shell\open\command').GetValue('')
  if (!$command.Contains($exe.FullName) -or !$command.Contains('"%1"')) { throw 'Missing Overlay protocol handler' }
  bunx playwright test web-shell.e2e.ts bridge.e2e.ts
  if ($LASTEXITCODE) { throw 'Sign-in smoke failed' }
} finally {
  if (!$app.HasExited) { Stop-Process -Id $app.Id }
}
# The installed app, with the host it ships: a thread, a local MCP server and an import. It only accepts HTTPS servers,
# so this throwaway runner trusts a one-day certificate for the stand-in server.
if ($env:CI -ne 'true') { return }
$env:OVERLAY_E2E_TLS = Join-Path $env:RUNNER_TEMP 'fixture'
& "$env:ProgramFiles\Git\usr\bin\openssl.exe" req -x509 -newkey rsa:2048 -nodes -days 1 -config e2e/fixture-tls.cnf -keyout "$env:OVERLAY_E2E_TLS.key" -out "$env:OVERLAY_E2E_TLS.crt"
if ($LASTEXITCODE) { throw 'Could not make the fixture certificate' }
Import-Certificate -FilePath "$env:OVERLAY_E2E_TLS.crt" -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
$env:OVERLAY_DESKTOP_EXECUTABLE = $exe.FullName
bunx playwright test this-computer.e2e.ts
if ($LASTEXITCODE) { throw 'The installed app could not run threads on this computer' }
