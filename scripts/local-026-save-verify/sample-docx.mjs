import { deflateRawSync } from "node:zlib";
import fs from "node:fs";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content, "utf8");
    const data = deflateRawSync(raw);
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const run = (r) => {
  const text = typeof r === "string" ? r : r.t;
  const bold = typeof r === "object" && r.b ? "<w:rPr><w:b/></w:rPr>" : "";
  return `<w:r>${bold}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
};
const p = (runs, num) =>
  `<w:p>${num ? `<w:pPr><w:numPr><w:ilvl w:val="${num[1]}"/><w:numId w:val="${num[0]}"/></w:numPr></w:pPr>` : ""}${(Array.isArray(runs) ? runs : [runs]).map(run).join("")}</w:p>`;

function numbering() {
  const levels = [
    [30, "decimal", "%1."],
    [31, "upperLetter", "%1."],
    [32, "upperLetter", "%1."],
  ];
  const abstracts = levels
    .map(([id, fmt, text]) => `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl></w:abstractNum>`)
    .join("");
  const nums = [
    `<w:num w:numId="7"><w:abstractNumId w:val="30"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="40"/></w:lvlOverride></w:num>`,
    `<w:num w:numId="11"><w:abstractNumId w:val="31"/></w:num>`,
    `<w:num w:numId="12"><w:abstractNumId w:val="32"/></w:num>`,
  ].join("");
  return `<?xml version="1.0" encoding="UTF-8"?><w:numbering ${NS}>${abstracts}${nums}</w:numbering>`;
}

export function sampleDocxBytes(suffix = "") {
  const question = (stem, numId) => [
    p(stem, [7, 0]),
    p("Litigation", [numId, 0]),
    p({ t: "Arbitration", b: true }, [numId, 0]),
    p("Instigation", [numId, 0]),
    p("Revolution", [numId, 0]),
    p("Extracted explanation."),
  ].join("");
  const body = [
    question(`Which of the following measures is put in place to settle quarrels in the society?${suffix}`, 11),
    question("An individual's loyalty to a nation is known as", 12),
  ].join("");
  return zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    "word/numbering.xml": numbering(),
  });
}

const TOPICS = [
  "the separation of powers", "the rule of law", "civic responsibility", "national symbols", "the electoral commission",
  "local government", "human rights", "cultural heritage", "the constitution", "chieftaincy institutions",
  "environmental protection", "road safety", "taxation", "the judiciary", "public accountability",
  "regional integration", "the family", "peer pressure", "conflict resolution", "democracy",
  "the media", "population growth", "rural development", "the legislature", "national service",
  "volunteerism", "self-reliance", "patriotism", "corruption", "drug abuse",
  "migration", "gender equality", "the executive", "political parties", "social change",
  "socialisation", "decentralisation", "the ECOWAS protocol", "public health", "entrepreneurship",
  "leadership", "national unity", "citizenship", "land tenure", "tourism",
  "civil society", "disaster management", "youth employment", "the national budget", "foreign policy",
];

/** Fifty numbered objective questions with bold answers; numbers listed in `withoutExplanation` have no explanation. */
export function sample50DocxBytes(tag, withoutExplanation = []) {
  const optionNumIds = TOPICS.map((_, index) => 100 + index);
  const question = (topic, index) => [
    p(`Which statement best describes ${topic}? (${tag})`, [8, 0]),
    p(`It concerns ${topic} only in cities`, [optionNumIds[index], 0]),
    p({ t: `It is central to ${topic} nationally`, b: true }, [optionNumIds[index], 0]),
    p(`It has no link to ${topic}`, [optionNumIds[index], 0]),
    p(`It replaces ${topic} entirely`, [optionNumIds[index], 0]),
    withoutExplanation.includes(index + 1) ? "" : p(`Explanation: ${topic} applies across the whole country.`),
  ].join("");
  const body = TOPICS.map(question).join("");
  const abstracts = [
    `<w:abstractNum w:abstractNumId="30"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>`,
    `<w:abstractNum w:abstractNumId="31"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperLetter"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>`,
  ].join("");
  const nums = [`<w:num w:numId="8"><w:abstractNumId w:val="30"/></w:num>`, ...optionNumIds.map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="31"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`)].join("");
  return zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    "word/numbering.xml": `<?xml version="1.0" encoding="UTF-8"?><w:numbering ${NS}>${abstracts}${nums}</w:numbering>`,
  });
}

if (process.argv[1] && process.argv[1].endsWith("sample-docx.mjs")) {
  const target = process.argv[2];
  if (target) fs.writeFileSync(target, sampleDocxBytes());
}
