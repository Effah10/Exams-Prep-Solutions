/**
 * Read-only ranking diagnosis for nicknames PAKE / AKE (local DB).
 *   node scripts/local-075-ranking-diagnose/run.mjs
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const entries = await db.query(
    `select e.id, e.display_nickname, e.percentage, e.cohort_id, e.exam_paper_id,
            e.hidden_by_withdrawal, e.excluded_at is not null as excluded,
            public.ranking_entry_visibility(e.id) as visibility,
            c.conditions_hash, c.version_number,
            p.paper_type, p.title, p.year,
            a.practice_setup->>'questionType' as qtype,
            a.paper_snapshot->>'paperType' as ptype,
            a.objective_score, a.maximum_score, a.percentage as attempt_pct
     from public.ranking_entries e
     join public.ranking_cohorts c on c.id = e.cohort_id
     join public.exam_papers p on p.id = e.exam_paper_id
     join public.exam_attempts a on a.id = e.attempt_id
     where upper(trim(e.display_nickname)) in ('PAKE', 'AKE')
        or e.display_nickname ilike '%PAKE%'
        or e.display_nickname ilike 'AKE%'
     order by e.display_nickname, p.paper_type, e.id`,
  );
  console.log("ENTRIES", JSON.stringify(entries.rows, null, 2));

  const cohortIds = [...new Set(entries.rows.map((row) => row.cohort_id).filter(Boolean))];
  for (const cohortId of cohortIds) {
    const publicRows = await db.query(`select * from public.ranking_public_rows($1::uuid)`, [cohortId]);
    const cohort = await db.query(
      `select c.id, c.version_number, c.conditions_hash, c.exam_paper_id, p.paper_type, p.title,
              (select count(*)::int from public.ranking_entries e where e.cohort_id = c.id) as entry_count
       from public.ranking_cohorts c
       join public.exam_papers p on p.id = c.exam_paper_id
       where c.id = $1`,
      [cohortId],
    );
    console.log("COHORT", JSON.stringify({ cohort: cohort.rows[0], publicRows: publicRows.rows }, null, 2));
  }

  const theoryOnly = await db.query(
    `select count(*)::int as theory_entries
     from public.ranking_entries e
     join public.exam_attempts a on a.id = e.attempt_id
     where coalesce(a.practice_setup->>'questionType','') = 'theory'`,
  );
  const theoryPublic = await db.query(
    `select count(*)::int as theory_in_public
     from public.ranking_entries e
     join public.exam_attempts a on a.id = e.attempt_id
     where coalesce(a.practice_setup->>'questionType','') = 'theory'
       and exists (select 1 from public.ranking_public_rows(e.cohort_id) r where r.id = e.id)`,
  );
  console.log("THEORY_PUBLIC_GAP", JSON.stringify({ ...theoryOnly.rows[0], ...theoryPublic.rows[0] }, null, 2));
} finally {
  await db.end();
}
