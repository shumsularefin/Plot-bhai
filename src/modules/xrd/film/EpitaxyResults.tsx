import { periodFromSatellites } from '../../../core/xrd/film/epitaxy';
import { effectiveWavelengthA } from '../../../core/xrd/radiation';
import { formatWithSigma } from '../../../ui/format';
import type { StepContext } from '../../../ui/wizard/types';
import { downloadCsv } from '../csv';
import { TableBox } from '../MethodDetails';
import { MethodsBox } from '../shared/MethodsBox';
import { epitaxyOf } from './analysis';
import type { FilmData } from './data';
import { GoTo } from './GoTo';
import { epitaxyMethodsText } from './methodsText';

/** Epitaxial strain, relaxation and the superlattice period. */
export function EpitaxyResults({ data }: StepContext<FilmData>) {
  const outcome = epitaxyOf(data);
  const period = periodFromSatellites(
    data.epitaxy.satellites,
    effectiveWavelengthA(data.radiation),
  );
  if ((outcome && !outcome.ok) || (!outcome && !period))
    return (
      <div class="message is-error">
        <p>{outcome && !outcome.ok ? outcome.error : 'No peak positions are typed yet.'}</p>
        <GoTo to="setup" />
      </div>
    );
  const r = outcome?.ok ? outcome.result : null;
  const rows: [string, string][] = r
    ? [
        ['Lattice parameter normal to the surface (Å)', r.normal.toFixed(4)],
        ...(r.inPlane !== null && r.relaxed !== null && r.mismatch !== null
          ? ([
              ['Lattice parameter in the plane (Å)', r.inPlane.toFixed(4)],
              ['Lattice parameter without strain (Å)', r.relaxed.toFixed(4)],
              ['Mismatch to the substrate (%)', (100 * r.mismatch).toFixed(3)],
              [
                'Relaxation (%)',
                r.relaxation === null
                  ? 'not defined, the mismatch is too small'
                  : (100 * r.relaxation).toFixed(1),
              ],
              ['Strain in the plane (%)', (100 * ((r.inPlane - r.relaxed) / r.relaxed)).toFixed(3)],
            ] satisfies [string, string][])
          : ([
              ['Without strain, if the film is fully strained (Å)', r.ifStrained.toFixed(4)],
              ['Without strain, if the film is fully relaxed (Å)', r.ifRelaxed.toFixed(4)],
            ] satisfies [string, string][])),
        ['Offset taken off 2θ (°)', r.offset.toFixed(4)],
      ]
    : [];
  if (period)
    rows.push([
      'Superlattice period or fringe thickness (nm)',
      formatWithSigma(period.period / 10, period.sigma / 10),
    ]);
  return (
    <>
      {r && (
        <p class="message is-info result-lead" role="note">
          {r.relaxation !== null && r.relaxed !== null ? (
            <>
              The film is <strong>{(100 * r.relaxation).toFixed(0)} % relaxed</strong>; its lattice
              parameter without strain is {r.relaxed.toFixed(4)} Å.
            </>
          ) : r.inPlane === null ? (
            <>
              Without an asymmetric reflection the strain is not known. The lattice parameter
              without strain lies between {Math.min(r.ifStrained, r.ifRelaxed).toFixed(4)} and{' '}
              {Math.max(r.ifStrained, r.ifRelaxed).toFixed(4)} Å.
            </>
          ) : (
            'Film and substrate have the same lattice parameter within what the peaks can show, so a relaxation has no meaning.'
          )}
        </p>
      )}
      {r?.relaxation != null && (r.relaxation < -0.1 || r.relaxation > 1.1) && (
        <p class="message is-warning">
          <strong>Check:</strong> the relaxation should lie between 0 and 100 %. Check the peak
          positions, or whether film and substrate cooled with different expansion.
        </p>
      )}
      {period && (
        <p class="message is-info" role="note">
          Period or fringe thickness {formatWithSigma(period.period / 10, period.sigma / 10)} nm. No
          peak lies further than {period.worst.toFixed(3)}° from the straight line.
        </p>
      )}
      {period && period.worst > 0.05 && (
        <p class="message is-warning">
          <strong>Check:</strong> the positions are not evenly spaced. An order may be missing or
          one of the peaks belongs to something else.
        </p>
      )}
      <p class="field-hint">
        The strain values carry the errors of the typed peak positions, which this page does not
        know. As a guide, an error of 0.01° in 2θ near 70° changes a lattice parameter by about
        0.0007 Å.
      </p>
      <div class="key-values">
        <TableBox
          label="Strain and period"
          onExport={() =>
            downloadCsv(
              'epitaxial-film',
              'Cubic film on a cubic (001) substrate and superlattice period, from typed peak positions.',
              rows,
              [
                { header: 'Quantity', value: (row) => row[0] },
                { header: 'Value', value: (row) => row[1] },
              ],
            )
          }
        >
          <tbody>
            {rows.map(([name, value]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      </div>
      <MethodsBox text={epitaxyMethodsText(data, r, period)} />
    </>
  );
}
