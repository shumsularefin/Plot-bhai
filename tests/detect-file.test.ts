import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectBytes, detectFile } from '../src/ui/start/detectFile';
import { exampleDscTable, exampleStaTable } from '../src/core/thermal/synthetic';
import { exampleTgaTable } from '../src/core/thermal/synthetic';
import type { ThermalTable } from '../src/core/thermal/types';
import { uvvisSession } from '../src/modules/uvvis/session';
import { initialUvvisData } from '../src/modules/uvvis/data';
import { serialiseSession } from '../src/modules/xrd/session';
import { initialXrdData } from '../src/modules/xrd/data';
import { dmFile } from './helpers/dmFile';

const fixture = (path: string) => new Uint8Array(readFileSync(`tests/${path}`));
const text = (s: string) => new TextEncoder().encode(s);

/** The place a file goes without asking, the places offered ("ask …"), or "none". */
async function where(name: string, bytes: Uint8Array): Promise<string> {
  const found = await detectBytes(name, bytes);
  if (found.session) return `session ${found.session}`;
  if (found.matches.length === 0) return 'none';
  return `${found.sure ? '' : 'ask '}${found.matches.map((m) => m.to).join(' ')}`;
}

/** Rows of x from `from` to `to` with y(x). */
function rows(
  from: number,
  to: number,
  step: number,
  y: (x: number, i: number) => number,
  separator = ',',
): string {
  const n = Math.round((to - from) / step);
  return Array.from({ length: n + 1 }, (_, i) => {
    const x = from + i * step;
    return `${Number(x.toFixed(4))}${separator}${Number(y(x, i).toFixed(4))}`;
  }).join('\n');
}
const peaks = (x: number, i: number) => 100 + (i % 7) + 900 * Math.exp(-(((x - 36) / 0.2) ** 2));
const bands = (x: number) => 0.05 + 0.8 * Math.exp(-(((x - 1700) / 20) ** 2));
const edge = (x: number) => 1.2 / (1 + Math.exp((x - 380) / 12));
const massLoss = (t: number) => 100 - 38 / (1 + Math.exp((420 - t) / 25));

const csv = (table: ThermalTable, units = table.names) =>
  [
    units.join(';'),
    ...Array.from(table.columns[0] ?? [], (_, r) =>
      table.columns.map((c) => (c[r] as number).toFixed(4)).join(';'),
    ),
  ].join('\n');

describe('detecting files of this repository', () => {
  const cases: [string, string][] = [
    ['fixtures-real/rigaku_powder.rasx', 'xrd'],
    ['fixtures-real/rigaku_zno_counts.rasx', 'xrd'],
    ['fixtures-real/bruker_absorber.brml', 'xrd'],
    ['fixtures-real/bruker_locked_coupled.brml', 'xrd'],
    ['fixtures-real/bruker4_diffrac_eva.raw', 'xrd'],
    ['fixtures-real/bruker4_v5converter.raw', 'xrd'],
    ['fixtures-real/nist_srm660c_lab6.cif', 'xrd'],
    ['fixtures-real/spectra/omnic_sample1.spa', 'ftir'],
    ['fixtures-real/spectra/opus_peach_juice.0', 'ftir'],
    ['fixtures-real/spectra/opus_peach_juice.dpt', 'ftir'],
    ['fixtures-real/spectra/perkinelmer_absorbance.sp', 'ftir'],
    ['fixtures-real/spectra/perkinelmer_transmittance.sp', 'ftir'],
    ['fixtures-real/spectra/galactic_Ft-ir.spc', 'ftir'],
    ['fixtures-real/spectra/galactic_nir.spc', 'uvvis'],
    ['fixtures-real/uvvis/DRS_TiO2_annealed_at_200_oC.csv', 'uvvis'],
    ['fixtures-real/uvvis/DRS_TiO2_annealed_at_300_oC.csv', 'uvvis'],
    ['fixtures/xrd/list-counts.xrdml', 'xrd'],
    ['fixtures/xrd/single.ras', 'xrd'],
    ['fixtures/xrd/header-row.csv', 'xrd'],
    ['fixtures/xrd/basic.xy', 'xrd'],
    ['fixtures/validation/anatase-tch.xy', 'xrd'],
    ['fixtures/validation/cofe2o4-capillary.xy', 'xrd'],
    ['fixtures/validation/zno-series-0.xy', 'xrd'],
    ['../data/polymers/peo.cif', 'cif'],
    ['../scripts/cif-cache/1577381.cif', 'cif'],
    ['fixtures/validation/particles.pgm', 'none'],
    ['fixtures/validation/tables.json', 'none'],
    ['fixtures/xrd/one-column.txt', 'none'],
  ];
  it.each(cases)('%s goes to %s', async (path, to) => {
    expect(await where(path.split('/').at(-1) as string, fixture(path))).toBe(to);
  });

  it('asks about short columns without a heading', async () => {
    for (const name of ['point-number.csv', 'radians.xy', 'goes-backwards.xy'])
      expect((await detectBytes(name, fixture(`fixtures/xrd/${name}`))).sure).toBe(false);
  });
});

describe('column headings', () => {
  const cases: [string, string, string][] = [
    ['2θ in UTF-8', `2θ (°),Intensity\n${rows(20, 30, 0.02, peaks)}`, 'xrd'],
    ['two theta', `Two-Theta (deg)\tCounts\n${rows(20, 30, 0.02, peaks, '\t')}`, 'xrd'],
    [
      'a HighScore export',
      `[Measurement conditions]\nK-Alpha1 wavelength,1.5405980\nAnode material,Cu\n[Scan points]\nAngle,Intensity\n${rows(20, 30, 0.02, peaks)}`,
      'xrd',
    ],
    ['wavenumber, rising', `Wavenumber (cm-1),Absorbance\n${rows(400, 4000, 4, bands)}`, 'ftir'],
    ['cm⁻¹ alone', `cm⁻¹,%T\n${rows(650, 1800, 2, (x) => 100 - 50 * bands(x))}`, 'ftir'],
    ['wavelength', `Wavelength (nm),Abs\n${rows(300, 500, 1, edge)}`, 'uvvis'],
    ['nm', `nm;A\n${rows(300, 500, 1, edge, ';')}`, 'uvvis'],
    ['a TGA heading', `Temperature (°C),Weight (%)\n${rows(30, 800, 1, massLoss)}`, 'tga'],
    ['a Netzsch heading', `##Temp./°C;Mass/%\n${rows(30, 800, 1, massLoss, ';')}`, 'tga'],
    [
      'time first',
      `Time (min),Temperature (°C),Weight (mg)\n${Array.from({ length: 60 }, (_, i) => `${i},${30 + 10 * i},${massLoss(30 + 10 * i).toFixed(3)}`).join('\n')}`,
      'tga',
    ],
    ['a DSC heading', `Temp./°C;DSC/(mW/mg)\n${rows(30, 250, 0.5, Math.sin, ';')}`, 'dsc'],
  ];
  it.each(cases)('%s', async (_, body, to) => {
    expect(await where('data.txt', text(body))).toBe(to);
  });

  it('reads the example runs of the thermal tools, also in Latin-1', async () => {
    expect(await where('run.csv', text(csv(exampleTgaTable())))).toBe('tga');
    expect(await where('run.csv', text(csv(exampleDscTable())))).toBe('dsc');
    // Mass and heat flow in one file: both tools can use it.
    expect(await where('run.csv', text(csv(exampleStaTable())))).toBe('ask tga dsc');
    const latin1 = Uint8Array.from(
      `Temperatur/°C;Masse/mg\n${rows(30, 800, 1, massLoss, ';')}`,
      (c) => c.charCodeAt(0),
    );
    expect(await where('run.txt', latin1)).toMatch(/tga/);
  });

  it('does not trust a heading the numbers contradict', async () => {
    const micrometres = `Wavelength (µm),T\n${rows(2.5, 25, 0.1, () => 50)}`;
    const found = await detectBytes('ir.csv', text(micrometres));
    expect(found.sure).toBe(false);
    expect(found.what).toMatch(/2\.5 to 25/);
    expect(found.matches.some((m) => m.to === 'uvvis')).toBe(false);
  });

  it('uses a technique named above the table', async () => {
    expect(await where('a.txt', text(`FTIR of chitosan film\n${rows(650, 2000, 2, bands)}`))).toBe(
      'ftir',
    );
    expect(await where('a.txt', text(`Raman spectrum\n${rows(200, 3500, 2, bands)}`))).toBe('none');
  });
});

describe('columns without a heading', () => {
  it('opens clear ranges, whatever the extension says', async () => {
    expect(await where('sample.csv', text(rows(5, 120, 0.02, peaks)))).toBe('xrd');
    expect(await where('sample.xy', text(rows(4000, 400, -4, bands)))).toBe('ftir');
    expect(await where('sample.xy', text(rows(1100, 200, -1, edge)))).toBe('uvvis');
    expect(await where('sample.dpt', text(rows(200, 1100, 1, edge)))).toBe('uvvis');
  });

  it('asks when other data share the range, the likeliest first, with the range as reason', async () => {
    // Rising from 400 to 4000: an infrared or a Raman spectrum, or a time in seconds.
    const rising = await detectBytes('a.csv', text(rows(400, 4000, 4, bands)));
    expect(rising.sure).toBe(false);
    expect(rising.matches[0]).toEqual({
      to: 'ftir',
      reason: 'The x values run from 400 to 4000, as an infrared spectrum in cm⁻¹ does.',
    });
    expect(rising.others).toContain('xrd');
    // A mass falling with temperature.
    expect(await where('a.csv', text(rows(30, 800, 1, massLoss)))).toMatch(/^ask tga/);
    expect(await where('a.csv', text(rows(200, 800, 1, massLoss)))).toMatch(/^ask .*tga/);
    // Heat flow with both signs.
    expect(await where('a.csv', text(rows(20, 280, 0.5, Math.sin)))).toMatch(/^ask .*dsc/);
    // A slow scan of a DSC or a diffraction pattern scaled to 1.
    expect(await where('a.txt', text(rows(20, 80, 0.02, (x, i) => peaks(x, i) / 1000)))).toMatch(
      /^ask xrd/,
    );
    // Point numbers and seconds start at 0.
    expect((await detectBytes('a.csv', text(rows(0, 120, 0.05, peaks)))).sure).toBe(false);
  });

  it('says so when nothing fits', async () => {
    const found = await detectBytes('a.csv', text(rows(20000, 90000, 100, Math.sin)));
    expect(found.matches).toEqual([]);
    expect(found.what).toMatch(/fits none of the tools/);
    expect(found.others).toHaveLength(5);
  });
});

describe('JCAMP-DX', () => {
  const jdx = (type: string, units: string, from: number, to: number) =>
    [
      '##TITLE=Test',
      type && `##DATA TYPE=${type}`,
      `##XUNITS=${units}`,
      '##YUNITS=ABSORBANCE',
      `##FIRSTX=${from}`,
      `##LASTX=${to}`,
      '##NPOINTS=20',
      '##XYDATA=(X++(Y..Y))',
      ...Array.from({ length: 20 }, (_, i) => `${from + ((to - from) * i) / 19} ${i / 20}`),
      '##END=',
    ]
      .filter(Boolean)
      .join('\n');
  it.each([
    ['INFRARED SPECTRUM', '1/CM', 4000, 400, 'ftir'],
    ['UV/VIS SPECTRUM', 'NANOMETERS', 200, 800, 'uvvis'],
    ['UV/VIS SPECTRUM', '1/CM', 50000, 12500, 'uvvis'],
    ['', '1/CM', 4000, 400, 'ftir'],
    ['', 'NANOMETERS', 200, 800, 'uvvis'],
    ['', 'MICROMETERS', 2.5, 25, 'ftir'],
    ['', 'NANOMETERS', 900, 2500, 'ask ftir uvvis'],
    ['RAMAN SPECTRUM', '1/CM', 100, 3500, 'none'],
    ['NMR SPECTRUM', 'HZ', 0, 5000, 'none'],
  ])('%s against %s from %d to %d: %s', async (type, units, from, to, expected) => {
    expect(await where('spectrum.csv', text(jdx(type, units, from, to)))).toBe(expected);
  });
});

/** A little-endian TIFF of one grey pixel per strip byte, with extra text and number fields. */
function tiff(extra: [number, string | number][]): Uint8Array {
  const entries: [number, number, number, number | string][] = [
    [256, 3, 1, 4],
    [257, 3, 1, 4],
    [258, 3, 1, 8],
    [259, 3, 1, 1],
    [262, 3, 1, 1],
    [273, 4, 1, 8],
    [277, 3, 1, 1],
    [278, 3, 1, 4],
    [279, 4, 1, 16],
    ...extra.map(([tag, v]): [number, number, number, number | string] =>
      typeof v === 'string' ? [tag, 2, v.length + 1, v] : [tag, 12, 1, v],
    ),
  ];
  entries.sort((a, b) => a[0] - b[0]);
  const at = 24;
  let heap = at + 2 + 12 * entries.length + 4;
  const bytes = new Uint8Array(heap + 2000);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, at, true);
  view.setUint16(at, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const e = at + 2 + 12 * i;
    view.setUint16(e, tag, true);
    view.setUint16(e + 2, type, true);
    view.setUint32(e + 4, count, true);
    if (type === 3) view.setUint16(e + 8, value as number, true);
    else if (type === 4) view.setUint32(e + 8, value as number, true);
    else if (type === 12) {
      view.setUint32(e + 8, heap, true);
      view.setFloat64(heap, value as number, true);
      heap += 8;
    } else {
      const s = text(`${value as string}\0`);
      if (s.length <= 4) bytes.set(s, e + 8);
      else {
        view.setUint32(e + 8, heap, true);
        bytes.set(s, heap);
        heap += s.length + (s.length % 2);
      }
    }
  });
  return bytes;
}

describe('images', () => {
  const dm = (unit?: string) =>
    dmFile(3, {
      type: 6,
      size: [4, 4],
      values: Array(16).fill(1),
      ...(unit && { scale: 0.02, unit }),
    });
  it('tells diffraction from micrographs by the stored pixel size', async () => {
    expect(await where('a.dm3', dm('1/nm'))).toBe('saed');
    expect(await where('a.dm3', dm('µm'))).toBe('particles');
    expect(await where('a.dm3', dm())).toBe('ask particles saed');
    expect(
      await where(
        'a.tif',
        tiff([
          [65003, '1/nm'],
          [65009, 0.02],
        ]),
      ),
    ).toBe('saed');
    expect(await where('a.tif', tiff([[34682, '[Scan]\r\nPixelWidth=3e-09\r\n']]))).toBe(
      'particles',
    );
    expect(await where('a.tif', tiff([]))).toBe('ask particles saed');
  });

  it('asks about plain pictures, also with a wrong extension', async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]);
    const all = 'ask particles saed image-xrd image-ftir image-uvvis image-thermal';
    expect(await where('a.png', png)).toBe(all);
    expect(await where('a.xy', png)).toBe(all);
    const webp = Uint8Array.from('RIFF\0\0\0\0WEBPVP8 ', (c) => c.charCodeAt(0));
    expect(await where('a.webp', webp)).toBe('ask image-xrd image-ftir image-uvvis image-thermal');
  });
});

describe('sessions and files no tool reads', () => {
  it('knows the sessions of this site from other JSON', async () => {
    const state = { step: 0, furthest: 0 };
    const uvvis = uvvisSession.serialise({ ...state, data: initialUvvisData });
    expect(await where('x.json', text(uvvis))).toBe('session uvvis-session');
    const xrd = serialiseSession({ ...state, data: initialXrdData });
    expect(await where('renamed.txt', text(xrd))).toBe('session xrd-session');
    expect(await where('x.json', text('{"kind":"uvvis-session"}'))).toBe('none');
  });

  it('says why a file is refused', async () => {
    const what = async (name: string, bytes: Uint8Array) => (await detectBytes(name, bytes)).what;
    const binary = (head: string) => Uint8Array.from(`${head}\0\0\x01`, (c) => c.charCodeAt(0));
    expect(await what('a.csv', new Uint8Array())).toMatch(/empty/);
    expect(await what('a.pdf', text('%PDF-1.7'))).toMatch(/screenshot/);
    expect(await what('old.xls', binary('\xd0\xcf\x11\xe0'))).toMatch(/\.xls/);
    expect(await what('a.raw', binary('RAW1.01'))).toMatch(/only version 4 is read/);
    expect(await what('a.raw', binary('FI'))).toMatch(/not a Bruker version 4/);
    expect(await what('a.spa', binary('nothing'))).toMatch(/OMNIC/);
    expect(await what('a.ngb', binary('nothing'))).toMatch(/binary file/);
    expect(await what('notes.txt', text('Dear all,\nplease find enclosed'))).toMatch(/No table/);
    expect(await what('a.zip', binary('PK\x03\x04'))).toMatch(/damaged|ZIP/);
  });

  it('refuses a huge file that is not an image without reading all of it', async () => {
    const big = {
      name: 'film.mp4',
      size: 3e9,
      slice: () => new Blob([text('\0\0\0 ftypisom')]),
      arrayBuffer: () => Promise.reject(new Error('read in full')),
    } as unknown as File;
    expect((await detectFile(big)).what).toMatch(/larger than 50 MB/);
  });
});
