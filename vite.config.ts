/// <reference types="vitest/config" />
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { parseMarkdown } from './src/ui/markdown';
import { validationCounts } from './src/ui/validationCounts';

/** Commit and date of this build, recorded in methods texts and analysis records. */
function buildId(): string {
  const date = new Date().toISOString().slice(0, 10);
  try {
    const commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return `${commit}, ${date}`;
  } catch {
    return `unknown commit, ${date}`;
  }
}

// JSX is compiled by Vite's built-in transform using `jsxImportSource: "preact"`
// from tsconfig.json, so no framework plugin is needed.
export default defineConfig({
  define: {
    __BUILD__: JSON.stringify(buildId()),
    __VERSION__: JSON.stringify(
      (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version,
    ),
    // Counted from the record itself, so the status bar says what the validation page says.
    __VALIDATION_CHECKS__: JSON.stringify(
      validationCounts(parseMarkdown(readFileSync('docs/validation.md', 'utf8'))).checks,
    ),
  },
  build: {
    target: 'es2022',
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
    // No calls to the feedback service from unit tests (src/ui/feedback/client.ts).
    env: { VITE_FEEDBACK_API: '' },
    // Lets tests read design tokens with `?raw` (Vitest blanks CSS by default).
    css: { include: [/tokens\.css/] },
  },
});
