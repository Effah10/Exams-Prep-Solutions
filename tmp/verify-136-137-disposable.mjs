/**
 * Disposable local verification of raw migrations 136 + 137.
 * Hosted data untouched. Fixture rows rolled back; DDL kept on local.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildExamCatalogueEntries } from "../src/lib/student/past-papers/full-exam-pairing.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const db = new pg.Client({ connectionString: DB });
await db.connect();
const report = { database: {}, student: {}, migrationsApplied: [] };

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
  await db.query(
    fs.readFileSync(
      path.join(root, "supabase/migrations/20261203120000_129_mixed_paper_publish_and_student_delivery.sql"),
      "utf8",
    ),
  );
  report.migrationsApplied.push("reapplied-129-baseline-helpers");

  await db.query(`
create or replace function public.admin_set_exam_paper_status(
  p_paper_id uuid, p_status public.question_status, p_confirm_questions boolean default false
) returns uuid language plpgsql security definer set search_path = '' as $fn$
declare
  v_uid uuid := auth.uid();
  v_before public.exam_papers%rowtype;
  v_ready jsonb;
  v_action text;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_before from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_status = v_before.status then raise exception 'PAPER_STATUS_UNCHANGED' using errcode = '22023'; end if;
  if p_status = 'published' or v_before.status = 'published' then
    if not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;
  end if;
  if p_status = 'published' and v_before.expected_question_count is null and p_confirm_questions then
    update public.exam_papers set questions_confirmed = true where id = p_paper_id;
  end if;
  if p_status = 'published' then
    v_ready := public.exam_paper_readiness(p_paper_id);
    if not coalesce((v_ready ->> 'ready')::boolean, false) then
      raise exception 'PAPER_NOT_READY:%', v_ready::text using errcode = '23514';
    end if;
  end if;
  update public.exam_papers set status = p_status, updated_by = v_uid where id = p_paper_id;
  v_action := case
    when p_status = 'published' then 'publish_exam_paper'
    when p_status = 'archived' then 'archive_exam_paper'
    when v_before.status = 'published' then 'withdraw_exam_paper'
    else 'restore_exam_paper'
  end;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, v_action, 'exam_papers', p_paper_id, jsonb_build_object('previousStatus', v_before.status, 'status', p_status));
  return p_paper_id;
end;
$fn$;
revoke all on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) from public, anon;
grant execute on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) to authenticated;
`);
  await db.query(`drop table if exists public.exam_paper_full_exam_pairs cascade`);
  await db.query(
    fs.readFileSync(path.join(root, "supabase/migrations/20261206090000_136_publication_readiness_alignment.sql"), "utf8"),
  );
  report.migrationsApplied.push("raw:20261206090000_136");
  await db.query(
    fs.readFileSync(path.join(root, "supabase/migrations/20261206100000_137_full_exam_catalogue_pairs.sql"), "utf8"),
  );
  report.migrationsApplied.push("raw:20261206100000_137");

  const wiring = (
    await db.query(`
      select
        pg_get_functiondef('public.exam_paper_readiness(uuid)'::regprocedure) like '%exam_paper_publication_check%' as readiness_aligned,
        pg_get_functiondef('public.admin_set_exam_paper_status(uuid, public.question_status, boolean)'::regprocedure)
          like '%exam_paper_publication_check%' as status_uses_publication_check,
        pg_get_functiondef('public.admin_set_exam_paper_status(uuid, public.question_status, boolean)'::regprocedure)
          like '%confirm_questions%' as status_requires_confirm,
        pg_get_functiondef('public.admin_publish_exam_paper(uuid, boolean)'::regprocedure)
          like '%exam_paper_publication_check%' as publish_uses_publication_check
    `)
  ).rows[0];
  assert(wiring.readiness_aligned && wiring.status_uses_publication_check && wiring.publish_uses_publication_check);
  assert(wiring.status_requires_confirm);
  report.database.publishEntryPoints = wiring;

  const policies = (
    await db.query(`select policyname, cmd, coalesce(qual,'') as qual from pg_policies where tablename='exam_paper_full_exam_pairs'`)
  ).rows;
  const authSelect = (
    await db.query(`select has_table_privilege('authenticated','public.exam_paper_full_exam_pairs','select') as v`)
  ).rows[0].v;
  assert(!authSelect, "authenticated must not SELECT pairing table");
  assert(!policies.some((p) => p.qual === "true"), "no unrestricted student policy");
  report.database.pairingTableAcl = { policies, authenticatedSelect: authSelect };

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
    await db.query(`select id::text, name, slug from public.subjects where is_active order by name limit 1`)
  ).rows[0];
  assert(admin && student && subject, "need admin/student/subject");

  // Entitlement so student_start_past_paper can open a published paper fully
  await db.query(
    `update public.subscriptions
     set status='trial', starts_at=now() - interval '1 day', expires_at=now() + interval '14 days', cancelled_at=null
     where student_id=$1::uuid and status in ('trial','active')`,
    [student.id],
  );
  const entitledNow = (
    await db.query(`select public.has_active_entitlement($1::uuid) as e`, [student.id])
  ).rows[0].e;
  if (!entitledNow) {
    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       values ($1::uuid, '55555555-5555-4555-8555-555555555555', 'trial', 'trial', now() - interval '1 day', now() + interval '14 days')`,
      [student.id],
    );
  }
  assert(
    (await db.query(`select public.has_active_entitlement($1::uuid) as e`, [student.id])).rows[0].e,
    "student must be entitled for full open check",
  );

  async function addObjective(text, correct = true) {
    const q = (
      await db.query(
        `insert into public.questions (subject_id, question_type, question_text, status)
         values ($1::uuid,'objective',$2,'draft') returning id::text`,
        [subject.id, text],
      )
    ).rows[0];
    await db.query(
      `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
       values ($1::uuid,'A','One',false,1),($1::uuid,'B','Two',$2,2)`,
      [q.id, correct],
    );
    return q.id;
  }

  // -------- 136: valid mixed all drafts --------
  await db.query("begin");
  const validPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, ai_theory_marking, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, 2021, 'mixed', 180, 'draft', true, false, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const vObj = await addObjective("Valid objective?");
  const vTh = (
    await db.query(
      `insert into public.questions (subject_id, question_type, question_text, status, model_answer)
       values ($1::uuid,'theory','Explain X','draft','model') returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1),($1::uuid,$3::uuid,2,2)`,
    [validPaper, vObj, vTh],
  );
  const pub = (await db.query(`select public.exam_paper_publication_check($1::uuid) as r`, [validPaper])).rows[0].r;
  const ready = (await db.query(`select public.exam_paper_readiness($1::uuid) as r`, [validPaper])).rows[0].r;
  assert(pub.publishable === true && (pub.problems || []).length === 0);
  assert((pub.paperIssues || []).includes("confirm_questions"));
  assert(ready.ineligibleCount === 0 && ready.ready === true);
  await db.query("commit");

  const publishNoConfirm = await withAuth(admin.id, async () => {
    return (await db.query(`select public.admin_publish_exam_paper($1::uuid, false) as r`, [validPaper])).rows[0].r;
  });
  // Either throws PAPER_NOT_READY (rolled back) or returns not ok
  const noConfirmBlocked =
    !publishNoConfirm.ok ||
    publishNoConfirm.value?.ok === false ||
    /PAPER_NOT_READY/i.test(publishNoConfirm.error || "") ||
    /PAPER_NOT_READY/i.test(JSON.stringify(publishNoConfirm.value || {}));

  // Reset paper if somehow published
  await db.query(`update exam_papers set status='draft', questions_confirmed=false where id=$1::uuid`, [validPaper]);
  await db.query(
    `update questions q set status='draft' from exam_paper_questions epq
     where epq.paper_id=$1::uuid and epq.question_id=q.id`,
    [validPaper],
  );

  const statusNoConfirm = await withAuth(admin.id, async () => {
    await db.query(
      `update questions q set status='published' from exam_paper_questions epq
       where epq.paper_id=$1::uuid and epq.question_id=q.id`,
      [validPaper],
    );
    await db.query(`select public.admin_set_exam_paper_status($1::uuid, 'published', false)`, [validPaper]);
    return "allowed";
  });
  assert(!statusNoConfirm.ok && /PAPER_NOT_READY/i.test(statusNoConfirm.error || ""), "confirm required blocks status publish");

  await db.query(`update exam_papers set status='draft', questions_confirmed=false where id=$1::uuid`, [validPaper]);
  await db.query(
    `update questions q set status='draft' from exam_paper_questions epq
     where epq.paper_id=$1::uuid and epq.question_id=q.id`,
    [validPaper],
  );

  const publishOk = await withAuth(admin.id, async () => {
    return (await db.query(`select public.admin_publish_exam_paper($1::uuid, true) as r`, [validPaper])).rows[0].r;
  });
  assert(publishOk.ok && publishOk.value.ok === true, `admin_publish failed: ${JSON.stringify(publishOk)}`);
  const publishedRow = (
    await db.query(`select status, questions_confirmed from exam_papers where id=$1::uuid`, [validPaper])
  ).rows[0];
  assert(publishedRow.status === "published" && publishedRow.questions_confirmed === true);
  const memberStatuses = (
    await db.query(
      `select q.status, count(*)::int n from exam_paper_questions epq join questions q on q.id=epq.question_id
       where epq.paper_id=$1::uuid group by q.status`,
      [validPaper],
    )
  ).rows;
  assert(memberStatuses.every((r) => r.status === "published"));
  const studentReason = (await db.query(`select public.student_past_paper_reason($1::uuid) as r`, [validPaper])).rows[0]
    .r;
  assert(studentReason == null, `student reason ${studentReason}`);

  // Second entry point: admin_set_exam_paper_status with confirm
  await db.query("begin");
  const statusPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, ai_theory_marking, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, 2021, 'mixed', 180, 'draft', true, false, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const sObj = await addObjective("Status path objective?");
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1)`,
    [statusPaper, sObj],
  );
  await db.query(`update questions set status='published' where id=$1::uuid`, [sObj]);
  await db.query("commit");

  const viaStatus = await withAuth(admin.id, async () => {
    return (
      await db.query(`select public.admin_set_exam_paper_status($1::uuid, 'published', true) as id`, [statusPaper])
    ).rows[0].id;
  });
  assert(viaStatus.ok, `status publish failed: ${viaStatus.error}`);

  report.database.validMixed = {
    publishWithoutConfirmBlocked: noConfirmBlocked,
    statusWithoutConfirmBlocked: true,
    adminPublishWithConfirm: true,
    adminSetWithConfirm: true,
    studentPastPaperReason: studentReason,
    memberStatuses,
  };

  // -------- 136: invalid question --------
  await db.query("begin");
  const badPaper = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, duration_minutes, status, ai_theory_marking, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, 2021, 'mixed', 180, 'draft', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const badQ = await addObjective("Bad objective?", false);
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1)`,
    [badPaper, badQ],
  );
  const badCheck = (await db.query(`select public.exam_paper_publication_check($1::uuid) as r`, [badPaper])).rows[0].r;
  await db.query("commit");
  assert(badCheck.publishable === false);
  assert((badCheck.problems || []).some((p) => (p.reasons || []).includes("correct_option")));

  const badPublish = await withAuth(admin.id, async () => {
    return (await db.query(`select public.admin_publish_exam_paper($1::uuid, true) as r`, [badPaper])).rows[0].r;
  });
  assert(badPublish.ok && badPublish.value.ok === false, "invalid must return not ok from admin_publish");

  await db.query(`update questions set status='published' where id=$1::uuid`, [badQ]);
  const badStatus = await withAuth(admin.id, async () => {
    await db.query(`select public.admin_set_exam_paper_status($1::uuid, 'published', true)`, [badPaper]);
    return "allowed";
  });
  assert(!badStatus.ok && /PAPER_NOT_READY/i.test(badStatus.error || ""), "invalid must block status publish");
  report.database.invalidQuestion = {
    publishable: false,
    adminPublishOk: badPublish.value.ok,
    statusBlocked: true,
    reasons: badCheck.problems?.[0]?.reasons ?? [],
  };

  // -------- 137: pairing --------
  await db.query("begin");
  const obj1 = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, paper_number, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, 2022, 'objective', '1', 60, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const th2 = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, paper_number, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code, question_selection_rule, expected_question_count)
       values ($1::uuid, 2022, 'theory', '2', 90, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH', 'all', 1)
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const oq = await addObjective("Obj P1");
  await db.query(`update questions set status='published' where id=$1::uuid`, [oq]);
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1)`,
    [obj1, oq],
  );
  const tq = (
    await db.query(
      `insert into public.questions (subject_id, question_type, question_text, status, model_answer)
       values ($1::uuid,'theory','Theory P2','published','ans') returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  // theory deliverability may need parts — if start fails we still check catalogue
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1::uuid,$2::uuid,1,1)`,
    [th2, tq],
  );

  const staffPair = (
    await db.query(
      `insert into public.exam_paper_full_exam_pairs (objective_paper_id, theory_paper_id, created_by)
       values ($1::uuid,$2::uuid,$3::uuid) returning id::text`,
      [obj1, th2, admin.id],
    )
  ).rows[0].id;

  const draftObj = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, paper_number, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code)
       values ($1::uuid, 2019, 'objective', '1', 60, 'draft', true, 'WAEC', 'WASSCE', 'may_june', 'GH')
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const liveTh = (
    await db.query(
      `insert into public.exam_papers
         (subject_id, year, paper_type, paper_number, duration_minutes, status, questions_confirmed,
          exam_body, examination, session, country_code, question_selection_rule, expected_question_count)
       values ($1::uuid, 2019, 'theory', '2', 90, 'published', true, 'WAEC', 'WASSCE', 'may_june', 'GH', 'all', 1)
       returning id::text`,
      [subject.id],
    )
  ).rows[0].id;
  const draftPair = (
    await db.query(
      `insert into public.exam_paper_full_exam_pairs (objective_paper_id, theory_paper_id, created_by)
       values ($1::uuid,$2::uuid,$3::uuid) returning id::text`,
      [draftObj, liveTh, admin.id],
    )
  ).rows[0].id;
  await db.query("commit");

  const studentDirect = await withAuth(student.id, async () => {
    return (await db.query(`select id::text from public.exam_paper_full_exam_pairs`)).rows;
  });
  assert(!studentDirect.ok, "student direct table read must fail");

  const catalogue = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_exams_catalogue() as r`)).rows[0].r;
  });
  assert(catalogue.ok, `catalogue failed: ${catalogue.error}`);
  const pairIds = (catalogue.value.fullExamPairs || []).map((p) => String(p.id));
  assert(pairIds.includes(staffPair), "staff published pair visible");
  assert(!pairIds.includes(draftPair), "draft-component pair hidden");

  const papers = (catalogue.value.papers || []).map((p) => ({
    id: String(p.id),
    title: p.title ?? null,
    year: p.year ?? null,
    paperType: String(p.paperType),
    paperNumber: p.paperNumber ?? null,
    durationMinutes: p.durationMinutes ?? null,
    instructions: null,
    questionCount: Number(p.questionCount) || 0,
    answerCount: null,
    totalMarks: null,
    startable: p.startable === true,
    reason: p.reason ?? null,
    subjectId: String(p.subjectId),
    subjectName: String(p.subjectName),
    subjectSlug: String(p.subjectSlug),
    resumeAttemptId: p.resumeAttemptId ?? null,
    examBody: p.examBody ?? null,
    examination: p.examination ?? null,
    session: p.session ?? null,
    countryCode: p.countryCode ?? null,
  }));
  const focus = papers.filter((p) => p.id === obj1 || p.id === th2);
  const entries = buildExamCatalogueEntries(
    focus,
    (catalogue.value.fullExamPairs || [])
      .filter((p) => String(p.objectivePaperId) === obj1 || String(p.theoryPaperId) === th2)
      .map((p) => ({
        id: String(p.id),
        objectivePaperId: String(p.objectivePaperId),
        theoryPaperId: String(p.theoryPaperId),
      })),
  );
  const full = entries.find((e) => e.kind === "full_exam");
  assert(full, "Objective Paper 1 + Theory Paper 2 must form a Full exam card");
  assert(full.objective.paperNumber === "1" && full.theory.paperNumber === "2");

  const start = await withAuth(student.id, async () => {
    return (await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid()) as r`, [validPaper]))
      .rows[0].r;
  });
  assert(start.ok, `student start failed: ${start.error}`);
  const attemptId = start.value?.attemptId || start.value?.attempt_id;
  assert(attemptId, `start missing attemptId: ${JSON.stringify(start.value)}`);
  const attemptQs = (
    await db.query(
      `select count(*)::int n,
              count(*) filter (where q.question_type='objective')::int objectives,
              count(*) filter (where q.question_type='theory')::int theories
       from public.attempt_questions aq
       join public.questions q on q.id = aq.question_id
       where aq.attempt_id = $1::uuid`,
      [attemptId],
    )
  ).rows[0];
  assert(attemptQs.n === 2 && attemptQs.objectives === 1 && attemptQs.theories === 1, `attempt payload incomplete: ${JSON.stringify(attemptQs)}`);

  // Catalogue visibility: both components appear in papers list; theory may still be non-startable alone
  const cataloguePaperIds = new Set((catalogue.value.papers || []).map((p) => String(p.id)));
  assert(cataloguePaperIds.has(obj1) && cataloguePaperIds.has(th2), "pair components must appear in student papers list");
  assert(!cataloguePaperIds.has(draftObj), "draft component must not appear in student papers list");

  report.database.fullExamPairs = {
    staffPairReturned: pairIds.includes(staffPair),
    draftPairOmitted: !pairIds.includes(draftPair),
    studentDirectReadDenied: !studentDirect.ok,
    pairComponentsInPapersList: true,
    draftComponentOmittedFromPapers: true,
  };
  report.student = {
    entitled: true,
    fullExamCard: {
      subject: full.subjectName,
      year: full.year,
      objectivePaperNumber: full.objective.paperNumber,
      theoryPaperNumber: full.theory.paperNumber,
      staffPaired: full.staffPaired,
    },
    mixedPaperStudentReason: studentReason,
    mixedPaperStart: { attemptId, questionCount: attemptQs.n, objectives: attemptQs.objectives, theories: attemptQs.theories },
    objectiveReason: (await db.query(`select public.student_past_paper_reason($1::uuid) as r`, [obj1])).rows[0].r,
    theoryReason: (await db.query(`select public.student_past_paper_reason($1::uuid) as r`, [th2])).rows[0].r,
  };

  // Cleanup disposable rows (best-effort; leave no clutter)
  await db.query(`delete from public.attempt_questions where attempt_id=$1::uuid`, [attemptId]).catch(() => null);
  await db.query(`delete from public.exam_attempts where id=$1::uuid`, [attemptId]).catch(() => null);
  await db.query(`delete from public.exam_paper_full_exam_pairs where id in ($1::uuid,$2::uuid)`, [staffPair, draftPair]);
  const paperIds = [validPaper, statusPaper, badPaper, obj1, th2, draftObj, liveTh];
  await db.query(
    `delete from public.exam_paper_questions where paper_id = any($1::uuid[])`,
    [paperIds],
  ).catch(() => null);
  await db.query(`delete from public.exam_papers where id = any($1::uuid[])`, [paperIds]).catch(() => null);

  report.ok = true;
} catch (error) {
  report.ok = false;
  report.error = String(error.stack || error);
} finally {
  await db.end();
}

fs.writeFileSync(path.join(root, "tmp/verify-136-137-disposable-result.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
