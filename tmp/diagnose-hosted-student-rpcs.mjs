/**
 * Read-only hosted diagnose: call student catalogue RPCs and report error codes/messages.
 * Does not mutate data. Loads URL/key from .env.local without printing secrets.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env.local");
const env = Object.fromEntries(
  fs
    .readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^"|"$/g, "")];
    }),
);

const url = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY;
const service = env.SUPABASE_SERVICE_ROLE_KEY || env.SERVICE_ROLE_KEY;
const email = env.EPS_DIAG_STUDENT_EMAIL || env.STUDENT_DIAG_EMAIL;
const password = env.EPS_DIAG_STUDENT_PASSWORD || env.STUDENT_DIAG_PASSWORD;

if (!url || !anon) {
  console.error(JSON.stringify({ ok: false, error: "missing supabase url/anon in .env.local" }));
  process.exit(1);
}

const report = {
  ok: false,
  host: (() => {
    try {
      return new URL(url).host;
    } catch {
      return "invalid-url";
    }
  })(),
  steps: {},
};

const admin = service ? createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

async function probeAs(label, client) {
  const out = {};
  for (const name of ["student_exams_catalogue", "student_mock_catalogue"]) {
    try {
      const { data, error } = await client.rpc(name);
      if (error) {
        out[name] = {
          ok: false,
          code: error.code || null,
          message: error.message || String(error),
          details: error.details || null,
          hint: error.hint || null,
        };
      } else {
        const row = data && typeof data === "object" ? data : {};
        out[name] = {
          ok: true,
          keys: Object.keys(row),
          paperCount: Array.isArray(row.papers) ? row.papers.length : null,
          subjectCount: Array.isArray(row.subjects) ? row.subjects.length : null,
          hasPairs: Array.isArray(row.fullExamPairs),
        };
      }
    } catch (e) {
      out[name] = { ok: false, thrown: String(e?.message || e) };
    }
  }
  report.steps[label] = out;
}

// Schema checks via service role SQL are not available over REST; use RPC existence probes.
if (admin) {
  const { data: mig, error: migErr } = await admin
    .from("schema_migrations")
    .select("version")
    .like("version", "20261206%")
    .order("version");
  // schema_migrations may not be exposed; try supabase_migrations via rpc-less fallback.
  report.steps.schemaMigrationsRest = migErr
    ? { ok: false, code: migErr.code, message: migErr.message }
    : { ok: true, versions: (mig || []).map((r) => r.version) };

  // Check pairs table readable by service
  const { error: pairsErr, count } = await admin
    .from("exam_paper_full_exam_pairs")
    .select("id", { count: "exact", head: true });
  report.steps.pairsTable = pairsErr
    ? { ok: false, code: pairsErr.code, message: pairsErr.message }
    : { ok: true, count };

  // Check section columns via selecting from exam_attempts
  const { error: colErr } = await admin.from("exam_attempts").select("section_mode,follow_on_paper_id").limit(1);
  report.steps.sectionColumns = colErr
    ? { ok: false, code: colErr.code, message: colErr.message }
    : { ok: true };
}

const userClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
await probeAs("anon", userClient);

if (email && password) {
  const { data: signIn, error: signErr } = await userClient.auth.signInWithPassword({ email, password });
  report.steps.signIn = signErr
    ? { ok: false, message: signErr.message }
    : { ok: true, role: signIn.user?.app_metadata?.role || signIn.user?.user_metadata?.role || null };
  if (!signErr) await probeAs("studentSession", userClient);
} else {
  report.steps.signIn = { ok: false, skipped: "set EPS_DIAG_STUDENT_EMAIL/PASSWORD in .env.local" };
}

report.ok = true;
console.log(JSON.stringify(report, null, 2));
