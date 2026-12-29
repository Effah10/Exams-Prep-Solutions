import assert from "node:assert/strict";
import test from "node:test";
import { restoreTheoryDrafts } from "./theory-drafts.ts";

test("recovery retains blank edits and nested responses without replaying stale or foreign drafts", () => {
  const qs = [{attemptQuestionId:"a", responses:{"a/i":{text:"saved",revision:3},"a/ii":{text:"old",revision:1}}}];
  const recovery = restoreTheoryDrafts(qs, [
    {questionId:"a",nodeKey:"a/i",text:"stale",revision:2},
    {questionId:"a",nodeKey:"a/ii",text:"",revision:2},
    {questionId:"a",nodeKey:"a/iii",text:"nested",revision:1},
    {questionId:"a",nodeKey:"other",text:"unknown",revision:8},
    {questionId:"b",nodeKey:"a/i",text:"foreign",revision:10},
  ], (_, key) => key.startsWith("a/"));
  assert.deepEqual(recovery.questions[0].responses, {
    "a/i":{text:"saved",revision:3}, "a/ii":{text:"",revision:2}, "a/iii":{text:"nested",revision:1},
  });
  assert.deepEqual([...recovery.pending.keys()], ["a:a/ii","a:a/iii"]);
});
