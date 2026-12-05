import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const result = JSON.parse(fs.readFileSync("tmp/verify-q9-separate-import.json", "utf8"));
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const q = await db.query(
  `select id::text, question_text, explanation, status from questions where id = $1`,
  [result.savedQuestionId],
);
const opts = await db.query(
  `select option_label, option_text, is_correct from question_options where question_id = $1 order by display_order`,
  [result.savedQuestionId],
);
const item = await db.query(
  `select review_state, saved_question_id::text, working->>'explanation' as working_explanation
   from import_batch_items where id = $1`,
  [result.q9ItemId],
);
const out = {
  reloaded: q.rows[0],
  options: opts.rows,
  importItem: item.rows[0],
  fractionsInOrder:
    q.rows[0].explanation.includes("(m)/(M)") &&
    q.rows[0].explanation.includes("(14.6g)/(36.5g/mol)") &&
    q.rows[0].explanation.indexOf("(m)/(M)") < q.rows[0].explanation.indexOf("(14.6g)/(36.5g/mol)"),
  optionOrdinary: opts.rows[0].option_text === "0.4 mol",
  calcNotInPrompt: !/\(m\)\/\(M\)|14\.6g\)\/\(36\.5/.test(q.rows[0].question_text),
};
fs.writeFileSync("tmp/verify-q9-reload-check.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await db.end();
