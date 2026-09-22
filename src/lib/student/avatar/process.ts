import { randomUUID } from "node:crypto";
import sharp from "sharp";

import {
  STUDENT_AVATAR_MAX_BYTES,
  STUDENT_AVATAR_MAX_DECODED_EDGE,
  STUDENT_AVATAR_OUTPUT_EDGE,
  buildAvatarObjectPath,
} from "./constants.ts";

export type AvatarProcessResult =
  | { ok: true; buffer: Buffer; pathSuffixId: string; contentType: "image/webp" }
  | { ok: false; code: "avatar_too_large" | "avatar_invalid" | "avatar_unsupported" };

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47];
const WEBP_RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP_WEBP = [0x57, 0x45, 0x42, 0x50];

function matches(bytes: Uint8Array, signature: number[], offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

function sniffImageKind(bytes: Uint8Array): "jpeg" | "png" | "webp" | null {
  if (bytes.length < 12) {
    return null;
  }
  if (matches(bytes, JPEG)) {
    return "jpeg";
  }
  if (matches(bytes, PNG)) {
    return "png";
  }
  if (matches(bytes, WEBP_RIFF) && matches(bytes, WEBP_WEBP, 8)) {
    return "webp";
  }
  return null;
}

export async function processStudentAvatarUpload(file: File): Promise<AvatarProcessResult> {
  if (file.size <= 0 || file.size > STUDENT_AVATAR_MAX_BYTES) {
    return { ok: false, code: "avatar_too_large" };
  }

  const name = file.name?.toLowerCase() ?? "";
  if (name.endsWith(".svg") || file.type === "image/svg+xml") {
    return { ok: false, code: "avatar_unsupported" };
  }

  const input = Buffer.from(await file.arrayBuffer());
  const kind = sniffImageKind(input);
  if (!kind) {
    return { ok: false, code: "avatar_unsupported" };
  }

  try {
    const image = sharp(input, {
      failOn: "error",
      limitInputPixels: STUDENT_AVATAR_MAX_DECODED_EDGE * STUDENT_AVATAR_MAX_DECODED_EDGE,
    }).rotate();

    const meta = await image.metadata();
    if (!meta.width || !meta.height) {
      return { ok: false, code: "avatar_invalid" };
    }
    if (
      meta.width > STUDENT_AVATAR_MAX_DECODED_EDGE ||
      meta.height > STUDENT_AVATAR_MAX_DECODED_EDGE
    ) {
      return { ok: false, code: "avatar_invalid" };
    }

    const buffer = await image
      .resize(STUDENT_AVATAR_OUTPUT_EDGE, STUDENT_AVATAR_OUTPUT_EDGE, {
        fit: "cover",
        position: "centre",
      })
      .webp({ quality: 82, effort: 4 })
      .toBuffer();

    if (buffer.byteLength > STUDENT_AVATAR_MAX_BYTES) {
      return { ok: false, code: "avatar_too_large" };
    }

    return {
      ok: true,
      buffer,
      pathSuffixId: randomUUID(),
      contentType: "image/webp",
    };
  } catch {
    return { ok: false, code: "avatar_invalid" };
  }
}

export function avatarPathForUser(userId: string, objectId: string) {
  return buildAvatarObjectPath(userId, objectId);
}
