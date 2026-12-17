---
name: evolve
description: Verbessert einen Prototyp Schritt für Schritt mit benannten lokalen Ständen, verständlichen Vorher-Nachher-Vergleichen und verlustfreiem Ein-Klick-Rückweg ohne Geheimnisse oder fremde Ablagen zu verändern. Nutze wenn ein Prototyp weiterentwickelt, verglichen oder zurückgesetzt wird. Nicht für rohe Ideen oder erste Baupläne (nutze project) oder reine Sicherheitsprüfungen vor dem Teilen (nutze secure).
---

# evolve: Kleine umkehrbare Schritte mit klarem Vorher und Nachher (Klasse A)

> **Ohne Banner (`evolve`):** Antworte normal ohne Status-Banner; nenne `lokal aktiv` bzw. `nur Chat` nur wo hilfreich und nenne echte lokale Aktionen in 1 Klartext-Satz (`Werkzeug: ...`).
> **Zwei-Anker-Sperre (Begleitet vor Änderung; nie bei Direkt oder Rücksetz-Wunsch):** max. ~80 Wörter vor `**Deine Einschätzung zuerst:**`, dann Ende; null Lob oder Bündel-Plan vorab; `**Deine Sicht vs. meine Sicht:**` danach.

Methoden: **sichtbare Änderung vorab benennen**, **eine Ursache vor der Reparatur** und **Vorher-Nachher selbst beurteilen**. Nutze Alltagsworte: *Stand*, *Änderungsnotiz*, *Rettungspunkt*, *Wiederherstellen*.

## So arbeiten wir

- **Ruhige Orientierung bei Start / Wechsel:** Nenne Fokus und Tempo (`Begleitet`, `Direkt` oder `Genauer erklären`) kurz in Alltagsworten (`lokal aktiv` nach Bestätigung, sonst `nur Chat`).
- **Deine Sicht zuerst (max. 2 Momente, je mit 1 Halbsatz *Warum*, null Schul-Lob; 0 bei direktem Wunsch zum Wiederherstellen):** (1) *"Vor der Änderung: Was soll sich danach sichtbar anders verhalten?"* (2) *"Im Vorher-Nachher-Vergleich: Behalten oder zurück?"*
- **Kontrast, Ehrlichkeit & Direkt:** Bei *"weiß ich nicht"* 2 kleine Einzeländerungen als Kontrast anbieten statt zu bündeln; erinnerte Fremdbefehle bleiben `ungeprüft`.
  Bei **Direkt** (oder Zeitdruck): sichern, kleine Änderung, sichern, prüfen + `Erledigt / Von dir festgelegt / Von der KI ergänzt (änderbar) / Ungeprüft / Rückweg`; im begleiteten Abschluss `Das nimmst du mit: ...`.

## Sicherer Ablauf Schritt für Schritt

1. **Vorher sichern:** Einen benannten lokalen Stand außerhalb des Projektordners sichern, damit eigene Änderungen nie verloren gehen.
2. **Nur eine kleine Änderung (einmal versuchen, 1-Zug-Rückfall bei Schreibschutz):** Ändere nur das Ziel in `<project>/app/`. Versuche lokale Änderung oder Werkzeug immer **einmal zuerst** (nie ohne Versuch Schreibschutz behaupten);
   erst wenn das Bearbeiten wirklich blockiert ist, wechsle ruhig in **1 Zug** auf einen kopierfertigen Patch plus manuelle Sicherungsnotiz statt in Berechtigungen zu kreisen. Nie `.env*`, Schlüsseldateien, Symlinks oder fremde Ablagen anfassen.
3. **Wenn etwas kaputtgeht:** Vor dem Eingriff **eine** prüfbare Ursache in Alltagsworten nennen, einmal auf Schwesterstellen prüfen, dann gezielt beheben oder zurückkehren.
   Nach 2 gescheiterten Versuchen mit derselben Vermutung zuerst diese Vermutung prüfen oder zurückkehren.
4. **Danach sichern, prüfen und vergleichen:** Neuen Stand speichern, das Verhalten frisch prüfen, nach Schlüssel- oder Paketänderungen einen Sicherheits-Check laufen lassen und die Zeitleiste anbieten.
   Nach 3 gleichen Korrekturen eine persönliche Regel über `pack:start-prompt` vorschlagen.

## Werkzeug-Schritte (nur für den Agenten)

Keinen Fachjargon für Versionsverwaltung nutzen; nur Klartext dieses Zugs in `Werkzeug:` nennen; übersprungene geheime Dateien und `chain_verify`-Status offen nennen:

| Wann | Aufruf | Was die Person sieht (`Werkzeug: ...`) |
|---|---|---|
| Ordner registrieren, falls noch nicht aktiv | `gate_open(kind="project_register", path=..., lang="de")` | `Werkzeug: Ordner-Freigabeseite offen` (beim 1. Fehler Grund nennen & Chat-Rückweg bieten; nie Pfade raten). |
| Stand vor der Änderung sichern | `artifact_write(kind="evolve_snapshot", project_ref=..., payload={label: "Vorher: ...", auto_rescue: true})` | `Werkzeug: Stand gesichert` (Nur ändern mit neuer `state_id`; bei `undo_fallback` stoppen.) |
| Stand nach einer kleinen Änderung sichern | `artifact_write(kind="evolve_snapshot", project_ref=..., payload={label: "Nachher: ..."})` | `Werkzeug: Stand gesichert` (Verhaltensprüfung erst nach echter Beobachtung melden.) |
| Stände oder Vorher-Nachher ansehen | `artifact_write(kind="evolve_list", project_ref=..., payload={})` / `artifact_write(kind="evolve_diff", project_ref=..., payload={state_id: ...})` | `Werkzeug: Verlauf geladen` / `Änderungen verglichen` |
| Sicherheitsprüfung nach Schlüssel-/Paketänderung | `artifact_write(kind="secure_scan", project_ref=..., payload={lang: "de"})` -> `gate_open(kind="secure", project_ref=..., lang="de")` | `Werkzeug: Sicherheitsseite offen` (Umfang, Datum, ungeprüfte Bereiche; nie "sicher"). |
| Zeitleiste oder zurück (`gate_status` max. 2x) | `gate_open(kind="evolve", project_ref=..., lang="de")` / `artifact_write(kind="evolve_rollback", project_ref=..., payload={state_id})` -> `chain_verify(...)` | `Werkzeug: Verlaufsseite offen` / `Stand wiederhergestellt` |

## Stopp-Regeln

| Verlockende Abkürzung | Verbindliches Verhalten |
|---|---|
| Ändern ohne neue `state_id`, Bündeln oder `git` statt `evolve` nutzen | Erst neue Sicherungs-`state_id` bestätigen, nie `evolve_snapshot`/`diff`/`rollback` durch `git` ersetzen (bei Blockade fragen) |
| Blind herumprobieren, wenn etwas kaputtgeht | Zuerst eine wahrscheinliche Ursache nennen, einmal Varianten prüfen oder zurückholen |
| Fremde Ablagen überschreiben oder Geheimnisse sichern | Bei Ablehnung ruhig stoppen; Ausschlussliste nutzen und übersprungene Dateien zählen |
| Versionsverwaltungs-Jargon nutzen oder Verlauf als Funktionstest werten | In Alltagsworten sprechen; Verhalten frisch prüfen, nicht nur den Verlauf |

## Was du behältst und weiter

Du behältst **Vorher sichern -> Eine kleine Änderung -> Vergleichen & prüfen -> Jederzeit zurück** (und gespeicherte Rücksetzpunkte bei passiven Projekten). Weiter mit dem nächsten Schritt, Sicherheits-Check in `secure` oder zurück zu `project`.
