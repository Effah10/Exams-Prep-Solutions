/** Local-only regression for migration 186: unread results on Progress and the Weekly Practice League. */
import assert from "node:assert/strict";
import test from "node:test";
import { actAs, ADMIN_ID, expectError, OTHER_ID, PART_A, PART_B, STUDENT_ID, THEORY, withFixture, type SqlClient } from "./exam-rpc-fixture.ts";

// A Friday, so there are earlier days in the same league week to place attempts on.
const NOW = "2027-06-11T12:00:00Z";
const WEEK = "2027-06-07";

type Attempt = {
  student?: string; paper?: string | null; mode?: "past_paper" | "mock" | "learn"; kind?: "objective" | "theory" | "mixed";
  at?: string; total?: number; answered?: number; correct?: number; seconds?: number; theory?: number | null;
};

async function addAttempt(client: SqlClient, a: Attempt = {}) {
  const { student = STUDENT_ID, mode = "past_paper", kind = "objective", at = NOW, total = 20, seconds = 900, theory = null } = a;
  const paper = a.paper === undefined ? (mode === "past_paper" ? PART_A : null) : a.paper;
  const answered = a.answered ?? total;
  const correct = a.correct ?? Math.min(answered, 15);
  const objective = kind !== "theory";
  const attempt = await client.query(
    `insert into public.exam_attempts(student_id, subject_id, mode, learning_mode, exam_paper_id, status, started_at, submitted_at,
       time_used_seconds, objective_score, maximum_score, percentage, practice_setup)
     select $1, s.id, $2::public.exam_mode, $3, $4::uuid, 'submitted', $5::timestamptz - make_interval(secs => $6::int), $5::timestamptz, $6::int,
       $7::numeric, $8::numeric, $9::numeric, jsonb_build_object('questionType', $10::text, 'feedbackMode', 'end')
     from public.subjects s where s.slug = 'english-language' returning id`,
    [student, mode === "mock" ? "mock" : "practice", mode, paper, at, seconds, objective ? correct : null, total,
      objective ? (100 * correct) / total : null, kind],
  );
  const id = attempt.rows[0]?.id as string;
  if (objective) {
    await client.query(
      `with q as (
         insert into public.attempt_questions(attempt_id, question_id, display_order, question_snapshot)
         select $1, x.id, x.n, jsonb_build_object('questionType', 'objective', 'questionText', 'Q')
         from (select gen_random_uuid() as id, n from generate_series(1, $2::int) n) x
         returning id, display_order)
       insert into public.attempt_answers(attempt_question_id, student_id, is_correct)
       select q.id, $3, case when q.display_order <= $4::int then true when q.display_order <= $5::int then false end from q`,
      [id, total, student, correct, answered],
    );
  }
  if (theory !== null) {
    await client.query(
      `insert into public.theory_assessments(attempt_id, status, awarded_total, maximum_total, percentage, assessed_at, released_automatically)
       values ($1, 'marked', $2, 100, $2, $3, true)`,
      [id, theory, at],
    );
  }
  return id;
}

/** Questions are only frozen text here, so the test does not need a bank of real ones. */
async function seed(run: (client: SqlClient) => Promise<void>, t: { skip: (reason: string) => void }) {
  const result = await withFixture(async (client) => {
    await client.query("alter table public.attempt_questions drop constraint if exists attempt_questions_question_id_fkey");
    await client.query("alter table public.exam_attempts disable trigger user");
    await client.query("alter table public.attempt_questions disable trigger user");
    await run(client);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
}

async function call<T = Record<string, unknown>>(client: SqlClient, sql: string, params: unknown[] = []) {
  return (await client.query(`select ${sql} as payload`, params)).rows[0]?.payload as T;
}

async function points(client: SqlClient, id: string) {
  return (await client.query("select points, reason from public.practice_league_points where attempt_id = $1", [id])).rows[0];
}

async function allPoints(client: SqlClient, ids: string[]) {
  const rows = [];
  for (const id of ids) rows.push(await points(client, id));
  return rows;
}

const sync = (client: SqlClient, students = [STUDENT_ID], now = NOW) => call<number>(client, "public.practice_league_sync($1::uuid[], $2::timestamptz)", [students, now]);

type League = { enabled: boolean; joined: boolean; hasNickname: boolean; todayPoints: number | null;
  rows: { key: string; practice: boolean; nickname: string | null; points: number; position: number; isYou: boolean; change: number | null; countryCode: string }[] };
const league = (client: SqlClient) => call<League>(client, "public.student_practice_league()");

async function enable(client: SqlClient) {
  await client.query("update public.practice_league_settings set enabled = true");
}

async function joinAs(client: SqlClient, id: string, nickname: string) {
  await actAs(client, id);
  await client.query("select public.student_set_ranking_participation(true, $1)", [nickname]);
  await client.query("select public.student_join_practice_league()");
}

test("mark all as read covers every released result, only for the signed-in student, and removes nothing", async (t) => {
  await seed(async (client) => {
    await addAttempt(client);
    const hidden = await addAttempt(client, { paper: PART_B });
    await addAttempt(client, { paper: THEORY, kind: "theory", theory: 60 });
    const waiting = await addAttempt(client, { paper: THEORY, kind: "theory" });
    await addAttempt(client, { mode: "learn" });
    await addAttempt(client, { student: OTHER_ID });
    await actAs(client, STUDENT_ID);
    await client.query("select public.student_set_progress_history_hidden($1, true)", [hidden]);
    assert.equal(await call(client, "public.student_unread_result_count()"), 3);

    type History = { total: number; items: { id: string; hidden: boolean; resultUnread: boolean }[] };
    const view = (name: string, limit = 20, offset = 0) => call<History>(client, "public.student_progress_history_view('all', null, $2, $3, $1)", [name, limit, offset]);
    const unread = await view("unread");
    assert.equal(unread.total, 3, "the Unread view lists exactly what the sidebar counts");
    assert.ok(unread.items.some((item) => item.id === hidden && item.hidden));
    assert.ok(!unread.items.some((item) => item.id === waiting), "a result still being marked is not unread");
    const second = await view("unread", 2, 2);
    assert.deepEqual([second.total, second.items.length], [3, 1]);
    const before = (await view("all")).total;
    assert.equal(await call(client, "public.student_unread_result_count()"), 3, "opening the list does not mark anything as read");

    assert.deepEqual(await call(client, "public.student_mark_all_results_viewed()"), { marked: 3, remaining: 0 });
    assert.deepEqual(await call(client, "public.student_mark_all_results_viewed()"), { marked: 0, remaining: 0 });
    assert.equal((await view("unread")).total, 0);
    assert.equal((await view("all")).total, before, "nothing is hidden or removed");
    assert.equal((await view("hidden")).total, 1);
    await expectError(client, "select public.student_progress_history_view('all', null, 5, 0, 'other')", [], /PROGRESS_BAD_REQUEST/);
    const old = await call<History>(client, "public.student_progress_history('all', null, 5, 0, false)");
    assert.equal(old.total, before, "the previous signature still works");

    await actAs(client, OTHER_ID);
    assert.equal(await call(client, "public.student_unread_result_count()"), 1, "another student's results are untouched");
    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.student_mark_all_results_viewed()", [], /PRACTICE_FORBIDDEN/);
  }, t);
});

test("a full paper reports its objective and theory parts separately", async (t) => {
  await seed(async (client) => {
    const id = await addAttempt(client, { paper: THEORY, kind: "mixed", total: 10, correct: 8, theory: 50 });
    await client.query("insert into public.attempt_questions(attempt_id, question_id, display_order, question_snapshot) values ($1, gen_random_uuid(), 11, '{\"questionType\":\"theory\"}')", [id]);
    await client.query("update public.exam_attempts set section_mode = 'sectioned', active_section = 'done', section_b_expires_at = now(), section_b_closed_at = now() where id = $1", [id]);
    await actAs(client, STUDENT_ID);
    const history = await call<{ items: { percentage: number; questionType: string; theoryPart: unknown }[] }>(client, "public.student_progress_history_view()");
    assert.deepEqual([history.items[0]?.percentage, history.items[0]?.questionType], [80, "objective"]);
    assert.deepEqual(history.items[0]?.theoryPart, { status: "marked", percentage: 50 });
    const summary = await call<{ accuracy: number; unanswered: number; theory: { percentage: number; assessed: number } }>(client, "public.student_progress_summary()");
    assert.equal(summary.accuracy, 80);
    assert.equal(summary.unanswered, 0, "theory questions are not unanswered objective questions");
    assert.deepEqual([summary.theory.assessed, summary.theory.percentage], [1, 50]);
  }, t);
});

test("league points reward real work once and refuse farming", async (t) => {
  await seed(async (client) => {
    const day = (n: number, hour = 9) => `2027-06-${String(7 + n).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`;
    const exam = await addAttempt(client, { at: day(0) });
    const repeat = await addAttempt(client, { at: day(0, 10) });
    const third = await addAttempt(client, { at: day(0, 11) });
    const blank = await addAttempt(client, { paper: PART_B, answered: 0, at: day(1) });
    const few = await addAttempt(client, { paper: PART_B, answered: 3, at: day(1, 10) });
    const rushed = await addAttempt(client, { paper: PART_B, seconds: 20, at: day(1, 11) });
    const guessed = await addAttempt(client, { paper: PART_B, correct: 4, at: day(1, 12) });
    const blankTheory = await addAttempt(client, { paper: THEORY, kind: "theory", theory: 0, at: day(1, 13) });
    const theory = await addAttempt(client, { paper: THEORY, kind: "theory", theory: 70, at: day(1, 14) });
    const unreleased = await addAttempt(client, { paper: THEORY, kind: "theory", at: day(1, 15) });
    const sessions: string[] = [];
    for (let i = 0; i < 4; i += 1) sessions.push(await addAttempt(client, { mode: "learn", total: 10, correct: 8, at: day(2, 8 + i) }));
    const lastWeek = await addAttempt(client, { at: "2027-06-06T23:59:00Z", paper: PART_B });

    await sync(client);
    assert.deepEqual(await points(client, exam), { points: 45, reason: "scored" });
    assert.deepEqual(await points(client, repeat), { points: 22, reason: "repeat" });
    assert.deepEqual(await points(client, third), { points: 0, reason: "repeat" });
    assert.deepEqual(await points(client, blank), { points: 0, reason: "blank" });
    assert.deepEqual(await points(client, few), { points: 0, reason: "too_few_answers" });
    assert.deepEqual(await points(client, rushed), { points: 0, reason: "too_fast" });
    assert.deepEqual(await points(client, guessed), { points: 4, reason: "scored" }, "guessing earns no completion points");
    assert.deepEqual(await points(client, blankTheory), { points: 0, reason: "blank" });
    assert.deepEqual(await points(client, theory), { points: 65, reason: "scored" });
    assert.equal(await points(client, unreleased), undefined, "unreleased theory waits for its mark");
    assert.deepEqual((await allPoints(client, sessions)).map((row) => row?.points), [18, 18, 18, 0]);
    assert.equal(await points(client, lastWeek), undefined);

    const total = async () => (await client.query("select sum(points)::int as n from public.practice_league_points")).rows[0]?.n;
    const first = await total();
    assert.equal(await sync(client), 0, "a second reading processes nothing");
    assert.equal(await total(), first);

    await client.query("insert into public.theory_assessments(attempt_id, status, awarded_total, maximum_total, percentage, assessed_at, released_automatically) values ($1,'marked',50,100,50,$2,true)", [unreleased, NOW]);
    await sync(client);
    assert.deepEqual(await points(client, unreleased), { points: 27, reason: "repeat" }, "counted once, when released");
  }, t);
});

test("one day is worth at most 200 points", async (t) => {
  await seed(async (client) => {
    const ids: string[] = [];
    for (const [i, paper] of [PART_A, PART_B, THEORY].entries()) {
      ids.push(await addAttempt(client, { paper, total: 60, correct: 50, at: `2027-06-09T${10 + i}:00:00Z` }));
    }
    await sync(client);
    assert.deepEqual(await allPoints(client, ids), [
      { points: 80, reason: "scored" }, { points: 80, reason: "scored" }, { points: 40, reason: "daily_limit" }]);
  }, t);
});

test("practice competitors follow the clock alone: repeatable, rising and always within reach", async (t) => {
  await seed(async (client) => {
    const at = (time: string) => call<Record<string, number>>(client,
      "(select jsonb_object_agg(nickname, public.practice_league_competitor_points(id, pace, $1::date, $2::timestamptz)) from public.practice_league_competitors)", [WEEK, time]);
    const monday = await at("2027-06-07T00:00:00Z");
    const friday = await at(NOW);
    assert.ok(Object.values(monday).every((value) => value === 0), "everyone starts the week on zero");
    assert.deepEqual(await at(NOW), friday, "a refresh changes nothing");
    await addAttempt(client, { at: NOW });
    await sync(client);
    assert.deepEqual(await at(NOW), friday, "a student's points do not influence them");
    const sunday = await at("2027-06-13T23:59:59Z");
    assert.ok(Object.entries(sunday).every(([name, value]) => value >= (friday[name] ?? 0)));
    const most = await call<number>(client, `(select max(public.practice_league_competitor_points(c.id, c.pace, w::date, w + interval '7 days'))
      from public.practice_league_competitors c, generate_series('2027-01-04'::timestamptz, '2028-01-03', '7 days') w)`);
    assert.ok(most < 700, `best simulated week is ${most}, half of what the daily limit allows a student`);
  }, t);
});

test("students join by choice, replace competitors, rank above ties and leave when they withdraw", async (t) => {
  await seed(async (client) => {
    await actAs(client, STUDENT_ID);
    assert.deepEqual(await league(client), { enabled: false });
    await expectError(client, "select public.student_join_practice_league()", [], /LEAGUE_DISABLED/);
    await enable(client);
    await expectError(client, "select public.student_join_practice_league()", [], /LEAGUE_NICKNAME_REQUIRED/);
    const preview = await league(client);
    assert.equal(preview.joined, false);
    assert.equal(preview.rows.length, 19);
    assert.ok(preview.rows.every((row) => row.practice));

    await addAttempt(client, { at: new Date(Date.now() - 1000).toISOString(), total: 60, correct: 50 });
    await joinAs(client, STUDENT_ID, "StarOne");
    const mine = await league(client);
    assert.equal(mine.rows.length, 20);
    assert.equal(mine.rows.filter((row) => row.practice).length, 19);
    const me = mine.rows.find((row) => row.isYou);
    assert.deepEqual([me?.nickname, me?.points, me?.practice, me?.countryCode], ["StarOne", 80, false, "GH"]);
    assert.deepEqual(mine.rows.map((row) => row.position), mine.rows.map((_, i) => i + 1));
    assert.ok(!JSON.stringify(mine).includes(STUDENT_ID), "no student id leaves the function");
    assert.ok(!JSON.stringify(mine).includes("Org student"), "no full name leaves the function");

    await joinAs(client, OTHER_ID, "StarTwo");
    const theirs = await league(client);
    assert.equal(theirs.rows.length, 20);
    assert.equal(theirs.rows.filter((row) => row.practice).length, 18, "a second student replaces a competitor");
    assert.equal(theirs.rows.find((row) => row.isYou)?.nickname, "StarTwo");
    assert.equal(theirs.rows.find((row) => row.nickname === "StarOne")?.points, 80);
    const zero = theirs.rows.filter((row) => row.points === 0);
    if (zero.length > 1) assert.equal(zero[0]?.isYou, true, "a student is placed above competitors on equal points");

    await client.query("select public.student_withdraw_rankings()");
    assert.equal((await league(client)).joined, false);
    await client.query("select public.student_set_ranking_participation(true, 'StarTwo')");
    assert.equal((await league(client)).joined, false, "taking part in rankings again does not rejoin the league");
    await actAs(client, STUDENT_ID);
    assert.ok(!(await league(client)).rows.some((row) => row.nickname === "StarTwo"));
    await client.query("select public.student_leave_practice_league()");
    await client.query("select public.student_join_practice_league()");
    assert.equal((await league(client)).rows.find((row) => row.isYou)?.points, 80, "leaving and rejoining resets nothing");
  }, t);
});

test("a full league is capped at thirty students and needs no competitors", async (t) => {
  await seed(async (client) => {
    await enable(client);
    const ids = Array.from({ length: 31 }, (_, i) => `eeeeeeee-5555-4555-8555-${String(i).padStart(12, "0")}`);
    for (const [i, id] of ids.entries()) {
      await client.query("insert into auth.users(id,email,raw_user_meta_data) values ($1::uuid, ($1::uuid)::text || '@example.test', '{\"full_name\":\"League Person\"}')", [id]);
      await client.query("update public.profiles set role = 'student', is_active = true where id = $1", [id]);
      await joinAs(client, id, `Runner${i + 10}`);
      await league(client);
    }
    await actAs(client, ids[0] as string);
    const full = await league(client);
    assert.deepEqual([full.rows.length, full.rows.filter((row) => row.practice).length], [30, 0]);
    await actAs(client, ids[30] as string);
    const next = await league(client);
    assert.deepEqual([next.rows.length, next.rows.filter((row) => row.practice).length], [20, 19]);
  }, t);
});

test("the league never touches examination rankings, progress or accounts", async (t) => {
  await seed(async (client) => {
    await enable(client);
    await addAttempt(client, { at: new Date(Date.now() - 1000).toISOString() });
    await actAs(client, STUDENT_ID);
    const counts = () => call(client, `jsonb_build_object(
      'users', (select count(*) from auth.users), 'attempts', (select count(*) from public.exam_attempts),
      'entries', (select count(*) from public.ranking_entries), 'payments', (select count(*) from public.payments))`);
    const before = [await counts(), await call(client, "public.student_progress_summary()")];
    await joinAs(client, STUDENT_ID, "StarOne");
    await league(client);
    assert.deepEqual([await counts(), await call(client, "public.student_progress_summary()")], before);
    const names = (await client.query("select nickname from public.practice_league_competitors")).rows.map((row) => row.nickname as string);
    const rankings = JSON.stringify(await call(client, "public.student_ranking_summary()"));
    assert.ok(names.length >= 20 && names.every((name) => !rankings.includes(name)));
  }, t);
});

test("only ranking moderators manage the league, with an audit record", async (t) => {
  await seed(async (client) => {
    await actAs(client, STUDENT_ID);
    for (const sql of ["public.admin_practice_league_overview()", "public.admin_save_practice_league(true, 20, 19, now())",
      "public.admin_set_practice_competitor(gen_random_uuid(), false)", `public.admin_set_practice_league_member('${STUDENT_ID}', true, 'A clear reason')`]) {
      await expectError(client, `select ${sql}`, [], /RANKING_FORBIDDEN/);
    }
    const closed = await client.query(`select
      bool_or(has_table_privilege(r, t, p)) as open from unnest(array['anon','authenticated']) r,
      unnest(array['public.practice_league_settings','public.practice_league_competitors','public.practice_league_members','public.practice_league_placements','public.practice_league_points']) t,
      unnest(array['SELECT','INSERT','UPDATE','DELETE']) p`);
    assert.equal(closed.rows[0]?.open, false);
    const callable = await client.query(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'practice_league_%' and has_function_privilege('authenticated', p.oid, 'execute')
        or (p.proname like '%practice_league%' or p.proname in ('student_mark_all_results_viewed', 'student_progress_history_view')) and has_function_privilege('anon', p.oid, 'execute'))`);
    assert.deepEqual(callable.rows, []);

    await actAs(client, ADMIN_ID);
    const save = async (enabled: boolean, target: number) => {
      const current = await call<{ updatedAt: string }>(client, "public.admin_practice_league_overview()");
      return client.query("select public.admin_save_practice_league($1, $2, 19, $3::timestamptz)", [enabled, target, current.updatedAt]);
    };
    await save(true, 20);
    await expectError(client, "select public.admin_save_practice_league(true, 20, 19, now() - interval '1 day')", [], /LEAGUE_CONFLICT/);
    await expectError(client, "select public.admin_save_practice_league(true, 500, 19, now())", [], /LEAGUE_BAD_REQUEST/);
    await joinAs(client, STUDENT_ID, "StarOne");
    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_set_practice_league_member($1, true, 'no')", [STUDENT_ID], /RANKING_REASON_REQUIRED/);
    await client.query("select public.admin_set_practice_league_member($1, true, 'Unsuitable nickname')", [STUDENT_ID]);
    const overview = await call<{ members: { studentId: string; removed: boolean }[]; competitors: { id: string }[] }>(client, "public.admin_practice_league_overview()");
    assert.deepEqual(overview.members.map((m) => [m.studentId, m.removed]), [[STUDENT_ID, true]]);
    await client.query("select public.admin_set_practice_competitor($1, false)", [overview.competitors[0]?.id]);
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.student_join_practice_league()", [], /LEAGUE_REMOVED/);
    assert.equal((await league(client)).joined, false);
    const audit = await client.query("select action from public.admin_audit_logs where admin_id = $1 and action like '%practice%' order by created_at, action", [ADMIN_ID]);
    assert.deepEqual(audit.rows.map((row) => row.action).sort(), ["remove_practice_league_member", "save_practice_league", "set_practice_competitor"]);
  }, t);
});
