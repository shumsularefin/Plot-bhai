import { describe, expect, it } from 'vitest';
import { dmVersion, readDm } from '../src/core/microscopy/dm';
import {
  displayRange,
  levelsToRgba,
  reduceImage,
  removeHotPixels,
  toLevels,
} from '../src/core/microscopy/levels';
import { pixelAspect, pixelNm, pixelPerNm, tiffSettings } from '../src/core/microscopy/pixelSize';
import { ifdToLevels, ifdToRgba, readLong32 } from '../src/core/particles/tiff';
import { isScaleFromFile, scaleFromFile } from '../src/modules/particles/fileScale';
import { sniffFormat } from '../src/modules/particles/decode';
import type { ImageInfo } from '../src/modules/particles/data';
import { dmFile } from './helpers/dmFile';

describe('DigitalMicrograph files', () => {
  for (const version of [3, 4] as const) {
    it(`reads the counts, the pixel size and the microscope of a version ${version} file`, () => {
      const bytes = dmFile(version, {
        type: 2,
        size: [3, 2],
        values: [0.5, 1, 1e6, -2, 3.25, 4],
        scale: 0.25,
        unit: '1/nm',
        volts: 200_000,
        cameraLength: 135,
      });
      expect(dmVersion(bytes)).toBe(version);
      expect(sniffFormat(bytes)).toEqual({ format: `dm${version}` });
      const read = readDm(bytes);
      if (!read.ok) throw new Error(read.error);
      expect([read.image.width, read.image.height]).toEqual([3, 2]);
      expect(Array.from(read.image.data)).toEqual([0.5, 1, 1e6, -2, 3.25, 4]);
      expect(read.image.pixelSize).toEqual({ x: 0.25, y: 0.25, unit: '1/nm' });
      expect(read.image.kV).toBe(200);
      expect(read.image.cameraLengthMm).toBe(135);
      expect(read.image.notes).toEqual([]);
    });
  }

  it('reads whole-number and colour pixels', () => {
    const values = (type: number, list: number[], size = [2, 1]) => {
      const read = readDm(dmFile(3, { type, size, values: list }));
      return read.ok ? Array.from(read.image.data) : read.error;
    };
    expect(values(1, [-300, 300])).toEqual([-300, 300]);
    expect(values(10, [0, 65535])).toEqual([0, 65535]);
    expect(values(7, [-70000, 70000])).toEqual([-70000, 70000]);
    expect(values(23, [30, 60, 90, 0, 255, 255, 255, 0])).toEqual([60, 255]);
  });

  it('uses the largest image and the first frame, and says so', () => {
    const read = readDm(
      dmFile(
        4,
        { type: 6, size: [1, 1], values: [1] },
        { type: 6, size: [2, 1, 2], values: [5, 6, 7, 8] },
      ),
    );
    if (!read.ok) throw new Error(read.error);
    expect(Array.from(read.image.data)).toEqual([5, 6]);
    expect(read.image.notes.join(' ')).toMatch(/2 frames/);
    expect(read.image.notes.join(' ')).toMatch(/2 images/);
  });

  it('gives no pixel size when the image was not calibrated', () => {
    const read = readDm(dmFile(3, { type: 6, size: [2, 1], values: [1, 2] }));
    expect(read.ok && read.image.pixelSize).toBeNull();
  });

  it('refuses complex, cut-off and other files with a reason', () => {
    const complex = readDm(dmFile(3, { type: 3, size: [2, 1], values: [1, 2, 3, 4] }));
    expect(!complex.ok && complex.error).toMatch(/complex/);
    const whole = dmFile(3, { type: 6, size: [40, 40], values: Array(1600).fill(1) });
    for (const at of [20, 200, whole.length >> 1, whole.length - 900]) {
      const cut = readDm(whole.slice(0, at));
      expect(cut.ok).toBe(false);
    }
    expect(readDm(new Uint8Array(100)).ok).toBe(false);
  });
});

describe('pixel sizes', () => {
  it('turns units of length into nm and reciprocal units into 1/nm', () => {
    const size = (x: number, unit: string) => ({ x, y: x, unit });
    expect(pixelNm(size(0.5, 'µm'))).toBe(500);
    expect(pixelNm(size(0.5, 'μm'))).toBe(500); // Greek mu instead of the micro sign
    expect(pixelNm(size(2, 'Å'))).toBeCloseTo(0.2, 12);
    expect(pixelNm(size(2, '1/nm'))).toBeNull();
    expect(pixelPerNm(size(0.04, '1/nm'))).toBe(0.04);
    expect(pixelPerNm(size(0.04, '1/Å'))).toBeCloseTo(0.4, 12);
    expect(pixelPerNm(size(0.04, 'nm^-1'))).toBe(0.04);
    expect(pixelPerNm(size(0.04, 'mrad'))).toBeNull();
    expect(pixelAspect({ x: 1, y: 1.1, unit: 'nm' })).toBeCloseTo(0.1, 12);
  });

  // The layouts are those of real files; the numbers are the ones RosettaSciIO reads from them.
  const nmOf = (fields: [number, unknown][], width = 1024) => {
    const { pixelSize } = tiffSettings(new Map(fields), width);
    return pixelSize && pixelNm(pixelSize);
  };

  it('reads what Zeiss, Thermo Fisher, DigitalMicrograph and ImageJ write', () => {
    const zeiss = (exact: string, label: string) =>
      ['', '0', '0', exact, 'AP_IMAGE_PIXEL_SIZE', label].join('\r\n');
    expect(
      nmOf([[34118, zeiss('2.614514e-06', 'Image Pixel Size = 2.615 µm')]]) as number,
    ).toBeCloseTo(2614.514, 6);
    // An image stored at 2048 pixels: the exact value refers to 1024.
    expect(
      nmOf([[34118, zeiss('2.465245e-08', 'Image Pixel Size = 12.33 nm')]], 2048) as number,
    ).toBeCloseTo(12.326225, 6);
    // The stored line disagrees with the label: the label is used.
    expect(
      nmOf([[34118, zeiss('5e-08', 'Image Pixel Size = 12.33 nm')]], 2048) as number,
    ).toBeCloseTo(12.33, 9);
    expect(
      nmOf([[34682, '[Scan]\r\nPixelWidth=3.3724e-06\r\nPixelHeight=3.3724e-06\r\n']]) as number,
    ).toBeCloseTo(3372.4, 6);
    expect(nmOf([[34682, '[Scan]\r\nPixelWidth=\r\n']])).toBeNull();
    expect(
      nmOf([
        [65003, 'µm'],
        [65009, 0.16867469251155853],
      ]) as number,
    ).toBeCloseTo(168.67469, 4);
    expect(
      nmOf([
        [270, 'ImageJ=1.47a\nunit=micron\n'],
        [282, 5.928571],
      ]) as number,
    ).toBeCloseTo(168.6747, 3);
  });

  it('does not take a print resolution for a pixel size', () => {
    expect(nmOf([[282, 300]])).toBeNull();
    expect(
      nmOf([
        [270, 'ImageJ=1.47a\nunit=inch\n'],
        [282, 300],
      ]),
    ).toBeNull();
  });

  it('works out nominal pixel sizes from a JEOL record', () => {
    const xml = (mode: string, value: number, unit: string) =>
      `<TemReporter><ModeString>${mode}</ModeString><SelectorValue>${value}</SelectorValue><SelectorUnitString>${unit}</SelectorUnitString><AccelerationVoltage>200000</AccelerationVoltage></TemReporter>`;
    const diffraction = tiffSettings(
      new Map<number, unknown>([
        [270, xml('DIFF', 400, 'mm')],
        [282, 93],
        [296, 2],
      ]),
      1024,
    );
    expect(diffraction.kV).toBe(200);
    // RosettaSciIO: 0.27225424858 1/nm; the wavelengths differ in the seventh digit.
    expect(diffraction.pixelSize && pixelPerNm(diffraction.pixelSize)).toBeCloseTo(0.2722542, 6);
    expect(diffraction.notes.join()).toMatch(/nominal/);
    const image = tiffSettings(
      new Map<number, unknown>([
        [270, xml('MAG', 150_000, 'x')],
        [282, 93],
        [296, 2],
      ]),
      1024,
    );
    expect(image.pixelSize && pixelNm(image.pixelSize)).toBeCloseTo(0.0254e9 / 93 / 150_000, 9);
  });

  it('shows the stored pixel size as a scale bar', () => {
    const info = {
      width: 1000,
      height: 800,
      pixelSize: { x: 12.33, y: 12.33, unit: 'nm' },
    } as ImageInfo;
    const scale = scaleFromFile(info);
    expect(scale).toEqual({
      p1: { x: 50, y: 760 },
      p2: { x: 250, y: 760 },
      length: 2.466,
      unit: 'um',
    });
    expect(isScaleFromFile({ image: info, scale })).toBe(true);
    expect(isScaleFromFile({ image: info, scale: scale && { ...scale, length: 2.5 } })).toBe(false);
  });
});

describe('grey levels', () => {
  it('maps the counts linearly and keeps what lies above white', () => {
    const counts = Array.from({ length: 1000 }, (_, i) => 100 + i);
    counts[999] = 1e6;
    const { low, high } = displayRange(counts);
    expect([low, high]).toEqual([101, 1098]);
    const levels = toLevels(counts, 100, 10);
    expect(levels.data[1]).toBe(0);
    expect(levels.data[998]).toBeCloseTo(255, 4);
    expect(levels.data[999] as number).toBeGreaterThan(1e5);
    expect(levelsToRgba(levels)[4 * 999]).toBe(255);
  });

  it('copes with an image of one value', () => {
    expect(Array.from(toLevels([7, 7, 7, 7], 2, 2).data)).toEqual([0, 0, 0, 0]);
  });

  it('reduces an image without changing its mean', () => {
    const data = Float32Array.from({ length: 70 }, (_, i) => (i * 37) % 11);
    const small = reduceImage({ width: 10, height: 7, data }, 4, 3);
    const mean = (d: Float32Array) => d.reduce((s, v) => s + v, 0) / d.length;
    expect(small.data.length).toBe(12);
    expect(mean(small.data)).toBeCloseTo(mean(data), 5);
  });

  it('removes hot pixels, also in pairs, and leaves a small spot alone', () => {
    const width = 30;
    const data = new Float32Array(900).fill(10);
    const spot = (cx: number, cy: number) => {
      for (let y = 0; y < 30; y++)
        for (let x = 0; x < 30; x++) {
          const i = y * width + x;
          data[i] =
            (data[i] as number) + 200 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * 1.2 ** 2));
        }
    };
    spot(20, 20);
    const clean = data.slice();
    data[5 * width + 5] = 5000;
    data[10 * width + 5] = 4000;
    data[10 * width + 6] = 4500;
    const out = removeHotPixels({ width, height: 30, data }).data;
    expect(out[5 * width + 5]).toBeCloseTo(10, 3);
    expect(out[10 * width + 5]).toBeCloseTo(10, 3);
    expect(out[10 * width + 6]).toBeCloseTo(10, 3);
    expect(out[20 * width + 20]).toBe(clean[20 * width + 20]);
  });
});

describe('TIFF layouts of microscope software', () => {
  it('looks palette images up in their palette', () => {
    const rgba = ifdToRgba({
      width: 2,
      height: 1,
      data: new Uint8Array([1, 0]),
      type: 3,
      samplesPerPixel: 1,
      bitsPerSample: 8,
      palette: [
        [0, 0, 0],
        [257 * 200, 257 * 100, 257 * 50],
      ],
    });
    expect('data' in rgba && Array.from(rgba.data)).toEqual([200, 100, 50, 255, 0, 0, 0, 255]);
  });

  it('keeps the depth of 16-bit pages only', () => {
    const page = { width: 2, height: 1, type: 1, samplesPerPixel: 1 };
    expect(ifdToLevels({ ...page, data: new Uint8Array(2), bitsPerSample: 8 })).toBeNull();
    const deep = ifdToLevels({ ...page, data: new Uint16Array([5, 4005]), bitsPerSample: 16 });
    expect(Array.from(deep?.data ?? [])).toEqual([0, 255]);
  });

  it('reads 32-bit whole numbers strip by strip', () => {
    const bytes = new Uint8Array(40);
    bytes[0] = 0x49;
    const view = new DataView(bytes.buffer);
    [1, -2, 300000, 4].forEach((v, i) => view.setInt32(8 + 4 * i + (i > 1 ? 8 : 0), v, true));
    const fields = new Map<number, unknown>([
      [256, 2],
      [257, 2],
      [258, 32],
      [262, 1],
      [273, [8, 24]],
      [279, [8, 8]],
      [339, 2],
    ]);
    expect(Array.from(readLong32(bytes, fields)?.data ?? [])).toEqual([1, -2, 300000, 4]);
    expect(readLong32(bytes, new Map([...fields, [259, 5]]))).toBeNull();
    expect(readLong32(bytes.slice(0, 20), fields)).toBeNull();
  });
});
