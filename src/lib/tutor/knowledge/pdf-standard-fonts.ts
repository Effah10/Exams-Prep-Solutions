import { existsSync } from "node:fs";
import path from "node:path";

const FONT_FILE = "LiberationSans-Regular.ttf";

/**
 * pdf.js on Node reads each standard font with fs.readFile(directory + filename).
 * A file URL is not a path it can open, and require.resolve is rewritten to a
 * numeric module id by the production bundler, so this uses the installed directory.
 */
export function tutorPdfStandardFontDataUrl(): string {
  const fonts = path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts");
  if (!existsSync(path.join(fonts, FONT_FILE))) {
    throw new Error("pdfjs-dist standard fonts are not available");
  }
  return fonts.endsWith(path.sep) ? fonts : `${fonts}${path.sep}`;
}
