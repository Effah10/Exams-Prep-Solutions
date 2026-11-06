import assert from "node:assert/strict";
import test from "node:test";

import {
  isShortTutorFollowUp,
  resolveTutorFollowUpRetrievalQuestion,
  titleFromFirstQuestion,
  tutorAnswerVersionIdForOperation,
  tutorConversationQuestionHashMaterial,
  tutorTurnIdsForOperation,
} from "./conversation.ts";
import { MemoryTutorConversationStore } from "./memory-conversation-store.ts";

test("short follow-ups are recognised without treating every short sentence as one", () => {
  assert.equal(isShortTutorFollowUp("Why?"), true);
  assert.equal(isShortTutorFollowUp("Why did you subtract 6?"), true);
  assert.equal(isShortTutorFollowUp("Show another example"), true);
  assert.equal(isShortTutorFollowUp("Explain more simply"), true);
  assert.equal(isShortTutorFollowUp("Explain the last step"), true);
  assert.equal(isShortTutorFollowUp("Solve 3x + 6 = 18."), false);
  assert.equal(isShortTutorFollowUp("Explain power in social studies"), false);
});

test("short follow-ups resolve retrieval to the previous question", () => {
  const resolved = resolveTutorFollowUpRetrievalQuestion({
    question: "Why did you subtract 6?",
    parentUserQuestion: "Solve 3x + 6 = 18.",
  });
  assert.equal(resolved.shortFollowUp, true);
  assert.equal(resolved.retrievalQuestion, "Solve 3x + 6 = 18.");
});

test("identical follow-up wording hashes differently across conversations", () => {
  const left = tutorConversationQuestionHashMaterial({
    question: "Why?",
    conversationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    parentTurnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  });
  const right = tutorConversationQuestionHashMaterial({
    question: "Why?",
    conversationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    parentTurnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  });
  assert.notEqual(left, right);
  assert.match(left, /^c2\.1:/);
});

test("conversation store rejects another student's access", async () => {
  const store = new MemoryTutorConversationStore();
  const owner = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";
  const conversation = await store.create(owner);
  await assert.rejects(() => store.getOwned(other, conversation.id), /TUTOR_FORBIDDEN/);
  await assert.rejects(() => store.listTurns(other, conversation.id), /TUTOR_FORBIDDEN/);
});

test("operation turn ids are stable for append retry", () => {
  const first = tutorTurnIdsForOperation("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  const second = tutorTurnIdsForOperation("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.deepEqual(first, second);
  assert.notEqual(first.userTurnId, first.assistantTurnId);
});

test("memory append is idempotent and rejects conflicting payloads", async () => {
  const store = new MemoryTutorConversationStore();
  const owner = "11111111-1111-4111-8111-111111111111";
  const conversation = await store.create(owner);
  const ids = tutorTurnIdsForOperation("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  const batch = [
    {
      id: ids.userTurnId,
      role: "user" as const,
      questionText: "Solve 3x + 6 = 18.",
      retrievalQuestion: "Solve 3x + 6 = 18.",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: null,
      runId: null,
      answerText: null,
      citationIds: [],
      result: null,
    },
    {
      id: ids.assistantTurnId,
      role: "assistant" as const,
      questionText: "Solve 3x + 6 = 18.",
      retrievalQuestion: "Solve 3x + 6 = 18.",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: ids.userTurnId,
      runId: null,
      answerText: "x = 4",
      citationIds: [],
      result: null,
    },
  ];
  const first = await store.appendTurns(owner, conversation.id, batch);
  const second = await store.appendTurns(owner, conversation.id, batch);
  assert.equal(first.length, 2);
  assert.equal(second.length, 2);
  assert.equal((await store.listTurns(owner, conversation.id)).turns.length, 2);
  await assert.rejects(
    () =>
      store.appendTurns(owner, conversation.id, [
        { ...batch[0]!, questionText: "Different question" },
        batch[1]!,
      ]),
    /TUTOR_CONFLICT/,
  );
});

test("Stage C2.2 title comes from the first question without a provider call", async () => {
  assert.equal(titleFromFirstQuestion("Solve 3x + 6 = 18."), "Solve 3x + 6 = 18.");
  const store = new MemoryTutorConversationStore();
  const owner = "11111111-1111-4111-8111-111111111111";
  const conversation = await store.create(owner);
  const ids = tutorTurnIdsForOperation("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
  await store.appendTurns(owner, conversation.id, [
    {
      id: ids.userTurnId,
      role: "user",
      questionText: "What is photosynthesis?",
      retrievalQuestion: "What is photosynthesis?",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: null,
      runId: null,
      answerText: null,
      citationIds: [],
      result: null,
    },
    {
      id: ids.assistantTurnId,
      role: "assistant",
      questionText: "What is photosynthesis?",
      retrievalQuestion: "What is photosynthesis?",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: ids.userTurnId,
      runId: null,
      answerText: "It is how plants make food.",
      citationIds: [],
      result: null,
    },
  ]);
  const owned = await store.getOwned(owner, conversation.id);
  assert.equal(owned?.title, "What is photosynthesis?");
  const listed = await store.listConversations(owner);
  assert.equal(listed[0]?.title, "What is photosynthesis?");
});

test("Stage C2.2 regenerate versions keep separate citations and active follow-up target", async () => {
  const store = new MemoryTutorConversationStore();
  const owner = "11111111-1111-4111-8111-111111111111";
  const conversation = await store.create(owner);
  const ids = tutorTurnIdsForOperation("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
  await store.appendTurns(owner, conversation.id, [
    {
      id: ids.userTurnId,
      role: "user",
      questionText: "Define osmosis.",
      retrievalQuestion: "Define osmosis.",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: null,
      runId: null,
      answerText: null,
      citationIds: [],
      result: null,
    },
    {
      id: ids.assistantTurnId,
      role: "assistant",
      questionText: "Define osmosis.",
      retrievalQuestion: "Define osmosis.",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: ids.userTurnId,
      runId: null,
      answerText: "Version one answer",
      citationIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
      result: null,
    },
  ]);
  const versionId = tutorAnswerVersionIdForOperation("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
  await store.appendAnswerVersion(owner, conversation.id, {
    assistantTurnId: ids.assistantTurnId,
    versionId,
    runId: null,
    answerText: "Version two answer",
    citationIds: ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
  });
  const listed = await store.listAnswerVersions(owner, ids.assistantTurnId);
  assert.equal(listed.versions.length, 2);
  assert.equal(listed.activeVersion, 2);
  await store.setActiveAnswerVersion(owner, ids.assistantTurnId, 1);
  const after = await store.listTurns(owner, conversation.id);
  const assistant = after.turns.find((turn) => turn.id === ids.assistantTurnId);
  assert.equal(assistant?.answerText, "Version one answer");
  assert.deepEqual(assistant?.citationIds, ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
  assert.equal(assistant?.activeVersion, 1);
});

test("Stage C2.2 edit branch keeps the original conversation intact", async () => {
  const store = new MemoryTutorConversationStore();
  const owner = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";
  const conversation = await store.create(owner);
  const first = tutorTurnIdsForOperation("ffffffff-ffff-4fff-8fff-ffffffffffff");
  const second = tutorTurnIdsForOperation("f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0");
  await store.appendTurns(owner, conversation.id, [
    {
      id: first.userTurnId,
      role: "user",
      questionText: "First question",
      retrievalQuestion: "First question",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: null,
      runId: null,
      answerText: null,
      citationIds: [],
      result: null,
    },
    {
      id: first.assistantTurnId,
      role: "assistant",
      questionText: "First question",
      retrievalQuestion: "First question",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: first.userTurnId,
      runId: null,
      answerText: "First answer",
      citationIds: [],
      result: null,
    },
  ]);
  await store.appendTurns(owner, conversation.id, [
    {
      id: second.userTurnId,
      role: "user",
      questionText: "Second question",
      retrievalQuestion: "Second question",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: first.assistantTurnId,
      runId: null,
      answerText: null,
      citationIds: [],
      result: null,
    },
    {
      id: second.assistantTurnId,
      role: "assistant",
      questionText: "Second question",
      retrievalQuestion: "Second question",
      subjectId: null,
      subjectSlug: null,
      subjectName: null,
      parentTurnId: second.userTurnId,
      runId: null,
      answerText: "Second answer",
      citationIds: [],
      result: null,
    },
  ]);
  const branchedId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  await store.branchConversation(owner, conversation.id, second.userTurnId, branchedId);
  assert.equal((await store.listTurns(owner, conversation.id)).turns.length, 4);
  assert.equal((await store.listTurns(owner, branchedId)).turns.length, 2);
  await assert.rejects(() => store.getOwned(other, conversation.id), /TUTOR_FORBIDDEN/);
  await assert.rejects(() => store.listTurns(other, conversation.id), /TUTOR_FORBIDDEN/);
});

test("Stage C2.2 older turns page with hasMore", async () => {
  const store = new MemoryTutorConversationStore();
  const owner = "11111111-1111-4111-8111-111111111111";
  const conversation = await store.create(owner);
  for (let index = 0; index < 3; index += 1) {
    const ids = tutorTurnIdsForOperation(`aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa0${index}`);
    const parent = index === 0 ? null : tutorTurnIdsForOperation(`aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa0${index - 1}`).assistantTurnId;
    await store.appendTurns(owner, conversation.id, [
      {
        id: ids.userTurnId,
        role: "user",
        questionText: `Q${index}`,
        retrievalQuestion: `Q${index}`,
        subjectId: null,
        subjectSlug: null,
        subjectName: null,
        parentTurnId: parent,
        runId: null,
        answerText: null,
        citationIds: [],
        result: null,
      },
      {
        id: ids.assistantTurnId,
        role: "assistant",
        questionText: `Q${index}`,
        retrievalQuestion: `Q${index}`,
        subjectId: null,
        subjectSlug: null,
        subjectName: null,
        parentTurnId: ids.userTurnId,
        runId: null,
        answerText: `A${index}`,
        citationIds: [],
        result: null,
      },
    ]);
  }
  const page = await store.listTurns(owner, conversation.id, { limit: 2 });
  assert.equal(page.turns.length, 2);
  assert.equal(page.hasMore, true);
  const earlier = await store.listTurns(owner, conversation.id, {
    limit: 4,
    beforeSeq: page.turns[0]?.seq ?? null,
  });
  assert.equal(earlier.turns.length, 4);
  assert.equal(earlier.hasMore, false);
});
