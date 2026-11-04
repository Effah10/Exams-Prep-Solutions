/**
 * Confirm the running process env points at local Supabase and paid providers are off.
 * Does not print secret values. Exits non-zero if hosted or paid config is present.
 *
 * Expects LOCAL_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL already set by the starter.
 */
function present(name) {
  return Boolean((process.env[name] ?? "").trim());
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

const api = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.LOCAL_SUPABASE_URL || "").trim();
const host = hostnameOf(api);
const problems = [];

if (!api) problems.push("NEXT_PUBLIC_SUPABASE_URL / LOCAL_SUPABASE_URL is missing");
if (host && host !== "127.0.0.1" && host !== "localhost") {
  problems.push(`Supabase host is not local (${host})`);
}
if (present("DEEPSEEK_API_KEY")) problems.push("DEEPSEEK_API_KEY is set");
if (present("TAVILY_API_KEY")) problems.push("TAVILY_API_KEY is set");
if (present("RESEND_API_KEY")) problems.push("RESEND_API_KEY is set");
if ((process.env.TUTOR_EXTERNAL_SEARCH || "").trim() === "on") problems.push("TUTOR_EXTERNAL_SEARCH is on");
if ((process.env.TUTOR_EXTERNAL_DEEPSEEK_FALLBACK || "").trim() === "on") {
  problems.push("TUTOR_EXTERNAL_DEEPSEEK_FALLBACK is on");
}
if ((process.env.TUTOR_QUERY_EXPANSION || "").trim() === "on") problems.push("TUTOR_QUERY_EXPANSION is on");

if (problems.length) {
  console.error("Isolation check failed:");
  for (const problem of problems) console.error(` - ${problem}`);
  process.exitCode = 1;
} else {
  console.log(`Isolation OK: local Supabase host=${host || "(unset)"}; paid/outbound keys unset; external search off.`);
}
