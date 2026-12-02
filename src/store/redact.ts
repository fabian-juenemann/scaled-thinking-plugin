import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync, closeSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { assertNotUncPath } from "./paths.js";
import { assertNotPrivatePath } from "./privacy.js";

const MAX_BYTES = 2 * 1024 * 1024;
const PREVIEW_CAP = 6000;
const ALLOWED_EXT = new Set([".txt", ".md", ".csv", ".json", ".html", ".xml", ".yml", ".yaml", ".log"]);

interface RuleDef {
  category: string;
  tagDe: string;
  tagEn: string;
  re: RegExp;
  validate?: (match: string) => boolean;
}

const RULES: RuleDef[] = [
  {
    category: "secret_key",
    tagDe: "KEY",
    tagEn: "KEY",
    re: /\b(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-proj-[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|xox[baprs]-[A-Za-z0-9-]{16,}|hf_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{20,})\b/g,
  },
  {
    category: "secret_key",
    tagDe: "KEY",
    tagEn: "KEY",
    re: /((?:password|passwort|passwd|api[_-]?key|secret[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["']?)([^\s"',;}{]{6,120})(["']?)/gi,
  },
  {
    category: "iban",
    tagDe: "IBAN",
    tagEn: "IBAN",
    re: /\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}(?:[\s-]?[A-Z0-9]{1,4})?\b/g,
    validate: (m) => {
      const compact = m.replace(/[\s-]/g, "");
      return compact.length >= 15 && compact.length <= 34 && /\d{8,}/.test(compact);
    },
  },
  {
    category: "email",
    tagDe: "EMAIL",
    tagEn: "EMAIL",
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    category: "tax_or_id",
    tagDe: "ID",
    tagEn: "ID",
    re: /((?:Steuer-?ID|Steuernummer|Sozialversicherungsnummer|Personalausweis(?:nummer)?|Aktenzeichen|Kundennummer|Versichertennummer|Geburtsdatum|Tax\s*ID|SSN)\s*[:#]?\s*)([A-Z0-9][A-Z0-9./ -]{5,24}[A-Z0-9])/gi,
  },
  {
    category: "phone",
    tagDe: "TELEFON",
    tagEn: "PHONE",
    re: /(?<![\w.])(?:\+(?:49|43|41|[1-9]\d{0,2})|00\d{2}|0[1-9]\d{1,4})[\s./-]?(?:\(\d{1,5}\)[\s./-]?)?\d[\d\s./-]{5,14}\d(?![\w.])/g,
    validate: (m) => {
      if (/^\d{4}[-./]\d{2}[-./]\d{2}$/.test(m.trim())) return false;
      const digits = m.replace(/\D/g, "");
      return digits.length >= 8 && digits.length <= 16;
    },
  },
  {
    category: "ipv4",
    tagDe: "IP",
    tagEn: "IP",
    re: /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g,
    validate: (m) => m.split(".").every((p) => Number(p) <= 255) && m !== "127.0.0.1" && m !== "0.0.0.0",
  },
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readSourceText(rawPath: string): { text: string; name: string; ext: string } {
  assertNotUncPath(rawPath);
  assertNotPrivatePath(rawPath);
  if (rawPath.split(/[/\\]/).includes("..")) throw new Error("path_traversal_forbidden");
  const abs = resolve(rawPath.trim());
  const st = lstatSync(abs);
  if (!st.isFile() || relative(abs, realpathSync(abs))) throw new Error("invalid_source_file: expected a regular file without symlinks");
  if (st.size > MAX_BYTES) throw new Error("redact_file_too_large: max 2 MiB");
  const ext = extname(abs).toLowerCase() || ".txt";
  if (!ALLOWED_EXT.has(ext)) throw new Error(`unsupported_redact_extension: "${ext}"`);
  const buf = readFileSync(abs);
  if (buf.subarray(0, 8192).includes(0)) throw new Error("binary_file_not_supported");
  return { text: buf.toString("utf8"), name: basename(abs), ext };
}

function writeCreateOnly(path: string, content: string): void {
  const fd = openSync(path, "wx");
  try { writeFileSync(fd, content, "utf8"); } finally { closeSync(fd); }
}

export function handleRedactCopy(
  proj: { project_ref: string; project_realpath: string },
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const de = typeof payload.lang === "string" && /^de(?:[-_]|$)/i.test(payload.lang);
  const mode = String(payload.mode || "preview").trim().toLowerCase();
  if (mode !== "preview" && mode !== "export") throw new Error('invalid_redact_mode: expected "preview" or "export"');

  let sourceText = "";
  let sourceName: string | null = null;
  let ext = ".txt";
  if (typeof payload.source_path === "string" && payload.source_path.trim()) {
    const loaded = readSourceText(payload.source_path);
    sourceText = loaded.text;
    sourceName = loaded.name;
    ext = loaded.ext;
  } else if (typeof payload.text === "string" && payload.text.trim()) {
    sourceText = payload.text;
  } else {
    throw new Error("missing_redact_input: provide source_path or text");
  }

  const customTerms = Array.isArray(payload.custom_terms)
    ? Array.from(new Set(payload.custom_terms.map((x) => String(x || "").trim()).filter((x) => x.length >= 2))).sort((a, b) => b.length - a.length)
    : [];

  const counts: Record<string, number> = { secret_key: 0, iban: 0, email: 0, phone: 0, tax_or_id: 0, ipv4: 0, custom_term: 0 };
  const tokenMap = new Map<string, string>();
  const nextTag = (cat: string, tag: string, rawVal: string): string => {
    const key = `${cat}\0${rawVal.toLowerCase()}`;
    const existing = tokenMap.get(key);
    if (existing) { counts[cat]++; return existing; }
    counts[cat]++;
    const num = [...tokenMap.keys()].filter((k) => k.startsWith(`${cat}\0`)).length + 1;
    const tok = `[${tag}_${num}]`;
    tokenMap.set(key, tok);
    return tok;
  };

  let out = sourceText;
  for (const rule of RULES) {
    const tag = de ? rule.tagDe : rule.tagEn;
    out = out.replace(rule.re, (...args) => {
      const full = String(args[0]);
      if (rule.validate && !rule.validate(full)) return full;
      // Labelled group patterns (secret_key key=value, tax_or_id label: value) keep the label intact and redact only the value.
      if (rule.category === "secret_key" && typeof args[2] === "string" && typeof args[1] === "string") {
        const suffix = typeof args[3] === "string" ? args[3] : "";
        return `${args[1]}${nextTag(rule.category, tag, args[2])}${suffix}`;
      }
      if (rule.category === "tax_or_id" && typeof args[2] === "string" && typeof args[1] === "string") {
        return `${args[1]}${nextTag(rule.category, tag, args[2])}`;
      }
      return nextTag(rule.category, tag, full);
    });
  }

  for (const term of customTerms) {
    const rx = new RegExp(escapeRegex(term), "gi");
    out = out.replace(rx, (m) => nextTag("custom_term", de ? "BEGRIFF" : "TERM", m));
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const outputName = payload.output_name;
  if (outputName !== undefined && (typeof outputName !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(outputName) || outputName.length > 64)) {
    throw new Error("invalid_output_name: expected kebab-case <=64 chars");
  }

  let exported_path: string | null = null;
  if (mode === "export") {
    const dir = join(proj.project_realpath, "redacted");
    mkdirSync(dir, { recursive: true });
    const slug = outputName || createHash("sha256").update(out).digest("hex").slice(0, 10);
    exported_path = join(dir, `REDACTED-${slug}${ext}`);
    try { writeCreateOnly(exported_path, out); } catch { throw new Error("redacted_export_already_exists"); }
  }

  const truncated = out.length > PREVIEW_CAP;
  return {
    ok: true,
    mode,
    source_name: sourceName,
    total_redactions: total,
    counts_by_category: counts,
    redacted_preview: truncated ? out.slice(0, PREVIEW_CAP) + "\n..." : out,
    preview_truncated: truncated,
    exported_path,
    unchecked_limits: de
      ? ["Freitext-Zusammenhänge und unbenannte Namen ohne custom_terms bleiben ungeprüft.", "Bilder, Scans und PDF-Grafiken werden nicht geschwärzt."]
      : ["Free-text context and unnamed individuals outside custom_terms stay unchecked.", "Images, scans and embedded graphics are not redacted."],
    optional_next_step: de
      ? "Wenn du möchtest, kannst du eine wichtige Erkenntnis als verknüpfte Konzept-Notiz (concept_note) oder als Lernpack sichern."
      : "If you like, save a key takeaway as a linked concept note (concept_note) or create a study pack from it.",
  };
}
