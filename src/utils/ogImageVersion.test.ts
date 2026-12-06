import { describe, expect, it } from "vitest";
import { ogImageVersion } from "./ogImageVersion";

describe("ogImageVersion", () => {
  it("is stable for the same text", () => {
    expect(ogImageVersion("A title", "An author")).toBe(
      ogImageVersion("A title", "An author")
    );
  });

  it("changes when any part of the text changes", () => {
    const before = ogImageVersion("A title", "Old Name");
    expect(ogImageVersion("A title", "New Name")).not.toBe(before);
    expect(ogImageVersion("Another title", "Old Name")).not.toBe(before);
  });

  it("is safe to put in a URL query", () => {
    expect(ogImageVersion("Ünïcödé — title's", "名字")).toMatch(/^[a-z0-9]+$/);
  });
});
