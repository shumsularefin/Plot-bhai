import { useEffect, useState } from 'preact/hooks';
import { parseTypedNumbers } from '../../../core/xrd/parsers/numbers';
import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { NumberInput } from '../NumberInput';
import { CellNumber } from '../shared/CellNumber';
import { epitaxyOf } from './analysis';
import type { FilmData } from './data';

/** Typed peak positions of an epitaxial film, its substrate and superlattice satellites. */
export function EpitaxySetup({ data, update }: StepContext<FilmData>) {
  const e = data.epitaxy;
  const set = (patch: Partial<FilmData['epitaxy']>) => update({ epitaxy: { ...e, ...patch } });
  const a = e.asymmetric;
  const [text, setText] = useState(e.satellites.join(', '));
  useEffect(() => {
    setText((now) =>
      JSON.stringify(parseTypedNumbers(now)) === JSON.stringify(e.satellites)
        ? now
        : e.satellites.join(', '),
    );
  }, [e.satellites]);
  const typed = parseTypedNumbers(text);
  const outcome = epitaxyOf(data);
  return (
    <>
      <h3 class="export-title">Cubic film on a cubic (001) substrate</h3>
      <p class="field-hint">
        Use Kα1 peak positions of the same scan for film and substrate. The substrate peak corrects
        the zero of the angle.
      </p>
      <div class="radiation-fields narrow-fields">
        <NumberInput
          label="Substrate lattice parameter (Å)"
          value={e.substrateA}
          min={0}
          max={50}
          onChange={(substrateA) => set({ substrateA })}
        />
        <NumberInput
          label="l of the 00l reflection"
          value={e.l}
          min={0}
          max={20}
          onChange={(l) => set({ l })}
        />
        <NumberInput
          label="Substrate 2θ (°)"
          value={e.substrateTwoTheta}
          min={0}
          max={180}
          onChange={(substrateTwoTheta) => set({ substrateTwoTheta })}
        />
        <NumberInput
          label="Film 2θ (°)"
          value={e.filmTwoTheta}
          min={0}
          max={180}
          onChange={(filmTwoTheta) => set({ filmTwoTheta })}
        />
        <NumberInput
          label="Poisson’s ratio"
          value={e.poisson}
          min={0}
          max={0.5}
          onChange={(poisson) => set({ poisson })}
          help={
            <HelpTip term="Poisson’s ratio">
              <p>
                For a (001) film along the cube axes, ν = C12/(C11 + C12). About 0.28 for Si and
                0.31 for GaAs.
              </p>
            </HelpTip>
          }
        />
      </div>
      <h3 class="export-title">
        Asymmetric film reflection (optional){' '}
        <HelpTip term="asymmetric reflection">
          <p>
            A reflection with h or k other than 0, for example 224. It holds the in-plane lattice
            parameter, without which the relaxation cannot be known. Average the positions at
            grazing incidence and grazing exit to remove the tilt of the film.
          </p>
        </HelpTip>
      </h3>
      <div class="radiation-fields narrow-fields">
        {(['h', 'k', 'l'] as const).map((k) => (
          <div key={k} class="inline-field">
            <span>{k}</span>
            <CellNumber
              label={`Asymmetric reflection ${k}`}
              value={a[k]}
              min={-20}
              max={20}
              onChange={(v) => set({ asymmetric: { ...a, [k]: v } })}
            />
          </div>
        ))}
        <NumberInput
          label="2θ (°)"
          value={a.twoTheta}
          min={0}
          max={180}
          onChange={(twoTheta) => set({ asymmetric: { ...a, twoTheta } })}
        />
      </div>
      {outcome && !outcome.ok && (
        <p class="message is-warning">
          <strong>Check:</strong> {outcome.error}
        </p>
      )}
      <h3 class="export-title">Superlattice satellites or Laue fringes (optional)</h3>
      <label class="inline-field">
        Positions of neighbouring orders, 2θ in degrees, separated by commas
        <input
          type="text"
          inputMode="decimal"
          value={text}
          onInput={(ev) => {
            setText(ev.currentTarget.value);
            const values = parseTypedNumbers(ev.currentTarget.value);
            if (values && values.every((v) => v > 0 && v < 180)) set({ satellites: values });
          }}
        />
      </label>
      {typed === null && (
        <p class="message is-warning">
          <strong>Check:</strong> give numbers only.
        </p>
      )}
      <p class="field-hint">
        Give at least three in a row without a missing order. Satellites give the period of the
        superlattice, Laue fringes beside a film peak the thickness of the film.
      </p>
    </>
  );
}
