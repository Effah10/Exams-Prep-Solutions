import { inflateRawSync } from "node:zlib";

/** Limits applied before any entry is inflated, so a hostile archive fails fast. */
export type ZipLimits = {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
};

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 2000,
  maxEntryBytes: 32 * 1024 * 1024,
  maxTotalBytes: 128 * 1024 * 1024,
};

export class ZipError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type Entry = { name: string; method: number; compressedSize: number; size: number; offset: number; flags: number };

export type ZipArchive = {
  names: string[];
  has(name: string): boolean;
  /** Returns the entry as UTF-8 text, or null when it does not exist. */
  text(name: string): string | null;
  /** Returns the entry bytes, or null when it does not exist. */
  bytes(name: string): Uint8Array | null;
};

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/**
 * Minimal read-only ZIP reader for DOCX packages (stored and deflated entries only).
 * Rejects ZIP64, encryption, unsafe paths and archives that exceed the limits.
 */
export function readZip(input: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): ZipArchive {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < 22) throw new ZipError("not_zip", "The file is too small to be a DOCX package.");

  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError("not_zip", "The file is not a ZIP-based DOCX package.");

  const count = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirOffset === 0xffffffff) throw new ZipError("zip64", "ZIP64 packages are not supported.");
  if (count > limits.maxEntries) throw new ZipError("too_many_entries", `The package has more than ${limits.maxEntries} parts.`);
  if (dirOffset + dirSize > buf.length) throw new ZipError("corrupt", "The package directory is truncated.");

  const entries = new Map<string, Entry>();
  let total = 0;
  let p = dirOffset;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL) throw new ZipError("corrupt", "The package directory is damaged.");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x1) throw new ZipError("encrypted", "Password-protected documents are not supported.");
    if (name.startsWith("/") || name.includes("..") || name.includes("\\")) throw new ZipError("unsafe_path", "The package contains an unsafe part name.");
    if (size > limits.maxEntryBytes) throw new ZipError("entry_too_large", `The part ${name} is too large.`);
    total += size;
    if (total > limits.maxTotalBytes) throw new ZipError("too_large", "The package expands beyond the allowed size.");
    entries.set(name, { name, method, compressedSize, size, offset, flags });
  }

  const read = (entry: Entry): Buffer => {
    const o = entry.offset;
    if (o + 30 > buf.length || buf.readUInt32LE(o) !== LOCAL) throw new ZipError("corrupt", `The part ${entry.name} is damaged.`);
    const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
    const end = start + entry.compressedSize;
    if (end > buf.length) throw new ZipError("corrupt", `The part ${entry.name} is truncated.`);
    const raw = buf.subarray(start, end);
    if (entry.method === 0) return Buffer.from(raw);
    if (entry.method !== 8) throw new ZipError("unsupported_compression", `The part ${entry.name} uses unsupported compression.`);
    const out = inflateRawSync(raw, { maxOutputLength: limits.maxEntryBytes });
    if (out.length !== entry.size) throw new ZipError("corrupt", `The part ${entry.name} has an unexpected size.`);
    return out;
  };

  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    text: (name) => {
      const entry = entries.get(name);
      return entry ? read(entry).toString("utf8") : null;
    },
    bytes: (name) => {
      const entry = entries.get(name);
      return entry ? new Uint8Array(read(entry)) : null;
    },
  };
}
