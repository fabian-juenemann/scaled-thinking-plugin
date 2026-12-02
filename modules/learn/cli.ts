import { readFileSync } from "node:fs";
import { ratePracticeCard, startOrGetPosttest, startOrGetPretest, submitPosttest, submitPretest, viewOrReviewDraft } from "./engine.js";
import { exportAnki, importTopic } from "./io.js";
import { buildSafeSummary, checkTopicId, listTopicIds, loadTopic, moduleSummary, nowUtcMs, pairedResult, topicExists, type TestRun } from "./store.js";
import { renderDraft, renderNotice, renderOverview, renderPractice, renderTest, type UiCtx } from "./ui.js";

type Raw = Record<string, unknown>;

// Chat side: aggregate status only, plus the ids of draft items that still wait for a human check.
function status(p: Raw, now: number): Raw {
  if (p.topic_id === undefined) return { ok: true, topics: listTopicIds().map((id) => buildSafeSummary(loadTopic(id), now)) };
  const d = loadTopic(checkTopicId(p.topic_id));
  return { ok: true, ...buildSafeSummary(d, now), draft_item_ids: d.items.filter((i) => i.review === "draft").map((i) => i.id) };
}

function knownTopic(raw: unknown): string {
  try { return topicExists(checkTopicId(raw)) ? (raw as string) : ""; } catch { return ""; }
}

// Browser side: one action per POST, rendered as a full page without client scripts.
function http(p: Raw, now: number): Raw {
  const c: UiCtx = { lang: p.lang === "de" ? "de" : "en", theme: ["light", "dark"].includes(String(p.theme)) ? String(p.theme) : "auto", token: String(p.form_token || "") };
  const id = knownTopic(p.topic_id);
  if (!id) return { html: renderNotice(c, "no_topic") };
  const form = new Map<string, string[]>();
  for (const pair of Array.isArray(p.form) ? p.form : []) {
    if (Array.isArray(pair)) form.set(String(pair[0]), [...(form.get(String(pair[0])) || []), String(pair[1] ?? "")]);
  }
  const get = (k: string): string => form.get(k)?.[0] ?? "";
  const action = p.method === "POST" ? get("action") : "view";
  const responses = (run: TestRun | null): Raw => Object.fromEntries((run?.items || []).map((a, n) => [a.item_id, form.get(`r_${n}`) || []]));
  let notice = "";
  try {
    if (action === "finish") return { done: true, module_summary: moduleSummary(loadTopic(id), now) };
    if (action === "pretest_start") { startOrGetPretest(id, now); return { html: renderTest(c, loadTopic(id), "pre", now) }; }
    if (action === "posttest_start") { startOrGetPosttest(id, now); return { html: renderTest(c, loadTopic(id), "post", now) }; }
    if (action === "pretest_submit") { submitPretest(id, responses(loadTopic(id).pretest), now); notice = "pretest_saved"; }
    if (action === "posttest_submit") submitPosttest(id, responses(loadTopic(id).posttest), now);
    if (action === "practice_rate") ratePracticeCard(id, get("card_id"), get("rating"), now);
    if (action.startsWith("draft_")) {
      const t = loadTopic(id);
      // Showing a key during a running test would hand over the answer of its twin question.
      if ((t.pretest && !t.pretest.completed_at_utc) || (t.posttest && !t.posttest.completed_at_utc)) throw new Error("draft_review_paused_during_test");
      const approve = action === "draft_approve" && get("decision") === "approve";
      viewOrReviewDraft(id, get("item_id"), approve, now);
      if (action === "draft_view") {
        const d = loadTopic(id);
        return { html: renderDraft(c, d, d.items.find((i) => i.id === get("item_id"))!, now) };
      }
      notice = approve ? "draft_approved" : "draft_rejected";
    }
    if (action.startsWith("practice")) {
      const d = loadTopic(id);
      if (!d.pretest?.completed_at_utc) throw new Error("practice_locked_until_pretest");
      if (d.posttest && !d.posttest.completed_at_utc) throw new Error("practice_paused_during_posttest");
      const shown = action === "practice_show" ? d.cards.find((x) => x.id === get("card_id")) ?? null : null;
      return { html: renderPractice(c, d, now, shown) };
    }
  } catch (err: unknown) {
    notice = (err instanceof Error ? err.message : "").split(":")[0];
  }
  const d = loadTopic(id);
  return { html: renderOverview(c, d, now, notice, d.posttest?.completed_at_utc ? pairedResult(d) : null) };
}

function main(): Raw {
  const cmd = process.argv[2];
  const p = JSON.parse(readFileSync(0, "utf8") || "{}") as Raw;
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("invalid_learn_payload");
  const now = nowUtcMs();
  if (cmd === "import") return importTopic(p, now);
  if (cmd === "status") return status(p, now);
  if (cmd === "export_anki") return exportAnki(loadTopic(checkTopicId(p.topic_id)), p.project_dir, p.output_name);
  // Chat side: review metadata only, never the question, its options, key or explanation.
  if (cmd === "review_draft") {
    const topicId = checkTopicId(p.topic_id);
    return { ok: true, topic_id: topicId, item: viewOrReviewDraft(topicId, p.item_id, p.approve === true, now) };
  }
  if (cmd === "http") return http(p, now);
  throw new Error("unknown_learn_command");
}

try {
  process.stdout.write(JSON.stringify(main()) + "\n");
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }) + "\n");
  process.exitCode = 1;
}
