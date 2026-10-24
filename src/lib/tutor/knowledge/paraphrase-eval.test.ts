import assert from "node:assert/strict";
import test from "node:test";

import { compareParaphraseRetrieval } from "./paraphrase-eval.ts";

test("paraphrase retrieval reports lexical misses separately from the embedding ranker", () => {
  const rows = compareParaphraseRetrieval();
  const byId = new Map(rows.map((row) => [row.id, row]));

  for (const row of rows) {
    assert.equal(row.source, "synthetic_fixture");
    assert.equal(row.database, false);
    assert.equal(row.embeddingModelMeasured, false);
    assert.equal(row.presentedAsConfidence, false);
    assert.equal(row.keptOriginalText, true);
  }

  const direct = byId.get("direct");
  assert.equal(direct?.lexicalRelevantRecalled, true);
  assert.equal(direct?.lexicalIrrelevantMatched, false);

  for (const id of ["paraphrase-plants", "paraphrase-roots", "paraphrase-evaporation"]) {
    const row = byId.get(id);
    assert.equal(row?.lexicalRelevantRecalled, false, id);
    assert.equal(row?.embeddingRelevantRecalled, true, id);
    assert.equal(row?.embeddingIrrelevantMatched, false, id);
  }

  const similar = byId.get("similar-wording-different-meaning");
  assert.equal(similar?.lexicalRelevantRecalled, false);
  assert.equal(similar?.lexicalIrrelevantMatched, true);
  assert.equal(similar?.embeddingRelevantRecalled, true);
  assert.equal(similar?.embeddingIrrelevantMatched, false);
  assert.equal(similar?.combinedKeepsLexicalDistractor, true);

  const unsupported = byId.get("unsupported");
  assert.equal(unsupported?.lexicalRelevantRecalled, false);
  assert.equal(unsupported?.lexicalIrrelevantMatched, false);
  assert.equal(unsupported?.embeddingRelevantRecalled, null);

  for (const id of ["wrong-scope", "draft", "withdrawn", "syllabus-only"]) {
    const row = byId.get(id);
    assert.equal(row?.lexicalIrrelevantMatched, false, id);
    assert.equal(row?.embeddingIrrelevantMatched, false, id);
    assert.equal(row?.embeddingRelevantRecalled, false, id);
  }

  const math = byId.get("mathematical-notation");
  assert.equal(math?.lexicalRelevantRecalled, true);
  assert.equal(math?.embeddingRelevantRecalled, null);
});
