"use client";

import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";

import { TutorCurriculumRange } from "@/components/admin/tutor/tutor-curriculum-range";
import { TutorSourceEditor, type TutorDeskApi } from "@/components/admin/tutor/tutor-source-editor";
import { revisionForSave, type TutorDeskSnapshot } from "@/lib/tutor/knowledge/desk-state.ts";
import { extractTutorPlainText } from "@/lib/tutor/knowledge/extract.ts";
import { previewTutorMatches } from "@/lib/tutor/knowledge/preview.ts";
import type { TutorKnowledgeDocument } from "@/lib/tutor/knowledge/types.ts";
import { validateTutorDraft, validateTutorRetrievalRequest } from "@/lib/tutor/knowledge/validate.ts";

export const FIXTURE_ORIGINAL = `--- page 2-3 ---
# Leaves
Plants make food using light in their leaves. ALPHAMARKER is a synthetic marker.

--- page ---
# Roots
Roots take in water. This section has no printed page.
`;

function staged(blank = false, pdf = false): TutorDeskSnapshot {
  const model: TutorDeskSnapshot = {
    original: {
      id: "f0540000-0000-4000-8000-000000000010",
      filename: pdf ? "synthetic-plant.pdf" : "synthetic-plant.txt",
      byteSize: new TextEncoder().encode(FIXTURE_ORIGINAL).byteLength,
      sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
    sourceId: null,
    versionId: null,
    versionNumber: null,
    approvedNumber: null,
    status: "staged",
    loadedRevision: null,
    extractionReviewed: !pdf,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "22222222-2222-4222-8222-222222222222",
    levelCode: "shs",
    languageCode: "en",
    documentTitle: "Synthetic plant note",
    resourceKind: "teaching_explanation",
    provenanceLabel: "Synthetic client note, not a downloaded curriculum",
    provenanceNote: "",
    sourceUri: "",
    sections: pdf
      ? [
        { sectionLabel: "PDF page 1", pageStart: 1, pageEnd: 1, bodyText: "Leaves caf\u00e9 sit in the left column." },
        { sectionLabel: "PDF page 3", pageStart: 3, pageEnd: 3, bodyText: "PDFMARKER is on the third file page." },
      ]
      : extractTutorPlainText(FIXTURE_ORIGINAL).sections,
  };
  if (!blank) return model;
  return {
    ...model,
    countryCode: "",
    curriculumCode: "",
    subjectId: "",
    levelCode: "",
    languageCode: "",
    resourceKind: "",
    documentTitle: "synthetic plant",
    provenanceLabel: "",
  };
}

function savedSnapshot(current: TutorDeskSnapshot, input: unknown, patch: Partial<TutorDeskSnapshot>): TutorDeskSnapshot {
  const row = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const text = (key: string, fallback: string) => typeof row[key] === "string" ? row[key] as string : fallback;
  return {
    ...current,
    countryCode: text("countryCode", current.countryCode),
    curriculumCode: text("curriculumCode", current.curriculumCode),
    subjectId: text("subjectId", current.subjectId),
    levelCode: text("levelCode", current.levelCode),
    languageCode: text("languageCode", current.languageCode),
    documentTitle: text("documentTitle", current.documentTitle),
    resourceKind: row.resourceKind === "syllabus_objective" || row.resourceKind === "teaching_explanation" ? row.resourceKind : current.resourceKind,
    provenanceLabel: text("provenanceLabel", current.provenanceLabel),
    provenanceNote: typeof row.provenanceNote === "string" ? row.provenanceNote : row.provenanceNote == null && "provenanceNote" in row ? "" : current.provenanceNote,
    sourceUri: typeof row.sourceUri === "string" ? row.sourceUri : row.sourceUri == null && "sourceUri" in row ? "" : current.sourceUri,
    sections: Array.isArray(row.sections) ? row.sections as TutorDeskSnapshot["sections"] : current.sections,
    ...patch,
  };
}

/** In-memory desk. It does not store a file and it does not call the database. */
export function TutorDeskFixture({
  canEdit,
  canPublish,
  basePath,
  blank = false,
  pdf = false,
  continued = false,
}: {
  canEdit: boolean;
  canPublish: boolean;
  basePath: string;
  blank?: boolean;
  pdf?: boolean;
  continued?: boolean;
}) {
  const t = useTranslations("admin.tutorSources");
  const serial = useRef(1);
  const [stored, setStored] = useState(() => staged(blank, pdf));
  const [view, setView] = useState(0);
  const [storedRevision, setStoredRevision] = useState<string | null>(null);
  const [fixtureEmptyPages, setFixtureEmptyPages] = useState<number[]>(pdf ? [2] : []);
  const [fixtureBlankPages, setFixtureBlankPages] = useState<number[]>([]);
  const api = useMemo<TutorDeskApi>(() => {
    const revision = () => {
      const next = serial.current.toString(16).padStart(64, "0");
      serial.current += 1;
      return next;
    };
    return {
      save: async (input) => {
        const parsed = validateTutorDraft(input);
        if (!parsed.ok) return { status: "error", code: parsed.code };
        const creating = stored.status !== "draft";
        if (!creating && parsed.value.expectedRevision !== storedRevision) return { status: "error", code: "stale" };
        if (creating && revisionForSave(stored.status, storedRevision) !== null) return { status: "error", code: "stale" };
        const contentSha256 = revision();
        const versionNumber = creating ? (stored.versionNumber ?? 0) + 1 : stored.versionNumber ?? 1;
        const next = savedSnapshot(stored, input, {
          sourceId: stored.sourceId ?? "f0540000-0000-4000-8000-000000000011",
          versionId: creating ? "f0540000-0000-4000-8000-000000000012" : stored.versionId,
          versionNumber,
          approvedNumber: stored.status === "approved" ? stored.versionNumber : stored.approvedNumber,
          status: "draft",
          loadedRevision: contentSha256,
          extractionReviewed: true,
        });
        setStored(next);
        setStoredRevision(contentSha256);
        return {
          status: "ok",
          sourceId: next.sourceId!,
          versionId: next.versionId!,
          versionNumber,
          contentSha256,
          linked: Boolean(stored.original),
        };
      },
      approve: async (_versionId, expected, options) => {
        // Fixture mirrors 085: document prepare → show scope → acknowledge exact hash → approve.
        if (stored.status === "approved" && expected === storedRevision) {
          return { status: "ok", contentSha256: expected, versionId: stored.versionId ?? undefined, versionNumber: stored.versionNumber ?? undefined };
        }
        if (stored.status !== "draft") return { status: "error", code: "invalid" };
        const live = (storedRevision ?? expected).toLowerCase();
        const ack = (options?.acknowledgedRevision ?? "").toLowerCase();
        const documentFlow = Boolean(options?.sourceId || options?.curriculumFileId);
        if (documentFlow && fixtureEmptyPages.length > 0) {
          return {
            status: "error",
            code: "incomplete",
            outcome: "incomplete",
            versionId: stored.versionId ?? "f0540000-0000-4000-8000-000000000012",
            contentSha256: live,
            preparedScope: {
              sectionCount: stored.sections.length,
              pageStart: 1,
              pageEnd: 3,
              emptyPages: fixtureEmptyPages,
              blankPages: fixtureBlankPages,
              gapPages: fixtureEmptyPages,
              hasUnexplainedGaps: true,
              completePrepared: false,
            },
          };
        }
        if (documentFlow && ack !== live) {
          return {
            status: "error",
            code: "stale",
            outcome: "revision_changed",
            versionId: stored.versionId ?? "f0540000-0000-4000-8000-000000000012",
            contentSha256: live,
            preparedScope: {
              sectionCount: stored.sections.length,
              pageStart: 1,
              pageEnd: 3,
              emptyPages: fixtureEmptyPages,
              blankPages: fixtureBlankPages,
              gapPages: [],
              hasUnexplainedGaps: false,
              completePrepared: true,
            },
          };
        }
        if (!documentFlow && expected !== storedRevision) return { status: "error", code: "stale" };
        const versionNumber = stored.versionNumber ?? 1;
        setStored({
          ...stored,
          status: "approved",
          approvedNumber: versionNumber,
          loadedRevision: live,
        });
        return { status: "ok", contentSha256: live, versionId: stored.versionId ?? undefined, versionNumber };
      },
      withdraw: async () => {
        setStored({ ...stored, status: "withdrawn" });
        return { status: "ok" };
      },
      loadLatest: async () => ({ status: "ok", model: { ...stored, loadedRevision: storedRevision } }),
      saveWorkspace: async (input) => {
        const row = input && typeof input === "object" ? (input as { documentTitle?: string; expectedRevision?: string | null }) : {};
        if (!row.documentTitle?.trim()) return { status: "error", code: "title" };
        if (stored.loadedRevision && row.expectedRevision !== stored.loadedRevision) return { status: "error", code: "stale" };
        const contentSha256 = revision();
        setStored(savedSnapshot(stored, input, { loadedRevision: contentSha256, status: "staged", extractionReviewed: true }));
        setStoredRevision(contentSha256);
        return { status: "ok", contentSha256 };
      },
      preview: async (input) => {
        const row = input && typeof input === "object" ? input as Record<string, unknown> : {};
        if (row.query === "fixture-search-failure") return { status: "error", code: "generic" };
        const parsed = validateTutorRetrievalRequest(input);
        if (!parsed.ok) return { status: "error", code: parsed.code };
        const kind = row.resourceKind === "syllabus_objective" || row.resourceKind === "teaching_explanation" ? row.resourceKind : "";
        const documents: TutorKnowledgeDocument[] = stored.status === "approved"
          ? stored.sections.map((section, index) => ({
              versionId: stored.versionId ?? "version",
              sectionId: `section-${index}`,
              sourceId: stored.sourceId ?? "source",
              documentTitle: stored.documentTitle,
              resourceKind: stored.resourceKind === "syllabus_objective" ? "syllabus_objective" as const : "teaching_explanation" as const,
              sectionLabel: section.sectionLabel,
              sectionOrder: index,
              pageStart: section.pageStart,
              pageEnd: section.pageEnd,
              countryCode: stored.countryCode,
              curriculumCode: stored.curriculumCode,
              subjectId: stored.subjectId,
              levelCode: stored.levelCode,
              languageCode: stored.languageCode,
              versionNumber: stored.versionNumber ?? 1,
              provenanceLabel: stored.provenanceLabel,
              status: "approved" as const,
              bodyText: section.bodyText,
            })).filter((document) => kind === "" || document.resourceKind === kind)
          : [];
        return { status: "ok", preview: previewTutorMatches(documents, parsed.value), approvedCount: documents.length };
      },
    };
  }, [stored, storedRevision, fixtureEmptyPages, fixtureBlankPages]);

  return (
    <div>
      {continued || pdf ? <p>Fixture review. PDF page 2 starts with no selectable text until confirmed blank.</p> : null}
      <TutorSourceEditor
        key={view}
        initial={stored}
        subjects={[
          { id: "11111111-1111-4111-8111-111111111111", name: "English Language" },
          { id: "22222222-2222-4222-8222-222222222222", name: "Mathematics" },
        ]}
        canEdit={canEdit}
        canPublish={canPublish}
        basePath={basePath}
        pageKind={pdf ? "pdf" : "text"}
        extractionNotes={pdf ? ["layout", "empty:2"] : []}
        pdfPagePath={pdf ? "/api/dev/tutor-pdf-page" : undefined}
        extractHref={continued ? `${basePath}?curriculum=1` : undefined}
        continuation={continued || pdf ? {
          fileId: "00000000-0000-4000-8000-000000000058",
          filename: "Fixture curriculum range",
          pageCount: 3,
          rangeStart: 1,
          rangeEnd: 3,
          ranges: [{ start: 1, end: 3, sourceId: "f0540000-0000-4000-8000-000000000301" }],
        } : null}
        documentSummary={pdf ? {
          displayStatus: "draft",
          extractedCount: 3,
          approvedCount: 0,
          blankCount: fixtureBlankPages.length,
          awaitingCount: Math.max(0, 3 - fixtureBlankPages.length - 0),
          fullyApproved: false,
          extractionComplete: true,
        } : null}
        initialEmptyPages={fixtureEmptyPages}
        initialBlankPages={fixtureBlankPages}
        readPageReview={async () => ({
          status: "ok" as const,
          emptyPages: fixtureEmptyPages,
          blankPages: fixtureBlankPages,
        })}
        confirmBlankPage={async (_fileId, page) => {
          if (!fixtureEmptyPages.includes(page)) return { status: "error" as const, code: "review" };
          const blankPages = [...new Set([...fixtureBlankPages, page])].sort((a, b) => a - b);
          const emptyPages = fixtureEmptyPages.filter((item) => item !== page);
          setFixtureBlankPages(blankPages);
          setFixtureEmptyPages(emptyPages);
          return { status: "ok" as const, page, blankPages, emptyPages };
        }}
        api={api}
      />
      {canEdit ? (
        <p>
          <button
            type="button"
            onClick={() => {
              const next = serial.current.toString(16).padStart(64, "c");
              serial.current += 1;
              setStoredRevision(next);
              setStored((current) => ({
                ...current,
                status: current.status === "staged" ? "draft" : current.status,
                loadedRevision: next,
                sections: current.sections.map((section, index) =>
                  index === 0 ? { ...section, bodyText: `${section.bodyText}\nLATEST SERVER TEXT` } : section,
                ),
              }));
            }}
          >
            {t("fixtureOtherEditor")}
          </button>
          {" "}
          <button type="button" onClick={() => setView((item) => item + 1)}>
            {t("fixtureReload")}
          </button>
        </p>
      ) : null}
    </div>
  );
}

/** Fixture controls for the continuation form. They do not read or store a curriculum PDF. */
export function TutorCurriculumContinuationFixture({ unused = false }: { unused?: boolean }) {
  const attempts = useRef(0);
  return (
    <div>
      <p>Fixture only. This screen does not read or store the Mathematics PDF.</p>
      <TutorCurriculumRange
        fileId="00000000-0000-4000-8000-000000000058"
        filename="Fixture curriculum range"
        pageCount={385}
        ranges={unused ? [] : [{ start: 301, end: 340, sourceId: "f0540000-0000-4000-8000-000000000301" }]}
        suggestion={unused ? { start: 1, end: 40 } : { start: 341, end: 380 }}
        sourceId={unused ? null : "f0540000-0000-4000-8000-000000000301"}
        canDelete={unused}
        extract={async (start, end) => {
          if (start === 341 && end === 380 && attempts.current === 0) {
            attempts.current += 1;
            return { status: "error", code: "busy" };
          }
          return { status: "ok", originalId: start === 381 ? "final-batch" : "next-batch" };
        }}
        hrefFor={() => "/dev/admin-tutor-sources/edit?pdf=1&continue=1"}
      />
    </div>
  );
}
