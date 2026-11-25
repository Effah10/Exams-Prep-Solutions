/**
 * Local verification: exam paper archive/restore + empty-draft delete permissions.
 * Does not commit; disposable rows only.
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const report = { steps: [], papers: {}, users: {} };

async function asUser(db, userId, fn) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    const result = await fn(db);
    await db.query("commit");
    return { ok: true, ...result };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, message: error.message };
  }
}

async function rpc(db, userId, name, args, casts = []) {
  const placeholders = args.map((_, i) => `$${i + 1}${casts[i] ? `::${casts[i]}` : ""}`).join(", ");
  const out = await asUser(db, userId, async (client) => {
    const { rows } = await client.query(`select public.${name}(${placeholders}) as value`, args);
    return { data: rows[0]?.value };
  });
  return out;
}

async function signIn(email, password) {
  const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user.id;
}

function step(name, pass, detail) {
  report.steps.push({ name, pass, ...detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${JSON.stringify(detail)}` : ""}`);
}

async function insertDisposableDraft(db, subjectId, createdBy, tag) {
  const id = randomUUID();
  const title = `VERIFY ${tag} ${new Date().toISOString()}`;
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, paper_type, status, created_by, updated_by, country_code)
     values ($1, $2, $3, 'objective', 'draft', $4, $4, 'GH')`,
    [id, subjectId, title, createdBy],
  );
  return id;
}

async function main() {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();

  const users = await db.query(`
    select u.id, u.email, am.level, coalesce(am.permissions, '{}') as perms
    from auth.users u
    left join public.admin_memberships am on am.user_id = u.id
    where u.email in ('sec-admin@synthetic.test', 'contrib-probe-1ce47255@synthetic.test')
       or (
         am.user_id is not null
         and not (coalesce(am.permissions, '{}') @> array['content.edit']::text[])
         and (coalesce(am.permissions, '{}') @> array['content.contribute']::text[])
       )
    order by u.email
  `);
  report.users = users.rows;

  const adminRow = users.rows.find((r) => r.email === "sec-admin@synthetic.test");
  if (!adminRow) throw new Error("sec-admin@synthetic.test missing");
  let contribRow =
    users.rows.find((r) => r.email === "contrib-probe-1ce47255@synthetic.test") ??
    users.rows.find((r) => r.perms?.includes("content.contribute") && !r.perms?.includes("content.edit"));

  if (!contribRow) {
    const createId = randomUUID();
    const email = `contrib-verify-${createId.slice(0, 8)}@synthetic.test`;
    await db.query(
      `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
       select $1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2,
         crypt('Contrib-Verify-2026!', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
       on conflict do nothing`,
      [createId, email],
    );
    await db.query(`insert into public.profiles (id, full_name, role, is_active) values ($1, 'Contrib Verify', 'admin', true) on conflict (id) do update set role = 'admin'`, [createId]);
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions)
       values ($1, 'sub_admin', 'active', array['content.view','content.contribute']::text[])
       on conflict (user_id) do update set permissions = excluded.permissions`,
      [createId],
    );
    contribRow = { id: createId, email, perms: ["content.view", "content.contribute"] };
    report.users.push(contribRow);
  }

  const adminId = adminRow.id;
  const contribId = contribRow.id;
  report.usersSummary = { admin: adminRow.email, contrib: contribRow.email, contribPerms: contribRow.perms };

  await signIn("sec-admin@synthetic.test", "Sec-Admin-Test-2026!");

  const subject = await db.query(`select id from public.subjects order by created_at limit 1`);
  if (!subject.rows[0]) throw new Error("No subject in DB");
  const subjectId = subject.rows[0].id;

  const archivePaperId = await insertDisposableDraft(db, subjectId, adminId, "archive-flow");
  report.papers.archiveFlow = archivePaperId;

  const archived = await rpc(db, adminId, "admin_set_exam_paper_status", [archivePaperId, "archived", false], ["uuid", "public.question_status", "boolean"]);
  step("1a Archive draft → archived", archived.ok && archived.data != null, { paperId: archivePaperId, error: archived.ok ? null : archived });

  const archivedList = await db.query(
    `select id, status from public.exam_papers where id = $1 and status = 'archived'`,
    [archivePaperId],
  );
  step("1b Appears as archived in DB", archivedList.rowCount === 1, { paperId: archivePaperId });

  const restored = await rpc(db, adminId, "admin_set_exam_paper_status", [archivePaperId, "draft", false], ["uuid", "public.question_status", "boolean"]);
  step("1c Restore archived → draft", restored.ok, { paperId: archivePaperId, error: restored.ok ? null : restored });

  const active = await db.query(`select status from public.exam_papers where id = $1`, [archivePaperId]);
  step("1d Active (draft) after restore", active.rows[0]?.status === "draft", { paperId: archivePaperId, status: active.rows[0]?.status });

  const deletePaperId = await insertDisposableDraft(db, subjectId, adminId, "delete-flow");
  report.papers.deleteFlow = deletePaperId;

  const editorDelete = await rpc(db, adminId, "admin_delete_exam_paper", [deletePaperId], ["uuid"]);
  step("2a Editor deletes empty draft", editorDelete.ok, { paperId: deletePaperId, error: editorDelete.ok ? null : editorDelete });

  const gone = await db.query(`select 1 from public.exam_papers where id = $1`, [deletePaperId]);
  step("2b Draft row removed", gone.rowCount === 0, { paperId: deletePaperId });

  const contribDeletePaperId = await insertDisposableDraft(db, subjectId, adminId, "contrib-deny");
  report.papers.contribDeny = contribDeletePaperId;

  const contribDelete = await rpc(db, contribId, "admin_delete_exam_paper", [contribDeletePaperId], ["uuid"]);
  const denied = !contribDelete.ok && (contribDelete.code === "42501" || String(contribDelete.message || "").includes("42501") || String(contribDelete.message || "").includes("ADMIN_PERMISSION_DENIED"));
  step("3 Contributor delete denied", denied, {
    paperId: contribDeletePaperId,
    code: contribDelete.code,
    message: contribDelete.message,
  });

  const stillThere = await db.query(`select 1 from public.exam_papers where id = $1`, [contribDeletePaperId]);
  step("3b Paper survives contributor delete", stillThere.rowCount === 1, { paperId: contribDeletePaperId });

  await db.query(`delete from public.exam_papers where id in ($1, $2)`, [archivePaperId, contribDeletePaperId]);

  await db.end();
  const allPass = report.steps.every((s) => s.pass);
  report.overall = allPass ? "PASS" : "FAIL";
  console.log("\n" + JSON.stringify(report, null, 2));
  process.exitCode = allPass ? 0 : 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});