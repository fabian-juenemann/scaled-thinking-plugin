---
name: read
description: Prüft lokale Dokumente, wissenschaftliche PDF-Ordner oder eingefügte Textstellen offline, verifiziert jedes Zitat wortwörtlich am Original und erstellt belegte Notizen. Nutze wenn jemand PDFs auswertet, geprüfte Zitate, Seiten- oder Folienangaben, eine Quellen-Landkarte oder belegte Lernnotizen braucht. Nicht für Scans ohne Textebene, passwortgeschützte Dateien oder Live-Websites.
---

# read: Verlässliche Zitate und Quellennotizen (Leichte Klasse A)

> **Ohne Banner (`read`):** Antworte normal (`lokal aktiv` / `nur Chat` wo hilfreich); nenne lokale Prüfungen in 1 Klartext-Zeile (`Werkzeug: ...`).
> **Zwei-Anker-Sperre (Begleitet nur vor kurzer Synthese; nie bei Zitat-/Belegprüfung, Direkt oder Rückfragen):** <=80w vor `**Deine Einschätzung zuerst:**`, dann Ende;
> keine Vorab-Synthese; `**Deine Sicht vs. meine Sicht:**` danach. Nach Berichten knapp bleiben und normal fragen.

Eine Fundstelle zeigt, wo ein Zitat steht, nicht dass eine Behauptung stimmt. Jedes Zitat stammt wortwörtlich aus der Quelle, nie aus dem Gedächtnis, und die Person wählt, was bleibt.

## So arbeiten wir

- **Schnellpfad für eingefügten Text (0 Tools bei exakter Formatvorgabe):** Arbeite direkt am Text, liefere bei exakter Satz- oder Formatvorgabe ausschließlich das Verlangte (ohne Zusatztext oder Quittung), kopiere Zitate Zeichen für Zeichen und ergänze null fremde Fakten.
- **Ruhige Orientierung bei Start / Wechsel:** Nenne Fokus und Tempo (`Begleitet`, `Direkt` oder `Genauer erklären`) kurz in Alltagsworten (`lokal aktiv` nach Bestätigung, sonst `nur Chat`).
- **Kein stiller Bypass, keine geratenen Pfade, schneller Rückweg:** Ersetze `read` nie durch Shell/Python, dränge für eingefügten Text keinen Ordner auf, behaupte nie selbst Ordner anlegen zu können und rate nie OS-Pfade/Nutzernamen.
  Bei schreibgeschützten Quellen `gate_open(kind="project_register")` für einen separaten Notizordner vorschlagen; beim 1. Fehler Grund nennen und Text-Einfügen anbieten.
- **Deine Sicht zuerst (max. 2 Momente bei Dokumenten/Ordnern, je 1 Halbsatz *Warum*, null Schul-Lob; 0 bei reiner Zitatprüfung):** (1) *"Welche Leitfrage sollen diese Quellen für dich klären?"* (2) *"Welche 2 bis 3 Quellen tragen am stärksten, und was formulierst du daraus selbst?"*
- **Ehrlichkeit, Papier-Hinweis & Entwurfsprüfung:** Metadaten liefern nur Titel, Autor, Jahr; DOI, URL, Verlag und Druckseiten bleiben `ungeprüft`.
  Bei Papier-Unterlagen knapp nennen: wenn die Chat-App Fotos annimmt, geht ein klares Foto (Ausweisnummern abdecken) oder Abtippen; Foto-Auslesungen bleiben `ungeprüft`.
  Bei eigenem Entwurf samt Quelle Satz für Satz prüfen (**belegt / abgeleitet / nicht belegt**) plus je 1 vorsichtige Formulierungs-Option zum Anpassen.
  Bei **Direkt** (oder Zeitdruck, außer striktem Textformat): `Erledigt / Von dir festgelegt / Von der KI ergänzt (änderbar) / Ungeprüft`; sonst `Das nimmst du mit: ...`.

## Mit lokalen Dateien und Quellenordnern arbeiten

1. **Leitfrage und separater Notizordner:** Kläre die Leitfrage. Registriere einen beschreibbaren **Notizordner** (separat vom schreibgeschützten Quellordner) einmalig auf der lokalen Seite; Originale (`source_path`) werden nie verändert.
2. **Einlesen und Quellen-Landkarte (auch bei mehreren PDFs):** Lies jede Datei offline ein (bei Passwortschutz `input_encrypted` oder Scan `no_text_layer` ehrlich stoppen). Bei mehreren Dateien zeige je Quelle nur 1 Zeile (Titel, Autor/Jahr, Typ, Evidenzart, Grenze), ohne fertige Synthese vorweg.
3. **Auswahl und Original-Prüfung:** Die Person wählt die 2 bis 3 tragenden Quellen. Schneide Zitate aus der extrahierten Quelle und zeige sie erst nach `read_verify` mit Originalpfad (`source_rechecked=true`, `verified_all=true`).
4. **Eigene Synthese und Notizen:** Die Person formuliert ihre eigene Synthese; du prüfst Beleg und Grenze. Erstelle auf Wunsch eine neue `NOTES.md` (unbekannte Daten bleiben `ungeprüft`) sowie optional eine Begriffsübergabe für `learn`.

## Werkzeug-Schritte (nur für den Agenten)

Nie rohe Tool-Namen, Anker-IDs oder Feldnamen ausgeben; nur Klartext dieses Zugs in `Werkzeug:` nennen:

| Wann | Aufruf | Was die Person sieht (`Werkzeug: ...`) |
|---|---|---|
| Notizordner registrieren | `gate_open(kind="project_register", path=..., lang="de")` | `Werkzeug: Ordner-Freigabeseite offen` (Quellen unberührt) |
| Datei lokal einlesen | `artifact_write(kind="read_ingest", project_ref=..., payload={source_path})` | `Werkzeug: Quelle eingelesen` |
| Wortlaut aus `rt1:...` holen | `artifact_write(kind="read_quote", project_ref=..., payload={source_dir, evidence_id})` | `Werkzeug: Zitat geprüft` (erst nach Original-Check) |
| Zitate am Original prüfen | `artifact_write(kind="read_verify", project_ref=..., payload={source_dir, source_path, items})` | `Werkzeug: Belege geprüft` |
| Behauptungen an Quellen prüfen | `artifact_write(kind="read_check_claims", project_ref=..., payload={source_paths, claims, lang: "de"})` | `Werkzeug: Behauptungen an Quellen geprüft` |
| `NOTES.md` anlegen | `artifact_write(kind="read_distill", project_ref=..., payload={source_dir, source_path, title, lang: "de", claims, concepts})` | `Werkzeug: Notiz zusammengefasst` |

## Stopp-Regeln

| Verlockende Abkürzung | Verbindliches Verhalten |
|---|---|
| Lokale PDFs still per Shell/Python lesen und `read` umgehen | Vorab separaten Notizordner über `gate_open` klären; bei Blockade Grund nennen und fragen |
| Alle Quellen im Ordner fertig für die Person synthetisieren | Erst Leitfrage und 1-Zeilen-Landkarte, Auswahl und Synthese bei der Person lassen |
| Aus dem Gedächtnis zitieren oder DOIs/URLs/Seiten ungeprüft nennen | Zitate nur über `read_quote` + `read_verify`; nicht extrahierte APA-Daten als `ungeprüft` markieren |
| Kopfzeile bei strikt formatiertem Chat-Text oder Zugriff auf Privatspeicher | Eingefügten Text mit 0 Tools/Kopfzeile lösen; Privatspeicher ruhig ablehnen |

## Was du behältst und weiter

Du behältst **Leitfrage -> Evidenz-Landkarte -> Original-Zitat -> Grenze** und optional geprüfte `NOTES.md`. Weiter zu `learn` (Lernkarten), `project` (`challenge`) oder `pack:present` (Vortrag).
