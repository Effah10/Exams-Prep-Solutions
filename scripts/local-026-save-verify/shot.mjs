import fs from "node:fs";
import path from "node:path";

const [source, name] = process.argv.slice(2);
const payload = JSON.parse(fs.readFileSync(source, "utf8"));
const data = payload.data ?? payload.result?.data;
const dir = path.join(process.cwd(), "scripts", "local-026-save-verify", "shots");
fs.mkdirSync(dir, { recursive: true });
const target = path.join(dir, `${name}.png`);
fs.writeFileSync(target, Buffer.from(data, "base64"));
console.log(target);
