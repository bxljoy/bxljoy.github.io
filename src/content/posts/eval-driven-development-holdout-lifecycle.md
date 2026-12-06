---
title: "Eval-driven development: dev, regression and holdout sets, and the holdout lifecycle"
description: "How to keep the data that steers an LLM/RAG system apart from the data that measures it: dev, regression and holdout sets, single-use holdouts, eval layers by cost, and drift checks for dated golden items, with real numbers."
pubDatetime: 2026-12-06T14:18:28+01:00
tags: [evals, rag, llm, testing]
sourceNotes: [eval-driven-development-dev-regression-and-holdout-lifecycle]
---

> "Golden" is a quality label (human-verified); dev, regression and holdout are _uses_ of golden items. Tune on dev, guard with regression, measure a frozen version once on a fresh holdout, then retire the holdout into development data and build a new one. Shown with PermitNav's real numbers.

## Table of contents

## Overview

An LLM/RAG system improves by a loop: run evals, find failures, change prompt/retrieval/config, run again. The danger is that every change is chosen _because_ it scores well on the questions you look at, so those scores drift upwards without the system getting better on new questions. The answer is to separate the data that steers development from the data that measures it, and to treat the measuring data as single-use per system version. This post describes that lifecycle, corrected against how PermitNav actually does it.

## Key points

- **Golden ≠ holdout.** A golden item is a question with human-reviewed expected sources, reference answer and expected answer kind. Any golden item can sit in the dev, regression or holdout set; being reviewed does not make it independent.
- **Dev set: what to improve.** Reused freely; its failures directly drive changes. In PermitNav it also serves as the regression set (rerun after every change) — no separate regression set yet.
- **Holdout: how well the improvements generalise.** Reviewed _before_ the run (fixing wrong labels is fine), run once against a frozen version, never tuned on.
- **Once a holdout's results influence development, it is spent.** It can still be used — as development or regression data — but no longer as an independent measure.
- **Expect the holdout to score lower.** PermitNav phase 2: dev 81–85% judged correct, holdout 61%; retrieval R@5 0.53 vs 0.31. That gap is the honest size of the overfitting, not a failure of the process.
- **The eval needs layers, not one score — and each layer runs where its cost fits:** a free, deterministic retrieval eval gates every PR; a cheap LLM smoke slice runs the whole pipeline after each merge and nightly (answer _shape_: kind, citation, language); the full judged eval (answer _correctness_ and _faithfulness_) runs manually on prompt/model changes. Plus unit tests with fakes.
- **Golden items age: dated items + a drift check.** Each item carries its own `as_of` and is always run with it, so it never turns _wrong_ — but it can stop describing _today's_ rules. A nightly drift check lists items whose expected sources changed since their date; a reviewed fresh copy dated today joins the set, and the old item stays as a test of its own date.
- **"Calibration" is a reserved word here:** in PermitNav it means checking the _judge_ against human labels, not the tuning set. Call the tuning set the dev set.

## Details

### The lifecycle

```text
 golden items (human-reviewed)
        │
   ┌────┴─────────────┐
   ▼                  ▼
 DEV SET           FRESH HOLDOUT ── reviewed, then frozen, untouched
 (tune + regress)        │
   │                     │
   ▼                     │
 change prompt /         │
 retrieval / config      │
   │                     │
   ▼                     │
 rerun dev (3 runs)      │
   │  repeat             │
   ▼                     │
 freeze version ─────────┤
 (model, prompt hash,    ▼
  config, corpus date) RUN ONCE → report next to dev numbers
                         │
                         ▼
                 read failures for general causes (no tuning)
                         │
                         ▼
                 SPENT → becomes development / regression data
                         │
                         ▼
                 build the NEXT fresh holdout
```

### PermitNav's datasets and their roles (2026-11-22)

| Dataset   | Items            | Where                             | Role now                                                          | History                                                                                                                                                                         |
| --------- | ---------------- | --------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dev set   | 64 (EN/SV pairs) | `evals/golden.dev.jsonl` (public) | **Tuning + regression** — reused freely, rerun after every change | All phase 2 choices were tuned on it, so it no longer shows the problems it was tuned on                                                                                        |
| Holdout 1 | 24               | `private/golden.holdout.jsonl`    | **Spent → development + regression data** (private)               | Reviewed, run once (61% correct vs dev 81–85%), diagnosed read-only, then used to measure the rule 6 experiment — i.e. for tuning, not only regression                          |
| Holdout 2 | 22               | `private/golden.holdout2.jsonl`   | **Run once; spent as soon as its failures are acted on**          | Drafted from Migrationsverket's Q&A, human-reviewed, run against frozen commit `71eb06a` (91% correct); all items expect a direct answer, so it measures only the answered path |

- "Dev" or "tuning set", not "calibration set": in PermitNav, calibration is the judge's check against human labels.
- A holdout stays independent **only until its results are acted on**. Once holdout 2's failures drive a change, it is spent too, and the next independent check needs a holdout 3.
- There is no separate regression set yet: the dev set and the spent holdout play that role.

### What a PermitNav golden item actually holds

- `question`, `original_language`, `translation_of` (English/Swedish pairs).
- `expected`: **groups of alternative unit ids** — every group must be found, any id within a group counts (e.g. the Swedish page and its English twin, or a section and an identical repeat). Not citation strings.
- `reference_answer`: the facts, conclusion and caveats a correct answer must carry. There are no separate `required_facts` / `forbidden_claims` fields; the judge compares the answer against the reference, so the reference must be precise ("shall be revoked", not "may be").
- Expected kind via flags: `expects_follow_up`, `expects_not_settled`, `expects_out_of_scope` (none set = answered). A validator keeps flags and `type` consistent.
- `review: draft | checked` — only checked items are reported.

### The four answer kinds, and why kind is scored separately

`answered`, `follow_up`, `not_settled`, `out_of_scope`. A cautious answer can still be wrong: "the rules don't settle this" for a question a general rule _does_ answer is a failure, even if every sentence in it is true.

### The eval layers: what each tests, and where it runs

```text
retrieval eval:  recorded question ─► search ─► top sections ─► vs expected sections   (R@5, MRR)
smoke slice:     real question ─► language ─► translation ─► embedding ─► search ─► answer (LLM)
                                                                    ─► kind? citation? language?
judged eval:     … same full pipeline … ─► answer ─► LLM judge: correct vs reference? faithful to sources?
```

| Layer                          | Tests                                                                                                                         | Where / when                                                                                 | Cost                                                                          | Pass rule                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Unit tests (pytest, fakes)     | Code correctness                                                                                                              | every PR (required)                                                                          | ~0                                                                            | all pass                                                                                             |
| **Retrieval eval (no models)** | Does search _find_ the right sections? No answer generated                                                                    | every PR (required), main, nightly                                                           | free: recorded query embeddings + translations, frozen public corpus snapshot | R@5 ≥ 0.52, MRR ≥ 0.35 (deterministic)                                                               |
| **LLM smoke slice**            | The _whole_ pipeline still behaves: right answer kind, ≥1 citation when answered, reply in the question's language — no judge | after merge to main, nightly, manual; never on PRs (paid API + secret; forks get no secrets) | ~$0.02 / 12 questions                                                         | 12 stable questions; a failure is retried once; ≤1 may fail                                          |
| Behaviour eval                 | Right answer kind on the full dev set                                                                                         | manual                                                                                       | ~$0.10 / 64 items                                                             | compare **3 runs**, not one (noisy)                                                                  |
| **LLM judge**                  | Is the answer _correct_ (vs reference) and _faithful_ (vs cited sources)? Two separate calls                                  | manual, on prompt / model changes, and for holdout runs                                      | ~$0.13 / 48 items                                                             | judge calibrated first: 30 human labels + 12 seeded errors, ≥85% bar, known blind spots written down |

- **Cheap and deterministic gates the merge; paid and slightly noisy confirms afterwards.** The smoke slice runs after the code is on main, so it is an alarm (CI on main turns red), not a gate. Nightly it also catches the model provider changing behaviour with no code change.
- **No CI job checks legal correctness.** That is the judged eval's job, run deliberately; its numbers (dev 81–85%, holdout 1 61%, holdout 2 91%) come from manual runs.
- **The retrieval eval's corpus is a frozen snapshot**, older than the live one: it measures code changes, not data changes. The live corpus gets the same retrieval check in the nightly refresh on the VM, and dated questions (phase 4 history) will need a re-exported snapshot.

"Run the holdout once" means once per frozen version — internally it may still be repeated runs to average out the noise.

### Drift: keeping dated items honest (phase 4)

```text
item written 2026-11-20 ──► always evaluated as_of 2026-11-20  (never wrong by itself)
                │
nightly drift check (sources as of today vs. the item's date)
                │ newer wording in force · page changed · reading corrected · source gone
                ▼
"needs review" ──► alert once per item ──► `golden-drift --draft`: fresh copy, as_of today, draft
                                              │ person checks expected units + reference
                                              ▼
                               add `<id>-YYYYMMDD` to the set; the old item is now historical
```

| Kind          | Meaning                                                             | Action                                             |
| ------------- | ------------------------------------------------------------------- | -------------------------------------------------- |
| newer wording | a wording in force today started after the item's date              | review → fresh copy                                |
| page changed  | Migrationsverket's page reads differently today                     | review → fresh copy                                |
| corrected     | the wording the item was written against was re-read (a parser fix) | review: the reference may rest on a misreading     |
| gone          | nothing applies any more (repealed, page removed)                   | review                                             |
| upcoming      | a dated change after today                                          | information only — the item stays valid until then |

- **Skip items that test a date on purpose** (version-dependent, e.g. "as of 2024"): a newer wording is their point, not drift.
- **Alert once, not nightly:** reported items are remembered (per set of golden files) and saved only _after_ the warning is logged — a lost alert comes back the next night. Drift is a review task, not a failure: its own alert, separate from "refresh failed".
- **An item with a fresh copy stops being followed**, else it nags forever and every `--draft` produces another duplicate.
- **What-if runs:** `--today 2028-02-01` showed 4 dev items about 5 kap. 18 § turning into "needs review" when SFS 2026:1687 takes effect — useful to see what is coming without touching the saved state.
- PermitNav today (2026-11-23): dev set 0 need review, 4 upcoming (2028-01-01); holdout 1 clean; holdout 2: 4 upcoming.

### A worked cycle (PermitNav, 2026-11-22)

1. Holdout 1 (24 items) reviewed: 8 references made more precise, each new fact checked against the corpus; one court ruling noted but not required because rulings are not in the corpus.
2. Run once: holdout far below dev (table above). Faithfulness and answer language held up 100%; retrieval and the answer/not-settled line did not.
3. Read-only diagnosis (counts only): 17 of 20 missed sources were **law sections for situational questions**; the dev set had hidden this because 8 of its 48 items were identifier questions ("what does 6 kap. 2 a § say?") that a named-section lookup answers perfectly. Second cause: over-caution ("not settled" for answerable questions).
4. Holdout 1 → spent; with the owner's agreement used as **private development data**, because the dev set barely showed the over-caution (0–1 cases per run vs 4 of 14 on the holdout) — the dev set had been tuned to its own not-settled line.
5. Holdout 2 drafted (22 items from Migrationsverket's Q&A headings, rephrased as real situations), human-reviewed, frozen. Known skew: all expect a direct answer, and FAQ answers are easy to retrieve — top up with real cases.
6. Fixes tried on dev with throwaway prototypes; negative results recorded so they are not retried blindly:
   - **Law retrieval:** reranker, a statute-style restatement of the question (HyDE), and excluding never-applicable chapters all left situational law recall at ~0.43. Only a strong model _naming_ the sections helped (Sonnet rescued 8 of 19 misses), at ~8× the answer's cost — parked as a cost decision.
   - **Over-caution:** a softer "not settled" rule, measured on dev + the spent holdout (3 runs each, ~$1). Holdout caution barely moved (3–4 per run, was 4); dev questions that really are open got answered as settled 7–9 times per run (was 2–3). Reverted. On inspection the "over-caution" was two topics: one whose sources were never retrieved (the retrieval problem again) and one borderline item.
7. Holdout 2 run once against frozen commit `71eb06a` (report stamped with commit, prompt hashes, models and full config): R@5 0.61, right kind 86–91%, judged correct 91% in each of 3 runs. Easier by construction than holdout 1 (61%) — all items expect a direct answer and the FAQ answers sit in one place — and law-dependent items still score R@5 0.31. Phase 2 closed on these numbers.
8. Lesson: **look at the individual failures before building a general fix.** A diagnosis by counts ("4 of 14 got not settled") can hide that it is 2 topics × 2 languages, each with a different cause; a prompt-wide change then pays everywhere for one case.

## Gotchas

- **A dev set tuned long enough stops showing the problems it was tuned on.** If a failure seen on the holdout barely appears on dev, the dev set cannot measure the fix — bring in fresh or spent-holdout items that exhibit it.
- **A fix for one direction of error usually costs the other.** Loosening "not settled" made genuinely open questions get confident answers. Always measure both directions of a classification change (here: answerable → not settled _and_ not settled → answered).
- **Language pairs double-count.** An English/Swedish pair is one topic, not two independent failures; count topics before calling something a pattern.
- **Composition drives scores.** Easy item types (identifier lookups) inflate averages; split metrics by question type before trusting a headline number. Holdouts should look like real users' questions.
- **Reviewers miss things too.** A draft reference said "may be revoked" where the statute says "ska återkallas"; the review approved it. Check modal verbs against the source text itself.
- **Review pages must show the version in force on the item's date,** not the latest one — a future (2028) wording of a section confused the holdout-2 review.
- **Freezing a version is the weakest step in practice.** Recording settings by hand in a design doc is not enough; every eval report should print the prompt hash, model ids and full retrieval config.
- **Drift checks can miss endings and nag forever.** First version: a repealed section with nothing in its place produced no drift (it only looked for _later_ wordings), and an item stayed "needs review" after its fresh copy was added. Both caught in review — test the "ends", the "after review" and the "alert delivery failed" paths, not just "changed".
- **Small holdouts are wide intervals.** 18 scored items gave R@5 0.31 with a CI of [0.14, 0.50]: the direction is clear, the exact gap is not.
- **Never put golden questions (dev or holdout) into prompts as examples.** It inflates both sets at once.
- **Private data stays private:** holdout items built from real cases live in a git-ignored folder; only aggregate counts go into public docs.

## References

- [RAG and agent evals: golden sets, recall@k, MRR and evaluation layers](/posts/rag-evals-golden-set-and-eval-layers/) — golden item anatomy, recall@k and MRR worked
- [Hybrid retrieval: BM25, RRF fusion, query translation, reranking and a relevance floor in PermitNav](/posts/hybrid-retrieval-bm25-rrf-reranking/) — the retrieval pipeline being evaluated
