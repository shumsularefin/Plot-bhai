// End-to-end check of the XRD wizard in a real browser: example data through every step to
// export, then a session-file round trip. Run `npm run build` first; this starts `vite preview`.
// Playwright is not a project dependency: it is found in the global Node modules (see README).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const globalRoots = [process.env.PLAYWRIGHT_PATH, '/opt/node-tools/node_modules'].filter(Boolean);
function loadPlaywright() {
  for (const root of [undefined, ...globalRoots]) {
    try {
      return root
        ? require(require.resolve('playwright', { paths: [root] }))
        : require('playwright');
    } catch {
      /* try the next place */
    }
  }
  throw new Error('Playwright was not found. Install it globally or set PLAYWRIGHT_PATH.');
}
const { chromium } = loadPlaywright();

const PORT = 4179;
// Vite itself, not through npx: stopping npx would leave the server running.
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'],
  { stdio: 'ignore' },
);
const stop = () => server.kill();
process.on('exit', stop);

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('The preview server did not start. Did you run npm run build?');
}

const executablePath = process.env.CHROMIUM_PATH;
await waitForServer();
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const context = await browser.newContext({
  acceptDownloads: true,
  viewport: { width: 1280, height: 900 },
});
// The feedback service is off on localhost; the run switches it on to test it against the stub.
await context.addInitScript(() => localStorage.setItem('plot-bhai-feedback-local', '1'));
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));

// The feedback service, stubbed: the run needs no network and sends nothing.
const feedback = { visits: 0, analyses: 0, validations: [] };
await page.route('https://plot-bhai-feedback.plot-bhai.workers.dev/**', async (route) => {
  const path = new URL(route.request().url()).pathname;
  const body = route.request().postDataJSON() ?? {};
  const reply = (json) => route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  if (route.request().method() === 'OPTIONS') {
    return route.fulfill({
      status: 204,
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
    });
  }
  if (path === '/visit') {
    feedback.visits += 1;
    return reply({ counted: true });
  }
  if (path === '/analysis') {
    feedback.analyses += 1;
    return reply({ id: `analysis-${feedback.analyses}`, proof: 'stub-proof' });
  }
  if (path === '/validate') {
    feedback.validations.push(body);
    return reply({ ok: true, pending: body.comment !== '' });
  }
  if (path === '/stats') {
    return reply({
      visits: feedback.visits,
      analyses: feedback.analyses,
      validations: feedback.validations.length,
    });
  }
  return reply({ comments: [] });
});

const heading = () => page.locator('#wizard-step-heading');
const next = async (expected) => {
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.waitForFunction(
    (text) => document.querySelector('#wizard-step-heading')?.textContent === text,
    expected,
    { timeout: 10_000 },
  );
};
const step = (n) => console.log(`ok  ${n}`);
/** Chooses another analysis of the tool in the header. */
const chooseAnalysis = (name) => page.locator('.tool-mode select').selectOption({ label: name });
/** "Start over" in the Settings menu, with its question answered yes. */
const startOver = async () => {
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Start over' }).click();
};

/** Example data through steps 1 to 8 and on to Export. */
async function walkToExport(log) {
  const note = log ? step : () => {};
  // 1 Upload
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.getByText('ZnO, calculated, 60 nm crystallites').first().waitFor();
  note('1 Upload: example data (ZnO, calculated from COD 1577381) loaded');
  await next('Clean data');

  // 2 Clean data
  await page.locator('.interactive-plot svg').first().waitFor({ timeout: 15_000 });
  note('2 Clean data: pattern drawn');
  await next('Choose material');

  // 3 Choose material
  // A CIF file, so the run needs no network (the online COD search is tested with a stub).
  await page
    .locator('input[type=file][accept*=".cif"]')
    .setInputFiles('scripts/cif-cache/1577381.cif');
  await page
    .getByRole('list', { name: 'Candidate phases' })
    .getByRole('listitem')
    .first()
    .waitFor({ timeout: 20_000 });
  note('3 Choose material: ZnO (COD 1577381) loaded from its CIF');
  const showStructure = page.getByRole('button', { name: 'Show crystal structure' }).first();
  if (await showStructure.isVisible()) {
    await showStructure.click();
    const atoms = page.locator('.structure-atom');
    await atoms.first().waitFor();
    await atoms.nth(0).click();
    await atoms.nth(1).click();
    const text = await page.locator('.structure-measure').innerText();
    if (!/Distance .+ Å/.test(text)) throw new Error(`No distance shown: ${text}`);
    await page.locator('.structure-canvas').press('ArrowLeft');
    const viewer = page.locator('.structure-viewer').first();
    await viewer.getByLabel('Style').selectOption('space');
    await viewer.getByRole('button', { name: 'View along c' }).click();
    if ((await viewer.locator('.structure-bond').count()) !== 0)
      throw new Error('Space filling still draws bonds');
    note(
      `3 Choose material: structure viewer, ${await atoms.count()} atoms, ${text.split('\n').find((l) => l.startsWith('Distance'))}`,
    );
    await page.getByRole('button', { name: 'Hide crystal structure' }).first().click();
  }
  const indexToggle = page.getByRole('button', { name: /Index the pattern/ });
  if (await indexToggle.isVisible()) {
    await indexToggle.click();
    const suggest = page.getByRole('button', { name: 'Suggest cells' });
    if (await suggest.isVisible()) {
      await suggest.click();
      const table = page.getByRole('table', { name: 'Suggested cells, best first' });
      const none = page.getByText('No cell indexed these lines.');
      await table.or(none).waitFor({ timeout: 120_000 });
      const first = (await table.isVisible())
        ? (await table.locator('tbody tr').first().innerText()).replace(/\s+/g, ' ')
        : 'no cell';
      note(`3 Choose material: indexing in the worker, suggestion 1: ${first}`);
      if (await table.isVisible()) {
        // Stage 17b: a suggested cell becomes a candidate phase (Le Bail in step 5), then goes.
        await page.getByRole('button', { name: 'Use suggestion 1 as a phase' }).click();
        await page.getByText(/^Suggestion 1 .+ is now one of your candidate phases/).waitFor();
        const added = page.getByRole('button', { name: /^Remove Indexed cell/ });
        await added.waitFor();
        await added.click();
        note('3 Choose material: suggested cell added as a candidate phase, then removed');
      }
    } else note('3 Choose material: indexing panel shown (too few peaks to index)');
    await indexToggle.click();
  }
  await next('Identify and compare phases');
  if (log) {
    // The search runs over the whole library in a worker, without the network.
    await page.getByRole('button', { name: 'Identify phases', exact: true }).click();
    const best = page
      .getByRole('list', { name: 'Phases that fit, best first' })
      .locator(':scope > li')
      .first();
    await best.waitFor({ timeout: 60_000 });
    const text = (await best.innerText()).replace(/\s+/g, ' ');
    assert.match(text, /ZnO.*Strong match/);
    await best.getByRole('button', { name: /^Accept / }).click();
    await page.getByText('the accepted phases explain every peak').waitFor({ timeout: 60_000 });
    const accepted = page.getByRole('region', { name: 'Accepted phases' });
    assert.equal(await accepted.locator('tbody tr').count(), 1);
    note('4 Identify phases: ZnO found first in the whole library, and it explains every peak');
  }

  // 4 Compare phases
  await page.getByLabel('Use this phase').first().check();
  note('4 Compare phases: first phase used');
  await next('Rietveld refinement (optional)');

  // 5 Rietveld refinement of the candidate (optional; run once to check it works in a worker).
  // The refinement choices sit under Advanced, which is hidden until "Advanced options" is on.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Advanced options').check();
  await page.keyboard.press('Escape');
  const asymmetry = page.getByLabel('Peak asymmetry');
  if (!(await asymmetry.isVisible()))
    await page.locator('summary', { hasText: 'What to refine' }).click();
  await page.getByLabel('Peak asymmetry').check();
  await page.getByRole('button', { name: 'Refine', exact: true }).click();
  await page.getByText('Refinement results (estimates)').waitFor({ timeout: 60_000 });
  const stages = page.getByText(/^Peak asymmetry \(P1, P2\): R/);
  if (!(await stages.isVisible()))
    await page.getByText('Peak shape, orientation and refinement stages').click();
  await page.getByText(/^Peak asymmetry \(P1, P2\): R/).waitFor();
  const rwp = await page.locator('.result-summary dd').first().textContent();
  assert.match(rwp ?? '', /^\d+\.\d\d %$/);
  note(`5 Rietveld: refined with peak asymmetry, Rwp ${rwp}`);
  // Stage 17a: a monochromator, crystallite size and a left-out range, then refine again.
  await page.getByLabel('Peak asymmetry').uncheck();
  await page.getByLabel('Crystallite size').check();
  const mono = page.getByLabel('Monochromator');
  if (!(await mono.isVisible()))
    await page.locator('summary', { hasText: 'Instrument, sample and quantification' }).click();
  await page.getByLabel('Monochromator').selectOption('graphite');
  await page.getByText(/^P = 0\.5\d+ \(monochromator angle/).waitFor();
  await page.getByPlaceholder('for example 38–39, 44.5–45').fill('70-71');
  await page.getByRole('button', { name: 'Refine again', exact: true }).click();
  await page.getByRole('columnheader', { name: 'Size (nm)' }).waitFor({ timeout: 60_000 });
  await page
    .getByText(/graphite \(002\) diffracted-beam monochromator/)
    .first()
    .waitFor();
  await page
    .getByText(/70–71° were excluded/)
    .first()
    .waitFor();
  note('5 Rietveld: monochromator, crystallite size and an excluded range refined');
  // Stage 17d: capillary geometry with a typed μR, and f′, f″ in the structure factors.
  await page.getByLabel('Capillary (Debye–Scherrer)').check();
  const muR = page.getByLabel('μR (absorption × radius)');
  await muR.fill('1');
  await muR.blur();
  await page.getByLabel('Include f′ and f″ in the structure factors').check();
  await page.getByRole('button', { name: 'Refine again', exact: true }).click();
  await page.getByText('Capillary μR (fixed)').waitFor({ timeout: 60_000 });
  await page
    .getByText(/capillary in Debye–Scherrer geometry/)
    .first()
    .waitFor();
  await page
    .getByText(/Cromer–Liberman/)
    .first()
    .waitFor();
  note('5 Rietveld: capillary geometry (μR 1) with anomalous dispersion refined');
  // Stage 17f: spherical-harmonic texture (order 4) instead of March–Dollase.
  await page.getByRole('checkbox', { name: /^Preferred orientation/ }).check();
  await page
    .getByRole('combobox', { name: /: orientation model/ })
    .first()
    .selectOption('4');
  await page.getByRole('button', { name: 'Refine again', exact: true }).click();
  await page
    .getByText(/spherical-harmonic texture of order 4 \(Laue class/)
    .first()
    .waitFor({ timeout: 60_000 });
  await page
    .getByText(/Von Dreele, J\. Appl\. Cryst\. 30 \(1997\) 517/)
    .first()
    .waitFor();
  note('5 Rietveld: spherical-harmonic texture of order 4 refined, texture index reported');
  // Stage 17h: bond lengths with s.u. and bond-valence sums of the refined structure.
  const bondTable = page.getByRole('region', { name: /^Bond-valence sums, .*scrolls sideways$/ });
  if (!(await bondTable.first().isVisible()))
    await page
      .locator('summary', { hasText: 'Bond lengths, angles and bond-valence sums' })
      .click();
  await bondTable.first().waitFor({ timeout: 30_000 });
  const firstBond = await page
    .getByRole('region', { name: /^Bond lengths, .*scrolls sideways$/ })
    .first()
    .locator('tbody tr')
    .first()
    .innerText();
  const firstSum = await bondTable.first().locator('tbody tr').first().innerText();
  assert.match(firstSum, /\d\.\d{3}/);
  note(
    `5 Rietveld: bonds (${firstBond.replace(/\s+/g, ' ')}) and bond-valence sum (${firstSum.replace(/\s+/g, ' ')})`,
  );
  // Stage 17g: the two example patterns refined as a series, a quantity followed with a line.
  const seriesValue = page.getByLabel(/Temperature \(°C\) of /).first();
  if (!(await seriesValue.isVisible()))
    await page.locator('summary', { hasText: 'Sequential refinement of a series' }).click();
  await seriesValue.fill('25');
  await page
    .getByLabel(/Temperature \(°C\) of /)
    .nth(1)
    .fill('125');
  await page.getByRole('button', { name: 'Refine the series', exact: true }).click();
  await page.getByText('Series results (estimates)').waitFor({ timeout: 120_000 });
  await page
    .getByText(/The 2 patterns of the series \(temperature 25 to 125 °C\)/)
    .first()
    .waitFor();
  note('5 Rietveld: sequential refinement of the two example patterns, line through the cell');
  await next('Fit peaks');

  // 5 Fit peaks
  const fit = page.locator('.fit-actions .btn-primary');
  await fit.waitFor();
  await page.waitForFunction(
    () => !document.querySelector('.fit-actions .btn-primary')?.disabled,
    null,
    {
      timeout: 30_000,
    },
  );
  await fit.click();
  await page.locator('.peak-table:not(.region-table)').waitFor({ timeout: 60_000 });
  note('6 Fit peaks: peak table shown');
  // The other shapes: Pearson VII adds its m column; then back to pseudo-Voigt for the rest.
  await page.getByLabel('Pearson VII').check();
  await fit.click();
  await page.locator('.peak-table th', { hasText: 'Pearson VII m' }).waitFor({ timeout: 60_000 });
  await page.getByLabel('Pseudo-Voigt', { exact: true }).check();
  await fit.click();
  await page
    .locator('.peak-table th', { hasText: 'Pearson VII m' })
    .waitFor({ state: 'detached', timeout: 60_000 });
  note('6 Fit peaks: Pearson VII fitted (m column shown), then pseudo-Voigt again');
  // Gaussian peaks on the example's pseudo-Voigt peaks: the fit says the shape is the problem
  // instead of adding tail peaks, and one click refits as pseudo-Voigt until every region fits.
  await page.getByLabel('Gaussian').check();
  await fit.click();
  const switchShape = page.getByRole('button', { name: 'Switch to pseudo-Voigt and fit again' });
  await switchShape.waitFor({ timeout: 60_000 });
  await switchShape.click();
  await page
    .getByText('Every region now fits to within the noise of the data.')
    .waitFor({
      timeout: 60_000,
    })
    .catch(async () => {
      if ((await page.locator('.region-table').innerText()).includes('Misses structure'))
        throw new Error('Pseudo-Voigt regions still flagged after the switch');
    });
  if (!(await page.getByLabel('Pseudo-Voigt', { exact: true }).isChecked()))
    throw new Error('The profile did not switch to pseudo-Voigt');
  note('6 Fit peaks: Gaussian misfit explained, switched to pseudo-Voigt, every region fits');
  await next('Instrument correction');

  // 6 Instrument correction: skip, which is allowed and warned about in the results.
  await page.getByLabel(/skip/i).first().check();
  note('7 Instrument correction: skipped');
  await next('Results');

  // 7 Results
  await page.getByText('Summary').first().waitFor({ timeout: 20_000 });
  note('8 Results shown');
  await page.locator('.results-tabs label', { hasText: 'Phases, (hkl) and lattice' }).click();
  await page.getByRole('heading', { name: /Index an unknown pattern/ }).waitFor();
  for (const system of ['orthorhombic', 'monoclinic', 'triclinic'])
    await page.getByLabel(system, { exact: true }).waitFor();
  note('8 Results: the same cell search as step 3, with all six systems');
  await next('Export for your paper');
}

try {
  await page.goto(`http://localhost:${PORT}/#/xrd`);
  await heading().waitFor();
  assert.equal(await heading().textContent(), 'Upload');

  await walkToExport(true);

  // 9 Export
  const text = await page.getByTestId('methods-text').textContent();
  assert.match(text, /Cu Kα/);
  assert.match(text, /generated example data/);
  assert.doesNotMatch(text, /NaN|undefined/);
  step('9 Export: methods text from the real settings');

  // Validate: the finished analysis was recorded, so a banner in the page offers it (no pop-up
  // until the user asks), and the pop-up sends a validation.
  // The banner comes with the service's answer, so the request has arrived once it shows.
  await page.getByText('Your analysis is finished.').waitFor();
  assert.ok(feedback.analyses >= 1, 'reaching the last step records an analysis');
  assert.equal(await page.getByRole('dialog').count(), 0, 'the offer does not open a pop-up');
  await page.getByRole('button', { name: 'Give feedback' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('early testing version').waitFor();
  await dialog.getByLabel('Comment (optional)').fill('Sizes look right.');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await dialog.getByText('Your comment will appear once it has been read.').waitFor();
  assert.equal(feedback.validations[0]?.comment, 'Sizes look right.');
  assert.equal(feedback.validations[0]?.proof, 'stub-proof');
  await dialog.getByRole('button', { name: 'Close' }).click();
  step('Validate: offered in a banner at the end; sent the verdict and comment with the proof');

  await page.getByRole('button', { name: 'Download SVG' }).waitFor({ timeout: 20_000 });
  const [svgDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download SVG' }).click(),
  ]);
  const svg = readFileSync(await svgDownload.path(), 'utf8');
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /COD \d+/);
  step('9 Export: SVG figure with reference lanes and COD IDs');

  const [pngDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'PNG 300 dpi' }).click(),
  ]);
  const png = readFileSync(await pngDownload.path());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  step('9 Export: PNG 300 dpi');

  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'All tables in one CSV' }).click(),
  ]);
  const csv = readFileSync(await csvDownload.path(), 'utf8');
  assert.match(csv, /## .*-peaks/);
  step('9 Export: all tables in one CSV');

  const [xyeDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Measured .xye' }).first().click(),
  ]);
  const xye = readFileSync(await xyeDownload.path(), 'utf8');
  assert.match(xye, /^# Pattern: /);
  assert.match(xye, /# Uncertainty: sigma = sqrt\(counts\)/);
  const row = xye.split('\n').find((line) => !line.startsWith('#') && line.trim() !== '');
  const [, counts, sigma] = row.split(' ').map(Number);
  assert.equal(sigma, counts > 0 ? Math.sqrt(counts) : 1);
  step('9 Export: measured pattern as .xye with sigma = sqrt(counts)');

  const [instDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Instrument parameters (.instprm)' }).click(),
  ]);
  const inst = readFileSync(await instDownload.path(), 'utf8');
  assert.match(inst.split('\n')[0] ?? '', /GSAS-II/);
  assert.match(inst, /\nType:PXC;Bank:1\n/);
  assert.match(inst, /;Zero:[-\d.e]+;Polariz\.:0\.55\d+;/);
  const [cifDownload] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('button', { name: /\(\.cif\)$/ })
      .first()
      .click(),
  ]);
  const cif = readFileSync(await cifDownload.path(), 'utf8');
  assert.match(cif, /_space_group_symop_operation_xyz/);
  assert.match(cif, /_atom_site_fract_x/);
  step('9 Export: GSAS-II .instprm and phase CIF');

  const [sessionDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download session (JSON)' }).click(),
  ]);
  const sessionPath = await sessionDownload.path();
  const sessionText = readFileSync(sessionPath, 'utf8');
  const first = JSON.parse(sessionText);
  assert.equal(first.app, 'xrd-toolkit');
  assert.ok(first.state.data.patterns.length >= 1);
  step('9 Export: session file written');

  // Round trip: reload (persisted state is kept), clear, import, export again, compare.
  await page.evaluate(() =>
    indexedDB.databases().then((dbs) => dbs.forEach((d) => indexedDB.deleteDatabase(d.name))),
  );
  await page.goto(`http://localhost:${PORT}/#/xrd`);
  await page.reload();
  await heading().waitFor();
  assert.equal(await heading().textContent(), 'Upload', 'state should be cleared');
  await walkToExport(false);
  await page.getByLabel('Session file to open').setInputFiles(sessionPath);
  await page.getByText(/Session restored/).waitFor();
  const [again] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download session (JSON)' }).click(),
  ]);
  const second = JSON.parse(readFileSync(await again.path(), 'utf8'));
  assert.deepEqual(second.state.data, first.state.data);
  step('9 Export: session JSON round-trips');

  // A damaged file is refused with a plain message.
  await page.getByLabel('Session file to open').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"hello": 1}'),
  });
  await page.getByText('This is not a Plot Bhai XRD session file.').waitFor();
  step('9 Export: a foreign JSON file is refused');

  // Real instrument files: the packed (.rasx, .brml) and binary (.raw) readers in the worker.
  await page.evaluate(() =>
    indexedDB.databases().then((dbs) => dbs.forEach((d) => indexedDB.deleteDatabase(d.name))),
  );
  await page.goto(`http://localhost:${PORT}/#/xrd`);
  await page.reload();
  await heading().waitFor();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles([
      'tests/fixtures-real/rigaku_powder.rasx',
      'tests/fixtures-real/bruker_absorber.brml',
      'tests/fixtures-real/bruker4_v5converter.raw',
    ]);
  for (const [badge, points] of [
    ['Rigaku RASX', '2,726'],
    ['Bruker BRML', '2,001'],
    ['Bruker RAW', '4,059'],
  ]) {
    const card = page
      .locator('article, section, li')
      .filter({ hasText: badge })
      .filter({ hasText: points });
    await card.first().waitFor({ timeout: 20_000 });
  }
  step('1 Upload: real .rasx, .brml and .raw files read in the browser');

  // UV-Vis: example data, blank subtraction, Tauc band gap, results, methods text.
  await page.goto(`http://localhost:${PORT}/#/uvvis`);
  await heading().waitFor();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.getByText('Example absorbance (synthetic)').first().waitFor();
  await next('Data type and cleaning');
  await page.getByRole('switch', { name: 'Blank subtraction' }).check();
  await page.getByLabel('Blank spectrum').selectOption({ label: 'Example blank (synthetic)' });
  await next('Absorption bands');
  await page.getByRole('heading', { name: /^Band table \(\d+\)$/ }).waitFor();
  await next('Band gap');
  const gapText = await page.getByLabel('Band gap result').textContent();
  const gap = Number(/(\d\.\d+)\s*±/.exec(gapText)?.[1]);
  assert.ok(Math.abs(gap - 3.2) < 0.02, `band gap ${gap} should be near the 3.2 eV of the example`);
  step('UV-Vis: Tauc band gap of the example is near 3.2 eV');
  await page.getByRole('checkbox', { name: /Cody plot/ }).check();
  await next('Results and export');
  await page.getByRole('heading', { name: 'Tauc plots together' }).waitFor();
  const uvText = await page.getByLabel('Methods paragraph').inputValue();
  assert.match(uvText, /generated example data/);
  assert.match(uvText, /Tauc/);
  const [uvCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download results (CSV)' }).click(),
  ]);
  const uvRows = readFileSync(await uvCsv.path(), 'utf8');
  assert.match(uvRows, /Eg \(eV\)/);
  assert.match(uvRows, /Cody Eg \(eV\)/);
  assert.match(uvText, /Cody/);
  step('UV-Vis: bands step, Cody cross-check, combined Tauc figure, results CSV and methods text');

  // UV-Vis concentration and kinetics: made-up dye with k = 0.02 1/min and 0.18 L/(mg cm).
  await chooseAnalysis('Concentration and kinetics');
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await next('Wavelength');
  await next('Results and export');
  const kText = (await page.getByText(/^k = /).first().textContent()) ?? '';
  const k = Number(/k = ([\d.]+)/.exec(kText)?.[1]);
  assert.ok(Math.abs(k - 0.02) < 0.001, `rate constant ${k} should be near the made-up 0.02`);
  const [kinCsvUv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download kinetics (CSV)' }).click(),
  ]);
  assert.match(readFileSync(await kinCsvUv.path(), 'utf8'), /C\/C0/);
  await chooseAnalysis('Band gap and spectra');
  step('UV-Vis concentration: example, k near 0.02 1/min, kinetics CSV');

  // UV-Vis plasmon fit (runs in the peaks worker) and Swanepoel thin film, synthetic examples.
  await chooseAnalysis('Plasmon and thin film');
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await next('Range and settings');
  await next('Results and export');
  await page
    .getByText(/eV\), FWHM/)
    .first()
    .waitFor({ timeout: 15_000 });
  const plasmonText = (await page.getByRole('note').first().textContent()) ?? '';
  const plasmonEv = Number(/\(([\d.]+) ± [\d.]+ eV\)/.exec(plasmonText)?.[1]);
  assert.ok(
    Math.abs(plasmonEv - 2.38) < 0.005,
    `plasmon centre ${plasmonEv} eV near the made-up 2.38`,
  );
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByLabel('Thin film thickness and refractive index (Swanepoel)').check();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await next('Range and settings');
  await next('Results and export');
  const filmText = (await page.getByRole('note').first().textContent()) ?? '';
  const thickness = Number(/d = (\d+)/.exec(filmText)?.[1]);
  assert.ok(
    Math.abs(thickness - 1000) < 10,
    `film thickness ${thickness} nm near the made-up 1000`,
  );
  await chooseAnalysis('Band gap and spectra');
  step('UV-Vis film: plasmon centre near 2.38 eV (worker), Swanepoel thickness near 1000 nm');

  // FTIR: example data, baseline, peaks, accepted assignments, results, methods text, session.
  await page.goto(`http://localhost:${PORT}/#/ftir`);
  await heading().waitFor();
  // Binary instrument files (stage 19g): a Bruker OPUS and a Thermo OMNIC file, then removed.
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles([
      'tests/fixtures-real/spectra/opus_peach_juice.0',
      'tests/fixtures-real/spectra/omnic_sample1.spa',
    ]);
  await page.locator('.badge', { hasText: 'Instrument file' }).nth(1).waitFor();
  assert.equal(await page.locator('.badge', { hasText: 'Instrument file' }).count(), 2);
  assert.ok(
    (await page.getByLabel('Spectrum name').evaluateAll((e) => e.map((i) => i.value))).includes(
      'Peach juice colorful spot',
    ),
  );
  await page
    .getByText(/Read from a Bruker OPUS file/)
    .first()
    .waitFor();
  while ((await page.getByRole('button', { name: /^Remove / }).count()) > 0) {
    await page
      .getByRole('button', { name: /^Remove / })
      .first()
      .click();
  }
  step('FTIR: Bruker OPUS and Thermo OMNIC files read in the browser');
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.getByText('Example absorbance (synthetic)').first().waitFor();
  await next('Clean data');
  await page.getByRole('switch', { name: 'Baseline correction' }).check();
  await page.getByRole('switch', { name: 'Remove the CO₂ band' }).check();
  await page.getByText(/2280–2400 cm⁻¹ was replaced by a straight line/).waitFor();
  step('FTIR: CO₂ region replaced by a straight line');
  await next('Pick peaks');
  await page.locator('.peak-table tbody tr').first().waitFor();
  assert.equal(await page.locator('.peak-table tbody tr').count(), 6);
  step('FTIR: six peaks found in the example spectrum');
  await page.getByLabel('Add a peak at (cm⁻¹)').fill('2500');
  await page.getByRole('button', { name: 'Add peak', exact: true }).click();
  await page.getByText('added by hand').first().waitFor();
  assert.equal(await page.locator('.peak-table tbody tr').count(), 7);
  // The first row is the highest wavenumber, the broad O–H band of the example.
  await page
    .getByRole('button', { name: /^Remove peak at 3[\d.]+ cm⁻¹$/ })
    .first()
    .click();
  assert.equal(await page.locator('.peak-table tbody tr').count(), 6);
  step('FTIR: a peak added and a peak removed by hand');
  await next('Bands');
  // Band fitting runs in the worker: the example's 1720 cm⁻¹ band is Lorentzian, 25 cm⁻¹ wide.
  await page.getByLabel('Fit from (cm⁻¹)').fill('1620');
  await page.getByLabel('to (cm⁻¹)').last().fill('1820');
  await page.getByRole('button', { name: 'Use the picked peaks in this range' }).click();
  await page.getByRole('button', { name: 'Fit bands' }).click();
  const centreCell = page
    .getByRole('region', { name: /Fitted bands/ })
    .locator('tbody th')
    .first();
  await centreCell.waitFor();
  const centre = Number(/^[\d.]+/.exec((await centreCell.textContent()) ?? '')?.[0]);
  assert.ok(Math.abs(centre - 1720) < 1, `fitted centre ${centre} should be near 1720 cm⁻¹`);
  step('FTIR: band fit in the worker finds the 1720 cm⁻¹ example band');
  await next('Assign groups');
  await page.getByRole('button', { name: /Accept the best suggestion for every peak/ }).click();
  await next('Results and export');
  const compareTable = page.getByRole('region', { name: /Comparison table/ });
  await compareTable.locator('tbody tr').first().waitFor();
  assert.ok((await compareTable.locator('tbody tr').count()) >= 6);
  assert.ok((await compareTable.locator('tbody td', { hasText: /^–$/ }).count()) > 0);
  const [compareCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download comparison (CSV)' }).click(),
  ]);
  assert.match(readFileSync(await compareCsv.path(), 'utf8'), /Shift /);
  step('FTIR: comparison table across the two samples');
  const ftirText = await page.getByLabel('Methods paragraph').inputValue();
  assert.match(ftirText, /generated example data/);
  assert.match(ftirText, /edited by hand: 1 added by hand/);
  assert.match(ftirText, /To remove the atmospheric CO2 band, 2280–2400 cm⁻¹ was replaced/);
  assert.match(ftirText, /not proof of the groups present/);
  const [ftirCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download peaks (CSV)' }).click(),
  ]);
  assert.match(readFileSync(await ftirCsv.path(), 'utf8'), /Assignment/);
  const [ftirSession] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download session (JSON)' }).click(),
  ]);
  const ftirFile = JSON.parse(readFileSync(await ftirSession.path(), 'utf8'));
  assert.equal(ftirFile.kind, 'ftir-session');
  assert.ok(Object.values(ftirFile.state.data.assignments).flat().length > 0);
  step('FTIR: peaks, accepted assignments, methods text and session file');

  // Particle size: example image, the example's scale bar, a typed circle and a drawn one.
  await page.goto(`http://localhost:${PORT}/#/particles`);
  await heading().waitFor();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.getByText('Shown at').waitFor({ timeout: 15_000 });
  // The data bar at the bottom is recognised and left out without being asked.
  await page.getByText('Data bar left out:').waitFor();
  await next('Crop and scale');
  // The automatic finder must put the ends on the tick centres: 200 px, as drawn.
  await page.getByRole('button', { name: 'Find the scale bar automatically' }).click();
  await page.getByText(/Found a white bar/).waitFor();
  await page.getByText(/The bar you drew is 200 pixels long/).waitFor();
  await page.getByLabel('Length of the bar').fill('100');
  await page.getByText(/2 pixels per nm/).waitFor();
  step('Particles: scale bar found automatically, 200 px from tick to tick');
  // Keep the data bar out of the analysis area, then detect the 12 example particles.
  await page.getByLabel(/Remove a strip from the bottom/).fill('96');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  // The adjust step: Auto contrast works and can be undone; the detection below uses no adjustment.
  await next('Adjust the image');
  const autoContrast = page.getByRole('button', { name: 'Auto', exact: true });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('button')].some((b) => b.textContent === 'Auto' && !b.disabled),
    null,
    { timeout: 15_000 },
  );
  await autoContrast.click();
  await page.getByText(/Minimum \(becomes black\): [1-9]/).waitFor();
  await page.getByRole('button', { name: 'Undo the last change' }).click();
  await page.getByText('Minimum (becomes black): 0').waitFor();
  step('Particles: adjust step, Auto brightness and contrast, undo');
  await next('Find the particles');
  await page.locator('button.btn-primary', { hasText: 'Detect particles' }).click();
  await page.getByText(/12 of 12 particles shown/).waitFor({ timeout: 30_000 });
  const detected = await page
    .getByRole('region', { name: /Detected particles/ })
    .locator('tbody tr')
    .evaluateAll((rows) =>
      rows.map((row) => parseFloat(row.querySelectorAll('td, th')[3].textContent)),
    );
  const truth = [60, 70, 80, 90, 100, 110, 120, 80, 90, 100, 70, 85]
    .map((d) => d / 2)
    .sort((a, b) => a - b);
  detected
    .sort((a, b) => a - b)
    .forEach((d, i) => {
      assert.ok(
        Math.abs(d - truth[i]) / truth[i] < 0.03,
        `particle ${i}: ${d} nm should be near ${truth[i]} nm`,
      );
    });
  step('Particles: 12 particles detected, every diameter within 3 % of the true one');
  // Hand measuring is part of the detection step: a typed line and a drawn one.
  await page.getByText('Enter coordinates instead of drawing').click();
  await page.getByLabel('First point x (px)').fill('300');
  await page.getByLabel('First point y (px)').fill('300');
  await page.getByLabel('Second point x (px)').fill('400');
  await page.getByLabel('Second point y (px)').fill('300');
  await page.getByRole('button', { name: 'Add the line' }).click();
  await page.getByRole('button', { name: 'Add a line', exact: true }).click();
  await page.locator('.image-viewer').scrollIntoViewIfNeeded();
  const viewerBox = await page.locator('.image-viewer').boundingBox();
  // The viewer opens fitted to the crop: the 1024 × 864 image without its bottom 96 px.
  const fitScale = Math.min(viewerBox.width / 1024, viewerBox.height / 768);
  const at = (x, y) => [
    viewerBox.x + (viewerBox.width - 1024 * fitScale) / 2 + x * fitScale,
    viewerBox.y + (viewerBox.height - 768 * fitScale) / 2 + y * fitScale,
  ];
  const [x0, y0] = at(500, 400);
  const [x1, y1] = at(600, 400);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 5 });
  await page.mouse.up();
  await page.getByText('Measured by hand (2)').waitFor();
  await page.getByLabel('Show sizes in').selectOption('nm');
  const hand = page.locator('section[aria-labelledby="hand-title"] tbody tr');
  const cells = await hand.allInnerTexts();
  assert.match(cells[0], /Line\s+50 nm/);
  assert.match(cells[1], /Line\s+5\d(\.\d+)? nm/);
  await page.getByText('12 of 12 particles shown').waitFor();
  step('Particles: hand lines in the detection step, typed (50 nm) and drawn (about 50 nm)');

  // Distribution: the true diameters are 30 … 60 nm (mean 43.96 nm, median 43.75 nm by hand).
  await next('Distribution and export');
  await page.getByText(/Only 12 particles/).waitFor();
  await page.locator('.wb-right .dock-content svg').first().waitFor();
  const numbers = await page.locator('.dist-step .peak-table tbody tr').first().allInnerTexts();
  const [count, mean, , median] = numbers[0].split('\t').map(parseFloat);
  assert.equal(count, 12);
  assert.ok(Math.abs(mean - 43.958) / 43.958 < 0.03, `mean ${mean} nm`);
  assert.ok(Math.abs(median - 43.75) / 43.75 < 0.03, `median ${median} nm`);
  const [histogramSvg] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download SVG' }).first().click(),
  ]);
  assert.match(readFileSync(await histogramSvg.path(), 'utf8'), /Number of particles/);
  const [summaryCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Summary (CSV)', exact: true }).click(),
  ]);
  assert.match(readFileSync(await summaryCsv.path(), 'utf8'), /D90/);
  const [annotated] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Annotated image (PNG)' }).click(),
  ]);
  assert.equal(
    readFileSync(await annotated.path())
      .subarray(1, 4)
      .toString(),
    'PNG',
  );
  // Area fraction of the 12 discs (Σπr² = 75,497 px²) in the 1024 × 768 analysis area: 9.600 %.
  const stereo = page.locator('section[aria-labelledby="dist-stereology"] .peak-table tbody td');
  const fraction = parseFloat(await stereo.first().innerText());
  assert.ok(Math.abs(fraction - 9.6) / 9.6 < 0.03, `area fraction ${fraction} %`);
  await page.getByLabel('Crystallite size from XRD (nm)').fill('20');
  await page.getByText(/Estimate, not a proof/).waitFor();
  step('Particles: area fraction within 3 % of the true 9.60 %, XRD size comparison');
  await page.getByRole('button', { name: 'Save this image for pooling' }).click();
  await page.getByText(/example-particles-synthetic.png: 12 particles \(nm\)/).waitFor();
  assert.match(await page.getByLabel('Methods paragraph').inputValue(), /generated example/);
  step('Particles: distribution numbers, histogram SVG, summary CSV, annotated PNG, pooling');

  // 19f: further statistics, shape distributions and the session file.
  await page.getByText('95 % confidence interval of the mean').waitFor();
  await page.getByText('D[3,2], Sauter mean').waitFor();
  assert.match(await page.getByLabel('Methods paragraph').inputValue(), /Anderson–Darling/);
  const shapes = page.getByRole('region', { name: 'Shape numbers, scrolls sideways' });
  assert.match((await shapes.textContent()) ?? '', /Circularity/);
  await page.getByRole('combobox', { name: 'Histogram of' }).selectOption('solidity');
  const [particleSession] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download session (JSON)' }).click(),
  ]);
  const savedParticles = JSON.parse(readFileSync(await particleSession.path(), 'utf8'));
  assert.equal(savedParticles.kind, 'particles-session');
  assert.equal(savedParticles.state.data.distribution.shape, 'solidity');
  assert.equal(savedParticles.state.data.detect.particles.length, 12);
  step('Particles: further statistics, shape distributions, session file');

  // SAED: the image stays in the pane beside the controls, whole, and the pane can be resized.
  await page.goto(`http://localhost:${PORT}/#/saed`);
  await heading().waitFor();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.locator('.wb-right .image-viewer').waitFor({ timeout: 15_000 });
  await next('Find the centre');
  await next('Rings');
  const pattern = await page.locator('.wb-right .image-viewer').boundingBox();
  assert.ok(pattern.height > 500, `the image is ${pattern.height} px high in a 900 px window`);
  assert.ok(pattern.y + pattern.height < 900, 'the image ends above the fold');
  await page.getByRole('button', { name: 'Radial profile', exact: true }).click();
  await page.locator('.wb-right .interactive-plot svg').first().waitFor();
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  const splitter = page.getByRole('separator');
  const grip = await splitter.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(grip.x + 150, 400, { steps: 5 });
  await page.mouse.up();
  const narrower = await page.locator('.wb-right .image-viewer').boundingBox();
  assert.ok(narrower.width < pattern.width - 100, 'dragging the bar makes the pane narrower');
  await splitter.dblclick();
  step('SAED: image whole beside the controls, switched with the profile, pane resized');

  // SAED spots: the synthetic silicon pattern is drawn along [011].
  await page.getByLabel('Kind of pattern').selectOption('spots');
  // The ring example is loaded, so the spot example is still offered.
  await page
    .locator('.stepper')
    .getByRole('button', { name: /Upload/ })
    .click();
  const tryExample = page.getByRole('button', { name: 'Try with example data' });
  // Replacing the rings asks first: "no" keeps them and leaves no message behind.
  page.once('dialog', (d) => d.dismiss());
  await tryExample.click();
  await page.getByText('Drawing the example…').waitFor({ state: 'detached' });
  await page.getByText('example-saed-gold-synthetic.png').waitFor();
  page.once('dialog', (d) => d.accept());
  await tryExample.click();
  await page.getByText('example-saed-silicon-spots-synthetic.png').waitFor();
  await page.locator('.image-viewer').first().waitFor({ timeout: 15_000 });
  await next('Find the centre');
  await next('Spots');
  await next('Calibrate');
  await next('Index the spots');
  await page
    .getByText(/\[011\]/)
    .first()
    .waitFor({ timeout: 30_000 });
  await next('Export');
  await page.getByText(/Indexed as .*\[011\].* spots match/).waitFor({ timeout: 30_000 });
  const [spotCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Spots (CSV)' }).click(),
  ]);
  assert.match(readFileSync(await spotCsv.path(), 'utf8'), /d_measured_A/);
  step('SAED spots: silicon example indexed as [011], table of spots');

  // Thermal: example run, then a 10,000-point semicolon/decimal-comma file typed up here.
  await page.goto(`http://localhost:${PORT}/#/thermal`);
  await heading().waitFor();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.getByRole('heading', { name: 'Describe the run', exact: true }).waitFor();
  await next('Clean data');
  await page.getByText(/points were left out/).waitFor();
  await next('Mass loss steps');
  const stepRows = page.locator('tr', { has: page.getByLabel(/start \(°C\)/) });
  await stepRows.first().waitFor();
  assert.equal(await stepRows.count(), 3);
  const firstLoss = async () => Number(await stepRows.first().locator('td').nth(5).textContent());
  const before = await firstLoss();
  assert.ok(before > 8.5 && before < 9.1, `first step loses ${before} %`);
  // A real drag of the first limit marker changes the number live.
  const marker = page.locator('.interactive-plot svg circle').first();
  const box = await marker.boundingBox();
  assert.ok(box, 'a draggable limit marker is drawn');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.getByText(/You edited the step limits by hand/).waitFor();
  assert.notEqual(await firstLoss(), before);
  await page.getByRole('button', { name: 'Use the automatic limits again' }).click();
  step('Thermal: example run, ramp cut, three steps, marker drag updates the loss live');

  // Steps 4 to 6: suggestions, calcination, results, session file round trip.
  await next('Assign events');
  await page.getByText(/TGA alone cannot identify the evolved species/).waitFor();
  const firstCard = page.getByRole('article').first();
  await firstCard.getByRole('button', { name: 'Accept this' }).first().click();
  await firstCard.getByText(/Your choice:/).waitFor();
  await page.getByLabel('Compare with step').selectOption('1');
  await page.getByText(/Difference, measured/).waitFor();
  step('Thermal: suggestions listed, one accepted, theoretical loss compared');
  await next('Calcination suggestion');
  await page.getByText(/not an optimal temperature/).waitFor();
  const minimum = await page.getByText(/Lowest temperature worth trying/).textContent();
  assert.match(minimum ?? '', /\d{3} °C/);
  step(`Thermal: calcination suggestion shown (${minimum?.slice(0, 50)})`);
  await next('Results and export');
  const acceptedEvents = await page.locator('table tbody tr').first().textContent();
  assert.ok(!/not assigned/.test(acceptedEvents ?? ''), 'accepted event is in the results table');
  assert.match(await page.getByLabel('Methods paragraph').inputValue(), /generated example data/);
  const [session] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download session (JSON)' }).click(),
  ]);
  const saved = JSON.parse(readFileSync(await session.path(), 'utf8'));
  assert.equal(saved.kind, 'thermal-session');
  assert.equal(Object.keys(saved.state.data.assignments).length, 1);
  step('Thermal: results table, methods text and session file');

  const rows = [];
  for (let i = 0; i < 10000; i++) {
    const t = 30 + (i * 770) / 9999;
    const loss = 40 / (1 + Math.exp(-(t - 350) / 15));
    rows.push(
      `${t.toFixed(3).replace('.', ',')};${(i * 0.077).toFixed(3).replace('.', ',')};${(10 - loss / 10).toFixed(4).replace('.', ',')}`,
    );
  }
  const bigText = `Sample;big\nTemp./°C;Time/min;Mass/mg\n${rows.join('\n')}\n`;
  await startOver();
  await heading().waitFor();
  await page.locator('input[type=file]').setInputFiles({
    name: 'big.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(bigText, 'latin1'),
  });
  await page.getByRole('heading', { name: 'Describe the run', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Time column (optional)').inputValue(), '1');
  const started = Date.now();
  await next('Clean data');
  await next('Mass loss steps');
  await stepRows.first().waitFor();
  const elapsed = Date.now() - started;
  assert.equal(await stepRows.count(), 1);
  assert.ok(elapsed < 4000, `10,000 points took ${elapsed} ms to reach the steps table`);
  step(`Thermal: 10,000-point semicolon file with decimal commas, steps table after ${elapsed} ms`);

  // DSC: switch technique, example run, events, glass transition, results with the convention.
  await chooseAnalysis('DSC (heat flow)');
  await heading().waitFor();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText(/Load a run to continue/).waitFor();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.getByRole('heading', { name: 'Describe the run', exact: true }).waitFor();
  await next('Clean data');
  assert.equal(await page.getByLabel('Ramp').locator('option').count(), 3);
  await next('Baseline and events');
  await page.getByRole('heading', { name: /Event 2: endothermic/ }).waitFor();
  await page.getByText(/DSC alone cannot tell what happened/).waitFor();
  await page.getByRole('button', { name: 'Accept this' }).first().click();
  await next('Glass transition and crystallinity');
  const tg = await page
    .locator('tr', { has: page.getByText('Tg, midpoint (°C)') })
    .locator('td')
    .textContent();
  assert.ok(Math.abs(Number(tg) - 60) < 2, `Tg ${tg} is near the made-up 60 °C`);
  await page
    .locator('label', { hasText: 'ΔH0 of the 100 % crystalline polymer' })
    .locator('input')
    .fill('100');
  await page.getByText(/Xc ≈/).waitFor();
  await next('Combined interpretation');
  await page.getByText(/There is no mass curve/).waitFor();
  await next('Results');
  await page
    .getByText(/ΔH endothermic positive/)
    .first()
    .waitFor();
  const [dscCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download events (CSV)' }).click(),
  ]);
  assert.match(
    readFileSync(await dscCsv.path(), 'utf8'),
    /exo up on plots; ΔH endothermic positive/,
  );
  step(
    'DSC: technique switch, example, events with guidance, Tg near 60 °C, Xc, CSV with convention',
  );

  // Combined TGA-DSC: simultaneous example, correlation, re-ranked suggestion, calcination mark.
  await startOver();
  await page.getByRole('button', { name: 'Try with combined TGA-DSC example' }).click();
  await page.getByRole('heading', { name: 'Describe the run', exact: true }).waitFor();
  await next('Clean data');
  await next('Baseline and events');
  await page.getByRole('heading', { name: /Event 4: exothermic/ }).waitFor();
  await next('Glass transition and crystallinity');
  await next('Combined interpretation');
  await page
    .getByText(/Mass is lost .* while heat is absorbed/)
    .first()
    .waitFor();
  await page
    .getByText(/The mass does not change .* while heat is released/)
    .first()
    .waitFor();
  await page.getByText(/Heat flow: exo up/).waitFor();
  await page
    .getByText(/so the ranking is a suggestion to compare with your own/)
    .first()
    .waitFor();
  await page.getByText(/Check by XRD of samples calcined below and above 520/).waitFor();
  const accept = page.getByRole('button', { name: /Accept this Dehydration or evaporation/ });
  await accept.click();
  await page.getByText(/Your choice: Dehydration or evaporation/).waitFor();
  await next('Results');
  await page.getByText('Combined TGA-DSC (guidance)').waitFor();
  const [combinedCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download combined events (CSV)' }).click(),
  ]);
  const combinedText = readFileSync(await combinedCsv.path(), 'utf8');
  assert.match(combinedText, /exo up on plots; ΔH endothermic positive/);
  assert.match(combinedText, /Dehydration or evaporation/);
  const methodsValue = await page.getByLabel('Methods paragraph').inputValue();
  assert.match(methodsValue, /mass loss with an endotherm suggests dehydration/);
  assert.match(methodsValue, /confirmed experimentally/);
  const [staSession] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download session (JSON)' }).click(),
  ]);
  const staJson = JSON.parse(readFileSync(await staSession.path(), 'utf8'));
  assert.equal(staJson.kind, 'dsc-session');
  step(
    'Combined TGA-DSC: example, correlations, accepted suggestion, calcination mark at 520 °C, CSV, methods text, session',
  );

  // Kinetics: five synthetic runs of a made-up reaction with Ea = 150 kJ/mol, all three methods.
  await chooseAnalysis('Kinetics (several heating rates)');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText(/at least three runs/i).waitFor();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await next('Method and window');
  await next('Results and export');
  const kissingerEa = await page
    .getByText(/Apparent activation energy Ea = /)
    .first()
    .textContent();
  const ea = Number(/Ea = ([\d.]+)/.exec(kissingerEa ?? '')?.[1]);
  assert.ok(Math.abs(ea - 150) < 4.5, `Kissinger Ea ${ea} is within 3 % of the made-up 150`);
  await page
    .getByText(/apparent/, { exact: false })
    .first()
    .waitFor();
  const [kinCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Download CSV/ }).click(),
  ]);
  assert.match(readFileSync(await kinCsv.path(), 'utf8'), /Kissinger method/);
  assert.match(await page.getByLabel('Methods paragraph').inputValue(), /8\.314462618/);
  step('Kinetics: example, Kissinger Ea near 150 kJ/mol, CSV, methods text');

  // DSC methods: sapphire Cp, van 't Hoff purity and OIT on synthetic runs with known answers.
  await chooseAnalysis('DSC: Cp, purity, OIT');
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await next('Range and settings');
  await next('Results and export');
  assert.match(
    (await page.getByRole('note').first().textContent()) ?? '',
    /from 1\.230 J\/\(g·K\) at 50 °C to 1\.430 J\/\(g·K\) at 250 °C/,
  );
  for (const [label, expected] of [
    ['Purity (van ’t Hoff)', /Estimated purity 99\.5\d mol %/],
    ['Oxidation induction time (OIT)', /OIT = 27\.00 min/],
  ]) {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByLabel(label).check();
    await page.getByRole('button', { name: 'Try with example data' }).click();
    await next('Range and settings');
    await next('Results and export');
    assert.match((await page.getByRole('note').first().textContent()) ?? '', expected);
  }
  step('DSC methods: sapphire Cp, purity 99.5 mol %, OIT 27 min on the synthetic examples');

  // No horizontal page scroll at phone width.
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    // Plots resize through a ResizeObserver, which needs a frame or two.
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(overflow <= 0, `page scrolls sideways by ${overflow}px at ${width}px`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  step('Thermal: no horizontal page scroll at 360 and 1280 px');

  // Graph image inside XRD: example figure through calibration and tracing, added to XRD.
  await page.goto(`http://localhost:${PORT}/#/`);
  await page.getByRole('heading', { name: 'Testing so far' }).waitFor();
  assert.ok(feedback.visits >= 1, 'the visit is counted');
  step('Home: testing counters shown');

  await page.goto(`http://localhost:${PORT}/#/xrd/image`);
  await heading().waitFor();
  await page.getByRole('button', { name: 'Try with example data' }).click();
  await page.locator('.shot-preview').waitFor({ timeout: 10_000 });
  await next('Calibrate axes');
  await next('Trace the curve');
  await page.locator('#trace-title').waitFor({ timeout: 10_000 });
  const range = await page.locator('.summary-grid dd').first().textContent();
  assert.match(range ?? '', /^10\.\d\d° to 79\.\d\d°$/);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(overflow <= 0, `graph-image reader scrolls sideways by ${overflow}px at ${width}px`);
  }
  step(`Graph image: example traced over ${range}, no sideways scroll at 360 px`);
  await next('Add to XRD');
  await page.getByRole('button', { name: 'Add to my XRD analysis' }).click();
  await page.waitForFunction(() => location.hash === '#/xrd');
  await page.waitForFunction(
    () => document.querySelector('#wizard-step-heading')?.textContent === 'Upload',
  );
  await page.getByText('Digitized from a figure: approximate').first().waitFor();
  step('Graph image: pattern added to the XRD Upload step, marked approximate');

  // The other three analyses of the XRD tool, each on its own example through to the results.
  for (const [analysis, lead] of [
    ['Residual stress', /MPa/],
    ['Thin film and XRR', /nm/],
    ['Pair distribution (PDF)', /Å/],
  ]) {
    await page.goto(`http://localhost:${PORT}/#/xrd`);
    await chooseAnalysis(analysis);
    await page.getByRole('button', { name: 'Try with example data' }).first().click();
    const forward = page.getByRole('button', { name: 'Next', exact: true });
    for (let k = 0; k < 6; k++) {
      await page.waitForTimeout(700);
      const fit = page.getByRole('button', { name: /^Fit the/ }).first();
      if ((await fit.count()) > 0 && (await fit.isEnabled())) {
        await fit.click();
        await page
          .getByRole('button', { name: 'Stop', exact: true })
          .waitFor({ state: 'detached', timeout: 60_000 });
      }
      if ((await forward.count()) === 0 || (await forward.isDisabled())) break;
      await forward.click();
    }
    const result = page.locator('.result-lead').first();
    await result.waitFor({ timeout: 20_000 });
    const text = (await result.innerText()).replace(/\s+/g, ' ');
    assert.match(text, lead);
    assert.doesNotMatch(await page.locator('main').innerText(), /NaN|undefined/);
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      assert.ok(overflow <= 0, `${analysis} scrolls sideways by ${overflow}px at ${width}px`);
    }
    step(`${analysis}: example to the results, ${text.slice(0, 90)}`);
  }
  await chooseAnalysis('Powder pattern');

  assert.deepEqual(problems, [], `browser errors: ${problems.join('; ')}`);
  console.log('E2E passed.');
} catch (error) {
  await page.screenshot({ path: 'e2e-failure.png', fullPage: true }).catch(() => {});
  console.error('E2E failed:', error);
  console.error('Screenshot: e2e-failure.png');
  process.exitCode = 1;
} finally {
  await browser.close();
  stop();
}
