/**
 * Pure draft-reset preview parsing. Keeps the database-issued `expected`
 * fingerprint intact for admin_confirm_draft_reset comparison.
 */

export type DraftResetMode = "import" | "paper";

export type DraftResetCounts = {
  uploads: number;
  imports: number;
  memberships: number;
  questionsToDelete: number;
  questionsToKeep: number;
};

export type DraftResetPaperSummary = {
  id: string;
  subjectId: string | null;
  subjectName: string | null;
  year: number | null;
  session: string | null;
  paperType: string | null;
  status: string;
  title: string | null;
};

export type DraftResetImportSummary = {
  id: string;
  filename: string;
  status: string;
  itemCount: number;
  storagePath: string | null;
};

export type DraftResetQuestionRow = {
  questionId: string;
  itemId: string | null;
  batchId: string | null;
  sourceNumber: string | null;
  reason?: string;
};

export type DraftResetLive = {
  paper: { id: string; status: string; title: string | null; year: number | null; session: string | null } | null;
  questions: Array<{ id: string; status: string; sourceNumber: string | null }>;
};

/** Opaque DB fingerprint — must round-trip unchanged into admin_confirm_draft_reset. */
export type DraftResetExpected = Record<string, unknown>;

export type DraftResetPreview = {
  mode: DraftResetMode;
  block: string | null;
  paper: DraftResetPaperSummary | null;
  imports: DraftResetImportSummary[];
  sharedImports: Array<{ id: string; filename: string; reason: string }>;
  counts: DraftResetCounts;
  questionsToDelete: DraftResetQuestionRow[];
  questionsToKeep: DraftResetQuestionRow[];
  live: DraftResetLive | null;
  expected: DraftResetExpected;
};

export class DraftResetPreviewParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftResetPreviewParseError";
  }
}

export function parseDraftResetCounts(raw: unknown): DraftResetCounts {
  const counts = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    uploads: Number(counts.uploads ?? 0),
    imports: Number(counts.imports ?? 0),
    memberships: Number(counts.memberships ?? 0),
    questionsToDelete: Number(counts.questionsToDelete ?? 0),
    questionsToKeep: Number(counts.questionsToKeep ?? 0),
  };
}

/**
 * Preserve the complete database-issued expected snapshot.
 * Rejects missing/non-object values. Does not rebuild or drop fingerprint fields.
 */
export function parseDraftResetExpected(raw: unknown): DraftResetExpected {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DraftResetPreviewParseError("missing_or_malformed_expected");
  }
  try {
    return JSON.parse(JSON.stringify(raw)) as DraftResetExpected;
  } catch {
    throw new DraftResetPreviewParseError("missing_or_malformed_expected");
  }
}

export function parseDraftResetPreview(payload: Record<string, unknown>): DraftResetPreview {
  const paperRaw = payload.paper;
  const paper =
    paperRaw && typeof paperRaw === "object"
      ? {
          id: String((paperRaw as { id?: string }).id ?? ""),
          subjectId: (paperRaw as { subjectId?: string | null }).subjectId
            ? String((paperRaw as { subjectId?: string }).subjectId)
            : null,
          subjectName: (paperRaw as { subjectName?: string | null }).subjectName
            ? String((paperRaw as { subjectName?: string }).subjectName)
            : null,
          year:
            (paperRaw as { year?: number | null }).year == null
              ? null
              : Number((paperRaw as { year?: number }).year),
          session: (paperRaw as { session?: string | null }).session
            ? String((paperRaw as { session?: string }).session)
            : null,
          paperType: (paperRaw as { paperType?: string | null }).paperType
            ? String((paperRaw as { paperType?: string }).paperType)
            : null,
          status: String((paperRaw as { status?: string }).status ?? ""),
          title: (paperRaw as { title?: string | null }).title ? String((paperRaw as { title?: string }).title) : null,
        }
      : null;

  const imports = Array.isArray(payload.imports)
    ? payload.imports.flatMap((row) => {
        if (!row || typeof row !== "object") return [];
        const entry = row as Record<string, unknown>;
        return [
          {
            id: String(entry.id ?? ""),
            filename: String(entry.filename ?? ""),
            status: String(entry.status ?? ""),
            itemCount: Number(entry.itemCount ?? 0),
            storagePath: entry.storagePath ? String(entry.storagePath) : null,
          },
        ];
      })
    : [];

  const sharedImports = Array.isArray(payload.sharedImports)
    ? payload.sharedImports.flatMap((row) => {
        if (!row || typeof row !== "object") return [];
        const entry = row as Record<string, unknown>;
        return [
          {
            id: String(entry.id ?? ""),
            filename: String(entry.filename ?? ""),
            reason: String(entry.reason ?? ""),
          },
        ];
      })
    : [];

  const mapQuestionRows = (rows: unknown): DraftResetQuestionRow[] =>
    Array.isArray(rows)
      ? rows.flatMap((row) => {
          if (!row || typeof row !== "object") return [];
          const entry = row as Record<string, unknown>;
          return [
            {
              questionId: String(entry.questionId ?? ""),
              itemId: entry.itemId ? String(entry.itemId) : null,
              batchId: entry.batchId ? String(entry.batchId) : null,
              sourceNumber: entry.sourceNumber == null ? null : String(entry.sourceNumber),
              reason: entry.reason ? String(entry.reason) : undefined,
            },
          ];
        })
      : [];

  const expected = parseDraftResetExpected(payload.expected);

  const liveRaw = payload.live;
  let live: DraftResetLive | null = null;
  if (liveRaw && typeof liveRaw === "object") {
    const liveObj = liveRaw as Record<string, unknown>;
    const paperLive =
      liveObj.paper && typeof liveObj.paper === "object" ? (liveObj.paper as Record<string, unknown>) : null;
    live = {
      paper: paperLive
        ? {
            id: String(paperLive.id ?? ""),
            status: String(paperLive.status ?? ""),
            title: paperLive.title ? String(paperLive.title) : null,
            year: paperLive.year == null ? null : Number(paperLive.year),
            session: paperLive.session ? String(paperLive.session) : null,
          }
        : null,
      questions: Array.isArray(liveObj.questions)
        ? liveObj.questions.flatMap((row) => {
            if (!row || typeof row !== "object") return [];
            const entry = row as Record<string, unknown>;
            return [
              {
                id: String(entry.id ?? ""),
                status: String(entry.status ?? ""),
                sourceNumber: entry.sourceNumber == null ? null : String(entry.sourceNumber),
              },
            ];
          })
        : [],
    };
  }

  return {
    mode: payload.mode === "paper" ? "paper" : "import",
    block: payload.block == null ? null : String(payload.block),
    paper,
    imports,
    sharedImports,
    counts: parseDraftResetCounts(payload.counts),
    questionsToDelete: mapQuestionRows(payload.questionsToDelete),
    questionsToKeep: mapQuestionRows(payload.questionsToKeep),
    live,
    expected,
  };
}
