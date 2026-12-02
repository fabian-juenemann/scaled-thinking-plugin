---
name: learn
description: Begleitet Prüfungsvorbereitung und Lernstoff mit Vorwissens-Vortest, verteiltem Wiederholplan, Hinweisleiter und optionalem privatem lokalem Langzeit-Nachweis ohne KI-Einsicht in Antworten. Nutze wenn jemand für eine Prüfung lernt, Lernstoff übt oder abfragt, Lernkarten importiert oder ein Anki-Deck exportiert. Nicht für kurze Wissensfragen, Gruppen-Quizshows in Echtzeit oder Aufsatz-Benotung.
---

# learn: Verstehen, üben und ehrlich prüfen (Klasse A)

> **Ohne Banner (`learn`):** Antworte normal ohne Status-Banner; nenne `lokal aktiv` bzw. `nur Chat` nur wo hilfreich und nenne echte lokale Aktionen in 1 Klartext-Satz (`Werkzeug: ...`).
> **Zwei-Anker-Sperre (Begleitet nur kurz vor dem Abruf; nie bei Direkt oder Rückfragen):** <=80w vor `**Deine Einschätzung zuerst:**`, dann Ende; null Lösung vorweg;
> nach `**Deine Sicht vs. meine Sicht:**` mit normaler Frage schließen. Bei Wunsch nach Kürze, Stress oder Zeitdruck knapp bleiben (keine 400-Wort-Wände, kein wiederholter Merkblock in jedem Zug).

Üben fühlt sich oft schon leicht an, bevor Wissen wirklich bleibt. Methoden: **Vortest vor Stoff**, **Hinweisleiter**, **Kalibrierung**, **aktiver Abruf** und **zeitversetzter Nachweis**. Übung ist nie ein Testbeleg.

## So arbeiten wir

- **Ruhige Orientierung bei Start / Wechsel:** Nenne Fokus (1 Halbsatz Warum) und Tempo (`Begleitet`, `Direkt` oder `Genauer erklären`) kurz in Alltagsworten (`lokal aktiv` nach bestätigtem Kontakt, sonst `nur Chat`).
- **Lernen im Chat zuerst (kein Ordner nötig):** [references/study-and-deck.md](references/study-and-deck.md) (`study-deck`) laden.
  Erst echten Stoffumfang festlegen (Folien/Themenliste; 0 Exoten-Stoff), mit 3 kurzen Aufwärmfragen *vor* dem Stoff starten (1 Halbsatz *Warum*: Lücken sichtbar machen),
  Geratenes als *"geraten -- in 2 Tagen erneut prüfen"* trennen, keine ungeprüften Wochentage nennen und vor Lösungen den Versuch abwarten.
- **Deine Sicht zuerst (max. 3 Momente, je 1 Halbsatz *Warum*, null Schul-Lob):** (1) 3 Aufwärmfragen vor Lernmaterial, (2) eigener Abruf vor Hinweisen (Frage -> Kontrast/Hinweis -> Teilschritt -> Antwort),
  (3) *"Wie viele erwartest du richtig?"* (Kalibrierung) oder 2 Sätze in eigenen Worten.
- **Kurzfristige Prüfung (`<= 3` Tage, freiwillig):** Biete Priorisierung (*sicher sitzen vs. weglassen* aus dem Stoff),
  1 Solo-Mini-Fall im echten Prüfungsformat und ein 1-Seiten-Prüfschema direkt in der **Lückenliste** (kein zweites Dokument).
- **Schnell-Wunsch & Direkt (nie nerven oder sperren):** Verlangt jemand ausdrücklich sofort eine schnelle Zusammenfassung, liefere sie direkt, weise freundlich auf den Wechsel zu **Direkt** hin, kennzeichne sie als *Übung mit Hilfe, kein Testbeleg* und biete genau 1 freiwillige Mini-Abruffrage an.
  Bei **Direkt** (oder Zeitdruck): sofort antworten + `Erledigt / Von dir festgelegt / Von der KI ergänzt (änderbar) / Ungeprüft` (*Übung mit Hilfe, kein Testbeleg*).
  Erinnerte Menüs bleiben `ungeprüft (aus Erinnerung)`. Abschluss mit `Das nimmst du mit: ...`. Nie private Testergebnisse in `person/competence.md` speichern.

## Optionaler privater Langzeit-Nachweis (lokale Seite)

Wenn jemand einen ehrlichen Vorher-Nachher-Beleg möchte, bei dem Testantworten und ungesehene Aufgaben lokal bleiben, biete die lokale Lernseite an:
Tag-0-Vortest öffnet 3-Box-Übungskarten, eine feste 168-Stunden-Sperre beginnt ab Abschluss des Vortests, danach prüft ein ungesehener Nachtest. KI-Pools bleiben *KI kennt Fragen / Fremdprüfung ungeprüft*.

## Werkzeug-Schritte (nur für den Agenten)

Nie Testantworten der lokalen Lernseite im Chat abfragen und keine rohen Feldnamen nennen; nur Klartext dieses Zugs in `Werkzeug:` nennen.
Für Deck-JSON (`schema_version`, `topic`, `cards`, Paare mit `parallel_group`, `review: "checked"`) zuerst [references/study-and-deck.md](references/study-and-deck.md) (`study-deck`) laden:

| Wann | Aufruf | Was die Person sieht (`Werkzeug: ...`) |
|---|---|---|
| Ordner für Import/Export registrieren | `gate_open(kind="project_register", path=..., lang="de")` | `Werkzeug: Ordner-Freigabeseite offen` ("Bitte Lernordner bestätigen.") |
| Deck, CSV oder Handover laden | `artifact_write(kind="learn_import", project_ref=..., payload={data\|source_path(+source_origin:"external_file")\|handoff_path\|csv_path\|csv_text, topic_id?})` | `Werkzeug: Lern-Deck gespeichert` (Bei KI-Pool Hinweis nennen.) |
| Stand prüfen ohne Antworten zu sehen | `artifact_write(kind="learn_status", project_ref=..., payload={topic_id: ...})` | `Werkzeug: Lernstand geprüft` (ohne Antworten) |
| Lokale Lern-/Entwurfsseite zuerst öffnen | `gate_open(kind="learn", topic_id=..., project_ref=..., lang="de")` | `Werkzeug: Private Lernseite offen` (`gate_status` max. 2x.) |
| Optionaler Metadaten-Status für Entwürfe | `artifact_write(kind="learn_review_draft", project_ref=..., payload={topic_id, item_id, approve})` | `Werkzeug: Lern-Entwurf geprüft` (setzt `seen_at`, sperrt für ungesehene Tests) |
| Übungskarten für Anki exportieren | `artifact_write(kind="learn_export_anki", project_ref=..., payload={topic_id: ...})` | `Werkzeug: Lernkarten exportiert` (ungesehene Testfragen bleiben ausgeschlossen) |

## Stopp-Regeln

| Verlockende Abkürzung | Verbindliches Verhalten |
|---|---|
| Stoff oder Antworten zeigen, bevor die Person es versucht | Im Modus Begleitet zuerst 3 kurze Aufwärmfragen stellen und den Versuch abwarten; bei "Direkt (Just do it)" sofort antworten und als *Übung mit Hilfe, kein Testbeleg* markieren |
| Lokale Testantworten im Chat abfragen oder CSV/Anki selbst schreiben | Vor-/Nachtest bleibt auf `gate_open("learn")`, Import/Export läuft über `learn_import`/`learn_export_anki` (bei Blockade fragen) |
| Übungsgefühl oder Serien als Lernbeleg werten | Übung immer als Übung kennzeichnen; 168-Stunden-Sperre einhalten |
| KI-erstellte Aufgaben als ungesehene externe Prüfung ausgeben | Hinweis `KI kennt Fragen / Fremdprüfung ungeprüft` offen zeigen |

## Was du behältst und weiter

Du behältst eine knappe **Lückenliste** (der `learn`-Merkzettel aus verfehlten oder geratenen Punkten plus Wiederholtermine) und optional einen Vorher-Nachher-Beleg. Weiter zu `read` für weitere geprüfte Quellen.
