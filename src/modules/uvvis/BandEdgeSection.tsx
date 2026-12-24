import { WATER_POTENTIALS } from '../../core/uvvis/bandEdges';
import { formatNumber } from '../../core/xrd/parsers/numbers';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import { downloadCsv } from '../xrd/csv';
import { NumberInput } from '../xrd/NumberInput';
import type { CompoundChoice, UvvisData } from './data';
import { edgeRow, EDGE_SOURCE } from './extras';
import type { GapComparison } from './gapMethods';
import '../shared/SampleTrend.css';

/** Results: rough band edge positions from the formula of each sample and its band gap. */
export function BandEdgeSection({
  comparisons,
  data,
  update,
}: { comparisons: GapComparison[] } & Pick<StepContext<UvvisData>, 'data' | 'update'>) {
  const rows = comparisons.map((c) => edgeRow(data, c));
  const change = (id: string, patch: Partial<CompoundChoice>) =>
    update({
      compounds: {
        ...data.compounds,
        [id]: { formula: '', chiEv: null, ...data.compounds?.[id], ...patch },
      },
    });
  const problems = rows.flatMap((r) => (r.problem ? [`${r.spectrum.name}: ${r.problem}`] : []));
  const notes = [...new Set(rows.flatMap((r) => (r.edges && r.note ? [r.note] : [])))];
  const done = rows.filter((r) => r.edges);
  return (
    <details class="advanced">
      <summary>Band edge positions (rough estimate)</summary>
      <div class="advanced-body">
        <p class="message is-warning">
          <strong>Rough estimate:</strong> these positions come from the chemical formula and the
          band gap only, not from a measurement of the energy levels. Errors of a few tenths of a
          volt are normal. Measure them (Mott–Schottky, or UPS and XPS) before you rest a conclusion
          on them.
        </p>
        <p>
          Type the formula of each sample.{' '}
          <HelpTip term="band edges from electronegativity">
            <p>
              X is the geometric mean of the absolute electronegativities of the atoms. The
              conduction band edge is E(CB) = X − 4.5 eV − Eg/2 and the valence band edge is E(VB) =
              E(CB) + Eg, in volts against the normal hydrogen electrode (Butler and Ginley 1978).
            </p>
            <p>
              For oxides the result belongs to the pH at which the surface has no charge; the edges
              of most oxides move by about 0.059 V per pH unit. Dopants, particle size and adsorbed
              species are not included.
            </p>
          </HelpTip>
        </p>
        <div
          class="table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Band edges, scrolls sideways"
        >
          <table class="peak-table sample-table">
            <thead>
              <tr>
                <th scope="col">Sample</th>
                <th scope="col">Formula</th>
                <th scope="col">Your own X (eV)</th>
                <th scope="col">X (eV)</th>
                <th scope="col">
                  E<sub>g</sub> (eV)
                </th>
                <th scope="col">E(CB) (V vs NHE)</th>
                <th scope="col">E(VB) (V vs NHE)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.spectrum.id}>
                  <th scope="row">{r.spectrum.name}</th>
                  <td>
                    <input
                      type="text"
                      aria-label={`Formula of ${r.spectrum.name}`}
                      value={r.choice.formula}
                      placeholder="for example TiO2"
                      onInput={(e) => change(r.spectrum.id, { formula: e.currentTarget.value })}
                    />
                  </td>
                  <td>
                    <NumberInput
                      label={`Your own X for ${r.spectrum.name} (eV)`}
                      value={r.choice.chiEv}
                      min={0}
                      max={12}
                      onChange={(chiEv) => change(r.spectrum.id, { chiEv })}
                    />
                  </td>
                  <td>{r.chiEv === null ? '–' : formatNumber(r.chiEv, 2)}</td>
                  <td>{r.egEv.toFixed(2)}</td>
                  <td>{r.edges ? signed(r.edges.conductionV) : '–'}</td>
                  <td>{r.edges ? signed(r.edges.valenceV) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {problems.map((p) => (
          <p key={p} class="message is-warning">
            <strong>Check:</strong> {p}
          </p>
        ))}
        {notes.map((text) => (
          <p key={text} class="message is-info">
            <strong>Note:</strong> {text}
          </p>
        ))}
        {done.length > 0 && (
          <p class="field-hint">
            For comparison, at pH 0: H⁺/H₂ at {WATER_POTENTIALS.hydrogen.toFixed(2)} V and O₂/H₂O at
            +{WATER_POTENTIALS.oxygen.toFixed(2)} V.
          </p>
        )}
        <div class="export-actions">
          <button
            type="button"
            class="btn"
            disabled={done.length === 0}
            onClick={() =>
              downloadCsv(
                'uvvis-band-edges',
                `Rough band edge estimates, not measured: E(CB) = X - 4.5 eV - Eg/2, E(VB) = E(CB) + Eg, V vs NHE. ${EDGE_SOURCE}`,
                done,
                [
                  { header: 'Sample', value: (r) => r.spectrum.name },
                  { header: 'Formula', value: (r) => r.choice.formula },
                  { header: 'X (eV)', value: (r) => r.chiEv ?? '' },
                  {
                    header: 'X from',
                    value: (r) => (r.choice.chiEv !== null ? 'typed by user' : 'formula'),
                  },
                  { header: 'Eg (eV)', value: (r) => r.egEv },
                  { header: 'E(CB) (V vs NHE)', value: (r) => r.edges?.conductionV ?? '' },
                  { header: 'E(VB) (V vs NHE)', value: (r) => r.edges?.valenceV ?? '' },
                ],
              )
            }
          >
            Download band edges (CSV)
          </button>
        </div>
      </div>
    </details>
  );
}

const signed = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(2)}`;
