import pg from "pg";

const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

await db.query("begin");
try {
  const subject = (
    await db.query(`select id from public.subjects where is_active order by name limit 1`)
  ).rows[0];
  if (!subject) throw new Error("no subject");

  const paper = (
    await db.query(
      `insert into public.exam_papers (subject_id, year, paper_type, duration_minutes, status, ai_theory_marking, questions_confirmed)
       values ($1, 2021, 'mixed', 180, 'draft', true, false)
       returning id`,
      [subject.id],
    )
  ).rows[0];

  const goodObj = (
    await db.query(
      `insert into public.questions (subject_id, question_type, question_text, status)
       values ($1, 'objective', 'Good objective?', 'draft') returning id`,
      [subject.id],
    )
  ).rows[0];
  await db.query(
    `insert into public.question_options (question_id, label, option_text, is_correct, display_order)
     values ($1,'A','One',false,1),($1,'B','Two',true,2)`,
    [goodObj.id],
  );

  const badObj = (
    await db.query(
      `insert into public.questions (subject_id, question_type, question_text, status)
       values ($1, 'objective', 'Bad objective?', 'draft') returning id`,
      [subject.id],
    )
  ).rows[0];
  await db.query(
    `insert into public.question_options (question_id, label, option_text, is_correct, display_order)
     values ($1,'A','One',false,1),($1,'B','Two',false,2)`,
    [badObj.id],
  );

  const theory = (
    await db.query(
      `insert into public.questions (subject_id, question_type, question_text, status, model_answer)
       values ($1, 'theory', 'Explain X', 'draft', 'model') returning id`,
      [subject.id],
    )
  ).rows[0];

  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1,$2,1,1),($1,$3,2,2),($1,$4,3,3)`,
    [paper.id, goodObj.id, badObj.id, theory.id],
  );

  const pub = (await db.query(`select public.exam_paper_publication_check($1::uuid) as v`, [paper.id])).rows[0].v;
  const ready = (await db.query(`select public.exam_paper_readiness($1::uuid) as v`, [paper.id])).rows[0].v;

  console.log(
    JSON.stringify(
      {
        publishable: pub.publishable,
        paperIssues: pub.paperIssues,
        problems: pub.problems,
        readinessReady: ready.ready,
        readinessIssues: ready.issues,
        ineligibleCount: ready.ineligibleCount,
        attention: ready.attentionQuestionIds,
        aligned: ready.ineligibleCount === (pub.problems?.length ?? 0),
      },
      null,
      2,
    ),
  );
} finally {
  await db.query("rollback");
  await db.end();
}
