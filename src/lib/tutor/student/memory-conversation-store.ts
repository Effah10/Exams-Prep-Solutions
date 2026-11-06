/**
 * In-memory conversation store for Stages C2.1–C2.2 unit tests.
 * Mirrors ownership, tip parents, idempotency, titles, versions, and branch.
 */

import type {
  TutorAnswerVersion,
  TutorConversation,
  TutorConversationStore,
  TutorConversationSummary,
  TutorConversationTurn,
} from "./conversation.ts";
import { titleFromFirstQuestion } from "./conversation.ts";

type StoredTurn = TutorConversationTurn & { seq: number };

type StoredVersion = TutorAnswerVersion;

export class MemoryTutorConversationStore implements TutorConversationStore {
  readonly conversations: TutorConversation[] = [];
  readonly turns: StoredTurn[] = [];
  readonly versions: StoredVersion[] = [];
  private readonly nextSeq = new Map<string, number>();

  async create(studentId: string): Promise<TutorConversation> {
    const now = new Date().toISOString();
    const conversation: TutorConversation = {
      id: crypto.randomUUID(),
      studentId,
      title: null,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.push(conversation);
    this.nextSeq.set(conversation.id, 1);
    return { ...conversation };
  }

  async getOwned(studentId: string, conversationId: string): Promise<TutorConversation | null> {
    const found = this.conversations.find((row) => row.id === conversationId);
    if (!found) return null;
    if (found.studentId !== studentId) throw new Error("TUTOR_FORBIDDEN");
    return { ...found };
  }

  async listConversations(studentId: string, limit = 30): Promise<TutorConversationSummary[]> {
    return this.conversations
      .filter((row) => row.studentId === studentId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, Math.max(1, Math.min(limit, 50)))
      .map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
  }

  async listTurns(
    studentId: string,
    conversationId: string,
    options?: { limit?: number; beforeSeq?: number | null },
  ): Promise<{ turns: TutorConversationTurn[]; hasMore: boolean }> {
    await this.getOwned(studentId, conversationId);
    const limit = Math.max(1, Math.min(options?.limit ?? 16, 40));
    const beforeSeq = options?.beforeSeq ?? null;
    const all = this.turns
      .filter(
        (turn) =>
          turn.conversationId === conversationId &&
          turn.studentId === studentId &&
          (beforeSeq == null || turn.seq < beforeSeq),
      )
      .sort((left, right) => right.seq - left.seq);
    const page = all.slice(0, limit).reverse();
    const minSeq = page[0]?.seq;
    const hasMore =
      minSeq != null &&
      this.turns.some(
        (turn) => turn.conversationId === conversationId && turn.studentId === studentId && turn.seq < minSeq,
      );
    return {
      turns: page.map((turn) => ({ ...turn, citationIds: [...turn.citationIds], result: turn.result })),
      hasMore,
    };
  }

  async appendTurns(
    studentId: string,
    conversationId: string,
    turns: readonly Omit<TutorConversationTurn, "conversationId" | "studentId" | "createdAt">[],
  ): Promise<TutorConversationTurn[]> {
    await this.getOwned(studentId, conversationId);
    const conversation = this.conversations.find((row) => row.id === conversationId);
    if (!conversation || conversation.studentId !== studentId) throw new Error("TUTOR_FORBIDDEN");
    if (turns.length < 1 || turns.length > 4) throw new Error("TUTOR_INVALID");

    const ids = turns.map((turn) => turn.id);
    if (new Set(ids).size !== ids.length) throw new Error("TUTOR_INVALID");

    const existing = ids
      .map((id) => this.turns.find((turn) => turn.id === id) ?? null)
      .filter((turn): turn is StoredTurn => turn != null);

    if (existing.length === turns.length) {
      for (let index = 0; index < turns.length; index += 1) {
        const incoming = turns[index]!;
        const row = existing[index]!;
        if (
          row.conversationId !== conversationId ||
          row.studentId !== studentId ||
          row.role !== incoming.role ||
          row.questionText !== incoming.questionText ||
          row.retrievalQuestion !== incoming.retrievalQuestion ||
          row.subjectId !== incoming.subjectId ||
          row.parentTurnId !== incoming.parentTurnId ||
          row.runId !== incoming.runId ||
          row.answerText !== incoming.answerText ||
          JSON.stringify(row.citationIds) !== JSON.stringify(incoming.citationIds)
        ) {
          throw new Error("TUTOR_CONFLICT");
        }
      }
      return existing.map((turn) => ({ ...turn, citationIds: [...turn.citationIds] }));
    }
    if (existing.length > 0) throw new Error("TUTOR_CONFLICT");

    const conversationTurns = this.turns
      .filter((turn) => turn.conversationId === conversationId)
      .sort((left, right) => left.seq - right.seq);
    let tipId = conversationTurns.at(-1)?.id ?? null;
    let seq = this.nextSeq.get(conversationId) ?? conversationTurns.length + 1;
    const created: StoredTurn[] = [];
    const batchIds = new Set<string>();

    for (const turn of turns) {
      if (!turn.retrievalQuestion?.trim()) throw new Error("TUTOR_INVALID");
      if (turn.role === "user") {
        if (turn.answerText != null || turn.runId != null || turn.citationIds.length > 0) {
          throw new Error("TUTOR_INVALID");
        }
      } else if (!turn.answerText?.trim()) {
        throw new Error("TUTOR_INVALID");
      }

      if (turn.parentTurnId == null) {
        if (tipId != null) throw new Error("TUTOR_STALE_PARENT");
      } else if (!batchIds.has(turn.parentTurnId)) {
        if (tipId !== turn.parentTurnId) throw new Error("TUTOR_STALE_PARENT");
        const parent = this.turns.find((row) => row.id === turn.parentTurnId);
        if (!parent || parent.conversationId !== conversationId || parent.studentId !== studentId) {
          throw new Error("TUTOR_INVALID");
        }
      }

      const stored: StoredTurn = {
        ...turn,
        conversationId,
        studentId,
        seq,
        activeVersion: turn.role === "assistant" ? 1 : null,
        citationIds: [...turn.citationIds],
        createdAt: new Date().toISOString(),
      };
      this.turns.push(stored);
      created.push(stored);
      batchIds.add(stored.id);
      tipId = stored.id;
      seq += 1;

      if (turn.role === "user" && conversation.title == null) {
        conversation.title = titleFromFirstQuestion(turn.questionText, 120);
      }
      if (turn.role === "assistant" && turn.answerText) {
        this.versions.push({
          id: crypto.randomUUID(),
          turnId: stored.id,
          versionNumber: 1,
          runId: turn.runId,
          answerText: turn.answerText,
          citationIds: [...turn.citationIds],
          createdAt: stored.createdAt,
        });
      }
    }

    this.nextSeq.set(conversationId, seq);
    conversation.updatedAt = new Date().toISOString();
    return created.map((turn) => ({ ...turn, citationIds: [...turn.citationIds] }));
  }

  async appendAnswerVersion(
    studentId: string,
    conversationId: string,
    input: {
      assistantTurnId: string;
      versionId: string;
      runId: string | null;
      answerText: string;
      citationIds: readonly string[];
    },
  ): Promise<TutorAnswerVersion> {
    await this.getOwned(studentId, conversationId);
    const conversation = this.conversations.find((row) => row.id === conversationId);
    if (!conversation || conversation.studentId !== studentId) throw new Error("TUTOR_FORBIDDEN");
    const turn = this.turns.find((row) => row.id === input.assistantTurnId);
    if (!turn || turn.conversationId !== conversationId || turn.studentId !== studentId || turn.role !== "assistant") {
      throw new Error("TUTOR_FORBIDDEN");
    }
    const existing = this.versions.find((row) => row.id === input.versionId);
    if (existing) {
      if (
        existing.turnId !== input.assistantTurnId ||
        existing.answerText !== input.answerText ||
        existing.runId !== input.runId ||
        JSON.stringify(existing.citationIds) !== JSON.stringify([...input.citationIds])
      ) {
        throw new Error("TUTOR_CONFLICT");
      }
      return { ...existing, citationIds: [...existing.citationIds] };
    }
    const next =
      Math.max(0, ...this.versions.filter((row) => row.turnId === input.assistantTurnId).map((row) => row.versionNumber)) +
      1;
    const version: StoredVersion = {
      id: input.versionId,
      turnId: input.assistantTurnId,
      versionNumber: next,
      runId: input.runId,
      answerText: input.answerText,
      citationIds: [...input.citationIds],
      createdAt: new Date().toISOString(),
    };
    this.versions.push(version);
    turn.answerText = input.answerText;
    turn.citationIds = [...input.citationIds];
    turn.runId = input.runId;
    turn.activeVersion = next;
    conversation.updatedAt = new Date().toISOString();
    return { ...version, citationIds: [...version.citationIds] };
  }

  async listAnswerVersions(
    studentId: string,
    assistantTurnId: string,
  ): Promise<{ versions: TutorAnswerVersion[]; activeVersion: number | null }> {
    const turn = this.turns.find((row) => row.id === assistantTurnId);
    if (!turn) throw new Error("TUTOR_FORBIDDEN");
    if (turn.studentId !== studentId) throw new Error("TUTOR_FORBIDDEN");
    const versions = this.versions
      .filter((row) => row.turnId === assistantTurnId)
      .sort((left, right) => left.versionNumber - right.versionNumber)
      .map((row) => ({ ...row, citationIds: [...row.citationIds] }));
    return { versions, activeVersion: turn.activeVersion ?? null };
  }

  async setActiveAnswerVersion(
    studentId: string,
    assistantTurnId: string,
    versionNumber: number,
  ): Promise<TutorAnswerVersion & { activeVersion: number }> {
    const turn = this.turns.find((row) => row.id === assistantTurnId);
    if (!turn || turn.studentId !== studentId) throw new Error("TUTOR_FORBIDDEN");
    const version = this.versions.find(
      (row) => row.turnId === assistantTurnId && row.versionNumber === versionNumber,
    );
    if (!version) throw new Error("TUTOR_INVALID");
    turn.answerText = version.answerText;
    turn.citationIds = [...version.citationIds];
    turn.runId = version.runId;
    turn.activeVersion = version.versionNumber;
    return {
      ...version,
      citationIds: [...version.citationIds],
      activeVersion: version.versionNumber,
    };
  }

  async branchConversation(
    studentId: string,
    sourceConversationId: string,
    beforeUserTurnId: string,
    newConversationId: string,
  ): Promise<TutorConversation> {
    await this.getOwned(studentId, sourceConversationId);
    const cut = this.turns.find((row) => row.id === beforeUserTurnId);
    if (!cut || cut.conversationId !== sourceConversationId || cut.studentId !== studentId || cut.role !== "user") {
      throw new Error("TUTOR_INVALID");
    }
    if (this.conversations.some((row) => row.id === newConversationId)) throw new Error("TUTOR_CONFLICT");
    const now = new Date().toISOString();
    const conversation: TutorConversation = {
      id: newConversationId,
      studentId,
      title: null,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.push(conversation);
    const idMap = new Map<string, string>();
    let seq = 0;
    const earlier = this.turns
      .filter((row) => row.conversationId === sourceConversationId && row.seq < cut.seq)
      .sort((left, right) => left.seq - right.seq);
    for (const row of earlier) {
      seq += 1;
      const newId = crypto.randomUUID();
      idMap.set(row.id, newId);
      const copied: StoredTurn = {
        ...row,
        id: newId,
        conversationId: newConversationId,
        parentTurnId: row.parentTurnId ? (idMap.get(row.parentTurnId) ?? null) : null,
        seq,
        citationIds: [...row.citationIds],
        createdAt: now,
      };
      this.turns.push(copied);
      if (row.role === "user" && conversation.title == null) {
        conversation.title = titleFromFirstQuestion(row.questionText, 120);
      }
      if (row.role === "assistant") {
        const sourceVersions = this.versions.filter((version) => version.turnId === row.id);
        if (sourceVersions.length === 0 && row.answerText) {
          this.versions.push({
            id: crypto.randomUUID(),
            turnId: newId,
            versionNumber: 1,
            runId: row.runId,
            answerText: row.answerText,
            citationIds: [...row.citationIds],
            createdAt: now,
          });
        } else {
          for (const version of sourceVersions) {
            this.versions.push({
              ...version,
              id: crypto.randomUUID(),
              turnId: newId,
              citationIds: [...version.citationIds],
              createdAt: now,
            });
          }
        }
      }
    }
    this.nextSeq.set(newConversationId, seq + 1);
    return { ...conversation };
  }
}
