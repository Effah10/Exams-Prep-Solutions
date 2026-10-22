import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"],
  experimental: {
    // Hosting builds from a fresh clone, so a persisted Turbopack build cache would never be read.
    turbopackFileSystemCacheForBuild: false,
    serverActions: {
      // Matches the 10 MB DOCX limit, plus multipart overhead.
      bodySizeLimit: "12mb",
    },
  },
};

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);
