import assert from "node:assert/strict";
import test from "node:test";

import {
  isKnownCatalogueSlug,
  isPinsSchemaMissing,
  mapPinRpcError,
  normalizeCatalogueSlug,
  STUDENT_PIN_LIMIT,
} from "./subject-pins.ts";

test("catalogue slug helpers validate known Ghana WASSCE identifiers", () => {
  assert.equal(STUDENT_PIN_LIMIT, 6);
  assert.equal(isKnownCatalogueSlug("english-language"), true);
  assert.equal(isKnownCatalogueSlug("not-a-real-subject"), false);
  assert.equal(normalizeCatalogueSlug("  Mathematics  "), "mathematics");
});

test("missing pin RPC / table is reported as unavailable not generic save failure", () => {
  assert.equal(
    isPinsSchemaMissing({
      code: "PGRST202",
      message: "Could not find the function public.student_pin_subject(p_slug) in the schema cache",
    }),
    true,
  );
  assert.equal(
    mapPinRpcError({
      code: "PGRST202",
      message: "Could not find the function public.student_pin_subject",
    }),
    "unavailable",
  );
  assert.equal(mapPinRpcError({ message: "PIN_LIMIT" }), "limit");
  assert.equal(
    mapPinRpcError({ message: "permission denied for table student_subject_pins" }),
    "save_failed",
  );
});

test("when the practice lookup fails the CTA falls back to pin state", async () => {
  const { resolveStudyAction } = await import("./dashboard-study-action.ts");
  assert.equal(resolveStudyAction(false).kind, "choose");
  assert.equal(resolveStudyAction(true).kind, "explore");
  assert.equal(resolveStudyAction(true, { status: "error" }).kind, "explore");
});

test("the recommendation features the first confirmed subject, never the first pin", async () => {
  const { resolveStudyAction } = await import("./dashboard-study-action.ts");
  const action = resolveStudyAction(true, {
    status: "ok",
    candidates: [
      { slug: "english-language", copyKey: "english", available: 12, pinned: false, order: 0 },
      { slug: "biology", copyKey: "biology", available: 3, pinned: true, order: 4 },
    ],
  });
  assert.deepEqual(action, { kind: "practise", href: "/student/subjects/english-language", copyKey: "english", available: 12, otherSubjects: 1 });
});

test("no eligible practice anywhere gives an honest browse fallback", async () => {
  const { resolveStudyAction } = await import("./dashboard-study-action.ts");
  assert.equal(resolveStudyAction(true, { status: "ok", candidates: [] }).kind, "browse");
  assert.equal(resolveStudyAction(false, { status: "ok", candidates: [{ slug: "x", copyKey: "x", available: 0, pinned: true, order: 0 }] }).kind, "browse");
});

test("ranking uses eligible counts, then pins, then catalogue order", async () => {
  const { rankPracticeCandidates } = await import("./dashboard-study-action.ts");
  const ranked = rankPracticeCandidates([
    { slug: "maths", copyKey: "maths", available: 0, pinned: true, order: 1 },
    { slug: "a", copyKey: "a", available: 4, pinned: false, order: 2 },
    { slug: "b", copyKey: "b", available: 4, pinned: true, order: 3 },
    { slug: "c", copyKey: "c", available: 9, pinned: false, order: 5 },
  ]);
  assert.deepEqual(ranked.map((row) => row.slug), ["c", "b", "a"]);
});
