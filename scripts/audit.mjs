// Layout and accessibility audit: every tool at 360, 768, 1280 and 1920 px, on every wizard step
// reached with the example data. Reports sideways page scroll, targets that are too small, controls
// without a name, and console errors. Run `npm run build` first. Exit code 1 on findings.
// The two narrow widths are touch screens, where a target must be 44 px; the two wide ones have a
// mouse, where it must be 28 px. Both are the site's own sizes (--touch-target in tokens.css).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const roots = [undefined, process.env.PLAYWRIGHT_PATH, '/opt/node-tools/node_modules'];
function loadPlaywright() {
  for (const root of roots) {
    try {
      return root
        ? require(require.resolve('playwright', { paths: [root] }))
        : require('playwright');
    } catch {
      /* next */
    }
  }
  throw new Error('Playwright was not found. Install it globally or set PLAYWRIGHT_PATH.');
}
const { chromium } = loadPlaywright();

const PORT = Number(process.env.AUDIT_PORT ?? 4180);
// Vite itself, not through npx: stopping npx would leave the server running.
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'],
  { stdio: 'ignore' },
);
process.on('exit', () => server.kill());
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`http://localhost:${PORT}/`)).ok) break;
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 200));
}

const TOOLS = ['/', '/xrd', '/uvvis', '/ftir', '/particles', '/saed', '/thermal', '/about'];
// The thermal page has three wizards; the saved choice picks one, so the other two are audited too.
const THERMAL_MODES = ['dsc', 'kinetics'];
/** The other analyses of the XRD tool, chosen in its header. */
const XRD_MODES = ['stress', 'film', 'pdf'];
const WIDTHS = process.env.AUDIT_WIDTHS
  ? process.env.AUDIT_WIDTHS.split(',').map(Number)
  : [360, 768, 1280, 1920];
/** Up to this width the audit emulates a touch screen. */
const WIDEST_TOUCH = 768;

/** Runs in the page: returns the problems on the current screen. */
function inspect(minTarget) {
  const found = [];
  const name = (el) => {
    const tag = el.tagName.toLowerCase();
    const text = (el.getAttribute('aria-label') || el.textContent || el.id || '')
      .trim()
      .slice(0, 40);
    if (!text)
      return (
        el.outerHTML.slice(0, 160) + ' << ' + (el.parentElement?.outerHTML ?? '').slice(0, 200)
      );
    return `${tag}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''} "${text}"`;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (overflow > 0) found.push(`page scrolls sideways by ${overflow}px`);
  const controls = document.querySelectorAll(
    'button, a[href], select, textarea, input:not([type=hidden]), [role=button], [role=tab]',
  );
  for (const el of controls) {
    if (el.closest('.visually-hidden') || el.classList.contains('visually-hidden')) continue;
    if (el.getAttribute('aria-hidden') === 'true') continue;
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    // A radio or checkbox hidden behind its label is measured through the label.
    const box = el.closest('label') ? el.closest('label').getBoundingClientRect() : r;
    const inline = el.tagName === 'A' && getComputedStyle(el).display === 'inline';
    if (!inline && (box.width < minTarget - 0.5 || box.height < minTarget - 0.5)) {
      found.push(`target ${Math.round(box.width)}x${Math.round(box.height)}: ${name(el)}`);
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) && el.type !== 'file') {
      const labelled =
        [...(el.labels ?? [])].some(
          (l) => !l.contains(el) || l.querySelector('button, input, select, textarea') === el,
        ) ||
        el.getAttribute('aria-label') ||
        el.getAttribute('aria-labelledby') ||
        el.getAttribute('title');
      if (!labelled) found.push(`no accessible name: ${name(el)}`);
    }
    if (el.tagName === 'BUTTON' && !el.textContent.trim() && !el.getAttribute('aria-label')) {
      found.push(`button without name: ${name(el)}`);
    }
  }
  for (const img of document.querySelectorAll(
    'svg[role=img]:not([aria-label]):not([aria-labelledby])',
  )) {
    found.push(`svg role=img without a name`);
    void img;
  }
  return found;
}

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const report = new Map();
const add = (key, items) => {
  for (const item of items) {
    const k = `${key} ${item.replace(/[0-9a-f]{6,}(-[0-9a-f-]+)?|\d{3,}/g, '#')}`;
    report.set(k, (report.get(k) ?? 0) + 1);
  }
};
for (const width of WIDTHS) {
  const touch = width <= WIDEST_TOUCH;
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    hasTouch: touch,
    isMobile: touch,
  });
  // The feedback service, stubbed: the audit must not count as visits or finished analyses.
  await context.route('**workers.dev/**', (route) =>
    route.fulfill({
      json: { visits: 0, analyses: 0, validations: 0, comments: [], id: 'audit', proof: 'stub' },
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
    }),
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  const visits = [
    ...TOOLS.map((tool) => ({ tool })),
    ...THERMAL_MODES.map((mode) => ({ tool: '/thermal', mode })),
    ...XRD_MODES.map((mode) => ({ tool: '/xrd', mode })),
  ];
  for (const { tool, mode } of visits) {
    await page.goto(`http://localhost:${PORT}/#${tool}`);
    await page.evaluate((m) => localStorage.setItem('thermal-technique', m ?? 'tga'), mode);
    await page.reload();
    await page.waitForTimeout(400);
    if (tool === '/xrd') {
      await page.locator('.tool-mode select').selectOption(mode ?? 'powder');
      await page.waitForTimeout(400);
    }
    const example = page.getByRole('button', { name: /^Try with/ }).first();
    if (await example.count()) await example.click().catch(() => {});
    for (let step = 0; step < 12; step++) {
      await page.waitForTimeout(350);
      // Searches and fits, so that their results are audited too.
      const run = page.getByRole('button', { name: /^(Identify phases$|Fit the )/ }).first();
      if (tool === '/xrd' && (await run.count()) && (await run.isEnabled())) {
        await run.click();
        await page
          .getByRole('button', { name: 'Stop', exact: true })
          .waitFor({ state: 'detached', timeout: 60_000 });
        await page.waitForTimeout(350);
      }
      add(
        `${width}px ${tool}${mode ? ` (${mode})` : ''} step ${step}:`,
        await page.evaluate(inspect, touch ? 44 : 28),
      );
      const nextButton = page.getByRole('button', { name: 'Next', exact: true });
      if (!(await nextButton.count()) || (await nextButton.isDisabled())) break;
      await nextButton.click();
    }
  }
  add(`${width}px errors:`, errors);
  await context.close();
}
await browser.close();
for (const [line, count] of report) console.log(count > 1 ? `${line} (x${count})` : line);
console.log(report.size === 0 ? 'Audit clean.' : `${report.size} findings.`);
process.exit(report.size === 0 ? 0 : 1);
