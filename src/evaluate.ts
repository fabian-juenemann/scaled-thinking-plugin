// Pure operations. Nothing here opens a file, approves a step or calls a model.
import programs from "./programs.json" with { type: "json" };

export type Program = keyof typeof programs;
export type Fields = Record<string, unknown>;

function pairs(left: string[], right: string[], min: number, max: number) {
  if (left.length !== right.length || left.length < min || left.length > max) throw new Error("unpaired_examples");
  return left.map((item, index) => [item, right[index]]);
}

function locate(text: string, query: string) {
  const offset = text.indexOf(query);
  return { literal: offset >= 0, offset, meaning: "unchecked" };
}

function timebox(minutes: number, stages: string[]) {
  if (minutes < stages.length) throw new Error("timebox_too_short");
  const block = Math.floor(minutes / stages.length);
  return Object.fromEntries(stages.map((s, i) => [s, i === stages.length - 1 ? minutes - block * i : block]));
}

function safe(n: number) {
  if (!Number.isSafeInteger(n)) throw new Error("out_of_range");
  return n;
}

export function evaluate(use: Program, data: Fields): Fields {
  // Types and lengths are checked against the selected program before evaluation.
  const text = (key: string) => data[key] as string;
  const n = (key: string) => data[key] as number;
  const list = (key: string) => data[key] as string[];
  switch (use) {
    case "start":
    case "project": {
      const next = text(use === "start" ? "target" : "stage");
      if (!Object.hasOwn(programs, next) || next === "start") throw new Error("unknown_target");
      if (use === "project" && !programs.project.references.includes(next)) throw new Error("invalid_stage");
      return { next, fields: { ...programs[next as Program].fields } };
    }
    case "shape":
      return { for: data.audience, problem: data.problem, hypothesis: data.assumption, experiment: data.test, passIf: data.threshold, days: 7 };
    case "challenge":
      return { draft: data.draft, concernsAndFixes: pairs(list("risks"), list("fixes"), 0, 5), lenses: ["quality", "proportion", "premise"], independent: false };
    case "spec":
      return { scope: data.scope, tests: pairs(list("examples"), list("expected"), 2, 20), excluded: data.excluded };
    case "build": {
      const expected = list("expected"), seen = list("observed");
      if (!expected.length || seen.length > expected.length) throw new Error("invalid_observations");
      const observations = expected.map((v, i) => !seen[i] ? "unchecked" : seen[i] === v ? "matched" : "different");
      return { observations, outstanding: expected.filter((_, i) => observations[i] !== "matched"), verified: false };
    }
    case "evolve":
      if (!data.before && data.after) throw new Error("missing_before_snapshot");
      if (data.before && data.before === data.after) throw new Error("same_snapshot");
      return { change: data.change, next: !data.before ? "save_before" : !data.after ? "confirm_before_and_make_one_change" : "compare_and_retest" };
    case "read":
      return { location: locate(text("text"), text("quote")), sourceVerified: false };
    case "learn": {
      const questions = list("questions"), index = n("attempts");
      if (questions.length < 1 || questions.length > 3 || index > questions.length) throw new Error("invalid_practice_round");
      return { practice: true, prompt: questions[index] ?? null, next: index < questions.length ? "wait_for_attempt" : "review_misses", independentAfterHours: 168 };
    }
    case "secure":
      return { review: n("hits") ? "address_findings" : list("unchecked").length ? "check_gaps" : "review_scope", hits: data.hits, gaps: data.unchecked, approved: false };
    case "pack:ai-check":
      return { claim: data.claim, sourcesToInspect: list("evidence").length, needsSource: !list("evidence").length, rival: data.alternative, test: data.test, verified: false };
    case "pack:numbers-sanity": {
      const raw = n("actual") - n("target");
      const delta = Number.isInteger(raw) ? safe(raw) : Number(raw.toPrecision(15));
      const ratio = n("target") > 0 ? n("actual") / n("target") * 100 : null;
      if (!Number.isFinite(delta) || (ratio !== null && !Number.isFinite(ratio))) throw new Error("out_of_range");
      return { ...data, delta, missing: Math.max(0, -delta), reached: delta >= 0, percentOfTarget: ratio === null ? null : Number(ratio.toPrecision(15)) };
    }
    case "pack:clear-article":
      return { reader: data.reader, draft: [data.claim, data.evidence, data.next].join("\n\n") };
    case "pack:strategy-check":
      return { goal: data.goal, constraint: data.constraint, rivals: [data.diagnosis, data.rival], needsAlternative: data.diagnosis === data.rival, checkEach: list("actions"), stop: data.stop };
    case "pack:marketing-strategy":
      return { positioning: [data.buyer, data.trigger, data.alternative, data.promise], test: { channel: data.channel, days: 14, threshold: data.target } };
    case "pack:sales-and-discovery": {
      const leading = new Set(list("leading"));
      if (!["sales", "discovery"].includes(text("mode")) || [...leading].some(q => !list("questions").includes(q))) throw new Error("invalid_interview");
      return { ask: list("questions").filter(q => !leading.has(q)), rewrite: [...leading], [data.mode === "sales" ? "nextAgreement" : "nextObservation"]: data.next };
    }
    case "pack:money-and-quotes": {
      const labor = Math.ceil(safe(n("minutes") * n("hourlyRate")) / 60);
      return { labor, hours: n("minutes") / 60, floor: safe(labor + n("materials") + n("overhead") + n("reserve")), unit: "minor currency units" };
    }
    case "pack:break-even": {
      const contribution = n("price") - n("variable");
      if (contribution <= 0) return { contribution, units: null, feasible: false, reason: "nonpositive_contribution" };
      const units = Math.ceil(n("fixed") / contribution);
      const revenue = safe(units * n("price"));
      return data.capacity === undefined ? { contribution, units, revenue, feasible: null }
        : { contribution, units, revenue, feasible: units <= n("capacity"), spareCapacity: n("capacity") - units };
    }
    case "pack:pricing-and-monetization": {
      const orders = Math.min(n("capacity"), n("orders"));
      const perOrder = n("price") - n("cost");
      return { orders, unmet: n("orders") - orders, perOrder, testDays: 14, contribution: safe(orders * perOrder) };
    }
    case "pack:letters-and-notices":
      return { demand: locate(text("text"), text("demand")), deadline: locate(text("text"), text("deadline")) };
    case "pack:team-ai-rules": {
      const banned = new Set(list("forbidden"));
      const permitted = new Set([...list("local"), ...list("external")]);
      const conflicts = [...permitted].filter(item => banned.has(item));
      return { ...data, conflicts, needsResolution: conflicts.length > 0, reviewDays: 30, approved: false };
    }
    case "pack:rehearse":
      if (n("exchanges") > 3) throw new Error("rehearsal_complete");
      return { goal: data.goal, boundary: data.limit, next: n("exchanges") < 2 ? "roleplay_one_turn" : "review_observable_wording" };
    case "pack:present": {
      const words = text("message").trim().split(/\s+/u).length;
      return { words, shorten: words > 20, minutes: timebox(n("minutes"), ["message", "activity", "questions"]), activity: data.activity, backup: data.backup };
    }
    case "pack:team-retro":
      return { observation: data.observation, hypotheses: [data.cause, data.rival], needsAlternative: data.cause === data.rival, minutes: timebox(n("minutes"), ["observe", "compare", "test"]), test: data.test, owner: data.owner };
    case "pack:teach-and-handover":
      return { sequence: [data.show, data.practice, data.check], stopIf: data.stop, distinctCheck: ![data.show, data.practice].includes(data.check), independentlyChecked: false };
    case "pack:start-prompt":
      return { prompt: Object.keys(programs[use].fields).map(key => key + " | " + text(key)).join("\n") + "\nAsk before irreversible, public or paid actions." };
  }
}
