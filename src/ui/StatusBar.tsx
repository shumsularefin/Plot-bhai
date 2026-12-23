import { useEffect, useState } from 'preact/hooks';
import { fetchStats, type Stats } from './feedback/client';
import { VALIDATION_CHECKS, VERSION } from './software';

const COUNTS: [keyof Stats, string][] = [
  ['visits', 'Visits'],
  ['analyses', 'Analyses'],
  ['validations', 'Validations'],
];

/**
 * The public visit, analysis and validation counts from the feedback service. Shows nothing
 * until they load, and nothing when the service cannot be reached.
 */
function StatusCounts() {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    let live = true;
    void fetchStats().then((s) => live && setStats(s));
    return () => {
      live = false;
    };
  }, []);
  if (!stats) return null;
  return (
    <>
      {COUNTS.map(([key, label]) => (
        <span key={key} class="status-count">
          <span class="status-sep" aria-hidden="true">
            |
          </span>
          <span>
            {label}: <strong>{stats[key].toLocaleString('en')}</strong>
          </span>
        </span>
      ))}
    </>
  );
}

/** The bar along the bottom of the home and documentation pages. */
export function StatusBar({ path }: { path: string }) {
  const here = (p: string) => (path === p ? 'page' : undefined);
  return (
    <footer class="status-bar">
      <p class="status-bar-state">
        <span class="status-dot" aria-hidden="true" />
        <span>
          Status: <strong>Ready</strong>
        </span>
        <span class="status-sep" aria-hidden="true">
          |
        </span>
        <a href="#/validation" aria-current={here('/validation')}>
          Validation: {VALIDATION_CHECKS} checks recorded <span aria-hidden="true">✓</span>
        </a>
        <span class="status-sep is-wide" aria-hidden="true">
          |
        </span>
        <span class="status-note">Your data stays on this device</span>
        <StatusCounts />
      </p>
      <nav class="status-bar-links" aria-label="Site">
        <a href="#/about" aria-current={here('/about')}>
          About
        </a>
        <a href="#/about?about-cite">Cite us</a>
        <a href="#/about?about-features">Documentation</a>
        <span class="status-version">v{VERSION}</span>
      </nav>
    </footer>
  );
}
