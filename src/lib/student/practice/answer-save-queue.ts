import type { PracticeSelectionSnapshot } from "./types.ts";

export type AnswerSaveRequest = { attemptQuestionId: string; optionId: string; revision: number };

type AnswerSaveOk = { status: "ok"; selection: PracticeSelectionSnapshot; selectionRevision: number; ignoredStale: boolean };

export type AnswerSaveResult<Closed extends { status: "closed" }> =
  | AnswerSaveOk
  | Closed
  | { status: "error"; code: string };

export type AnswerSaveState = { status: "saving" } | { status: "saved" } | { status: "error"; code: string };

export type AnswerSaveQueueOptions<Closed extends { status: "closed" }> = {
  initialRevisions: Iterable<readonly [string, number]>;
  send: (request: AnswerSaveRequest) => Promise<AnswerSaveResult<Closed>>;
  onState: (attemptQuestionId: string, state: AnswerSaveState) => void;
  /** The server already holds a newer selection than anything pending here; show it instead. */
  onAdopt: (attemptQuestionId: string, selection: PracticeSelectionSnapshot, revision: number) => void;
  onClosed: (result: Closed) => void;
};

type Pending = { optionId: string; revision: number };
type Entry = { latest: Pending | null; running: Promise<void> | null };

/**
 * Background persistence for editable objective answers.
 * Each question has at most one request in flight; choices made meanwhile collapse to the newest, which is sent next.
 * Questions save independently. Every choice carries a higher revision, and the server ignores anything not newer than
 * what it stores, so a slow older request can never replace a newer choice.
 */
export class AnswerSaveQueue<Closed extends { status: "closed" }> {
  private readonly options: AnswerSaveQueueOptions<Closed>;
  private readonly revisions: Map<string, number>;
  private readonly entries = new Map<string, Entry>();
  private closed = false;

  constructor(options: AnswerSaveQueueOptions<Closed>) {
    this.options = options;
    this.revisions = new Map(options.initialRevisions);
  }

  /** Records a choice and returns its revision, or null once the attempt has closed. */
  select(attemptQuestionId: string, optionId: string): number | null {
    if (this.closed) return null;
    const revision = (this.revisions.get(attemptQuestionId) ?? 0) + 1;
    this.revisions.set(attemptQuestionId, revision);
    const entry = this.entries.get(attemptQuestionId) ?? { latest: null, running: null };
    this.entries.set(attemptQuestionId, entry);
    entry.latest = { optionId, revision };
    this.options.onState(attemptQuestionId, { status: "saving" });
    if (!entry.running) entry.running = this.run(attemptQuestionId, entry);
    return revision;
  }

  /** Resends the newest unsaved choice for a question whose last save failed. */
  retry(attemptQuestionId: string) {
    const entry = this.entries.get(attemptQuestionId);
    if (this.closed || !entry?.latest || entry.running) return;
    this.options.onState(attemptQuestionId, { status: "saving" });
    entry.running = this.run(attemptQuestionId, entry);
  }

  hasUnsaved() {
    for (const entry of this.entries.values()) if (entry.latest) return true;
    return false;
  }

  isClosed() {
    return this.closed;
  }

  /** Waits for every save to settle. Questions still unsaved afterwards are returned as failed. */
  async flush({ retryFailed = false } = {}): Promise<{ closed: boolean; failed: string[] }> {
    if (retryFailed) for (const id of this.entries.keys()) this.retry(id);
    for (;;) {
      const running = [...this.entries.values()].flatMap((entry) => (entry.running ? [entry.running] : []));
      if (running.length === 0) break;
      await Promise.all(running);
    }
    const failed = [...this.entries].filter(([, entry]) => entry.latest).map(([id]) => id);
    return { closed: this.closed, failed };
  }

  private async run(attemptQuestionId: string, entry: Entry) {
    try {
      while (entry.latest && !this.closed) {
        const sending = entry.latest;
        let result: AnswerSaveResult<Closed>;
        try {
          result = await this.options.send({ attemptQuestionId, optionId: sending.optionId, revision: sending.revision });
        } catch {
          result = { status: "error", code: "save_failed" };
        }
        if (result.status === "closed") {
          this.closed = true;
          this.options.onClosed(result as Closed);
          return;
        }
        if (result.status === "error") {
          this.options.onState(attemptQuestionId, { status: "error", code: result.code });
          return;
        }
        const ok = result as AnswerSaveOk;
        const superseded = entry.latest !== sending;
        if (ok.ignoredStale) {
          this.revisions.set(attemptQuestionId, Math.max(this.revisions.get(attemptQuestionId) ?? 0, ok.selectionRevision));
          if (superseded) continue;
          entry.latest = null;
          this.options.onAdopt(attemptQuestionId, ok.selection, ok.selectionRevision);
          this.options.onState(attemptQuestionId, { status: "saved" });
          return;
        }
        if (superseded) continue;
        entry.latest = null;
        this.options.onState(attemptQuestionId, { status: "saved" });
      }
    } finally {
      entry.running = null;
    }
  }
}
