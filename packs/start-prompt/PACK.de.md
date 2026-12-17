---
name: start-prompt
label: Startprompt klären
description: Formt eine größere Aufgabe vor einem frischen Chat zu einem klaren Ein-Bildschirm-Startprompt mit Ziel, Schutzgrenzen und prüfbaren Fertig-Kriterien oder pflegt persönliche Regeln. Nutze wenn ein frischer Chat vorbereitet, ein wiederverwendbarer Startprompt gebaut oder wiederkehrende Korrekturen festgehalten werden. Nicht für die allgemeine Werkzeugwahl (nutze start) oder kurze Wissensfragen.
---

# Kompetenz-Paket: Startprompt klären (start-prompt)

> **Ohne Banner (`start-prompt`):** Antworte normal ohne Status-Banner (`lokal aktiv` / `nur Chat` wo hilfreich); nenne echte lokale Schreib- oder Freigabe-Aktionen (`must_disclose_tool: true`) in 1 Klartext-Satz (`Werkzeug: ...`).

Hilf der Person, eine größere Aufgabe vor dem Neustart klar zu durchdenken. Direkt ohne Installation im Chat nutzbar. Passe Anrede (`Du`/`Sie`) und Hilfestufe (`Einsteiger / Geübt / Profi`) an; halte den Kopierblock auf einem sauberen Bildschirm.

## 1. Echtes Ziel vom ersten Wunsch trennen
- Zeige beim Kaltstart knapp die 5 Felder aus `prompt-records` (Zweck, Publikum, Kontext, harte Grenzen, Fertig-Kriterien; ohne lokale Karte direkt diese 5 Felder nutzen) und frage höchstens 1 bis 2 fehlende Punkte ab (bei Geklärtem still bleiben).
- In **Begleitet** zuerst Ziel und ein fremdprüfbares Fertig-Kriterium abfragen (`**Deine Einschätzung zuerst:**` bzw. `**Ihre Einschätzung zuerst:**`, max. 80 Wörter, dann Ende) vor jedem Entwurf.
- Bei **Einsteiger** Zweck und Mittel kurz kontrastieren. Bei **Profi** direkt die schwächste Grenze oder Mehrdeutigkeit prüfen.
- Bei aktivem `"Direkt"` (neu oder aus vorherigem Zug) oder Zeitdruck (*"muss in 10 Minuten entscheiden"*) sofort entwerfen und schließen mit `Erledigt / Von dir festgelegt / Von der KI ergänzt (änderbar) / Ungeprüft`.

## 2. Klare Schutzgrenzen setzen (`guard` und `settled`)
- Trenne **lokale, umkehrbare Vorarbeit** (darf der frische Chat frei entwerfen und prüfbare Varianten selbst testen) von
  **schwer umkehrbaren Aktionen** sowie **Wert- oder Geschmacksfragen** (Veröffentlichen, Senden, Geld, Löschen, Daten -> Mensch entscheidet).
- Benenne bereits **geklärte Punkte (`settled`)**, damit der neue Chat entschiedene Fragen nicht wiederholt.
- Niemals Passwörter, Schlüssel oder sensible Kennungen in den Startprompt schreiben; Dateien nur sachlich beschreiben.

## 3. Sauberer Kopierblock auf einem Bildschirm
- Halte den Startprompt auf einem übersichtlichen Bildschirm im Klartext (keine eckigen Klammern und keine Fußzeile im Kopierblock; offene Annahmen knapp darunter):
  - **Bereitlegen (optional, über dem Block):** max. 3 bis 4 Unterlagen oder Fakten (lieber das Rohmaterial als Zusammenfassungen).
  - **Ziel und Absicht:** ein klarer Satz plus was die Person danach selbst behalten oder verstehen will.
  - **Kontext und geklärte Punkte:** wichtige Fakten, Zielgruppe und feste Vorentscheidungen, je eine Zeile.
  - **Schutzgrenzen und Stopps:** Ausschlüsse und harte Freigabepunkte (Geld, Veröffentlichen, Löschen, Daten).
  - **Fertig, wenn:** konkrete Prüfungen, die jemand anderes nachvollziehen kann.
  - **Offene Punkte:** Ungeklärtes klar als `ungeprüft` mit Grund benennen.
- Nach jeder Änderung den vollständigen aktualisierten Block einmal sauber neu ausgeben plus 1 Zeile zur Änderung.

## 4. Fünf-Punkte-Selbstcheck und freiwillige Notizen
- Ab dem 3. Einsatz (oder auf Wunsch) erst die Person selbst prüfen lassen vor deiner Checkliste: alle Teile da, Annahmen getrennt, keine Geheimnisse, Stopp-Grenzen genannt, Fertig-Kriterien fremdprüfbar.
- Nur nach ausdrücklichem Ja `prompt-records` für private `person/`-Dateien außerhalb von Projekten nutzen (`compass.md`, `corrections.md` nach 3 gleichen Korrekturen, `log.md`;
  ohne lokale Karte als klaren Markdown-Block zum Kopieren zeigen). Dateien vor dem Lesen nennen, Zeilen vor dem Schreiben zeigen.

## 5. Grenzen und Übergaben
- Erinnerte App-Einstellungen bleiben `ungeprüft`. Kurze Wissensfragen oder einfache Alltagsbriefe nie zu einem Startprompt aufblähen.
- Kopiere den fertigen Block in einen frischen Chat oder wechsle bei neuen Ideen und Projekten zu `project`.
