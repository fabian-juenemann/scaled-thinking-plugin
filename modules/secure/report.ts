import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getStatePath } from "../../src/store/paths.js";
import { writeAtomic, type ActiveCatalog, type OsvStatus } from "./catalogs.js";
import type { DepsResult } from "./deps.js";
import type { SecretScan, Skipped } from "./secrets.js";

export type Lang = "de" | "en";
export const MARKER = "<!-- scaled-thinking:secure_report/v1 -->";
const SCHEMA = "scaled-thinking/secure_report/v1";
const MAX_CLASSES = 5;
const MAX_SAMPLES = 3;

export interface FindingClass { kind: "malware" | "secret" | "prompt_guard" | "vuln"; key: string; detail: string; count: number; samples: string[] }
export interface SecureReport {
  schema: typeof SCHEMA; created_at_utc: string; project_ref: string;
  coverage: {
    files_scanned: number; bytes_scanned: number; rules_active: number; rules_total: number;
    prompt_rules_active?: number; prompt_rules_total?: number;
    catalog: { source: string; version: string; date_utc: string; stale: boolean }; osv: OsvStatus & { checked: boolean };
    skipped: Skipped; incomplete_files: string[]; lockfiles: string[]; packages_checked: number; packages_unchecked: number;
  };
  classes: FindingClass[]; hidden_classes: number; total_classes: number; total_hits: number; unchecked: { key: string; detail: string }[];
}

const KINDS = {
  de: {
    malware: { title: "Als Schadsoftware bekannte Pakete", impact: "Ein installiertes Paket ist als bösartig gemeldet. Es kann beim Installieren oder Ausführen Daten stehlen oder Schaden anrichten.",
      options: ["Das Paket entfernen und das Projekt erst danach wieder installieren oder starten.", "Zugangsdaten, die auf diesem Rechner gespeichert sind, vorsorglich ändern."], check: "Danach erneut prüfen und bestätigen, dass kein Paket mehr gelistet ist." },
    secret: { title: "Mögliches Geheimnis im Klartext ({key})", impact: "Wer diese Datei sieht, könnte damit auf ein Konto oder einen Dienst zugreifen.",
      options: ["Den Schlüssel beim Anbieter sperren, neu erzeugen und aus der Datei entfernen.", "Wenn es ein Beispielwert ist, durch einen klar erkennbaren Platzhalter ersetzen."], check: "Danach erneut prüfen, ob die Fundstellen verschwunden sind." },
    prompt_guard: { title: "Mögliche Prompt-Injection oder Werkzeug-Manipulation ({key})", impact: "Versteckte oder erzwingende Steuer-Anweisungen können einen KI-Assistenten umlenken oder vertrauliche Daten abziehen.",
      options: ["Die Fundstelle prüfen und fremde oder versteckte Steuer-Anweisungen entfernen, bevor eine KI die Datei liest.", "Stammt die Datei aus einer fremden Quelle oder einem ungeprüften Skill, nicht einbinden oder ausführen."], check: "Danach erneut prüfen, ob die Fundstellen verschwunden sind." },
    vuln: { title: "Bekannte Schwachstelle im Paket {key}", impact: "Eine bekannte Lücke in dieser Paketversion kann je nach Nutzung von außen ausgenutzt werden.",
      options: ["Das Paket auf eine Version ohne bekannte Lücke aktualisieren.", "Wenn das nicht geht, prüfen, ob die betroffene Funktion genutzt wird, und das Risiko bewusst festhalten."], check: "Danach erneut prüfen, ob die Paketversion noch gelistet ist." },
  },
  en: {
    malware: { title: "Packages known as malware", impact: "An installed package is reported as malicious. It can steal data or cause harm during installation or use.",
      options: ["Remove the package before installing or starting the project again.", "Change credentials stored on this computer as a precaution."], check: "Then check again and confirm that no package is listed anymore." },
    secret: { title: "Possible secret in plain text ({key})", impact: "Anyone who sees this file could use it to access an account or service.",
      options: ["Revoke the key with the provider, create a new one and remove it from the file.", "If it is a sample value, replace it with an obvious placeholder."], check: "Then check again whether the locations are gone." },
    prompt_guard: { title: "Possible prompt injection or tool manipulation ({key})", impact: "Hidden or coercive instructions can hijack an AI assistant or trick it into leaking sensitive data.",
      options: ["Inspect the location and remove hidden or coercive instructions before feeding the file to an AI.", "If the file comes from an untrusted third-party skill or source, do not install or run it."], check: "Then check again whether the locations are gone." },
    vuln: { title: "Known weakness in package {key}", impact: "A known flaw in this package version can be exploited from outside, depending on how it is used.",
      options: ["Update the package to a version without known flaws.", "If that is not possible, check whether the affected feature is used and record the risk on purpose."], check: "Then check again whether the package version is still listed." },
  },
};

export const COPY = {
  de: {
    title: "Sicherheitsprüfung", skip: "Zum Inhalt springen", overview: "Übersicht", finish: "Gesehen, zurück zum Chat", date: "Stand", project: "Projekt",
    rescan: "Erneut prüfen", scanned: "Geprüft am",
    intro: "Diese Prüfung zeigt, was gefunden wurde und was nicht geprüft werden konnte. Sie ist keine Freigabe.",
    h1: "1 · Erfassungsbild", h2: "2 · Befunde nach Fehlerklasse", h3: "3 · Nach dem Beheben", unchecked: "Nicht geprüft (◌ unchecked)",
    none: "Im geprüften Bereich hat keine Regel angeschlagen. Das ist keine Garantie: Die Liste nicht geprüfter Bereiche gilt weiterhin.",
    after: "Starte die Prüfung nach dem Beheben erneut. Jede Fehlerklasse kann weitere Varianten haben, auch an Stellen mit dem Hinweis auf weitere Fundstellen. Wichtig bei entfernten Schlüsseln: Löschen aus der Datei reicht nicht. Ein einmal offengelegter Schlüssel bleibt gültig, bis er beim Anbieter gesperrt und neu erzeugt wurde.",
    error: "Die Prüfung konnte nicht abgeschlossen werden. Es liegt kein Ergebnis vor.", options: "Zwei Wege", recheck: "Nachprüfen", rule: "Regel",
    total: "Treffer gesamt", classes: "Fehlerklassen", files: "Geprüfte Dateien", rules: "Aktive Regeln", promptRules: "Prompt-Schutz-Regeln (Cisco Apache-2.0)", catalog: "Regel-Katalog", osv: "Paket-Katalog (OSV / CC-BY-4.0)",
    pgHeading: "Sprachmuster-Hinweise (Prompt-Schutz)",
    pgNote: "Hinweis: Diese Treffer sind Sprachmuster-Warnungen und kein bestätigter Angriff. Gewöhnliche englische Prosa oder Datenschutztexte lösen sie häufiger aus; prüfe jede Fundstelle selbst.",
    skipped: "Ausgelassen", incomplete: "Unvollständig geprüft", bundled: "mitgeliefert", imported: "importiert", osvNone: "nicht importiert",
    stale30: "älter als 30 Tage, bitte aktualisieren", stale7: "älter als 7 Tage, bitte aktualisieren", osvChecked: (n: number) => `${n} Pakete geprüft`,
    more: (n: number) => `+${n} weitere`, hidden: (n: number) => `+${n} weitere Fehlerklassen. Sie erscheinen nach dem Beheben der obigen in der nächsten Prüfung.`,
    skippedText: (s: Skipped) => `${s.dirs} Ordner (.git, node_modules, dist), ${s.symlinks} Verknüpfungen, ${s.binary} Binärdateien, ${s.too_large} Dateien über 2 MB, ${s.over_limit} über der Grenze, ${s.allowlisted} vom Katalog ausgenommen`,
    u: {
      git_history: "Frühere Stände der Dateien im Versionsverlauf", runtime: "Verhalten des Programms beim Ausführen", code_logic: "Programmlogik auf Schwachstellen, zum Beispiel unsichere Eingaben",
      osv_missing: "{d}: Schwachstellen-Katalog noch nicht importiert, Pakete ungeprüft", format_unsupported: "{d}: Format in dieser Version nicht geprüft",
      lockfile_v1: "{d}: altes Format (Version 1) nicht geprüft", no_lockfile: "{d}: ohne package-lock.json bleiben die Pakete ungeprüft", unreadable: "{d}: konnte nicht gelesen werden",
      packages_unchecked: "{d} Pakete ohne eindeutige Versionsnummer", long_lines: "{d} Dateien mit Zeilen über 4096 Zeichen nur teilweise geprüft",
      skipped_binary: "{d} Binärdateien, Inhalt nicht geprüft", skipped_too_large: "{d} Dateien über 2 MB", skipped_over_limit: "{d} Dateien jenseits der Grenze von 500 Dateien oder 25 MB",
      skipped_symlinks: "{d} Verknüpfungen, nicht verfolgt", skipped_unreadable: "{d} nicht lesbare Ordner oder Dateien",
    } as Record<string, string>,
  },
  en: {
    title: "Security check", skip: "Skip to main content", overview: "Overview", finish: "Reviewed, back to the chat", date: "As of", project: "Project",
    rescan: "Scan again", scanned: "Checked at",
    intro: "This check shows what was found and what could not be checked. It is not an approval.",
    h1: "1 · Coverage", h2: "2 · Findings by class", h3: "3 · After fixing", unchecked: "Not checked (◌ unchecked)",
    none: "No rule matched in the checked area. This is no guarantee: the list of unchecked areas still applies.",
    after: "Run the check again after fixing. Each class can have more variants, including places marked with further locations. Important for removed keys: deleting a key from a file is not enough. Any exposed key stays valid until it is revoked and replaced with the provider.",
    error: "The check could not be completed. There is no result.", options: "Two ways", recheck: "Check again", rule: "Rule",
    total: "Total hits", classes: "Finding classes", files: "Files checked", rules: "Active rules", promptRules: "Prompt-guard rules (Cisco Apache-2.0)", catalog: "Rule catalog", osv: "Package catalog (OSV / CC-BY-4.0)",
    pgHeading: "Language-pattern warnings (Prompt Guard)",
    pgNote: "Note: These hits are language-pattern warnings and never equal a confirmed injection. Ordinary English prose or privacy text often triggers false positives; inspect each location yourself.",
    skipped: "Skipped", incomplete: "Partly checked", bundled: "bundled", imported: "imported", osvNone: "not imported",
    stale30: "older than 30 days, please update", stale7: "older than 7 days, please update", osvChecked: (n: number) => `${n} packages checked`,
    more: (n: number) => `+${n} more`, hidden: (n: number) => `+${n} more finding classes. They appear in the next check after fixing the ones above.`,
    skippedText: (s: Skipped) => `${s.dirs} folders (.git, node_modules, dist), ${s.symlinks} links, ${s.binary} binary files, ${s.too_large} files over 2 MB, ${s.over_limit} beyond the limit, ${s.allowlisted} excluded by the catalog`,
    u: {
      git_history: "Earlier file versions in the version history", runtime: "Program behavior while running", code_logic: "Program logic weaknesses, for example unsafe input",
      osv_missing: "{d}: weakness catalog not imported yet, packages unchecked", format_unsupported: "{d}: format not checked in this version",
      lockfile_v1: "{d}: old format (version 1) not checked", no_lockfile: "{d}: without package-lock.json the packages stay unchecked", unreadable: "{d}: could not be read",
      packages_unchecked: "{d} packages without a clear version number", long_lines: "{d} files with lines over 4096 characters only partly checked",
      skipped_binary: "{d} binary files, content not checked", skipped_too_large: "{d} files over 2 MB", skipped_over_limit: "{d} files beyond the limit of 500 files or 25 MB",
      skipped_symlinks: "{d} links, not followed", skipped_unreadable: "{d} unreadable folders or files",
    } as Record<string, string>,
  },
};

export function buildReport(projectRef: string, cat: ActiveCatalog, promptCat: ActiveCatalog, osv: OsvStatus, s: SecretScan, d: DepsResult): SecureReport {
  const groups = new Map<string, FindingClass & { rank: number }>();
  const add = (rank: number, kind: FindingClass["kind"], key: string, detail: string, sample: string): void => {
    const g: FindingClass & { rank: number } = groups.get(`${kind}:${key}`) ?? { rank, kind, key, detail, count: 0, samples: [] };
    g.rank = Math.min(g.rank, rank);
    g.count++;
    if (g.samples.length < MAX_SAMPLES) g.samples.push(sample);
    groups.set(`${kind}:${key}`, g);
  };
  for (const h of d.hits) if (h.malware) add(0, "malware", "malware", "", `${h.pkg}@${h.version} · ${h.id}`);
  for (const h of s.hits) add(1, "secret", h.rule_id, h.description, `${h.file}${h.line ? `:${h.line}` : ""} · ${h.masked}`);
  for (const h of d.hits) if (!h.malware) {
    const sev = String(h.sev || "").trim().toUpperCase();
    add(sev === "LOW" || sev === "MEDIUM" || sev === "MODERATE" ? 4 : 2, "vuln", h.pkg, "", `${h.pkg}@${h.version} · ${h.id}`);
  }
  for (const h of s.prompt_hits) add(3, "prompt_guard", h.rule_id, h.description, `${h.file}${h.line ? `:${h.line}` : ""} · ${h.masked}`);
  const all = [...groups.values()].sort((a, b) => a.rank - b.rank || b.count - a.count);
  const skippedKeys = (["binary", "too_large", "over_limit", "symlinks", "unreadable"] as const).filter((k) => s.skipped[k] > 0);
  return {
    schema: SCHEMA, created_at_utc: new Date().toISOString(), project_ref: projectRef,
    coverage: {
      files_scanned: s.files_scanned, bytes_scanned: s.bytes_scanned, rules_active: cat.rules.length, rules_total: cat.total,
      prompt_rules_active: promptCat.rules.length, prompt_rules_total: promptCat.total,
      catalog: { source: cat.source, version: cat.version, date_utc: cat.date_utc, stale: cat.stale }, osv: { ...osv, checked: d.osv_checked },
      skipped: s.skipped, incomplete_files: s.incomplete_files, lockfiles: d.lockfiles, packages_checked: d.packages_checked, packages_unchecked: d.packages_unchecked,
    },
    classes: all.slice(0, MAX_CLASSES).map(({ kind, key, detail, count, samples }) => ({ kind, key, detail, count, samples })),
    hidden_classes: Math.max(0, all.length - MAX_CLASSES), total_classes: all.length, total_hits: s.hits.length + s.prompt_hits.length + d.hits.length,
    unchecked: [
      { key: "git_history", detail: "" }, { key: "runtime", detail: "" }, { key: "code_logic", detail: "" }, ...d.unchecked,
      ...(s.incomplete_files.length ? [{ key: "long_lines", detail: String(s.incomplete_files.length) }] : []),
      ...skippedKeys.map((k) => ({ key: `skipped_${k}`, detail: String(s.skipped[k]) })),
    ],
  };
}

export const summarize = (r: SecureReport): Record<string, unknown> => ({
  finding_classes: r.total_classes, total_hits: r.total_hits, rules_active: r.coverage.rules_active, rules_total: r.coverage.rules_total,
  prompt_rules_active: r.coverage.prompt_rules_active ?? 0, prompt_rules_total: r.coverage.prompt_rules_total ?? 0,
  files_scanned: r.coverage.files_scanned, incomplete_files: r.coverage.incomplete_files.length, osv_checked: r.coverage.osv.checked,
  catalog_stale: r.coverage.catalog.stale, unchecked_count: r.unchecked.length,
});

export function facts(r: SecureReport, lang: Lang): [string, string][] {
  const t = COPY[lang], c = r.coverage, osv = c.osv;
  const out: [string, string][] = [
    [t.files, `${c.files_scanned} (${(c.bytes_scanned / 1048576).toFixed(1)} MB)`],
    [t.rules, `${c.rules_active}/${c.rules_total}`],
    ...(c.prompt_rules_total ? [[t.promptRules, `${c.prompt_rules_active ?? 0}/${c.prompt_rules_total}`] as [string, string]] : []),
    [t.catalog, `${c.catalog.source === "bundled" ? t.bundled : t.imported} ${c.catalog.version}, ${t.date} ${c.catalog.date_utc.slice(0, 10)}${c.catalog.stale ? ` · ${t.stale30}` : ""}`],
    [t.osv, osv.present ? `${t.imported} ${String(osv.imported_at_utc).slice(0, 10)}${osv.stale ? ` · ${t.stale7}` : ""}${osv.checked ? ` · ${t.osvChecked(c.packages_checked)}` : ""}` : t.osvNone],
    [t.skipped, t.skippedText(c.skipped)],
  ];
  const inc = c.incomplete_files;
  if (inc.length) out.push([t.incomplete, `${inc.slice(0, 10).join(", ")}${inc.length > 10 ? ` ${t.more(inc.length - 10)}` : ""}`]);
  return out;
}

export const scannedAt = (r: SecureReport): string => `${r.created_at_utc.slice(0, 10)} ${r.created_at_utc.slice(11, 16)} UTC`;

export const uncheckedLines =(r: SecureReport, lang: Lang): string[] => r.unchecked.map((u) => (COPY[lang].u[u.key] ?? u.key).replace("{d}", u.detail));

export function classText(c: FindingClass, lang: Lang): { title: string; impact: string; options: string[]; check: string } {
  const k = KINDS[lang][c.kind];
  return { ...k, title: k.title.replace("{key}", c.key) };
}

export function renderMarkdown(r: SecureReport, lang: Lang): string {
  const t = COPY[lang];
  const code = (s: string): string => `\`${s.replace(/`/g, "'")}\``;
  const lines = [`# ${t.title}`, "", MARKER, "", `${t.scanned}: ${scannedAt(r)} · ${t.project}: ${r.project_ref}`, "", t.intro, "", `## ${t.h1}`, "",
    ...facts(r, lang).map(([k, v]) => `- ${k}: ${v}`), "", `### ${t.unchecked}`, "", ...uncheckedLines(r, lang).map((l) => `- ◌ ${l}`), "",
    `## ${t.h2}`, "", `${t.total}: ${r.total_hits} · ${t.classes}: ${r.total_classes}`, ""];
  if (!r.classes.length) lines.push(t.none, "");
  const pushClass = (c: FindingClass, prefix: string): void => {
    const k = classText(c, lang);
    lines.push(`${prefix} ${k.title} (${c.count})`, "", k.impact, ...(c.detail ? ["", `${t.rule}: ${c.detail}`] : []), "", ...c.samples.map((s) => `- ${code(s)}`),
      ...(c.count > c.samples.length ? [`- ${t.more(c.count - c.samples.length)}`] : []), "", `${t.options}:`, "", `1. ${k.options[0]}`, `2. ${k.options[1]}`, "", `${t.recheck}: ${k.check}`, "");
  };
  const primary = r.classes.filter((c) => c.kind !== "prompt_guard");
  const pg = r.classes.filter((c) => c.kind === "prompt_guard");
  for (const c of primary) pushClass(c, "###");
  if (pg.length) {
    lines.push(`### ${t.pgHeading}`, "", t.pgNote, "");
    for (const c of pg) pushClass(c, "####");
  }
  if (r.hidden_classes) lines.push(t.hidden(r.hidden_classes), "");
  lines.push(`## ${t.h3}`, "", t.after, "", "---", "", "*scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.*", "");
  return lines.join("\n");
}

// Writes <project>/secure/BERICHT.md; refuses links and never overwrites a file without our marker.
// A new file is created exclusively; an existing one is checked on its open handle and replaced by one rename.
export function writeReportMd(projectDir: string, markdown: string): void {
  const dir = join(projectDir, "secure"), file = join(dir, "BERICHT.md");
  const ds = lstatSync(dir, { throwIfNoEntry: false });
  if (ds && (ds.isSymbolicLink() || !ds.isDirectory())) throw new Error("secure_dir_refused");
  if (!ds) mkdirSync(dir);
  try { writeFileSync(file, markdown, { encoding: "utf8", flag: "wx" }); return; } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const before = lstatSync(file);
  if (!before.isFile()) throw new Error("foreign_file_conflict");
  const fd = openSync(file, "r");
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.ino !== before.ino || !readFileSync(fd, "utf8").includes(MARKER)) throw new Error("foreign_file_conflict");
  } finally { closeSync(fd); }
  writeAtomic(file, markdown, () => {
    const now = lstatSync(file, { throwIfNoEntry: false });
    if (!now?.isFile() || now.ino !== before.ino || now.size !== before.size) throw new Error("foreign_file_conflict");
  });
}

function reportFile(projectRef: string): string {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(projectRef)) throw new Error("invalid_project_ref");
  mkdirSync(getStatePath("secure-reports"), { recursive: true });
  return getStatePath("secure-reports", `${projectRef}.json`);
}

export const saveReport = (r: SecureReport): void => writeAtomic(reportFile(r.project_ref), JSON.stringify(r, null, 2) + "\n");

export function loadReport(projectRef: string): SecureReport | null {
  try {
    const r = JSON.parse(readFileSync(reportFile(projectRef), "utf8")) as SecureReport;
    return r?.schema === SCHEMA ? r : null;
  } catch { return null; }
}
