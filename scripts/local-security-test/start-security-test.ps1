# Starts an isolated security-test stack against local Supabase only.
# Does not read, write, or print .env.local. Hosted keys stay unused for this process.
# No paid AI/search, no Resend, no live payments. Does not push or deploy.
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$cli = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA "supabase-cli") -Filter supabase.exe -Recurse -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $cli) { throw "Supabase CLI is not installed under $env:LOCALAPPDATA\supabase-cli" }
Set-Location $root

& $cli start
if ($LASTEXITCODE -ne 0) { throw "supabase start failed" }

$status = & $cli status -o env
$map = @{}
foreach ($line in $status) {
  if ($line -match '^([A-Z0-9_]+)="?(.*?)"?$') { $map[$Matches[1]] = $Matches[2] }
}
$api = $map["API_URL"]
if ($api -notmatch '127\.0\.0\.1|localhost') { throw "Refusing to use a Supabase URL that is not local" }

# Process environment wins over .env.local.
$env:NEXT_PUBLIC_SUPABASE_URL = $api
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $map["ANON_KEY"]
$env:SUPABASE_SERVICE_ROLE_KEY = $map["SERVICE_ROLE_KEY"]
$env:NEXT_PUBLIC_APP_URL = "http://127.0.0.1:3000"
$env:EPS_ALLOW_DEV_FIXTURES = "1"

# Disable paid / outbound providers for this process.
$env:THEORY_AI_PROVIDER = "fake"
$env:TUTOR_AI_PROVIDER = "fake"
$env:THEORY_AUTO_MARKING = ""
$env:TUTOR_QUERY_EXPANSION = ""
$env:TUTOR_EXTERNAL_SEARCH = ""
$env:TUTOR_EXTERNAL_DEEPSEEK_FALLBACK = ""
Remove-Item Env:DEEPSEEK_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:TAVILY_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:RESEND_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:THEORY_AI_MODEL -ErrorAction SilentlyContinue
Remove-Item Env:TUTOR_AI_MODEL -ErrorAction SilentlyContinue

Write-Host "Security-test process env points at local Supabase only."
Write-Host "Do not use hosted credentials. Do not enable Tavily/DeepSeek/Resend in this session."
$envLocal = Join-Path $root ".env.local"
if (Test-Path $envLocal) {
  $raw = Get-Content $envLocal -Raw
  if ($raw -match "supabase\.co|TAVILY_API_KEY=.+|DEEPSEEK_API_KEY=.+|RESEND_API_KEY=.+") {
    Write-Host "NOTE: .env.local exists and mentions hosted Supabase or paid keys."
    Write-Host "This script overrides those with process env for this session. Prefer renaming .env.local while testing if anything still hits hosted."
  }
}

$env:LOCAL_SUPABASE_URL = $api
$env:LOCAL_SUPABASE_SERVICE_ROLE_KEY = $map["SERVICE_ROLE_KEY"]
$env:LOCAL_SUPABASE_DB_URL = $map["DB_URL"]

# Optional walkthrough fixtures (theory paper), then dedicated security accounts.
$walkthroughSeed = Join-Path $PSScriptRoot "..\local-supabase-walkthrough\seed.mjs"
if (Test-Path $walkthroughSeed) {
  node $walkthroughSeed
  if ($LASTEXITCODE -ne 0) { throw "walkthrough seed failed" }
}
node (Join-Path $PSScriptRoot "seed-accounts.mjs")
if ($LASTEXITCODE -ne 0) { throw "security account seed failed" }

npm run dev
