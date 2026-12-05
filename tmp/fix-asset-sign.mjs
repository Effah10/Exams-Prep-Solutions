import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";

const API = "http://127.0.0.1:55430";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const result = JSON.parse(fs.readFileSync("tmp/verify-q9-separate-import.json", "utf8"));
const service = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: result.admin.email,
  password: result.admin.password,
});
if (login.error) throw login.error;
const authed = createClient(API, ANON, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const path = `${result.separateBatchId}/assets/fd067dcc-29ff-417a-953b-377d3663e8b3.png`;
const listed = await service.storage.from("question-imports").list(result.separateBatchId + "/assets");
console.log("list", listed);
const signedService = await service.storage.from("question-imports").createSignedUrl(path, 60);
console.log("service signed", signedService);
const signedAuthed = await authed.storage.from("question-imports").createSignedUrl(path, 60);
console.log("authed signed", signedAuthed);
