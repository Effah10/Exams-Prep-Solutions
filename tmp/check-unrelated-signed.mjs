import { spawnSync } from "node:child_process";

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
const objectPath =
  "e01a78ed-9f56-4647-92e5-b9f4c7274d74/assets/abd98398-4528-43e8-b6c4-4f73e5d76b47/unrelated-figure.png";

const signed = await fetch(`${api}/storage/v1/object/sign/question-imports/${objectPath}`, {
  method: "POST",
  headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
  body: JSON.stringify({ expiresIn: 120 }),
});
const sj = await signed.json();
const url = sj.signedURL?.startsWith("http") ? sj.signedURL : `${api}${sj.signedURL}`;
const get = await fetch(url);
const buf = Buffer.from(await get.arrayBuffer());
console.log(
  JSON.stringify({
    signedStatus: signed.status,
    signedURL: sj.signedURL,
    getStatus: get.status,
    contentType: get.headers.get("content-type"),
    bytes: buf.length,
    pngSig: buf.slice(0, 8).toString("hex"),
  }),
);
