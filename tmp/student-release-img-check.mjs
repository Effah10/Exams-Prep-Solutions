import { createClient } from "@supabase/supabase-js";
import { spawnSync } from "node:child_process";

const status = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
const map = Object.fromEntries(
  (status.stdout || "")
    .split(/\r?\n/)
    .filter((line) => line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1).replace(/^"|"$/g, "")];
    }),
);
const api = map.API_URL || "http://127.0.0.1:55430";
const anon = map.ANON_KEY;
const paperId = "92652944-4855-44e5-9fd8-bec355446f9b";

const student = createClient(api, anon, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await student.auth.signInWithPassword({
  email: "sec-student-a@synthetic.test",
  password: "Sec-Student-A-2026!",
});
if (login.error) {
  console.log(JSON.stringify({ login: false, error: login.error.message }));
  process.exit(1);
}

const start = await student.rpc("student_start_past_paper", {
  p_paper_id: paperId,
  p_client_request_id: crypto.randomUUID(),
});
console.log(JSON.stringify({ startError: start.error?.message ?? null, start: start.data }, null, 2));

const attemptId = start.data?.attempt_id || start.data?.attemptId || start.data?.id;
if (!attemptId) process.exit(0);

const session = await student.rpc("student_get_past_paper_attempt", { p_attempt_id: attemptId });
const raw = session.data;
const text = JSON.stringify(raw);
console.log(
  JSON.stringify({
    sessionError: session.error?.message ?? null,
    hasFirstJpg: text.includes("1795521952340"),
    hasBlue: text.includes("1795522810355"),
    hasUnrelated: text.includes("unrelated-figure"),
    hasEpsMarker: text.includes("eps-asset"),
    attemptId,
  }),
);
