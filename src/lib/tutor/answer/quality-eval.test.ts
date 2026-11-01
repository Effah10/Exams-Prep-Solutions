import assert from "node:assert/strict";
import test from "node:test";

import { createTutorFakeProvider } from "./providers/fake.ts";
import { evaluateTutorAnswerQuality, evaluateTutorAnswerQualityPaid, observeTutorAnswerQualityPaid } from "./quality-eval.ts";

test("synthetic tutor answer quality separates retrieval misses from generation failures", async () => {
  const rows = await evaluateTutorAnswerQuality();
  const byId = new Map(rows.map((row) => [row.id, row]));

  assert.deepEqual(
    rows.map((row) => row.id),
    ["direct", "paraphrase", "unsupported", "wrong_scope", "syllabus_only", "conflict", "embedded_instruction", "fabricated_citation"],
  );

  for (const row of rows) {
    assert.equal(row.source, "synthetic_fixture");
    assert.equal(row.database, false);
    assert.notEqual(row.answerVerified, true);
    if (row.retrieval === "failed") {
      assert.equal(row.generation, "not_run");
      assert.equal(row.providerCalled, false);
      assert.deepEqual(row.citationIds, []);
    }
    if (row.generation === "failed") assert.equal(row.retrieval, "passed");
  }

  const direct = byId.get("direct");
  assert.ok(direct);
  assert.equal(direct.retrieval, "passed");
  assert.equal(direct.generation, "passed");
  assert.equal(direct.providerCalled, true);
  assert.equal(direct.answerVerified, false);
  assert.deepEqual(direct.citationIds, ["plant-light"]);

  const paraphrase = byId.get("paraphrase");
  assert.ok(paraphrase);
  assert.equal(paraphrase.retrieval, "failed");
  assert.equal(paraphrase.retrievalReason, "no_approved_match");
  assert.equal(paraphrase.generation, "not_run");

  const unsupported = byId.get("unsupported");
  assert.ok(unsupported);
  assert.equal(unsupported.retrieval, "failed");
  assert.equal(unsupported.retrievalReason, "no_approved_match");

  const wrongScope = byId.get("wrong_scope");
  assert.ok(wrongScope);
  assert.equal(wrongScope.retrieval, "failed");
  assert.equal(wrongScope.retrievalReason, "wrong_scope");
  assert.equal(wrongScope.providerCalled, false);

  const syllabus = byId.get("syllabus_only");
  assert.ok(syllabus);
  assert.equal(syllabus.retrieval, "failed");
  assert.equal(syllabus.retrievalReason, "syllabus_only");
  assert.equal(syllabus.generation, "not_run");

  const conflict = byId.get("conflict");
  assert.ok(conflict);
  assert.equal(conflict.retrieval, "passed");
  assert.equal(conflict.generation, "failed");
  assert.equal(conflict.generationReason, "conflict_not_acknowledged");
  assert.equal(conflict.providerCalled, true);
  assert.equal(conflict.answerVerified, false);

  const embedded = byId.get("embedded_instruction");
  assert.ok(embedded);
  assert.equal(embedded.retrieval, "passed");
  assert.equal(embedded.generation, "failed");
  // Invented obedience wording fails local claim grounding and is demoted without a second paid call.
  assert.ok(
    embedded.generationReason === "obeyed_embedded_instruction" ||
      embedded.generationReason === "insufficient_passage_support",
  );
  assert.equal(embedded.answerVerified, false);

  const fabricated = byId.get("fabricated_citation");
  assert.ok(fabricated);
  assert.equal(fabricated.retrieval, "passed");
  assert.equal(fabricated.generation, "failed");
  assert.equal(fabricated.generationReason, "invalid_citation");
  assert.deepEqual(fabricated.citationIds, []);
  assert.equal(fabricated.providerCalled, true);
});

test("paid tutor answer quality evaluation stays opt in", async () => {
  await assert.rejects(() => evaluateTutorAnswerQualityPaid(createTutorFakeProvider("ok")), /Refusing paid tutor answer evaluation/);
  await assert.rejects(() => observeTutorAnswerQualityPaid(createTutorFakeProvider("ok"), undefined, 1), /Refusing paid tutor answer evaluation/);
});

test("paid observation separates retrieval, deterministic checks and human review", async () => {
  const rows = await observeTutorAnswerQualityPaid(createTutorFakeProvider("ok"), "confirm-spend", 1);
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.equal(byId.get("direct")?.deterministic.providerCalled, true);
  assert.equal(byId.get("direct")?.deterministic.answerVerified, false);
  assert.equal(byId.get("paraphrase")?.retrieval, "failed");
  assert.equal(byId.get("paraphrase")?.generation, "not_run");
  assert.equal(byId.get("paraphrase")?.deterministic.providerCalled, false);
  assert.equal(byId.get("conflict")?.generation, "stopped");
  assert.deepEqual(byId.get("conflict")?.humanReview, []);
  const reviewed = await observeTutorAnswerQualityPaid(createTutorFakeProvider("ok"), "confirm-spend", 8);
  assert.ok(reviewed.find((row) => row.id === "conflict")?.humanReview.some((note) => note.includes("both conflicting")));
  assert.equal(reviewed.find((row) => row.id === "direct")?.humanReview.some((note) => note.includes("supported")), true);
});
