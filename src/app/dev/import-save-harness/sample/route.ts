import fs from "node:fs";
import path from "node:path";

import { notFound } from "next/navigation";

import { allowDevFixtures } from "@/app/dev/_fixtures/admin";

export const dynamic = "force-dynamic";

export function GET() {
  if (!allowDevFixtures() || !process.env.EPS_IMPORT_HARNESS_URL) notFound();
  const file = path.join(process.cwd(), "scripts", "local-026-save-verify", "sample.docx");
  if (!fs.existsSync(file)) notFound();
  return new Response(fs.readFileSync(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "content-disposition": "inline; filename=\"disposable-import.docx\"",
    },
  });
}
