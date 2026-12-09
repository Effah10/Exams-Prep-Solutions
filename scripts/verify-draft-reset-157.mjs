#!/usr/bin/env node
/**
 * Disposable local verification for migrations 157–159: content.delete + draft reset safety.
 * Uses @supabase/supabase-js (service role + authenticated RPC).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { Client: PgClient } = createRequire(join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
loadEnvFile(join(root, ".env.local"));
applySupabaseStatusEnv();

const password = "Local!DraftReset-157";
const token = randomUUID().slice(0, 8);
const results = [];

const url = env("NEXT_PUBLIC_SUPABASE_URL", () => process.env.API_URL);
const anonKey = env("NEXT_PUBLIC_SUPABASE_ANON_KEY", () => process.env.ANON_KEY);
const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY", () => process.env.SERVICE_ROLE_KEY);

const service = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const dbUrl = process.env.DB_URL;
if (!dbUrl) throw new Error("DB_URL missing from supabase status");
const pg = new PgClient({ connectionString: dbUrl });
await pg.connect();
await pg.query(`select set_config('eps.import_item_internal', '1', false)`);

await main().catch(async (err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : err);
  process.exitCode = 1;
  await pg.end().catch(() => {});
});

async function main() {
  const registryOk = await service.rpc("admin_permission_keys");
  record(
    "migration_registry_content_delete",
    !registryOk.error && registryOk.data?.includes("content.delete"),
    registryOk.error?.message ?? String(registryOk.data?.includes("content.delete")),
  );

  const users = await seedStaff();
  const subjectId = await ensureIntegratedScience();
  const bankDraftQ = await insertQuestion(subjectId, "Shared bank draft stem", "draft");
  const bankPublishedQ = await insertQuestion(subjectId, "Shared bank published stem", "published");

  const may = await seedPaperWithImport(users.B.id, subjectId, {
    session: "may_june",
    title: `Integrated Science May ${token}`,
    paperNumber: `m${token}`,
    storagePath: `imports/verify-${token}/may.docx`,
    items: [
      { sourceNumber: 1, kind: "new", questionId: await insertQuestion(subjectId, "May exclusive draft", "draft") },
      { sourceNumber: 2, kind: "link", questionId: bankDraftQ },
    ],
  });

  const nov = await seedPaperWithImport(users.B.id, subjectId, {
    session: "nov_dec",
    title: `Integrated Science Nov ${token}`,
    paperNumber: `n${token}`,
    storagePath: `imports/verify-${token}/nov.docx`,
    items: [
      { sourceNumber: 1, kind: "new", questionId: await insertQuestion(subjectId, "Nov exclusive draft", "draft") },
      { sourceNumber: 2, kind: "link", questionId: bankDraftQ },
    ],
  });

  const clientA = await authedClient(users.A.email);
  const clientB = await authedClient(users.B.email);
  const clientC = await authedClient(users.C.email);

  // (a) Super admin deletes Nov/Dec paper; May unchanged.
  {
    const preview = await rpcPreview(clientA, "paper", { paperId: nov.paperId });
    const okPreview = !preview.error && !preview.data?.block;
    record("a_preview_nov_paper", okPreview, preview.error?.message ?? preview.data?.block ?? "ok");
    let confirm = { data: null, error: { message: "skipped" } };
    if (okPreview) {
      confirm = await rpcConfirm(clientA, "paper", { paperId: nov.paperId }, preview.data.expected);
    }
    record(
      "a_confirm_nov_paper",
      !confirm.error && confirm.data?.ok === true,
      confirm.error?.message ?? JSON.stringify(confirm.data),
    );
    const mayPaper = await countRows("exam_papers", "id", may.paperId);
    const mayBatch = await countRows("import_batches", "id", may.batchId);
    record("a_may_paper_unchanged", mayPaper === 1, `paper rows ${mayPaper}`);
    record("a_may_import_unchanged", mayBatch === 1, `batch rows ${mayBatch}`);
    record("a_nov_paper_removed", (await countRows("exam_papers", "id", nov.paperId)) === 0, "nov paper gone");
  }

  // (b) Re-create Nov/Dec; source numbers free.
  {
    const nov2 = await seedPaperWithImport(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Integrated Science Nov recreate ${token}`,
      paperNumber: `n2${token}`,
      storagePath: null,
      items: [
        { sourceNumber: 1, kind: "new", questionId: await insertQuestion(subjectId, "Nov2 q1", "draft") },
        { sourceNumber: 2, kind: "new", questionId: await insertQuestion(subjectId, "Nov2 q2", "draft") },
      ],
    });
    const memberships = await service
      .from("exam_paper_questions")
      .select("source_number")
      .eq("paper_id", nov2.paperId)
      .order("source_number");
    const nums = (memberships.data ?? []).map((r) => r.source_number);
    record(
      "b_source_numbers_free",
      nums.length === 2 && nums[0] === 1 && nums[1] === 2,
      `memberships source_number=${nums.join(",")}`,
    );
    const orphanItems = await service
      .from("import_batch_items")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", nov.batchId);
    record("b_no_leftover_nov_import_items", (orphanItems.count ?? 0) === 0, `old batch items ${orphanItems.count ?? 0}`);
    await rpcPaperDelete(clientB, nov2.paperId);
  }

  // (c) Multi-import: delete one import; sibling + paper remain.
  {
    const paperId = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Multi import ${token}`,
      paperNumber: `mi${token}`,
    });
    const batchA = await insertBatch(users.B.id, paperId, `${token}-a.docx`, null);
    const batchB = await insertBatch(users.B.id, paperId, `${token}-b.docx`, null);
    const multiA = await insertQuestion(subjectId, "Multi A", "draft");
    const multiB = await insertQuestion(subjectId, "Multi B", "draft");
    await insertItem(batchA, 1, { kind: "new", questionId: multiA });
    await insertItem(batchB, 1, { kind: "new", questionId: multiB });
    await addPaperMembership(paperId, multiA, 1);
    await addPaperMembership(paperId, multiB, 2);

    const preview = await rpcPreview(clientB, "import", { batchId: batchA });
    const confirm = await rpcConfirm(clientB, "import", { batchId: batchA }, preview.data.expected);
    record("c_delete_one_import", !confirm.error && confirm.data?.ok, confirm.error?.message ?? "ok");
    record("c_sibling_import_remains", (await countRows("import_batches", "id", batchB)) === 1, "batch B");
    record("c_paper_remains", (await countRows("exam_papers", "id", paperId)) === 1, "paper");
    await rpcPaperDelete(clientB, paperId);
  }

  // (d) Empty draft paper delete via paper mode.
  {
    const emptyId = await insertPaper(users.B.id, subjectId, {
      session: null,
      title: `Empty draft ${token}`,
      paperNumber: `e${token}`,
    });
    const del = await rpcPaperDelete(clientB, emptyId);
    record("d_empty_paper_delete", del.ok, del.detail);
  }

  // (e) Abandoned (archived) import — import mode draft reset.
  {
    const abandonedId = await insertBatch(users.B.id, null, `${token}-abandoned.docx`, `imports/verify-${token}/abandoned.docx`, "abandoned");
    await insertItem(abandonedId, 1, {
      kind: "new",
      questionId: await insertQuestion(subjectId, "Abandoned only", "draft"),
    });
    const preview = await rpcPreview(clientB, "import", { batchId: abandonedId });
    const confirm = await rpcConfirm(clientB, "import", { batchId: abandonedId }, preview.data.expected);
    record("e_abandoned_import_delete", !confirm.error && confirm.data?.ok, confirm.error?.message ?? "ok");
    record("e_abandoned_batch_gone", (await countRows("import_batches", "id", abandonedId)) === 0, "batch removed");
  }

  // (f) Published paper → withdraw_first; draft → delete; linked published question kept.
  let pubPaper;
  {
    pubPaper = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Published withdraw ${token}`,
      paperNumber: `pub${token}`,
      status: "published",
    });
    const exclusive = await insertQuestion(subjectId, "Pub paper exclusive", "draft");
    const batchId = await insertBatch(users.B.id, pubPaper, `${token}-pub.docx`, null);
    await insertItem(batchId, 1, { kind: "new", questionId: exclusive });
    await insertItem(batchId, 2, { kind: "link", questionId: bankPublishedQ });
    await addPaperMembership(pubPaper, exclusive, 1);
    await addPaperMembership(pubPaper, bankPublishedQ, 2);

    const blocked = await rpcPreview(clientB, "paper", { paperId: pubPaper });
    record(
      "f_published_preview_withdraw_first",
      blocked.data?.block === "withdraw_first",
      blocked.data?.block ?? blocked.error?.message ?? "missing block",
    );

    await service.from("exam_papers").update({ status: "draft" }).eq("id", pubPaper);

    const clientB2 = await authedClient(users.B.email);
    const preview = await rpcPreview(clientB2, "paper", { paperId: pubPaper });
    const confirm = await rpcConfirm(clientB2, "paper", { paperId: pubPaper }, preview.data.expected);
    record("f_draft_delete_succeeds", !confirm.error && confirm.data?.ok, confirm.error?.message ?? "ok");
    record(
      "f_linked_published_question_kept",
      (await countRows("questions", "id", bankPublishedQ)) === 1,
      "shared published question",
    );
  }

  // (g) Permissions: C denied; B allowed; revoke delete from B.
  {
    const probePaper = await insertPaper(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Perm probe ${token}`,
      paperNumber: `p${token}`,
    });
    const probeBatch = await insertBatch(users.B.id, probePaper, `${token}-perm.docx`, null);
    const permQ = await insertQuestion(subjectId, "Perm q", "draft");
    await insertItem(probeBatch, 1, { kind: "new", questionId: permQ });
    await addPaperMembership(probePaper, permQ, 1);

    const cPreview = await rpcPreview(clientC, "import", { batchId: probeBatch });
    const cConfirm = await rpcConfirm(clientC, "import", { batchId: probeBatch }, { mode: "import", batchIds: [], paperId: null });
    record("g_c_preview_denied", cPreview.error?.code === "42501", cPreview.error?.code ?? "no error");
    record("g_c_confirm_denied", cConfirm.error?.code === "42501", cConfirm.error?.code ?? "no error");

    const bPreview = await rpcPreview(clientB, "import", { batchId: probeBatch });
    record("g_b_preview_allowed", !bPreview.error, bPreview.error?.message ?? "ok");

    await service
      .from("admin_memberships")
      .update({ permissions: ["content.view", "content.edit", "team.manage"] })
      .eq("user_id", users.B.id);

    const clientBRevoked = await authedClient(users.B.email);
    const denied = await rpcConfirm(clientBRevoked, "import", { batchId: probeBatch }, bPreview.data.expected);
    record("g_b_confirm_denied_after_revoke", denied.error?.code === "42501", denied.error?.code ?? JSON.stringify(denied.data));

    await service
      .from("admin_memberships")
      .update({ permissions: ["content.view", "content.edit", "content.delete", "team.manage"] })
      .eq("user_id", users.B.id);
    await rpcImportDelete(await authedClient(users.B.email), probeBatch);
  }

  // (h) Delegation: sub_admin cannot receive content.delete when manager delegable excludes it.
  {
    const subId = users.D.id;
    const bClient = await authedClient(users.B.email);
    const mem = await service.from("admin_memberships").select("updated_at").eq("user_id", subId).single();
    const grant = await bClient.rpc("admin_update_member_access", {
      p_user_id: subId,
      p_permissions: ["content.view", "content.edit", "content.delete"],
      p_delegable: [],
      p_expected_updated_at: mem.data.updated_at,
    });
    record(
      "h_sub_admin_content_delete_blocked",
      grant.error?.message?.includes("exceeds_delegation"),
      grant.error?.message ?? "unexpected grant",
    );
    const problem = await service.rpc("admin_permissions_problem", {
      p_permissions: ["content.view", "content.edit", "content.delete"],
      p_level: "sub_admin",
    });
    record(
      "h_permissions_problem_dependencies_ok",
      problem.data === null,
      problem.data ?? problem.error?.message ?? "ok",
    );
  }

  // (i) Concurrent/idempotent: second confirm → alreadyDeleted (import mode).
  {
    const paperId = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Idempotent ${token}`,
      paperNumber: `id${token}`,
    });
    const batchId = await insertBatch(users.B.id, paperId, `${token}-idem.docx`, null);
    const idemQ = await insertQuestion(subjectId, "Idem", "draft");
    await insertItem(batchId, 1, { kind: "new", questionId: idemQ });
    await addPaperMembership(paperId, idemQ, 1);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "import", { batchId });
    const first = await rpcConfirm(b, "import", { batchId }, preview.data.expected);
    const second = await rpcConfirm(b, "import", { batchId }, preview.data.expected);
    record("i_first_confirm_ok", !first.error && first.data?.ok, first.error?.message ?? "ok");
    record(
      "i_second_confirm_idempotent",
      !second.error && (second.data?.alreadyDeleted === true || second.data?.ok === true),
      JSON.stringify(second.data),
    );
    await service.from("exam_papers").delete().eq("id", paperId);
  }

  // (j) Storage cleanup queue: enqueue on confirm; fail then clear.
  {
    const storagePath = `imports/verify-${token}/storage-j.docx`;
    const paperId = await insertPaper(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Storage queue ${token}`,
      paperNumber: `st${token}`,
    });
    const batchId = await insertBatch(users.B.id, paperId, `${token}-storage.docx`, storagePath);
    const storageQ = await insertQuestion(subjectId, "Storage item", "draft");
    await insertItem(batchId, 1, { kind: "new", questionId: storageQ });
    await addPaperMembership(paperId, storageQ, 1);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "import", { batchId });
    const confirm = await rpcConfirm(b, "import", { batchId }, preview.data.expected);
    const paths = confirm.data?.storagePaths ?? [];
    const queued = await service.from("import_storage_cleanup").select("object_path").eq("object_path", storagePath);
    record(
      "j_storage_enqueued",
      paths.includes(storagePath) && (queued.data?.length ?? 0) === 1,
      `paths=${JSON.stringify(paths)} queue=${queued.data?.length ?? 0}`,
    );
    const fail = await b.rpc("admin_fail_import_storage_cleanup", {
      p_path: storagePath,
      p_error: "simulated_failure",
    });
    const cleared = await b.rpc("admin_clear_import_storage_cleanup", { p_paths: [storagePath] });
    const after = await service.from("import_storage_cleanup").select("id").eq("object_path", storagePath);
    record("j_fail_then_clear", !fail.error && !cleared.error && (after.data?.length ?? 0) === 0, fail.error?.message ?? "ok");
    await service.from("exam_papers").delete().eq("id", paperId);
  }

  // (k) 159 — owned published question (non-linked): keep published_owned, block until withdrawn
  {
    const draftPaper = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Owned pub q ${token}`,
      paperNumber: `op${token}`,
    });
    const ownedPublished = await insertQuestion(subjectId, "Owned published exclusive", "published");
    const batchId = await insertBatch(users.B.id, draftPaper, `${token}-owned-pub.docx`, null);
    await insertItem(batchId, 1, { kind: "new", questionId: ownedPublished });
    await addPaperMembership(draftPaper, ownedPublished, 1);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "import", { batchId });
    const keepRows = preview.data?.questionsToKeep ?? [];
    const keepReason = keepRows.find((r) => r.questionId === ownedPublished)?.reason;
    record(
      "k_owned_published_keep_reason",
      keepReason === "published_owned",
      keepReason ?? preview.data?.block ?? preview.error?.message ?? "missing",
    );
    record(
      "k_owned_published_preview_withdraw_first",
      preview.data?.block === "withdraw_first",
      preview.data?.block ?? "no block",
    );
    const denied = await rpcConfirm(b, "import", { batchId }, preview.data.expected);
    record("k_owned_published_confirm_denied", denied.data?.error === "withdraw_first", denied.data?.error ?? denied.error?.message ?? "ok");
    await service.from("questions").update({ status: "draft" }).eq("id", ownedPublished);
    const b2 = await authedClient(users.B.email);
    const preview2 = await rpcPreview(b2, "import", { batchId });
    const confirm2 = await rpcConfirm(b2, "import", { batchId }, preview2.data.expected);
    record("k_owned_after_withdraw_delete_ok", !confirm2.error && confirm2.data?.ok, confirm2.error?.message ?? JSON.stringify(confirm2.data));
    await service.from("exam_papers").delete().eq("id", draftPaper);
  }

  // (l) 159 — link_existing published survives import + paper delete
  {
    const linkedPub = await insertQuestion(subjectId, `Linked pub survivor ${token}`, "published");
    const survPaper = await insertPaper(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Link survivor ${token}`,
      paperNumber: `ls${token}`,
    });
    const batchId = await insertBatch(users.B.id, survPaper, `${token}-link-surv.docx`, null);
    await insertItem(batchId, 1, { kind: "link", questionId: linkedPub });
    await addPaperMembership(survPaper, linkedPub, 1);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "paper", { paperId: survPaper });
    const confirm = await rpcConfirm(b, "paper", { paperId: survPaper }, preview.data.expected);
    record("l_link_paper_delete_ok", !confirm.error && confirm.data?.ok, confirm.error?.message ?? "ok");
    record("l_link_published_question_kept", (await countRows("questions", "id", linkedPub)) === 1, "question exists");
  }

  // (m) 159 — mixed objective+theory batch: sibling import on theory paper unchanged
  {
    const objPaper = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Mixed obj ${token}`,
      paperNumber: `mo${token}`,
      paperType: "objective",
    });
    const theoryPaper = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Mixed theory ${token}`,
      paperNumber: `mt${token}`,
      paperType: "theory",
    });
    const mixedBatch = await insertBatch(users.B.id, null, `${token}-mixed.docx`, null);
    const objSection = await insertSection(mixedBatch, "objective", 1, objPaper);
    const theorySection = await insertSection(mixedBatch, "theory", 2, theoryPaper);
    const objQ = await insertQuestion(subjectId, "Mixed obj q", "draft");
    const theoryQ = await insertQuestion(subjectId, "Mixed theory q", "draft", "theory");
    await insertItem(mixedBatch, 1, { kind: "new", questionId: objQ, sectionId: objSection, itemKind: "objective" });
    await insertItem(mixedBatch, 2, { kind: "new", questionId: theoryQ, sectionId: theorySection, itemKind: "theory" });
    await addPaperMembership(objPaper, objQ, 1, "objective");
    await addPaperMembership(theoryPaper, theoryQ, 1, "theory");
    const soloBatch = await insertBatch(users.B.id, theoryPaper, `${token}-solo-theory.docx`, null);
    const soloQ = await insertQuestion(subjectId, "Theory solo q", "draft", "theory");
    await insertItem(soloBatch, 1, { kind: "new", questionId: soloQ });
    await addPaperMembership(theoryPaper, soloQ, 2, "theory");

    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "import", { batchId: mixedBatch });
    const confirm = await rpcConfirm(b, "import", { batchId: mixedBatch }, preview.data.expected);
    record("m_mixed_batch_delete_ok", !confirm.error && confirm.data?.ok, confirm.error?.message ?? "ok");
    record("m_obj_paper_membership_cleared", (await countRows("exam_paper_questions", "paper_id", objPaper)) === 0, "obj memberships");
    const theoryMemberships = await service
      .from("exam_paper_questions")
      .select("question_id")
      .eq("paper_id", theoryPaper);
    const theoryIds = (theoryMemberships.data ?? []).map((r) => r.question_id);
    record(
      "m_theory_solo_import_unchanged",
      theoryIds.includes(soloQ) && !theoryIds.includes(theoryQ),
      `memberships=${theoryIds.join(",")}`,
    );
    await rpcPaperDelete(b, objPaper);
    await rpcPaperDelete(b, theoryPaper);
  }

  // (n) 159 — published paper: import delete blocked; confirm denied
  {
    const pubPaper = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Pub membership ${token}`,
      paperNumber: `pm${token}`,
      status: "published",
    });
    const q = await insertQuestion(subjectId, "Pub paper q", "draft");
    const batchId = await insertBatch(users.B.id, pubPaper, `${token}-pub-mem.docx`, null);
    await insertItem(batchId, 1, { kind: "new", questionId: q });
    await addPaperMembership(pubPaper, q, 1);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "import", { batchId });
    record("n_published_paper_import_block", preview.data?.block === "withdraw_first", preview.data?.block ?? "none");
    const denied = await rpcConfirm(b, "import", { batchId }, preview.data?.expected ?? {});
    record("n_published_confirm_denied", denied.data?.error === "withdraw_first", denied.data?.error ?? "unexpected ok");
    await service.from("exam_papers").update({ status: "draft" }).eq("id", pubPaper);
    await rpcPaperDelete(await authedClient(users.B.email), pubPaper);
  }

  // (o) 159 — shared storage path: claim defers until last reference gone
  {
    const sharedPath = `imports/verify-${token}/shared.docx`;
    const paperA = await insertPaper(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Shared storage A ${token}`,
      paperNumber: `sa${token}`,
    });
    const paperB = await insertPaper(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Shared storage B ${token}`,
      paperNumber: `sb${token}`,
    });
    const batchA = await insertBatch(users.B.id, paperA, `${token}-sha.docx`, sharedPath);
    const batchB = await insertBatch(users.B.id, paperB, `${token}-shb.docx`, sharedPath);
    const qa = await insertQuestion(subjectId, "Shared A", "draft");
    const qb = await insertQuestion(subjectId, "Shared B", "draft");
    await insertItem(batchA, 1, { kind: "new", questionId: qa });
    await insertItem(batchB, 1, { kind: "new", questionId: qb });
    await addPaperMembership(paperA, qa, 1);
    await addPaperMembership(paperB, qb, 1);
    const b = await authedClient(users.B.email);
    const previewA = await rpcPreview(b, "import", { batchId: batchA });
    await rpcConfirm(b, "import", { batchId: batchA }, previewA.data.expected);
    const claimAfterA = await b.rpc("admin_claim_import_storage_cleanup", { p_limit: 50 });
    const claimedA = claimAfterA.data ?? [];
    record("o_shared_path_deferred_after_partial_delete", !claimedA.includes(sharedPath), `claimed=${JSON.stringify(claimedA)}`);
    const previewB = await rpcPreview(b, "import", { batchId: batchB });
    await rpcConfirm(b, "import", { batchId: batchB }, previewB.data.expected);
    const claimAfterB = await b.rpc("admin_claim_import_storage_cleanup", { p_limit: 50 });
    record("o_shared_path_claimable_after_last_ref", (claimAfterB.data ?? []).includes(sharedPath), JSON.stringify(claimAfterB.data));
    await b.rpc("admin_clear_import_storage_cleanup", { p_paths: [sharedPath] });
    await service.from("exam_papers").delete().eq("id", paperA);
    await service.from("exam_papers").delete().eq("id", paperB);
  }

  // (p) 159 — direct enqueue RPC denied for authenticated content.delete admin
  {
    const b = await authedClient(users.B.email);
    const enqueue = await b.rpc("admin_enqueue_import_storage_cleanup", {
      p_paths: [`imports/verify-${token}/direct-denied.docx`],
    });
    record(
      "p_direct_enqueue_denied",
      enqueue.error?.code === "42501" || String(enqueue.error?.message ?? "").includes("IMPORT_STORAGE_CLEANUP_FORBIDDEN"),
      enqueue.error?.message ?? JSON.stringify(enqueue.data),
    );
  }

  // (q) 159 — pending cleanup vs replacement path; stale_preview on mutated expected
  {
    const pathOld = `imports/verify-${token}/replace-old.docx`;
    const pathNew = `imports/verify-${token}/replace-new.docx`;
    const paperId = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Replace path ${token}`,
      paperNumber: `rp${token}`,
    });
    const batchOld = await insertBatch(users.B.id, paperId, `${token}-old.docx`, pathOld);
    const qOld = await insertQuestion(subjectId, "Old path q", "draft");
    await insertItem(batchOld, 1, { kind: "new", questionId: qOld });
    await addPaperMembership(paperId, qOld, 1);
    const b = await authedClient(users.B.email);
    const prevOld = await rpcPreview(b, "import", { batchId: batchOld });
    await rpcConfirm(b, "import", { batchId: batchOld }, prevOld.data.expected);
    const batchNew = await insertBatch(users.B.id, paperId, `${token}-new.docx`, pathNew);
    const qNew = await insertQuestion(subjectId, "New path q", "draft");
    await insertItem(batchNew, 1, { kind: "new", questionId: qNew });
    await addPaperMembership(paperId, qNew, 2);
    const claim = await b.rpc("admin_claim_import_storage_cleanup", { p_limit: 20 });
    record(
      "q_old_path_claim_ok_new_unqueued",
      (claim.data ?? []).includes(pathOld) && !(claim.data ?? []).includes(pathNew),
      JSON.stringify(claim.data),
    );
    await b.rpc("admin_clear_import_storage_cleanup", { p_paths: [pathOld] });

    const staleBatch = await insertBatch(users.B.id, paperId, `${token}-stale.docx`, null);
    const staleQ = await insertQuestion(subjectId, "Stale q", "draft");
    await insertItem(staleBatch, 1, { kind: "new", questionId: staleQ });
    await addPaperMembership(paperId, staleQ, 3);
    const previewStale = await rpcPreview(b, "import", { batchId: staleBatch });
    const staleExpected = previewStale.data.expected;
    const extraStaleQ = await insertQuestion(subjectId, "Extra stale", "draft");
    await pg.query(
      `insert into public.import_batch_items (
         batch_id, sequence, source_number, extracted, working,
         answer_confirmed, warnings, resolved_warnings, review_state,
         duplicate_decision, saved_question_id
       ) values ($1,2,2,$2::jsonb,$2::jsonb,true,'[]'::jsonb,'[]'::jsonb,'saved','new',$3)`,
      [
        staleBatch,
        JSON.stringify({
          questionText: "x",
          options: [
            { label: "A", text: "a" },
            { label: "B", text: "b" },
          ],
          correctOptionLabel: "A",
        }),
        extraStaleQ,
      ],
    );
    const staleConfirm = await rpcConfirm(b, "import", { batchId: staleBatch }, staleExpected);
    record("q_stale_preview_on_mutated_batch", staleConfirm.data?.error === "stale_preview", staleConfirm.data?.error ?? JSON.stringify(staleConfirm.data));
    await rpcPaperDelete(b, paperId);
  }

  // (r) 159 — concurrent publish between preview and confirm
  {
    const paperId = await insertPaper(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Concurrent pub ${token}`,
      paperNumber: `cp${token}`,
    });
    const cq = await insertQuestion(subjectId, "Concurrent q", "draft");
    const batchId = await insertBatch(users.B.id, paperId, `${token}-conc.docx`, null);
    await insertItem(batchId, 1, { kind: "new", questionId: cq });
    await addPaperMembership(paperId, cq, 1);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "paper", { paperId });
    await service.from("exam_papers").update({ status: "published" }).eq("id", paperId);
    const confirm = await rpcConfirm(b, "paper", { paperId }, preview.data.expected);
    record(
      "r_publish_between_preview_confirm_blocked",
      confirm.data?.error === "withdraw_first",
      confirm.data?.error ?? JSON.stringify(confirm.data),
    );
    await service.from("exam_papers").update({ status: "draft" }).eq("id", paperId);
    await rpcPaperDelete(await authedClient(users.B.email), paperId);
  }

  // (s) 159 — accurate RETURNING counts vs preview
  {
    const paperId = await insertPaper(users.B.id, subjectId, {
      session: "may_june",
      title: `Counts ${token}`,
      paperNumber: `ct${token}`,
    });
    const keepLink = bankDraftQ;
    const delQ = await insertQuestion(subjectId, "Counts delete", "draft");
    const batchId = await insertBatch(users.B.id, paperId, `${token}-counts.docx`, null);
    await insertItem(batchId, 1, { kind: "new", questionId: delQ });
    await insertItem(batchId, 2, { kind: "link", questionId: keepLink });
    await addPaperMembership(paperId, delQ, 1);
    await addPaperMembership(paperId, keepLink, 2);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "import", { batchId });
    const confirm = await rpcConfirm(b, "import", { batchId }, preview.data.expected);
    const exp = preview.data.expected?.counts ?? preview.data.counts;
    const got = confirm.data?.counts;
    const deletedQ = confirm.data?.deletedQuestionIds ?? [];
    const countsOk =
      got?.questionsToDelete === exp?.questionsToDelete &&
      got?.imports === 1 &&
      Array.isArray(deletedQ) &&
      deletedQ.length === exp?.questionsToDelete;
    record("s_returning_counts_match_preview", countsOk && confirm.data?.ok, JSON.stringify({ exp, got, deletedQ }));
    await rpcPaperDelete(b, paperId);
  }

  // (t) 159 — real storage upload, enqueue, claim, remove object
  {
    const storagePath = `imports/verify-${token}/real-${randomUUID().slice(0, 8)}.bin`;
    const bytes = Buffer.from(`draft-reset-159-${token}`);
    const upload = await service.storage.from("question-imports").upload(storagePath, bytes, {
      contentType: "application/octet-stream",
      upsert: true,
    });
    const paperId = await insertPaper(users.B.id, subjectId, {
      session: "nov_dec",
      title: `Real storage ${token}`,
      paperNumber: `rs${token.slice(0, 4)}`,
    });
    const batchId = await insertBatch(users.B.id, paperId, `${token}-real.bin`, storagePath);
    const sq = await insertQuestion(subjectId, "Storage q", "draft");
    await insertItem(batchId, 1, { kind: "new", questionId: sq });
    await addPaperMembership(paperId, sq, 1);
    const b = await authedClient(users.B.email);
    const preview = await rpcPreview(b, "import", { batchId });
    const confirm = await rpcConfirm(b, "import", { batchId }, preview.data.expected);
    const queued = await service.from("import_storage_cleanup").select("object_path").eq("object_path", storagePath);
    record("t_storage_enqueued_on_delete", !upload.error && (queued.data?.length ?? 0) === 1, upload.error?.message ?? `queue=${queued.data?.length ?? 0}`);
    const claim = await b.rpc("admin_claim_import_storage_cleanup", { p_limit: 50 });
    const claimed = (claim.data ?? []).includes(storagePath);
    if (claimed) {
      await service.storage.from("question-imports").remove([storagePath]);
      await b.rpc("admin_clear_import_storage_cleanup", { p_paths: [storagePath] });
    }
    const stillThere = await service.storage.from("question-imports").download(storagePath);
    record("t_claim_remove_clears_object", claimed && Boolean(stillThere.error), stillThere.error?.message ?? "object remains");
    await service.from("exam_papers").delete().eq("id", paperId);
  }

  // (u) 159 — SQL spot checks: keep reason, confirm locks, enqueue revoke
  {
    const pubQ = await insertQuestion(subjectId, "SQL spot pub", "published");
    const reason = await pg.query(
      `select public.draft_reset_question_keep_reason($1::uuid, '{}'::uuid[], null::uuid, false) as reason`,
      [pubQ],
    );
    record("u_sql_published_owned_reason", reason.rows[0]?.reason === "published_owned", reason.rows[0]?.reason ?? "null");
    await service.from("questions").delete().eq("id", pubQ);

    const confirmDef = await pg.query(
      `select pg_get_functiondef('public.admin_confirm_draft_reset(text,uuid,uuid,jsonb)'::regprocedure) as def`,
    );
    const def = confirmDef.rows[0]?.def ?? "";
    const lockPos = def.indexOf("for update");
    const matchPos = def.indexOf("draft_reset_expected_matches");
    record("u_sql_confirm_locks_before_match", lockPos > -1 && matchPos > -1 && lockPos < matchPos, `lock@${lockPos} match@${matchPos}`);

    const enqueuePriv = await pg.query(
      `select count(*)::int as n from information_schema.routine_privileges
       where routine_schema = 'public'
         and routine_name = 'admin_enqueue_import_storage_cleanup'
         and grantee = 'authenticated'
         and privilege_type = 'EXECUTE'`,
    );
    record("u_sql_enqueue_not_granted_authenticated", enqueuePriv.rows[0]?.n === 0, `grants=${enqueuePriv.rows[0]?.n}`);
  }

  // Keep May fixture for sanity; remove exclusive drafts created on may via final paper delete optional
  await rpcPaperDelete(await authedClient(users.B.email), may.paperId);

  printResults();
  if (results.some((r) => !r.pass)) process.exitCode = 1;
  await pg.end();
}

// --- helpers ---

function record(name, pass, detail) {
  results.push({ name, pass: Boolean(pass), detail: String(detail ?? "") });
}

function printResults() {
  for (const row of results) {
    console.log(`${row.pass ? "PASS" : "FAIL"}  ${row.name}  ${row.detail}`);
  }
}

function loadEnvFile(filePath) {
  try {
    for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const i = trimmed.indexOf("=");
      if (i === -1) continue;
      const key = trimmed.slice(0, i).trim();
      let value = trimmed.slice(i + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    /* optional */
  }
}

function applySupabaseStatusEnv() {
  const out = spawnSync("npx", ["supabase", "status", "-o", "env"], { cwd: root, shell: true, encoding: "utf8" });
  if (out.status !== 0) return;
  for (const line of out.stdout.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=\"?(.*?)\"?$/.exec(line.trim());
    if (!m) continue;
    process.env[m[1]] = m[2];
  }
  if (process.env.API_URL) process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.API_URL;
  if (process.env.ANON_KEY) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.ANON_KEY;
  if (process.env.SERVICE_ROLE_KEY) process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SERVICE_ROLE_KEY;
}

function env(name, fallback) {
  const v = process.env[name] ?? fallback?.();
  if (!v) throw new Error(`Missing ${name} (set .env.local or run supabase start)`);
  return v;
}

async function seedStaff() {
  const teamInsert = await service.from("admin_teams").insert({ name: `Draft reset ${token}` }).select("id").single();
  if (teamInsert.error) throw teamInsert.error;
  const teamId = teamInsert.data.id;

  async function makeUser(label, bootstrap) {
    const email = `draft157-${label}-${token}@example.test`;
    const created = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `Draft157 ${label}` },
    });
    if (created.error) throw created.error;
    const id = created.data.user.id;
    await service.from("profiles").update({ role: "admin", is_active: true }).eq("id", id);
    const boot = await service.rpc("admin_bootstrap_membership", {
      p_user_id: id,
      p_level: bootstrap.level,
      p_team_id: bootstrap.teamId ?? null,
      p_manager_id: bootstrap.managerId ?? null,
      p_permissions: bootstrap.permissions ?? [],
      p_delegable: bootstrap.delegable ?? [],
      p_note: `verify-draft-reset-157 ${token}`,
    });
    if (boot.error) throw boot.error;
    return { id, email, level: bootstrap.level };
  }

  const A = await makeUser("super", { level: "super_admin", permissions: [], delegable: [] });
  const B = await makeUser("client-delete", {
    level: "client_admin",
    teamId,
    permissions: ["content.view", "content.edit", "content.delete", "team.manage"],
    delegable: ["content.view", "content.edit"],
  });
  const C = await makeUser("client-no-delete", {
    level: "client_admin",
    teamId,
    permissions: ["content.view", "content.edit"],
    delegable: ["content.view"],
  });
  const D = await makeUser("sub", {
    level: "sub_admin",
    teamId,
    managerId: B.id,
    permissions: ["content.view"],
    delegable: [],
  });
  return { A, B, C, D, teamId };
}

async function authedClient(email) {
  const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const login = await anon.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return anon;
}

async function ensureIntegratedScience() {
  const existing = await service.from("subjects").select("id").eq("slug", "integrated-science").maybeSingle();
  if (existing.data?.id) return existing.data.id;
  const inserted = await service
    .from("subjects")
    .insert({
      name: "Integrated Science",
      slug: "integrated-science",
      country_code: "GH",
      is_active: true,
    })
    .select("id")
    .single();
  if (inserted.error) throw inserted.error;
  return inserted.data.id;
}

async function insertQuestion(subjectId, text, status, questionType = "objective") {
  const row = await service
    .from("questions")
    .insert({ subject_id: subjectId, question_type: questionType, question_text: text, status, version: 1 })
    .select("id")
    .single();
  if (row.error) throw row.error;
  return row.data.id;
}

async function insertPaper(ownerId, subjectId, { session, title, paperNumber, status = "draft", paperType = "objective" }) {
  const row = await service
    .from("exam_papers")
    .insert({
      subject_id: subjectId,
      year: 2020,
      title,
      paper_type: paperType,
      exam_body: "WAEC",
      examination: "WASSCE",
      session,
      country_code: "GH",
      duration_minutes: 60,
      paper_number: paperNumber,
      status,
    })
    .select("id")
    .single();
  if (row.error) throw row.error;
  return row.data.id;
}

async function insertBatch(ownerId, paperId, filename, storagePath, status = "in_review") {
  const row = await service
    .from("import_batches")
    .insert({
      created_by: ownerId,
      status,
      source_filename: filename,
      source_bytes: 42,
      source_sha256: randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""),
      exam_paper_id: paperId,
      extracted_at: new Date().toISOString(),
      document_role: "questions",
      storage_path: storagePath,
    })
    .select("id")
    .single();
  if (row.error) throw row.error;
  return row.data.id;
}

async function insertSection(batchId, kind, ordinal, paperId) {
  const res = await pg.query(
    `insert into public.import_batch_sections (batch_id, kind, ordinal, exam_paper_id, detected)
     values ($1, $2, $3, $4, '{}'::jsonb)
     returning id`,
    [batchId, kind, ordinal, paperId],
  );
  return res.rows[0].id;
}

async function insertItem(batchId, sequence, item) {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error(
      `invalid source sequence for batch ${batchId}: ${String(sequence)} (kind=${item.kind}, src=${item.sourceNumber})`,
    );
  }
  const working = {
    questionText: "Verify stem",
    options: [
      { label: "A", text: "a" },
      { label: "B", text: "b" },
    ],
    correctOptionLabel: "A",
  };
  const isLink = item.kind === "link";
  const res = await pg.query(
    `insert into public.import_batch_items (
       batch_id, sequence, source_number, extracted, working,
       answer_confirmed, warnings, resolved_warnings, review_state,
       duplicate_decision, linked_question_id, saved_question_id,
       section_id, item_kind
     ) values ($1,$2,$3,$4::jsonb,$5::jsonb,true,'[]'::jsonb,'[]'::jsonb,'saved',$6,$7,$8,$9,$10)
     returning id`,
    [
      batchId,
      sequence,
      sequence,
      JSON.stringify(working),
      JSON.stringify(working),
      isLink ? "link_existing" : "new",
      isLink ? item.questionId : null,
      isLink ? null : item.questionId,
      item.sectionId ?? null,
      item.itemKind ?? null,
    ],
  );
  return res.rows[0].id;
}

async function seedPaperWithImport(ownerId, subjectId, opts) {
  const paperId = await insertPaper(ownerId, subjectId, opts);
  const batchId = await insertBatch(ownerId, paperId, `${opts.paperNumber}.docx`, opts.storagePath ?? null);
  const itemQuestionIds = [];
  for (const item of opts.items) {
    await insertItem(batchId, item.sourceNumber, item);
    itemQuestionIds.push(item.questionId);
  }
  for (const item of opts.items) {
    await addPaperMembership(paperId, item.questionId, item.sourceNumber);
  }
  return { paperId, batchId, itemQuestionIds };
}

async function addPaperMembership(paperId, questionId, sourceNumber, membershipKind = "objective") {
  const existing = await service
    .from("exam_paper_questions")
    .select("question_id")
    .eq("paper_id", paperId)
    .eq("question_id", questionId)
    .maybeSingle();
  if (existing.data) return;
  const membership = await service.from("exam_paper_questions").insert({
    paper_id: paperId,
    question_id: questionId,
    display_order: sourceNumber,
    source_number: sourceNumber,
    membership_kind: membershipKind,
  });
  if (membership.error) {
    throw Object.assign(new Error(membership.error.message), {
      sourceNumber,
      questionId,
      details: membership.error.details,
    });
  }
}

async function countRows(table, column, value) {
  const { count, error } = await service.from(table).select(column, { count: "exact", head: true }).eq(column, value);
  if (error) throw error;
  return count ?? 0;
}

async function rpcPreview(client, mode, ids) {
  const args =
    mode === "import"
      ? { p_mode: "import", p_batch_id: ids.batchId, p_paper_id: null }
      : { p_mode: "paper", p_batch_id: null, p_paper_id: ids.paperId };
  return client.rpc("admin_preview_draft_reset", args);
}

async function rpcConfirm(client, mode, ids, expected) {
  const args =
    mode === "import"
      ? { p_mode: "import", p_batch_id: ids.batchId, p_paper_id: null }
      : { p_mode: "paper", p_batch_id: null, p_paper_id: ids.paperId };
  return client.rpc("admin_confirm_draft_reset", { ...args, p_expected: expected });
}

async function rpcPaperDelete(client, paperId) {
  const preview = await rpcPreview(client, "paper", { paperId });
  if (preview.error) return { ok: false, detail: preview.error.message };
  if (preview.data?.block) return { ok: false, detail: preview.data.block };
  const confirm = await rpcConfirm(client, "paper", { paperId }, preview.data.expected);
  if (confirm.error) return { ok: false, detail: confirm.error.message };
  if (confirm.data?.ok !== true) return { ok: false, detail: JSON.stringify(confirm.data) };
  return { ok: true, detail: "deleted" };
}

async function rpcImportDelete(client, batchId) {
  const preview = await rpcPreview(client, "import", { batchId });
  if (preview.error || preview.data?.block) return;
  await rpcConfirm(client, "import", { batchId }, preview.data.expected);
}