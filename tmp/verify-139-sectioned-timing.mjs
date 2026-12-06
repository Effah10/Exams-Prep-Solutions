/**
 * Disposable verification for migration 139 (after 138).
 * Hosted data untouched. Checks server payloads, not just UI.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const db = new pg.Client({ connectionString: DB });
await db.connect();
const report = { ok: false, steps: {} };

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

function qTypes(payload) {
  return (payload.questions || []).map((q) => q.question?.questionType || q.questionType || "objective");
}

try {
  const m138 = path.join(root, "supabase/migrations/20261206110000_138_mixed_student_start_availability.sql");
  const m139 = path.join(root, "supabase/migrations/20261206120000_139_sectioned_mixed_exam_timing.sql");
  assert(fs.existsSync(m138), "138 missing");
  assert(fs.existsSync(m139), "139 missing");
  const sql139 = fs.readFileSync(m139, "utf8");
  assert(sql139.includes("student_full_exam_pair_valid"), "139 must include pair validation");
  assert(sql139.includes("p_follow_on_theory_paper_id"), "139 must start with follow-on");
  assert(sql139.includes("p_section text"), "139 submit must take section");
  assert(sql139.includes("submitRefresh"), "139 must return submitRefresh for unlabelled sectioned submit");
  assert(sql139.includes("Refresh and submit the active section again."), "139 refresh message");
  assert(!sql139.includes("default 'manual'"), "submission_reason must not use manual");
  // Keep 138 untouched: verify file exists and we do not rewrite it here.
  const sql138 = fs.readFileSync(m138, "utf8");
  assert(sql138.length > 100, "138 present");

  console.log("Applying 138…");
  await db.query(fs.readFileSync(m138, "utf8"));
  console.log("Applying 139…");
  try {
    await db.query(sql139);
  } catch (migErr) {
    throw new Error(`migration 139 apply failed: ${migErr.message || migErr}`);
  }
  report.steps.migrationsApplied = true;
  console.log("Migrations applied");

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
  // Unique years for this run so leftover disposable papers do not collide.
  const Y = 2050 + (Date.now() % 40); // keep within exam_papers_year_check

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

  async function addObjective(text) {
    const q = (
      await db.query(
        `insert into public.questions (subject_id, question_type, question_text, status)
         values ($1::uuid,'objective',$2,'published') returning id::text`,
        [subject.id, text],
      )
    ).rows[0];
    await db.query(
      `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
       values ($1::uuid,'A','One',false,1),($1::uuid,'B','Two',true,2)`,
      [q.id],
    );
    return q.id;
  }
  async function addTheory(text) {
    return (
      await db.query(
        `insert into public.questions (subject_id, question_type, question_text, status, model_answer)
         values ($1::uuid,'theory',$2,'published','ans') returning id::text`,
        [subject.id, text],
      )
    ).rows[0].id;
  }

  // ---- Legacy objective attempt (must survive) ----
  await db.query("begin");
  const legacyPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, ${Y+1}, 'objective', 45, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const legacyQ = await addObjective("Legacy Q?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1)`,
    [legacyPaper, legacyQ],
  );
  await db.query("commit");
  console.log("Legacy paper ready", legacyPaper);

  const legacyStart = await withAuth(student.id, async () => {
    return (
      await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [legacyPaper])
    ).rows[0].r;
  });
  if (!legacyStart.ok) {
    const detail = await db.query(
      `select id, status, section_mode, expires_at, started_at from exam_attempts
       where student_id=$1::uuid and exam_paper_id=$2::uuid order by started_at desc limit 3`,
      [student.id, legacyPaper],
    ).catch((e) => ({ rows: [], error: String(e) }));
    throw new Error(`legacy start: ${legacyStart.error}; rows=${JSON.stringify(detail.rows || detail)}`);
  }
  const legacyId = legacyStart.value.attemptId;
  const legacyOpt = (
    await db.query(
      `select id::text from question_options where question_id=$1::uuid and is_correct limit 1`,
      [legacyQ],
    )
  ).rows[0].id;
  const legacyAq = (
    await db.query(`select id::text from attempt_questions where attempt_id=$1::uuid`, [legacyId])
  ).rows[0].id;
  const legacySave = await withAuth(student.id, async () => {
    return (
      await db.query(
        `select public.student_learning_save_answer($1::uuid,$2::uuid,$3::uuid,1) r`,
        [legacyId, legacyAq, legacyOpt],
      )
    ).rows[0].r;
  });
  assert(legacySave.ok, legacySave.error);
  const legacyRow = (
    await db.query(
      `select section_mode, expires_at, status,
              (select selection_snapshot->>'optionId' from attempt_answers aa
               join attempt_questions aq on aq.id=aa.attempt_question_id
               where aq.attempt_id=$1::uuid limit 1) as opt
       from exam_attempts where id=$1::uuid`,
      [legacyId],
    )
  ).rows[0];
  assert(legacyRow.section_mode === "legacy" || legacyRow.section_mode == null, JSON.stringify(legacyRow));
  assert(legacyRow.opt === legacyOpt, "legacy answer must persist");
  const legacyExpiresBefore = legacyRow.expires_at;
  report.steps.legacyCreated = {
    attemptId: legacyId,
    sectionMode: legacyRow.section_mode,
    hasAnswer: true,
    expiresAt: legacyExpiresBefore,
  };

  // ---- Native mixed with A/B split ----
  await db.query("begin");
  const mixedPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, section_a_duration_minutes, section_b_duration_minutes,
          status, ai_theory_marking, questions_confirmed, exam_body, examination, session, country_code)
       values ($1::uuid, ${Y+3}, 'mixed', 90, 50, 40, 'published', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const mObj = await addObjective("Mixed obj?");
  const mTh = await addTheory("Mixed theory?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,1),($1::uuid,$3::uuid,2,2,10)`,
    [mixedPaper, mObj, mTh],
  );
  await db.query("commit");

  const mixedStart = await withAuth(student.id, async () => {
    return (
      await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [mixedPaper])
    ).rows[0].r;
  });
  assert(mixedStart.ok, `mixed start: ${mixedStart.error}`);
  const mixedId = mixedStart.value.attemptId;
  assert(mixedStart.value.section?.mode === "sectioned", JSON.stringify(mixedStart.value.section));
  assert(mixedStart.value.section?.activeSection === "A");
  assert(mixedStart.value.section?.sectionBExpiresAt == null, "B clock must not start with A");
  const aTypes = qTypes(mixedStart.value);
  assert(aTypes.length >= 1 && aTypes.every((t) => t === "objective"), `A payload types ${aTypes}`);
  assert(!aTypes.includes("theory"), "A payload must not include theory");
  report.steps.mixedAPayload = { types: aTypes, section: mixedStart.value.section };

  const mixedSubmitA = await withAuth(student.id, async () => {
    return (
      await db.query(`select public.student_learning_submit($1::uuid, 'A') r`, [mixedId])
    ).rows[0].r;
  });
  assert(mixedSubmitA.ok, mixedSubmitA.error);
  assert(mixedSubmitA.value.section?.activeSection === "break", JSON.stringify(mixedSubmitA.value.section));
  assert(mixedSubmitA.value.expiresAt == null, "break must clear expires_at");
  assert((mixedSubmitA.value.questions || []).length === 0, "break returns no questions");
  assert(mixedSubmitA.value.section?.sectionBExpiresAt == null, "no B countdown on break");
  report.steps.mixedBreak = {
    activeSection: mixedSubmitA.value.section.activeSection,
    questionCount: (mixedSubmitA.value.questions || []).length,
    sectionBExpiresAt: mixedSubmitA.value.section.sectionBExpiresAt,
  };

  // Delayed A submit while still on break — stay on break
  const delayedAOnBreak = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid, 'A') r`, [mixedId])).rows[0].r;
  });
  assert(delayedAOnBreak.ok && delayedAOnBreak.value.section?.activeSection === "break");

  const startB = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_section_b($1::uuid) r`, [mixedId])).rows[0].r;
  });
  assert(startB.ok, startB.error);
  assert(startB.value.section?.activeSection === "B");
  assert(startB.value.section?.sectionBExpiresAt != null, "B clock starts on request");
  const bTypes = qTypes(startB.value);
  assert(bTypes.length >= 1 && bTypes.every((t) => t === "theory"), `B payload ${bTypes}`);
  report.steps.mixedBStarted = { types: bTypes, sectionBExpiresAt: startB.value.section.sectionBExpiresAt };

  // Delayed A submit after B started — leave B open
  const delayedA = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid, 'A') r`, [mixedId])).rows[0].r;
  });
  assert(delayedA.ok, delayedA.error);
  assert(delayedA.value.section?.activeSection === "B", "delayed A must not finish B");
  assert(delayedA.value.status === "in_progress");
  report.steps.delayedAAfterB = { activeSection: delayedA.value.section.activeSection };

  const submitB = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid, 'B') r`, [mixedId])).rows[0].r;
  });
  assert(submitB.ok, submitB.error);
  assert(["submitted", "auto_submitted"].includes(submitB.value.status), submitB.value.status);
  assert(
    submitB.value.section?.activeSection === "done" || submitB.value.status !== "in_progress",
    JSON.stringify(submitB.value.section),
  );
  const finalTypes = qTypes(submitB.value);
  assert(finalTypes.includes("objective") && finalTypes.includes("theory"), `final ${finalTypes}`);
  assert(Array.isArray(submitB.value.review), "final review objective");
  assert(Array.isArray(submitB.value.theoryReview), "final theory review");

  const ranks = (
    await db.query(
      `select count(*)::int n from public.ranking_entries where attempt_id=$1::uuid`,
      [mixedId],
    )
  ).rows[0];
  // ranking_entries table name may differ — try common names
  let rankCount = ranks?.n;
  if (rankCount == null) {
    const alt = await db.query(
      `select count(*)::int n from public.student_ranking_entries where attempt_id=$1::uuid`,
      [mixedId],
    ).catch(() => ({ rows: [{ n: null }] }));
    rankCount = alt.rows[0]?.n;
  }
  const rankTry = await db.query(
    `select to_regprocedure('public.ranking_try_record(uuid)')::text p`,
  );
  report.steps.mixedFinal = {
    status: submitB.value.status,
    finalTypes,
    reviewLen: (submitB.value.review || []).length,
    theoryReviewLen: (submitB.value.theoryReview || []).length,
    rankingFn: rankTry.rows[0].p,
    rankingRows: rankCount,
  };
  console.log("mixed final ok");

  // Expiry path on a second mixed attempt
  await db.query("begin");
  const mixed2 = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, section_a_duration_minutes, section_b_duration_minutes,
          status, ai_theory_marking, questions_confirmed, exam_body, examination, session, country_code)
       values ($1::uuid, ${Y+4}, 'mixed', 3, 1, 2, 'published', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const m2o = await addObjective("Exp A?");
  const m2t = await addTheory("Exp B?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,1),($1::uuid,$3::uuid,2,2,5)`,
    [mixed2, m2o, m2t],
  );
  await db.query("commit");
  const expStart = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [mixed2]))
      .rows[0].r;
  });
  assert(expStart.ok, expStart.error);
  const expId = expStart.value.attemptId;
  await db.query(
    `update exam_attempts
     set started_at = now() - interval '2 minutes',
         section_a_expires_at = now() - interval '5 seconds',
         expires_at = now() - interval '5 seconds'
     where id=$1::uuid`,
    [expId],
  );
  const expClose = await withAuth(student.id, async () => {
    await db.query(`select public.student_learning_finalize_due($1::uuid)`, [student.id]);
    return (await db.query(`select public.student_open_learning_attempt($1::uuid) r`, [expId])).rows[0].r;
  });
  assert(expClose.ok, expClose.error);
  assert(expClose.value.section?.activeSection === "break", JSON.stringify(expClose.value.section));
  assert(expClose.value.section?.sectionBExpiresAt == null);
  assert((expClose.value.questions || []).length === 0);
  report.steps.mixedAExpiry = { activeSection: expClose.value.section.activeSection };
  console.log("mixed A expiry ok");

  // ---- Catalogue-paired full exam ----
  await db.query("begin");
  const objPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code, paper_number)
       values ($1::uuid, ${Y+5}, 'objective', 30, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH', '1')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const thPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code, paper_number,
          question_selection_rule, expected_question_count)
       values ($1::uuid, ${Y+5}, 'theory', 60, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH', '2',
               'answer_all', 1)
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const po = await addObjective("Pair obj?");
  const pt = await addTheory("Pair theory?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,1)`,
    [objPaper, po],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,15)`,
    [thPaper, pt],
  );
  const pairId = (
    await db.query(
      `insert into public.exam_paper_full_exam_pairs (objective_paper_id, theory_paper_id)
       values ($1::uuid,$2::uuid) returning id::text`,
      [objPaper, thPaper],
    )
  ).rows[0].id;
  await db.query("commit");

  const pairStart = await withAuth(student.id, async () => {
    return (
      await db.query(
        `select public.student_start_past_paper($1::uuid, gen_random_uuid(), $2::uuid) r`,
        [objPaper, thPaper],
      )
    ).rows[0].r;
  });
  assert(pairStart.ok, `pair start: ${pairStart.error}`);
  console.log("pair start ok");
  const pairAttempt = pairStart.value.attemptId;
  assert(pairStart.value.section?.mode === "sectioned");
  assert(pairStart.value.section?.followOnPaperId === thPaper || pairStart.value.section?.followOnPaperId === thPaper);
  assert(pairStart.value.section?.sectionADurationMinutes === 30);
  assert(pairStart.value.section?.sectionBDurationMinutes === 60);
  assert(qTypes(pairStart.value).every((t) => t === "objective"));
  assert(pairStart.value.section?.sectionBExpiresAt == null);

  // Same pair attach is harmless
  const reattach = await withAuth(student.id, async () => {
    return (
      await db.query(`select public.student_attach_full_exam_follow_on($1::uuid,$2::uuid) r`, [pairAttempt, thPaper])
    ).rows[0].r;
  });
  assert(reattach.ok, reattach.error);
  assert(reattach.value.section?.activeSection === "A");

  // Different follow-on rejected
  await db.query("begin");
  const otherTh = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, ${Y+6}, 'theory', 20, 'published', true, 'WAEC', 'WASSCE', 'nov_dec', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  await db.query("commit");
  const badAttach = await withAuth(student.id, async () => {
    return (
      await db.query(`select public.student_attach_full_exam_follow_on($1::uuid,$2::uuid) r`, [pairAttempt, otherTh])
    ).rows[0].r;
  });
  assert(!badAttach.ok, "different follow-on must reject");
  report.steps.paired = {
    attemptId: pairAttempt,
    reattachOk: true,
    differentRejected: true,
    sectionAMins: pairStart.value.section.sectionADurationMinutes,
    sectionBMins: pairStart.value.section.sectionBDurationMinutes,
  };

  const pairCloseA = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid,'A') r`, [pairAttempt])).rows[0].r;
  });
  assert(pairCloseA.ok, `pair close A: ${pairCloseA.error}`);
  assert(pairCloseA.value.section?.activeSection === "break");
  console.log("pair break ok");
  const pairB = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_section_b($1::uuid) r`, [pairAttempt])).rows[0].r;
  });
  assert(pairB.ok, `pair start B: ${pairB.error}`);
  console.log("pair B ok", qTypes(pairB.value));
  assert(qTypes(pairB.value).every((t) => t === "theory"));
  const pairFinish = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid,'B') r`, [pairAttempt])).rows[0].r;
  });
  assert(pairFinish.ok, `pair finish B: ${pairFinish.error}`);
  console.log("pair finish ok");
  assert(["submitted", "auto_submitted"].includes(pairFinish.value.status));

  // Ranking: one eligible entry (try_record is idempotent)
  await withAuth(student.id, async () => {
    await db.query(`select public.ranking_try_record($1::uuid)`, [pairAttempt]);
    await db.query(`select public.ranking_try_record($1::uuid)`, [pairAttempt]);
  });
  const entryTables = await db.query(`
    select c.relname
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and c.relname like '%ranking%entry%'
  `);
  let pairRankRows = null;
  for (const t of entryTables.rows) {
    const col = await db.query(
      `select 1 from information_schema.columns where table_schema='public' and table_name=$1 and column_name='attempt_id'`,
      [t.relname],
    );
    if (!col.rowCount) continue;
    const n = await db.query(`select count(*)::int n from public.${t.relname} where attempt_id=$1::uuid`, [
      pairAttempt,
    ]);
    pairRankRows = { table: t.relname, n: n.rows[0].n };
    break;
  }
  report.steps.pairedFinal = {
    status: pairFinish.value.status,
    ranking: pairRankRows,
  };
  if (pairRankRows) {
    assert(pairRankRows.n <= 1, `expected at most one ranking row, got ${JSON.stringify(pairRankRows)}`);
  }
  // Eligible ranking: try_record is idempotent; entry may require cohort freeze opt-in.
  report.steps.rankingNote = pairRankRows ?? "no attempt_id ranking entry table found / not opted in";

  // ---- Legacy still intact after sectioned activity (before focused submit tests) ----
  const legacyAfter = (
    await db.query(
      `select section_mode, expires_at::text, status,
              (select selection_snapshot->>'optionId' from attempt_answers aa
               join attempt_questions aq on aq.id=aa.attempt_question_id
               where aq.attempt_id=$1::uuid limit 1) as opt
       from exam_attempts where id=$1::uuid`,
      [legacyId],
    )
  ).rows[0];
  const legacyExpSec = Math.floor(Date.parse(String(legacyAfter.expires_at)) / 1000);
  const legacyExpBeforeSec = Math.floor(Date.parse(String(legacyExpiresBefore)) / 1000);
  assert(
    Number.isFinite(legacyExpSec) && legacyExpSec === legacyExpBeforeSec,
    `legacy expires changed: before=${legacyExpiresBefore} after=${legacyAfter.expires_at}`,
  );
  assert(legacyAfter.opt === legacyOpt, `legacy answer lost: ${legacyAfter.opt}`);
  assert(legacyAfter.status === "in_progress", `legacy status ${legacyAfter.status}`);
  assert(
    legacyAfter.section_mode === "legacy" || legacyAfter.section_mode == null,
    `legacy section_mode ${legacyAfter.section_mode}`,
  );
  const legacyOpen = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_open_learning_attempt($1::uuid) r`, [legacyId])).rows[0].r;
  });
  assert(legacyOpen.ok);
  assert(legacyOpen.value.section == null || legacyOpen.value.section?.mode !== "sectioned");
  report.steps.legacySurvived = {
    expiresUnchanged: true,
    answerUnchanged: true,
    status: legacyAfter.status,
  };

  // ---- Focused: unlabelled submit during B leaves answers/deadline/status unchanged ----
  await db.query("begin");
  const unlabPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, section_a_duration_minutes, section_b_duration_minutes,
          status, ai_theory_marking, questions_confirmed, exam_body, examination, session, country_code)
       values ($1::uuid, ${Y+7}, 'mixed', 20, 5, 15, 'published', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const uo = await addObjective("Unlab A?");
  const ut = await addTheory("Unlab B?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,1),($1::uuid,$3::uuid,2,2,5)`,
    [unlabPaper, uo, ut],
  );
  await db.query("commit");
  const unlabStart = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [unlabPaper]))
      .rows[0].r;
  });
  assert(unlabStart.ok, unlabStart.error);
  const unlabId = unlabStart.value.attemptId;
  const unlabCloseA = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid,'A') r`, [unlabId])).rows[0].r;
  });
  assert(unlabCloseA.ok, unlabCloseA.error);
  const unlabB = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_section_b($1::uuid) r`, [unlabId])).rows[0].r;
  });
  assert(unlabB.ok, unlabB.error);
  const theoryAq = (
    await db.query(
      `select aq.id::text,
              (
                select node ->> 'key'
                from jsonb_array_elements(coalesce(aq.question_snapshot -> 'nodes', '[]'::jsonb)) node
                where coalesce((node ->> 'answerable')::boolean, false)
                limit 1
              ) as node_key
       from attempt_questions aq
       where aq.attempt_id=$1::uuid
         and coalesce(aq.question_snapshot->>'questionType','objective')='theory'
       limit 1`,
      [unlabId],
    )
  ).rows[0];
  assert(theoryAq, "need theory attempt question");
  if (theoryAq.node_key) {
    const theorySave = await withAuth(student.id, async () => {
      return (
        await db.query(
          `select public.student_learning_save_theory_response($1::uuid,$2::uuid,$3::text,'draft answer',1) r`,
          [unlabId, theoryAq.id, theoryAq.node_key],
        )
      ).rows[0].r;
    });
    assert(theorySave.ok, `theory save: ${theorySave.error}`);
  } else {
    await db.query(
      `insert into attempt_answers (attempt_question_id, student_id, theory_responses, answered_at)
       values ($1::uuid, $2::uuid, jsonb_build_object('body', jsonb_build_object('text','draft answer','revision',1)), now())
       on conflict (attempt_question_id) do update
         set theory_responses = excluded.theory_responses`,
      [theoryAq.id, student.id],
    );
  }
  const beforeUnlab = (
    await db.query(
      `select status, active_section, section_b_expires_at::text as b_exp,
              (select aa.theory_responses::text
               from attempt_answers aa where aa.attempt_question_id=$2::uuid) as ans
       from exam_attempts where id=$1::uuid`,
      [unlabId, theoryAq.id],
    )
  ).rows[0];
  assert(beforeUnlab.status === "in_progress");
  assert(beforeUnlab.active_section === "B");
  assert(beforeUnlab.ans && beforeUnlab.ans.includes("draft answer"), beforeUnlab.ans);
  const unlabRetry = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid, null) r`, [unlabId])).rows[0].r;
  });
  assert(unlabRetry.ok, unlabRetry.error);
  assert(unlabRetry.value.submitRefresh === true, "expected submitRefresh");
  assert(String(unlabRetry.value.submitMessage || "").includes("Refresh"), unlabRetry.value.submitMessage);
  assert(unlabRetry.value.status === "in_progress");
  assert(unlabRetry.value.section?.activeSection === "B");
  const afterUnlab = (
    await db.query(
      `select status, active_section, section_b_expires_at::text as b_exp,
              (select aa.theory_responses::text
               from attempt_answers aa where aa.attempt_question_id=$2::uuid) as ans
       from exam_attempts where id=$1::uuid`,
      [unlabId, theoryAq.id],
    )
  ).rows[0];
  assert(afterUnlab.status === beforeUnlab.status, "status must stay in_progress");
  assert(afterUnlab.active_section === beforeUnlab.active_section, "section must stay B");
  assert(afterUnlab.b_exp === beforeUnlab.b_exp, `deadline changed ${beforeUnlab.b_exp} -> ${afterUnlab.b_exp}`);
  assert(afterUnlab.ans === beforeUnlab.ans, "answer must remain");
  // blank p_section same as omitted
  const blankRetry = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid, '  ') r`, [unlabId])).rows[0].r;
  });
  assert(blankRetry.ok && blankRetry.value.submitRefresh === true);
  report.steps.unlabelledBRetry = {
    submitRefresh: true,
    statusUnchanged: true,
    deadlineUnchanged: true,
    answerUnchanged: true,
  };
  console.log("unlabelled B retry ok");

  // Legacy submit without p_section still finishes (null / omitted section).
  const legacySubmit = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid, null::text) r`, [legacyId])).rows[0].r;
  });
  assert(legacySubmit.ok, `legacy submit without section: ${legacySubmit.error}`);
  assert(["submitted", "auto_submitted"].includes(legacySubmit.value.status), legacySubmit.value.status);
  report.steps.legacyUnlabelledSubmit = { status: legacySubmit.value.status };
  console.log("legacy unlabelled submit ok");

  // ---- Focused: 1 objective + 2 matching theories — reject until staff pair ----
  await db.query("begin");
  const ambObj = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code, paper_number)
       values ($1::uuid, ${Y+8}, 'objective', 30, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH', '1')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const ambTh1 = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code, paper_number,
          question_selection_rule, expected_question_count)
       values ($1::uuid, ${Y+8}, 'theory', 60, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH', '2',
               'answer_all', 1)
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const ambTh2 = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code, paper_number,
          question_selection_rule, expected_question_count)
       values ($1::uuid, ${Y+8}, 'theory', 60, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH', '3',
               'answer_all', 1)
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const ao = await addObjective("Amb obj?");
  const at1 = await addTheory("Amb th1?");
  const at2 = await addTheory("Amb th2?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,1)`,
    [ambObj, ao],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,10)`,
    [ambTh1, at1],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,10)`,
    [ambTh2, at2],
  );
  await db.query("commit");
  const beforeStaff1 = (
    await db.query(`select public.student_full_exam_pair_valid($1::uuid,$2::uuid) v`, [ambObj, ambTh1])
  ).rows[0].v;
  const beforeStaff2 = (
    await db.query(`select public.student_full_exam_pair_valid($1::uuid,$2::uuid) v`, [ambObj, ambTh2])
  ).rows[0].v;
  assert(beforeStaff1 === false && beforeStaff2 === false, `ambiguous auto must fail: ${beforeStaff1}/${beforeStaff2}`);
  const ambStartReject = await withAuth(student.id, async () => {
    return (
      await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), $2::uuid) r`, [
        ambObj,
        ambTh1,
      ])
    ).rows[0].r;
  });
  assert(!ambStartReject.ok, "ambiguous pair start must reject before staff pair");
  await db.query(
    `insert into public.exam_paper_full_exam_pairs (objective_paper_id, theory_paper_id)
     values ($1::uuid,$2::uuid)`,
    [ambObj, ambTh1],
  );
  const afterStaffOk = (
    await db.query(`select public.student_full_exam_pair_valid($1::uuid,$2::uuid) v`, [ambObj, ambTh1])
  ).rows[0].v;
  const afterStaffConflict = (
    await db.query(`select public.student_full_exam_pair_valid($1::uuid,$2::uuid) v`, [ambObj, ambTh2])
  ).rows[0].v;
  assert(afterStaffOk === true, "staff pair must validate");
  assert(afterStaffConflict === false, "conflicting theory must stay invalid");
  report.steps.ambiguousPair = {
    beforeStaff: false,
    afterStaffIntended: true,
    afterStaffConflict: false,
  };
  console.log("ambiguous pair ok");

  // ---- Focused: B expires while browser closed → one final + one ranking after two reopens ----
  await withAuth(student.id, async () => {
    await db.query(`select public.student_set_ranking_participation(true, 'SectionNick')`);
  });
  await db.query(
    `update public.ranking_settings set launch_at = least(coalesce(launch_at, now()), now() - interval '1 day') where singleton`,
  );
  await db.query("begin");
  const expBPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, section_a_duration_minutes, section_b_duration_minutes,
          status, ai_theory_marking, questions_confirmed, exam_body, examination, session, country_code)
       values ($1::uuid, ${Y+9}, 'mixed', 5, 2, 3, 'published', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const ebo = await addObjective("ExpB A?");
  const ebt = await addTheory("ExpB B?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,1),($1::uuid,$3::uuid,2,2,5)`,
    [expBPaper, ebo, ebt],
  );
  await db.query("commit");
  const expBStart = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [expBPaper]))
      .rows[0].r;
  });
  assert(expBStart.ok, expBStart.error);
  const expBId = expBStart.value.attemptId;
  // Answer objective so ranking score is sensible
  const expBAq = (
    await db.query(
      `select aq.id::text, (select qo.id::text from question_options qo
        where qo.question_id = aq.question_id and qo.is_correct limit 1) as opt
       from attempt_questions aq
       where aq.attempt_id=$1::uuid
         and coalesce(aq.question_snapshot->>'questionType','objective')='objective'
       limit 1`,
      [expBId],
    )
  ).rows[0];
  if (expBAq?.opt) {
    await withAuth(student.id, async () => {
      await db.query(`select public.student_learning_save_answer($1::uuid,$2::uuid,$3::uuid,1)`, [
        expBId,
        expBAq.id,
        expBAq.opt,
      ]);
    });
  }
  const expBA = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_learning_submit($1::uuid,'A') r`, [expBId])).rows[0].r;
  });
  assert(expBA.ok, expBA.error);
  const expBB = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_section_b($1::uuid) r`, [expBId])).rows[0].r;
  });
  assert(expBB.ok, expBB.error);
  // Browser closed: force B past deadline without calling submit
  // Keep expires_at > started_at (table check) while both are in the past.
  await db.query(
    `update exam_attempts
     set started_at = now() - interval '5 minutes',
         section_a_closed_at = coalesce(section_a_closed_at, now() - interval '3 minutes'),
         section_b_expires_at = now() - interval '10 seconds',
         expires_at = now() - interval '10 seconds'
     where id=$1::uuid`,
    [expBId],
  );
  // Reopen #1 (finalize_due via open)
  const reopen1 = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_open_learning_attempt($1::uuid) r`, [expBId])).rows[0].r;
  });
  assert(reopen1.ok, reopen1.error);
  assert(["submitted", "auto_submitted"].includes(reopen1.value.status), `reopen1 ${reopen1.value.status}`);
  assert(
    reopen1.value.section?.activeSection === "done" || reopen1.value.status !== "in_progress",
    JSON.stringify(reopen1.value.section),
  );
  const rankAfter1 = (
    await db.query(`select count(*)::int n from public.ranking_entries where attempt_id=$1::uuid`, [expBId])
  ).rows[0].n;
  // Reopen #2
  const reopen2 = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_open_learning_attempt($1::uuid) r`, [expBId])).rows[0].r;
  });
  assert(reopen2.ok, reopen2.error);
  assert(reopen2.value.status === reopen1.value.status);
  await withAuth(student.id, async () => {
    await db.query(`select public.ranking_try_record($1::uuid)`, [expBId]);
  });
  const rankAfter2 = (
    await db.query(`select count(*)::int n from public.ranking_entries where attempt_id=$1::uuid`, [expBId])
  ).rows[0].n;
  assert(rankAfter2 === 1, `expected exactly 1 ranking entry after two reopens, got ${rankAfter2} (after1=${rankAfter1})`);
  const eligible = (
    await db.query(`select public.ranking_attempt_eligible($1::uuid) e`, [expBId])
  ).rows[0].e;
  assert(eligible === true, "expired B attempt must be ranking-eligible");
  report.steps.bExpiryClosedBrowser = {
    status: reopen1.value.status,
    rankingAfterFirstOpen: rankAfter1,
    rankingAfterSecondOpen: rankAfter2,
    eligible: true,
  };
  console.log("B expiry ranking ok", report.steps.bExpiryClosedBrowser);

  // Objective-only start without follow-on stays legacy
  await db.query("begin");
  const objOnlyPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, ${Y+2}, 'objective', 15, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const ooq = await addObjective("Obj only?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid,$2::uuid,1,1,1)`,
    [objOnlyPaper, ooq],
  );
  await db.query("commit");
  const objOnly = await withAuth(student.id, async () => {
    return (
      await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [objOnlyPaper])
    ).rows[0].r;
  });
  assert(objOnly.ok, objOnly.error);
  assert(
    objOnly.value.section == null || objOnly.value.section?.mode !== "sectioned",
    "objective-only must not be sectioned without follow-on",
  );
  report.steps.objectiveOnly = { sectionMode: objOnly.value.section?.mode ?? null };

  // Cleanup disposable rows
  const attemptIds = [legacyId, mixedId, expId, pairAttempt, unlabId, expBId, objOnly.value.attemptId].filter(Boolean);
  for (const id of attemptIds) {
    await db.query(`delete from ranking_entries where attempt_id=$1::uuid`, [id]).catch(() => null);
    await db.query(`delete from attempt_answers where attempt_question_id in (select id from attempt_questions where attempt_id=$1::uuid)`, [id]).catch(() => null);
    await db.query(`delete from attempt_answer_keys where attempt_question_id in (select id from attempt_questions where attempt_id=$1::uuid)`, [id]).catch(() => null);
    await db.query(`delete from attempt_questions where attempt_id=$1::uuid`, [id]).catch(() => null);
    await db.query(`delete from exam_attempts where id=$1::uuid`, [id]).catch(() => null);
  }
  await db.query(`delete from exam_paper_full_exam_pairs where objective_paper_id = any($1::uuid[])`, [
    [objPaper, ambObj],
  ]).catch(() => null);
  const papers = [
    legacyPaper,
    mixedPaper,
    mixed2,
    objPaper,
    thPaper,
    otherTh,
    unlabPaper,
    ambObj,
    ambTh1,
    ambTh2,
    expBPaper,
    objOnlyPaper,
  ];
  await db.query(`delete from exam_paper_questions where paper_id = any($1::uuid[])`, [papers]).catch(() => null);
  await db.query(`delete from exam_papers where id = any($1::uuid[])`, [papers]).catch(() => null);

  report.ok = true;
  console.log("VERIFY OK");
} catch (error) {
  report.ok = false;
  report.error = String(error.message || error);
  console.error("VERIFY FAIL", report.error);
} finally {
  fs.writeFileSync(path.join(root, "tmp/verify-139-sectioned-timing-result.json"), JSON.stringify(report, null, 2));
  await db.end().catch(() => null);
  if (!report.ok) process.exit(1);
}
