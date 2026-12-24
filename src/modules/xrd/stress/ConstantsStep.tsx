import {
  CUBIC_MATERIALS,
  elasticConstants,
  MATERIALS_SOURCE,
  MODEL_NAMES,
  stiffnessProblem,
  type AveragingModel,
  type CubicStiffness,
} from '../../../core/xrd/stress/elastic';
import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { NumberInput } from '../NumberInput';
import { CellNumber } from '../shared/CellNumber';
import type { StressData } from './data';

const MODELS = Object.keys(MODEL_NAMES) as AveragingModel[];

/** Stress wizard step 3: the reflection and its elastic constants. */
export function ConstantsStep({ data, update }: StepContext<StressData>) {
  const c = data.constants;
  const set = (patch: Partial<StressData['constants']>) =>
    update({ constants: { ...c, ...patch } });
  const setHkl = (i: number, v: number | null) => {
    const hkl = [...data.hkl] as [number, number, number];
    hkl[i] = v === null ? 0 : Math.round(v);
    update({ hkl });
  };
  const problem = c.by === 'crystal' ? stiffnessProblem(c.stiffness) : null;
  const zero = data.hkl.every((v) => v === 0);
  return (
    <div class="clean-step">
      <p>
        The elastic constants turn the measured strain into a stress. They depend on the reflection,
        so use values for this hkl.
      </p>
      <fieldset class="method-choice">
        <legend>
          Elastic constants S₁ and ½S₂{' '}
          <HelpTip term="X-ray elastic constants">
            <p>
              For a material that is elastically the same in every direction, S₁ = −ν/E and ½S₂ = (1
              + ν)/E. Real grains are stiffer along some directions, so each reflection has its own
              values. The best values are measured on your alloy in a bending or tensile test.
            </p>
          </HelpTip>
        </legend>
        <label class="check">
          <input
            type="radio"
            name="stress-constants"
            checked={c.by === 'crystal'}
            onChange={() => set({ by: 'crystal' })}
          />
          Calculate from single-crystal constants (cubic materials)
        </label>
        <label class="check">
          <input
            type="radio"
            name="stress-constants"
            checked={c.by === 'typed'}
            onChange={() => set({ by: 'typed' })}
          />
          Type measured or published values
        </label>
      </fieldset>
      {c.by === 'typed' ? (
        <div class="radiation-fields narrow-fields">
          <NumberInput
            label="S₁ (10⁻⁶ MPa⁻¹)"
            value={c.s1}
            max={0}
            onChange={(s1) => set({ s1 })}
          />
          <NumberInput
            label="½S₂ (10⁻⁶ MPa⁻¹)"
            value={c.halfS2}
            min={0}
            onChange={(halfS2) => set({ halfS2 })}
          />
        </div>
      ) : (
        <>
          <div class="radiation-fields narrow-fields">
            {(['h', 'k', 'l'] as const).map((name, i) => (
              <div key={name} class="inline-field">
                <span>{name}</span>
                <CellNumber
                  label={`Reflection index ${name}`}
                  value={data.hkl[i] as number}
                  min={-20}
                  max={20}
                  onChange={(v) => setHkl(i, v)}
                />
              </div>
            ))}
          </div>
          <div class="radiation-fields narrow-fields">
            <label class="inline-field">
              Material
              <select
                value={c.material}
                onChange={(e) => {
                  const id = e.currentTarget.value;
                  const found = CUBIC_MATERIALS.find((m) => m.id === id);
                  set({
                    material: id,
                    ...(found && {
                      stiffness: { c11: found.c11, c12: found.c12, c44: found.c44 },
                    }),
                  });
                }}
              >
                {CUBIC_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
                <option value="own">Own values</option>
              </select>
            </label>
            {(['c11', 'c12', 'c44'] as const).map((key) => (
              <NumberInput
                key={key}
                label={`C${key.slice(1)} (GPa)`}
                value={c.stiffness[key]}
                onChange={(v) =>
                  v !== null &&
                  set({
                    material: 'own',
                    stiffness: { ...c.stiffness, [key]: v } as CubicStiffness,
                  })
                }
              />
            ))}
          </div>
          <p class="field-hint">
            The list holds pure elements at room temperature ({MATERIALS_SOURCE}). An alloy differs
            by several percent or more.
          </p>
          {zero && (
            <p class="message is-error">
              <strong>Problem:</strong> h, k and l cannot all be 0.
            </p>
          )}
          {problem && (
            <p class="message is-error">
              <strong>Problem:</strong> {problem}
            </p>
          )}
          {!problem && !zero && (
            <div
              class="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Elastic constants by model, scrolls sideways"
            >
              <table class="peak-table">
                <thead>
                  <tr>
                    <th scope="col">Model for the grains</th>
                    <th scope="col">S₁ (10⁻⁶ MPa⁻¹)</th>
                    <th scope="col">½S₂ (10⁻⁶ MPa⁻¹)</th>
                  </tr>
                </thead>
                <tbody>
                  {MODELS.map((m) => {
                    const v = elasticConstants(c.stiffness, data.hkl, m);
                    return (
                      <tr key={m}>
                        <td>
                          <label class="check">
                            <input
                              type="radio"
                              name="stress-model"
                              checked={c.model === m}
                              onChange={() => set({ model: m })}
                            />
                            {MODEL_NAMES[m]}
                          </label>
                        </td>
                        <td>{v?.s1.toFixed(3)}</td>
                        <td>{v?.halfS2.toFixed(3)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p class="field-hint">
            Reuss and Voigt are the two limits. Kröner and Hill lie between them and are usually
            nearest to measured values.
          </p>
        </>
      )}
      <details>
        <summary>Strain-free spacing d₀</summary>
        <p class="field-hint">
          Normally left empty: the spacing at ψ = 0 is used instead, which changes the stress by
          only about 0.1 %.
        </p>
        <NumberInput label="d₀ (Å)" value={data.d0} min={0} onChange={(d0) => update({ d0 })} />
      </details>
    </div>
  );
}
