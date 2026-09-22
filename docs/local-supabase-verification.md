# Local verification for migration 011

## Environment found (this Windows machine)

| Tool | Status |
| --- | --- |
| Docker Desktop | Not installed |
| WSL2 | Not installed |
| Supabase CLI | Not on PATH |
| System PostgreSQL / psql | Not installed |
| Node.js | Available (v24) |

## Simplest supported paths

### A) Official local Supabase stack (optional, for full Auth/Studio)

Requires **manual install + reboot**:

1. **Install WSL2** (Admin PowerShell):
   ```powershell
   wsl --install
   ```
   Reboot when prompted.

2. **Install Docker Desktop for Windows**  
   https://docs.docker.com/desktop/setup/install/windows-install/  
   Or: `winget install -e --id Docker.DockerDesktop`  
   Enable the WSL2 engine; start Docker Desktop.

3. **Install Supabase CLI** (Scoop, user-level):
   ```powershell
   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   irm get.scoop.sh | iex
   scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
   scoop install supabase
   supabase --version
   ```

4. From the repo (config already present; **do not** run `supabase link`):
   ```powershell
   npx supabase start
   npx supabase db reset   # applies migrations + seed locally only
   ```

Do **not** `db push` / link to the live project.

### B) Isolated embedded Postgres (used for 011 verification here)

No Docker/admin install. Uses `embedded-postgres` under `scripts/local-011-verify/`:

```powershell
cd scripts\local-011-verify
npm install
node run.mjs
```

Applies auth stubs + migrations 001–011 + seeds + RPC/RLS harness against a disposable DB on `127.0.0.1:55432`. Live Supabase is untouched.

## Fixes applied during verification

- Repaired corrupted grant in `010_harden_student_content_summaries.sql` (`subject_counts`).
- Session UI: stale/equal revision saves reconcile to server selection and show conflict — never false “Saved”.
