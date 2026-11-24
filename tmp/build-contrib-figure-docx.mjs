/**
 * Build a theory DOCX with an EMF drawing so import flags unsupported_content.
 */
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";

const outFile = path.resolve("tmp/CONTRIB-FIGURE-fixture.docx");

const emf = Buffer.from(
  "01000000ac0000000000000000000000400000004000000000000000000000000000000000000000000000002000454d4600000100ac00000001000000000000000000000000000000000000000000000000000000600000000100000000000000000000000000000000000000000000004000000040000000",
  "hex",
);

const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="emf" ContentType="image/x-emf"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.emf"/>
</Relationships>`;

const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p><w:r><w:b/><w:t>THEORY</w:t></w:r></w:p>
    <w:p><w:r><w:t>Q1. Explain how animal husbandry supports food security in rural communities across Ghana today.</w:t></w:r></w:p>
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline distT="0" distB="0" distL="0" distR="0">
            <wp:extent cx="914400" cy="914400"/>
            <wp:docPr id="1" name="Picture 1"/>
            <a:graphic>
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic>
                  <pic:nvPicPr><pic:cNvPr id="0" name="image1.emf"/><pic:cNvPicPr/></pic:nvPicPr>
                  <pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
                  <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>
    <w:p><w:r><w:t>(a) Explain the figure shown above with examples from livestock production practice. [5 marks]</w:t></w:r></w:p>
    <w:p><w:r><w:t>Suggested answer: The figure shows a livestock management layout used on smallholder farms.</w:t></w:r></w:p>
    <w:sectPr/>
  </w:body>
</w:document>`;

const zip = new AdmZip();
zip.addFile("[Content_Types].xml", Buffer.from(contentTypes, "utf8"));
zip.addFile("_rels/.rels", Buffer.from(rootRels, "utf8"));
zip.addFile("word/document.xml", Buffer.from(document, "utf8"));
zip.addFile("word/_rels/document.xml.rels", Buffer.from(docRels, "utf8"));
zip.addFile("word/media/image1.emf", emf);
zip.writeZip(outFile);
fs.copyFileSync(outFile, path.resolve("public/tmp/CONTRIB-FIGURE-fixture.docx"));
console.log(JSON.stringify({ outFile, bytes: fs.statSync(outFile).size }));
