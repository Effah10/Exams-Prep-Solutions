// Read-only: is migration 019 present on the live project? Uses only the public anon key shipped in
// the production bundle. Anonymous callers cannot execute these functions or read these rows, so the
// response code only reveals whether each object exists. No writes.
const site = process.argv[2] ?? "https://exams-prep-solutions.vercel.app";

const html = await (await fetch(`${site}/login`)).text();
const chunks = [...html.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g)].map((m) => m[1]);
let url = "";
let key = "";
for (const chunk of chunks) {
  const js = await (await fetch(site + chunk)).text();
  url ||= js.match(/https:\/\/[a-z0-9]{20}\.supabase\.co/)?.[0] ?? "";
  for (const jwt of js.matchAll(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g)) {
    const payload = JSON.parse(Buffer.from(jwt[0].split(".")[1], "base64url").toString());
    if (payload.role === "anon") key = jwt[0];
  }
  for (const pk of js.matchAll(/sb_publishable_[\w-]+/g)) key ||= pk[0];
  if (url && key) break;
}
if (!url || !key) throw new Error("Could not find the public Supabase URL/anon key in the bundle");
console.log(`project: ${new URL(url).hostname.split(".")[0]}`);

const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const zero = "00000000-0000-4000-8000-000000000000";

async function describe(res) {
  const text = await res.text();
  let code = "";
  let message = "";
  try {
    const body = JSON.parse(text);
    code = body.code ?? "";
    message = body.message ?? "";
  } catch {
    message = text.slice(0, 80);
  }
  return `${res.status} ${code} ${message}`.trim();
}

const rpc = (name, body) => fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(body) }).then(describe);
const col = (table, column) => fetch(`${url}/rest/v1/${table}?select=${column}&limit=0`, { headers }).then(describe);

console.log("019 student_check_objective_answer:",
  await rpc("student_check_objective_answer", { p_attempt_id: zero, p_attempt_question_id: zero, p_selected_option_id: zero }));
console.log("019 attempt_answers.checked_at:", await col("attempt_answers", "checked_at"));
console.log("control (011) student_save_objective_answer:",
  await rpc("student_save_objective_answer", { p_attempt_id: zero, p_attempt_question_id: zero, p_selected_option_id: zero, p_selection_revision: 0 }));
console.log("control attempt_answers.no_such_column:", await col("attempt_answers", "no_such_column"));
console.log("control no_such_function:", await rpc("no_such_function_xyz", {}));
