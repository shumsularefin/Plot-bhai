import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { NumberInput } from '../NumberInput';
import type { FilmData } from './data';

/** Rocking curve settings: the instrument width and the Burgers vectors. */
export function RockingSetup({ data, update }: StepContext<FilmData>) {
  const { rocking } = data;
  const set = (patch: Partial<FilmData['rocking']>) =>
    update({ rocking: { ...rocking, ...patch } });
  return (
    <>
      <h3 class="export-title">Instrument width</h3>
      <NumberInput
        label="FWHM of the instrument (°)"
        value={rocking.instrument}
        min={0}
        max={2}
        onChange={(instrument) => set({ instrument })}
        help={
          <HelpTip term="instrument width">
            <p>
              The width a perfect crystal shows on the same instrument, for example a silicon wafer
              at a nearby angle. It is taken off as for two Gaussians. Left empty, the measured
              width is used, which is then an upper limit.
            </p>
          </HelpTip>
        }
      />
      <h3 class="export-title">Dislocation density (optional)</h3>
      <div class="radiation-fields narrow-fields">
        <NumberInput
          label="Burgers vector, screw (Å)"
          value={rocking.screwA}
          min={0}
          max={50}
          onChange={(screwA) => set({ screwA })}
        />
        <NumberInput
          label="Burgers vector, edge (Å)"
          value={rocking.edgeA}
          min={0}
          max={50}
          onChange={(edgeA) => set({ edgeA })}
        />
      </div>
      <p class="field-hint">
        For a (0001) film such as GaN: screw dislocations have the length of c (5.185 Å for GaN) and
        tilt the crystal, seen in a symmetric 00l reflection; edge dislocations have the length of a
        (3.189 Å for GaN) and twist it, seen in a steeply inclined reflection measured in skew
        geometry. Leave these empty for other films.
      </p>
    </>
  );
}
