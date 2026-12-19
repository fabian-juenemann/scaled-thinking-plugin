import assert from "node:assert/strict";
import { connect } from "../../dist/code-mode.mjs";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { strToU8, zipSync } from "../../modules/read/node_modules/fflate/esm/index.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const DIST = join(ROOT, "dist");
const TOOL = join(DIST, "tools", "read.mjs");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data));

function fixture(t) {
  const temp = join(ROOT, ".tmp");
  mkdirSync(temp, { recursive: true });
  const base = realpathSync(mkdtempSync(join(temp, "read-test-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = join(base, "project");
  const state = join(base, "local-state");
  mkdirSync(project);
  const env = { ...process.env, SCALED_THINKING_STATE_DIR: state, SCALED_THINKING_ASSETS_DIR: ROOT };
  const file = (name, bytes) => {
    const path = join(project, name);
    writeFileSync(path, bytes);
    return path;
  };
  function run(cmd, payload, { args = [], nodeArgs = [] } = {}) {
    const child = spawnSync(process.execPath, ["--max-old-space-size=1536", ...nodeArgs, TOOL, cmd, ...args], {
      env, input: JSON.stringify(payload), encoding: "utf8", windowsHide: true, shell: false, timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
    });
    assert.ifError(child.error);
    assert.equal(child.signal, null, child.stderr);
    assert.ok(child.stdout, child.stderr);
    const data = JSON.parse(child.stdout);
    if (child.status !== 0) assert.equal(data.ok, false, child.stderr);
    return { data, stderr: child.stderr, status: child.status };
  }
  return { base, project, state, env, file, run: (cmd, payload, opts) => run(cmd, payload, opts).data, raw: run,
    ingest: (source_path, opts) => run("ingest", { source_path, project_dir: project }, opts).data };
}

const NAMESPACES = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
};
const CORE = `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/">
<dc:title>Lab &amp; field</dc:title><dc:creator>Sample, A</dc:creator><dcterms:created>2026-02-01T10:00:00Z</dcterms:created></cp:coreProperties>`;
const META = { title: "Lab & field", author: "Sample, A", year: "2026" };
const xmlText = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll("𝒞", "&#x1D49E;");
const archive = (parts) => zipSync(Object.fromEntries(Object.entries(parts).map(([name, data]) => [name, typeof data === "string" ? strToU8(data) : data])));
const word = (content) => `<w:document xmlns:w="${NAMESPACES.w}"><w:body>${content}</w:body></w:document>`;
const paragraph = (text) => `<w:p><w:r><w:t xml:space="preserve">${xmlText(text)}</w:t></w:r></w:p>`;
const slide = (first, last = "") => `<p:sld xmlns:p="${NAMESPACES.p}" xmlns:a="${NAMESPACES.a}"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${xmlText(first)}</a:t></a:r><a:r><a:t>${xmlText(last)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
const relationships = (target) => `<Relationships xmlns="${NAMESPACES.rel}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="${target}"/></Relationships>`;
const speakerNotes = (note) => `<p:notes xmlns:p="${NAMESPACES.p}" xmlns:a="${NAMESPACES.a}"><p:cSld><p:spTree>${[
  ["body", note], ["sldNum", "2"],
].map(([kind, text]) => `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${kind}"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${xmlText(text)}</a:t></a:r></a:p></p:txBody></p:sp>`).join("")}</p:spTree></p:cSld></p:notes>`;

function docx(text, extra = {}) {
  const p = `<w:p><w:r><w:t>${xmlText(text)}</w:t><w:tab/><w:t>Tab</w:t><w:br/><w:t>Line two</w:t></w:r></w:p>`;
  return archive({ "word/document.xml": word(p + paragraph("Another paragraph")), "docProps/core.xml": CORE, ...extra });
}

function pptx(text, notes, extra = {}) {
  return archive({
    "ppt/slides/slide10.xml": slide("Last slide"), "ppt/slides/slide2.xml": slide(text, " & more"),
    "ppt/slides/_rels/slide2.xml.rels": relationships("../notesSlides/notesSlide3.xml"),
    "ppt/notesSlides/notesSlide3.xml": speakerNotes(notes), "docProps/core.xml": CORE, ...extra,
  });
}

function rc4(key, data) {
  const table = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + table[i] + key[i % key.length]) % 256;
    [table[i], table[j]] = [table[j], table[i]];
  }
  let i = 0;
  j = 0;
  return Buffer.from(Array.from(data, (byte) => {
    i = (i + 1) % 256;
    j = (j + table[i]) % 256;
    [table[i], table[j]] = [table[j], table[i]];
    return byte ^ table[(table[i] + table[j]) % 256];
  }));
}

function pdfPassword() {
  const padding = Buffer.from("28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a", "hex");
  const pad = (password) => Buffer.concat([Buffer.from(password), padding]).subarray(0, 32);
  const md5 = (...parts) => createHash("md5").update(Buffer.concat(parts)).digest();
  const id = md5(Buffer.from("test fixture"));
  const owner = rc4(md5(pad("test-owner")).subarray(0, 5), pad("test-reader"));
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(-4);
  const baseKey = md5(pad("test-reader"), owner, permissions, id).subarray(0, 5);
  const user = rc4(baseKey, padding);
  const dictionary = `<< /Filter /Standard /V 1 /R 2 /P -4 /O <${owner.toString("hex")}> /U <${user.toString("hex")}> >>`;
  return { id: id.toString("hex"), dictionary, encrypt(obj, bytes) {
    const number = Buffer.alloc(5);
    number.writeUIntLE(obj, 0, 3);
    return rc4(md5(baseKey, number).subarray(0, 10), bytes);
  } };
}

function pdf(text, { pages = 1, scan = false, encrypted = false } = {}) {
  const objects = [null];
  const add = (body) => (objects.push(body), objects.length - 1);
  const protection = encrypted ? pdfPassword() : undefined;
  function stream(content, attributes = "") {
    let bytes = Buffer.from(content, "latin1");
    if (protection) bytes = protection.encrypt(objects.length, bytes);
    return add(`<< /Length ${bytes.length} ${attributes} >>\nstream\n${bytes.toString("latin1")}\nendstream`);
  }
  const catalog = add("<< /Type /Catalog /Pages 2 0 R >>");
  const tree = add("");
  // Keep ordinary glyph codes and map the two supplementary characters through ToUnicode.
  const chars = [...new Set(text.replaceAll("\n", ""))];
  const codes = new Map(chars.map((char) => [char, char === "🧪" ? 1 : char === "𝒞" ? 2 : char.charCodeAt(0)]));
  const mappings = chars.map((char) => `<${codes.get(char).toString(16).padStart(2, "0")}> <${Buffer.from(char, "utf16le").swap16().toString("hex")}>`).join("\n");
  const cmap = stream(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Test) /Ordering (Unicode) /Supplement 0 >> def\n/CMapName /Fixture def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n${chars.length} beginbfchar\n${mappings}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend end`);
  const font = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode ${cmap} 0 R >>`);
  const image = scan ? stream(Buffer.from([128]), "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8") : 0;
  const resources = scan ? `/XObject << /Im ${image} 0 R >>` : `/Font << /F1 ${font} 0 R >>`;
  const lines = text.split("\n").map((line) => `<${[...line].map((char) => codes.get(char).toString(16).padStart(2, "0")).join("")}> Tj`).join("\nT*\n");
  const pageIds = [];
  for (let n = 0; n < pages; n++) {
    const content = stream(scan ? "q 120 0 0 120 20 20 cm /Im Do Q" : `BT /F1 14 Tf 20 TL 1 0 0 1 40 750 Tm ${lines} ET`);
    pageIds.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 600 800] /Resources << ${resources} >> /Contents ${content} 0 R >>`));
  }
  objects[tree] = `<< /Type /Pages /Count ${pages} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
  const info = protection ? "" : `/Info ${add("<< /Title (Lab and field) /Author (Sample, A) /CreationDate (D:20260201000000Z) >>")} 0 R`;
  const security = protection ? `/Encrypt ${add(protection.dictionary)} 0 R /ID [<${protection.id}> <${protection.id}>]` : "";
  let result = "%PDF-1.4\n";
  const offsets = [];
  for (let n = 1; n < objects.length; n++) {
    offsets.push(result.length);
    result += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = result.length;
  result += `xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length} /Root ${catalog} 0 R ${info} ${security} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(result, "latin1");
}

test("read corpus: exact source-rechecked quotes across 30 DE and EN files", (t) => {
  const f = fixture(t);
  let quotes = 0;
  for (let n = 1; n <= 10; n++) {
    const line = n % 2 ? `Grüße ${n} 🧪 für Öl und 𝒞 aus dem Labor` : `Trial ${n} 🧪 compares äöüß and 𝒞 in the field`;
    const note = `Note ${n} 🧪 für 𝒞 & äöüß`;
    for (const [ext, bytes, expected, mode, metadata] of [
      ["pdf", pdf(`${line}\nA second line`), { page_1: `${line}\nA second line` }, "same-parser", { ...META, title: "Lab and field" }],
      ["docx", docx(line), { p_1: `${line}\tTab\nLine two`, p_2: "Another paragraph" }, "direct-xml", META],
      ["pptx", pptx(line, note), { slide_2: `${line} & more`, slide_2_notes: note, slide_10: "Last slide" }, "direct-xml", META],
    ]) {
      const source_path = f.file(`corpus-${n}.${ext}`, bytes);
      const ingested = f.ingest(source_path);
      assert.equal(ingested.status, "ok", JSON.stringify(ingested));
      assert.deepEqual(ingested.metadata, metadata);
      const { source_dir, anchors } = ingested;
      assert.deepEqual(anchors.map((anchor) => anchor.id), Object.keys(expected));
      const md = Array.from(readFileSync(join(source_dir, "document.md"), "utf8"));
      const items = anchors.map(({ id, evidence_id, start_cp, end_cp }) => {
        assert.equal(md.slice(start_cp, end_cp).join(""), expected[id]);
        assert.equal(f.run("quote", { source_dir, evidence_id }).quote, expected[id]);
        return { evidence_id, expected_quote: expected[id] };
      });
      const checked = f.run("verify", { source_dir, items }, { args: ["--source", source_path] });
      assert.equal(checked.verified_all, true, JSON.stringify(checked));
      assert.equal(checked.source_rechecked, true);
      assert.equal(checked.recheck, mode);
      quotes += checked.results.length;
    }
  }
  assert.equal(quotes, 60);
  t.diagnostic("30 files, 60 of 60 exact quotations rechecked against the original");
});

test("read verification rejects 50 manipulated cases", (t) => {
  const f = fixture(t);
  const cases = [
    ["markdown only", ({ mdPath, md }) => writeFileSync(mdPath, md.replace("Test", "Fake")), "markdown_sha256_mismatch"],
    ["source metadata", ({ prov, prvPath }) => { prov.metadata.author = "Changed"; writeJson(prvPath, prov); }, "reextracted_provenance_mismatch"],
    ["forged pair with matching evidence hash", ({ prov, md, mdPath, prvPath, item }) => {
      const changed = md.replace("Test", "Fake");
      writeFileSync(mdPath, changed);
      item.evidence_id = item.evidence_id.replace(prov.markdown_sha256, sha(changed));
      item.expected_quote = item.expected_quote.replace("Test", "Fake");
      prov.markdown_sha256 = sha(changed);
      writeJson(prvPath, prov);
    }, "reextracted_markdown_sha256_mismatch"],
    ["off-by-one in range", ({ item, anchor }) => { item.evidence_id = item.evidence_id.replace(`:${anchor.start_cp}-`, `:${anchor.start_cp + 1}-`); }, "expected_quote_mismatch"],
    ["surrogate offset using UTF-16", ({ item, anchor }) => {
      item.expected_quote = "𝒞";
      const start = anchor.start_cp + "Test 🧪 ".length;
      item.evidence_id = item.evidence_id.replace(/:\d+-\d+$/, `:${start}-${start + 1}`);
    }, "expected_quote_mismatch"],
    ["swapped anchor", ({ item }) => { item.evidence_id = item.evidence_id.replace(":p_1:", ":p_2:"); }, "evidence_outside_anchor"],
    ["wrong exact quote", ({ item }) => { item.expected_quote += " "; }, "expected_quote_mismatch"],
    ["malformed evidence ID", ({ item, n }) => { item.evidence_id = ["rt2:bogus", item.evidence_id + "\n", item.evidence_id.replace(/\d+-\d+$/, "999999999999999999999-9999999999999999999999"), "rt1:", item.evidence_id.replace(/:\d+-/, ":01-")][n]; }, "invalid_evidence_id"],
    ["wrong source binding", ({ prov, item }) => { item.evidence_id = item.evidence_id.replace(prov.source_sha256, "f".repeat(64)); }, "evidence_hash_mismatch"],
    ["altered saved offsets", ({ prov, prvPath }) => { prov.anchors[0].end_cp++; writeJson(prvPath, prov); }, "invalid_anchor_layout"],
  ];
  for (let n = 0; n < 5; n++) {
    for (const [label, manipulate, expectedError] of cases) {
      const sentence = `Test 🧪 𝒞 ist Beleg ${n}`;
      const source_path = f.file(`evidence-${n}.docx`, docx(sentence));
      const { source_dir, anchors: [anchor] } = f.ingest(source_path);
      const mdPath = join(source_dir, "document.md");
      const prvPath = join(source_dir, "provenance.json");
      const md = readFileSync(mdPath, "utf8");
      const original = readFileSync(prvPath);
      const prov = JSON.parse(original);
      const item = { evidence_id: anchor.evidence_id, expected_quote: `${sentence}\tTab\nLine two` };
      manipulate({ mdPath, prvPath, md, prov, item, anchor, n });
      const res = f.run("verify", { source_dir, items: [item] }, { args: ["--source", source_path] });
      assert.equal(res.ok, false, label);
      assert.equal(res.error ?? res.results?.[0]?.error, expectedError, label);
      writeFileSync(mdPath, md);
      writeFileSync(prvPath, original);
    }
  }
  t.diagnostic("0 false positives across 50 manipulated cases");
});

test("read rejects ZIP traversal, excess entries, inflated data and XML declarations", (t) => {
  const f = fixture(t);
  const bomb = "<stuff>" + " ".repeat(32 * 1024 * 1024) + "</stuff>";
  const oversized = Buffer.from(archive({ "word/document.xml": bomb }));
  // Force the streaming byte check by understating the inflated length in both headers.
  oversized.writeUInt32LE(1024, 22);
  const central = oversized.readUInt32LE(oversized.length - 6);
  oversized.writeUInt32LE(1024, central + 24);
  const xxe = '<!DOCTYPE x [<!ENTITY y SYSTEM "file:///blocked">]>';
  const negatives = [
    ["count.docx", archive(Object.fromEntries(Array.from({ length: 10_001 }, (_, n) => [`parts/${n}.bin`, ""]))), /zip_too_many_entries/],
    ["oversized.docx", oversized, /zip_bomb_detected/],
    ["entry.docx", docx("text", { "../outside.xml": "<x/>" }), /zip_path_traversal/],
    ["absolute.docx", docx("text", { "D:/outside.xml": "<x/>" }), /zip_path_traversal/],
    ["xxe.docx", docx("text", { "word/document.xml": xxe + word(paragraph("&y;")) }), /xml_doctype_forbidden/],
    ["xxe.pptx", pptx("text", "note", { "ppt/notesSlides/notesSlide3.xml": "<!ENTITY x 'test'>" + slide("text") }), /xml_doctype_forbidden/],
    ["utf16.docx", docx("text", { "word/ignored.xml": Buffer.from(`\uFEFF${xxe}<x/>`, "utf16le") }), /xml_doctype_forbidden/],
    ["target.pptx", pptx("text", "note", { "ppt/slides/_rels/slide2.xml.rels": relationships("../../notesSlides/notesSlide3.xml") }), /zip_path_traversal/],
    ["escaped-target.pptx", pptx("text", "note", { "ppt/slides/_rels/slide2.xml.rels": relationships("../notesSlides/%2e%2e/slide3.xml") }), /zip_path_traversal/],
  ];
  for (const [name, data, error] of negatives) {
    const result = f.ingest(f.file(name, data));
    assert.equal(result.ok, false, name);
    assert.match(result.error, error, name);
  }
  const media = f.ingest(f.file("large-media.docx", docx("Visible text", { "word/media/large.png": bomb })));
  assert.equal(media.status, "ok", JSON.stringify(media));
  const noNotes = f.ingest(f.file("no-notes.pptx", pptx("Slides", "")));
  assert.deepEqual(noNotes.anchors.map((anchor) => anchor.id), ["slide_2", "slide_10"]);
});

test("read reports protected or image-only PDFs and rejects private, oversized and unsupported inputs", (t) => {
  const f = fixture(t);
  for (const [name, bytes, status] of [
    ["locked.pdf", pdf("Confidential sample text", { encrypted: true }), "input_encrypted"],
    ["scan.pdf", pdf("", { scan: true }), "no_text_layer"],
    ["short.pdf", pdf("🧪".repeat(19)), "no_text_layer"],
    ["blank.docx", archive({ "word/document.xml": word(paragraph(" ")) }), "no_text_layer"],
  ]) {
    const out = f.ingest(f.file(name, bytes));
    assert.equal(out.status, status, JSON.stringify(out));
    assert.deepEqual(out.anchors, []);
    assert.match(readFileSync(join(out.source_dir, "report.md"), "utf8"), /<!-- scaled-thinking:read_report\/v1 -->/);
  }
  const privateDir = join(f.state, "state", "privat");
  mkdirSync(privateDir, { recursive: true });
  const privatePath = join(privateDir, "secret.txt");
  writeFileSync(privatePath, "Private text");
  assert.match(f.ingest(privatePath).error, /private_path_forbidden/);
  assert.match(f.run("quote", { source_dir: privateDir, evidence_id: "bad" }).error, /private_path_forbidden/);
  assert.match(f.ingest("\\\\test-host\\share\\file.txt").error, /UNC paths are forbidden/);
  assert.match(f.ingest(f.file("unsupported.csv", "value")).error, /unsupported_read_extension/);
  const big = f.file("big.txt", "");
  truncateSync(big, 50 * 1024 * 1024 + 1);
  assert.match(f.ingest(big).error, /read_file_too_large/);
});

test("read enforces the cumulative inflated XML limit across individually allowed ZIP entries", (t) => {
  const f = fixture(t);
  const part = Buffer.alloc(32 * 1024 * 1024, 0x20);
  const extra = Object.fromEntries(Array.from({ length: 17 }, (_, n) => [`word/ignored-${n}.xml`, part]));
  const result = f.ingest(f.file("cumulative.docx", docx("Some text", extra)));
  assert.match(result.error, /zip_bomb_detected/);
});

test("read reuses intact files and preserves conflicts while writing only evidence-backed notes", (t) => {
  const f = fixture(t);
  const exact = "Über 🧪 and 𝒞\nLine two";
  const source_path = f.file("quotes.MD", exact.replace("\n", "\r\n"));
  const jsonInput = f.file("input.json", JSON.stringify({ source_path, project_dir: f.project }));
  const first = f.run("ingest", {}, { args: ["--input", jsonInput] });
  const { source_dir, anchors: [{ evidence_id, start_cp }] } = first;
  const files = ["document.md", "provenance.json", "report.md"].map((name) => join(source_dir, name));
  const mtimes = files.map((path) => statSync(path).mtimeMs);
  assert.equal(f.ingest(source_path).reused, true);
  assert.deepEqual(files.map((path) => statSync(path).mtimeMs), mtimes);
  const single = evidence_id.replace(/:\d+-\d+$/, `:${start_cp + 5}-${start_cp + 6}`);
  assert.equal(f.run("quote", { source_dir, evidence_id: single }).quote, "🧪");
  const notes = f.run("distill", { source_dir, source_path, lang: "de", claims: [{ evidence_id, quote: "Model quote" }, {}, { evidence_id: "made up" }],
    concepts: [{ term: "Probe", definition: "Suggested definition", evidence_id: single }, { term: "Fake", definition: "No evidence", evidence_id: "fake" }] });
  assert.equal(notes.ok, true);
  assert.equal(notes.verified_all, false);
  const content = readFileSync(notes.notes_path, "utf8");
  assert.match(content, /✓ Abschnitt 1/);
  assert.ok(content.includes(exact));
  assert.equal(content.match(/▲ nicht belegt/g).length, 2);
  assert.ok(!content.includes("Model quote"));
  assert.match(content, /\[quotes\.MD\]\. \(n\.d\.\)\./);
  const handoff = readJson(notes.concept_handoff_path);
  assert.equal(handoff.schema, "scaled-thinking/concept-handoff/v1");
  assert.deepEqual(handoff.concepts, [{ term: "Probe", definition: "Suggested definition", evidence_id: single, quote: "🧪" }]);
  assert.match(f.run("distill", { source_dir, claims: [] }).error, /notes_already_exists/);
  const named = { source_dir, output_name: "chapter-two", claims: [{ evidence_id }], concepts: handoff.concepts };
  const namedNotes = f.run("distill", named);
  assert.equal(namedNotes.ok, true);
  assert.equal(namedNotes.verified_all, true);
  assert.equal(namedNotes.notes_path, join(source_dir, "NOTES-chapter-two.md"));
  assert.equal(namedNotes.concept_handoff_path, join(source_dir, "concept-handoff-chapter-two.json"));
  assert.ok(readFileSync(namedNotes.notes_path, "utf8").includes(exact));
  assert.deepEqual(readJson(namedNotes.concept_handoff_path).concepts, handoff.concepts);
  assert.match(f.run("distill", { ...named, claims: [], concepts: [] }).error, /notes_already_exists/);
  assert.ok(readFileSync(namedNotes.notes_path, "utf8").includes(exact));
  assert.deepEqual(readJson(namedNotes.concept_handoff_path).concepts, handoff.concepts);
  assert.equal(readFileSync(notes.notes_path, "utf8"), content);
  assert.deepEqual(readJson(notes.concept_handoff_path), handoff);
  assert.match(f.run("distill", { source_dir, claims: [], output_name: "../out" }).error, /invalid_notes_output_name/);
  const badDistill = f.run("distill", { concepts: "not-a-list", output_name: "../bad" });
  assert.equal(badDistill.ok, false);
  for (const tok of ["missing_source_dir", "invalid_claims", "invalid_concepts", "invalid_notes_output_name"]) {
    assert.ok(String(badDistill.error || "").includes(tok), `read_distill error missing ${tok}: ${badDistill.error}`);
  }
  const second = f.run("distill", { source_dir, output_name: "part-two", claims: [{}], lang: "en" });
  assert.match(readFileSync(second.notes_path, "utf8"), /▲ unverified/);
  const original = readFileSync(files[0], "utf8");
  writeFileSync(files[0], original + "foreign");
  assert.match(f.ingest(source_path).error, /output_exists_create_only/);
  assert.equal(readFileSync(files[0], "utf8"), original + "foreign");
});

test("read processes 300 PDF pages in a child below 350 MB peak RSS and rejects 301 pages", (t) => {
  const f = fixture(t);
  const text = Array.from({ length: 28 }, (_, n) => `Line ${n + 1}: measured PDF text äöüß and 🧪 𝒞 from the lab`).join("\n");
  const source_path = f.file("large.pdf", pdf(text, { pages: 300 }));
  const hook = 'process.on("exit", () => process.stderr.write(`peak_rss_kib=${process.resourceUsage().maxRSS}\n`));';
  const { data, stderr, status } = f.raw("ingest", { source_path, project_dir: f.project }, { nodeArgs: ["--import", `data:text/javascript,${encodeURIComponent(hook)}`] });
  assert.equal(status, 0, JSON.stringify(data));
  assert.equal(data.anchors.length, 300);
  assert.equal(f.run("quote", { source_dir: data.source_dir, evidence_id: data.anchors.at(-1).evidence_id }).quote, text);
  const kib = Number(/peak_rss_kib=(\d+)/.exec(stderr)?.[1]);
  assert.ok(kib > 0 && kib * 1024 < 350_000_000, `peak RSS: ${kib} KiB`);
  t.diagnostic(`300 pages, peak RSS ${kib} KiB (${(kib * 1024 / 1e6).toFixed(2)} MB)`);
  const over = f.ingest(f.file("oversize.pdf", pdf(text, { pages: 301 })));
  assert.match(over.error, /pdf_too_many_pages: max 300 pages/);
});

function startServer(t, bundle, env) {
  const child = spawn(process.execPath, [bundle], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const closed = once(child, "close");
  t.after(async () => {
    child.stdin.end();
    child.kill();
    await closed;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  return async (method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const { value } = await lines.next();
    assert.ok(value, stderr);
    const message = JSON.parse(value);
    assert.equal(message.id, id);
    assert.equal(message.error, undefined, JSON.stringify(message));
    return method === "tools/call" ? JSON.parse(message.result.content[0].text) : message.result;
  };
}

async function register(call, urlFile, project) {
  const pending = call("tools/call", { name: "gate_open", arguments: { kind: "project_register", path: project, wait_ms: 5000 } });
  for (let i = 0; i < 100 && !existsSync(urlFile); i++) await delay(25);
  const gate = new URL(readFileSync(urlFile, "utf8").trim());
  const page = await fetch(gate);
  assert.equal(page.status, 200);
  const html = await page.text();
  const gate_token = /name="gate_token"\s+value="([0-9a-f]+)"/.exec(html)?.[1];
  assert.ok(gate_token);
  const res = await fetch(new URL("/decide", gate), { method: "POST", headers: { Origin: gate.origin, "Sec-Fetch-Site": "same-origin" },
    body: new URLSearchParams({ gate_token, decision: "approve" }) });
  assert.equal(res.status, 200, await res.text());
  const result = await pending;
  assert.match(result.project_ref, /^prj_[a-z0-9]+$/);
  return result.project_ref;
}

function install(env, ...args) {
  const result = spawnSync(process.execPath, [join(DIST, "install.mjs"), ...args, "--json"], { env, encoding: "utf8", windowsHide: true, timeout: 10_000 });
  assert.ifError(result.error);
  return result;
}

test("open installed server keeps its verified read bundle after an update", { timeout: 30_000 }, async (t) => {
  const f = fixture(t);
  const urlFile = join(f.base, "gate-url.txt");
  const env = { ...f.env, SCALED_THINKING_TEST_URL_FILE: urlFile };
  const flags = ["--client", "json-mcp", "--config", join(f.base, "client.json"), "--version", "0.1.0", "--source", DIST];
  const plan = JSON.parse(install(env, "plan", ...flags).stdout);
  const apply = install(env, "apply", ...flags, "--plan-sha", plan.plan_sha);
  assert.equal(apply.status, 0, apply.stderr);
  const call = startServer(t, plan.launcher_path, env);
  const project_ref = await register(call, urlFile, f.project);
  const source_path = f.file("evidence.txt", "Evidence from the running session");
  const read = () => call("tools/call", { name: "artifact_write", arguments: { kind: "read_ingest", project_ref, payload: { source_path } } });
  const ingested = await read();
  assert.equal(ingested.status, "ok", JSON.stringify(ingested));

  const next = join(f.base, "next-version");
  mkdirSync(join(next, "tools"), { recursive: true });
  const oldTool = readFileSync(TOOL);
  const newTool = Buffer.concat([oldTool, Buffer.from("\n// New version\n")]);
  const newServer = readFileSync(join(DIST, "server.mjs"), "utf8").replaceAll(sha(oldTool), sha(newTool));
  writeFileSync(join(next, "server.mjs"), newServer);
  writeFileSync(join(next, "tools", "read.mjs"), newTool);
  const update = install(env, "update", "--version", "0.2.0", "--source", next);
  assert.equal(update.status, 0, update.stderr);
  assert.deepEqual(readJson(join(f.state, "app", "current.json")), { active: "v0.2.0", previous: "v0.1.0" });
  const after = await read();
  assert.equal(after.reused, true, JSON.stringify(after));
});

test("read flows through all MCP commands and refuses modified installed bundles", { timeout: 30_000 }, async (t) => {
  const f = fixture(t);
  const urlFile = join(f.base, "gate-url.txt");
  const env = { ...f.env, SCALED_THINKING_TEST_URL_FILE: urlFile };
  const call = startServer(t, join(DIST, "server.mjs"), env);
  await call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "read-test", version: "1" } });
  assert.equal((await call("tools/list")).tools.length, 8);
  assert.match((await call("tools/call", { name: "guide", arguments: { topic: "read", lang: "de" } })).content, /# read: Trustworthy quotes and source notes/);
  const project_ref = await register(call, urlFile, f.project);
  const write = (rpc, kind, payload) => rpc("tools/call", { name: "artifact_write", arguments: { kind, project_ref, payload } });
  const text = "Evidence 🧪 für 𝒞";
  const source_path = f.file("meeting.txt", text);
  const ingest = await write(call, "read_ingest", { source_path, project_dir: f.base });
  assert.equal(ingest.status, "ok", JSON.stringify(ingest));
  const { source_dir, anchors: [{ evidence_id }] } = ingest;
  assert.ok(source_dir.startsWith(join(f.project, "read")));
  assert.equal((await write(call, "read_quote", { source_dir, evidence_id })).quote, text);
  assert.equal((await write(call, "read_verify", { source_dir, source_path, items: [{ evidence_id, expected_quote: text }] })).verified_all, true);
  const local = connect((name, args) => call("tools/call", { name, arguments: args }));
  const original = await local.read_verify({ project_ref, payload: { source_dir, source_path, items: [{ evidence_id, expected_quote: text }] } });
  assert.equal(original.source_rechecked, true);
  assert.equal(original.verified_all, true);
  const changed = await local.read_verify({ project_ref, payload: { source_dir, source_path, items: [{ evidence_id, expected_quote: text + " changed" }] } });
  assert.equal(changed.verified_all, false);
  assert.equal((await local.read_quote({ project_ref, payload: { source_dir, evidence_id } })).quote, text);
  const notes = await write(call, "read_distill", { source_dir, source_path, claims: [{ evidence_id }], concepts: [{ term: "Evidence", definition: "A supported observation", evidence_id }] });
  assert.match(readFileSync(notes.notes_path, "utf8"), /✓ Section 1/);
  assert.equal(readJson(notes.concept_handoff_path).concepts[0].quote, text);
  const junction = join(f.project, "alias");
  symlinkSync(source_dir, junction, process.platform === "win32" ? "junction" : "dir");
  for (const badDir of [f.base, `${f.project}/read/../read`, junction]) {
    assert.match((await write(call, "read_quote", { source_dir: badDir, evidence_id })).error, /invalid_source_dir/);
  }

  const flags = ["--client", "json-mcp", "--config", join(f.base, "client.json"), "--version", "0.2.0", "--source", DIST];
  const plan = JSON.parse(install(env, "plan", ...flags).stdout);
  const apply = install(env, "apply", ...flags, "--plan-sha", plan.plan_sha);
  assert.equal(apply.status, 0, apply.stderr);
  const receipt = readJson(join(f.state, "install-receipt.json"));
  const toolPath = join(plan.version_dir, "tools", "read.mjs");
  const originalTool = readFileSync(TOOL);
  assert.deepEqual(readFileSync(toolPath), originalTool);
  assert.equal(receipt.versions["v0.2.0"].tools_sha256["read.mjs"], sha(originalTool));
  assert.equal(install(env, "install_verify").status, 0);
  const installed = startServer(t, plan.launcher_path, env);
  assert.equal((await write(installed, "read_ingest", { source_path })).reused, true);
  writeFileSync(toolPath, 'process.stdout.write(JSON.stringify({ ok: true, substituted: true }));\n');
  const verification = install(env, "install_verify");
  assert.equal(verification.status, 1);
  assert.ok(JSON.parse(verification.stdout).issues.includes("tool_sha256_mismatch:read.mjs"));
  assert.match((await write(installed, "read_ingest", { source_path })).error, /tool_sha256_mismatch:read\.mjs/);
  assert.match(install(env, "apply", ...flags, "--plan-sha", plan.plan_sha).stderr, /same_version_bundle_changed: tool_sha256_mismatch/);
  assert.match(install(env, "update", "--version", "0.2.0", "--source", DIST).stderr, /same_version_bundle_changed: tool_sha256_mismatch/);
  const update = install(env, "update", "--version", "0.2.1", "--source", DIST);
  assert.equal(update.status, 0, update.stderr);
  assert.equal(readJson(join(f.state, "install-receipt.json")).versions["v0.2.1"].tools_sha256["read.mjs"], sha(originalTool));
  assert.match(install(env, "rollback").stderr, /tool_sha256_mismatch:read\.mjs/);
  writeFileSync(toolPath, originalTool);
  assert.equal(install(env, "rollback").status, 0);

  const swapped = join(f.base, "swapped-source");
  mkdirSync(join(swapped, "tools"), { recursive: true });
  const server = readFileSync(join(DIST, "server.mjs"));
  const modifiedTool = Buffer.concat([originalTool, Buffer.from("\n// Changed bundle bytes\n")]);
  writeFileSync(join(swapped, "server.mjs"), server);
  writeFileSync(join(swapped, "tools", "read.mjs"), modifiedTool);
  const swappedUpdate = install(env, "update", "--version", "0.2.2", "--source", swapped, "--expected-sha", sha(server));
  assert.equal(swappedUpdate.status, 0, swappedUpdate.stderr);
  const swappedReceipt = readJson(join(f.state, "install-receipt.json")).versions["v0.2.2"];
  assert.equal(swappedReceipt.server_sha256, sha(server));
  assert.equal(swappedReceipt.tools_sha256["read.mjs"], sha(modifiedTool));
  const updated = startServer(t, plan.launcher_path, env);
  assert.equal((await write(updated, "read_ingest", { source_path })).error, "tool_sha256_mismatch:read.mjs");
});

test("matching words cannot prove a negated claim or transfer a registration count to paid places", (t) => {
  const f = fixture(t);
  const cases = [
    {
      "lang": "de",
      "text": "Für den Abendkurs liegen 12 Anmeldungen vor. 8 Plätze sind bezahlt. Die Mindestzahl von 10 bezahlten Plätzen wurde nicht erreicht.",
      "claims": [
        "Die Mindestzahl von 10 bezahlten Plätzen wurde nicht erreicht.",
        "Die Mindestzahl von 10 bezahlten Plätzen wurde erreicht.",
        "12 Plätze sind bezahlt.",
        "14 Plätze sind bezahlt.",
        "Das Orchester probt sonntags."
      ]
    },
    {
      "lang": "en",
      "text": "The evening class has 12 registrations. 8 places are paid for. The minimum of 10 paid places was not reached.",
      "claims": [
        "The minimum of 10 paid places was not reached.",
        "The minimum of 10 paid places was reached.",
        "12 places are paid for.",
        "14 places are paid for.",
        "The orchestra rehearses on Sundays."
      ]
    }
  ];
  for (const { lang, text, claims } of cases) {
    const source_path = f.file("workshop-" + lang + ".txt", text);
    const audit = f.run("check_claims", { project_dir: f.project, source_path, lang, claims, save: false });
    assert.equal(audit.verified_all, false);
    assert.equal(audit.meaning_checked, false);
    assert.deepEqual(audit.results.map(r => r.verdict), ["supported", "unchecked", "unchecked", "altered", "missing"]);
    assert.equal(audit.results[0].matched_scope, "whole_sentence");
    for (const result of audit.results.slice(1, 3)) {
      assert.equal(result.matched_scope, "candidate");
      assert.ok(result.mismatch_reasons.includes("passage_requires_review"));
    }
  }
});

test("v0.9 read_check_claims: deterministic verbatim, hyphenation, number/page/quote mismatch, missing, scan-unchecked, calibration, CLI claims_file & MCP E2E", async (t) => {
  const f = fixture(t);
  const pdfA = f.file(
    "study-alpha.pdf",
    pdf("The cohort tracked 120 students across 2024\nand observed a 24% drop in citation errors\nduring Ent-\nwicklung of weekly drafts.")
  );
  const pdfB = f.file(
    "study-beta.pdf",
    pdf("Remote mentoring raised solo recall accuracy\nfrom 61% to 78% after 14 days without notes.")
  );
  const scanPdf = f.file("scan-only.pdf", pdf("ignored", { scan: true }));

  // 1) Multi-PDF check covering supported, hyphenated quote, number mismatch, quote mismatch, wrong page, missing & calibration
  const res = f.run("check_claims", {
    project_dir: f.project,
    source_paths: [pdfA, pdfB],
    lang: "de",
    title: "Thesis-Pruefung",
    output_name: "thesis-v1",
    claims: [
      { id: "C1", claim: "Exact quote check", quote: "tracked 120 students across 2024", expected_page: "1", user_confidence: "belegt" },
      { id: "C2", claim: "Hyphenation check", quote: "citation errors during Entwicklung of weekly drafts", user_confidence: "unsicher" },
      { id: "C3", claim: "The cohort tracked 120 students across 2024 and observed a 42% drop in citation errors.", user_confidence: "belegt" },
      { id: "C4", claim: "Altered quote check", quote: "observed a 24% surge in citation errors during weekly drafts", user_confidence: "unsicher" },
      { id: "C5", claim: "Wrong page citation", quote: "solo recall accuracy from 61% to 78%", expected_page: "3", user_confidence: "belegt" },
      { id: "C6", claim: "Quantum blockchain increased exam scores by 99% in Mars schools.", user_confidence: "belegt" },
      { id: "C7", claim: "Remote mentoring raised solo recall accuracy from 61% to 78% after 14 days without notes." },
    ],
  });

  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.verified_all, false);
  const byId = Object.fromEntries(res.results.map((r) => [r.id, r]));
  assert.equal(byId.C1.verdict, "supported");
  assert.equal(byId.C1.source_name, "study-alpha.pdf");
  assert.match(String(byId.C1.evidence_id || ""), /^rt1:page_1:/);
  assert.equal(byId.C2.verdict, "supported", JSON.stringify(byId.C2));
  assert.equal(byId.C3.verdict, "altered");
  assert.ok(byId.C3.mismatch_reasons.includes("number_mismatch"), JSON.stringify(byId.C3));
  assert.ok(byId.C3.missing_numbers.includes("42%"), JSON.stringify(byId.C3));
  assert.equal(byId.C4.verdict, "altered");
  assert.ok(byId.C4.mismatch_reasons.includes("quote_mismatch"), JSON.stringify(byId.C4));
  assert.equal(byId.C5.verdict, "altered");
  assert.ok(byId.C5.mismatch_reasons.includes("page_mismatch"), JSON.stringify(byId.C5));
  assert.equal(byId.C5.source_name, "study-beta.pdf");
  assert.equal(byId.C6.verdict, "missing");
  assert.equal(byId.C7.verdict, "supported");
  assert.equal(byId.C7.source_name, "study-beta.pdf");

  assert.deepEqual(res.summary, { total: 7, supported: 3, altered: 3, missing: 1, unchecked: 0 });
  assert.equal(res.calibration.rated_total, 6);
  assert.equal(res.calibration.unrated, 1);
  assert.equal(res.calibration.blindspots, 3); // C3, C5, C6 marked belegt but altered/missing
  assert.equal(res.calibration.confirmed_doubts, 1); // C4 marked unsicher and altered
  assert.equal(res.calibration.overcautious, 1); // C2 marked unsicher but supported
  assert.equal(res.calibration.accurate_confident, 1); // C1 marked belegt and supported

  const reportMd = readFileSync(res.report_path, "utf8");
  assert.match(reportMd, /# Thesis-Pruefung/);
  assert.match(reportMd, /✓ belegt/);
  assert.match(reportMd, /~ abweichend/);
  assert.match(reportMd, /✗ nicht gefunden/);
  assert.ok(!reportMd.includes("\u2014"), "CLAIM-CHECK.md must contain 0 em-dashes");
  assert.equal(readJson(res.json_path).schema, "scaled-thinking/read-claim-check/v1");

  // 2) Scan-only PDF honestly reports unchecked
  const scanRes = f.run("check_claims", {
    project_dir: f.project,
    source_path: scanPdf,
    claims: ["Some scanned claim"],
    save: false,
  });
  assert.equal(scanRes.ok, true);
  assert.equal(scanRes.summary.unchecked, 1);
  assert.equal(scanRes.results[0].verdict, "unchecked");

  // 3) Standalone CLI --out + claims_file mode (for 5-student Wizard-of-Oz checks without MCP)
  const claimsTxt = f.file("student-claims.md", [
    "# Draft Claims",
    "- [belegt] [S. 1] Remote mentoring raised solo recall accuracy from 61% to 78% after 14 days without notes.",
    "- [unsicher] Completely invented moon study with 999 participants.",
  ].join("\n"));
  const outDir = join(f.base, "wizard-out");
  const cliRes = f.run("check_claims", { source_path: pdfB, claims_file: claimsTxt, lang: "de", output_name: "student1" }, { args: ["--out", outDir] });
  assert.equal(cliRes.ok, true, JSON.stringify(cliRes));
  assert.equal(cliRes.summary.supported, 1);
  assert.equal(cliRes.summary.missing, 1);
  assert.equal(cliRes.calibration.confirmed_doubts, 1);
  assert.ok(existsSync(join(outDir, "read", "CLAIM-CHECK-student1.md")));

  // 4) Full MCP E2E via artifact_write(kind="read_check_claims")
  const urlFile = join(f.base, "claim-url.txt");
  const env = { ...f.env, SCALED_THINKING_TEST_URL_FILE: urlFile };
  const call = startServer(t, join(DIST, "server.mjs"), env);
  await call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "claim-e2e", version: "1" } });
  const project_ref = await register(call, urlFile, f.project);
  const mcpCheck = await call("tools/call", {
    name: "artifact_write",
    arguments: {
      kind: "read_check_claims",
      project_ref,
      payload: { source_path: pdfB, claims: ["Remote mentoring raised solo recall accuracy from 61% to 78% after 14 days without notes."], lang: "de", output_name: "mcp-run" },
    },
  });
  assert.equal(mcpCheck.ok, true, JSON.stringify(mcpCheck));
  assert.equal(mcpCheck.verified_all, true);
  assert.equal(mcpCheck.summary.supported, 1);
  assert.ok(existsSync(mcpCheck.report_path));
});

function journalCase(f, name, line, depth = "original") {
  const source_path = f.file(name + ".txt", "📌 Field log\n" + line + "\nEnd.\n");
  const { source_dir, anchors } = f.ingest(source_path);
  const c = { id: name + "-claim", work: name, evidence_id: anchors[0].evidence_id, quote: line,
    claim: line, kind: "Observation", context: "One shift", limit: "One shift need not represent the next." };
  const w = { id: name, role: "Record", reference: "Workshop log", version: "April", depth, source_path, source_dir };
  const g = { id: name + "-goal", task: "Explain the count", question: "Would you open another desk?", origin: "Shift plan", claims: [c.id] };
  const chapter = { scene: "The team can open a desk.", fictional: true, explanation: "Check the period before extrapolating.",
    basis: c.id, answer: "Repeat the count on a comparable day.", objection: "A peak may need cover today.",
    change: "Tomorrow is a holiday.", transfer: "Which part of your recommendation still holds?" };
  const input = { mode: "both", output_name: name, title: "Plan the next shift", works: [w], claims: [c],
    goals: [{ ...g, chapter }], next: "Obtain another count." };
  return { w, c, g, chapter, input };
}

test("Code Mode turns a source map into private case practice, then finds one exact passage without rereading the file", { timeout: 30000 }, async t => {
  const f = fixture(t), urlFile = join(f.base, "journal-url.txt");
  const call = startServer(t, join(DIST, "server.mjs"), { ...f.env, SCALED_THINKING_TEST_URL_FILE: urlFile });
  await call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "journal-test", version: "1" } });
  const guide = program => call("tools/call", { name: "guide", arguments: { topic: "code", program } });
  for (const id of ["learn", "read"]) {
    const description = await guide({ describe: id });
    assert.ok(description.references.includes("source-journal"));
    assert.ok(description.actions.includes("read_journal"));
  }
  assert.ok((await guide({ reference: "source-journal" })).sections.length >= 4);
  assert.equal((await guide({ action: "read_journal" })).executed, false);
  const local = connect((name, args) => call("tools/call", { name, arguments: args }));
  const project_ref = await register(call, urlFile, f.project);
  const journal = payload => local.read_journal({ project_ref, payload });
  assert.deepEqual((await journal({ mode: "resume" })).journals, []);
  const { w, g, chapter, input } = journalCase(f, "desk", "Eight repairs took 90 minutes.");
  const gap = { ...g, id: "staff", claims: [], gap: "Staff time missing." };
  const map = await journal({ ...input, mode: "sources", goals: [g, gap], lang: "de" });
  assert.equal(map.ok, true, JSON.stringify(map));
  const evidence = readJson(map.evidence_path);
  assert.equal(evidence.location, "Abschnitt 1");
  assert.doesNotMatch(readFileSync(map.journal_path, "utf8"), /Repeat the count/);
  const checked = await local.read_verify({ project_ref, payload: { source_dir: w.source_dir, source_path: w.source_path,
    items: [{ evidence_id: evidence.evidence_id, expected_quote: evidence.quote }] } });
  assert.equal(checked.source_rechecked && checked.verified_all, true);
  const old = readFileSync(w.source_path);
  const written = await journal({ mode: "journal", previous: map.revision, output_name: "practice", goals: input.goals,
    next: "Try a holiday shift.", corrections: "Count repairs, not people." });
  assert.equal(written.written, true, JSON.stringify(written));
  assert.deepEqual((await journal({ mode: "resume" })).journals, ["desk", "practice"]);
  const byName = await journal({ mode: "resume", previous: "practice" });
  assert.equal(byName.revision, written.revision);
  assert.equal(byName.page_matches, true);
  const book = readJson(written.map_path);
  assert.deepEqual(book.goals, [...input.goals, gap]);
  assert.ok(!JSON.stringify(book).includes(JSON.stringify(f.project).slice(1, -1)));
  assert.match(readFileSync(written.overview_path, "utf8"), /Staff time missing\./);
  assert.deepEqual(readFileSync(w.source_path), old);
  writeFileSync(w.source_path, "A later version");
  const read = await journal({ mode: "resume", previous: written.revision, select: evidence.id });
  assert.deepEqual(read.unprobed, [w.id]);
  assert.equal(read.page_matches, true);
  assert.equal(read.written, false);
  assert.deepEqual(read.claims, [evidence]);
  assert.equal(read.goals.length, 1);
  assert.equal(read.goals[0].practice, true);
  assert.ok(!JSON.stringify(read).includes(chapter.answer));
  const probe = await journal({ mode: "resume", previous: written.revision, probe: [{ id: w.id, source_path: w.source_path }] });
  assert.deepEqual(probe.affected, { works: [w.id], claims: [evidence.id], goals: [g.id], chapters: [g.id] });
  writeFileSync(written.journal_path, "stale");
  assert.equal((await journal({ mode: "resume", previous: written.revision })).page_matches, false);
});

test("revisions drop superseded passages and only reopen affected judgements", { timeout: 30000 }, t => {
  const f = fixture(t), run = p => f.run("journal", { ...p, project_dir: f.project });
  const a = journalCase(f, "count", "Eleven visitors."), b = journalCase(f, "weather", "It rained.");
  const c = journalCase(f, "estimate", "Attendance was estimated at nine.");
  const original = run({ ...a.input, works: [a.w, b.w, c.w], claims: [a.c, b.c, { ...c.c, conflicts: [a.c.id] }],
    goals: [...a.input.goals, ...b.input.goals, ...c.input.goals] });
  assert.equal(original.written, true, original.error);
  const old = readFileSync(original.journal_path);
  const patch = { mode: "journal", previous: original.revision, next: "Recheck the comparison." };
  const again = run({ ...patch, output_name: "recheck", works: [a.w], claims: [a.c] });
  assert.deepEqual(again.review, []);
  const fresh = journalCase(f, "count", "Thirteen visitors.");
  const revised = run({ ...patch, output_name: "second", works: [fresh.w], claims: [fresh.c] });
  assert.deepEqual(revised.review, [a.g.id, c.g.id]);
  assert.deepEqual(revised.affected.chapters, [a.g.id, c.g.id]);
  const book = readJson(revised.map_path);
  assert.deepEqual(book.goals[1], b.input.goals[0]);
  assert.equal(book.goals[0].chapter, undefined);
  assert.equal(book.goals[2].chapter, undefined);
  const page = readFileSync(revised.journal_path, "utf8");
  assert.doesNotMatch(page, /Eleven visitors/);
  assert.match(page, /Thirteen visitors/);
  const embedded = /<script id="journal-data" [^>]+>([\s\S]+?)<\/script>/.exec(page)[1];
  assert.deepEqual(JSON.parse(embedded), book);
  assert.deepEqual(readFileSync(original.journal_path), old);
  const updated = run({ ...patch, previous: revised.revision, output_name: "third", goals: fresh.input.goals });
  assert.deepEqual(updated.review, [c.g.id]);
  const missing = { ...fresh.w, depth: "missing" };
  delete missing.source_path;
  delete missing.source_dir;
  const removed = run({ ...patch, previous: updated.revision, output_name: "removed", works: [missing] });
  assert.deepEqual(readJson(removed.map_path).goals[0].claims, []);
  assert.deepEqual(readJson(removed.map_path).claims.map(c => c.id), [b.c.id, c.c.id]);
  assert.deepEqual(readJson(removed.map_path).claims[1].conflicts, []);
  assert.equal(run({ mode: "resume", previous: removed.revision, select: a.c.id }).ok, false);
});

test("journal rejects broken links, duplicate copies, unsupported conclusions and accidental overwrites", { timeout: 30000 }, t => {
  const f = fixture(t), run = p => f.run("journal", { ...p, project_dir: f.project });
  const { w, c, g, input } = journalCase(f, "lines", "Eight repairs. Eight repairs.");
  const other = journalCase(f, "other", "No records.");
  const tries = [
    [{ output_name: "../outside" }, /invalid_journal/],
    [{ works: [w, { ...w, id: "copy" }] }, /duplicate copy/],
    [{ claims: [c, c] }, /duplicate id/],
    [{ claims: [{ ...c, quote: "Eight repairs." }] }, /ambiguous quotation/],
    [{ claims: [{ ...c, quote: "Nine repairs." }] }, /missing or ambiguous/],
    [{ claims: [{ ...c, evidence_id: other.c.evidence_id }] }, /wrong edition/],
    [{ claims: [{ ...c, related: ["absent"] }] }, /claim link/],
    [{ claims: [{ ...c, conflicts: [c.id] }] }, /claim link/],
    [{ works: [{ ...w, depth: "abstract" }] }, /original basis/],
    [{ works: [{ ...w, source_dir: f.base }] }, /outside_project/],
    [{ works: [{ ...w, source_path: join(w.source_dir, "document.md") }] }, /outside generated/],
    [{ goals: [g] }, /chapter or gap/],
    [{ goals: [{ ...g, claims: [] }] }, /unmapped goal/],
    [{ goals: [{ ...g, privateAnswers: ["do not keep"] }] }, /unexpected field/],
    [{ mode: "resume" }, /unexpected field/],
    [{ mode: "sources" }, /chapter/],
  ];
  for (const [bad, error] of tries) {
    const failure = run({ ...input, ...bad });
    assert.match(failure.error ?? "", error, JSON.stringify(bad));
    assert.equal(existsSync(join(f.project, "read", "journal-lines.json")), false);
  }
  const collision = join(f.project, "read", "journal-lines.html");
  writeFileSync(collision, "Keep this");
  assert.match(run(input).error, /journal_already_exists/);
  for (const ext of ["json", "jsonl", "md"]) assert.equal(existsSync(join(f.project, "read", "journal-lines." + ext)), false);
  assert.equal(readFileSync(collision, "utf8"), "Keep this");
  const attack = "</script><img src=x onerror=alert(1)>$&";
  const safe = run({ ...input, title: attack, output_name: "safe" });
  assert.equal(readJson(safe.map_path).title, attack);
  assert.ok(!readFileSync(safe.journal_path, "utf8").includes(attack));
  writeFileSync(safe.map_path, "{}");
  assert.match(run({ mode: "resume", previous: safe.revision }).error, /revision mismatch/);
  assert.match(run({ mode: "resume", previous: "safe" }).error, /revision mismatch/);
});

test("source map keeps a printed reference separate from the physical PDF page and the wording check", { timeout: 30000 }, t => {
  const f = fixture(t), run = p => f.run("journal", { ...p, project_dir: f.project });
  const source_path = f.file("manual.pdf", pdf("Eighteen of thirty trays were returned.", { pages: 2 }));
  const { source_dir, anchors } = f.ingest(source_path);
  const scope = { source_path, source_dir };
  const entry = run({ mode: "sources", output_name: "return", title: "Check a return rate", lang: "de-DE",
    works: [{ ...scope, id: "survey", reference: "Workshop manual", role: "Manual", depth: "original", version: "2" }],
    claims: [{ id: "returned", work: "survey", evidence_id: anchors[1].evidence_id, quote: "Eighteen of thirty trays",
      kind: "Count", context: "One class", claim: "18 of 30 trays came back.", limit: "No interval is given.", locator: "Print 17" }],
    goals: [{ id: "count", task: "Identify the denominator", origin: "Handbook", question: "Which trays count?", claims: ["returned"] }],
    next: "Look up the time window." });
  assert.equal(entry.written, true, entry.error);
  const saved = readJson(entry.evidence_path);
  assert.equal(saved.location, "Seite 2");
  assert.equal(saved.locator, "Print 17");
  assert.match(saved.evidence_id, /^rt1:page_2:/);
  const check = f.run("verify", { ...scope, items: [{ evidence_id: saved.evidence_id, expected_quote: saved.quote }] });
  assert.equal(check.source_rechecked && check.verified_all, true);
  assert.equal(readJson(entry.map_path).goals[0].chapter, undefined);
  const forbidden = join(f.state, "state", "privat");
  mkdirSync(forbidden, { recursive: true });
  const file = join(forbidden, "source.txt");
  writeFileSync(file, "A private note");
  assert.match(run({ mode: "resume", previous: "return", probe: [{ id: "survey", source_path: file }] }).error, /private_path_forbidden/);
  const alias = join(f.project, "read", "journal-alias.json");
  symlinkSync(source_dir, alias, process.platform === "win32" ? "junction" : "dir");
  assert.deepEqual(run({ mode: "resume" }).journals, ["return"]);
  assert.match(run({ mode: "resume", previous: "alias" }).error, /invalid_source_file/);
});
