"use client";

import { useState } from "react";

import { ExamPaperBulkList, type BulkPaperRow } from "@/components/admin/content/exam-paper-bulk-list";
import { ExamGroupAssociation } from "@/components/admin/content/exam-group-association";
import { ExamPaperFiltersBar } from "@/components/admin/content/exam-paper-filters";
import styles from "@/components/admin/content/exam-paper.module.css";
import type { ExamPaperFilters } from "@/lib/content/exam-paper-rules";
import type { AdminSubjectRow } from "@/lib/content/manage-rules";

/** Client shell so filter count + select checkbox share state with the results table. */
export function ExamPaperCatalogue({
  filters,
  subjects,
  yearOptions,
  total,
  rows,
  canChangeStatus,
  groups = [],
  groupTotal = 0,
}: {
  filters: ExamPaperFilters;
  subjects: AdminSubjectRow[];
  yearOptions: number[];
  total: number;
  rows: BulkPaperRow[];
  canChangeStatus: boolean;
  groups?: Array<{ key: string; paperIds: string[]; subjectName: string; year: number | null; session: string | null; countryCode?: string | null; structureConfirmed: boolean; expectedCount: number | null; confirmedGroupId: string | null; availableCount?: number; publishedCount?: number; draftCount?: number; expectedComponents?: string[]; linkedComponents?: string[] }>;
  groupTotal?: number;
}) {
  const [selecting, setSelecting] = useState(false);

  return (
    <>
      <div className={styles.catalogueActions}>
        <ExamGroupAssociation canEdit={canChangeStatus} subjects={subjects} yearOptions={yearOptions} />
      </div>
      <ExamPaperFiltersBar
        filters={filters}
        subjects={subjects}
        yearOptions={yearOptions}
        resultCount={total}
        canSelect={canChangeStatus && rows.length > 0}
        selecting={selecting}
        onSelectingChange={(next) => setSelecting(next)}
      />
      {rows.length > 0 ? (
        <ExamPaperBulkList
          total={total}
          rows={rows}
          groups={groups}
          groupTotal={groupTotal}
          canChangeStatus={canChangeStatus}
          selecting={selecting}
          onSelectingChange={setSelecting}
        />
      ) : null}
    </>
  );
}
