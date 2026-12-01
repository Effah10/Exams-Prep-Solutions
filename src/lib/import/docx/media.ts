import type { Block, MediaRef } from "./wordml.ts";
import { resolveDocumentRelationships } from "./wordml.ts";
import type { ZipArchive } from "./zip.ts";

export type RecoveredDocxAsset = {
  key: string;
  paragraph: number;
  embedId: string;
  path: string;
  mime: string;
  bytes: Uint8Array;
  /** question | explanation | shared — set by extractor when attached. */
  role: "question" | "explanation" | "shared";
  alt: string;
};

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".emf": "image/emf",
  ".wmf": "image/wmf",
  ".svg": "image/svg+xml",
};

export function mimeForMediaPath(path: string) {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  return MIME[lower.slice(dot)] ?? "application/octet-stream";
}

/** Supported bitmap embeds and synthesised SVG diagrams we can attach without a document renderer. */
export function isRecoverableImageMime(mime: string) {
  return (
    mime === "image/png" ||
    mime === "image/jpeg" ||
    mime === "image/gif" ||
    mime === "image/bmp" ||
    mime === "image/svg+xml"
  );
}

export function collectBlockMediaRefs(blocks: Block[]): MediaRef[] {
  const refs: MediaRef[] = [];
  for (const block of blocks) {
    for (const ref of block.mediaRefs) refs.push(ref);
  }
  return refs;
}

export function resolveMediaRefs(
  zip: ZipArchive,
  refs: MediaRef[],
  relsXml: string | null,
): RecoveredDocxAsset[] {
  const rels = resolveDocumentRelationships(relsXml);
  const out: RecoveredDocxAsset[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const target = rels.get(ref.embedId);
    if (!target) continue;
    const path = target.startsWith("word/") ? target : `word/${target.replace(/^\.\//, "")}`;
    const key = `${ref.paragraph}:${ref.embedId}:${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bytes = zip.bytes(path);
    if (!bytes || !bytes.byteLength) continue;
    const mime = mimeForMediaPath(path);
    out.push({
      key,
      paragraph: ref.paragraph,
      embedId: ref.embedId,
      path,
      mime,
      bytes,
      role: "question",
      alt: `Diagram from paragraph ${ref.paragraph}`,
    });
  }
  return out;
}

export function attachMediaTargets(blocks: Block[], relsXml: string | null) {
  const rels = resolveDocumentRelationships(relsXml);
  for (const block of blocks) {
    for (const ref of block.mediaRefs) {
      const target = rels.get(ref.embedId);
      if (target) ref.target = target.replace(/^\.\//, "");
    }
  }
}
