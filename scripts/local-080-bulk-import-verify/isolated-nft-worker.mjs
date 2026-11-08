/**
 * Materialise the production NFT closure for /admin/tutor-sources/import into an
 * isolated directory that cannot see the development node_modules tree. Assert
 * pdf.worker.mjs is listed and present, then inspect/extract both exact PDFs
 * through that isolated pdfjs copy.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const docs = path.join(process.env.USERPROFILE || "", "Downloads", "AI Tutor Source Documents");
const mathName = "EPS Core Mathematics Teaching Pack 01_ Linear Equations in One Variable (1).pdf";
const socialName = "Social-Studies-Section-7_TV.pdf";
const nftPath = path.join(root, ".next", "server", "app", "(admin)", "admin", "tutor-sources", "import", "page.js.nft.json");

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  return ok;
}

function copyNftFiles(nftFiles, destRoot) {
  for (const relative of nftFiles) {
    const source = path.resolve(path.dirname(nftPath), relative);
    if (!fs.existsSync(source) || fs.statSync(source).isDirectory()) continue;
    const target = path.join(destRoot, path.relative(root, source));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}

async function loadWithIsolatedPdfjs(isolatedRoot, bytes, mode) {
  const pdfPath = path.join(isolatedRoot, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs");
  const workerPath = path.join(isolatedRoot, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs");
  const fontsDir = path.join(isolatedRoot, "node_modules", "pdfjs-dist", "standard_fonts") + path.sep;
  const previous = process.cwd();
  process.chdir(isolatedRoot);
  try {
    const pdfjs = await import(pathToFileURL(pdfPath).href);
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
    const data = new Uint8Array(bytes.byteLength);
    data.set(bytes);
    const task = pdfjs.getDocument({
      data,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      isOffscreenCanvasSupported: false,
      stopAtErrors: true,
      standardFontDataUrl: fontsDir,
      verbosity: 0,
    });
    try {
      const document = await task.promise;
      if (mode === "inspect") {
        const pageCount = document.numPages;
        await document.destroy().catch(() => undefined);
        await task.destroy().catch(() => undefined);
        return { ok: true, pageCount };
      }
      let chars = 0;
      const end = Math.min(document.numPages, 3);
      for (let page = 1; page <= end; page += 1) {
        const content = await (await document.getPage(page)).getTextContent();
        chars += content.items.reduce((sum, item) => sum + (typeof item?.str === "string" ? item.str.length : 0), 0);
      }
      await document.destroy().catch(() => undefined);
      await task.destroy().catch(() => undefined);
      return { ok: true, pageCount: document.numPages, chars };
    } catch (error) {
      await task.destroy().catch(() => undefined);
      throw error;
    }
  } finally {
    process.chdir(previous);
  }
}

async function main() {
  let passed = true;
  if (!fs.existsSync(nftPath)) {
    check("import route NFT exists after production build", false, nftPath);
    process.exit(1);
  }

  const nft = JSON.parse(fs.readFileSync(nftPath, "utf8"));
  const files = Array.isArray(nft.files) ? nft.files.map(String) : [];
  const workerListed = files.some((entry) => /pdf\.worker\.mjs$/i.test(entry.replace(/\\/g, "/")));
  const fontsListed = files.some((entry) => /standard_fonts\/LiberationSans-Regular\.ttf$/i.test(entry.replace(/\\/g, "/")));
  const pdfListed = files.some((entry) => /legacy\/build\/pdf\.mjs$/i.test(entry.replace(/\\/g, "/")));
  passed = check("NFT lists pdf.mjs", pdfListed) && passed;
  passed = check("NFT lists LiberationSans font", fontsListed) && passed;
  passed = check("NFT lists pdf.worker.mjs", workerListed, "tracer still omits the fake-worker sibling") && passed;

  const isolated = fs.mkdtempSync(path.join(os.tmpdir(), "eps-nft-pdfjs-"));
  try {
    copyNftFiles(files, isolated);
    // NFT paths are relative to the page file; ensure pdfjs assets land under isolated/node_modules.
    const workerInNft = files.find((entry) => /pdf\.worker\.mjs$/i.test(entry.replace(/\\/g, "/")));
    if (workerInNft) {
      const source = path.resolve(path.dirname(nftPath), workerInNft);
      const target = path.join(isolated, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (fs.existsSync(source)) fs.copyFileSync(source, target);
    }
    const pdfInNft = files.find((entry) => /legacy\/build\/pdf\.mjs$/i.test(entry.replace(/\\/g, "/")));
    if (pdfInNft) {
      const source = path.resolve(path.dirname(nftPath), pdfInNft);
      const target = path.join(isolated, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (fs.existsSync(source)) fs.copyFileSync(source, target);
    }
    for (const entry of files) {
      const normalized = entry.replace(/\\/g, "/");
      if (!normalized.includes("/standard_fonts/")) continue;
      const source = path.resolve(path.dirname(nftPath), entry);
      const base = path.basename(source);
      const target = path.join(isolated, "node_modules", "pdfjs-dist", "standard_fonts", base);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (fs.existsSync(source)) fs.copyFileSync(source, target);
    }

    const workerPath = path.join(isolated, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs");
    const pdfPath = path.join(isolated, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs");
    passed = check("isolated artefact contains pdf.mjs", fs.existsSync(pdfPath), pdfPath) && passed;
    passed = check("isolated artefact contains pdf.worker.mjs", fs.existsSync(workerPath), workerPath) && passed;
    const projectWorker = path.join(root, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs");
    passed = check(
      "isolated worker is a physical copy, not the project path",
      fs.existsSync(workerPath) && path.resolve(workerPath) !== path.resolve(projectWorker),
      `${workerPath} vs ${projectWorker}`,
    ) && passed;

    const mathBytes = fs.readFileSync(path.join(docs, mathName));
    const socialBytes = fs.readFileSync(path.join(docs, socialName));
    console.log(JSON.stringify({
      mathSha: createHash("sha256").update(mathBytes).digest("hex"),
      socialSha: createHash("sha256").update(socialBytes).digest("hex"),
      isolated,
    }));

    try {
      const mathInspect = await loadWithIsolatedPdfjs(isolated, mathBytes, "inspect");
      passed = check("EPS Maths inspect via isolated worker", mathInspect.ok === true && mathInspect.pageCount >= 1, JSON.stringify(mathInspect)) && passed;
      const mathExtract = await loadWithIsolatedPdfjs(isolated, mathBytes, "extract");
      passed = check("EPS Maths extract via isolated worker", mathExtract.ok === true && mathExtract.chars > 0, JSON.stringify(mathExtract)) && passed;
    } catch (error) {
      passed = check("EPS Maths via isolated worker", false, error instanceof Error ? error.message : String(error)) && passed;
    }

    try {
      const socialInspect = await loadWithIsolatedPdfjs(isolated, socialBytes, "inspect");
      passed = check("Social Studies inspect via isolated worker", socialInspect.ok === true && socialInspect.pageCount >= 1, JSON.stringify(socialInspect)) && passed;
      const socialExtract = await loadWithIsolatedPdfjs(isolated, socialBytes, "extract");
      passed = check("Social Studies extract via isolated worker", socialExtract.ok === true && socialExtract.chars > 0, JSON.stringify(socialExtract)) && passed;
    } catch (error) {
      passed = check("Social Studies via isolated worker", false, error instanceof Error ? error.message : String(error)) && passed;
    }
  } finally {
    fs.rmSync(isolated, { recursive: true, force: true });
  }

  if (!passed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
