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
const student = createClient(api, map.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
await student.auth.signInWithPassword({ email: "sec-student-a@synthetic.test", password: "Sec-Student-A-2026!" });
const attemptId = "3ad091e7-4433-4503-940a-2552353ea915";
const open = await student.rpc("student_open_learning_attempt", { p_attempt_id: attemptId });
console.log(
  JSON.stringify(
    {
      error: open.error,
      keys: open.data && typeof open.data === "object" ? Object.keys(open.data) : null,
      status: open.data?.status,
      delivery: open.data?.delivery,
      paperType: open.data?.paper?.paperType,
    },
    null,
    2,
  ),
);
