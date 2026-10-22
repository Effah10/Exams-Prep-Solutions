import assert from "node:assert/strict";
import test from "node:test";

import { buildTextPdf } from "./pdf-fixture.ts";
import { commitTutorPdfOriginal } from "./pdf-commit.ts";
import { tutorPdfExtractionSeal } from "./pdf-seal.ts";

const SECRET = "local-test-seal-not-a-service-credential";

test("a PDF is not extracted or stored unless the server is allowed to commit it", async () => {
  let calls = 0;
  const refused = await commitTutorPdfOriginal({
    permitted: false,
    filename: "chapter.pdf",
    bytes: new Uint8Array([1, 2, 3]),
    secret: SECRET,
    call: async () => {
      calls += 1;
      return { data: null, error: null };
    },
  });
  const unsealed = await commitTutorPdfOriginal({
    permitted: true,
    filename: "chapter.pdf",
    bytes: buildTextPdf([[{ text: "Leaves", x: 72, y: 720 }]]),
    secret: "short",
    call: async () => {
      calls += 1;
      return { data: null, error: null };
    },
  });
  assert.deepEqual(refused, { ok: false, code: "forbidden" });
  assert.deepEqual(unsealed, { ok: false, code: "unavailable" });
  assert.equal(calls, 0);
});

test("the extraction seal covers the file and the text", () => {
  const bytes = new Uint8Array([37, 80, 68, 70, 45]);
  const first = tutorPdfExtractionSeal(bytes, "Leaves", ["layout"], SECRET);
  const forged = tutorPdfExtractionSeal(bytes, "Forged text", ["layout"], SECRET);
  const otherSecret = tutorPdfExtractionSeal(bytes, "Leaves", ["layout"], `${SECRET}-other`);
  assert.equal(first.length, 64);
  assert.notEqual(first, forged);
  assert.notEqual(first, otherSecret);
});
