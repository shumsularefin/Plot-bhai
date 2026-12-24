import { dataBarHeight } from '../../core/particles/dataBar';
import { cropBottom, type Rect } from '../../core/particles/geometry';
import type { DecodedImage } from './decode';
import { grayOf } from './grayImage';

const crops = new WeakMap<DecodedImage, Rect | null>();

/** The image without the data bar at its bottom, original pixels; null when it has none. */
export function withoutDataBar(image: DecodedImage): Rect | null {
  let crop = crops.get(image);
  if (crop === undefined) {
    const { gray, width, height } = grayOf(image);
    const strip = dataBarHeight({ data: gray, width, height });
    crop =
      strip > 0
        ? cropBottom(Math.ceil((strip * image.height) / height), image.width, image.height)
        : null;
    crops.set(image, crop);
  }
  return crop;
}

/** True while the crop is the one set when the image was loaded. */
export function isWithoutDataBar(image: DecodedImage, crop: Rect | null): boolean {
  const own = crop && withoutDataBar(image);
  return !!own && own.height === crop.height && own.width === crop.width && !crop.x && !crop.y;
}
