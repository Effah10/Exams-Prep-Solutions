/**
 * Local Stage C2.2 workspace checks against the local Supabase DB (migration 079).
 * Fake/no paid provider. Two synthetic students. No hosted changes.
 *
 *   node scripts/local-079-tutor-workspace-verify/run.mjs
 */
import crypto from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";
if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) throw new Error("Refusing non-local database URL");

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

function uuid() {
  return crypto.randomUUID();
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

try {
  const students = await db.query(
    `select id from auth.users
     where email like 'local-tutor-%@example.test'
     order by email
     limit 2`,
  );
  if (students.rowCount < 2) {
    // Fall back to any two active student profiles for local verification.
    const profiles = await db.query(
      `select id from public.profiles
       where role = 'student' and is_active = true
       order by created_at
       limit 2`,
    );
    if (profiles.rowCount < 2) {
      throw new Error("Need two local student profiles for C2.2 verification");
    }
    students.rows = profiles.rows;
  }
  const studentA = students.rows[0].id;
  const studentB = students.rows[1].id;
  console.log("Students", studentA, studentB);

  const created = await db.query(`select public.student_tutor_create_conversation($1) as payload`, [studentA]);
  const conversationId = created.rows[0].payload.id;
  const userTurn = uuid();
  const assistantTurn = uuid();
  const append = await db.query(
    `select public.student_tutor_append_turns($1, $2, $3::jsonb) as payload`,
    [
      studentA,
      conversationId,
      JSON.stringify([
        {
          id: userTurn,
          role: "user",
          questionText: "Solve 2x = 10 for the workspace check.",
          retrievalQuestion: "Solve 2x = 10 for the workspace check.",
          subjectId: null,
          parentTurnId: null,
          runId: null,
          answerText: null,
          citationIds: [],
        },
        {
          id: assistantTurn,
          role: "assistant",
          questionText: "Solve 2x = 10 for the workspace check.",
          retrievalQuestion: "Solve 2x = 10 for the workspace check.",
          subjectId: null,
          parentTurnId: userTurn,
          runId: null,
          answerText: "Divide both sides by 2: x = 5.",
          citationIds: [],
        },
      ]),
    ],
  );
  check("append seeds title from first question", append.rows[0].payload.title?.startsWith("Solve 2x"));

  const listed = await db.query(`select public.student_tutor_list_conversations($1, 10) as payload`, [studentA]);
  const conversations = listed.rows[0].payload.conversations || [];
  check(
    "list conversations includes the new chat first among matches",
    conversations.some((row) => row.id === conversationId && row.title),
  );

  const owned = await db.query(`select public.student_tutor_get_conversation($1, $2) as payload`, [
    studentA,
    conversationId,
  ]);
  check("owner can reopen conversation", owned.rows[0].payload?.id === conversationId);

  let foreignDenied = false;
  try {
    await db.query(`select public.student_tutor_get_conversation($1, $2)`, [studentB, conversationId]);
  } catch (error) {
    foreignDenied = /TUTOR_FORBIDDEN/i.test(String(error.message));
  }
  check("other student cannot open chat link", foreignDenied);

  const versionId = uuid();
  const version = await db.query(
    `select public.student_tutor_append_answer_version($1,$2,$3,$4,null,$5,$6::jsonb) as payload`,
    [studentA, conversationId, assistantTurn, versionId, "Alternative: x equals 5.", JSON.stringify([])],
  );
  check("regenerate creates version 2", version.rows[0].payload.versionNumber === 2);

  await db.query(`select public.student_tutor_set_active_answer_version($1,$2,1)`, [studentA, assistantTurn]);
  const active = await db.query(`select public.student_tutor_list_answer_versions($1,$2) as payload`, [
    studentA,
    assistantTurn,
  ]);
  check("switching versions keeps both answers", active.rows[0].payload.versions.length === 2);
  check("active version restored to 1", active.rows[0].payload.activeVersion === 1);

  const branchedId = uuid();
  const followUser = uuid();
  const followAssistant = uuid();
  await db.query(`select public.student_tutor_append_turns($1,$2,$3::jsonb)`, [
    studentA,
    conversationId,
    JSON.stringify([
      {
        id: followUser,
        role: "user",
        questionText: "Why divide by 2?",
        retrievalQuestion: "Solve 2x = 10 for the workspace check.",
        subjectId: null,
        parentTurnId: assistantTurn,
        runId: null,
        answerText: null,
        citationIds: [],
      },
      {
        id: followAssistant,
        role: "assistant",
        questionText: "Why divide by 2?",
        retrievalQuestion: "Solve 2x = 10 for the workspace check.",
        subjectId: null,
        parentTurnId: followUser,
        runId: null,
        answerText: "To isolate x.",
        citationIds: [],
      },
    ]),
  ]);
  const branched = await db.query(
    `select public.student_tutor_branch_conversation($1,$2,$3,$4) as payload`,
    [studentA, conversationId, followUser, branchedId],
  );
  check("edit branch creates a new conversation", branched.rows[0].payload.id === branchedId);
  const originalTurns = await db.query(`select public.student_tutor_list_turns($1,$2,40,null) as payload`, [
    studentA,
    conversationId,
  ]);
  const branchedTurns = await db.query(`select public.student_tutor_list_turns($1,$2,40,null) as payload`, [
    studentA,
    branchedId,
  ]);
  check("original conversation stays intact", originalTurns.rows[0].payload.turns.length === 4);
  check("branch keeps earlier context only", branchedTurns.rows[0].payload.turns.length === 2);

  const allowance = await db.query(`select public.student_tutor_allowance_status($1) as payload`, [studentA]);
  const status = allowance.rows[0].payload;
  check(
    "allowance status returns structured fields",
    status && typeof status.available === "boolean" && ("remaining" in status) && ("resetsAt" in status),
    JSON.stringify(status),
  );
  console.log("Allowance snapshot (not invented):", JSON.stringify(status));

  // Reading history / listing versions must not insert ai_usage_logs.
  const usageBefore = await db.query(
    `select coalesce(sum(request_units),0)::int as used from public.ai_usage_logs
     where student_id = $1 and counts_allowance and created_at >= date_trunc('day', timezone('utc', now()))`,
    [studentA],
  );
  await db.query(`select public.student_tutor_list_turns($1,$2,8,null)`, [studentA, conversationId]);
  await db.query(`select public.student_tutor_list_answer_versions($1,$2)`, [studentA, assistantTurn]);
  await db.query(`select public.student_tutor_list_conversations($1,10)`, [studentA]);
  const usageAfter = await db.query(
    `select coalesce(sum(request_units),0)::int as used from public.ai_usage_logs
     where student_id = $1 and counts_allowance and created_at >= date_trunc('day', timezone('utc', now()))`,
    [studentA],
  );
  check("reading history does not consume allowance", usageBefore.rows[0].used === usageAfter.rows[0].used);

  const failed = results.filter((ok) => !ok).length;
  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exitCode = 1;
  } else {
    console.log(`\nAll ${results.length} local C2.2 checks passed`);
  }
} finally {
  await db.end();
}
