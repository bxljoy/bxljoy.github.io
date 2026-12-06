import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { glob } from "astro/loaders";

export const BLOG_PATH = "src/content/posts";

const posts = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: `./${BLOG_PATH}` }),
  schema: ({ image }) =>
    z.object({
      // No default here: parsed entries are cached, so a default baked in at
      // parse time would outlive a change to `site.author`. Readers fall back
      // to `config.site.author` instead.
      author: z.string().optional(),
      pubDatetime: z.date(),
      modDatetime: z.date().optional().nullable(),
      title: z.string(),
      featured: z.boolean().optional(),
      draft: z.boolean().optional(),
      tags: z.array(z.string()).default(["others"]),
      ogImage: image().or(z.string()).optional(),
      description: z.string(),
      canonicalURL: z.string().optional(),
      hideEditPost: z.boolean().optional(),
      timezone: z.string().optional(),
      // Obsidian vault note slugs this post was adapted from (provenance only, not rendered).
      sourceNotes: z.array(z.string()).optional(),
    }),
});

const pages = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: "./src/content/pages" }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    ogImage: z.string().optional(),
    canonicalURL: z.string().optional(),
  }),
});

// One file per topic. `posts` lists post ids in reading order and is the only
// place topic membership and ordering are defined (see src/utils/topics.ts).
const topics = defineCollection({
  loader: glob({ pattern: "**/[^_]*.md", base: "./src/content/topics" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    order: z.number().int(),
    posts: z.array(z.string()).default([]),
  }),
});

export const collections = { posts, pages, topics };
