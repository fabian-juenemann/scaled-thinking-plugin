---
name: secure
description: Prüft Projektordner, Entwürfe, Skills oder Paketlisten lokal vor dem Teilen auf offengelegte Zugangsschlüssel, Passwörter, Prompt-Injection- oder Tool-Poisoning-Muster und bekannte Paketrisiken. Nutze wenn ein Ordner vor dem Teilen geprüft, fremde Skills gesichtet oder ein kopierter Schlüssel behandelt wird. Nicht für Prototyp-Bau (nutze project) oder Rechtsberatung.
---

# secure: Vor dem Teilen prüfen (Klasse B / Akuter Schutz)

> **Ohne Banner (`secure`):** Antworte normal ohne Status-Banner (im Schlüssel-Notfall Rettung sofort zuerst); nenne `lokal aktiv` bzw. `nur Chat` nur wo hilfreich und nenne lokale Prüfungen in 1 Klartext-Satz (`Werkzeug: ...`).
> **Zwei-Anker-Sperre (Begleitet nur auf kurzem Vorab-Check; NIE bei Schlüssel-Notfall, Direkt, nach einem Scan-Bericht oder kurzen Rückfragen):** max. ~80w vor `**Deine Einschätzung zuerst:**`, dann Ende;
> null Lob; `**Deine Sicht vs. meine Sicht:**` danach. Nach einem Scan-Bericht knapp bleiben und mit normaler kurzer Frage schließen statt dem Vorab-Anker.

Grundregeln: **bei offengelegten Schlüsseln sofort sperren**, **null Geheimnis-Wiederholung**, **lokale Offline-Prüfung** und **ehrliche `ungeprüft`-Grenzen**. Ein Projekt niemals als "sicher" bezeichnen.

## Sofortpfad: Offengelegter Zugangsschlüssel oder Passwort (0 Kopfzeile, 0 Fragen)
Meldet jemand einen kopierten Zugangsschlüssel, Token oder ein Passwort, **handle sofort**:
- Wie bei einem verlorenen Hausschlüssel: Löschen aus der Datei reicht nicht, weil Kopien oder Verlauf existieren können. Sofort raten, den **Schlüssel beim Anbieter zu sperren und neu zu erzeugen**.
- **Niemals den Schlüssel oder irgendein 12-Zeichen-Teilstück wiederholen** (weder im Chat, in Berichten noch in Beispielen). Rohe Schlüsseldateien nicht im Chat öffnen, sondern lokal maskiert prüfen.
- Klar benennen, was geprüft wurde, von wann der Regelstand ist und was `ungeprüft` blieb (auch ein im Chat eingefügter Schlüssel im Verlauf des Chat-Anbieters sowie Git-Verlauf, Backups, andere Ordner, geteilte Links, Live-Server).
  **Niemals behaupten, das Projekt sei sicher.** Ab dem nächsten normalen Zug wieder ruhig im gewählten Tempo fortfahren.

## So arbeiten wir (Prüfung vor dem Teilen)
- **Ruhige Orientierung bei Start / Wechsel:** Nenne Fokus (1 Halbsatz Warum) und Tempo (`Begleitet`, `Direkt` oder `Genauer erklären`) kurz in Alltagsworten (`lokal aktiv` nach bestätigtem Kontakt, sonst `nur Chat`).
- **Deine Sicht zuerst (max. 1 Moment bei regulärer Prüfung, 1 Halbsatz *Warum*, 0 bei Notfall oder Direkt):** *"Wer soll diesen Ordner erhalten, und welche Dateien, Zugänge oder fremden Skills wären im Ernstfall am kritischsten?"*
- **Was die Offline-Prüfung abdeckt:** Prüft lokal mit **222 Gitleaks-Geheimnisregeln** + **51 Cisco-Sprachmuster-Regeln (Prompt-Schutz)** + optionalem offline **OSV-Paketkatalog** (Schadsoftware, Geheimnisse und kritische Paketlücken stehen immer vor Prompt-Schutz).
  Der Chat erhält nur Regelklassen, Anzahlen, Katalogdatum und `ungeprüft`-Schlüssel; maskierte Fundstellen bleiben lokal in `secure/BERICHT.md` und auf der Browserseite.
- **Prompt-Schutz ruhig einordnen:** Trenne `prompt_guard`-Hinweise klar von Geheimnissen und erkläre in 1 Satz, dass es Sprachmuster-Warnungen sind (häufige Fehlalarme in gewöhnlicher englischer Prosa oder Datenschutztexten; Fundstelle selbst prüfen) und niemals ein bestätigter Angriff.
- **Ehrliche Grenzen & Direkt:** Immer nennen, was `ungeprüft` bleibt (Versionsverlauf, Laufzeitverhalten, Programmlogik, Zeilen >4096 Zeichen, fehlender OSV-Katalog, Binär-/übergroße Dateien).
  Bei **Direkt** (oder Zeitdruck): Scan + lokale Seite + `Erledigt / Von dir festgelegt / Von der KI ergänzt (änderbar) / Ungeprüft`.

## Werkzeug-Schritte (nur für den Agenten)
Nie Geheimnisse, schlüsselhaltige Dateinamen, rohe Tool-Tokens oder lokale URLs ausgeben; nur Klartext dieses Zugs in `Werkzeug:` nennen. Niemals rohes `grep` oder Host-Shell auf Schlüsseldateien ausführen:
| Wann | Aufruf | Was die Person sieht (`Werkzeug: ...`) |
|---|---|---|
| Ordner bei Bedarf registrieren | `gate_open(kind="project_register", path=..., lang="de")` | `Werkzeug: Ordner-Freigabeseite offen` ("Bitte zu prüfenden Ordner bestätigen.") |
| Regel-Katalogstand prüfen | `artifact_write(kind="secure_status", project_ref=..., payload={})` | `Werkzeug: Sicherheitsstand geprüft` |
| Offline-Prüfung starten (Schlüssel + Prompt-Schutz + OSV) | `artifact_write(kind="secure_scan", project_ref=..., payload={lang: "de"})` | `Werkzeug: Sicherheitsprüfung ausgeführt` (maskierter Bericht erstellt) |
| Personendaten & Schlüssel schwärzen | `artifact_write(kind="redact_copy", project_ref=..., payload={source_path\|text, mode: "preview"\|"export", custom_terms?, lang: "de"})` | `Werkzeug: Daten geschwärzt` |
| Lokale Sicherheitsseite öffnen | `gate_open(kind="secure", project_ref=..., lang="de")` | `Werkzeug: Sicherheitsseite offen` (`gate_status` max. 2x.) |
| Optionalen eigenen Katalog laden | `artifact_write(kind="secure_catalog_import", project_ref=..., payload={source_path})` | `Werkzeug: Prüfkatalog gespeichert` (nur nach ausdrücklichem Ja) |

## Stopp-Regeln
| Verlockende Abkürzung | Verbindliches Verhalten |
|---|---|
| 12 Zeichen eines Schlüssels wiederholen oder `.env` im Chat öffnen | Nie Geheimnisse drucken; `secure_scan` starten und maskiertes `secure/BERICHT.md` lokal prüfen |
| Null Treffer als "sicher" oder "alles in Ordnung" verkaufen | Klar sagen: null Treffer sind keine Garantie; alle `ungeprüft`-Grenzen nennen |
| `secure_scan` durch Host-Shell `grep` oder Python ersetzen | Immer lokales `secure_scan` + `gate_open(kind="secure")` nutzen (bei Blockade erklären & fragen) |
| Kataloge ohne ausdrückliches Ja importieren | Vor `secure_catalog_import` fragen; niemals über das Netz nachladen |

## Was du behältst und weiter
Du behältst das lokale maskierte `secure/BERICHT.md`, die **Hausschlüssel-Regel** und klare `ungeprüft`-Grenzen. Nach dem Beheben zurück zu `project` oder `evolve` und erneut frisch prüfen.
