import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AnswerSaveQueue, type AnswerSaveRequest, type AnswerSaveResult, type AnswerSaveState } from "./answer-save-queue.ts";
import { isSameOriginRequest, parseObjectiveAnswerRequest } from "./objective-answer-request.ts";
import { objectiveOriginalNumber, questionPair, stepQuestion } from "./question-paging.ts";

type Closed = { status: "closed"; href: string };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness(initial: Array<[string, number]> = []) {
  const sent: Array<AnswerSaveRequest & { reply: (result: AnswerSaveResult<Closed>) => void }> = [];
  const states: Record<string, AnswerSaveState> = {};
  const adopted: Array<{ id: string; optionId: string | undefined; revision: number }> = [];
  const closed: Closed[] = [];
  const queue = new AnswerSaveQueue<Closed>({
    initialRevisions: initial,
    send: (request) => {
      const reply = deferred<AnswerSaveResult<Closed>>();
      sent.push({ ...request, reply: reply.resolve });
      return reply.promise;
    },
    onState: (id, state) => {
      states[id] = state;
    },
    onAdopt: (id, selection, revision) => adopted.push({ id, optionId: selection?.optionId, revision }),
    onClosed: (result) => closed.push(result),
  });
  return { queue, sent, states, adopted, closed };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const ok = (revision: number, optionId: string, ignoredStale = false) =>
  ({ status: "ok", selection: { optionId, label: "A", text: "" }, selectionRevision: revision, ignoredStale }) as const;

describe("AnswerSaveQueue", () => {
  it("saves different questions in parallel and continues revisions from the server", async () => {
    const { queue, sent, states } = harness([["q1", 4]]);
    assert.equal(queue.select("q1", "a"), 5);
    assert.equal(queue.select("q2", "b"), 1);
    assert.deepEqual(sent.map((item) => [item.attemptQuestionId, item.revision]), [["q1", 5], ["q2", 1]]);
    assert.equal(states.q1?.status, "saving");
    sent[1]!.reply(ok(1, "b"));
    await tick();
    assert.equal(states.q2?.status, "saved");
    assert.equal(states.q1?.status, "saving");
  });

  it("collapses rapid choices on one question to the newest and never lets the older reply win", async () => {
    const { queue, sent, states, adopted } = harness();
    queue.select("q1", "a");
    queue.select("q1", "b");
    queue.select("q1", "c");
    assert.equal(sent.length, 1);
    sent[0]!.reply(ok(1, "a"));
    await tick();
    assert.equal(sent.length, 2);
    assert.deepEqual([sent[1]!.optionId, sent[1]!.revision], ["c", 3]);
    assert.equal(states.q1?.status, "saving");
    sent[1]!.reply(ok(3, "c"));
    const flushed = await queue.flush();
    assert.deepEqual(flushed, { closed: false, failed: [] });
    assert.equal(states.q1?.status, "saved");
    assert.equal(adopted.length, 0);
  });

  it("adopts a newer selection from another tab only when nothing newer is pending here", async () => {
    const { queue, sent, adopted } = harness();
    queue.select("q1", "a");
    sent[0]!.reply(ok(7, "z", true));
    await tick();
    assert.deepEqual(adopted, [{ id: "q1", optionId: "z", revision: 7 }]);
    assert.equal(queue.select("q1", "b"), 8);
  });

  it("keeps a failed choice for retry and reports it from flush", async () => {
    const { queue, sent, states } = harness();
    queue.select("q1", "a");
    sent[0]!.reply({ status: "error", code: "save_failed" });
    assert.deepEqual(await queue.flush(), { closed: false, failed: ["q1"] });
    assert.deepEqual(states.q1, { status: "error", code: "save_failed" });
    assert.equal(queue.hasUnsaved(), true);
    queue.retry("q1");
    assert.deepEqual([sent[1]!.optionId, sent[1]!.revision], ["a", 1]);
    sent[1]!.reply(ok(1, "a"));
    assert.deepEqual(await queue.flush(), { closed: false, failed: [] });
    assert.equal(queue.hasUnsaved(), false);
  });

  it("flush with retryFailed resends failed choices and waits for pending ones", async () => {
    const { queue, sent } = harness();
    queue.select("q1", "a");
    sent[0]!.reply({ status: "error", code: "save_failed" });
    await tick();
    queue.select("q2", "b");
    const flushing = queue.flush({ retryFailed: true });
    await tick();
    assert.deepEqual(sent.slice(1).map((item) => item.attemptQuestionId).sort(), ["q1", "q2"]);
    for (const item of sent.slice(1)) item.reply(ok(item.revision, item.optionId));
    assert.deepEqual(await flushing, { closed: false, failed: [] });
  });

  it("stops accepting choices once the server reports the attempt closed", async () => {
    const { queue, sent, closed } = harness();
    queue.select("q1", "a");
    sent[0]!.reply({ status: "closed", href: "/results" });
    const flushed = await queue.flush();
    assert.equal(flushed.closed, true);
    assert.deepEqual(closed, [{ status: "closed", href: "/results" }]);
    assert.equal(queue.select("q2", "b"), null);
    assert.equal(sent.length, 1);
  });

  it("treats a thrown request as a recoverable failure", async () => {
    const queue = new AnswerSaveQueue<Closed>({
      initialRevisions: [],
      send: async () => {
        throw new Error("offline");
      },
      onState: () => {},
      onAdopt: () => {},
      onClosed: () => {},
    });
    queue.select("q1", "a");
    assert.deepEqual(await queue.flush(), { closed: false, failed: ["q1"] });
  });
});

describe("parseObjectiveAnswerRequest", () => {
  const ids = {
    attemptId: "11111111-1111-4111-8111-111111111111",
    attemptQuestionId: "22222222-2222-4222-8222-222222222222",
    selectedOptionId: "33333333-3333-4333-8333-333333333333",
  };

  it("accepts saves with a positive integer revision and checks without one", () => {
    assert.equal(parseObjectiveAnswerRequest({ kind: "past_paper", operation: "save", ...ids, selectionRevision: 3 })?.selectionRevision, 3);
    assert.equal(parseObjectiveAnswerRequest({ kind: "mock", operation: "check", ...ids, selectionRevision: 9 })?.selectionRevision, null);
  });

  it("rejects bad kinds, operations, identifiers and revisions", () => {
    assert.equal(parseObjectiveAnswerRequest({ kind: "past_paper", operation: "check", ...ids }), null);
    assert.equal(parseObjectiveAnswerRequest({ kind: "theory", operation: "save", ...ids, selectionRevision: 1 }), null);
    assert.equal(parseObjectiveAnswerRequest({ kind: "mock", operation: "save", ...ids, attemptId: "x", selectionRevision: 1 }), null);
    for (const selectionRevision of [0, -1, 1.5, "2", 2 ** 31]) {
      assert.equal(parseObjectiveAnswerRequest({ kind: "learn", operation: "save", ...ids, selectionRevision }), null);
    }
    assert.equal(parseObjectiveAnswerRequest(null), null);
    assert.equal(parseObjectiveAnswerRequest([]), null);
  });
});

describe("isSameOriginRequest", () => {
  const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

  it("accepts a same-origin browser request, including behind a forwarding proxy", () => {
    assert.equal(isSameOriginRequest(headers({ origin: "https://exams.example", host: "exams.example", "sec-fetch-site": "same-origin" })), true);
    assert.equal(isSameOriginRequest(headers({ origin: "https://exams.example", host: "127.0.0.1:3000", "x-forwarded-host": "exams.example" })), true);
  });

  it("rejects cross-site and origin-less requests", () => {
    assert.equal(isSameOriginRequest(headers({ origin: "https://evil.example", host: "exams.example" })), false);
    assert.equal(isSameOriginRequest(headers({ origin: "https://exams.example", host: "exams.example", "sec-fetch-site": "cross-site" })), false);
    assert.equal(isSameOriginRequest(headers({ host: "exams.example" })), false);
    assert.equal(isSameOriginRequest(headers({ origin: "null", host: "exams.example" })), false);
  });
});

describe("question paging", () => {
  it("pairs questions and keeps a single final question for odd counts", () => {
    assert.deepEqual(questionPair(0, 5), [0, 1]);
    assert.deepEqual(questionPair(3, 5), [2, 3]);
    assert.deepEqual(questionPair(4, 5), [4]);
    assert.deepEqual(questionPair(0, 1), [0]);
  });

  it("moves between pairs when paired and between questions otherwise", () => {
    assert.equal(stepQuestion(1, 5, true, 1), 2);
    assert.equal(stepQuestion(3, 5, true, 1), 4);
    assert.equal(stepQuestion(4, 5, true, 1), null);
    assert.equal(stepQuestion(3, 5, true, -1), 0);
    assert.equal(stepQuestion(1, 5, true, -1), null);
    assert.equal(stepQuestion(3, 5, false, 1), 4);
    assert.equal(stepQuestion(0, 5, false, -1), null);
  });

  it("keeps the original paper number only when it differs from the session position", () => {
    assert.equal(objectiveOriginalNumber(12, 3), 12);
    assert.equal(objectiveOriginalNumber(3, 3), null);
    assert.equal(objectiveOriginalNumber(null, 1), null);
    assert.equal(objectiveOriginalNumber(undefined, 2), null);
  });
});
