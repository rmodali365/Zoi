import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { DECODE_MAX_DIMENSION } from '@/lib/storage';

// Rotating re-encodes, so four taps around the circle cost four generations of
// JPEG loss. This is deliberately higher than the 0.82 the upload re-encodes at:
// the upload is the last pass and sets the quality that ships, and these
// intermediate saves should not eat into it.
const ROTATE_QUALITY = 0.92;

/**
 * Rotates a photo a quarter turn clockwise and returns a new local URI.
 *
 * This is the manual override for orientation. The upload path already applies
 * whatever a camera recorded in EXIF (`lib/storage.ts`), but that only helps a
 * photo that *carries* the tag — a screenshot, a scan, a download or anything
 * re-saved by another app often has none, and sometimes a correctly-oriented
 * photo is simply not the way round the person wants it.
 *
 * The result is a fresh file in the cache directory with the rotation in its
 * pixels and no metadata, which is the same shape `uploadExperiencePhotos`
 * expects from the picker — so a rotated photo needs no special handling
 * downstream. A remote (http) URI works too: it is fetched, rotated and comes
 * back local, and the upload then stores it as a new object.
 *
 * The decode is capped at the same dimension the upload uses, so rotating a
 * 48MP photo doesn't put the full-size bitmap in memory for the sake of a
 * transform whose output is about to be downsampled anyway.
 */
export async function rotatePhoto(uri: string): Promise<string> {
  const context = ImageManipulator.manipulate(uri, {
    maxWidth: DECODE_MAX_DIMENSION,
    maxHeight: DECODE_MAX_DIMENSION,
  });
  context.rotate(90);

  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: ROTATE_QUALITY,
  });

  return result.uri;
}
