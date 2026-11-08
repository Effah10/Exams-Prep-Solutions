/**
 * Local Docker demo for migration 080 bulk-import release.
 * No hosted SQL. Seal value is never printed.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const require = createRequire(path.join(root, "package.json"));
const pg = require("pg");

const databaseUrl =
  process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const samplesDir = process.env.TUTOR_SAMPLE_DIR || path.join(
  process.env.USERPROFILE || "",
  "Downloads",
  "AI Tutor Source Documents",
);
const seal = process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() || "";
const EDITOR = "08000000-0000-4000-8000-000000000080";
const MATHS = "22222222-2222-4222-8222-222222222222";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

async function as(client, userId, sql, params = []) {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await client.query("set local role authenticated");
    const out = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows: out.rows, data: out.rows[0] };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function main() {
  if (seal.length < 32) throw new Error("TUTOR_PDF_EXTRACTION_SEAL missing (not printed)");

  const { extractTutorPdf } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-extract.ts")).href);
  const { tutorPdfExtractionSeal } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-seal.ts")).href);
  const { tutorCurriculumExtractionNotes } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/curriculum-commit.ts")).href);

  const socialPath = path.join(samplesDir, "Social-Studies-Section-7_TV.pdf");
  const mathsPath = path.join(samplesDir, "LM-add-maths-section-5-TVersion.pdf");
  const social = readFileSync(socialPath);
  const maths = readFileSync(mathsPath);
  const socialSha = sha256(social);

  console.log(JSON.stringify({
    socialStudies: {
      filename: "Social-Studies-Section-7_TV.pdf",
      bytes: social.byteLength,
      mib: Number((social.byteLength / (1024 * 1024)).toFixed(2)),
      sha256: socialSha,
    },
    mathsPack: {
      filename: "LM-add-maths-section-5-TVersion.pdf",
      bytes: maths.byteLength,
      sha256: sha256(maths),
    },
  }, null, 2));

  check("Social Studies is 15.77 MiB / 16,535,976 bytes", social.byteLength === 16_535_976);
  check("Social Studies hash starts 0e95f95e", socialSha.startsWith("0e95f95e"));

  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const bucket = await db.query(
      `select file_size_limit::int as file_size_limit, public from storage.buckets where id='tutor-curriculum-originals'`,
    );
    check("curriculum bucket allows 20 MB private PDFs", bucket.rows[0]?.file_size_limit === 20_000_000 && bucket.rows[0]?.public === false);

    await db.query("insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing", [EDITOR, "editor080@test.local"]);
    await db.query(
      `insert into public.profiles (id, role, is_active, country_code, full_name)
       values ($1, 'admin', true, 'GH', 'Bulk Import Editor')
       on conflict (id) do update set role='admin', is_active=true`,
      [EDITOR],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view','content.edit','content.publish'], '{}', $1)
       on conflict (user_id) do update
         set status='active',
             permissions=array['content.view','content.edit','content.publish']`,
      [EDITOR],
    );
    // Local DB seal mirror of process env. Value is never selected or logged.
    await db.query("delete from public.tutor_pdf_extraction_seal");
    await db.query("insert into public.tutor_pdf_extraction_seal (secret) values ($1)", [seal]);

    const extracted = await extractTutorPdf(maths);
    check("Maths pack extracts", extracted.ok === true, extracted.ok ? "" : extracted.code);
    if (!extracted.ok) return;

    const sealValue = tutorPdfExtractionSeal(maths, extracted.text, extracted.notes, seal);
    const hex = Buffer.from(maths).toString("hex");

    const first = await as(
      db,
      EDITOR,
      `select public.admin_stage_tutor_pdf_original($1,$2,$3,$4,$5) as row`,
      ["LM-add-maths-section-5-TVersion.pdf", hex, extracted.text.trim(), extracted.notes, sealValue],
    );
    check("first stage succeeds", first.ok, first.error);
    const firstId = first.ok ? first.rows[0].row.originalId : null;

    const second = await as(
      db,
      EDITOR,
      `select public.admin_stage_tutor_pdf_original($1,$2,$3,$4,$5) as row`,
      ["LM-add-maths-section-5-TVersion.pdf", hex, extracted.text.trim(), extracted.notes, sealValue],
    );
    check(
      "lost-response retry reuses same original",
      second.ok && second.rows[0].row.reused === true && second.rows[0].row.originalId === firstId,
      second.error,
    );
    const simultaneous = await Promise.all([
      as(db, EDITOR, `select public.admin_stage_tutor_pdf_original($1,$2,$3,$4,$5) as row`, ["LM-add-maths-section-5-TVersion.pdf", hex, extracted.text.trim(), extracted.notes, sealValue]),
      as(db, EDITOR, `select public.admin_stage_tutor_pdf_original($1,$2,$3,$4,$5) as row`, ["LM-add-maths-section-5-TVersion.pdf", hex, extracted.text.trim(), extracted.notes, sealValue]),
    ]);
    check(
      "simultaneous imports collapse to one original id",
      simultaneous.every((row) => row.ok && row.rows[0].row.originalId === firstId),
      simultaneous.map((row) => row.error).filter(Boolean).join("; "),
    );

    const count = await db.query(
      `select count(*)::int as n from public.tutor_knowledge_originals
       where content_sha256=$1 and curriculum_file_id is null and range_start is null`,
      [sha256(maths)],
    );
    check("identical whole-file upload creates one staged row", count.rows[0].n === 1);

    const kinds = ["syllabus_objective", "teaching_explanation", "exercise", "answer_key", "marking_scheme"];
    const saved = {};
    for (const kind of kinds) {
      const title = `080 ${kind} ${randomUUID().slice(0, 8)}`;
      const sections = JSON.stringify([{ sectionLabel: "Intro", pageStart: 1, pageEnd: 1, bodyText: `Body for ${kind}. Enough text for validation.` }]);
      const draft = await as(
        db,
        EDITOR,
        `select public.admin_save_tutor_knowledge_draft(
          null,'GH','wassce',$1::uuid,'shs','en',$2,$3,'NaCCA','Saved for bulk kind check',null,$4::jsonb,null,false
        ) as row`,
        [MATHS, title, kind, sections],
      );
      check(`save ${kind}`, draft.ok, draft.error);
      if (draft.ok) {
        saved[kind] = draft.rows[0].row;
        const reopen = await db.query(
          `select document_title, resource_kind from public.tutor_knowledge_sources where id=$1`,
          [draft.rows[0].row.sourceId],
        );
        check(`reopen ${kind}`, reopen.rows[0]?.resource_kind === kind && reopen.rows[0]?.document_title === title);
      }
    }

    check("exercise is not teaching_explanation", saved.exercise?.sourceId && saved.teaching_explanation?.sourceId && saved.exercise.sourceId !== saved.teaching_explanation.sourceId);

    // Incomplete extraction approval gate
    const incompleteNotes = tutorCurriculumExtractionNotes({
      extractedNotes: extracted.notes,
      pageStart: 1,
      pageEnd: 10,
      pageCount: 28,
    });
    check("incomplete note recorded", incompleteNotes.some((n) => n.startsWith("incomplete:")));

    const { buildTextPdf } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-fixture.ts")).href);
    const nonce = randomUUID().slice(0, 8);
    const partialBytes = buildTextPdf([
      [{ text: `Partial page one for incomplete approval gate ${nonce}.`, x: 72, y: 720 }],
      [{ text: `Partial page two for incomplete approval gate ${nonce}.`, x: 72, y: 720 }],
    ]);
    const partialExtracted = await extractTutorPdf(partialBytes);
    check("partial fixture extracts", partialExtracted.ok === true, partialExtracted.ok ? "" : partialExtracted.code);
    if (partialExtracted.ok) {
      const notes = tutorCurriculumExtractionNotes({
        extractedNotes: partialExtracted.notes,
        pageStart: 1,
        pageEnd: 1,
        pageCount: 28,
      });
      const partialSeal = tutorPdfExtractionSeal(partialBytes, partialExtracted.text, notes, seal);
      const stagedPartial = await as(
        db,
        EDITOR,
        `select public.admin_stage_tutor_pdf_original($1,$2,$3,$4,$5) as row`,
        [`partial-scope-fixture-${nonce}.pdf`, Buffer.from(partialBytes).toString("hex"), partialExtracted.text.trim(), notes, partialSeal],
      );
      check("stage incomplete-noted original", stagedPartial.ok, stagedPartial.error);
      if (stagedPartial.ok) {
        const partialTitle = `080 partial ${nonce}`;
        const partialSections = JSON.stringify([{ sectionLabel: "Partial", pageStart: 1, pageEnd: 1, bodyText: "Partial extraction body for approval gate." }]);
        const workspace = await as(
          db,
          EDITOR,
          `select public.admin_save_tutor_workspace(
            $1::uuid,$2,$3::uuid,'teaching_explanation','GH','wassce','shs','en','NaCCA',null,null,$4::jsonb,null
          ) as row`,
          [stagedPartial.rows[0].row.originalId, partialTitle, MATHS, partialSections],
        );
        check("workspace save for incomplete original", workspace.ok, workspace.error);
        const converted = await as(
          db,
          EDITOR,
          `select public.admin_convert_tutor_workspace(
            $1::uuid,$2,$3::uuid,'teaching_explanation','GH','wassce','shs','en','NaCCA',null,null,$4::jsonb,$5
          ) as row`,
          [stagedPartial.rows[0].row.originalId, partialTitle, MATHS, partialSections, workspace.ok ? workspace.rows[0].row.contentSha256 : null],
        );
        check("convert incomplete original to draft", converted.ok, converted.error);
        if (converted.ok) {
          const blockedApprove = await as(
            db,
            EDITOR,
            `select public.admin_approve_tutor_knowledge_version($1,$2) as row`,
            [converted.rows[0].row.versionId, converted.rows[0].row.contentSha256],
          );
          check("approve incomplete without acceptance is blocked", !blockedApprove.ok && /TUTOR_INCOMPLETE/.test(blockedApprove.error || ""), blockedApprove.error);

          const accepted = await as(
            db,
            EDITOR,
            `select public.admin_save_tutor_knowledge_draft(
              $1,'GH','wassce',$2::uuid,'shs','en',$3,'teaching_explanation','NaCCA','Partial scope: pages 1-1 of 28 only',null,$4::jsonb,$5,true
            ) as row`,
            [converted.rows[0].row.sourceId, MATHS, partialTitle, partialSections, converted.rows[0].row.contentSha256],
          );
          check("save with accepted partial extraction", accepted.ok, accepted.error);
          if (accepted.ok) {
            const approved = await as(
              db,
              EDITOR,
              `select public.admin_approve_tutor_knowledge_version($1,$2) as row`,
              [accepted.rows[0].row.versionId, accepted.rows[0].row.contentSha256],
            );
            check("approve labelled partial scope succeeds", approved.ok, approved.error);
          }
        }
      }
    }

    // Bulk approve permission: viewer without publish
    const VIEWER = "08000000-0000-4000-8000-000000000081";
    await db.query("insert into auth.users (id, email) values ($1,$2) on conflict (id) do nothing", [VIEWER, "viewer080@test.local"]);
    await db.query(
      `insert into public.profiles (id, role, is_active, country_code, full_name)
       values ($1,'admin',true,'GH','Viewer') on conflict (id) do update set is_active=true`,
      [VIEWER],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1,'sub_admin','active',array['content.view','content.edit'],'{}',$1)
       on conflict (user_id) do update set permissions=array['content.view','content.edit'], status='active'`,
      [VIEWER],
    );
    if (saved.teaching_explanation) {
      // create a fresh draft for permission check
      const title = `080 perm ${randomUUID().slice(0, 8)}`;
      const sections = JSON.stringify([{ sectionLabel: "Perm", pageStart: 1, pageEnd: 1, bodyText: "Permission check body for bulk approve." }]);
      const draft = await as(
        db,
        EDITOR,
        `select public.admin_save_tutor_knowledge_draft(
          null,'GH','wassce',$1::uuid,'shs','en',$2,'teaching_explanation','NaCCA','Permission check',null,$3::jsonb,null,false
        ) as row`,
        [MATHS, title, sections],
      );
      if (draft.ok) {
        const denied = await as(
          db,
          VIEWER,
          `select public.admin_approve_tutor_knowledge_version($1,$2) as row`,
          [draft.rows[0].row.versionId, draft.rows[0].row.contentSha256],
        );
        check("bulk approve requires content.publish", !denied.ok, denied.error);
        const okApprove = await as(
          db,
          EDITOR,
          `select public.admin_approve_tutor_knowledge_version($1,$2) as row`,
          [draft.rows[0].row.versionId, draft.rows[0].row.contentSha256],
        );
        check("publisher can approve with matching revision", okApprove.ok, okApprove.error);
        const stale = await as(
          db,
          EDITOR,
          `select public.admin_approve_tutor_knowledge_version($1,$2) as row`,
          [draft.rows[0].row.versionId, "a".repeat(64)],
        );
        check("stale revision is refused", !stale.ok && /TUTOR_STALE|TUTOR_NOT_FOUND|TUTOR_APPROVED/.test(stale.error || ""), stale.error);
      }
    }

    const revalidate = await as(
      db,
      EDITOR,
      `select public.admin_revalidate_tutor_import_item($1,null,$2) as row`,
      [firstId, sha256(maths)],
    );
    check("revalidate remembered original id", revalidate.ok && revalidate.rows[0].row.ok === true, revalidate.error);

    const foreign = await as(
      db,
      EDITOR,
      `select public.admin_revalidate_tutor_import_item($1,null,null) as row`,
      [randomUUID()],
    );
    check("revalidate rejects unknown id", foreign.ok && foreign.rows[0].row.ok === false);

  } finally {
    await db.end();
  }

  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
