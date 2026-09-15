import { readFileSync, writeFileSync } from "node:fs";

const [, , jsonPath, outPath] = process.argv;
const data = JSON.parse(readFileSync(jsonPath, "utf8"));
writeFileSync(outPath, Buffer.from(data.data, "base64"));
console.log("saved", outPath);
