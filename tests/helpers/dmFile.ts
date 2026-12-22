/*
 * Writes small DigitalMicrograph files for the tests, from the description of the format in
 * src/core/microscopy/dm.ts, so that no third-party file has to be kept in the repository.
 */

type Value =
  | { kind: 'int'; value: number }
  | { kind: 'double'; value: number }
  | { kind: 'float'; value: number }
  | { kind: 'text'; value: string }
  | { kind: 'pixels'; type: number; values: readonly number[] };
export interface Group {
  [name: string]: Value | Group;
}

const isValue = (v: Value | Group): v is Value => typeof v['kind'] === 'string';

const PIXEL: Record<number, { code: number; size: number; put: (v: DataView, x: number) => void }> =
  {
    1: { code: 2, size: 2, put: (v, x) => v.setInt16(0, x, true) },
    2: { code: 6, size: 4, put: (v, x) => v.setFloat32(0, x, true) },
    3: { code: 6, size: 4, put: (v, x) => v.setFloat32(0, x, true) },
    6: { code: 8, size: 1, put: (v, x) => v.setUint8(0, x) },
    7: { code: 3, size: 4, put: (v, x) => v.setInt32(0, x, true) },
    10: { code: 4, size: 2, put: (v, x) => v.setUint16(0, x, true) },
    23: { code: 8, size: 1, put: (v, x) => v.setUint8(0, x) },
  };

export function writeDm(version: 3 | 4, root: Group): Uint8Array<ArrayBuffer> {
  const bytes = (size: number, put: (v: DataView) => void): number[] => {
    const view = new DataView(new ArrayBuffer(size));
    put(view);
    return Array.from(new Uint8Array(view.buffer));
  };
  const count = (n: number) =>
    version === 4
      ? bytes(8, (v) => v.setBigUint64(0, BigInt(n)))
      : bytes(4, (v) => v.setUint32(0, n));
  const tag = (info: number[], data: number[]) => [
    ...[0x25, 0x25, 0x25, 0x25],
    ...count(info.length),
    ...info.flatMap(count),
    ...data,
  ];
  const value = (v: Value): number[] => {
    if (v.kind === 'int')
      return tag(
        [3],
        bytes(4, (d) => d.setInt32(0, v.value, true)),
      );
    if (v.kind === 'float')
      return tag(
        [6],
        bytes(4, (d) => d.setFloat32(0, v.value, true)),
      );
    if (v.kind === 'double')
      return tag(
        [7],
        bytes(8, (d) => d.setFloat64(0, v.value, true)),
      );
    if (v.kind === 'text')
      return tag(
        [20, 4, v.value.length],
        [...v.value].flatMap((c) => bytes(2, (d) => d.setUint16(0, c.charCodeAt(0), true))),
      );
    const pixel = PIXEL[v.type];
    if (!pixel) throw new Error(`no pixel type ${v.type}`);
    return tag(
      [20, pixel.code, v.values.length],
      v.values.flatMap((x) => bytes(pixel.size, (d) => pixel.put(d, x))),
    );
  };
  const group = (g: Group): number[] => {
    const entries = Object.entries(g).flatMap(([key, v]) => {
      // Entries of a list are written without a name, as the software does.
      const name = /^\d+$/.test(key) ? '' : key;
      const body = isValue(v) ? value(v) : group(v);
      return [
        isValue(v) ? 21 : 20,
        ...bytes(2, (d) => d.setUint16(0, name.length)),
        ...[...name].map((c) => c.charCodeAt(0)),
        ...(version === 4 ? count(body.length) : []),
        ...body,
      ];
    });
    return [1, 0, ...count(Object.keys(g).length), ...entries];
  };
  const tree = group(root);
  const header = [0, 0, 0, version, ...count(tree.length), 0, 0, 0, 1];
  return Uint8Array.from([...header, ...tree, 0, 0, 0, 0, 0, 0, 0, 0]);
}

export interface DmImage {
  type: number;
  size: readonly number[];
  values: readonly number[];
  scale?: number;
  scaleY?: number;
  unit?: string;
  volts?: number;
  cameraLength?: number;
}

/** A file with a thumbnail first, as the software writes, and then the images. */
export function dmFile(version: 3 | 4, ...images: DmImage[]): Uint8Array<ArrayBuffer> {
  const int = (value: number): Value => ({ kind: 'int', value });
  const image = (im: DmImage): Group => ({
    ImageData: {
      Calibrations: {
        Dimension: Object.fromEntries(
          im.size.map((_, i) => [
            String(i),
            {
              Origin: { kind: 'float', value: 0 } as Value,
              Scale: {
                kind: 'float',
                value: (i === 1 ? im.scaleY : undefined) ?? im.scale ?? 1,
              } as Value,
              Units: { kind: 'text', value: im.unit ?? '' } as Value,
            },
          ]),
        ),
      },
      Data: { kind: 'pixels', type: im.type, values: im.values },
      DataType: int(im.type),
      Dimensions: Object.fromEntries(im.size.map((n, i) => [String(i), int(n)])),
    },
    ImageTags: {
      'Microscope Info': {
        ...(im.volts !== undefined && { Voltage: { kind: 'double', value: im.volts } as Value }),
        ...(im.cameraLength !== undefined && {
          'STEM Camera Length': { kind: 'double', value: im.cameraLength } as Value,
        }),
      },
    },
  });
  const thumbnail: DmImage = { type: 23, size: [1, 1], values: [9, 9, 9, 0] };
  return writeDm(version, {
    ImageList: Object.fromEntries([thumbnail, ...images].map((im, i) => [String(i), image(im)])),
    Thumbnails: { 0: { ImageIndex: int(0) } },
  });
}
