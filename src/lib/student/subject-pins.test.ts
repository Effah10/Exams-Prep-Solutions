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

test("resolveStudyAction chooses catalogue CTA from pin state", async () => {
  const { resolveStudyAction } = await import("./dashboard-study-action.ts");
  assert.equal(resolveStudyAction(false).kind, "choose");
  assert.equal(resolveStudyAction(true).kind, "explore");
});
