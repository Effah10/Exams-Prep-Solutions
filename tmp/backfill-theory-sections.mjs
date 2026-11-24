import { readFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const API = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:55430";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY required");
if (!/127\.0\.0\.1|localhost/.test(API)) throw new Error(`Refusing non-local ${API}`);

const BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const extracted = extractPaperDocx(buf);
if (extracted.status !== "ok") throw new Error(extracted.reason || extracted.status);
const theory = extracted.result.sections.find((s) => s.kind === "theory");
if (!theory) throw new Error("no theory section");
const byNumber = new Map(theory.extraction.questions.map((q) => [q.sourceNumber, q.section ?? null]));

const sb = createClient(API, KEY, { auth: { persistSession: false } });
const { data: items, error } = await sb
  .from("import_batch_items")
  .select("id, source_number, working, extracted")
  .eq("batch_id", BATCH)
  .eq("item_kind", "theory");
if (error) throw error;

let updated = 0;
for (const item of items ?? []) {
  const section = byNumber.get(item.source_number) ?? null;
  if (!section) continue;
  const working = { ...(item.working ?? {}), section };
  const extractedJson = { ...(item.extracted ?? {}), section };
  const { error: upErr } = await sb
    .from("import_batch_items")
    .update({ working, extracted: extractedJson })
    .eq("id", item.id);
  if (upErr) throw upErr;
  updated += 1;
  console.log("updated", item.source_number, section);
}
console.log("done", updated);
