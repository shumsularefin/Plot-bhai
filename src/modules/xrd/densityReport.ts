import type { RietveldState } from './data';

/** Methods sentences for the electron density maps, once the user has calculated them. */
export function densityMethodsFor(rietveld: RietveldState | undefined): string {
  const outcome = rietveld?.result?.outcome;
  if (!rietveld?.density || !outcome?.ok) return '';
  const phase = outcome.phases.find((p) => p.id === rietveld.density?.phaseId);
  if (!phase) return '';
  return (
    `Electron density maps of ${phase.name} were calculated by Fourier synthesis from the observed structure factors ${
      phase.leBail
        ? 'extracted in the Le Bail fit and scaled to the calculated ones'
        : 'obtained by sharing the observed intensity in proportion to the calculated profiles (Rietveld, 1969)'
    }, with the phases of the structure model, over the measured reflections only. ` +
    'Both the phases and the division of overlapped reflections come from the model, so the maps are biased towards it.'
  );
}
