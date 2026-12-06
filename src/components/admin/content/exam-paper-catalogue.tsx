"use client";

import { useState } from "react";

import { ExamPaperBulkList, type BulkPaperRow } from "@/components/admin/content/exam-paper-bulk-list";
import { ExamPaperFiltersBar } from "@/components/admin/content/exam-paper-filters";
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
}: {
  filters: ExamPaperFilters;
  subjects: AdminSubjectRow[];
  yearOptions: number[];
  total: number;
  rows: BulkPaperRow[];
  canChangeStatus: boolean;
}) {
  const [selecting, setSelecting] = useState(false);

  return (
    <>
      <ExamPaperFiltersBar
        filters={filters}
        subjects={subjects}
        yearOptions={yearOptions}
        resultCount={total}
        canSelect={canChangeStatus}
        selecting={selecting}
        onSelectingChange={(next) => setSelecting(next)}
      />
      {rows.length > 0 ? (
        <ExamPaperBulkList
          total={total}
          rows={rows}
          canChangeStatus={canChangeStatus}
          selecting={selecting}
          onSelectingChange={setSelecting}
        />
      ) : null}
    </>
  );
}
