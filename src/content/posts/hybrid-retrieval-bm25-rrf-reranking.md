---
title: "Hybrid retrieval: BM25, RRF fusion, query translation, reranking and a relevance floor in PermitNav"
description: "How a single vector lookup grew into a hybrid retrieval pipeline (named-section lookup, vector + BM25 fused with RRF, translated keyword queries, a cross-encoder reranker, interleaving and a relevance floor), and what each step bought on the golden set."
pubDatetime: 2026-12-06T13:19:29+01:00
tags: [rag, hybrid-search, reranking, embeddings]
sourceNotes: [hybrid-retrieval-bm25-rrf-translation-and-reranking]
---

> How PermitNav's search grew from one vector lookup into a pipeline (named-section lookup, vector + BM25 fused with RRF per source group, translated keyword queries, an optional cross-encoder reranker, variant collapsing, interleaving and a cosine relevance floor), what each step bought on the golden set, and why.

## Table of contents

## Overview

Phase 1 search embedded the question and took the nearest sections (R@5 0.32). Phase 2 kept the same data model (units, dated versions, chunks; see [RAG retrieval pipeline: units, chunks, embeddings and pgvector search](/posts/rag-retrieval-pipeline-pgvector/)) and rebuilt the ranking around it, measuring every step on the golden set. The result on the checked dev set: R@5 0.55 by default, 0.61 with the reranker; law items 0.29 → 0.69, agency items 0.25 → 0.38 (0.75 with the reranker). The lessons generalise to any RAG over a non-English corpus with mixed source types.

## Key points

- **Hybrid search** = vector search (meaning) + BM25 keyword search (exact words), merged with **Reciprocal Rank Fusion**. On its own, BM25 hurt English questions, because their words never occur in the Swedish law. It only paid off once English questions were **translated to Swedish for keyword search**.
- **Named-section lookup** gave the biggest single jump: embeddings handle "6 kap. 2 a §" badly, so a question that names a section gets it placed first (identifier items 0.12 → 1.00).
- **Interleave source groups; don't rank them together.** Law and Migrationsverket pages are ranked separately and alternated. A single ranking, by cosine or even by the reranker, lets plain-language pages push the law out (law 0.69 → 0.37–0.38).
- **The reranker** (a cross-encoder) reads the question and a section together. It fixed the agency items (0.38 → 0.75) but costs about 4 s per question on a Mac GPU (7–9 s on CPU), so it's opt-in until hosting is decided.
- **Every section carries its cosine score,** even when only BM25 found it. The relevance floor (0.55) reads that score. It's a calibrated safety net, not a classifier.
- **Measure before building:** two planned features changed shape once measured ("authority-aware ranking" became variant collapsing, and BM25 needed translation first).

## Details

### The pipeline, with candidate counts (one question, k = 8)

```
question
 ├─ language check (no model): Swedish letters / function words
 ├─ English? → translate to Swedish for keyword search (Haiku, cached)
 ├─ named sections ("6 kap. 2 a §", "chapter 6 section 2 of the Aliens Act") → up to 3, placed first
 │
 ├─ per source group (law | Migrationsverket pages | other):
 │     vector search (bge-m3, original question)   top 50 sections ─┐
 │     BM25 (Swedish text → Swedish chunks,        top 50 sections ─┤ overlap
 │           original → English pages)                              ▼
 │     RRF fusion                                  ~60–90 unique sections → keep 3 × k = 24
 │     rerank (optional)                           top 20 re-scored, the other 4 kept after
 │     collapse page variants                      employee/artist/seasonal copies → one
 │     cut                                         8 per group
 │
 ├─ interleave groups: law, page, law, page …  → final 8
 ├─ relevance floor: best cosine < 0.55 and no named section → decline, no model call
 └─ context: sources + transitional provisions + sections they cite → answer model
```

Items are **sections (units)** at every step. Each is carried by its best chunk, from the wording valid on the question's date, with identical copies merged. The reranker sees about 20 law + 20 page sections, so about 40 pairs per question.

### BM25 and RRF

- **BM25** scores a section higher for containing the question's words, especially **rare** ones (IDF): "medianlönen" occurs in one section, so it weighs a lot; "arbetstillstånd" occurs everywhere, so it weighs little. Implemented in SQL over the existing `tsvector` column, each chunk matched with its own text-search config (Swedish or English).
- **RRF:** each ranking adds `weight / (60 + rank)` to a section's score; a section near the top of both lists wins. No score normalisation is needed, which is why RRF is the standard way to fuse rankings whose scores aren't comparable (cosine vs BM25).
- **Keyword weight** (BM25's share of the fusion), measured: without translation 0 was best (0.47; weight 1 gave 0.40); with translation 0.5 was best (0.56).

### Why translation is needed

|                                 | Embeddings (bge-m3)                                                        | BM25                             |
| ------------------------------- | -------------------------------------------------------------------------- | -------------------------------- |
| Works across languages?         | Yes, multilingual: "salary requirement" lands near "lönekrav"              | No: it matches literal words     |
| English question vs Swedish law | Works, but English pages score higher than the law (cosine ~0.78 vs ~0.57) | Finds nothing useful; adds noise |

So English questions are translated, **for keyword search only**, with a prompt that asks for the law's own terms: "Can my spouse work?" → "Får min **make, maka eller sambo** arbeta?", the law's exact phrase, which BM25 can then hit. Swedish questions are never translated. Translations are cached per (model, prompt version, question), so evals are free and repeatable; about $0.0001 per English question. English items 0.44 → 0.58, law 0.56 → 0.69. Ordering the law by the translated question's _vector_ added nothing.

### Bi-encoder vs cross-encoder (the reranker)

```
bi-encoder (search)                          cross-encoder (reranker)
question ─► [model] ─► vector ┐              question + section ─► [model] ─► score
                              ├ compare      (read together: attention across both)
section  ─► [model] ─► vector ┘
(each encoded alone; sections in advance)
```

- **Bi-encoder:** fast enough to search 10,000 sections in milliseconds, but the question and the section never "see" each other.
- **Cross-encoder** (`bge-reranker-v2-m3`): one full model pass per pair, much more accurate. It can tell that "the employer must check the permit" answers "what does an employer have to do?". So: **retrieve wide, rerank narrow.**
- **Measured depths:** 10 → R@5 0.58 (~2.4 s); **20 → 0.61 (~4 s)**; 30 → 0.59 (~7 s). Capping pairs at 512 tokens made it a third faster with no loss.
- **Hosting options** (a phase 3 decision): a hosted rerank API, a GPU server, or depth 10 on a bigger CPU server.

### Page variants and interleaving

- Migrationsverket repeats a section on parallel pages for employees, artists, athletes, ICT permits, seasonal workers and others: 456 sections appear on 2+ sibling pages. They're not identical, so the text-hash dedupe misses them, and embeddings can't separate them from genuinely different sections (variants 0.85–0.96 cosine; different sections on one page up to 0.95).
- **Structure can:** the same section anchor, compared whole, on sibling pages of the known families. A group takes one slot and shows the variant the question names ("I'm an artist", whole unambiguous words only), else the general employee page.
- Recall was unchanged, but duplicate sections in the top 8 dropped from 36 of 512 slots to 5.

### The relevance floor

- The score is **cosine similarity** (1 − pgvector `<=>` distance) between the question and the section's best chunk. **Both** the vector and the BM25 SQL compute it, so every section has one whichever search found it. RRF and the reranker change the _order_, never this score (the reranker writes a separate `rerank_score`). Variant groups keep their _highest_ cosine.
- The floor checks the **final sources**: if none reaches 0.55 and the question names no section, decline without a model call.
- **Calibration** (dev set, best-source score): in-scope 0.589–0.809, near misses 0.640–0.734, unrelated 0.491–0.641. They overlap: "When is my tax return due?" mentions Sweden and taxes, so it scores 0.64. The floor sits below the lowest real question, with a margin, and catches only clearly unrelated input. The prompt's out-of-scope rule does the real work (correct declines 9/16 → 14/16).

### Cross-references

Law sections cite each other ("the requirements in 2 § andra stycket also apply"). The parser resolves chaptered and chapterless references (same chapter), "eller" lists and letter ranges, and skips other acts ("brottsbalken"). Up to 2 cited sections per retrieved section, and 4 per answer, are added to the context with the role `referenced`. On the dev set, a missing expected section reached the model in 11 of 64 questions, for about +700 tokens.

## Gotchas

- **A feature can hurt until another exists:** BM25 lowered recall for English questions until translation arrived; its weight had to be re-measured afterwards.
- **One combined ranking loses authority:** both cosine and the cross-encoder prefer plain-language explanations to statute text. Keep groups apart and interleave.
- **Inlined CTEs made BM25 slow:** Postgres inlined the per-term document-frequency CTE into a per-row subquery (about 1 s per search). `MATERIALIZED` brought it to about 50 ms.
- **Scores must stay against the original question:** ordering the law by the translated question's vector once changed `score` too, which would have broken the floor and the group order.
- **Unstable IDs break history:** component-generated HTML ids (`card-header-4Y2v…`) were replaced by heading-text slugs; only the site's own `h-…` heading anchors are trusted.
- **Keyword lists for variants need whole words:** "intern" matched "international", "praktik" matched "i praktiken" ("in practice"), and "student" matched "the family member of a student".
- **Rerank only the top N but keep the tail,** or search returns fewer than k results.
- **Half precision plus a sigmoid** can round the top reranker scores to exact ties; use raw logits.

## References

- [RAG retrieval pipeline: units, chunks, embeddings and pgvector search in PermitNav](/posts/rag-retrieval-pipeline-pgvector/)
- [RAG and agent evals: golden sets, recall@k, MRR and evaluation layers](/posts/rag-evals-golden-set-and-eval-layers/)
- [Database indexing and query planning](/posts/database-indexing-and-query-planning/)
