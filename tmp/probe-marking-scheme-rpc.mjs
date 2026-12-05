/**
 * Probe admin_read_exam_paper_marking_scheme for Economics local paper.
 * Uses local Postgres + authenticated admin RPC (no hosted SQL).
 */
import { createRequire } from "node:module";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });

const API = "http://127.0.0.1:55430";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const PAPER = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";

async function main() {
  await db.connect();
  const members = (await db.query("select count(*)::int as n from exam_paper_questions where paper_id = $1", [PAPER]))
    .rows[0].n;
  const schemes = (
    await db.query(
      `select id::text, version, status, source, verified, label, conflicts, rules
       from exam_paper_marking_schemes
       where paper_id = $1
       order by version desc`,
      [PAPER],
    )
  ).rows;
  const weighted = (
    await db.query(
      `select paper_id::text, version, status, source,
              rules->'weighting' as weighting
       from exam_paper_marking_schemes
       where coalesce(jsonb_array_length(rules->'weighting'->'components'), 0) > 0
       order by updated_at desc
       limit 5`,
    )
  ).rows;
  const noScheme = (
    await db.query(
      `select ep.id::text, ep.title
       from exam_papers ep
       where ep.subject_id = '0364f44b-3350-4ae9-8b02-cff04ad251ea'
         and ep.year = 2025
         and not exists (select 1 from exam_paper_marking_schemes s where s.paper_id = ep.id)
       order by ep.created_at desc
       limit 5`,
    )
  ).rows;

  console.log(JSON.stringify({ members, schemes, weighted, noScheme }, null, 2));

  const email = "083-verify-fb65b237@example.local";
  const password = "Local-Ui-1795687639827!";
  const sb = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authErr } = await sb.auth.signInWithPassword({ email, password });
  if (authErr) {
    console.log(JSON.stringify({ rpc: null, authError: authErr.message }, null, 2));
    await db.end();
    return;
  }
  const authed = createClient(API, ANON, {
    global: { headers: { Authorization: `Bearer ${auth.session.access_token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await authed.rpc("admin_read_exam_paper_marking_scheme", { p_paper_id: PAPER });
  console.log(JSON.stringify({ rpc_error: error, rpc_data: data, user: auth.user?.email }, null, 2));
  await db.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
