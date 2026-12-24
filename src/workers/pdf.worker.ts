import scattering from '../../data/reference/scattering-factors.json';
import { fitPdf, type PdfFit, type PdfModel } from '../core/xrd/pdf/fit';
import type { FormFactors } from '../core/xrd/reference/powder';
import type { JobMessage } from '../modules/xrd/shared/runWorker';

export interface PdfRequest {
  observed: { r: Float64Array; g: Float64Array };
  model: Omit<PdfModel, 'factors'>;
}

export type PdfResponse = { ok: true; fit: PdfFit } | { ok: false; error: string };

const factors = (scattering as unknown as { factors: FormFactors }).factors;

/** A structure has many pairs and each step sums them all, so the fit runs off the main thread. */
self.onmessage = ({ data }: MessageEvent<PdfRequest>) => {
  const post = (message: JobMessage<PdfResponse>) =>
    (self as unknown as Worker).postMessage(message);
  post({
    kind: 'done',
    result: fitPdf(data.observed, { ...data.model, factors }, (fraction) =>
      post({ kind: 'progress', fraction }),
    ),
  });
};
