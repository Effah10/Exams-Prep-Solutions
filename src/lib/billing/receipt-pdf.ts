import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import PDFDocument from "pdfkit";

const navy = "#072b53";
const cream = "#fff8e8";
const gold = "#d6a828";

type ReceiptPdf = {
  title: string;
  reference: string;
  status: string;
  test: boolean;
  rows: Array<[string, string]>;
  charges: Array<[string, string]>;
  total: [string, string];
  renewalNote: string;
};

export async function buildReceiptPdf(receipt: ReceiptPdf): Promise<Buffer> {
  const base = process.cwd();
  const font = (weight: number) =>
    readFile(join(base, "node_modules", "@fontsource", "inter", "files", `inter-latin-${weight}-normal.woff`));
  const [regular, bold, logo] = await Promise.all([
    font(400), font(700),
    readFile(join(base, "public", "brand", "exam-prep-solutions-logo-horizontal.png")),
  ]);
  const doc = new PDFDocument({
    size: "A4", margin: 44,
    info: { Title: receipt.title, Author: "Exam Prep Solutions" },
  });
  const chunks: Buffer[] = [];
  const output = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.once("end", () => resolve(Buffer.concat(chunks)));
    doc.once("error", reject);
  });
  doc.registerFont("Inter", regular).registerFont("InterBold", bold);
  const left = 44;
  const width = doc.page.width - left * 2;
  doc.rect(0, 0, doc.page.width, 8).fill(gold);
  doc.image(logo, left, 36, { fit: [195, 54] });
  doc.font("Inter").fontSize(10).fillColor(navy).text("J.S AKOTO ENTERPRISE · Paystack", left, 103);
  doc.font("InterBold").fontSize(25).text(receipt.title, left, 129, { width });
  doc.font("Inter").fontSize(10).text(receipt.reference, left, doc.y + 7, { width });
  const banner = doc.y + 16;
  doc.roundedRect(left, banner, width, 30, 5).fill(cream);
  doc.fillColor(navy).font("InterBold").fontSize(10)
    .text(receipt.test ? `TEST MODE  |  ${receipt.status}` : receipt.status, left + 11, banner + 10);

  let y = banner + 45;
  for (const [label, value] of [...receipt.rows, ...receipt.charges]) {
    const valueWidth = width - 180;
    doc.font("Inter").fontSize(10);
    const height = Math.max(
      doc.heightOfString(label, { width: 160 }),
      doc.heightOfString(value, { width: valueWidth }),
    );
    doc.fillColor(navy).text(label, left, y, { width: 160 });
    doc.text(value, left + 180, y, { width: valueWidth, align: "right" });
    y += height + 10;
    doc.moveTo(left, y - 4).lineTo(left + width, y - 4).strokeColor("#e1e6ed").stroke();
  }
  doc.roundedRect(left, y + 8, width, 45, 5).fill(navy);
  doc.fillColor("white").font("InterBold").fontSize(12).text(receipt.total[0], left + 12, y + 23, { width: 200 });
  doc.fontSize(18).text(receipt.total[1], left + 216, y + 20, { width: width - 228, align: "right" });
  doc.fillColor(navy).font("Inter").fontSize(9).text(receipt.renewalNote, left, y + 68, { width });
  doc.text("examsprepsolutions.com  |  support@examsprepsolutions.com", left, doc.y + 9, { width });
  doc.end();
  return output;
}
