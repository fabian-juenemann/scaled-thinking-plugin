import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const DIST = join(ROOT, "dist");

function startMcp(t, env) {
  const child = spawn(process.execPath, [join(DIST, "server.mjs")], {
    env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  let seq = 0;
  const pending = new Map();
  const rl = createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    const msg = JSON.parse(line);
    const hit = pending.get(msg.id);
    if (hit) { pending.delete(msg.id); hit(msg); }
  });
  t.after(() => { rl.close(); child.kill(); });
  const rpc = (method, params) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result)));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const call = async (name, args) => {
    const res = await rpc("tools/call", { name, arguments: args });
    return { raw: res, data: JSON.parse(res.content[0].text), vis: res.content[1] ? JSON.parse(res.content[1].text) : null };
  };
  return { rpc, call };
}

async function registerProject(call, urlFile, dir) {
  const open = (await call("gate_open", { kind: "project_register", path: dir, lang: "de", wait_ms: 50 })).data;
  const url = readFileSync(urlFile, "utf8").trim();
  const html = await (await fetch(url)).text();
  const token = html.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
  const u = new URL(url);
  await fetch(`${u.origin}/decide`, {
    method: "POST",
    headers: { Origin: u.origin, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ gate_token: token, decision: "approve" }).toString(),
  });
  const done = (await call("gate_status", { gate_id: open.gate_id, wait_ms: 500 })).data;
  assert.equal(done.status, "decided");
  return done.project_ref;
}

test("v0.9 tools E2E: #6 redact_copy + evolve_diff_files, #7 talk_prep, and Obsidian concept_note -> learn_import -> learn_export_anki", async (t) => {
  const tmpRoot = join(ROOT, ".tmp");
  mkdirSync(tmpRoot, { recursive: true });
  const base = realpathSync(mkdtempSync(join(tmpRoot, "v09-tools-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const proj = join(base, "project");
  const state = join(base, "state");
  const urlFile = join(base, "gate-url.txt");
  mkdirSync(proj);
  const env = { ...process.env, SCALED_THINKING_STATE_DIR: state, SCALED_THINKING_ASSETS_DIR: ROOT, SCALED_THINKING_TEST_URL_FILE: urlFile };

  const { rpc, call } = startMcp(t, env);
  await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "v09-test", version: "1" } });
  const project_ref = await registerProject(call, urlFile, proj);

  // 1) #6A redact_copy: preview + export + zero-leak check
  const sampleSecret = "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz123456";
  const sampleIban = "DE89 3704 0044 0532 0130 00";
  const sampleEmail = "anna.beispiel@example.org";
  const samplePhone = "+49 30 90182044";
  const sampleSteuer = "12/345/67890";
  const draftFile = join(proj, "brief-roh.txt");
  const rawBody = [
    "Absender: Max Mueller GmbH (Max Mueller)",
    `E-Mail: ${sampleEmail}, Tel: ${samplePhone}`,
    `IBAN: ${sampleIban}, Steuernummer: ${sampleSteuer}`,
    `Server: 192.168.42.17, Token: ${sampleSecret}`,
    "passwort=SuperGeheim99",
  ].join("\n");
  writeFileSync(draftFile, rawBody, "utf8");

  const prev = await call("artifact_write", {
    kind: "redact_copy",
    project_ref,
    payload: { source_path: draftFile, mode: "preview", custom_terms: ["Max Mueller", "Max Mueller GmbH"], lang: "de" },
  });
  assert.equal(prev.data.ok, true, JSON.stringify(prev.data));
  assert.equal(prev.data.this_turn_tool, "Daten geschwärzt");
  assert.equal(prev.data.must_disclose_tool, true);
  assert.equal(prev.data.exported_path, null);
  assert.ok(prev.data.total_redactions >= 8, JSON.stringify(prev.data.counts_by_category));
  assert.equal(prev.data.counts_by_category.iban, 1);
  assert.equal(prev.data.counts_by_category.email, 1);
  assert.equal(prev.data.counts_by_category.phone, 1);
  assert.equal(prev.data.counts_by_category.secret_key, 2);
  assert.equal(prev.data.counts_by_category.ipv4, 1);
  assert.equal(prev.data.counts_by_category.custom_term, 2);

  // Zero raw sensitive value may leak anywhere in the MCP response
  const rawRpcStr = JSON.stringify(prev.raw);
  for (const leaked of [sampleSecret, sampleIban, sampleEmail, samplePhone, sampleSteuer, "SuperGeheim99", "Max Mueller", "192.168.42.17"]) {
    assert.ok(!rawRpcStr.includes(leaked), `Sensitive value leaked in redact preview: ${leaked}`);
  }
  assert.match(prev.data.redacted_preview, /\[IBAN_1\]/);
  assert.match(prev.data.redacted_preview, /\[EMAIL_1\]/);
  assert.match(prev.data.redacted_preview, /\[KEY_1\]/);

  const exp = await call("artifact_write", {
    kind: "redact_copy",
    project_ref,
    payload: { source_path: draftFile, mode: "export", custom_terms: ["Max Mueller GmbH", "Max Mueller"], output_name: "brief-clean", lang: "de" },
  });
  assert.equal(exp.data.ok, true);
  assert.ok(existsSync(exp.data.exported_path));
  assert.equal(readFileSync(draftFile, "utf8"), rawBody, "Original file must stay byte-exact");
  const exportedText = readFileSync(exp.data.exported_path, "utf8");
  assert.ok(!exportedText.includes(sampleIban) && !exportedText.includes(sampleSecret));

  // Duplicate output_name refuses overwrite
  const dupExp = await call("artifact_write", {
    kind: "redact_copy",
    project_ref,
    payload: { source_path: draftFile, mode: "export", output_name: "brief-clean", lang: "de" },
  });
  assert.equal(dupExp.data.ok, false);
  assert.match(dupExp.data.error, /redacted_export_already_exists/);

  // 2) #6B evolve_diff_files: direct two-file version diff
  const v1 = join(proj, "entwurf-v1.md");
  const v2 = join(proj, "entwurf-v2.md");
  writeFileSync(v1, "# Angebot\nPreis: 1200 EUR\nFrist: 14 Tage\n", "utf8");
  writeFileSync(v2, "# Angebot\nPreis: 1450 EUR\nFrist: 30 Tage\nZusatz: Support inklusive\n", "utf8");
  const diffRes = await call("artifact_write", {
    kind: "evolve_diff_files",
    project_ref,
    payload: { left_path: v1, right_path: v2, lang: "de", output_name: "angebot-vergleich" },
  });
  assert.equal(diffRes.data.ok, true, JSON.stringify(diffRes.data));
  assert.equal(diffRes.vis.this_turn_tool, "Fassungen verglichen");
  assert.equal(diffRes.data.identical, false);
  assert.equal(diffRes.data.added_lines, 3);
  assert.equal(diffRes.data.removed_lines, 2);
  assert.ok(existsSync(diffRes.data.report_path));
  const diffMd = readFileSync(diffRes.data.report_path, "utf8");
  assert.ok(!diffMd.includes("\u2014"));
  assert.match(diffMd, /\+Preis: 1450 EUR/);

  // 3) #7 talk_prep: leading-question detection + boundaries + 1-page talk card
  const talk = await call("artifact_write", {
    kind: "talk_prep",
    project_ref,
    payload: {
      topic: "Kundeninterview Quellen-Pruefer",
      goal: "Herausfinden, wie Studierende heute Zitate vor der Abgabe pruefen",
      walkaway_limit: "Keine Features versprechen, die noch nicht gebaut sind",
      red_lines: ["Kein Pitch vor Minute 15"],
      questions: [
        "Wann hast du das letzte Mal vor einer Abgabe deine Zitate geprueft, und was hat am laengsten gedauert?",
        "Wuerdest du unsere App fuer 15 Euro im Monat kaufen?",
        "Findest du nicht auch, dass manuelle Pruefung viel zu nervig ist?",
        "Wie findest du meine Idee?",
        "Hast du Probleme mit PDFs?",
      ],
      objections: [{ objection: "Ich nutze schon NotebookLM", response: "Fragen, was bei sensiblen Hausarbeiten oder falschen Seitenzahlen passiert." }],
      assumptions: ["Studierende uebersehen falsche Zahlen in eigenen Entwuerfen"],
      lang: "de",
      output_name: "interview-1",
    },
  });
  assert.equal(talk.data.ok, true, JSON.stringify(talk.data));
  assert.equal(talk.data.this_turn_tool, "Gesprächskarte geprüft");
  assert.equal(talk.data.summary.questions_total, 5);
  assert.equal(talk.data.summary.open_questions, 1);
  assert.equal(talk.data.summary.leading_risk_questions, 4);
  assert.equal(talk.data.question_checks[0].status, "open");
  assert.ok(talk.data.question_checks[1].flags.includes("hypothetical_future") || talk.data.question_checks[1].flags.includes("closed_yes_no"));
  assert.ok(talk.data.question_checks[2].flags.includes("leading_prompt"));
  assert.ok(talk.data.question_checks[3].flags.includes("compliment_bait"));
  assert.ok(talk.data.question_checks[4].flags.includes("closed_yes_no"));
  assert.ok(existsSync(talk.data.card_path));
  const cardMd = readFileSync(talk.data.card_path, "utf8");
  assert.ok(!cardMd.includes("\u2014"));
  assert.match(cardMd, /Gesprächskarte: Kundeninterview/);

  // 4) Obsidian concept_note (with [[links]] + INDEX.md) -> learn_import -> learn_export_anki
  const note1 = await call("artifact_write", {
    kind: "concept_note",
    project_ref,
    payload: {
      title: "Mom-Test Vergangenheit statt Zukunft",
      summary: "Gute Kundeninterviews fragen nach konkreten Erlebnissen aus den letzten Wochen statt nach hypothetischen Kaufabsichten.",
      key_points: [
        "Keine Frage der Form Wuerdest du das kaufen stellen",
        "Nach dem letzten echten Vorfall und bisherigen Workarounds fragen",
      ],
      related: ["Kundeninterview", "Beleg-Pruefung"],
      source_refs: ["TALK-CARD-interview-1.md"],
      tags: ["gruendung", "interviews"],
      generate_learn_pack: true,
      lang: "de",
      output_name: "mom-test-vergangenheit",
    },
  });
  assert.equal(note1.data.ok, true, JSON.stringify(note1.data));
  assert.equal(note1.data.this_turn_tool, "Konzept-Notiz gespeichert");
  assert.ok(existsSync(note1.data.note_path));
  assert.ok(existsSync(note1.data.index_path));
  assert.ok(existsSync(note1.data.learn_handoff_path));
  assert.equal(note1.data.cards_prepared, 3);
  const noteMd = readFileSync(note1.data.note_path, "utf8");
  assert.match(noteMd, /\[\[Kundeninterview\]\]/);
  assert.match(noteMd, /\[\[Beleg-Pruefung\]\]/);
  assert.match(noteMd, /tags: \[gruendung, interviews\]/);

  // Second note appends cleanly to INDEX.md
  const note2 = await call("artifact_write", {
    kind: "concept_note",
    project_ref,
    payload: {
      title: "PDF Silbentrennung pruefen",
      summary: "Beim Auslesen von PDFs entstehen oft Leerzeichen nach Bindestrichen, die vor dem Zitatabgleich bereinigt werden muessen.",
      related: ["mom-test-vergangenheit"],
      lang: "de",
      output_name: "pdf-silbentrennung",
    },
  });
  assert.equal(note2.data.ok, true);
  assert.equal(note2.data.index_updated, true);
  const idxMd = readFileSync(note1.data.index_path, "utf8");
  assert.match(idxMd, /\[\[mom-test-vergangenheit\|Mom-Test Vergangenheit statt Zukunft\]\]/);
  assert.match(idxMd, /\[\[pdf-silbentrennung\|PDF Silbentrennung pruefen\]\]/);

  // Seamless bridge into modules/learn -> learn_import + learn_export_anki
  const imported = await call("artifact_write", {
    kind: "learn_import",
    project_ref,
    payload: { topic_id: "mom-test-deck", title: "Mom-Test Grundlagen", language: "de", handoff_path: note1.data.learn_handoff_path },
  });
  assert.equal(imported.data.ok, true, JSON.stringify(imported.data));
  assert.equal(imported.data.cards_added, 3);

  const anki = await call("artifact_write", {
    kind: "learn_export_anki",
    project_ref,
    payload: { topic_id: "mom-test-deck", output_name: "v1" },
  });
  assert.equal(anki.data.ok, true, JSON.stringify(anki.data));
  assert.equal(anki.data.cards_exported, 3);
  assert.ok(existsSync(anki.data.file));
  const ankiTxt = readFileSync(anki.data.file, "utf8");
  assert.match(ankiTxt, /^#separator:Tab\n#html:false\n/);
  assert.match(ankiTxt, /Mom-Test Vergangenheit statt Zukunft\t/);
});
