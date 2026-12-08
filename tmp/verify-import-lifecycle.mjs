/**
 * Disposable local check: lifecycle SQL agrees for saved-unlinked vs published,
 * and empty answer sheets are not "0/0 saved".
 */
import pg from "pg";

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
});

async function main() {
  await client.connect();
  await client.query("begin");
  try {
    const admin = (
      await client.query(
        `select id from public.profiles where role = 'admin' order by created_at nulls last limit 1`,
      )
    ).rows[0];
    if (!admin) throw new Error("No local admin profile");
    const subject = (
      await client.query(`select id from public.subjects order by name limit 1`)
    ).rows[0];
    if (!subject) throw new Error("No local subject");

    const paper = (
      await client.query(
        `insert into public.exam_papers (subject_id, year, paper_type, title, status, created_by)
         values ($1, 2099, 'objective', 'Lifecycle verify paper', 'draft', $2)
         returning id`,
        [subject.id, admin.id],
      )
    ).rows[0];

    const unlinked = (
      await client.query(
        `insert into public.import_batches
           (created_by, status, source_filename, source_bytes, source_sha256, extracted_at, document_role)
         values ($1, 'completed', 'ss-2024-verify.docx', 100, repeat('a', 64), now(), 'questions')
         returning id`,
        [admin.id],
      )
    ).rows[0];

    for (let i = 1; i <= 2; i += 1) {
      await client.query(
        `insert into public.import_batch_items
           (batch_id, sequence, source_number, extracted, working, review_state, answer_confirmed, warnings, resolved_warnings)
         values ($1, $2, $2, '{}'::jsonb, '{"questionText":"Q","options":[{"label":"A","text":"a"},{"label":"B","text":"b"}],"correctOptionLabel":"A"}'::jsonb,
                 'saved', true, '[]'::jsonb, '[]'::jsonb)`,
        [unlinked.id, i],
      );
    }

    const answers = (
      await client.query(
        `insert into public.import_batches
           (created_by, status, source_filename, source_bytes, source_sha256, extracted_at, document_role, answer_key)
         values ($1, 'completed', 'answers-verify.docx', 50, repeat('b', 64), now(), 'answers',
                 '{"entries":[{"number":1,"label":"A"},{"number":2,"label":"B"}],"conflicts":[],"unmatched":[],"duplicates":[]}'::jsonb)
         returning id`,
        [admin.id],
      )
    ).rows[0];

    const lifeUnlinked = (
      await client.query(`select public.import_batch_lifecycle($1::uuid) as life`, [unlinked.id])
    ).rows[0].life;
    const lifeAnswers = (
      await client.query(`select public.import_batch_lifecycle($1::uuid) as life`, [answers.id])
    ).rows[0].life;

    const qid = (
      await client.query(
        `insert into public.questions (subject_id, question_type, question_text, status, created_by)
         values ($1, 'objective', 'Linked Q', 'draft', $2) returning id`,
        [subject.id, admin.id],
      )
    ).rows[0].id;
    await client.query(
      `update public.import_batch_items set saved_question_id = $1 where batch_id = $2 and sequence = 1`,
      [qid, unlinked.id],
    );
    await client.query(
      `update public.import_batches set exam_paper_id = $1, status = 'completed' where id = $2`,
      [paper.id, unlinked.id],
    );
    await client.query(
      `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
       values ($1, $2, 1, 1)`,
      [paper.id, qid],
    );
    const lifeLinked = (
      await client.query(`select public.import_batch_lifecycle($1::uuid) as life`, [unlinked.id])
    ).rows[0].life;
    await client.query(`update public.exam_papers set status = 'published' where id = $1`, [paper.id]);
    const lifePublished = (
      await client.query(`select public.import_batch_lifecycle($1::uuid) as life`, [unlinked.id])
    ).rows[0].life;

    const page = (
      await client.query(
        `select public.admin_import_workspace_page(false, 'ss-2024-verify', null, null, 'completed', null, 1, 5) as payload`,
      )
    ).rows[0].payload;

    console.log(
      JSON.stringify(
        {
          lifeUnlinkedBeforeLink: lifeUnlinked,
          lifeAnswers,
          lifeLinked,
          lifePublished,
          filteredHasLifecycle: Array.isArray(page?.workspaces)
            ? page.workspaces.some((w) => w.lifecycle && w.batchIds?.includes(unlinked.id))
            : false,
        },
        null,
        2,
      ),
    );

    if (lifeUnlinked !== "saved_unlinked") throw new Error(`expected saved_unlinked got ${lifeUnlinked}`);
    if (lifeAnswers !== "answers_only") throw new Error(`expected answers_only got ${lifeAnswers}`);
    if (lifeLinked !== "saved_linked") throw new Error(`expected saved_linked got ${lifeLinked}`);
    if (lifePublished !== "published") throw new Error(`expected published got ${lifePublished}`);
  } finally {
    await client.query("rollback");
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
