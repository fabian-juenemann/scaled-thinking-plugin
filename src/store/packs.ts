import { existsSync, readFileSync } from "node:fs";
import PACK_FAMILIES from "./families.json" with { type: "json" };
import { parseSkillFrontmatter } from "./mcp-skills.js";
import { join } from "node:path";
import { getAssetsRoot } from "./paths.js";

export const PACK_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

type PackFamilyDef = typeof PACK_FAMILIES[number];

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
    [f.id, ...f.aliases, f.title].flatMap((k) => keyVariants(k).map((v) => [v, f] as const))
  )
);

function packFile(slug: string): string {
  if (!PACK_SLUG_RE.test(slug) || slug.length > 64) throw new Error("invalid_pack_slug");
  return join(getAssetsRoot(), "packs", slug, "PACK.md");
}

export function listCompetencePacks() {
  return [...SLUG_TO_FAMILY].flatMap(([slug, family]) => {
    const file = packFile(slug);
    if (!existsSync(file)) return [];
    const meta = parseSkillFrontmatter(readFileSync(file, "utf8"));
    return [{ slug, family, topic: "pack:" + slug, label: String(meta.label || slug), description: String(meta.description || "") }];
  });
}

export function buildPacksOverview() {
  const all = listCompetencePacks();
  const families = PACK_FAMILIES.map(({id, title, summary}) => ({
    id, topic: "packs:" + id, title, summary, packs: all.filter(p => p.family === id).map(p => p.slug),
  }));
  return {
    topic: "packs", quick_wedge: ["ai-check", "numbers-sanity"],
    overview: families.map(f => f.title + " / " + f.packs.join(", ")).join("\n"),
    families, packs: all.map(({ slug, family, topic, label }) => ({ slug, family, topic, label })),
  };
}

export function loadPackFamily(raw: string) {
  const family = keyVariants(raw).map(v => FAMILY_LOOKUP.get(v)).find(Boolean);
  if (!family) throw new Error("unknown_pack_family");
  const { id, title, summary } = family;
  return { topic: "packs:" + id, family: id, title, summary, packs: listCompetencePacks().filter(p => p.family === id) };
}

export function loadCompetencePack(slug: string) {
  const file = packFile(slug);
  const family = SLUG_TO_FAMILY.get(slug);
  if (!family || !existsSync(file)) throw new Error("unknown_pack");
  const content = readFileSync(file, "utf8");
  const label = parseSkillFrontmatter(content).label || slug;
  return { topic: "pack:" + slug, pack: slug, family, label, content,
    direct_mode_rule: "In a rush, skip the warm-up. Leave any missing human verdict open beside the AI view. Label unchecked items." };
}
