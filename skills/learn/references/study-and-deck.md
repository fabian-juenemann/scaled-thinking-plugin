# Chat Study Coaching and Local Deck Template

Load when coaching an exam or topic in chat (spaced schedule and hint ladder) or when preparing a structured JSON deck for local import.

## Chat study loop (no local files needed)

1. **Lock the real exam scope first:** Ask for or accept the learner's slides, syllabus or stated topic list before quizzing so zero time is wasted on off-syllabus trivia.
2. **Short warm-up check before giving material:** Ask 3 brief diagnostic questions from memory ("I do not know" is a fine answer). Do not show answers before the person tries.
3. **Honest guess vs. recall calibration:** Treat a self-reported or lucky guess as *guessed -- recheck in 2 days*, never as full mastery. Never state unverified calendar weekdays or facts.
4. **Spaced review schedule & Hint Ladder:** Plan at least 3 widening review dates before the exam (e.g., Day 2, Day 6, Day 12, Day 20). Climb the Hint Ladder one rung at a time unless the person switches to **Just do it** (labelled *aided practice, not test evidence*).
5. **Gap Checklist close (the `learn` Action Card):** Close with one compact printable Gap Checklist built strictly from missed or guessed items in scope, plus 1 two-sentence explanation in the learner's own words.

## Three domain levels for study questions

- **Beginner:** Concrete everyday example or quick prediction, then explain once in plain words.
- **Practised:** Distinguish two easily confused terms or solve a fresh short case first, using hints only when needed.
- **Pro:** Spot the flaw in a plausible but wrong statement and explain why it fails.

## Study Method Card

Keep and reuse without AI before any test or new topic:
1. **Test before reading:** Try answering three questions cold before opening notes.
2. **Recall before peeking:** Write or say your answer before flipping the card.
3. **Space reviews wider:** Revisit on growing gaps (for example days 2, 6, 13, 19) instead of cramming once.
4. **Separate practice from proof:** Feeling familiar during practice is not evidence; check with unseen questions days later.

## Minimal valid deck JSON

Wrap this object inside `payload.data` when importing an inline deck. Supported formats: `short_exact` (`answer.accepted`, use only for 1 to 3 word exact terms), `single_choice` / `multiple_choice` (`options` + `answer.correct`), and `number` (`answer.value` + `answer.tolerance`). Pair two `review: "checked"` items sharing `parallel_group` with distinct wording that test the **same recall skill**.

```json
{
  "schema_version": 1,
  "topic": { "id": "demo-cell", "title": "Cell Biology Basics", "language": "en" },
  "cards": [
    { "front": "What separates a cell from its surroundings and controls what enters or leaves?", "back": "Cell membrane" }
  ],
  "items": [
    {
      "id": "q1a",
      "concept_id": "c1",
      "parallel_group": "g1",
      "format": "short_exact",
      "prompt": "Which cell structure acts as the selective outer barrier?",
      "answer": { "accepted": ["Cell membrane", "Plasma membrane"] },
      "review": "checked"
    },
    {
      "id": "q1b",
      "concept_id": "c1",
      "parallel_group": "g1",
      "format": "short_exact",
      "prompt": "Name the boundary that separates the inside of a cell from its surroundings and controls transport.",
      "answer": { "accepted": ["Cell membrane", "Plasma membrane"] },
      "review": "checked"
    }
  ]
}
```
