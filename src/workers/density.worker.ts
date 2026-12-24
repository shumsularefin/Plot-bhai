import type { Cell, FormFactors } from '../core/xrd/reference/powder';
import type { StoredStructure } from '../core/xrd/reference/types';
import type { RietveldPhaseResult } from '../core/xrd/rietveld/refine';
import {
  cellOf,
  finalStructure,
  refinementCif,
  type RefinementCifInput,
} from '../core/xrd/export/refinementCif';
import { densityMaps, type DensityResult } from '../core/xrd/structure/density';
import { structureFactors, type StructureFactorList } from '../core/xrd/structure/structureFactors';
import scattering from '../../data/reference/scattering-factors.json';
import covalent from '../../data/reference/covalent-radii.json';

/** A refined phase and the structure it started from (null for a cell from indexing). */
export interface PhaseRequest {
  phase: RietveldPhaseResult;
  crystalSystem: string;
  structure: StoredStructure | null;
}

export interface PhaseDensity {
  cell: Cell;
  /** Refined structure as the pattern saw it, or null. */
  structure: StoredStructure | null;
  list: StructureFactorList;
  /** Maps and difference peaks, or null without a structure. */
  density: DensityResult | null;
}

export type CifSettings = Omit<RefinementCifInput, 'factors' | 'radii' | 'factorsList'>;

export type DensityRequest =
  | { id: number; kind: 'maps'; request: PhaseRequest }
  | { id: number; kind: 'cif'; cif: CifSettings };

export type DensityResponse =
  | { id: number; kind: 'maps'; result: PhaseDensity }
  | { id: number; kind: 'cif'; text: string }
  | { id: number; kind: 'error'; error: string };

const factors = (scattering as unknown as { factors: FormFactors }).factors;

// Typed locally because the DOM and WebWorker type libraries cannot be loaded together.
interface WorkerScope {
  onmessage: ((event: MessageEvent<DensityRequest>) => void) | null;
  postMessage(message: DensityResponse): void;
}
const scope = self as unknown as WorkerScope;

function factorsOf({ phase, crystalSystem, structure }: PhaseRequest) {
  const cell = cellOf(phase);
  const refined = structure && finalStructure(structure, phase);
  const list = structureFactors({
    cell,
    crystalSystem,
    structure: refined,
    reflections: phase.reflections,
    leBail: phase.leBail,
    factors,
  });
  return { cell, structure: refined, list };
}

function answer(request: DensityRequest): DensityResponse {
  const { id } = request;
  if (request.kind === 'cif') {
    const { cif } = request;
    const { list } = factorsOf(cif);
    return {
      id,
      kind: 'cif',
      text: refinementCif({ ...cif, factors, radii: covalent.radii, factorsList: list }),
    };
  }
  const { cell, structure, list } = factorsOf(request.request);
  const density =
    structure && list.rows.length > 0 ? densityMaps({ cell, structure, factors, list }) : null;
  return { id, kind: 'maps', result: { cell, structure, list, density } };
}

scope.onmessage = ({ data }) => {
  try {
    scope.postMessage(answer(data));
  } catch (e) {
    scope.postMessage({
      id: data.id,
      kind: 'error',
      error: e instanceof Error ? e.message : 'unknown problem',
    });
  }
};
