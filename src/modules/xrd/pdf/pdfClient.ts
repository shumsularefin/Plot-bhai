import type { PdfModel } from '../../../core/xrd/pdf/fit';
import type { PdfRequest, PdfResponse } from '../../../workers/pdf.worker';
import { runJob, type Job } from '../shared/runWorker';

/** Fits a structure to G(r) in a web worker. */
export function fitPdfInWorker(
  observed: { r: Float64Array; g: Float64Array },
  model: Omit<PdfModel, 'factors'>,
  onProgress: (fraction: number) => void,
): Job<PdfResponse> {
  return runJob<PdfRequest, PdfResponse>(
    () =>
      new Worker(new URL('../../../workers/pdf.worker.ts', import.meta.url), { type: 'module' }),
    { observed, model },
    onProgress,
  );
}
