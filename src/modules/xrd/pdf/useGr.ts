import { useMemo } from 'preact/hooks';
import { grOf, reductionOf, type GofR, type Reduction } from './analysis';
import type { PdfData } from './data';

/** The reduction and G(r) of the current data, calculated again only when what they need changes. */
export function useGr(data: PdfData): { reduction: Reduction | null; gr: GofR | null } {
  return useMemo(
    () => {
      const reduction = reductionOf(data);
      return { reduction, gr: grOf(data, reduction) };
    },
    // Everything but the structure, its fit and the plot settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      data.source,
      data.scan,
      data.axis,
      data.container,
      data.containerScale,
      data.composition,
      data.radiation,
      data.tube,
      data.muR,
      data.compton,
      data.qmin,
      data.qmax,
      data.rpoly,
      data.lorch,
      data.rmax,
      data.gr,
      data.grQmax,
    ],
  );
}
