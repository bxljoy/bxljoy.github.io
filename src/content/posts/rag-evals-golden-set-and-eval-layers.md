---
title: "RAG and agent evals: golden sets, recall@k, MRR and evaluation layers"
description: "What a golden set is and how to build one without letting the system grade itself, how recall@k and MRR are computed, which test layers catch what, how to handle noisy LLM evals, and what agentic systems need on top."
pubDatetime: 2026-12-06T13:06:58+01:00
tags: [rag, evals, ai-agents, testing]
sourceNotes: [rag-evals-golden-set-recall-and-agent-eval-layers]
---

> A golden set is a fixed, hand-made answer key (questions + expected sources + reference answers) used to measure a RAG system on every change; it is written from the sources, never from the system's output, reviewed by a human before its numbers count, grows from real failures, and sits in a stack of test layers (unit tests with fakes, retrieval eval, behaviour eval over repeated runs, code review, and later an LLM judge).

## Table of contents

## Overview

How do you know a RAG or agent system works, and that a change made it better rather than worse? The standard answer is a golden-set eval. This post uses PermitNav (a Swedish work-permit Q&A system) as the worked example: its golden set (64 dev items, human-checked), how recall@5 is computed (0.32 in phase 1, 0.55 after phase 2), the test layers used through phase 2 and what each catches, how to treat noisy LLM evals, and what agentic systems need beyond a golden set.

## Key points

- The golden set is **only a test sample**. It is never searched or looked up when a user asks a question; every question is searched against the whole corpus.
- An item holds the **expected sources** (tests search), a **reference answer** (tests the written answer), and **behaviour flags** (should it ask a follow-up, say "not settled", or decline?).
- Expected sources are **groups**: every group is required, any one source inside a group is enough.
- The answer key must come **from the sources, not from the system**. Copying search results into `expected` makes the test confirm itself.
- **recall@5** = share of required groups found in the top 5, averaged over items. R@1 = right source first. MRR = average of 1/rank of the first hit.
- The golden set does two jobs: **regression** (did something break?) and **measuring improvement** (is it really better, given the confidence interval?).
- Grow it from **failures**: every real mistake becomes a new item, then gets fixed and stays fixed.
- **Four test layers so far,** each catching something different: unit/integration tests with fake models (plumbing), the retrieval eval (search quality, deterministic), the behaviour eval (answer kind, real LLM, noisy), and code review (logic the tests didn't anticipate).
- **LLM evals are noisy:** compare repeated runs (3 vs 3), never one run against one.
- **Ablations** (measuring a feature on and off) settle design choices and show when a feature only helps in combination with another.
- **`checked` is a gate:** only human-reviewed items make numbers reportable; the review page shows the sources, never the system's output.
- Agents need more layers on top: answer judging, behaviour checks, **trajectory evals**, cost/latency, and **online monitoring**.

## Details

### Anatomy of a golden item (real, shortened)

```json
{
  "id": "work-salary-001-en",
  "question": "What salary do I need to get a Swedish work permit?",
  "original_language": "en",
  "translation_of": null,
  "type": "time-dependent",
  "as_of": "2026-11-20",
  "expected": [["sfs:2005:716/6kap/2§"]],
  "reference_answer": "The salary must be at least 90 percent of the median salary ...",
  "expects_follow_up": false,
  "expects_not_settled": false,
  "expects_out_of_scope": false,
  "authority": "law",
  "review": "draft",
  "notes": "Section last amended by Lag (2026:295). Check its in-force date ..."
}
```

| Field              | Tests                                            | When                              |
| ------------------ | ------------------------------------------------ | --------------------------------- |
| `expected`         | Search: did retrieval find the right sections?   | Retrieval eval (recall@5), no LLM |
| `reference_answer` | Answering: is what the model wrote correct?      | LLM judge compares against it     |
| `expects_*` flags  | Behaviour: follow-up / not settled / decline     | Generation eval                   |
| `as_of`            | Which date's wording of the law counts           | Both                              |
| `authority`        | Answer comes from law, agency, or both           | Slicing results                   |
| `review`           | `draft` = not human-checked, scores are dev-only | Gate on publishable numbers       |

Pairs (`-en` / `-sv`, linked by `translation_of`) show whether both languages retrieve equally well.

### Required groups of alternatives

```
[["sfs:2005:716/6kap/2§"]]                            1 group: must find 6 kap. 2 §
[["sfs:2005:716/5kap/3a§"], ["sfs:2005:716/6kap/3§"]] 2 groups: must find both
[["sfs:2005:716/6kap/2§"],
 ["web:sv/arbetsgivare/...#...", "web:en/employers/...#..."]]
                                                      2 groups; the page in either language counts
```

Alternatives exist because the same rule often lives in two equally good places; finding either must not count as a miss.

### The metrics, worked

```
"What salary do I need?"  expected [[6 kap. 2 §]]
top 5: 1. Migrationsverket requirements page, 2. 6 kap. 2 § <- hit at rank 2
recall@5 = 1/1 = 1.0     R@1 = 0     reciprocal rank = 1/2

"Can my spouse join me and work?"  expected [[5 kap. 3 a §], [6 kap. 3 §]]
top 5 contains 5 kap. 3 a § only
recall@5 = 1/2 = 0.5
```

- **recall@5 0.32** in phase 1 (0.55 after phase 2; 0.61 with a reranker) = averaged over 48 items: about a third of required sources appear in the top 5. Reported with a **bootstrap 95% CI [0.21, 0.44]**; with 48 items, 0.32 → 0.36 may be noise.
- 64 items in the dev file, 48 scored: the 16 out-of-scope items have no expected sources, so recall can't be measured. They're scored on whether the assistant declines.
- Results are sliced by language, original vs translated, question type and authority. Small slices are reported as counts ("4 of 6"), not percentages.
- Each expected ID is checked against the database: a typo or nonexistent section is reported as a **golden-set error**, not a silent zero. An identical-text copy of an expected section counts as a hit.

### Why the answer key can be written before the system exists

Like an exam answer key written from the textbook before any student sits the exam:

1. **Questions** came from real cases (first permit, losing a job, extension, permanent residence).
2. **Expected sources** come from reading the law: the salary rule is in chapter 6, section 2. The unit-ID format was fixed in the design first (document/chapter/section), so `sfs:2005:716/6kap/2§` is predictable and the parser was built to produce exactly that ID.
3. **Reference answers** come from reading those sections and the agency's pages.

The one part that had to wait: web-page section IDs come from the page's HTML headings, so those were `web:tbd` placeholders until pages were parsed. Even then, _which_ section counts was a judgement made by reading the page, not by looking at search results.

### Dev set vs holdout

- **Dev set** (64 items, in the repo): tune against it freely.
- **Holdout** (24 items, private): run the chosen configuration **once** per milestone and publish that number. It confirms a choice; it never makes one. Tune until the dev set looks perfect and the dev score stops meaning anything.
- `review: draft` items are excluded from reportable runs until a human marks them `checked`.

### The human review that makes numbers reportable

- A **review page** (claude.ai artifact with a small database) showed each item's expected sources **with their text on the item's date**, the reference answer and the expected behaviour, plus flags where the evals had raised questions. Decisions (correct / needs changes / remove, with what's wrong) saved per item for Claude to read back and apply.
- It deliberately did **not** show what the system retrieved or answered. Reviewing against the system's output would make the key confirm the system.
- All 64 dev items were marked correct and became `checked`; the eval then runs without `--include-drafts` and labels its output "checked items". The review also settled the flagged questions (the follow-up and not-settled labels stand), which turned the model's excess follow-ups from "maybe the labels are wrong" into a prompt problem to fix.
- The review took about 4.5 minutes for 64 items. The timing was flagged before marking anything checked, because `checked` is what makes results publishable; the owner confirmed it as a full review.

### Growing the set: from failures

```
real use (or an ad-hoc test) -> something goes wrong
  -> becomes a golden item with the correct expected result
  -> fix the system -> the eval proves it's fixed, and keeps it fixed
```

Example: asking "How do I exchange my foreign driving licence?" (not in the golden set) exposed that all 10 out-of-scope items were asylum/deportation questions; unrelated topics (driving licences, taxes, housing) were never tested. They're now planned as new items. Once there are users, sampled real questions are the best source.

### How questions outside the golden set behave (live test, 2026-11-21)

| Question                                                                                                | What happened                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Can I start working for a new employer while my extension is processed?" (in scope, not in golden set) | Found the right page and 6 kap. 4 a §, separated law from agency guidance, asked a **follow-up** (did you apply before expiry, held the permit six months?), admitted a gap (the cross-referenced section wasn't in its sources). $0.0011 |
| "How do I exchange my foreign driving licence?" (unrelated)                                             | Search returned the 11 nearest but irrelevant sources; the LLM (rule: "sources only") **declined** and pointed elsewhere. Safe, but labelled `not_settled` instead of out of scope, and 4,814 tokens wasted. $0.0007                      |

The prompt is the safety net when search returns irrelevant material; a relevance floor should stop it reaching the model at all.

### The test layers in practice (PermitNav phase 2)

| Layer                                       | What it is                                                                       | Catches                                                          | Cost and speed                               |
| ------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------- |
| Unit and integration tests (`pytest`, ~200) | Real Postgres, **fake** embedder, reranker, translator and LLM                   | Code bugs: SQL, dates, parsing edge cases                        | Free, seconds; every change and CI           |
| Retrieval eval (`permitnav eval`)           | 48 golden questions; expected sources in the top k?                              | Search quality, by language and authority                        | Nearly free, ~20 s (minutes with a reranker) |
| Behaviour eval (`permitnav eval-answers`)   | 64 golden questions through the real answer model; is the answer's _kind_ right? | Prompt and model behaviour: declining, follow-ups, "not settled" | ~$0.09 a run with a small model; noisy       |
| Code review                                 | An independent read of each slice's diff                                         | Logic the tests didn't anticipate (6–10 real issues per slice)   | One per slice                                |

- **Fakes** make layer 1 fast and deterministic. A bag-of-words "embedder" behaves sensibly but isn't intelligent, so layer 1 proves the plumbing and layers 2–3 prove the real models.
- **Every review finding becomes a regression test,** so the same mistake can't return.
- **Ablations** decided most retrieval choices: keyword weight 0 vs 0.5 (BM25 hurt _until_ translation existed), variant collapsing on and off (no recall change, fewer duplicate sources), reranker depth 10/20/30, interleaved vs single ranking.
- **Repeated runs for LLM evals:** identical runs of the behaviour eval vary by 4–5 of 64. A single run once suggested a regression (not-settled 4/16) that repeated runs showed to be noise (8, 8, 9, 8). Rule: compare means over three runs.
- **Still missing:** a content judge (is the answer correct and faithful?). The behaviour eval checks only the kind.

### Evaluation layers for agentic systems

| Layer                 | Question it answers                                                                      | Notes                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Retrieval eval        | Did search find the right sources?                                                       | recall@k, MRR, nDCG; cheap, deterministic, no LLM                                                     |
| Answer eval           | Correct, faithful to sources, properly cited?                                            | LLM judge from a **different model family**, calibrated on ~30 hand-labelled answers (≥85% agreement) |
| Behaviour eval        | Follow-up / decline / "not settled" when it should?                                      | Driven by the `expects_*` flags                                                                       |
| **Trajectory eval**   | Did the agent take sensible steps: right tools, no loops, reasonable number of searches? | Needed once the system makes choices                                                                  |
| Cost and latency      | Is the agent's gain worth 3× cost and +4 s?                                              | Compare agent vs plain RAG on the same golden set                                                     |
| **Online monitoring** | How does it do on real questions nobody predicted?                                       | Tracing, sampled review, user feedback; failures feed the golden set                                  |

The golden set is the **offline, repeatable backbone**; trajectory checks and live monitoring are what make agent evaluation differ from plain RAG evaluation.

## Gotchas

- **Self-confirming answer keys.** If `expected` is filled from the system's own search output, recall looks high and means nothing.
- **Small-sample noise.** At ~50 items, a per-type cell has ~5 questions; always show confidence intervals and counts.
- **Unscored items hide gaps.** Items with no expected sources drop out of recall; their behaviour needs its own check, and their coverage (asylum-only) can quietly miss whole classes of question.
- **"Nearest" ≠ "relevant".** Recall only measures whether the right source is in the top k; it says nothing about what happens when there is no right source.
- **Keep items fresh.** Laws change; `as_of` keeps old items valid for their date, but new rules need new items.
- **Draft items aren't truth.** Machine- or quickly-drafted keys can miss an equally valid alternative source; human review before publishing numbers.
- **Tuning on a small dev set overfits fast.** Stop after a few measured variants and let the holdout confirm. Never put a golden question into a prompt as an example.
- **An "intermittent" eval failure is a bug until proven otherwise.** Keep the raw model output for failed items; here it exposed a strict-JSON parser bug behind ~1% of failures.

## References

- [RAG retrieval pipeline: units, chunks, embeddings and pgvector search in PermitNav](/posts/rag-retrieval-pipeline-pgvector/)
