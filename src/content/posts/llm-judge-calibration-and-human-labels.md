---
title: "LLM judge calibration: the two kinds of human labels and where the results go"
description: "An LLM judge is only as trustworthy as its agreement with a person. What the two kinds of human labels are, how a blind comparison with the judge works, what the result is used for, and what was learned when PermitNav's judge turned out lenient."
pubDatetime: 2026-12-06T15:06:55+01:00
tags: [evals, llm, rag, testing]
sourceNotes: [llm-judge-calibration-and-the-two-kinds-of-human-labels]
---

> A judge model is a cheap stand-in for a person, trusted only as far as it has been checked against that person. Two kinds of human labels steer everything: the golden set (what a good answer is, written before answers exist) and calibration labels (grades of real answers, given blind and then compared with the judge). Calibration does not improve answers directly; it decides how far every measurement is believed. Shown with PermitNav's numbers.

## Table of contents

## Overview

In an eval-driven RAG or agent project, hundreds of answers are graded on every change, so a second model does the grading. Nothing in a judge's verdict says whether the verdict is right. The only check is a person's grades on the same answers. This post covers what the human labels are, how the comparison is made, what its result is used for, and what was learned when PermitNav's judge was found lenient. The dataset lifecycle (dev, regression, holdout) is in [Eval-driven development: dev, regression and holdout sets, and the holdout lifecycle](/posts/eval-driven-development-holdout-lifecycle/).

## Key points

- **Human labels are the ground truth; the judge is a stand-in.** "92% correct" from an unchecked judge means "92% satisfied another model".
- **Two kinds of labels, not one.** Golden items label _questions_ before any answer exists. Calibration labels grade the system's _answers_ afterwards.
- **Calibration labels are given blind.** The person grades the answers without seeing the judge's verdict; the two sets of grades are then compared. Labelling the judge's verdicts ("is this right?") anchors the person on the verdict.
- **The result goes into trust, not into the answers.** It picks the judge model and instructions, sets how eval numbers are read, and exposes faults in the judge, the golden reference or the label.
- **A lenient judge still supports comparisons.** Two versions judged the same way can be compared. The absolute "correct" share is an upper bound; the labelled sample is the measure of level.
- **Reasons are worth more than verdicts.** "Partly" shows that the judge disagrees; a one-line reason shows why, and whether it is a borderline call or a real limit.
- **Prefer a plain check where one can do the job:** was the right source retrieved, is the answer kind right, did a placeholder leak. No judge needed.

## Details

### The loop the labels sit in

1. Write questions and expected answers first, before any code.
2. Build the simplest version and measure it.
3. Read the failures and group them by cause.
4. Change one thing, aimed at one group.
5. Measure again, several times (the same question gets different answers on different runs).
6. Keep the change only if it helps and breaks nothing; otherwise drop it and record why.
7. Turn the lesson into a permanent check.

### The two kinds of human labels

|                   | Golden dataset                                           | Calibration labels                                |
| ----------------- | -------------------------------------------------------- | ------------------------------------------------- |
| What is labelled  | Questions                                                | The system's answers                              |
| When              | Before answers exist                                     | After                                             |
| Content           | Expected sources, reference answer, expected answer kind | correct / partly / incorrect, and faithful or not |
| What it tells you | What the system should do                                | Whether the judge can be trusted                  |
| Who uses it       | The judge, as its reference                              | A person, to grade the judge                      |

A model may draft golden items; the human part is the approval (`review: checked`). The judge depends on both kinds: it grades against the golden reference, and its grading is checked against the calibration labels. An error in either misleads it.

### How the comparison works

```text
30 real answers + 12 seeded errors
        │                    │
   person labels        judge grades        (independently)
        │                    │
        └──── compare ───────┘
                 │
   agreement %, confusion table, each disagreement with the judge's reason
```

- `permitnav judge-calibrate` prints agreement (overall, real answers, seeded errors), the breakdown "you → judge", and every disagreement.
- Seeded errors are answers with a known fault planted in them: they test whether the judge notices errors at all.
- Known cases (`evals/judge/known_cases.jsonl`) are answers the judge once got wrong on record. They run on every calibration, and the command fails if the judge misses one.

### Where the result goes

1. **Choosing the judge.** Model and instructions are picked by the agreement figure against a bar (85%).
2. **Reading every eval result.** A lenient judge means judged "correct" is an upper bound and only before/after comparisons are relied on.
3. **Finding faults elsewhere.** Each disagreement has one of three causes:
   - the judge is wrong → fix its instructions or model, or record the limit;
   - the golden reference is wrong → fix the item;
   - the label needs a second look → ask the labeller for a reason.
4. **Guarding the judge.** Cases where it was caught out become known cases.

The effect on the product is indirect: changes are kept or dropped on measured results, so a wrong instrument drops good changes and keeps harmful ones.

### PermitNav, 2026-11-26/27

- After the maintainer relabelled 13 of the 30 answers (8 from correct to partly), agreement was **76%** for the routine judge (Gemini 3.5 Flash-Lite, low effort) and 83–86% for the stronger one (Gemini 3.5 Flash). Bar: 85%.
- Four answers labelled "partly" were called "correct" by every judge tried. The maintainer's reasons showed real faults: the answer said "the sources do not establish this" where the reference states it; "must leave" where the law says "may be revoked"; half the reference left out.
- A rule naming exactly those faults was added to the judge's instructions: 79%, 76%, 79% (routine) and 88%, 83% (stronger). Within run-to-run variation, so not adopted. The judges still passed the job-loss and refused-extension answers. The limit is the models, not the wording.
- An earlier, stricter rule ("every condition, or partly") made the stronger judge over-strict. Also dropped.
- Decision: keep the routine judge, read its "correct" share as lenient, and use the labelled sample when an absolute level matters.

## Gotchas

- **A wrong golden reference makes a correct judge reward wrong answers.** One item's reference was a legal error for weeks; the judge passed answers applying the wrong rule, and a recommendation built on those verdicts had to be retracted. Never change an expectation on judge verdicts alone.
- **Faults the judge cannot see never show in automated numbers.** They are tracked only through human labels.
- **Tuning the judge's instructions until it agrees on the 30 labelled answers is fitting to the test.** Change them only for a reason that holds beyond the sample.
- **Showing the judge's verdict while labelling contaminates the label.** Show it only afterwards, to explain a disagreement.
- **Labels go stale.** Redo the comparison when the judge, its instructions or the kind of answers changes.
- **Small samples:** on 30 answers one changed verdict moves agreement by about 3 points. Repeat runs and compare ranges.
- **Agreement alone hides direction.** Read the breakdown: "partly → correct" seven times is leniency; "correct → partly" would be strictness.

## References

- [Eval-driven development: dev, regression and holdout sets, and the holdout lifecycle](/posts/eval-driven-development-holdout-lifecycle/): dev, regression and holdout sets, and why a holdout is not run on every change
- [RAG and agent evals: golden sets, recall@k, MRR and evaluation layers](/posts/rag-evals-golden-set-and-eval-layers/): golden item anatomy and the eval layers
