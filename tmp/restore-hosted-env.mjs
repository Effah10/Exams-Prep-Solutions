import fs from "node:fs";

if (!fs.existsSync(".env.local.hosted.bak")) {
  console.log(JSON.stringify({ restored: false, reason: "no backup" }));
  process.exit(0);
}
fs.copyFileSync(".env.local.hosted.bak", ".env.local");
console.log(JSON.stringify({ restored: true, from: ".env.local.hosted.bak" }));
