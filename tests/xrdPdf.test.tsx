import { render, screen } from '@testing-library/preact';
import { beforeAll, describe, expect, it } from 'vitest';
import { fitPdf } from '../src/core/xrd/pdf/fit';
import { readGr } from '../src/core/xrd/pdf/readGr';
import {
  currentFit,
  factors,
  fitKey,
  grOf,
  pdfModel,
  peaksOf,
  rangeNote,
  reductionOf,
  lightElements,
  uploadProblem,
} from '../src/modules/xrd/pdf/analysis';
import { initialPdfData, type PdfData } from '../src/modules/xrd/pdf/data';
import { EXAMPLE_PDF, examplePdf } from '../src/modules/xrd/pdf/example';
import { PdfResultsStep } from '../src/modules/xrd/pdf/ResultsStep';
import { pdfSession } from '../src/modules/xrd/pdf/session';

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const data = examplePdf();
const gr = grOf(data, reductionOf(data));
if (!gr) throw new Error('the example gives no G(r)');

function fitted(from: PdfData): PdfData {
  const model = pdfModel(from, gr);
  if (!model.ok || !gr) throw new Error('no model');
  const out = fitPdf(gr, { ...model.model, factors });
  if (!out.ok) throw new Error(out.error);
  return { ...from, fit: { ...from.fit, result: { key: fitKey(from), fit: out.fit } } };
}
const done = fitted(data);

describe('pair distribution wizard', () => {
  it('finds the Ce–O and Ce–Ce distances of the example', () => {
    // Ce–O is weak and stands on the ripples of Ce–Ce, which move it.
    const clear = peaksOf(gr, 1.2).filter((p) => !p.ripple);
    const { a } = EXAMPLE_PDF;
    expect(Math.abs((clear[0]?.r ?? 0) - (a * Math.sqrt(3)) / 4)).toBeLessThan(0.1);
    expect(clear.some((p) => Math.abs(p.r - a / Math.SQRT2) < 0.03)).toBe(true);
  });

  it('recovers the cell and the particle size of the example', () => {
    const fit = currentFit(done);
    const value = (name: string) => fit?.parameters.find((p) => p.name === name)?.value ?? NaN;
    expect(Math.abs(value('a') - EXAMPLE_PDF.a)).toBeLessThan(0.01);
    expect(Math.abs(value('diameter') / EXAMPLE_PDF.diameter - 1)).toBeLessThan(0.1);
    expect(fit?.rw).toBeLessThan(0.2);
  });

  it('names the light atoms whose U comes out too large', () => {
    if (!done.structure) throw new Error('no structure');
    expect(lightElements(done.structure)).toEqual(['O']);
    const u = currentFit(done)?.parameters.find((p) => p.name === 'U O')?.value ?? 0;
    expect(u).toBeGreaterThan(2 * EXAMPLE_PDF.uO);
  });

  it('drops the fit when a setting changes', () => {
    expect(currentFit({ ...done, qmax: 12 })).toBeNull();
    expect(currentFit({ ...done, plot: { ...done.plot, normalise: true } })).not.toBeNull();
  });

  it('asks for what is missing and warns about copper radiation', () => {
    expect(uploadProblem(initialPdfData)).toMatch(/Load a total scattering pattern/);
    expect(uploadProblem({ ...data, composition: '' })).toMatch(/composition/);
    expect(uploadProblem({ ...initialPdfData, source: 'gr' })).toMatch(/G\(r\) file/);
    expect(rangeNote(7.9).poor).toBe(true);
    expect(rangeNote(20).poor).toBe(false);
  });

  it('reads a G(r) file with its Qmax and refuses text', () => {
    const rows = Array.from({ length: 120 }, (_, i) => `${(i * 0.1).toFixed(2)} ${Math.sin(i)}`);
    const read = readGr(`[DEFAULT]\nqmax = 21.5\n#### start data\n#L r G\n${rows.join('\n')}\n`);
    expect(read.ok && [read.data.r.length, read.data.qmax]).toEqual([120, 21.5]);
    expect(readGr('no numbers here').ok).toBe(false);
  });

  it('shows the result, and its session opens again', () => {
    render(
      <PdfResultsStep
        data={done}
        update={() => {
          // Nothing changes in this test.
        }}
      />,
    );
    expect(screen.getByText(/Shortest clear distance/)).toBeTruthy();
    const methods = screen.getByLabelText<HTMLTextAreaElement>('Methods paragraph').value;
    expect(methods).toMatch(/Juhás/);
    expect(methods).toMatch(/synthetic example data/);
    expect(methods).not.toMatch(/NaN|undefined|null/);
    const opened = pdfSession.parse(pdfSession.serialise({ step: 3, furthest: 3, data: done }));
    expect(opened.ok && opened.state.data.scan?.name).toBe(done.scan?.name);
  });
});
