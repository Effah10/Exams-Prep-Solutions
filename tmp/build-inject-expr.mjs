import fs from "node:fs";
const b64 = fs.readFileSync("tmp/contrib-docx.b64", "utf8");
const expr = `(async () => {
  const b64 = ${JSON.stringify(b64)};
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const file = new File([bin], "CONTRIB-FIGURE-fixture.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const input = document.querySelector("input[type=file]");
  if (!input) return "no-input";
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return JSON.stringify({ name: input.files[0]?.name, size: input.files[0]?.size });
})()`;
fs.writeFileSync("tmp/inject-docx-expr.js", expr);
console.log("ok", expr.length);
