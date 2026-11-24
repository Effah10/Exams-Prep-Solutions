import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import { extractPaperDocx, recoverDocxAssets } from "../src/lib/import/docx/index.ts";

const API = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:55430";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY required");
if (!/127\.0\.0\.1|localhost/.test(API)) throw new Error(`Refusing non-local ${API}`);

const BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const sb = createClient(API, KEY, { auth: { persistSession: false } });

const { data: batch, error: batchErr } = await sb.from("import_batches").select("id, storage_path").eq("id", BATCH).single();
if (batchErr) throw batchErr;

let bytes;
if (batch.storage_path) {
  const { data, error } = await sb.storage.from("question-imports").download(batch.storage_path);
  bytes = error ? readFileSync("tmp/COMPLETE-2025-local.docx") : new Uint8Array(await data.arrayBuffer());
} else {
  bytes = readFileSync("tmp/COMPLETE-2025-local.docx");
}

const paper = extractPaperDocx(bytes);
const recovered = recoverDocxAssets(bytes);
if (paper.status !== "ok") throw new Error(paper.status);
if (recovered.status !== "ok") throw new Error(recovered.status);

const byNumber = new Map();
for (const section of paper.result.sections) {
  if (section.kind !== "objective") continue;
  for (const q of section.extraction.questions) {
    if (q.sourceNumber != null) byNumber.set(q.sourceNumber, q);
  }
}
const bytesByKey = new Map(recovered.assets.map((a) => [a.key, a]));

const { data: items, error: itemsErr } = await sb
  .from("import_batch_items")
  .select("id, source_number, working, warnings, resolved_warnings")
  .eq("batch_id", BATCH)
  .eq("item_kind", "objective");
if (itemsErr) throw itemsErr;

const patches = [];
for (const item of items ?? []) {
  const extracted = byNumber.get(item.source_number);
  if (!extracted) continue;
  const needsBridge = extracted.questionText.includes("Use the diagram below to answer question");
  const hasAssets = extracted.assets.some((a) => a.recoverable);
  const hasBridgeInWorking = /Use the diagram below to answer question/i.test(item.working?.explanation ?? "");
  if (!needsBridge && !hasAssets && !hasBridgeInWorking) continue;

  const assets = [];
  for (const asset of extracted.assets.filter((a) => a.recoverable)) {
    const blob = bytesByKey.get(asset.key);
    if (!blob) continue;
    const ext = asset.mime === "image/png" ? "png" : asset.mime === "image/jpeg" ? "jpg" : "bin";
    const safeId = asset.key.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
    const objectPath = `${BATCH}/assets/${item.id}/${safeId}.${ext}`;
    const { error: upErr } = await sb.storage.from("question-imports").upload(objectPath, blob.bytes, {
      contentType: asset.mime,
      upsert: true,
    });
    if (upErr) throw upErr;
    assets.push({
      id: asset.key,
      paragraph: asset.paragraph,
      role: asset.role,
      alt: asset.alt,
      mime: asset.mime,
      sourcePath: asset.path,
      storagePath: objectPath,
      recovered: true,
    });
  }

  const markers = (list, roles) =>
    list.filter((a) => roles.includes(a.role) && a.storagePath).map((a) => `![${a.alt || "Figure"}](eps-asset:${a.storagePath})`);
  const stripMarkers = (text) =>
    String(text || "")
      .split(/\n+/)
      .filter((line) => !/^!\[[^\]]*\]\(eps-asset:[^)]+\)$/.test(line.trim()))
      .join("\n\n")
      .trim();
  const stripBridge = (text) =>
    String(text || "")
      .split(/\n+/)
      .filter((line) => !/Use the diagram below to answer question\s+\d+/i.test(line.trim()))
      .join("\n\n")
      .trim();

  let questionText = item.working?.questionText ?? "";
  if (needsBridge && !questionText.includes("Use the diagram below to answer question")) {
    questionText = extracted.questionText;
  }
  questionText = [stripMarkers(questionText), ...markers(assets, ["question", "shared"])].filter(Boolean).join("\n\n");

  let explanation = stripBridge(item.working?.explanation ?? extracted.explanation ?? "");
  explanation = [stripMarkers(explanation), ...markers(assets, ["explanation"])].filter(Boolean).join("\n\n") || null;

  const recoveredParas = new Set(assets.map((a) => a.paragraph));
  // Paragraphs claimed by another question's recovered assets (e.g. diagram bridge) must leave this item.
  for (const other of byNumber.values()) {
    if (other.sourceNumber === item.source_number) continue;
    for (const asset of other.assets ?? []) {
      if (asset.recoverable) recoveredParas.add(asset.paragraph);
    }
  }
  const warnings = (item.warnings ?? []).filter((w) => {
    if (w.code !== "unsupported_content") return true;
    const paras = w.paragraphs ?? [];
    if (!paras.length) return true;
    return !paras.every((p) => recoveredParas.has(p));
  });

  const working = {
    ...item.working,
    questionText,
    explanation,
    assets: assets.length ? assets : item.working?.assets ?? [],
  };
  patches.push({ id: item.id, source_number: item.source_number, working, warnings });
  console.log("patch", item.source_number, "assets", assets.length, "warn", warnings.filter((w) => w.code === "unsupported_content").length);
}

mkdirSync("tmp", { recursive: true });
writeFileSync("tmp/complete-asset-patches.json", JSON.stringify(patches, null, 2));
console.log("wrote", patches.length, "patches");
