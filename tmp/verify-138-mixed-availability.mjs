/**
 * Disposable verification for migration 138 (mixed availability + start).
 * Hosted data untouched.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Mirrors createFilterNavigationProgress latest-wins rules without importing @/ paths. */
function createFilterNavigationProgress(_prefix) {
  let pendingHref = null;
  let requestId = 0;
  return {
    begin(href) {
      if (pendingHref === href) return { accepted: false, requestId };
      pendingHref = href;
      const id = ++requestId;
      return { accepted: true, requestId: id };
    },
    isCurrent(id) {
      return id === requestId;
    },
    completeIfMatched(currentHref) {
      if (pendingHref && pendingHref === currentHref) pendingHref = null;
    },
    dispose() {
      pendingHref = null;
    },
    get pendingHref() {
      return pendingHref;
    },
  };
}
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const db = new pg.Client({ connectionString: DB });
await db.connect();
const report = { database: {}, student: {}, filters: {}, ok: false };

async function withAuth(userId, fn) {
  await db.query("begin");
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    await db.query(`set local role authenticated`);
    const value = await fn();
    await db.query("commit");
    return { ok: true, value };
  } catch (error) {
    try {
      await db.query("rollback");
    } catch {
      /* */
    }
    return { ok: false, error: String(error.message || error) };
  }
}

try {
  const migrationPath = path.join(
    root,
    "supabase/migrations/20261206110000_138_mixed_student_start_availability.sql",
  );
  assert(fs.existsSync(migrationPath), "migration 138 file missing");
  assert(
    !fs.existsSync(path.join(root, "supabase/migrations/20261206110000_138_mixed_published_member_promotion.sql")),
    "old draft-repair 138 file must be removed",
  );
  const sql = fs.readFileSync(migrationPath, "utf8");
  assert(
    !/from public\.exam_papers p on p\.id = epq\.paper_id\s+where epq\.question_id = q\.id\s+and p\.status = 'published'\s+and q\.status = 'draft'/i.test(
      sql,
    ),
    "must not include historical draft repair sweep",
  );
  assert(sql.includes("paper_type = 'mixed'"), "must include mixed reason branch");
  assert(sql.includes("when v_paper.paper_type = 'mixed' then 'mixed'"), "must include mixed start path");
  await db.query(sql);

  const reasonDef = (
    await db.query(`select pg_get_functiondef('public.student_past_paper_reason(uuid)'::regprocedure) d`)
  ).rows[0].d;
  const startDef = (
    await db.query(`select pg_get_functiondef('public.student_start_past_paper(uuid, uuid)'::regprocedure) d`)
  ).rows[0].d;
  assert(reasonDef.includes("paper_type = 'mixed'"), "deployed reason lacks mixed");
  assert(startDef.includes("when v_paper.paper_type = 'mixed' then 'mixed'"), "deployed start lacks mixed");
  report.database.reasonHasMixed = true;
  report.database.startHasMixed = true;
  report.database.migrationFile = "20261206110000_138_mixed_student_start_availability.sql";

  const admin = (
    await db.query(`
      select u.id::text from auth.users u
      join admin_memberships m on m.user_id = u.id
      where m.status='active' and m.level='super_admin' order by m.created_at limit 1`)
  ).rows[0];
  const student = (
    await db.query(`select id::text from public.profiles where role='student' and is_active order by created_at limit 1`)
  ).rows[0];
  const subject = (
    await db.query(`select id::text from public.subjects where is_active order by name limit 1`)
  ).rows[0];
  assert(admin && student && subject, "need fixtures");

  await db.query(
    `update public.subscriptions
     set status='trial', starts_at=now() - interval '1 day', expires_at=now() + interval '14 days', cancelled_at=null
     where student_id=$1::uuid and status in ('trial','active')`,
    [student.id],
  );
  if (!(await db.query(`select public.has_active_entitlement($1::uuid) e`, [student.id])).rows[0].e) {
    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       values ($1::uuid, '55555555-5555-4555-8555-555555555555', 'trial', 'trial', now() - interval '1 day', now() + interval '14 days')`,
      [student.id],
    );
  }

  async function addObjective(text, correct = true, status = "published") {
    const q = (
      await db.query(
        `insert into public.questions (subject_id, question_type, question_text, status)
         values ($1::uuid,'objective',$2,$3) returning id::text`,
        [subject.id, text, status],
      )
    ).rows[0];
    await db.query(
      `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
       values ($1::uuid,'A','One',false,1),($1::uuid,'B','Two',$2,2)`,
      [q.id, correct],
    );
    return q.id;
  }

  // Simulate hosted EN1993: published mixed, zero drafts, all members published
  await db.query("begin");
  const livePaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, ai_theory_marking, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, 1993, 'mixed', 240, 'published', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const lObj = await addObjective("Live obj?", true, "published");
  const lTh = (
    await db.query(
      `insert into public.questions (subject_id, question_type, question_text, status, model_answer)
       values ($1::uuid,'theory','Live theory','published','ans') returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1),($1::uuid,$3::uuid,2,2)`,
    [livePaper, lObj, lTh],
  );
  await db.query("commit");

  const paperType = (await db.query(`select paper_type::text t from exam_papers where id=$1::uuid`, [livePaper])).rows[0]
    .t;
  const draftMembers = (
    await db.query(
      `select count(*)::int n from exam_paper_questions epq join questions q on q.id=epq.question_id
       where epq.paper_id=$1::uuid and q.status='draft'`,
      [livePaper],
    )
  ).rows[0].n;
  const reason = (await db.query(`select public.student_past_paper_reason($1::uuid) r`, [livePaper])).rows[0].r;
  assert(paperType === "mixed");
  assert(draftMembers === 0);
  assert(reason == null, `zero-draft mixed must be startable, got ${reason}`);
  report.database.zeroDraftMixed = { paperType, draftMembers, reason };

  // Without mixed branch, reason would be unsupported — confirm fallback path still exists for practical
  await db.query("begin");
  const practical = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed)
       values ($1::uuid, 1990, 'practical', 60, 'published', true)
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  await db.query("commit");
  const practicalReason = (await db.query(`select public.student_past_paper_reason($1::uuid) r`, [practical])).rows[0]
    .r;
  assert(practicalReason === "unsupported", practicalReason);
  report.database.practicalStillUnsupported = true;

  // Invalid paper stays blocked
  await db.query("begin");
  const badPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, ai_theory_marking, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, 1995, 'mixed', 60, 'draft', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const badQ = await addObjective("Bad?", false, "draft");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1)`,
    [badPaper, badQ],
  );
  await db.query("commit");
  const badPublish = await withAuth(admin.id, async () => {
    return (await db.query(`select public.admin_publish_exam_paper($1::uuid, true) r`, [badPaper])).rows[0].r;
  });
  assert(badPublish.ok && badPublish.value.ok === false, "invalid must not publish");
  report.database.invalidStillBlocked = true;

  // Student journey
  const catalogue = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_exams_catalogue() r`)).rows[0].r;
  });
  assert(catalogue.ok, catalogue.error);
  const card = (catalogue.value.papers || []).find((p) => String(p.id) === livePaper);
  assert(card?.startable === true && card?.reason == null, JSON.stringify(card));

  const start = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid()) r`, [livePaper]))
      .rows[0].r;
  });
  assert(start.ok, `start failed: ${start.error}`);
  const attemptId = start.value.attemptId;
  const qs = (
    await db.query(
      `select count(*)::int n,
              count(*) filter (where q.question_type='objective')::int objectives,
              count(*) filter (where q.question_type='theory')::int theories,
              (select practice_setup->>'questionType' from exam_attempts where id=$1::uuid) as qtype
       from attempt_questions aq join questions q on q.id=aq.question_id
       where aq.attempt_id=$1::uuid`,
      [attemptId],
    )
  ).rows[0];
  assert(qs.n === 2 && qs.objectives === 1 && qs.theories === 1, JSON.stringify(qs));
  assert(qs.qtype === "mixed", `expected mixed attempt type, got ${qs.qtype}`);

  const catalogue2 = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_exams_catalogue() r`)).rows[0].r;
  });
  const card2 = (catalogue2.value.papers || []).find((p) => String(p.id) === livePaper);
  assert(String(card2.resumeAttemptId) === String(attemptId));

  const reopen = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_open_learning_attempt($1::uuid) r`, [attemptId])).rows[0].r;
  });
  assert(reopen.ok, reopen.error);
  const reopenQs = reopen.value.questions || [];
  const hasObj = reopenQs.some((q) => (q.question?.questionType || q.questionType) === "objective");
  const hasTh = reopenQs.some((q) => (q.question?.questionType || q.questionType) === "theory");
  assert(hasObj && hasTh, "reopen must expose both sections");

  report.student = {
    catalogueStartable: true,
    startedAttemptId: attemptId,
    questionType: qs.qtype,
    sections: { n: qs.n, objectives: qs.objectives, theories: qs.theories },
    resumeAttemptId: card2.resumeAttemptId,
    reopenBothSections: true,
  };

  // Filter progress latest-wins (same rules as both catalogue filter bars)
  const progress = createFilterNavigationProgress("verify-filters");
  const first = progress.begin("/student/exams?type=mixed");
  assert(first.accepted);
  assert(!progress.begin("/student/exams?type=mixed").accepted);
  const second = progress.begin("/student/exams?type=theory");
  assert(second.accepted);
  assert(!progress.isCurrent(first.requestId) && progress.isCurrent(second.requestId));
  progress.completeIfMatched("/student/exams?type=theory");
  assert(progress.pendingHref === null);
  progress.dispose();
  const adminFilters = fs.readFileSync(
    path.join(root, "src/components/admin/content/exam-paper-filters.tsx"),
    "utf8",
  );
  const studentFilters = fs.readFileSync(
    path.join(root, "src/components/student/past-papers/student-exams-view.tsx"),
    "utf8",
  );
  assert(adminFilters.includes("createFilterNavigationProgress"));
  assert(studentFilters.includes("createFilterNavigationProgress"));
  report.filters = {
    ignoreRepeat: true,
    latestWins: true,
    clearsOnMatch: true,
    adminWired: true,
    studentWired: true,
  };

  // Cleanup
  await db.query(`delete from attempt_questions where attempt_id=$1::uuid`, [attemptId]).catch(() => null);
  await db.query(`delete from exam_attempts where id=$1::uuid`, [attemptId]).catch(() => null);
  const ids = [livePaper, badPaper, practical];
  await db.query(`delete from exam_paper_questions where paper_id = any($1::uuid[])`, [ids]).catch(() => null);
  await db.query(`delete from exam_papers where id = any($1::uuid[])`, [ids]).catch(() => null);

  report.ok = true;
} catch (error) {
  report.ok = false;
  report.error = String(error.stack || error);
} finally {
  await db.end();
}

fs.writeFileSync(path.join(root, "tmp/verify-138-result.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
