/**
 * Plain text made safe to use as Markdown, so an action item such as "update *config*" keeps its stars.
 * @param text The text.
 * @returns It with Markdown's special characters escaped.
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]<>~|#])/g, "\\$1");
}

/**
 * How far through its sub-steps (checkbox lines, "- [ ]" / "- [x]", at any depth) an item is.
 * @param markdown The item.
 * @returns Steps ticked and in all, or null when it has none.
 */
export function stepProgress(markdown: string): { done: number; total: number } | null {
  const steps = markdown.match(/^\s*[-*+]\s+\[[ xX]\]/gm) ?? [];
  if (steps.length === 0) {
    return null;
  }
  return { done: steps.filter((step) => /\[[xX]\]/.test(step)).length, total: steps.length };
}

/**
 * Whether a TODO's Markdown has any words, so an empty new item isn't added.
 * @param markdown The item.
 * @returns True when there's more than whitespace and list or heading markers.
 */
export function hasWords(markdown: string): boolean {
  return markdown.replace(/[\s>#*_`~\-+[\]()]|&nbsp;|\\/g, "").length > 0;
}
