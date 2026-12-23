/*
 * Runs the site's SAED ring analysis (centre, preparation, profile, rings, elliptical distortion)
 * on the patterns drawn by ellipse.py and writes site.json beside them.
 *
 * Run:  node scripts/validation/saed/measure.mjs DIR
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const dir = process.argv[2];
if (!dir) throw new Error('Give the folder that ellipse.py draw wrote.');
const server = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
try {
  const load = (name) => server.ssrLoadModule(`/src/core/saed/${name}.ts`);
  const { findCentre } = await load('centre');
  const { preparePattern, ringProfile } = await load('prepare');
  const { findRings } = await load('rings');
  const { measureDistortion } = await load('ellipse');
  const { gPerPixel, cases } = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8'));
  const results = cases.map(({ file, d }) => {
    const bytes = readFileSync(join(dir, file));
    const [, w, h] = /^P5\n(\d+) (\d+)\n255\n/.exec(bytes.subarray(0, 30).toString('latin1'));
    const [width, height] = [Number(w), Number(h)];
    const img = { data: bytes.subarray(bytes.length - width * height), width, height };
    const centre = findCentre(img, { rMin: 15 });
    const pattern = preparePattern(img, centre, {
      haloWindow: 11,
      annotations: true,
      beamStop: true,
      innerRadius: 15,
    });
    const rings = (distortion) => {
      const p = ringProfile(pattern, centre, {
        binWidth: 1,
        statistic: 'mean',
        backgroundWidth: 25,
        distortion,
      });
      return findRings(p.r, p.net, {
        prominencePercent: 2,
        minSnr: 4,
        rMin: 15,
        recorded: p.netRecorded,
      });
    };
    const measure = (start, list) =>
      measureDistortion(pattern.image, centre, list, {
        ...(pattern.mask && { mask: pattern.mask }),
        start,
      });
    /** The spacing of the ring found within 1 % of each true one. */
    const spacings = (list) =>
      d.map((t) => {
        const found = list
          .map((r) => 1 / (r.radius * gPerPixel))
          .sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
        return found !== undefined && Math.abs(found / t - 1) < 0.01 ? found : null;
      });
    const round = rings(null);
    let result = measure(null, round);
    let corrected = round;
    if (result.ok && result.significant) {
      const again = measure(result, rings(result));
      if (again.ok) result = { ...again, significant: true };
      corrected = rings(result);
    }
    return { ...result, foundCentre: centre, d: spacings(corrected), dRound: spacings(round) };
  });
  writeFileSync(join(dir, 'site.json'), JSON.stringify(results, null, 1));
} finally {
  await server.close();
}
