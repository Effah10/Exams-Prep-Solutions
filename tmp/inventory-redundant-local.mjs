import pg from "pg";

const client = new pg.Client({
  connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres",
});

await client.connect();

const papers = await client.query(`
  select ep.id, s.name as subject, ep.year, ep.paper_type, ep.paper_number, ep.session, ep.status,
         ep.created_at::date as created, ep.updated_at::date as updated,
         (select count(*)::int from exam_paper_questions q where q.paper_id = ep.id) as qcount
  from exam_papers ep
  left join subjects s on s.id = ep.subject_id
  where s.name in ('Government', 'Economics', 'Integrated Science')
  order by s.name, ep.year desc, ep.paper_type, ep.created_at
`);

const batches = await client.query(`
  select b.id, b.source_filename, b.status, b.created_at, b.exam_paper_id,
         (select count(*)::int from import_batch_items i where i.batch_id = b.id) as items,
         (select count(*)::int from import_batch_items i where i.batch_id = b.id and i.review_state = 'saved') as saved
  from import_batches b
  where b.source_filename ilike '%Government%'
     or b.source_filename ilike '%COMPLETE%'
     or b.source_filename ilike '%WASSCE%'
     or b.source_filename ilike '%Science%'
  order by b.created_at desc
  limit 30
`);

const membershipDupes = await client.query(`
  select paper_id, question_id, count(*)::int as n
  from exam_paper_questions
  group by paper_id, question_id
  having count(*) > 1
  limit 20
`);

const bankDupes = await client.query(`
  select lower(regexp_replace(coalesce(question_text, ''), '\\s+', ' ', 'g')) as stem,
         count(*)::int as n,
         array_agg(id::text) as ids
  from questions
  where subject_id in (select id from subjects where name in ('Government', 'Economics', 'Integrated Science'))
  group by 1
  having count(*) > 1
  order by n desc
  limit 15
`);

console.log(JSON.stringify({ papers: papers.rows, batches: batches.rows, membershipDupes: membershipDupes.rows, bankDupes: bankDupes.rows }, null, 2));
await client.end();
