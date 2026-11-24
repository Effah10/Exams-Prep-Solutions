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
const student = createClient(api, anon, { auth: { persistSession: false, autoRefreshToken: false } });
await student.auth.signInWithPassword({ email: "sec-student-a@synthetic.test", password: "Sec-Student-A-2026!" });
const start = await student.rpc("student_start_past_paper", {
  p_paper_id: "92652944-4855-44e5-9fd8-bec355446f9b",
  p_client_request_id: crypto.randomUUID(),
});
const data = start.data;
const q = data?.questions?.[0]?.question?.questionText || "";
console.log(
  JSON.stringify({
    error: start.error?.message ?? null,
    attemptId: data?.attemptId,
    status: data?.status,
    hasFirst: q.includes("1795521952340"),
    hasBlue: q.includes("1795522810355"),
    hasUnrelated: q.includes("unrelated-figure"),
    hasRawBang: q.includes("!["),
  }),
);
