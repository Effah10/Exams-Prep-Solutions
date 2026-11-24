import pg from "pg";

const BATCH = "8f0ab66c-f17a-4819-97b9-f107f1271283";
const PAPER = "68eba5c4-44ce-4488-b0f4-3d481d4f44bb";

const c = new pg.Client({
  connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres",
});

function preview(text, n = 160) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
}

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\*\*|__|\*|_/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function workingPrompt(working) {
  if (!working || typeof working !== "object") return "";
  const root = String(working.prompt ?? working.questionText ?? "").trim();
  if (root) return root;
  const parts = Array.isArray(working.parts) ? working.parts : [];
  return parts
    .map((p) => String(p?.prompt ?? "").trim())
    .filter(Boolean)
    .join(" | ");
}

function partSignature(working) {
  const parts = [];
  const walk = (nodes, prefix = "") => {
    for (const [i, node] of (Array.isArray(nodes) ? nodes : []).entries()) {
      const key = String(node?.stableKey ?? `${prefix}${i + 1}`);
      parts.push(`${key}:${normalize(node?.prompt ?? "")}`);
      if (Array.isArray(node?.parts) && node.parts.length) walk(node.parts, `${key}.`);
    }
  };
  if (working && typeof working === "object") {
    parts.push(`root:${normalize(working.prompt ?? "")}`);
    walk(working.parts);
  }
  return parts.join("||");
}

await c.connect();

const batch = await c.query(
  `select id, status, exam_paper_id, source_filename from import_batches where id = $1`,
  [BATCH],
);
const sections = await c.query(
  `select id, kind, exam_paper_id, source_label, ordinal from import_batch_sections where batch_id = $1 order by ordinal`,
  [BATCH],
);
const items = await c.query(
  `select id, source_number, section_id, review_state, saved_question_id, linked_question_id,
          duplicate_decision, item_kind, sequence, working, extracted, duplicate_matches,
          warnings, resolved_warnings, updated_at
   from import_batch_items
   where batch_id = $1
   order by source_number nulls last, sequence`,
  [BATCH],
);
const members = await c.query(
  `select epq.source_number, epq.question_id, epq.display_order, epq.section,
          q.question_text, q.status::text as status, q.question_type::text as question_type
   from exam_paper_questions epq
   join questions q on q.id = epq.question_id
   where epq.paper_id = $1
   order by epq.source_number nulls last, epq.display_order`,
  [PAPER],
);

const paper = await c.query(
  `select id, title, status::text, paper_type::text, year, subject_id, expected_question_count
   from exam_papers where id = $1`,
  [PAPER],
);

console.log("=== BATCH ===");
console.log(JSON.stringify(batch.rows, null, 2));
console.log("=== SECTIONS ===");
console.log(JSON.stringify(sections.rows, null, 2));
console.log("=== PAPER ===");
console.log(JSON.stringify(paper.rows, null, 2));

const sectionPaper = new Map(sections.rows.map((s) => [s.id, s.exam_paper_id]));

console.log("=== ITEMS ===");
for (const item of items.rows) {
  const working = item.working;
  const warnings = item.warnings ?? [];
  const resolved = item.resolved_warnings ?? [];
  const blocked = warnings.some(
    (w) =>
      !resolved.includes(w.code) &&
      (w.severity === "error" || w.code === "prompt_answer_scope_mismatch"),
  );
  const sectionPaperId = item.section_id ? sectionPaper.get(item.section_id) ?? null : null;
  const theoryCanSave =
    item.item_kind === "theory" &&
    item.review_state === "approved" &&
    Boolean(sectionPaperId) &&
    !blocked;
  // simplified display: blocked / saved / needs paper / ready (suggestions not fully evaluated here)
  let ui = "needs_review";
  if (item.review_state === "excluded") ui = "skipped";
  else if (blocked) ui = "blocked";
  else if (item.review_state === "saved") ui = "saved";
  else if (!sectionPaperId) ui = "needs_review(no_paper)";
  else ui = "ready(approx; suggestions not fully scored in SQL probe)";

  console.log(
    JSON.stringify(
      {
        id: item.id,
        source_number: item.source_number,
        section_id: item.section_id,
        review_state: item.review_state,
        saved_question_id: item.saved_question_id,
        linked_question_id: item.linked_question_id,
        duplicate_decision: item.duplicate_decision,
        item_kind: item.item_kind,
        dup_count: Array.isArray(item.duplicate_matches) ? item.duplicate_matches.length : 0,
        duplicate_matches: item.duplicate_matches,
        warnings,
        resolved_warnings: resolved,
        section_paper_id: sectionPaperId,
        theory_can_save: theoryCanSave,
        ui_status_approx: ui,
        working_preview: preview(workingPrompt(working)),
        part_sig: partSignature(working).slice(0, 240),
      },
      null,
      2,
    ),
  );
}

console.log("=== PAPER MEMBERS ===");
for (const m of members.rows) {
  console.log(
    JSON.stringify(
      {
        source_number: m.source_number,
        question_id: m.question_id,
        display_order: m.display_order,
        section: m.section,
        status: m.status,
        question_type: m.question_type,
        bank_preview: preview(m.question_text),
      },
      null,
      2,
    ),
  );
}

console.log("=== CONTENT MATCH BY SOURCE NUMBER ===");
const membersByNum = new Map(members.rows.map((m) => [m.source_number, m]));
for (const item of items.rows) {
  const member = membersByNum.get(item.source_number);
  if (!member) {
    console.log(
      JSON.stringify({
        source_number: item.source_number,
        item_id: item.id,
        match: "NO_MEMBERSHIP_FOR_NUMBER",
      }),
    );
    continue;
  }
  const itemPrompt = workingPrompt(item.working);
  const bank = member.question_text ?? "";
  const sameNorm = normalize(itemPrompt) === normalize(bank);
  const itemIncludesBank = normalize(itemPrompt).includes(normalize(bank)) || normalize(bank).includes(normalize(itemPrompt));
  const sameSavedId = item.saved_question_id && item.saved_question_id === member.question_id;
  const sameLinkedId = item.linked_question_id && item.linked_question_id === member.question_id;
  console.log(
    JSON.stringify(
      {
        source_number: item.source_number,
        item_id: item.id,
        paper_question_id: member.question_id,
        same_saved_id: Boolean(sameSavedId),
        same_linked_id: Boolean(sameLinkedId),
        exact_norm_prompt: sameNorm,
        fuzzy_includes: itemIncludesBank && !sameNorm,
        item_preview: preview(itemPrompt, 120),
        bank_preview: preview(bank, 120),
      },
      null,
      2,
    ),
  );
}

// Also compare against bank theory parts if root blank
console.log("=== DEEPER THEORY PART COMPARE ===");
for (const item of items.rows) {
  const member = membersByNum.get(item.source_number);
  if (!member) continue;
  const parts = await c.query(
    `select stable_key, source_label, left(prompt, 120) as prompt, display_order
     from theory_question_parts where question_id = $1 order by display_order`,
    [member.question_id],
  );
  const itemParts = [];
  const walk = (nodes) => {
    for (const n of Array.isArray(nodes) ? nodes : []) {
      itemParts.push({
        stableKey: n.stableKey ?? null,
        sourceLabel: n.sourceLabel ?? null,
        prompt: preview(n.prompt, 120),
      });
      if (n.parts) walk(n.parts);
    }
  };
  walk(item.working?.parts);
  const bankNorm = parts.rows.map((p) => normalize(p.prompt)).join("|");
  const itemNorm = itemParts.map((p) => normalize(p.prompt)).join("|");
  console.log(
    JSON.stringify(
      {
        source_number: item.source_number,
        item_id: item.id,
        paper_question_id: member.question_id,
        root_item: preview(item.working?.prompt, 80),
        root_bank: preview(member.question_text, 80),
        parts_equal_norm: bankNorm === itemNorm && bankNorm.length > 0,
        item_part_count: itemParts.length,
        bank_part_count: parts.rows.length,
        item_parts: itemParts,
        bank_parts: parts.rows,
      },
      null,
      2,
    ),
  );
}

// Live function def check
const fn = await c.query(
  `select pg_get_functiondef('public.admin_save_theory_import_item(uuid,timestamptz)'::regprocedure) as def`,
);
const def = fn.rows[0]?.def ?? "";
console.log("=== RPC EXCEPTION SNIPPET ===");
const idx = def.indexOf("IMPORT_PAPER_LINK_CONFLICT");
console.log(def.slice(Math.max(0, idx - 400), idx + 120));

const commit = await c.query(
  `select pg_get_functiondef('public.admin_commit_theory_import_item(uuid,timestamptz)'::regprocedure) as def`,
);
console.log("=== COMMIT WRAPPER ===");
console.log(commit.rows[0]?.def);

await c.end();
