/**
 * Apply migration 071 on the isolated local DB and prove policy v2 + student counts.
 *   node scripts/local-071-theory-auto-verify/apply-and-check.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const sql = fs.readFileSync(path.join(root, "supabase", "migrations", "20261031130000_071_theory_auto_scoring_policy_v2.sql"), "utf8");
  await db.query(sql);

  const v1 = (await db.query("select public.theory_auto_default_policy_text() as t")).rows[0].t;
  const v2 = (await db.query("select public.theory_auto_default_policy_text_for('theory_auto_default_policy_v2') as t")).rows[0].t;
  const legacy = (await db.query("select public.theory_auto_effective_partial_credit_rules(null) as t")).rows[0].t;
  const next = (await db.query("select public.theory_auto_effective_partial_credit_rules(null, 'theory_auto_default_policy_v2') as t")).rows[0].t;

  check("v1 text remains the original policy string", typeof v1 === "string" && v1.includes("If the mark cannot be decided fairly"));
  check("v2 text requires zero for meaningless answers", typeof v2 === "string" && v2.includes("meaningless") && v2.includes("awardedTotal 0"));
  check("single-arg effective rules still resolve v1", legacy === v1);
  check("policy-aware effective rules resolve v2", next === v2);

  const redispatchSrc = (await db.query(`
    select pg_get_functiondef(p.oid) as def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_authorise_theory_auto_redispatch'
    order by p.pronargs desc
    limit 1
  `)).rows[0]?.def ?? "";
  check(
    "redispatch allows needs_review, refuses manual marks, and supports explicit policy apply",
    redispatchSrc.includes("needs_review")
      && redispatchSrc.includes("manual_marks")
      && redispatchSrc.includes("appliedPolicyId")
      && redispatchSrc.includes("theory_auto_default_policy_v2"),
  );
  check(
    "mixed release helpers exist",
    (await db.query(`select to_regprocedure('public.theory_auto_question_satisfied(uuid)') is not null as ok`)).rows[0].ok
      && (await db.query(`select to_regprocedure('public.theory_auto_try_release_attempt(uuid,uuid)') is not null as ok`)).rows[0].ok
      && (await db.query(`select to_regprocedure('public.theory_auto_resolve_manual_question(uuid,uuid,uuid)') is not null as ok`)).rows[0].ok,
  );

  const resolveGrants = (await db.query(`
    select
      has_function_privilege('authenticated', 'public.theory_auto_resolve_manual_question(uuid,uuid,uuid)', 'execute') as authenticated_exec,
      has_function_privilege('service_role', 'public.theory_auto_resolve_manual_question(uuid,uuid,uuid)', 'execute') as service_exec
  `)).rows[0];
  check(
    "resolve_manual is service_role only (no authenticated execute)",
    resolveGrants.authenticated_exec === false && resolveGrants.service_exec === true,
    JSON.stringify(resolveGrants),
  );

  const releaseSrc = (await db.query(`
    select pg_get_functiondef('public.theory_auto_try_release_attempt(uuid,uuid,uuid)'::regprocedure) as def
  `)).rows[0].def;
  check(
    "try_release gates on student_theory_selection_ready",
    releaseSrc.includes("student_theory_selection_ready"),
  );

  check(
    "audited guide upgrade to v2 exists",
    (await db.query(`select to_regprocedure('public.admin_upgrade_theory_auto_policy_to_v2(uuid)') is not null as ok`)).rows[0].ok,
  );

  const stateSrc = (await db.query(`
    select pg_get_functiondef('public.student_theory_auto_state(uuid)'::regprocedure) as def
  `)).rows[0].def;
  check("student state returns separate queued/marking/review counts", stateSrc.includes("'queued'") && stateSrc.includes("v_queued") && stateSrc.includes("v_review"));
} catch (error) {
  check("apply migration 071", false, error instanceof Error ? error.message : String(error));
} finally {
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
