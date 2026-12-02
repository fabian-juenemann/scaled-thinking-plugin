# Start Prompt Worksheets, Self-Check and Optional Records

Load when starting fresh on a larger task, running the use-3+ self-check, explaining a misleading draft, or working with user-approved local records.

## Five cold-start questions

Show these five short fields together as one compact worksheet on a first run. Ask only for missing pieces that would change the draft:

1. **Purpose:** What should this task achieve in one sentence?
2. **Audience:** Who will use or read the result?
3. **Context:** Which existing facts, constraints or files matter?
4. **Hard limits:** What must never happen (money, publishing, deletion, external data sharing, private data)?
5. **Done when:** How could someone other than the builder verify it worked?

## Check, then show (from use 3 or on request)

Once the person has used start prompts before (or asks to practise checking), hand them the draft *before* showing your checklist pass:

1. Ask: *"Check this draft against the five checks first: all parts present, open assumptions noted separately, no secret included, hard stops named, done-when verifiable by someone else. What is missing or weak?"*
2. Respond directly to what they caught, then reveal only the gaps they missed and one sentence on why each missed gap would steer a fresh chat wrong.

## Worked Explain more example

Suppose a draft says: *"Write a clean member onboarding guide for our sports club."*

- **Hidden assumption:** Assumes every volunteer knows who may see member addresses and how sign-ups are approved.
- **Plausible alternative reading:** A fresh assistant might write a friendly welcome brochure for new members instead of an internal checklist for club officers.
- **Concrete failure path:** The fresh chat invents club fees, privacy rules or an online sign-up link that does not exist.
- **Understanding check:** *"Who actually holds this guide in their hand on day one: a new member or a volunteer?"*

## Optional local records (`person/`)

Only with explicit per-read and per-write consent (list each file with one sentence explaining why before reading; show exact lines before writing). Keep strictly outside projects and app state. Without file write access, display the text for the person to save manually and never claim it was saved.

- **`person/compass.md`:** Short dated goals and personal working rules. Keep an `## Earlier` section when revising so old wording is never silently lost.
- **`person/corrections.md`:** One dated line per recurring correction you had to make to an AI draft. After three similar entries, propose one compass rule in the person's own words and add it only on explicit yes.
- **`person/log.md`:** After the person actually used a start prompt in a fresh session, optionally log one line: `YYYY-MM-DD | task | better / same / worse | 1-line note` (and whether they caught gaps themselves).
