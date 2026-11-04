/**
 * Dummy accounts for isolated security testing only.
 * Requires LOCAL_SUPABASE_URL, LOCAL_SUPABASE_SERVICE_ROLE_KEY, LOCAL_SUPABASE_DB_URL.
 * Refuses non-local URLs. Does not read .env.local. Does not print secrets.
 *
 *   node scripts/local-security-test/seed-accounts.mjs
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const PLAN = "55555555-5555-4555-8555-555555555555";

const ADMIN = {
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
  name: "Security Test Admin",
};
const STUDENT_A = {
  email: "sec-student-a@synthetic.test",
  password: "Sec-Student-A-2026!",
  name: "Security Student A",
  phone: "+233200000101",
};
const STUDENT_B = {
  email: "sec-student-b@synthetic.test",
  password: "Sec-Student-B-2026!",
  name: "Security Student B",
  phone: "+233200000102",
};

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function ensureUser(apiUrl, serviceKey, account) {
  const listed = await fetch(`${apiUrl}/auth/v1/admin/users?page=1&per_page=200`, {
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
  });
  if (!listed.ok) throw new Error(`Auth list failed (${listed.status})`);
  const body = await listed.json();
  const existing = (body.users ?? []).find((user) => user.email === account.email);
  if (existing) return existing.id;
  const created = await fetch(`${apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      email: account.email,
      password: account.password,
      email_confirm: true,
      user_metadata: { full_name: account.name },
    }),
  });
  if (!created.ok) throw new Error(`Auth create failed for ${account.email} (${created.status})`);
  const user = await created.json();
  return user.id;
}

async function ensureTrial(db, studentId) {
  await db.query(
    `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
     select $1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
     where not exists (
       select 1 from public.subscriptions
       where student_id = $1 and status in ('trial', 'active') and expires_at > now()
     )`,
    [studentId, PLAN],
  );
}

async function main() {
  const apiUrl = required("LOCAL_SUPABASE_URL").replace(/\/$/, "");
  const serviceKey = required("LOCAL_SUPABASE_SERVICE_ROLE_KEY");
  const databaseUrl = required("LOCAL_SUPABASE_DB_URL");
  if (!apiUrl.includes("127.0.0.1") && !apiUrl.includes("localhost")) {
    throw new Error("Refusing to seed a URL that is not the local stack");
  }

  const adminId = await ensureUser(apiUrl, serviceKey, ADMIN);
  const studentAId = await ensureUser(apiUrl, serviceKey, STUDENT_A);
  const studentBId = await ensureUser(apiUrl, serviceKey, STUDENT_B);

  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query("begin");
    await db.query(
      "update public.profiles set full_name = $2, role = 'admin', is_active = true where id = $1",
      [adminId, ADMIN.name],
    );
    const membership = await db.query("select 1 from public.admin_memberships where user_id = $1", [adminId]);
    if (membership.rowCount === 0) {
      await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [adminId]);
    }
    for (const [id, account] of [
      [studentAId, STUDENT_A],
      [studentBId, STUDENT_B],
    ]) {
      await db.query(
        "update public.profiles set full_name = $2, role = 'student', is_active = true, country_code = 'GH', phone = $3 where id = $1",
        [id, account.name, account.phone],
      );
      await ensureTrial(db, id);
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }

  console.log("Security-test accounts ready on local Supabase:");
  console.log(`  admin:     ${ADMIN.email}`);
  console.log(`  student A: ${STUDENT_A.email}  id=${studentAId}`);
  console.log(`  student B: ${STUDENT_B.email}  id=${studentBId}`);
  console.log(`Set STUDENT_TUTOR_ALLOWLIST=${studentAId},${studentBId} for tutor checks.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
