---
title: "Finding long law sections: numbered points as chunks, a clear lead kept through RRF, and a page-to-law query rejected for one wrong answer"
description: "Why a law section that lists unrelated grounds in one sentence is found by neither meaning nor keywords, how indexing each numbered point and keeping a clear lead through RRF fixed it, and why a follow-up with better totals was rejected for one wrong answer."
pubDatetime: 2026-12-06T14:42:06+01:00
tags: [rag, hybrid-search, embeddings, evals]
sourceNotes:
  [law-section-points-as-chunks-rrf-lead-rule-and-a-rejected-page-to-law-query]
---

> A law section that lists unrelated grounds in one sentence is found by neither meaning nor words. Indexing each numbered point as its own chunk, and keeping a clear lead by meaning through RRF, found 10 more expected sources out of 224 and lost none. A follow-up that used the pages found as a second query into the law fixed three of four remaining wordings and was rejected, because it turned one right answer into a confident wrong one in three of three runs. PermitNav, 2026-12-05/06.

## Table of contents

## Overview

PermitNav answers questions about Swedish permit law from law sections and agency pages. Its long central provisions were the systematic retrieval miss since phase 2: a reranker, a restated question, section naming by a model, a second search and plain-language descriptions had all failed to find them. This note covers the change that worked, why it needed two parts, and a second idea that scored better in totals and was still rejected. It builds on [RAG retrieval pipeline: units, chunks, embeddings and pgvector search](/posts/rag-retrieval-pipeline-pgvector/) (units and chunks) and [Hybrid retrieval: BM25, RRF fusion, query translation, reranking and a relevance floor](/posts/hybrid-retrieval-bm25-rrf-reranking/) (the search pipeline).

## Key points

- **A section that lists many unrelated things has an embedding that matches none of them well.** One point of it, under the section's heading, can rank first.
- **Leave the lead-in sentence out of a point's chunk.** The sentence that introduces a list says what all points share, which is exactly what makes the whole section a weak match.
- **Index the point, hand on the section.** Points are only a way to be found. Citations, metrics and the model's context still use the whole section.
- **RRF flattens a lead.** A section ranked first by meaning and missed by keywords loses to any section that both rankings place in their first thirty. Points alone were not enough; a small rule that keeps a clear lead was the second half.
- **Measure each part alone and together.** Points alone gained 8 and lost 2; the lead rule alone gained 3; together they gained 10 and lost none.
- **Totals do not show a harmful retrieval change.** The rejected follow-up had more expected sources in the top eight and unchanged dev totals. One item, read by hand, rejected it.
- **A nearest neighbour that states a requirement is the dangerous kind of wrong source.** The model applies it with confidence.

## Details

### The miss, measured before any change

Question: "Jag har blivit uppsagd. Hur lång tid har jag på mig att hitta ett nytt jobb?" (I have been given notice. How long do I have to find a new job?) The rule is in 7 kap. 3 § utlänningslagen: a permit may be revoked when the employment has ended, unless the person has a new job within three months.

The section is one chunk of 1,293 characters. In one sentence it lists work without a permit, a job that ended, sabotage and espionage, terrorism, and a family tie that ended.

| What is ranked, among law sections, for four wordings | By meaning             |
| ----------------------------------------------------- | ---------------------- |
| The whole section                                     | 17th, 19th, 66th, 77th |
| Its second point with the lead-in sentence            | 6th to 56th            |
| Its second point alone, under the section's heading   | 1st, 1st, 1st, 2nd     |

By words the section was 38th to 93rd: the question says "uppsagd" and "jobb", the law says "anställningen upphört" and "anställning".

### Part 1: points as chunks

- Each numbered point of a law wording with at least two points becomes a chunk of kind `point`, under the section's heading, with its lettered or dashed sub-points, without the lead-in.
- 326 of 1,468 law wordings have points; 1,353 point chunks locally (1,360 in production), on top of the section chunks.
- Both law rankings (vector and BM25) read points beside whole sections. The best chunk speaks for its section.
- What goes to the answer model is always the section. For a long section it is the piece that holds the point.
- A lookup of sections the question names reads whole sections only.
- Pages get no points: a page's numbered list is steps to follow, not separate rules.

### Part 2: a clear lead by meaning is kept

RRF adds `1 / (60 + rank)` per ranking. A section first by meaning and absent from the keyword ranking scores 1/61 and loses to sections that appear in both lists around rank 30. So even as first by meaning, the point did not reach the eight sources.

The rule: when the first law section by meaning leads the second by at least 0.02 cosine, it is kept within the law's first two after fusion. It applies to law only, hybrid search only, and the first search only.

### Retrieval result

Expected source groups in the top eight, over 154 questions and 224 groups:

|                       | in top 8 | gained | lost  | short job-loss question |
| --------------------- | -------- | ------ | ----- | ----------------------- |
| as deployed           | 101      |        |       | not found               |
| points only           | 107      | 8      | 2     | not found               |
| lead rule only        | 104      | 3      | 0     | not found               |
| points, lead 0.015    | 111      | 10     | 0     | 4th source              |
| **points, lead 0.02** | **111**  | **10** | **0** | **4th source**          |
| points, lead 0.025    | 110      | 10     | 1     | 4th source              |

The ten gained are the long central provisions (7 kap. 3 §, 6 kap. 2 §, 6 kap. 4 a §, 5 kap. 18 §, 6 c kap. 6 §), not a scatter. The lead rule changes the sources of 15 of 154 questions; the section it brings up is an expected one in 6.

Tried and dropped:

| Variant                                  | Result                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| Points with their lead-in                | +1 only                                                                    |
| Points and ordinary paragraphs as chunks | 102, four lost: short paragraphs of the wrong sections crowd in            |
| Points in the meaning ranking only       | 103                                                                        |
| The lead rule without a threshold        | 112, but loses the item CI requires, and moves a section in most questions |

Answers (three paid runs per arm): totals did not move. Read per item, the job-loss answer now gives the three months as the law's rule in all runs. On probes outside the golden sets the section became a source in 6 of 6 runs for three of five wordings. In production the nightly gate went from R@5 0.5764 to 0.6181.

### The follow-up that was rejected: pages as a second query into the law

Two wordings still missed ("how long can I stay in Sweden to look for a new job", "is the three-month period written in the law?"). The agency page that states the three months was the first source for every wording, and ranking the law by nearness to that page section's stored vector put 7 kap. 3 § first for all of them. The page says the rule in the words people ask in.

The rule tried: use each of the first pages found as a second query into the law (stored vectors, no model call). When the first two pages have the same nearest law section, keep it within the law's first three.

|                           | acts on      | adds an expected section | expected groups in top 8 | gained / lost |
| ------------------------- | ------------ | ------------------------ | ------------------------ | ------------- |
| as deployed               |              |                          | 111                      |               |
| first page alone          | 98 questions | 9                        | 115                      | +8 / −4       |
| **first two pages agree** | **16**       | **3**                    | **114**                  | **+3 / −0**   |
| first three agree         |              |                          | 112                      | +1 / −0       |

It did what it was built for. Deployed answers to "written in the law?" said the sources did not show it; with the rule all six opened with "The three-month period is in the law".

What rejected it: "I rent a one-room flat. Is that a problem?", asked for the family of a work-permit holder.

- Deployed: correct in three of three ("Not by itself").
- With the rule: incorrect in three of three ("Probably yes: a home of sufficient size and standard").
- The two pages agreed on a maintenance provision for another permit type, and the sources that follow from it brought in a housing requirement that does not apply to this family. The right section was 30th from those pages: it is one sentence, and the neighbour that spells out a requirement is the better match.

Reading: a page finds the law when the law has a provision that says what the page says. When the provision that applies is terse and a neighbour is explicit, the page finds the neighbour. Sixteen changed questions gave one clear harm and one clear gain. One confident wrong answer costs more than "it is also in the law" gains.

## Gotchas

- **A point of a long section can be handed on as the wrong piece.** Looking the piece up by the whole point failed when sub-points ran into the next piece. Use the point's first paragraph.
- **A point's score runs higher than its section's.** A relevance floor calibrated on sections has to be checked again. Here no further out-of-scope question passed it.
- **Sub-items set off with a dash belong to their point.** The first build cut a point mid-sentence.
- **Measure a lead on the same vector the ranking used.** With a translated query vector the hit's score was on another scale; the rule stays out of that ranking.
- **A threshold chosen on the sets it is scored on is fitted.** 0.015 to 0.025 differ by one group, so it is not a knife's edge, but ten groups are 4% of 224.
- **A narrower condition found after seeing the results is not evidence.** "Only when the nearest law chunk is a point" would have avoided the harm, but it was chosen on five cases after the fact. It needs questions written before looking.
- **The risk named beforehand was the item's twin.** The Swedish version was named as the risk and was fine; the English version failed. Write rejection conditions for the kind of harm, not for one item id.
- **The eval corpus must contain what production runs.** CI's corpus had no points at first, so its gates exercised only the lead rule until a new snapshot was published.
- **Points are built by the indexing job.** Production had only the lead rule until the nightly refresh ran; the first build took 23 minutes for the embeddings.

## References

- [RAG retrieval pipeline: units, chunks, embeddings and pgvector search in PermitNav](/posts/rag-retrieval-pipeline-pgvector/): units, chunks and the two chunking strategies this adds to
- [Hybrid retrieval: BM25, RRF fusion, query translation, reranking and a relevance floor in PermitNav](/posts/hybrid-retrieval-bm25-rrf-reranking/): the pipeline, RRF and the relevance floor
- [Eval-driven development: dev, regression and holdout sets, and the holdout lifecycle](/posts/eval-driven-development-holdout-lifecycle/): the hypothesis before the paid run, and why the holdout was not touched
- [RAG and agent evals: golden sets, recall@k, MRR and evaluation layers](/posts/rag-evals-golden-set-and-eval-layers/): the golden sets and metrics used here
