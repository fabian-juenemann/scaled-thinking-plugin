import { getDocumentProxy } from "unpdf";
import type { DocumentText, Metadata } from "./provenance.js";

export async function extractPdf(bytes: Uint8Array): Promise<DocumentText> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>> & { destroy?: () => Promise<void> };
  try {
    const options = { isEvalSupported: false, verbosity: 0 };
    doc = await getDocumentProxy(bytes, options);
  } catch (error) {
    if (/password(?:exception)?/i.test(String(error)) || /\/Encrypt\b/.test(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1"))) {
      return { status: "input_encrypted", doc_type: "pdf", sections: [], metadata: {} };
    }
    throw error;
  }

  try {
    if (doc.numPages > 300) throw new Error("pdf_too_many_pages: max 300 pages");
    const sections: DocumentText["sections"] = [];
    let visible = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent();
        const text = content.items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join("").trim();
        if (visible < 20) for (const point of text) {
          if (/\S/.test(point) && ++visible === 20) break;
        }
        sections.push({ id: `page_${n}`, label_de: `Seite ${n}`, label_en: `Page ${n}`, text });
      } finally {
        page.cleanup();
      }
    }
    const metadata: Metadata = {};
    try {
      const info = (await doc.getMetadata?.())?.info as Record<string, unknown> | undefined;
      if (typeof info?.Title === "string" && info.Title.trim()) metadata.title = info.Title.trim();
      if (typeof info?.Author === "string" && info.Author.trim()) metadata.author = info.Author.trim();
      const year = typeof info?.CreationDate === "string" && /^(?:D:)?(\d{4})/.exec(info.CreationDate)?.[1];
      if (year) metadata.year = year;
    } catch { /* Metadata is optional. */ }
    return { status: visible < 20 ? "no_text_layer" : "ok", doc_type: "pdf", sections: visible < 20 ? [] : sections, metadata };
  } finally {
    if (typeof doc.destroy === "function") await doc.destroy();
    else if (typeof doc.cleanup === "function") await doc.cleanup();
  }
}
