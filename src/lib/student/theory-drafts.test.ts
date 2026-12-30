import assert from "node:assert/strict";
import test from "node:test";
import { restoreTheoryDrafts, startSaveRetry } from "./theory-drafts.ts";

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

test("a failed save repeats with a growing, capped delay until stopped", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const stop = startSaveRetry(() => { calls += 1; }, 1000, 3000);
  t.mock.timers.tick(999);
  assert.equal(calls, 0);
  t.mock.timers.tick(1);
  assert.equal(calls, 1);
  t.mock.timers.tick(2000);
  assert.equal(calls, 2);
  t.mock.timers.tick(3000);
  t.mock.timers.tick(3000);
  assert.equal(calls, 4);
  stop();
  t.mock.timers.tick(60000);
  assert.equal(calls, 4);
});
