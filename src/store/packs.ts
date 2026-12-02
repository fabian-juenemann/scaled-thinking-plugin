import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { getAssetsRoot } from "./paths.js";

export const PACK_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface PackFamilyDef {
  id: string;
  aliases: string[];
  title: [string, string];
  summary: [string, string];
  slugs: string[];
}

export const PACK_FAMILIES: PackFamilyDef[] = [
  {
    id: "verify-and-write",
    aliases: ["1", "pruefen", "schreiben", "pruefen-und-schreiben", "verify", "write"],
    title: ["Prüfen & Schreiben", "Verify & Write"],
    summary: ["KI-Rat gegenprüfen, Zahlen nachrechnen und Fachtexte klar gliedern", "Check AI advice, sanity-check numbers and structure clear articles"],
    slugs: ["ai-check", "numbers-sanity", "clear-article"],
  },
  {
    id: "strategy-marketing-sales",
    aliases: ["2", "strategie", "marketing", "vertrieb", "strategy", "sales", "strategie-marketing-vertrieb"],
    title: ["Strategie, Marketing & Vertrieb", "Strategy, Marketing & Sales"],
    summary: ["Engpass finden, Positionierung schärfen, fair validieren und verkaufen", "Test strategy bottlenecks, sharpen positioning, validate demand and sell fairly"],
    slugs: ["strategy-check", "marketing-strategy", "sales-and-discovery"],
  },
  {
    id: "money-and-pricing",
    aliases: ["3", "geld", "preise", "monetarisierung", "money", "pricing", "monetization", "geld-preise-monetarisierung"],
    title: ["Geld, Preise & Monetarisierung", "Money, Pricing & Monetization"],
    summary: ["Angebote kalkulieren, Gewinnschwelle rechnen und Preismodelle bauen", "Check quotes and rates, calculate break-even and design pricing tiers"],
    slugs: ["money-and-quotes", "break-even", "pricing-and-monetization"],
  },
  {
    id: "letters-and-rules",
    aliases: ["4", "briefe", "vertraege", "regeln", "team-regeln", "letters", "contracts", "rules", "briefe-vertraege-regeln"],
    title: ["Briefe, Verträge & Team-Regeln", "Letters, Contracts & Team Rules"],
    summary: ["Schreiben und Verträge am Wortlaut klären sowie faire Team-KI-Regeln", "Anchor letters and contracts to wording and write fair team AI rules"],
    slugs: ["letters-and-notices", "team-ai-rules"],
  },
  {
    id: "talks-team-learning",
    aliases: ["5", "gespraeche", "vortrag", "team", "lernen", "talks", "presenting", "learning", "gespraeche-vortrag-team-lernen"],
    title: ["Gespräche, Vortrag, Team & Lernen", "Talks, Presenting, Team & Learning"],
    summary: ["Gespräche proben, Vorträge schärfen, Rückblicke moderieren, anleiten und Startprompts", "Rehearse talks, sharpen presentations, run retros, teach and frame start prompts"],
    slugs: ["rehearse", "present", "team-retro", "teach-and-handover", "start-prompt"],
  },
];

const SLUG_TO_FAMILY = new Map<string, string>(
  PACK_FAMILIES.flatMap((f) => f.slugs.map((s) => [s, f.id] as const))
);

function normalizeFamilyKey(raw: string, foldE: boolean): string {
  const base = raw.normalize("NFC").trim().toLowerCase().replace(/ß/g, "ss");
  return foldE
    ? base.replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u")
    : base.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue");
}

function keyVariants(raw: string): string[] {
  const exp = normalizeFamilyKey(raw, false);
  const fold = normalizeFamilyKey(raw, true);
  const expFold = exp.replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u");
  const slug = exp.replace(/[,&\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  const slugFold = fold.replace(/[,&\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return Array.from(new Set([exp, fold, expFold, slug, slugFold].filter(Boolean)));
}

const FAMILY_LOOKUP = new Map<string, PackFamilyDef>(
  PACK_FAMILIES.flatMap((f) =>
    [f.id, ...f.aliases, ...f.title].flatMap((k) => keyVariants(k).map((v) => [v, f] as const))
  )
);

function parsePackFrontmatter(raw: string): { label?: string; description?: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!m) return {};
  const out: { label?: string; description?: string } = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^(label|description):\s*(.*)$/.exec(line);
    if (kv) out[kv[1] as "label" | "description"] = kv[2].trim();
  }
  return out;
}

export interface PackListItem {
  slug: string;
  family: string;
  topic: string;
  label: string;
  description: string;
}

export function listCompetencePacks(lang: "de" | "en"): PackListItem[] {
  const packsDir = join(getAssetsRoot(), "packs");
  if (!existsSync(packsDir)) return [];
  const items: PackListItem[] = [];
  for (const slug of readdirSync(packsDir).sort()) {
    if (!PACK_SLUG_RE.test(slug)) continue;
    const dir = join(packsDir, slug);
    if (!statSync(dir).isDirectory()) continue;
    const enFile = join(dir, "PACK.md");
    if (!existsSync(enFile)) continue;
    const deFile = join(dir, "PACK.de.md");
    const file = lang === "de" && existsSync(deFile) ? deFile : enFile;
    const fm = parsePackFrontmatter(readFileSync(file, "utf8"));
    items.push({
      slug,
      family: SLUG_TO_FAMILY.get(slug) || "other",
      topic: `pack:${slug}`,
      label: fm.label || slug,
      description: fm.description || "",
    });
  }
  return items;
}

export function buildPacksOverview(lang: "de" | "en"): Record<string, unknown> {
  const de = lang === "de";
  const all = listCompetencePacks(lang);
  const bySlug = new Map(all.map((p) => [p.slug, p]));
  const idx = de ? 0 : 1;
  const families = PACK_FAMILIES.map((f) => ({
    id: f.id,
    topic: `packs:${f.id}`,
    title: f.title[idx],
    summary: f.summary[idx],
    packs: f.slugs.filter((s) => bySlug.has(s)),
  }));
  const lines = de
    ? [
        `Kompetenz-Pakete (${all.length} Vorlagen in ${families.length} Familien, auch ohne Installation direkt im Chat nutzbar)`,
        "",
        "Schneller Prüf-Keil (60 Sekunden):",
        "- KI-Empfehlung prüfen (`pack:ai-check`) · Zahlen & Auswertungen prüfen (`pack:numbers-sanity`)",
        "",
        "5 Familien (Details: `packs:<familie>` · direkt laden: `pack:<slug>`):",
        ...families.map((f, i) => `${i + 1}. ${f.title} (\`packs:${f.id}\`): ${f.packs.join(", ")}`),
      ]
    : [
        `Competence Packs (${all.length} templates in ${families.length} families, also usable zero-install directly in chat)`,
        "",
        "Quick verification wedge (60 seconds):",
        "- Check an AI recommendation (`pack:ai-check`) · Sanity-check numbers & reports (`pack:numbers-sanity`)",
        "",
        "5 Families (details: `packs:<family>` · load directly: `pack:<slug>`):",
        ...families.map((f, i) => `${i + 1}. ${f.title} (\`packs:${f.id}\`): ${f.packs.join(", ")}`),
      ];
  return {
    ok: true,
    topic: "packs",
    lang,
    active_mode: de ? "lokal aktiv" : "local active",
    this_turn_tool: de ? "Kompetenz-Pakete geladen" : "competence packs loaded",
    next_turn_default_tool: de ? "keins" : "none",
    quick_wedge: ["ai-check", "numbers-sanity"],
    overview: lines.join("\n"),
    families,
    packs: all.map(({ slug, family, topic, label }) => ({ slug, family, topic, label })),
  };
}

export function loadPackFamily(rawFamily: string, lang: "de" | "en"): Record<string, unknown> {
  const fam = keyVariants(rawFamily).map((v) => FAMILY_LOOKUP.get(v)).find(Boolean);
  if (!fam) {
    throw new Error(`unknown_pack_family: "${rawFamily}" (available families: ${PACK_FAMILIES.map((f) => f.id).join(", ")})`);
  }
  const de = lang === "de";
  const idx = de ? 0 : 1;
  const all = new Map(listCompetencePacks(lang).map((p) => [p.slug, p]));
  const packs = fam.slugs.map((s) => all.get(s)).filter((p): p is PackListItem => Boolean(p));
  return {
    ok: true,
    topic: `packs:${fam.id}`,
    family: fam.id,
    title: fam.title[idx],
    summary: fam.summary[idx],
    lang,
    active_mode: de ? "lokal aktiv" : "local active",
    this_turn_tool: de ? `Paket-Familie geladen (${fam.title[0]})` : `pack family loaded (${fam.title[1]})`,
    next_turn_default_tool: de ? "keins" : "none",
    packs,
  };
}

export function loadCompetencePack(
  slug: string,
  lang: "de" | "en",
  coachedGuard: [string, string]
): Record<string, unknown> {
  if (!PACK_SLUG_RE.test(slug) || slug.length > 64) {
    throw new Error(`invalid_pack_slug: "${slug}"`);
  }
  const dir = join(getAssetsRoot(), "packs", slug);
  const enFile = join(dir, "PACK.md");
  if (!existsSync(enFile)) {
    const avail = listCompetencePacks(lang).map((p) => p.slug).join(", ") || "none";
    throw new Error(`unknown_pack: "${slug}" (available packs: ${avail})`);
  }
  const deFile = join(dir, "PACK.de.md");
  const usedDe = lang === "de" && existsSync(deFile);
  const raw = readFileSync(usedDe ? deFile : enFile, "utf8");
  const fm = parsePackFrontmatter(raw);
  return {
    ok: true,
    topic: `pack:${slug}`,
    pack: slug,
    family: SLUG_TO_FAMILY.get(slug) || "other",
    label: fm.label || slug,
    lang: usedDe ? "de" : "en",
    active_mode: usedDe ? "lokal aktiv" : "local active",
    this_turn_tool: usedDe ? "Kompetenz-Paket geladen" : "competence pack loaded",
    next_turn_default_tool: usedDe ? "keins" : "none",
    coached_guard: coachedGuard[usedDe ? 0 : 1],
    direct_mode_rule: usedDe
      ? "Direkt/Zeitdruck: Keine Aufwärmfrage; direkt liefern, fehlende menschliche Entscheidung explizit als 'offen' neben 'Einschätzung der KI' zeigen und Quittung mit 'Ungeprüft' schließen."
      : "Direct/rush mode: Skip the warm-up question; deliver directly, keep any unstated human verdict explicitly 'open' beside 'AI view', and mark the receipt 'Unchecked'.",
    content: raw,
  };
}
