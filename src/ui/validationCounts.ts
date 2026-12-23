import type { MarkdownBlock } from './markdown';

/*
 * The numbers the site states about its validation record (docs/validation.md), counted in one
 * place: the validation page counts the file it shows, and the build does the same for the status
 * bar (vite.config.ts), so the two cannot differ.
 */

/** True for the "Open:" line or "### Open" heading that starts a list of open items. */
export const startsOpenList = (block: MarkdownBlock | undefined) =>
  (block?.kind === 'paragraph' && block.text === 'Open:') ||
  (block?.kind === 'heading' && block.text.trim() === 'Open');

/**
 * A table whose rows are checks: it has a "Check" column, which is the first one or follows the
 * method's name. The record's other tables (the inventory of methods, sources and licences,
 * timings, choices made) are not checks.
 */
const listsChecks = (header: readonly string[]) =>
  header[0] === 'Check' || (header[0] === 'Method' && header[1] === 'Check');

/** Recorded checks, and open items: checks not yet done and known limits. */
export function validationCounts(blocks: readonly MarkdownBlock[]): {
  checks: number;
  open: number;
} {
  let checks = 0;
  let open = 0;
  blocks.forEach((block, i) => {
    if (block.kind === 'table' && listsChecks(block.header)) checks += block.rows.length;
    if (block.kind === 'list' && startsOpenList(blocks[i - 1])) open += block.items.length;
  });
  return { checks, open };
}
