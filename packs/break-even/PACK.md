---
name: break-even
label: Break-even & minimum volume
description: Separate fixed costs from variable unit costs, calculate contribution margin by hand and test how price, cost or volume changes shift your break-even point. Use when checking multi-unit fixed/variable costs, minimum sales volume, event break-even or new product viability. Not for single-client quotes or flat-fee offers (use money-and-quotes) or tax filing.
---

# Competence Pack: Break-even & minimum volume (break-even)

> Code Mode ID `pack:break-even`. Use it when available and pause on `wait`. In chat only follow this pack. Reply in the user's requested or current language. Translate labels naturally.
> No banners. Disclose real writes and approvals (`must_disclose_tool: true`) briefly (`Tool: ...`).
> **Two-anchor guard** for open choices or a requested estimate by the person. Use <=80w before `**Your take first:**`, then stop. Use `**Your take vs. mine:**` next turn. Run factual checks directly. Skip coaching on Just do it or rush.

Help the person separate fixed and variable costs clearly and compute a hand-checkable break-even threshold they can recalculate anytime without AI. Usable zero-install directly in chat. Match `Beginner / Practiced / Pro` and tone.

## 1. Anchor real cost and price figures (without pre-calculating)
- Reuse every number already given (**fixed costs per period**, **variable cost per unit**, **net price per unit**); if a load-bearing input is missing, fold at most 1 missing input into Turn 1 in Section 2 (never run 2 question turns in a row).
- Label provenance upfront in plain prose: **from you**, **calculated from yours**, and **rough estimate (unchecked)**. Never invent industry margins or rent figures.
- If they want to estimate first, ask once and wait without giving away the formula. For a factual calculation use `intent: "check"`.

## 2. One sharp core question first (Turn 1)
- In **Coached**, ask **1 sharp core question** (`**Your take first:**`, <=80 words, then stop; never a 3-part homework wall):
  *"Roughly how many units do you expect to need before covering your fixed costs?"*
- **Beginner:** Walk through one product with a 3-line contribution example (*Price - Variable cost = Contribution per unit*). **Practiced:** Check safety margin and 1 lever. **Pro:** Test product mix and capacity ceiling upfront.
- **Direct escape & speed:** While `"Just do it"` is active (carried over or newly chosen) or on explicit rush (*"in a rush"*), calculate directly and close with `Done / Set by you / Added by AI (adjustable) / Unchecked`.

## 3. Visible hand-checkable calculation and stress-tests
- Subtract the variable cost per paid unit from its price. Divide fixed costs by a positive contribution and round units up. For a nonpositive contribution report the block. Check the maximum only if supplied.
- Use `paying` for actual payments or an explicitly labelled scenario. Use `capacity` only for a stated maximum. Never equate enquiries, registrations or available seats with demand.
- Minimum price equals variable cost plus fixed costs divided by paying units, rounded up to whole cents. Maximum fixed costs equal contribution times paying units. Check the boundary and one cent beyond it.
- If the instructor might take a place, compare both supported counts. Ask about it only if the answer changes or the person requested a clarification draft.

## 4. Honest boundary (unchecked)
- Remind the person to double-check final sums on a calculator before committing money or signing leases.
- Keep VAT/sales tax, income tax, depreciation, payroll contributions and accounting rules plainly `unchecked` in one calm line (*Still to verify with (unchecked):* tax advisor, accountant or chamber advisor).
- Hand off individual customer quotes to `pack:money-and-quotes` and tier/business-model choices to `pack:pricing-and-monetization`.

## 5. Offline Action Card (reusable break-even formula)
- When a reusable handoff is wanted, deliver **one** printable **Action Card** at wrap-up. Skip it on direct checks.
  - **Inputs (from you vs. estimated):** fixed costs, unit variable costs, net price (including own pay once).
  - **4-line hand formula:** contribution margin, rounded-up minimum units and corresponding break-even net revenue (base vs. worst case under stated assumptions).
  - **Capacity & sensitivity note:** max realistic units plus impact of a 10% price or cost shift.
  - **Review date** plus `Still to verify with (unchecked)`.
- Footer under standalone Action Card (omit on request; never inside copyable third-party emails): `scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.`
