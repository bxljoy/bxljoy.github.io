---
title: 'When one eval item "regresses": run-to-run noise, reading the answers, and a golden reference that scores the wrong thing'
description: "A worked case of one golden item that seemed to get worse after a retrieval change: how many runs a per-item claim needs, why defects are counted by reading and not by pattern, and how to tell a bad answer from a reference that asks for a fact no source contains."
pubDatetime: 2026-12-06T15:25:42+01:00
tags: [evals, llm, rag, prompt-engineering]
sourceNotes:
  [eval-item-regressions-run-noise-and-references-that-score-the-wrong-thing]
---

> One golden item looked worse after a retrieval change (three runs against three). It was not: the item had always been unstable, the real defect was in every answer and visible only by reading them, and the reference answer asked for a fact no source contained, so the judge was scoring the wrong thing. Fixing the reference, not the prompt, was the change that held. PermitNav, item 202, 2026-12-06.

## Table of contents

## Overview

A per-item verdict that flips after a change is the most tempting evidence in an LLM eval: it is concrete, and it has a story ("the change made this answer worse"). This post is the worked case of one such item in PermitNav, a RAG assistant for Swedish permit law, and what it showed about three things: how many runs a per-item claim needs, why counting defects needs reading and not pattern matching, and how to tell a bad answer from a bad reference. It follows on from [LLM judge calibration: the two kinds of human labels and where the results go](/posts/llm-judge-calibration-and-human-labels/), which covers the judge; this one covers the item.

## Key points

- **Three runs against three is not a regression on one item.** Look up the item's whole history before saying "worse". Here it had been judged correct in 13 of 30 earlier runs, so 0 of 3 was within its normal range.
- **Check the claimed mechanism, not just the verdict.** "The retrieval change made it worse" was checkable: the item had the same thirteen sources before and after. The story was wrong before the statistics were.
- **A judge that wobbles on one defect cannot count that defect.** Answers with the same flaw were judged correct, partly and incorrect. Read the answers and label the defect by hand; use the judge's count as a second reading.
- **A reference that asks for a fact no source states measures the wrong thing.** The system cannot produce it faithfully, so "correct" ends up depending on something else, and the real flaw passes.
- **A reference can name the known wrong answer.** Adding "it is not correct to say X" let the judge separate flawed answers from sound ones (18 of 40 flawed answers judged correct before, 5 and 6 after).
- **A lower score after fixing the reference is the true score.** Record that the item's history is not comparable across the change.
- **Set the bar before the paid run, then keep to it.** Two prompt wordings improved the judged score and were still rejected, because the defect they targeted stayed in half the answers.

## Details

### The item

A person holds a work permit tied to one employer and changes jobs. The question offers two names: "do I apply for a new work permit or for an extension?" The agency's page says "a new application for a work permit". The law (6 kap. 4 a § utlänningslagen) says the permit period may be extended, and that further conditions apply when the application concerns a new employment. These are two names for one application. The answer said "a new work permit, not an extension" in 17 of 18 saved answers. No source says "not an extension".

### Step 1: was it a regression at all?

| Check                                               | Result                                  |
| --------------------------------------------------- | --------------------------------------- |
| Sources shown before and after the retrieval change | The same thirteen, in a different order |
| Judged correct before the change, all saved runs    | 13 of 30                                |
| Judged correct after the change                     | 1 of 9                                  |
| Evidence for the original claim                     | 3 runs against 3                        |

The item had been unstable for as long as it was measured. The claim was withdrawn in the design record with a dated correction.

### Step 2: find the defect by reading

A first count by search pattern ("not an extension") missed the milder forms: "you cannot just extend", "an extension is not the right way", "get in touch with the agency if you are unsure which form". The counts used were made by reading every answer.

Cause, by layer: generation. Both expected sources were in every answer. The question sets up a choice between two names, the page uses one, and the model denies the other. A prompt rule that says "when a page and the law disagree, mention the disagreement" then turns two names into a disagreement to report.

### Step 3: a prompt change, tested against a bar set beforehand

The hypothesis was written before the first paid run, with a rejection rule: the denial appears in at most 2 of 12 answers, or the wording is dropped. Six runs per arm and language, read by hand:

|                                                  | prompt as it is | wording 1 | wording 2 |
| ------------------------------------------------ | --------------- | --------- | --------- |
| denies the extension                             | 10 of 12        | 8 of 12   | 5 of 11   |
| sends the person to the agency to find out which | 9 of 12         | 3 of 12   | 4 of 11   |
| judged correct                                   | 6 of 12         | 8 of 12   | 10 of 12  |

Both wordings missed the bar and were rejected, although "judged correct" rose. The judged score was rising for a side effect (fewer answers sending the person away), not for the targeted defect. A sentence in the prompt did not reliably undo a choice the question itself sets up.

### Step 4: the reference was the fault that could be fixed

The reference answer said the e-service handles this through the extension route. That came from the maintainer's own case. It is true in practice and stated in no source, so a faithful answer cannot contain it. The judge compared answers against a fact they could not have, and gave "correct" to nearly half of the answers that denied the extension.

The revised reference says what the sources support (the page's name, the law's name, same application, same conditions and deadline) and adds: "it is not correct to say that the person applies for a new permit and not for an extension". The practice fact moved to the item's notes.

Checked on 53 saved answers, each labelled by reading and judged again twice:

|                                   | judged correct, old reference | new reference, pass 1 | pass 2 |
| --------------------------------- | ----------------------------- | --------------------- | ------ |
| denies the extension (40 answers) | 18                            | 5                     | 6      |
| does not (13 answers)             | 11                            | 10                    | 10     |

The item's correct rate with the deployed prompt went from 6 of 12 to 0 and 1 of 12. Nothing about the answers changed; the item now measures the defect, so a later prompt or model change has something to be tested against.

### A procedure for "item N got worse"

1. Count the item's verdicts over every saved run, not just the runs of the comparison.
2. Check the mechanism the claim implies (did the sources, the prompt or the model input change for this item?).
3. Read the answers. Name the defect in one sentence and label each answer for it by hand.
4. Ask whether the reference can be met from the sources. If not, the reference is the first thing to fix.
5. Only then form a hypothesis for a change, with a rejection rule, before spending on runs.
6. Validate a revised reference on answers already saved: it should separate hand-labelled flawed answers from sound ones.

## Gotchas

- **Pattern counts of a defect leak.** Models rephrase the same error many ways. A regex gives a lower bound; a read gives the number.
- **A rising "judged correct" can hide a missed target.** Decide which measured thing the change must move, and judge the change on that.
- **Placeholders in a prompt can come back as output.** A wording that used "X" and "Y" produced one answer that was the single word "placeholder". No earlier configuration had done that.
- **The judge's own wobble sets the resolution.** Two judging passes over the same 53 answers agreed on 42. Differences smaller than that between arms mean nothing.
- **Practice is not a source.** A fact known from someone's own case belongs in an item's notes. If it should be in answers, it has to enter the corpus as a document.
- **Calibration samples pin references.** PermitNav has a test requiring the judge's calibration sample to hold the golden set's current reference. Changing a reference means re-reading the hand label against the new text and saying so in the label's note.
- **Language pairs share the fault.** The English and Swedish items are one topic; four items carried this reference and all four were changed together.
- **Cost readings lag.** The provider's balance read straight after a batch missed the last calls; read it again some minutes later before recording a cost.

## References

- [LLM judge calibration: the two kinds of human labels and where the results go](/posts/llm-judge-calibration-and-human-labels/): the judge checked against human labels; "a wrong golden reference makes a correct judge reward wrong answers"
- [Eval-driven development: dev, regression and holdout sets, and the holdout lifecycle](/posts/eval-driven-development-holdout-lifecycle/): dev, regression and holdout sets
- [RAG and agent evals: golden sets, recall@k, MRR and evaluation layers](/posts/rag-evals-golden-set-and-eval-layers/): golden item anatomy
- [Finding long law sections: numbered points as chunks, a clear lead kept through RRF, and a page-to-law query rejected for one wrong answer](/posts/law-section-points-as-chunks-and-rrf-lead/): the retrieval change this item was first thought to be made worse by
