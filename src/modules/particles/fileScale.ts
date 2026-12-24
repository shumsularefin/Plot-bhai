import { pixelNm } from '../../core/microscopy/pixelSize';
import { bestUnit, NM_PER_UNIT, nmPerPixel } from '../../core/particles/geometry';
import { calibrationOf, type ImageInfo, type ParticleData, type ScaleBar } from './data';

/**
 * The scale from the pixel size stored in the file, as a bar a fifth of the image wide near its
 * lower left corner, so that it is shown and changed like a bar drawn by hand.
 */
export function scaleFromFile(info: ImageInfo): ScaleBar | null {
  const nm = info.pixelSize ? pixelNm(info.pixelSize) : null;
  if (nm === null) return null;
  const px = Math.round(0.2 * info.width);
  const unit = bestUnit(px * nm);
  const x = Math.round(0.05 * info.width);
  const y = Math.round(0.95 * info.height);
  return {
    p1: { x, y },
    p2: { x: x + px, y },
    length: Number(((px * nm) / NM_PER_UNIT[unit]).toPrecision(9)),
    unit,
  };
}

/** True while the scale in use is the one stored in the file. */
export function isScaleFromFile(data: Pick<ParticleData, 'image' | 'scale'>): boolean {
  const stored = data.image?.pixelSize ? pixelNm(data.image.pixelSize) : null;
  const calibration = calibrationOf(data.scale);
  const used = calibration ? nmPerPixel(calibration) : null;
  return stored !== null && used !== null && Math.abs(used - stored) < 1e-6 * stored;
}
