import type { DecodedImage } from './decode';
import type { ImageInfo } from './data';

/*
 * What the tools that start from a microscope image (particle size, SAED) share about the file.
 */

export const FORMAT_NAMES: Record<ImageInfo['format'], string> = {
  png: 'PNG',
  jpeg: 'JPEG',
  tiff: 'TIFF',
  dm3: 'Gatan DM3',
  dm4: 'Gatan DM4',
};

/** File types offered by the picker. Gatan files have no registered type, only an extension. */
export const IMAGE_ACCEPT = '.dm3,.dm4,.png,.jpg,.jpeg,.tif,.tiff,image/png,image/jpeg,image/tiff';

/** SHA-256 of the file as hex, or null where the browser offers no Web Crypto (plain http). */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/** The facts kept in the saved state about a freshly decoded image. */
export function imageInfo(
  image: DecodedImage,
  file: Pick<ImageInfo, 'id' | 'name' | 'synthetic' | 'bytes' | 'sha256'>,
): ImageInfo {
  return {
    ...file,
    width: image.width,
    height: image.height,
    format: image.format,
    notes: image.notes,
    ...(image.settings.pixelSize && { pixelSize: image.settings.pixelSize }),
    ...(image.settings.kV !== null && { kV: image.settings.kV }),
    ...(image.settings.cameraLengthMm !== null && {
      cameraLengthMm: image.settings.cameraLengthMm,
    }),
  };
}
