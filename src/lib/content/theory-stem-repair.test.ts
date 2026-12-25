import assert from "node:assert/strict";
import test from "node:test";

import { proposeStemRepair, stemOnlyRepeatsParts } from "./theory-stem-repair.ts";

const parts = [
  { label: "a", prompt: "Explain two causes of coastal erosion in the area." },
  { label: "b", prompt: "Suggest three ways of reducing it." },
];

test("removes only paragraphs that repeat the question's own parts", () => {
  const stem = "Study the map of the coast.\n\n(a) Explain two causes of coastal erosion in the area.\n\n(b) Suggest three ways of reducing it.";
  assert.deepEqual(proposeStemRepair(stem, parts), {
    next: "Study the map of the coast.",
    kept: ["Study the map of the coast."],
    removed: ["(a) Explain two causes of coastal erosion in the area.", "(b) Suggest three ways of reducing it."],
  });
});

test("no proposal when nothing repeats, when everything would be removed, or without parts", () => {
  assert.equal(proposeStemRepair("Study the map of the coast.", parts), null);
  assert.equal(proposeStemRepair("(a) Explain two causes of coastal erosion in the area.", parts), null);
  assert.equal(proposeStemRepair("Study the map.\n\n(a) Explain two causes of coastal erosion in the area.", []), null);
});

test("a paragraph that adds wording to a part prompt is kept", () => {
  const stem = "Study the map.\n\nExplain two causes of coastal erosion in the area, using the map evidence.";
  assert.equal(proposeStemRepair(stem, parts), null);
});

test("short paragraphs such as a bare label are never removed on their own", () => {
  const stem = "Study the map.\n\n(a)\n\n(a) Explain two causes of coastal erosion in the area.";
  assert.deepEqual(proposeStemRepair(stem, parts)?.kept, ["Study the map.", "(a)"]);
});

test("a stem that only copies a part is reported, never emptied", () => {
  const stem = "Outline four ways in which democracy can be sustained in Ghana.";
  const copied = [{ label: "c", prompt: "Outline four ways in which democracy can be sustained in Ghana." }];
  assert.equal(proposeStemRepair(stem, copied), null);
  assert.equal(stemOnlyRepeatsParts(stem, copied), true);
  assert.equal(stemOnlyRepeatsParts("Study the map of the coast.", parts), false);
});
