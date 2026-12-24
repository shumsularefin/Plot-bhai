import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { digitizeSteps } from '../src/modules/digitize/steps';
import { ftirSteps } from '../src/modules/ftir/steps';
import { particleSteps } from '../src/modules/particles/steps';
import { spotSteps } from '../src/modules/saed/spotSteps';
import { saedSteps } from '../src/modules/saed/steps';
import { dscSteps } from '../src/modules/thermal/dsc/steps';
import { dscMethodsSteps } from '../src/modules/thermal/dscMethods/steps';
import { kineticsSteps } from '../src/modules/thermal/kinetics/steps';
import { thermalSteps } from '../src/modules/thermal/steps';
import { concentrationSteps } from '../src/modules/uvvis/concentration/steps';
import { filmSteps } from '../src/modules/uvvis/film/steps';
import { uvvisSteps } from '../src/modules/uvvis/steps';
import { filmSteps as xrdFilmSteps } from '../src/modules/xrd/film/steps';
import { pdfSteps } from '../src/modules/xrd/pdf/steps';
import { xrdSteps } from '../src/modules/xrd/steps';
import { stressSteps } from '../src/modules/xrd/stress/steps';

/**
 * Texts that send the user to another step must name it as its tab does. Numbers went stale each
 * time a step was added, so they are not allowed, and every name is checked against the tool.
 */
interface Named {
  id: string;
  title: string;
  tab?: string;
}
const digitize = digitizeSteps({
  axes: { x: '', y: '' },
  tool: '',
  figure: '',
} as unknown as Parameters<typeof digitizeSteps>[0]);
const TOOLS: [string, readonly Named[]][] = [
  ...['src/modules/xrd', 'src/core/xrd'].flatMap((dir): [string, readonly Named[]][] => [
    [`${dir}/stress`, stressSteps],
    [`${dir}/film`, xrdFilmSteps],
    [`${dir}/pdf`, pdfSteps],
  ]),
  ['src/modules/xrd', xrdSteps],
  ['src/modules/uvvis/film', filmSteps],
  ['src/modules/uvvis/concentration', concentrationSteps],
  ['src/modules/uvvis', uvvisSteps],
  ['src/modules/ftir', ftirSteps],
  ['src/modules/particles', particleSteps],
  // The spot analysis has steps of its own; the steps it shares have the same names in both.
  ['src/modules/saed/Spot', spotSteps],
  ['src/modules/saed/spot', spotSteps],
  ['src/modules/saed/IndexStep.tsx', spotSteps],
  ['src/modules/saed', saedSteps],
  ['src/modules/thermal/dscMethods', dscMethodsSteps],
  ['src/modules/thermal/kinetics', kineticsSteps],
  ['src/modules/thermal/dsc', dscSteps],
  ['src/modules/thermal', thermalSteps],
  ['src/modules/digitize', digitize],
  ['src/core/digitize', digitize],
  ['src/core/xrd', xrdSteps],
  ['src/core/thermal/dscClean.ts', dscSteps],
];

const root = join(__dirname, '..');
const files = ['src/modules', 'src/core', 'src/workers', 'src/ui'].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join(dir, f)),
);
/** The source without its comments, on one line, so that a wrapped sentence is still found. */
const textOf = (file: string) =>
  readFileSync(join(root, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    .replace(/\s+/g, ' ');
const stepsOf = (file: string) => TOOLS.find(([dir]) => file.startsWith(dir))?.[1];

describe('texts that name a wizard step', () => {
  it('never use a step number', () => {
    const numbered = files.flatMap((file) =>
      [...textOf(file).matchAll(/.{0,40}\bsteps? \d.{0,20}/gi)].map((m) => `${file}: ${m[0]}`),
    );
    expect(numbered).toEqual([]);
  });

  it('use the name on the tab of a step that exists', () => {
    const wrong: string[] = [];
    let found = 0;
    for (const file of files) {
      const steps = stepsOf(file);
      if (!steps) continue;
      const tabs = steps.map((s) => s.tab ?? s.title);
      for (const [, name] of textOf(file).matchAll(
        /\b[Tt]he ((?:[A-Z][a-z]+)(?: [a-z]+)?) step\b/g,
      )) {
        found++;
        if (!tabs.includes(name ?? '')) wrong.push(`${file}: the ${name} step`);
      }
      for (const [, id] of textOf(file).matchAll(/<(?:Spot)?GoTo to="([^"]+)"/g)) {
        found++;
        if (!steps.some((s) => s.id === id)) wrong.push(`${file}: <GoTo to="${id}">`);
      }
    }
    expect(wrong).toEqual([]);
    expect(found).toBeGreaterThan(80);
  });
});
