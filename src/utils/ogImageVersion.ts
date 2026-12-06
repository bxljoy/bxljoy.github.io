/**
 * Short fingerprint of the text drawn on a generated OG image, appended to the
 * image URL as `?v=…`.
 *
 * LinkedIn and other social platforms cache a sharing image by its URL and do
 * not re-download it when the page is re-scraped. Tying the URL to the text on
 * the image makes them fetch a new image whenever that text changes.
 */
export function ogImageVersion(...parts: string[]): string {
  // FNV-1a, 32-bit
  let hash = 0x811c9dc5;
  for (const char of parts.join("\n")) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}
