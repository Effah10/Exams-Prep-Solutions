import assert from "node:assert/strict";
import test from "node:test";

import { sniffFigureMime } from "./figure-signature.ts";

const pad = (head: number[]) => new Uint8Array([...head, ...new Array(16).fill(0)]);

test("recognises supported image signatures regardless of the declared type", () => {
  assert.equal(sniffFigureMime(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(sniffFigureMime(pad([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffFigureMime(pad([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), "image/gif");
  assert.equal(sniffFigureMime(pad([0x42, 0x4d])), "image/bmp");
  assert.equal(sniffFigureMime(pad([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50])), "image/webp");
});

test("rejects scripts, SVG, truncated files and look-alike headers", () => {
  assert.equal(sniffFigureMime(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
  assert.equal(sniffFigureMime(new TextEncoder().encode("<script>alert(1)</script>")), null);
  assert.equal(sniffFigureMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
  assert.equal(sniffFigureMime(pad([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x41, 0x56, 0x49, 0x20])), null);
});
