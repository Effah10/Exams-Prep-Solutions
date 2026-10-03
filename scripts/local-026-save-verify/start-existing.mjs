import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const pidFile = path.join(dataDir, "postmaster.pid");
if (fs.existsSync(pidFile)) {
  const pid = Number(fs.readFileSync(pidFile, "utf8").split(/\r?\n/)[0]);
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {
    alive = false;
  }
  if (!alive) fs.rmSync(pidFile);
}
const entry = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
const mod = await import(pathToFileURL(entry).href);
const EmbeddedPostgres = mod.default ?? mod;
const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "postgres",
  password: "postgres",
  port: 55457,
  persistent: true,
});
await postgres.start();
console.log("POSTGRES_READY");
setInterval(() => {}, 1 << 30);
