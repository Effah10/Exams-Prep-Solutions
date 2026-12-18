import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  // Local browser automation sometimes opens 127.0.0.1 while `next dev` advertises localhost.
  allowedDevOrigins: ["127.0.0.1"],
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas", "pdfkit"],
  // pdf.js reads fonts and the Node fake-worker module by path after the build.
  // The tracer follows pdf.mjs but can omit its sibling pdf.worker.mjs and fonts.
  outputFileTracingIncludes: {
    "/student/payments/receipt/*/pdf": [
      "./public/brand/exam-prep-solutions-logo-horizontal.png",
      "./node_modules/@fontsource/inter/files/inter-latin-*-normal.woff",
    ],
    "/api/admin/tutor-pdf-page/[originalId]/[page]": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/api/admin/tutor-curriculum-pdf-page/[fileId]/[page]": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/api/dev/tutor-pdf-page/[page]": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/api/dev/tutor-pdf-extract": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/admin/tutor-sources": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/admin/tutor-sources/new": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/admin/tutor-sources/import": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/admin/tutor-sources/[sourceId]": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/admin/tutor-sources/original/[originalId]": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/admin/tutor-sources/curriculum/[fileId]": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
  },
  experimental: {
    // Hosting builds from a fresh clone, so a persisted Turbopack build cache would never be read.
    turbopackFileSystemCacheForBuild: false,
    serverActions: {
      // Small PDF staging stays under 1.5 MB. Larger PDFs use signed private storage, not this body limit.
      // Kept at 12mb for DOCX import and small tutor originals; do not raise to cover curriculum PDFs.
      bodySizeLimit: "12mb",
    },
  },
};

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);
