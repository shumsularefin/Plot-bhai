import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IndexSection } from '../src/modules/ftir/IndexSection';
import { bandIndexResult, indexSettings } from '../src/modules/ftir/bandIndex';
import { initialFtirData, processingFor, type FtirData } from '../src/modules/ftir/data';
import { methodsText } from '../src/modules/ftir/methodsText';
import { matchRows } from '../src/modules/ftir/references';
import { ftirSession } from '../src/modules/ftir/session';
import type { FtirSpectrum } from '../src/core/ftir/types';

vi.mock('../src/ui/plot/PlotPanel', async (original) => ({
  ...(await original<object>()),
  PlotPanel: () => null,
}));
afterEach(cleanup);

const x = Float64Array.from({ length: 1801 }, (_, i) => 400 + 2 * i);
/** Made-up polymer: a scissoring band of area 20·1.0645 and a carbonyl band `ci` times as large. */
const polymer = (id: string, ci: number, shift = 0): FtirSpectrum => ({
  id,
  name: id,
  source: 'text',
  wavenumber: x,
  values: x.map((v) => {
    const g = (c: number, h: number, w: number) =>
      h * Math.exp((-4 * Math.LN2 * (v - c - shift) ** 2) / w ** 2);
    return g(1462, 1, 20) + g(1716, ci, 20) + g(2918, 2, 30);
  }),
  kind: 'absorbance',
  scale: 'fraction',
  kindOrigin: 'user',
  synthetic: false,
  notes: [],
});
const spectra = [polymer('new', 0), polymer('100 h', 0.2), polymer('200 h', 0.4)];

describe('band ratio across samples', () => {
  it('gives the ratio put in, and warns that no baseline is on', () => {
    const index = indexSettings('carbonyl-saub');
    const r = bandIndexResult({ spectra, processing: {}, ...(index && { index }) });
    expect(r?.rows.map((q) => q.ratio?.value)).toEqual([
      expect.closeTo(0, 6),
      expect.closeTo(0.2, 4),
      expect.closeTo(0.4, 4),
    ]);
    expect(r?.noBaseline).toHaveLength(3);
  });

  it('shows the index, plots nothing until the variable is typed, and cites the source', () => {
    let latest: FtirData = { ...initialFtirData, spectra };
    function Harness() {
      const [data, setData] = useState(latest);
      latest = data;
      return <IndexSection data={data} update={(p) => setData({ ...data, ...p } as FtirData)} />;
    }
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Ratio'), { target: { value: 'carbonyl-saub' } });
    const table = screen.getByRole('region', { name: 'Samples compared, scrolls sideways' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByText(/^0\.4/)).toBeTruthy();
    expect(screen.getByText(/no baseline correction is on/)).toBeTruthy();
    expect(methodsText(latest)).toContain('10.1515/epoly-2020-0041');
    fireEvent.change(screen.getByLabelText('Ratio'), { target: { value: '' } });
    expect(methodsText(latest)).not.toContain('epoly');
  });

  it('gives the degree of conversion against the chosen sample', () => {
    const own = indexSettings('own');
    if (!own) throw new Error();
    const index = {
      ...own,
      band: [1680, 1750] as [number, number],
      reference: [1420, 1500] as [number, number],
      conversion: true,
      unreactedId: '200 h',
    };
    const r = bandIndexResult({ spectra, processing: {}, index });
    expect(r?.rows[1]?.conversion?.percent).toBeCloseTo(50, 2);
    expect(r?.rows[2]?.conversion).toBeNull();
  });
});

describe('own references', () => {
  it('ranks the same material above a different one', () => {
    const sample = { wavenumber: x, absorbance: (spectra[1] as FtirSpectrum).values };
    const rows = matchRows(sample, [polymer('other', 0.2, 60), polymer('same', 0.2)], null, null);
    expect(rows.map((r) => r.reference.name)).toEqual(['same', 'other']);
    expect(rows[0]?.score?.spectrum).toBeGreaterThan(0.999);
    expect(rows[1]?.score?.spectrum).toBeLessThan(0.3);
    expect(matchRows(sample, [polymer('same', 0.2)], 1000, 1300)[0]?.score).toBeNull();
  });
});

describe('session', () => {
  it('keeps the index, the variable and the references', () => {
    const index = indexSettings('cellulose-tci');
    const data: FtirData = {
      ...initialFtirData,
      spectra,
      ...(index && { index }),
      variable: { name: 'Time (h)', values: { new: 0 } },
      references: [polymer('ref', 1)],
    };
    const back = ftirSession.parse(ftirSession.serialise({ step: 5, furthest: 5, data }));
    if (!back.ok) throw new Error(back.reason);
    expect(back.state.data.index).toEqual(index);
    expect(back.state.data.variable).toEqual(data.variable);
    expect(back.state.data.references?.[0]?.values).toEqual(data.references?.[0]?.values);
    expect(processingFor(back.state.data, 'ref')).toBeTruthy();
  });
});
