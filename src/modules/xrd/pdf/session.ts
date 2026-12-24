import { createSessionCodec } from '../../../ui/persist/sessionFile';
import { PDF_STATE_VERSION, type PdfData } from './data';

const whole = (x: unknown, y: unknown) =>
  x instanceof Float64Array && y instanceof Float64Array && x.length === y.length;

/** Saves and reads a pair distribution analysis as a versioned JSON file. */
export const pdfSession = createSessionCodec<PdfData>({
  kind: 'xrd-pdf-session',
  label: 'XRD pair distribution analysis',
  version: PDF_STATE_VERSION,
  migrate: () => undefined,
  check: (data) => {
    if (!data.fit || !data.radiation) return 'The session file is incomplete or damaged.';
    const { scan, container, gr } = data;
    return [scan, container].every((p) => p === null || whole(p.twoTheta, p.intensity)) &&
      (gr === null || whole(gr.r, gr.g))
      ? null
      : 'The session file is damaged: the data columns are missing or uneven.';
  },
});
