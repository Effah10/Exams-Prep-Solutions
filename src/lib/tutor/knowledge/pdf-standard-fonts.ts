import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** pdf.js reads these by basename from standardFontDataUrl. One missing file becomes an extract-time failure. */
const REQUIRED_FONT_FILES = [
  "LiberationSans-Regular.ttf",
  "LiberationSans-Bold.ttf",
  "LiberationSans-Italic.ttf",
  "LiberationSans-BoldItalic.ttf",
  "FoxitFixed.pfb",
  "FoxitFixedBold.pfb",
  "FoxitFixedItalic.pfb",
  "FoxitFixedBoldItalic.pfb",
  "FoxitSerif.pfb",
  "FoxitSerifBold.pfb",
  "FoxitSerifItalic.pfb",
  "FoxitSerifBoldItalic.pfb",
  "FoxitSymbol.pfb",
  "FoxitDingbats.pfb",
] as const;

export type TutorPdfFontResolution =
  | { ok: true; directory: string; source: string }
  | { ok: false; tried: string[]; cwd: string; missing?: string[] };

function withTrailingSep(directory: string) {
  return directory.endsWith(path.sep) ? directory : `${directory}${path.sep}`;
}

function tryDirectory(directory: string, tried: string[]) {
  tried.push(directory);
  const missing = REQUIRED_FONT_FILES.filter((name) => !existsSync(path.join(directory, name)));
  if (missing.length > 0) {
    tried.push(`${directory}:missing:${missing.join(",")}`);
    return null;
  }
  return withTrailingSep(directory);
}

/**
 * pdf.js on Node reads each standard font with fs.readFile(directory + filename).
 * A file URL is not a path it can open. The production bundler rewrites a static
 * require.resolve("pdfjs-dist/package.json") into a numeric module id, so resolution
 * uses process.cwd() first, then a dynamically built createRequire lookup, then
 * paths near this module for traced/standalone layouts.
 */
export function resolveTutorPdfStandardFonts(): TutorPdfFontResolution {
  const tried: string[] = [];
  const cwd = process.cwd();

  const fromCwd = tryDirectory(path.join(cwd, "node_modules", "pdfjs-dist", "standard_fonts"), tried);
  if (fromCwd) return { ok: true, directory: fromCwd, source: "cwd" };

  try {
    const require = createRequire(import.meta.url);
    // Built dynamically so webpack cannot rewrite resolve() to a numeric module id.
    const packageJson = require.resolve(["pdfjs-dist", "package.json"].join("/"));
    const fromPackage = tryDirectory(path.join(path.dirname(packageJson), "standard_fonts"), tried);
    if (fromPackage) return { ok: true, directory: fromPackage, source: "createRequire" };
  } catch {
    tried.push("createRequire:pdfjs-dist/package.json");
  }

  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    for (const candidate of [
      path.join(here, "..", "..", "..", "..", "node_modules", "pdfjs-dist", "standard_fonts"),
      path.join(here, "..", "..", "..", "node_modules", "pdfjs-dist", "standard_fonts"),
      path.join(here, "node_modules", "pdfjs-dist", "standard_fonts"),
    ]) {
      const hit = tryDirectory(path.normalize(candidate), tried);
      if (hit) return { ok: true, directory: hit, source: "module-relative" };
    }
  } catch {
    tried.push("import.meta.url");
  }

  return { ok: false, tried, cwd };
}

/**
 * Returns the standard-fonts directory with a trailing separator for pdf.js.
 * Throws TutorPdfConfigurationError when fonts cannot be opened on this server.
 */
export function tutorPdfStandardFontDataUrl(): string {
  const resolved = resolveTutorPdfStandardFonts();
  if (!resolved.ok) {
    throw Object.assign(new Error("pdfjs-dist standard fonts are not available"), {
      name: "TutorPdfConfigurationError",
      tried: resolved.tried,
      cwd: resolved.cwd,
    });
  }
  return resolved.directory;
}
