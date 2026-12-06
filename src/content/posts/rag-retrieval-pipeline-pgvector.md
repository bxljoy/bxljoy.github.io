---
title: "RAG retrieval pipeline: units, chunks, embeddings and pgvector search in PermitNav"
description: "How a RAG system stores laws and web pages as citable units, dated versions, chunks and embeddings in Postgres, and how one pgvector SQL query finds the nearest sections for a question with no LLM involved."
pubDatetime: 2026-12-06T12:52:28+01:00
tags: [rag, embeddings, pgvector, postgres]
sourceNotes: [rag-retrieval-pipeline-chunks-embeddings-and-pgvector]
---

> How PermitNav turns laws and agency web pages into searchable units, versions, chunks and 1,024-number embeddings in Postgres, and how a question finds its nearest sections with cosine distance in one SQL query, with no LLM involved until the answer step.

## Table of contents

## Overview

PermitNav answers Swedish work-permit questions from two kinds of source: the law (utlänningslagen, utlänningsförordningen) and Migrationsverket's web pages. Phase 1 built the whole retrieve-then-answer pipeline. This post explains how the data is stored and how search actually runs, with real rows from the database. The retrieval engine is still "naive" (dense vectors only); the data model around it is not.

## Key points

- The pipeline has seven stages: **fetch → parse → ingest → index → search → answer → eval**.
- A **unit** is one citable thing: one law section (§) or one `h2` section of a web page. Everything (citations, metrics, the golden set) counts units, never chunks.
- Four tables chain one to the next: `unit` (identity) → `unit_version` (wording + dates) → `chunk` (searchable pieces) → `chunk_embedding_bge_m3` (1,024 numbers per chunk).
- Each version is chunked **twice**: `structure` (the one search uses) and `fixed500` (the naive baseline kept for comparison).
- Search = embed the question with the same model (bge-m3), then one SQL query: filter by strategy and date, score with cosine distance `<=>`, keep the best chunk per unit, drop identical copies, take the top k.
- **No LLM in search.** bge-m3 is an encoder: it turns text into numbers and cannot write. The LLM (Claude Haiku via OpenRouter) is used only in `ask`, after search, to write the cited answer. That's why the retrieval eval is free, fast and repeatable.
- pgvector is **not a separate database**: it adds a `vector` column type, distance operators and an HNSW index to ordinary Postgres, so meaning search, date filters and joins happen in one query.

## Details

### The pipeline

```
1. fetch     laws: riksdagen open-data API (no crawling needed)
             pages: polite crawler over Migrationsverket's sitemap, obeys robots.txt
             -> raw files saved with date + hash (data/raw/)
2. parse     text / HTML -> citable units
             law:  sfs:2005:716/6kap/2§
             page: web:sv/.../anstalld#kravforattfaarbetstillstand
3. ingest    units -> Postgres as dated versions (which wording applies when)
4. index     each version -> chunks -> bge-m3 (local, Mac GPU) -> 1,024 numbers per chunk
5. search    question -> bge-m3 -> nearest chunks, only wordings valid on the as_of date
6. answer    best sources -> Claude Haiku (OpenRouter) -> cited answer (~$0.001)
7. eval      golden set -> search -> compare with expected sources -> recall@5
```

### The four tables, with real rows (salary section)

```
unit (4,099)              identity, never changes, no text
  id          sfs:2005:716/6kap/2§
  source_type statute | authority law | language sv | document sfs:2005:716
  heading     6 kap. Arbetstillstånd, 2 §
   │ 1 → many
unit_version (4,604)      one row per wording, with dates
  id 87 | time_basis valid | valid_from 2026-06-01 | valid_to NULL (still applies)
  amended_by 2026:295 | text "Arbetstillstånd får ges till en utlänning som ..." (1,000 chars)
   │ 1 → many
chunk (10,216)            searchable pieces
  id 89 | version_id 87 | strategy structure | ordinal 0 | ts_config swedish
  text  "6 kap. Arbetstillstånd, 2 §\n\nArbetstillstånd får ges ..."  (heading prepended)
  tsv   'anställningsavtal':14 'arbetstillstånd':3,5,80 ...   (keyword index, for phase 2)
   │ 1 → 1
chunk_embedding_bge_m3 (10,216)
  chunk_id 89 | embedding [-0.0247, 0.0194, -0.0293, -0.0070, ...]  (vector(1024))
```

- When the law changes, the unit stays and a **new version row** is added. That's how "which rule applied on 1 April 2025" works.
- Embeddings live in their own table per model (`chunk_embedding_<model>`), so another model can be compared later without touching the chunks.
- Supporting tables: `download` (every raw file, as evidence) and `unit_link` (transitional provisions ↔ the sections they affect).

### Chunking: two strategies

A chunk is a piece of **one version's** text. Rule: a chunk never crosses a unit boundary, so every hit is citable as that unit.

|       | `structure` (used by search)                                                                                                                                      | `fixed500` (baseline)                                                            |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| How   | Whole section + heading on top; if > ~800 tokens, split at paragraph breaks and repeat the heading on every piece; a single giant paragraph falls back to windows | ~500-token windows (~2,000 chars) cut at spaces, 15% overlap, no heading         |
| Count | 4,967 chunks from 4,604 versions; only 240 split, max 6 pieces; avg 780 chars                                                                                     | 5,249 chunks                                                                     |
| Why   | A piece reading "2. lönen, försäkringsskyddet…" is meaningless without "6 kap. Arbetstillstånd, 2 §" above it                                                     | The textbook naive-RAG approach, kept to prove the structure-aware one is better |

Tokens are estimated as characters ÷ 4. Chunking is mostly a safety net: a very long text's embedding blurs into an average meaning and matches nothing well.

### How "nearest" is measured

Every embedding is normalized to length 1 (`normalize_embeddings=True`), so closeness in meaning = the **angle between two arrows**. In 3 dimensions instead of 1,024:

```
question  "what salary do I need"     [0.80, 0.55, 0.20]
chunk A   6 kap. 2 § (lönen ... 90%)  [0.78, 0.58, 0.22]  same direction  -> distance 0.002
chunk B   fingerprint appointment     [0.10, 0.20, 0.97]  different       -> distance 0.62
```

pgvector's `<=>` is **cosine distance** (0 = same meaning, 1 = unrelated). The reported score is `1 - distance`.

### How search runs (`Retriever.search`)

1. Embed the question in Python: `embed_query(...)` → 1,024 numbers (~50 ms).
2. One SQL query does the rest:

   ```sql
   WITH scored AS (
     SELECT u.id AS unit_id, c.text, v.text_hash,
            e.embedding <=> '[question vector]' AS distance          -- score
     FROM chunk_embedding_bge_m3 e
     JOIN chunk c ON c.id = e.chunk_id
     JOIN unit_version v ON v.id = c.version_id
     JOIN unit u ON u.id = v.unit_id
     WHERE c.strategy = 'structure'                                  -- one strategy
       AND <wording applies on as_of>                                -- right date
   ),
   best_per_unit AS (                                                -- one chunk per section
     SELECT DISTINCT ON (unit_id) * FROM scored ORDER BY unit_id, distance
   ),
   best AS (                                                         -- drop identical copies
     SELECT DISTINCT ON (text_hash) * FROM best_per_unit ORDER BY text_hash, distance
   )
   SELECT ... FROM best ORDER BY distance LIMIT 5;
   ```

   - **Filter first**: only `structure` chunks of wordings valid on the question's date take part.
   - **Best chunk per unit**: a section split in 3 can't take 3 of the 5 slots.
   - **Dedupe by text hash**: Migrationsverket repeats identical sections ("What does it cost to apply?") on many pages.

3. **Interleave law and guidance**: the query runs three times (law only, web pages only, everything else) and results alternate: law, page, law, page… Without this, English questions matched English pages (cosine ~0.78) far better than the Swedish statute (~0.57), and recall fell to 0.16.

It's a **k-nearest-neighbours** search, run **exactly** (every row compared, ~5,000 comparisons, a few ms).

### What's naive and what isn't

| Naive RAG                           | PermitNav phase 1                                                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Fixed-size chunks across sections   | Citable units; chunks never cross a unit                                                                                          |
| Results are chunks                  | Results are units, best chunk each, copies removed                                                                                |
| One snapshot                        | Dated versions filtered by `as_of`                                                                                                |
| All sources equal                   | Law and guidance searched separately and interleaved                                                                              |
| Top chunks into the prompt          | Context assembly: whole sections + transitional provisions + the older wording they keep alive                                    |
| Free-text answer, trusted citations | Structured outcome (answered / follow_up / not_settled / out_of_scope), validated citation markers, quotes shown only if verbatim |

Still naive: dense-only retrieval, raw cosine ranking, no query rewriting, single shot. Phase 2 adds hybrid search (vectors + the `tsv` keyword column, fused with RRF), authority-aware ranking and a reranker (a cross-encoder, still not a chat LLM). Later phases make it agentic (search as a tool, search again, ask follow-ups).

The time model is the real differentiator: a naive system retrieves today's 90%-of-median salary rule; PermitNav also retrieves the transitional provision saying the older 80% rule still applies to permits granted under the old rules.

## Gotchas

- **HNSW + filters = too few results.** The HNSW index is approximate and returns its nearest rows _before_ the `WHERE` filter, so a date filter can leave fewer than k. At ~5,000 rows exact search is fast enough; HNSW only matters at millions.
- **Search never returns "nothing".** It always returns the k nearest, even when none are relevant. "How do I exchange my driving licence?" sent 11 unrelated sources (4,814 tokens) to the model. It declined correctly, but at full cost. Fix planned: a minimum-similarity floor calibrated on the golden set.
- **Cross-references aren't followed.** 6 kap. 4 a § says "2 § andra stycket also applies", but 2 § wasn't retrieved, so the model could only say a requirement exists that it can't see. Fix planned: add referenced sections of the same statute to the context.
- **Unit IDs must be stable.** Page section IDs use the site's `h2` anchor ids, but 218 headings had component-generated ids (`card-header-4Y2vfY9CK1nvwnbX`) that can change on any publish, which would give the same section a new identity. Fix: trust only the site's heading anchors (`h-…`); anything else falls back to a slug of the heading text. The link still uses today's element id.
- **Language skew.** Cross-lingual embeddings still favour same-language matches; one combined ranking lets pages in the question's language crowd out the Swedish law.
- **Swedish stemming** in Postgres's `swedish` config misses some definite forms ("anställningsavtalet"), which matters once keyword search is added.
- The riksdagen API gives only today's text, so a section has older versions only once the crawler sees changes (or history is rebuilt from amending acts).

## References

- [Database indexing and query planning](/posts/database-indexing-and-query-planning/)
- [pgvector](https://github.com/pgvector/pgvector)
