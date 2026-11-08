/**
 * Prove the production upload extract path works when process.cwd lacks pdfjs fonts.
 * Uses the same commitTutorPdfOriginal helper as the admin upload action.
 * Seal value is never printed.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const mathsPath = path.join(
  process.env.TUTOR_SAMPLE_DIR || path.join(process.env.USERPROFILE || "", "Downloads", "AI Tutor Source Documents"),
  "LM-add-maths-section-5-TVersion.pdf",
);
const seal = process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() || "";

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  return ok;
}

async function extractViaUploadHelper(wrongCwd) {
  const previous = process.cwd();
  process.chdir(wrongCwd);
  try {
    const { commitTutorPdfOriginal } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-commit.ts")).href);
    const { resolveTutorPdfStandardFonts } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-standard-fonts.ts")).href);
    const fonts = resolveTutorPdfStandardFonts();
    const bytes = fs.readFileSync(mathsPath);
    const staged = [];
    const result = await commitTutorPdfOriginal({
      permitted: true,
      filename: "LM-add-maths-section-5-TVersion.pdf",
      bytes,
      secret: seal,
      call: async (fn, args) => {
        staged.push({ fn, keys: Object.keys(args) });
        // Stop before DB: fonts + extract already proved. Return a synthetic ok only if extract path succeeded.
        if (fn === "admin_stage_tutor_pdf_original") {
          return {
            data: {
              originalId: "00000000-0000-4000-8000-000000000099",
              reused: false,
              extractionText: args.p_extraction_text,
            },
            error: null,
          };
        }
        return { data: null, error: { message: "unexpected" } };
      },
    });
    return { fonts, result, staged };
  } finally {
    process.chdir(previous);
  }
}

async function main() {
  if (seal.length < 32) throw new Error("TUTOR_PDF_EXTRACTION_SEAL missing");
  const wrongCwd = fs.mkdtempSync(path.join(os.tmpdir(), "eps-pdf-cwd-"));
  let passed = true;

  const nftHits = [];
  const walkNft = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkNft(full);
      else if (entry.name.endsWith(".nft.json")) {
        const text = fs.readFileSync(full, "utf8");
        if (
          text.includes("LiberationSans-Regular.ttf")
          || text.includes("standard_fonts")
          || text.includes("pdf.worker.mjs")
        ) nftHits.push(full);
      }
    }
  };
  walkNft(path.join(root, ".next", "server"));
  passed = check("standard fonts traced in production NFT for tutor routes", nftHits.length > 0, `nftHits=${nftHits.length}`) && passed;
  const importNft = path.join(root, ".next", "server", "app", "(admin)", "admin", "tutor-sources", "import", "page.js.nft.json");
  if (fs.existsSync(importNft)) {
    const importText = fs.readFileSync(importNft, "utf8");
    passed = check("import NFT includes pdf.worker.mjs", /pdf\.worker\.mjs/.test(importText)) && passed;
  } else {
    passed = check("import NFT includes pdf.worker.mjs", false, "missing import page NFT") && passed;
  }

  const require = createRequire(path.join(root, "package.json"));
  const pkg = require.resolve("pdfjs-dist/package.json");
  passed = check("createRequire finds pdfjs-dist from project", fs.existsSync(path.join(path.dirname(pkg), "standard_fonts", "LiberationSans-Regular.ttf"))) && passed;

  const { fonts, result, staged } = await extractViaUploadHelper(wrongCwd);
  passed = check("fonts resolve while cwd has no node_modules", fonts.ok === true && fonts.source !== "cwd", JSON.stringify(fonts)) && passed;
  passed = check("upload-action extract commits through stage RPC", result.ok === true && staged.some((row) => row.fn === "admin_stage_tutor_pdf_original"), result.ok ? "" : result.code) && passed;
  if (result.ok) {
    const text = String(result.extractionText || "");
    passed = check("math equations preserved in extraction", /x\s*=/.test(text) || /a\s*[≠!=]/.test(text) || /equation|linear/i.test(text), `chars=${text.length}`) && passed;
  }

  // Start production server from wrong cwd (junction .next + package.json only).
  const serverCwd = fs.mkdtempSync(path.join(os.tmpdir(), "eps-next-cwd-"));
  fs.writeFileSync(path.join(serverCwd, "package.json"), JSON.stringify({ name: "eps-cwd-probe", private: true }));
  try {
    fs.symlinkSync(path.join(root, ".next"), path.join(serverCwd, ".next"), "junction");
  } catch (error) {
    passed = check("create .next junction for next start", false, error.message) && passed;
  }

  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const port = 3017;
  const child = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: serverCwd,
    env: {
      ...process.env,
      EPS_ALLOW_DEV_FIXTURES: "1",
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let boot = "";
  child.stdout.on("data", (chunk) => { boot += chunk.toString(); });
  child.stderr.on("data", (chunk) => { boot += chunk.toString(); });

  const ready = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 45000);
    const tick = () => {
      if (/Ready|started server/i.test(boot)) {
        clearTimeout(timer);
        resolve(true);
      }
    };
    child.stdout.on("data", tick);
    child.stderr.on("data", tick);
  });
  passed = check("next start boots from cwd without node_modules", ready, boot.slice(-400)) && passed;

  if (ready) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/dev/tutor-pdf-extract`);
      const body = await response.json();
      passed = check("production fixture extract via running server", response.ok && body.ok === true, JSON.stringify(body)) && passed;
    } catch (error) {
      passed = check("production fixture extract via running server", false, error.message) && passed;
    }
  }

  child.kill("SIGTERM");
  fs.rmSync(wrongCwd, { recursive: true, force: true });
  try { fs.rmSync(serverCwd, { recursive: true, force: true }); } catch { /* junction cleanup */ }

  if (!passed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
