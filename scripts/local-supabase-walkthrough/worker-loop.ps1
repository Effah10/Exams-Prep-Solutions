# Local-only worker loop for theory auto-mark. Posts to the Next internal route.
# Does not read or write .env.local. Stop with Ctrl+C.
$ErrorActionPreference = "Stop"
$secret = $env:THEORY_AUTO_MARK_SECRET
if (-not $secret) { throw "THEORY_AUTO_MARK_SECRET is required in the process environment" }
$base = if ($env:NEXT_PUBLIC_APP_URL) { $env:NEXT_PUBLIC_APP_URL.TrimEnd("/") } else { "http://127.0.0.1:3000" }
$uri = "$base/api/internal/theory-auto-mark"
Write-Host "Worker loop -> $uri (every 20s). Cap and duplicate/unknown protections stay in the app."
while ($true) {
  try {
    $result = Invoke-RestMethod -Method POST -Uri $uri -Headers @{ "x-theory-auto-secret" = $secret } -TimeoutSec 60
    $stamp = Get-Date -Format "HH:mm:ss"
    Write-Host ("[{0}] {1}" -f $stamp, ($result | ConvertTo-Json -Compress))
  } catch {
    $stamp = Get-Date -Format "HH:mm:ss"
    Write-Host ("[{0}] worker error: {1}" -f $stamp, $_.Exception.Message)
  }
  Start-Sleep -Seconds 20
}
