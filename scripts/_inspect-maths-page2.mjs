#!/usr/bin/env node
/**
 * Read-only: inspect Mathematics Curriculum PDF page 2 text layer.
 * Does not mutate hosted documents or write blank confirmations.
 *
 *   CONFIRM_TUTOR_MATHS_PAGE2_INSPECT=1 node scripts/_inspect-maths-page2.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "bdd729d9-020e-4111-a815-3d6ceaa25458";

if (process.env.CONFIRM_TUTOR_MATHS_PAGE2_INSPECT !== "1") {
  console.error("Refusing to run: set CONFIRM_TUTOR_MATHS_PAGE2_INSPECT=1");
  process.exit(1);
}

function env(name) {
  const file = fs.readFileSync(path.join(root, ".env.local"), "utf8");
  const match = file.match(new RegExp(`^${name}=(.+)$`, "m"));
  if (!match) throw new Error(`Missing ${name}`);
  return match[1].trim().replace(/^"|"$/g, "");
}

const url = env("NEXT_PUBLIC_SUPABASE_URL");
const key = env("SUPABASE_SERVICE_ROLE_KEY");
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: originals, error: originalError } = await supabase
  .from("tutor_knowledge_originals")
  .select("id, range_start, range_end, extraction_notes, curriculum_file_id, filename")
  .eq("source_id", SOURCE)
  .order("range_start", { ascending: true });
if (originalError) throw originalError;

const covering = (originals ?? []).filter((row) => row.range_start != null && row.range_end != null && row.range_start <= 2 && row.range_end >= 2);
const fileId = covering[0]?.curriculum_file_id ?? originals?.[0]?.curriculum_file_id;
if (!fileId) {
  console.log(JSON.stringify({ sourceId: SOURCE, verdict: "no_originals", originals }, null, 2));
  process.exit(0);
}

const { data: file, error: fileError } = await supabase
  .from("tutor_curriculum_files")
  .select("id, filename, page_count, storage_path, content_sha256")
  .eq("id", fileId)
  .maybeSingle();
if (fileError) throw fileError;

let blanks = [];
let blanksTablePresent = true;
{
  const blankQuery = await supabase
    .from("tutor_curriculum_blank_confirmations")
    .select("page, confirmed_at")
    .eq("curriculum_file_id", fileId)
    .eq("page", 2);
  if (blankQuery.error) {
    blanksTablePresent = false;
  } else {
    blanks = blankQuery.data ?? [];
  }
}

const storedNotes = covering.flatMap((row) => row.extraction_notes ?? []);
const hasEmpty2 = storedNotes.includes("empty:2");
const visuallyConfirmed = blanks.length > 0;

const { data: blob, error: downloadError } = await supabase.storage
  .from("tutor-curriculum-originals")
  .download(file.storage_path);
if (downloadError) throw downloadError;
const bytes = new Uint8Array(await blob.arrayBuffer());

const extractMod = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-extract.ts")).href);
// Extract pages 1–2 so an empty page 2 is recorded as empty:2 beside page-1 text.
const extracted = await extractMod.extractTutorPdf(bytes, { pageStart: 1, pageEnd: 2 });

let pageText = "";
let layout = false;
let extractOk = extracted.ok === true;
let extractCode = extracted.ok ? null : extracted.code;
let extractNotes = [];
if (extracted.ok) {
  extractNotes = extracted.notes ?? [];
  const page = extracted.sections?.find((section) => section.pageStart === 2);
  pageText = page?.bodyText ?? "";
  layout = extractNotes.includes("layout");
  if (extractNotes.includes("empty:2")) pageText = "";
} else if (extracted.code === "scanned") {
  pageText = "";
  extractNotes = ["scanned_window"];
}

const trimmed = pageText.trim();
let verdict;
if (visuallyConfirmed) verdict = "visually_confirmed_blank";
else if (trimmed.length > 0) verdict = "has_selectable_text";
else if (hasEmpty2 || extractCode === "scanned" || (extractOk && trimmed.length === 0)) {
  // No selectable text: could be blank sheet OR image/scanned content without a text layer.
  verdict = "no_selectable_text_unresolved";
} else {
  verdict = "inspection_incomplete";
}

console.log(JSON.stringify({
  sourceId: SOURCE,
  curriculumFileId: fileId,
  filename: file.filename,
  pageCount: file.page_count,
  coveringOriginals: covering.map((row) => ({
    id: row.id,
    rangeStart: row.range_start,
    rangeEnd: row.range_end,
    extractionNotes: row.extraction_notes,
  })),
  storedEmpty2: hasEmpty2,
  storedNotes,
  blanksTablePresent,
  visuallyConfirmedBlank: visuallyConfirmed,
  extractOk,
  extractCode,
  extractNotes,
  layout,
  page2TextLength: trimmed.length,
  page2TextPreview: trimmed.slice(0, 240),
  verdict,
  note: "empty:N / no selectable text is not a verified blank. Do not auto-mark blank.",
}, null, 2));
