/**
 * API-path verification mirroring server actions + archived list filter.
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const dbUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

async function clientFor(email, password) {
  const base = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await base.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return createClient(apiUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

const out = { steps: [] };
function pass(name, ok, detail) {
  out.steps.push({ name, ok, ...detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`, detail ?? "");
}

async function main() {
  const db = new pg.Client({ connectionString: dbUrl });
  await db.connect();
  const subjectId = (await db.query(`select id from public.subjects order by created_at limit 1`)).rows[0].id;
  const admin = await clientFor("sec-admin@synthetic.test", "Sec-Admin-Test-2026!");
  const contrib = await clientFor("contrib-probe-1ce47255@synthetic.test", "Contrib-Probe-2026!");

  const archiveId = randomUUID();
  const title = `VERIFY archived-view ${archiveId.slice(0, 8)}`;
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, paper_type, status, country_code)
     values ($1,$2,$3,'objective','draft','GH')`,
    [archiveId, subjectId, title],
  );
  out.archiveViewPaperId = archiveId;

  const archive = await admin.rpc("admin_set_exam_paper_status", {
    p_paper_id: archiveId,
    p_status: "archived",
    p_confirm_questions: false,
  });
  pass("API archive", !archive.error, { paperId: archiveId, error: archive.error });

  const activeList = await admin.from("exam_papers").select("id,status").in("status", ["draft", "published"]).eq("id", archiveId);
  pass("Active list excludes archived", (activeList.data ?? []).length === 0, { paperId: archiveId });

  const archivedList = await admin.from("exam_papers").select("id,status").eq("status", "archived").eq("id", archiveId);
  pass("Archived view query finds paper", (archivedList.data ?? []).length === 1, { paperId: archiveId });

  const restore = await admin.rpc("admin_set_exam_paper_status", {
    p_paper_id: archiveId,
    p_status: "draft",
    p_confirm_questions: false,
  });
  pass("API restore", !restore.error, { paperId: archiveId, error: restore.error });

  const emptyId = randomUUID();
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, paper_type, status, country_code)
     values ($1,$2,$3,'objective','draft','GH')`,
    [emptyId, subjectId, `VERIFY delete-cancel ${emptyId.slice(0, 8)}`],
  );
  out.deletePaperId = emptyId;

  const del = await admin.rpc("admin_delete_exam_paper", { p_paper_id: emptyId });
  pass("API editor delete empty draft", !del.error, { paperId: emptyId, error: del.error });

  const contribDelId = randomUUID();
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, paper_type, status, country_code)
     values ($1,$2,$3,'objective','draft','GH')`,
    [contribDelId, subjectId, `VERIFY contrib-deny ${contribDelId.slice(0, 8)}`],
  );
  out.contribPaperId = contribDelId;

  const contribDel = await contrib.rpc("admin_delete_exam_paper", { p_paper_id: contribDelId });
  const denied = Boolean(contribDel.error) && (contribDel.error.code === "42501" || String(contribDel.error.message).includes("ADMIN_PERMISSION_DENIED"));
  pass("API contributor delete denied", denied, {
    paperId: contribDelId,
    code: contribDel.error?.code,
    message: contribDel.error?.message,
  });

  await db.query(`delete from public.exam_papers where id in ($1, $2)`, [archiveId, contribDelId]);
  await db.end();
  out.overall = out.steps.every((s) => s.ok) ? "PASS" : "FAIL";
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});