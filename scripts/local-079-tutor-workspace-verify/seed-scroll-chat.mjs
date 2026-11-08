/**
 * Append synthetic turns so the C2.3 scroll screenshot has enough messages.
 * Local DB only; fake answers; no provider call.
 */
import crypto from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55422/postgres" });
const conversationId = process.argv[2] || "86970191-de0d-4c79-b7c9-8a760315f8c6";

await db.connect();
const owner = await db.query(`select student_id from public.student_tutor_conversations where id = $1`, [
  conversationId,
]);
if (owner.rowCount === 0) throw new Error("conversation missing");
const studentId = owner.rows[0].student_id;
const tip = await db.query(
  `select id from public.student_tutor_turns where conversation_id = $1 order by seq desc limit 1`,
  [conversationId],
);
let parent = tip.rows[0]?.id ?? null;
const pairs = [
  ["Why divide both sides?", "Dividing isolates x so each side stays equal."],
  ["Show another example", "For 4x = 20, divide by 4 to get x = 5."],
  ["Explain more simply", "Whatever you do to one side, do to the other."],
  ["What if the number is negative?", "The same rule applies: divide both sides carefully."],
  ["Can you check x = 5 in 2x = 10?", "2 × 5 = 10, so the solution is correct."],
];
for (const [question, answer] of pairs) {
  const userTurn = crypto.randomUUID();
  const assistantTurn = crypto.randomUUID();
  await db.query(`select public.student_tutor_append_turns($1,$2,$3::jsonb)`, [
    studentId,
    conversationId,
    JSON.stringify([
      {
        id: userTurn,
        role: "user",
        questionText: question,
        retrievalQuestion: question,
        subjectId: null,
        parentTurnId: parent,
        runId: null,
        answerText: null,
        citationIds: [],
      },
      {
        id: assistantTurn,
        role: "assistant",
        questionText: question,
        retrievalQuestion: question,
        subjectId: null,
        parentTurnId: userTurn,
        runId: null,
        answerText: answer,
        citationIds: [],
      },
    ]),
  ]);
  parent = assistantTurn;
}
const count = await db.query(
  `select count(*)::int as n from public.student_tutor_turns where conversation_id = $1`,
  [conversationId],
);
console.log(`Seeded conversation ${conversationId} now has ${count.rows[0].n} turns`);
await db.end();
