import { spawnSync } from "node:child_process";
import fs from "node:fs";

const status = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
const map = Object.fromEntries(
  (status.stdout || "")
    .split(/\r?\n/)
    .filter((line) => line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1).replace(/^"|"$/g, "")];
    }),
);
const api = map.API_URL || "http://127.0.0.1:55430";
const key = map.SERVICE_ROLE_KEY;
if (!key) {
  console.error("no service key");
  process.exit(1);
}

const objectPath =
  "e01a78ed-9f56-4647-92e5-b9f4c7274d74/assets/abd98398-4528-43e8-b6c4-4f73e5d76b47/unrelated-figure.png";
const bytes = fs.readFileSync("tmp/replace-test-red.png");

const upload = await fetch(`${api}/storage/v1/object/question-imports/${objectPath}`, {
  method: "POST",
  headers: {
    apikey: key,
    authorization: `Bearer ${key}`,
    "content-type": "image/png",
    "x-upsert": "true",
  },
  body: bytes,
});
const uploadBody = await upload.text();
console.log(JSON.stringify({ uploadStatus: upload.status, uploadBody: uploadBody.slice(0, 200), size: bytes.length }));

const signed = await fetch(`${api}/storage/v1/object/sign/question-imports/${objectPath}`, {
  method: "POST",
  headers: {
    apikey: key,
    authorization: `Bearer ${key}`,
    "content-type": "application/json",
  },
  body: JSON.stringify({ expiresIn: 120 }),
});
const signedJson = await signed.json();
const get = await fetch(`${api}${signedJson.signedURL}`);
console.log(
  JSON.stringify({
    signedStatus: signed.status,
    getStatus: get.status,
    contentType: get.headers.get("content-type"),
  }),
);
