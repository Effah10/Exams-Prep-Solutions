import assert from "node:assert/strict";
import test from "node:test";

import { diagramBridgeTarget, resolveUnsupportedDestination } from "./unsupported-destination.ts";

test("diagram bridge extracts the target question number", () => {
  assert.equal(diagramBridgeTarget("Use the diagram below to answer question 32."), 32);
  assert.equal(diagramBridgeTarget("plain explanation"), null);
});

test("resolveUnsupportedDestination suggests sibling question for a bridge on explanation", () => {
  const source = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    sourceNumber: 31,
    itemKind: "objective" as const,
    reviewState: "pending" as const,
    working: {
      questionText: "Which factor matches its reward?",
      options: [],
      correctOptionLabel: "A",
      explanation: "Use the diagram below to answer question 32.\n\nSome leftover text.",
      topicId: null,
      difficulty: null,
      sourceLabel: null,
      assets: [{ id: "a1", paragraph: 258, role: "explanation" as const, alt: "Diagram", mime: "image/png", sourcePath: "x", storagePath: null, recovered: false }],
    },
    warnings: [],
  };
  const target = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    sourceNumber: 32,
    itemKind: "objective" as const,
    reviewState: "pending" as const,
    working: {
      questionText: "The curve shown is",
      options: [],
      correctOptionLabel: null,
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: null,
      assets: [],
    },
    warnings: [],
  };
  const destination = resolveUnsupportedDestination(source as never, 258, [source as never, target as never], source.working.assets);
  assert.equal(destination.field, "explanation");
  assert.equal(destination.suggestedItemId, target.id);
  assert.equal(destination.suggestedSourceNumber, 32);
  assert.equal(destination.suggestedField, "question");
  assert.match(destination.preview, /diagram below/i);
});
