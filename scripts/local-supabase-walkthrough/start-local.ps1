# Starts the isolated local Supabase stack and the Next app against it.
# Does not read or write .env.local. Hosted keys stay where they are.
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$cli = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA "supabase-cli") -Filter supabase.exe -Recurse | Select-Object -First 1 -ExpandProperty FullName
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

$env:LOCAL_SUPABASE_URL = $api
$env:LOCAL_SUPABASE_SERVICE_ROLE_KEY = $map["SERVICE_ROLE_KEY"]
$env:LOCAL_SUPABASE_DB_URL = $map["DB_URL"]
node (Join-Path $PSScriptRoot "seed.mjs")
if ($LASTEXITCODE -ne 0) { throw "local seed failed" }

# Process environment wins over .env.local. These values are the local stack only.
$env:NEXT_PUBLIC_SUPABASE_URL = $api
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $map["ANON_KEY"]
$env:SUPABASE_SERVICE_ROLE_KEY = $map["SERVICE_ROLE_KEY"]
$env:NEXT_PUBLIC_APP_URL = "http://127.0.0.1:3000"
$env:THEORY_AUTO_MARKING = "on"
$env:THEORY_AI_PROVIDER = "fake"
$env:THEORY_AUTO_MARK_SECRET = "local-synthetic-theory-auto"
Remove-Item Env:THEORY_AI_MODEL -ErrorAction SilentlyContinue
npm run dev
