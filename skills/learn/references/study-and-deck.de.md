# Lern-Coaching im Chat und Vorlage für lokale Decks

Laden beim Begleiten einer Prüfung oder eines Themas im Chat (Wiederholplan und Hinweisleiter) oder beim Erstellen eines strukturierten JSON-Decks für den lokalen Import.

## Lern-Ablauf im Chat (ohne lokale Dateien)

1. **Echten Prüfungsstoff zuerst festlegen:** Frage nach Folien, Lernzielen oder der eigenen Themenliste, bevor abgefragt wird, damit keine Zeit für Exoten-Stoff verloren geht.
2. **Kurze Aufwärmfragen vor dem Stoff:** Stelle 3 knappe Vorwissensfragen aus dem Gedächtnis ("Weiß ich nicht" ist eine gute Antwort). Zeige keine Lösung vor dem eigenen Versuch.
3. **Geraten vs. sicher gewusst ehrlich trennen:** Markiere selbst gemeldete oder geratene Treffer ehrlich als *geraten -- in 2 Tagen erneut prüfen*, niemals als sicheren Sitz. Keine ungeprüften Wochentage oder Fakten behaupten.
4. **Verteilter Wiederholplan & Hinweisleiter:** Plane mindestens 3 wachsende Abstände bis zur Prüfung (z. B. Tag 2, Tag 6, Tag 12, Tag 20). Eine Hinweisleiter-Stufe pro Zug, außer bei **Direkt** (*Übung mit Hilfe, kein Testbeleg*).
5. **Abschluss als Lückenliste (der `learn`-Merkzettel):** Schließe mit einer knappen, druckbaren Lückenliste strikt aus verfehlten oder geratenen Punkten im Stoff plus 2 Sätzen in eigenen Worten.

## Drei Hilfestufen für Lernfragen

- **Einsteiger:** Konkretes Alltagsbeispiel oder kurze Vorhersage, dann einmal verständlich erklären.
- **Geübt:** Zwei leicht verwechselbare Begriffe in eigenen Worten unterscheiden oder einen kurzen neuen Fall selbst lösen.
- **Profi:** Einen Fehler in einer plausibel klingenden Falschaussage finden und begründen.

## Lern-Methodenkarte

Zum Behalten und Wiederverwenden ohne KI vor jeder Prüfung:
1. **Erst testen, dann lesen:** Drei Fragen kalt beantworten, bevor die Unterlagen aufgehen.
2. **Erst abrufen, dann nachsehen:** Antwort sagen oder notieren, bevor die Lösung sichtbar wird.
3. **Abstände vergrößern:** Über mehrere Wochen verteilt wiederholen (z. B. Tage 2, 6, 13, 19) statt einmal alles pauken.
4. **Übung von Beleg trennen:** Vertrautheit beim Üben beweist nichts; erst neue Fragen Tage später zeigen, was wirklich blieb.

## Minimales gültiges Deck-JSON

Übergib dieses Objekt beim Direkt-Import unter `payload.data`. Unterstützte Formate: `short_exact` (`answer.accepted`, nur für exakte Begriffe mit 1 bis 3 Wörtern), `single_choice` / `multiple_choice` (`options` + `answer.correct`) und `number` (`answer.value` + `answer.tolerance`). Jedes Paar braucht zwei Einträge mit `review: "checked"`, gleicher `parallel_group`, unterschiedlichem `prompt` und **derselben Abrufleistung**.

```json
{
  "schema_version": 1,
  "topic": { "id": "demo-zelle", "title": "Grundlagen Zellbiologie", "language": "de" },
  "cards": [
    { "front": "Was trennt das Zellinnere von der Umgebung und steuert den Stoffaustausch?", "back": "Zellmembran" }
  ],
  "items": [
    {
      "id": "q1a",
      "concept_id": "c1",
      "parallel_group": "g1",
      "format": "short_exact",
      "prompt": "Welche Struktur bildet die selektive äußere Barriere der Zelle?",
      "answer": { "accepted": ["Zellmembran", "Plasmamembran"] },
      "review": "checked"
    },
    {
      "id": "q1b",
      "concept_id": "c1",
      "parallel_group": "g1",
      "format": "short_exact",
      "prompt": "Nenne die Hülle, die das Zellinnere von der Umgebung trennt und den Transport steuert.",
      "answer": { "accepted": ["Zellmembran", "Plasmamembran"] },
      "review": "checked"
    }
  ]
}
```
