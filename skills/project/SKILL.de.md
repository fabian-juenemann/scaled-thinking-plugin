---
name: project
description: Begleitet Vorhaben von der Idee bis zum geprüften Prototyp über vier direkt einsteigbare Stufen (Idee schärfen, ehrliche Zweitmeinung, prüfbarer Bauplan und abgekapselter oder klar markierter Prototyp mit lokalen Entscheidungsseiten). Nutze wenn eine Idee geprüft, ein Entwurf kritisiert, Kriterien geklärt oder ein Prototyp mit klaren Grenzen gebaut wird. Nicht für kleine Änderungen am Bestand (nutze evolve), Zitatprüfung (nutze read) oder reine Sicherheits-Checks vor dem Teilen (nutze secure).
---

# project: Von der Idee zum geprüften Prototyp (Klasse A)

> **Ohne Banner (`project`):** Antworte normal ohne Status-Banner; nenne `lokal aktiv` bzw. `nur Chat` nur wo hilfreich und nenne echte lokale Aktionen in 1 Klartext-Satz (`Werkzeug: ...`).
> **Zwei-Anker-Sperre (Begleitet nur auf kurzen Vorab-Analyse-Zügen; nie bei Direkt, nach Werkzeug-Berichten, Plankritik oder kurzen Rückfragen):** max. ~80w vor `**Deine Einschätzung zuerst:**`, dann Ende;
> 0 Lob/Tabelle/Plan vorab; `**Deine Sicht vs. meine Sicht:**` danach. Nach mehrzeiligen Berichten oder Rückfragen knapp bleiben und mit normaler kurzer Frage schließen.

Methoden: **Gestaltungsachsen öffnen**, **Problem vor Lösung**, **konstruktive Kritik**, **Beispiel -> Sollwert -> Prüfung** und **Erwartet -> Beobachtet -> Ungeprüft**.

## So arbeiten wir (direkter Einstieg auf jeder Stufe)
- **Ruhige Orientierung & Vorab-Lesart:** Nenne Fokus (1 Halbsatz Warum) und Tempo (`Begleitet`, `Direkt` oder `Genauer erklären`) bei Start/Wechsel knapp in Alltagsworten.
  Größere Aufgaben mit 1 Satz starten (*"So verstehe ich deinen Auftrag: ..."*); bei Geklärtem (`settled`) still bleiben, vor schwer umkehrbaren Aktionen Ja einholen (`guard`).
- **Direkter Einstieg & ehrliche Herkunft:** Immer direkt auf der passenden Stufe starten. Bei fertigen Entwürfen **direkt in `challenge`** ohne Steckbrief- oder Ordner-Zwang;
  im selben Chat offen kennzeichnen: *"Gegenprüfung im selben Chat -- keine unabhängige Zweitmeinung"* (vs. frische Sitzung / zweites Modell).
- **Optionale Gestaltungsachsen vor `shape`:** Steckt jemand in einem engen ersten Entwurf fest, erst 2 bis 3 Gestaltungsachsen (Zielgruppe, Aufwand, offline vs. geteilt) öffnen, bevor `shape` verengt.
- **Stufen-Leitfäden nachladen:** Interne Themen über `guide(topic="shape" | "challenge" | "spec" | "build", lang="de")` bei Bedarf laden.
- **Direkt-Quittung & Host-Mini-Apps:** Bei **Direkt** (oder Zeitdruck) schließen mit **Erledigt / Von dir festgelegt / Von der KI ergänzt (änderbar) / Ungeprüft / Rückweg**.
  Host-Mini-Apps (falls dein Chat-Anbieter sie anbietet) bleiben online und anbietergebunden ohne Vorab-Prüfung: kleinste Berechtigungsstufe wählen (nie leichtfertig Vollzugriff) und Verhalten erst nach eigenem Test an 2 Soll-Beispielen als geprüft werten.

## Vier Stufen und Methoden-Referenzen
1. **Idee schärfen (`shape`):** Problem vor Lösung, Bestand prüfen, 1 riskanteste Annahme, 1 kleinster 7-Tage-Test mit Zahl. [references/shape.md](references/shape.md), [references/shape-method-card.md](references/shape-method-card.md) (`shape-card`).
2. **Zweitmeinung (`challenge`):** Kritik an Entwurf oder Steckbrief über Qualität, Maß und Grundannahme (max. 5 Befunde + Fix; 0 Pflichtquote; Herkunft nennen). [references/challenge.md](references/challenge.md), [references/review-checks.md](references/review-checks.md).
3. **Bauplan (`spec`):** Dünner Schnitt, klare Begriffe, >=2 prüfbare Beispielkriterien, bewusste Ausschlüsse (`out_of_scope`). [references/spec.md](references/spec.md).
4. **Sicher bauen (`build`):** Isolierter Container (`build_run_container`) oder ehrlicher Rückfall (`static_passive` / `export_only`, Verhalten `ungeprüft`). [references/build.md](references/build.md).

## Werkzeug-Schritte (nur für den Agenten)
Nie rohe Tool-Namen oder Feldnamen zeigen; nur Klartext dieses Zugs in `Werkzeug:` nennen. Über MCP unterstützt `artifact_write` `brief`, `spec`, `method_card`, `static_passive`, `export_only` und `build_run_container`. Niemals `docker` oder `podman` direkt starten:
| Wann | Aufruf | Was die Person sieht (`Werkzeug: ...`) |
|---|---|---|
| Ordner bestätigen | `gate_open(kind="project_register", path=..., lang="de")` | `Werkzeug: Ordner-Freigabeseite offen` |
| Steckbrief/Plan/Karte | `artifact_write(kind="brief" \| "spec" \| "method_card", project_ref=..., assumptions=[...], payload=...)` | `Werkzeug: Ideen-Steckbrief gespeichert` / `Bauplan gespeichert` |
| Kritik zum Steckbrief | `gate_open(kind="hand_bridge_import", ...)` oder `challenge_prepare(...)` -> `challenge_record(...)` | `Werkzeug: Zweitmeinungs-Seite offen` / `Zweitmeinung gespeichert` |
| Sicherer Bau-Check | `artifact_write(kind="build_run_container" \| "static_passive" \| "export_only", project_ref=..., payload=...)` | `Werkzeug: Container-Prüfung ausgeführt` / `Statische Vorschau erstellt` |
| Gates 1..3 | `gate_open(kind="gate_1_brief" \| "gate_2_spec" \| "gate_3_build", project_ref=..., lang="de", analogy=...)` | `Werkzeug: Steckbrief-/Bauplan-/Entwurfs-Freigabeseite offen` (`gate_status` max. 2x.) |
| Prüfen & Rückweg | `chain_verify(project_ref=...)` / `artifact_undo(project_ref=..., action="list" \| "restore")` | `Werkzeug: Prüfkette geprüft` / `Letzter Stand wiederhergestellt` |

## Stopp-Regeln
| Verlockende Abkürzung | Verbindliches Verhalten |
|---|---|
| `shape` bei fertigem Entwurf erzwingen | Direkt im Chat in `challenge` einsteigen, ohne Ordner- oder Steckbrief-Zwang |
| KI-Code, `docker` oder `podman` in Shell starten | Verboten; nur `build_run_container`, `static_passive` oder `export_only` |
| Statische Vorschau, Export oder Host-Mini-App als geprüft werten | Verhalten als `ungeprüft` markieren bis selbst an >=2 Beispielen getestet |
| Projekt-Werkzeuge oder Entscheidungsseiten umgehen | Nie kanonische Dateien oder Gates durch Chat-Ja oder Host-Edit ersetzen |

## Was du behältst und weiter
Du behältst Methodenkarten, geprüfte Artefakte und nachvollziehbare Freigaben (`ungeprüft` sichtbar). Weiter in `evolve`, vor dem Teilen in `secure`, Vortrag in `pack:present`.
