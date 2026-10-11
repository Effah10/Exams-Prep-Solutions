"use client";

import { ImportUploadForm } from "@/components/admin/import/import-upload-form";
import { ImportWorkspace } from "@/components/admin/import/import-workspace";
import {
  fixtureUpdateImportItemAction,
  fixtureUploadImportAction,
} from "@/app/dev/admin-import/actions";
import { DEV_IMPORT_FIXTURE, DEV_IMPORT_PAPERS, DEV_IMPORT_TOPICS } from "@/app/dev/admin-import/fixture";
import { DEV_THEORY_IMPORT_FIXTURE, DEV_THEORY_IMPORT_PAPERS, DEV_THEORY_IMPORT_SUBJECTS } from "@/app/dev/admin-import/theory-fixture";

export function DevImportClient({ layout = "objective" }: { layout?: "objective" | "theory" }) {
  if (layout === "theory") {
    return (
      <div data-testid="import-dev-theory">
        <ImportWorkspace
          batch={DEV_THEORY_IMPORT_FIXTURE}
          papers={DEV_THEORY_IMPORT_PAPERS}
          subjects={DEV_THEORY_IMPORT_SUBJECTS}
          topics={DEV_IMPORT_TOPICS}
          listHref="/dev/admin-import"
          updateItemAction={fixtureUpdateImportItemAction}
        />
      </div>
    );
  }
  return (
    <div data-testid="import-dev-page">
      <ImportUploadForm action={fixtureUploadImportAction} examPaperId={DEV_IMPORT_FIXTURE.examPaperId ?? undefined} />
      <p data-testid="import-upload-hint">Use a filename containing &quot;resume&quot; to simulate hash resume without live storage.</p>
      <ImportWorkspace
        batch={DEV_IMPORT_FIXTURE}
        papers={DEV_IMPORT_PAPERS}
        topics={DEV_IMPORT_TOPICS}
        listHref="/dev/admin-import"
        updateItemAction={fixtureUpdateImportItemAction}
      />
    </div>
  );
}
