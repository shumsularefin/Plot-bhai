import { useState } from 'preact/hooks';
import type { CifRadiation } from '../../core/xrd/export/refinementCif';
import { phaseReference } from '../../core/xrd/reference/source';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { RietveldResult } from '../../core/xrd/rietveld/refine';
import { downloadBlob, fileStem } from '../../ui/plot/export';
import { SOFTWARE } from '../../ui/software';
import { ATOMIC_WEIGHTS } from './atomicWeights';
import { cifOf } from './densityClient';

interface RefinementCifButtonsProps {
  result: RietveldResult;
  phases: readonly ReferencePhase[];
  methods: string;
  radiation: CifRadiation;
  capillary: boolean;
  bondTolerance: number;
}

/** One button per phase with atoms: the refinement as a CIF with standard uncertainties. */
export function RefinementCifButtons(props: RefinementCifButtonsProps) {
  const { result, phases } = props;
  const [error, setError] = useState('');
  const save = async (reference: ReferencePhase, fit: RietveldResult['phases'][number]) => {
    if (!reference.structure) return;
    setError('');
    const text = await cifOf({
      name: reference.name,
      formula: reference.formula,
      spaceGroup: reference.spaceGroup,
      crystalSystem: reference.crystalSystem,
      structure: reference.structure,
      phase: fit,
      result,
      radiation: props.radiation,
      weights: ATOMIC_WEIGHTS,
      bondTolerance: props.bondTolerance,
      software: SOFTWARE,
      methods: props.methods,
      source: phaseReference(reference),
      date: new Date().toISOString().slice(0, 10),
      capillary: props.capillary,
    });
    if (typeof text === 'string')
      downloadBlob(
        new Blob([text], { type: 'chemical/x-cif' }),
        `${fileStem(reference.name)}-refined.cif`,
      );
    else setError(`The CIF could not be written: ${text.error}.`);
  };
  const rows = result.phases.flatMap((fit) => {
    const reference = phases.find((p) => p.id === fit.id);
    return reference?.structure ? [{ fit, reference }] : [];
  });
  return (
    <>
      {rows.map(({ fit, reference }) => (
        <button
          key={fit.id}
          type="button"
          class="btn"
          title="Cell, atoms and bonds with standard uncertainties, reflections and the refined pattern"
          onClick={() => void save(reference, fit)}
        >
          Download {rows.length > 1 ? `${reference.name} ` : ''}refinement CIF
        </button>
      ))}
      {error && (
        <p class="message is-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
