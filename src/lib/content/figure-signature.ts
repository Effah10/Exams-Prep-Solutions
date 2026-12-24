/**
 * Identifies a figure upload from its leading bytes. The browser-supplied MIME type is not
 * trusted: a file is accepted only when its signature is one of the supported image formats.
 */
export type FigureMime = "image/png" | "image/jpeg" | "image/gif" | "image/bmp" | "image/webp";

function matches(bytes: Uint8Array, signature: number[], offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

export function sniffFigureMime(bytes: Uint8Array): FigureMime | null {
  if (bytes.length < 12) return null;
  if (matches(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (matches(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (matches(bytes, [0x47, 0x49, 0x46, 0x38]) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "image/gif";
  if (matches(bytes, [0x42, 0x4d])) return "image/bmp";
  if (matches(bytes, [0x52, 0x49, 0x46, 0x46]) && matches(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}
