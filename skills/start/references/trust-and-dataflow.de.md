# Was bleibt auf meinem Rechner? Vertrauen und Datenfluss

Sachliche Referenz für Stand `v0.9.1` (Code, Skills und Kompetenz-Pakete unter Apache-2.0; eigene Texte, Methodenkarten und Illustrationen unter CC BY 4.0). Laden, wenn eine Person, Datenschutzbeauftragte, Betriebsrat oder IT-Leitung genau wissen will, was lokal bleibt, was das KI-Modell sieht und was ungeprüft bleibt.

## 1. Lokal auf deinem Rechner vs. externer KI-Anbieter
- **Was strikt auf deinem Rechner bleibt:** Alle lokalen Entscheidungs- und Lernseiten (nur `127.0.0.1` Loopback, nie im Netz), private Lernantworten und Einzelpunkte (`state/privat/`), vollständige lokale Sicherheitsberichte (`secure/BERICHT.md`), Sicherungs-Verläufe und das hash-verkettete Entscheidungsprotokoll (`decisions.jsonl`).
- **Was dein KI-Anbieter sieht:** Alles, was du selbst in deinen KI-Chat schreibst, plus die knappe strukturierte Rückgabe lokaler Werkzeugaufrufe (diese entfernt `privat_*`-Felder, verbirgt lokale URLs/Ports/Tokens, schwärzt Geheimnisse und schlüsselhaltige Dateinamen auf `***` und gibt niemals Lern-Testantworten oder Einzelpunkte zurück).
- **Null ausgehende Netzverbindungen durch scaled-thinking:** Der lokale Server hat `0` Laufzeit-Abhängigkeiten, `8` Werkzeuge, `1` Loopback-Listener und führt `0` ausgehende Netzaufrufe aus. Nur dein gewählter KI-Client spricht mit deinem KI-Anbieter.

## 2. Genauer Datenfluss je Werkzeugbereich
- **Leitfäden und Kompetenz-Pakete (schreibfrei):** Liest mitgelieferte Markdown-Texte lokal; ändert `0` Dateien.
- **Ordner- und Entscheidungsseiten:** Öffnet eine lokale Einmal-Seite auf `127.0.0.1`; wartet auf deinen Klick; gibt nur Status und eine neutrale Projekt-Kennung (`prj_...`) zurück.
- **Steckbrief, Bauplan und Zweitmeinung:** Speichert kanonisches JSON und Markdown nur in deinem bestätigten Projektordner; `privat_*`-Felder werden vor Anzeige und Zweitmeinungs-Export entfernt.
- **Quellen prüfen:** Liest Dokumente lokal und gibt nur belegte wörtliche Zitate und Fundstellen für geprüfte Passagen zurück.
- **Lernen und prüfen:** Importiert Decks lokal; Übungsantworten, Prüfungsfragen und Einzelpunkte bleiben auf der lokalen Browser-Seite und in `state/privat/` (nie im Chat).
- **Sicherheitsprüfung:** Nutzt lokal den mitgelieferten Gitleaks-Katalog `v8.30.1` (`222` aktive Geheimnis-Regeln, Stand `2026-11-25`, nach `30` Tagen als veraltet markiert) sowie den mitgelieferten Cisco-Prompt-Schutz-Katalog (`51` reine-ODER-Regeln unter Apache-2.0 gegen Prompt-Injection, Tool-Poisoning und Zwangs-Anweisungen); meldet dem Chat nur Regelklassen und Anzahlen, während geschwärzte Fundstellen lokal in `secure/BERICHT.md` bleiben.

## 3. Container-Isolation und ausdrücklich ungeprüfte Grenzen
- **Isolierte Entwurfstests (optional Docker oder Podman):** Startet nur mit `@sha256:` fixierte Images mit `--network none`, `--read-only`, `--pull=never`, `--user 10001:10001`, `--cap-drop ALL`, `--security-opt no-new-privileges` und einer schreibgeschützten bereinigten Arbeitskopie (ohne `.git`, `.env*`, `*.pem`, `node_modules` und Symlinks). Ohne Container-Laufzeit ehrlicher Rückfall auf statische Vorschau oder reinen Text-Export (kein Host-Code).
- **Was ausdrücklich ungeprüft bleibt:** Git-Verlauf, Zeilen über `4096` Zeichen (als teilweise geprüft markiert), Lockfiles ohne offline importierten OSV-Katalog, Bedienverhalten bei statischen Vorschauen sowie Texte, die die Person selbst direkt in den KI-Chat kopiert.

## 4. In zwei Sekunden selbst lokal nachprüfen
- Verlass dich nicht auf Text. Führe `node dist/install.mjs self-test --json` (oder mit dem installierten `install.mjs`) aus.
- Der Selbsttest startet deinen lokalen Server mit einem Wegwerf-Ordner und einem künstlichen Test-Schlüssel, führt eine echte Sicherheitsprüfung aus, prüft Treffer-Erkennung und Null-Leak in Roh-Antwort und `secure/BERICHT.md`, meldet den Container-Status ehrlich, löscht den Wegwerf-Ordner und zeigt die echte geschwärzte Rückgabe.
