import { Unzip, UnzipInflate, strFromU8, unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import type { DocumentText, Metadata } from "./provenance.js";

const MAX_ENTRIES = 10_000;
const MAX_XML = 32 * 1024 * 1024;
const MAX_TOTAL = 512 * 1024 * 1024;
const PART = /^(?:docProps\/core\.xml|word\/document\.xml|ppt\/slides\/slide\d+\.xml|ppt\/slides\/_rels\/slide\d+\.xml\.rels|ppt\/notesSlides\/[^/]+\.xml)$/;
const MEDIA = /(?:^(?:word|ppt)\/media\/|\.(?:png|jpe?g|gif|bmp|tiff?|webp|svg|emf|wmf|mp[34]|wav|avi|mov|m4a|webm|wmv|wma|flac|ogg|mpe?g|mkv)$)/i;

function checkName(name: string): void {
  if (name.includes("..") || /^[/\\]|^[a-z]:|\0/i.test(name)) throw new Error("zip_path_traversal");
}

function readXmlParts(bytes: Uint8Array): Map<string, string> {
  let entries = 0;
  unzipSync(bytes, { filter: ({ name }) => {
    checkName(name);
    if (++entries > MAX_ENTRIES) throw new Error("zip_too_many_entries");
    return false;
  } });
  const xmlParts = new Map<string, string>();
  let localEntries = 0;
  let total = 0;
  const zip = new Unzip((file) => {
    checkName(file.name);
    if (++localEntries > MAX_ENTRIES) throw new Error("zip_too_many_entries");
    if (MEDIA.test(file.name) || !/\.(?:xml|rels)$/i.test(file.name)) return;
    if ((file.originalSize ?? 0) > MAX_XML) throw new Error("zip_bomb_detected");
    const chunks: Uint8Array[] = [];
    let size = 0;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      size += chunk.length;
      total += chunk.length;
      if (size > MAX_XML || total > MAX_TOTAL) throw new Error("zip_bomb_detected");
      chunks.push(chunk);
      if (!final) return;
      const data = Buffer.concat(chunks, size);
      const first = data[0];
      const utf16le = (first === 0xff && data[1] === 0xfe) || (first === 0x3c && data[1] === 0);
      const utf16be = (first === 0xfe && data[1] === 0xff) || (first === 0 && data[1] === 0x3c);
      const xml = utf16le || utf16be ? new TextDecoder(utf16le ? "utf-16le" : "utf-16be", { fatal: true }).decode(data) : strFromU8(data).replace(/^\uFEFF/, "");
      if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) throw new Error("xml_doctype_forbidden");
      if (xml.includes("\0")) throw new Error("invalid_xml_encoding");
      if (PART.test(file.name)) {
        if (xmlParts.has(file.name)) throw new Error("zip_duplicate_entry");
        xmlParts.set(file.name, xml);
      }
    };
    file.start();
  });
  zip.register(UnzipInflate);
  // Small compressed chunks also bound allocation before each ondata check.
  for (let i = 0; i < bytes.length; i += 16_384) zip.push(bytes.subarray(i, i + 16_384), i + 16_384 >= bytes.length);
  if (localEntries !== entries) throw new Error("invalid_zip_entries");
  return xmlParts;
}

type XmlNode = { [key: string]: XmlNode[] | string | Record<string, string> };
const parser = new XMLParser({ processEntities: false, ignoreAttributes: false, parseTagValue: false, trimValues: false, preserveOrder: true });

function parse(xml: string): XmlNode[] {
  return parser.parse(xml, true) as XmlNode[];
}

function decodeText(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, name: string) => {
    if (name.startsWith("#")) {
      const cp = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : entity;
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[name] ?? entity;
  });
}

function walk(nodes: XmlNode[], visit: (tag: string, children: XmlNode[], attrs: Record<string, string>) => boolean | void): void {
  for (const node of nodes) {
    for (const [tag, children] of Object.entries(node)) {
      if (Array.isArray(children) && visit(tag, children, (node[":@"] ?? {}) as Record<string, string>) !== false) walk(children, visit);
    }
  }
}

function textOf(nodes: XmlNode[]): string {
  return nodes.map((node) => typeof node["#text"] === "string" ? decodeText(node["#text"]) : "").join("");
}

function coreMetadata(xml?: string): Metadata {
  const metadata: Metadata = {};
  if (xml === undefined) return metadata;
  walk(parse(xml), (tag, children) => {
    const text = textOf(children).trim();
    if (tag === "dc:title" && text) metadata.title = text;
    if (tag === "dc:creator" && text) metadata.author = text;
    const year = tag === "dcterms:created" && /^(\d{4})(?:-|$)/.exec(text)?.[1];
    if (year) metadata.year = year;
  });
  return metadata;
}

function slideText(xml: string, notes = false): string {
  const lines: string[] = [];
  let line = "";
  walk(parse(xml), (tag, children) => {
    if (notes && tag === "p:sp") {
      let decoration = false;
      walk(children, (name, _children, attrs) => {
        if (name === "p:ph" && ["sldNum", "sldImg", "hdr", "ftr", "dt"].includes(attrs["@_type"])) decoration = true;
        return name !== "p:txBody";
      });
      if (decoration) return false;
    }
    if (tag === "a:t") line += textOf(children);
    if (tag === "a:br") line += "\n";
    if (tag === "a:p") {
      walk(children, (run, text) => {
        if (run === "a:t") line += textOf(text);
        if (run === "a:br") line += "\n";
      });
      lines.push(line);
      line = "";
      return false;
    }
  });
  return [...lines, line].join("\n").trim();
}

function notesPath(xml: string): string | undefined {
  let path: string | undefined;
  walk(parse(xml), (tag, _children, attrs) => {
    if (tag.split(":").at(-1) !== "Relationship") return;
    const target = decodeText(attrs["@_Target"] ?? "");
    const notes = attrs["@_Type"]?.endsWith("/notesSlide");
    if (!notes && attrs["@_TargetMode"] === "External") return;
    // In the slide's part URI, one parent segment selects a sibling under ppt/.
    checkName(target.replace(/^\.\.\//, "").replace(/^\/ppt\//, ""));
    if (!notes) return;
    const part = /^(?:\.\.\/|\/ppt\/)(notesSlides\/[a-z\d_-][a-z\d._-]*\.xml)$/i.exec(target)?.[1];
    if (!part || path || attrs["@_TargetMode"] === "External") throw new Error("zip_path_traversal: invalid slide notes relationship");
    path = `ppt/${part}`;
  });
  return path;
}

export function extractOoxml(bytes: Uint8Array, doc_type: "docx" | "pptx"): DocumentText {
  const files = readXmlParts(bytes);
  const metadata = coreMetadata(files.get("docProps/core.xml"));
  const sections: DocumentText["sections"] = [];
  if (doc_type === "docx") {
    const xml = files.get("word/document.xml");
    if (xml === undefined) throw new Error("missing_document_xml");
    walk(parse(xml), (tag, children) => {
      if (tag !== "w:p") return;
      let text = "";
      walk(children, (run, content) => {
        if (run === "w:t") text += textOf(content);
        if (run === "w:tab") text += "\t";
        if (run === "w:br" || run === "w:cr") text += "\n";
      });
      const n = sections.length + 1;
      sections.push({ id: `p_${n}`, label_de: `Absatz ${n}`, label_en: `Paragraph ${n}`, text });
      return false;
    });
  } else {
    const numbers = Array.from(files.keys(), (file) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(file)?.[1]).filter((n) => n !== undefined);
    for (const n of numbers.sort((a, b) => Number(a) - Number(b))) {
      sections.push({ id: `slide_${n}`, label_de: `Folie ${n}`, label_en: `Slide ${n}`, text: slideText(files.get(`ppt/slides/slide${n}.xml`)!) });
      const rels = files.get(`ppt/slides/_rels/slide${n}.xml.rels`);
      const path = rels === undefined ? undefined : notesPath(rels);
      const notes = path && files.get(path);
      if (path && notes === undefined) throw new Error("missing_slide_notes_xml");
      const text = notes ? slideText(notes, true) : "";
      if (text) sections.push({ id: `slide_${n}_notes`, label_de: `Folie ${n} (Notizen)`, label_en: `Slide ${n} (notes)`, text });
    }
  }
  const hasText = sections.some((section) => /\S/.test(section.text));
  return { status: hasText ? "ok" : "no_text_layer", doc_type, sections: hasText ? sections : [], metadata };
}
