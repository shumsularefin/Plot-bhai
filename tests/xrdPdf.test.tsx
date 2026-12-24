import { render, screen } from '@testing-library/preact';
import { beforeAll, describe, expect, it } from 'vitest';
import { fitPdf } from '../src/core/xrd/pdf/fit';
import { readGr } from '../src/core/xrd/pdf/readGr';
import {
  factors,
  fitKey,
  grOf,
  pdfModel,
  peaksOf,
  rangeNote,
  reductionOf,
} from '../src/modules/xrd/pdf/analysis';
import { EXAMPLE_PDF, examplePdf } from '../src/modules/xrd/pdf/example';

const data = examplePdf();
const reduction = reductionOf(data);
const gr = grOf(data, reduction);
describe('x', () => {
  it('y', () => {
    if (!gr) throw new Error(JSON.stringify(reduction));
    console.log(peaksOf(gr, 1.2).map((p) => [p.r.toFixed(3), p.height.toFixed(1), p.ripple].join()).join(' | '));
    const model = pdfModel(data, gr);
    if (!model.ok) throw new Error(model.error);
    const t = Date.now();
    const out = fitPdf(gr, { ...model.model, factors });
    console.log(Date.now() - t, JSON.stringify(out.ok ? [out.fit.rw, out.fit.independent, out.fit.parameters] : out));
  });
});
