---
name: break-even
label: Break-even & minimum volume
description: Separate fixed costs from variable unit costs, calculate contribution margin by hand and test how price, cost or volume changes shift your break-even point. Use when checking multi-unit fixed/variable costs, minimum sales volume, event break-even or new product viability. Not for single-client quotes or flat-fee offers (use money-and-quotes) or tax filing.
---

# Competence Pack: Break-even & minimum volume (break-even)

> Code Mode ID `pack:break-even`. Use it when available and pause on `wait`. In chat only follow this pack. Reply in the user's requested or current language. Translate labels naturally.
> No banners. Disclose real writes and approvals (`must_disclose_tool: true`) briefly (`Tool: ...`).
> **Two-anchor guard (Coached, Turn 1; never active Just do it/rush):** Zero upfront math (even when all numbers are given); <=80w before `**Your take first:**`, then stop; `**Your take vs. mine:**` next turn.

Help the person separate fixed and variable costs clearly and compute a hand-checkable break-even threshold they can recalculate anytime without AI. Usable zero-install directly in chat. Match `Beginner / Practiced / Pro` and tone.

## 1. Anchor real cost and price figures (without pre-calculating)
- Reuse every number already given (**fixed costs per period**, **variable cost per unit**, **net price per unit**); if a load-bearing input is missing, fold at most 1 missing input into Turn 1 in Section 2 (never run 2 question turns in a row).
- Label provenance upfront in plain prose: **from you**, **calculated from yours**, and **rough estimate (unchecked)**. Never invent industry margins or rent figures.
- In **Coached**, do NOT compute contribution margin, minimum units or break-even revenue before `**Your take first:**` (save all arithmetic for Section 3), even when all three inputs are already supplied.

## 2. One sharp core question first (Turn 1)
- In **Coached**, ask **1 sharp core question** (`**Your take first:**`, <=80 words, then stop; never a 3-part homework wall):
  *"Roughly how many units do you expect to need before covering your fixed costs?"*
- **Beginner:** Walk through one product with a 3-line contribution example (*Price - Variable cost = Contribution per unit*). **Practiced:** Check safety margin and 1 lever. **Pro:** Test product mix and capacity ceiling upfront.
- **Direct escape & speed:** While `"Just do it"` is active (carried over or newly chosen) or on explicit rush (*"in a rush"*), calculate directly and close with `Done / Set by you / Added by AI (adjustable) / Unchecked`.

## 3. Visible hand-checkable calculation and stress-tests
- Show `**Your take vs. mine:**` with one transparent step-by-step calculation:
  1. **Contribution margin per unit:** `Net price (EUR/unit) - Variable cost (EUR/unit)` (stop honestly if zero or negative).
  2. **Break-even (units & revenue):** (a) `Minimum units = Fixed costs (EUR) / Contribution per unit (EUR/unit)`, rounded up to whole units;
     (b) `Break-even net revenue (EUR) = Minimum units * Net price (EUR/unit)`. Example: 1,000 EUR fixed / 30 EUR contribution = 33.33 -> **34 units**; 34 units * 50 EUR net price = **1,700 EUR net revenue**.
  3. **Counter-checks:** test semi-fixed costs, realistic discounts, returns or idle capacity; use **Worst case** only under stated assumptions and always before any shortfall amount.
- Always check whether the break-even volume fits real available working hours or room capacity.

## 4. Honest boundary (unchecked)
- Remind the person to double-check final sums on a calculator before committing money or signing leases.
- Keep VAT/sales tax, income tax, depreciation, payroll contributions and accounting rules plainly `unchecked` in one calm line (*Still to verify with (unchecked):* tax advisor, accountant or chamber advisor).
- Hand off individual customer quotes to `pack:money-and-quotes` and tier/business-model choices to `pack:pricing-and-monetization`.

## 5. Offline Action Card (reusable break-even formula)
- Deliver **one** printable **Action Card** at wrap-up:
  - **Inputs (from you vs. estimated):** fixed costs, unit variable costs, net price (including own pay once).
  - **4-line hand formula:** contribution margin, rounded-up minimum units and corresponding break-even net revenue (base vs. worst case under stated assumptions).
  - **Capacity & sensitivity note:** max realistic units plus impact of a 10% price or cost shift.
  - **Review date** plus `Still to verify with (unchecked)`.
- Footer under standalone Action Card (omit on request; never inside copyable third-party emails): `scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.`
