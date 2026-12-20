import { File, FileMode } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { supabase } from '@/lib/supabase';

const BUCKET = 'experience-photos';
const AVATAR_BUCKET = 'avatars';

// Both buckets carry a 10 MiB size limit and a MIME allowlist, set on the bucket
// itself so Storage enforces them regardless of client (#92 item 10, migration
// 20261205002000_storage_upload_limits). What's below is not that control — it
// exists so a bad pick fails with a sentence the user can act on instead of a raw
// Storage error after several megabytes have gone up the wire. Keep the two in step.
const MAX_BYTES = 10 * 1024 * 1024;

// Everything is re-encoded before upload, which is what strips EXIF (#108). Camera
// photos routinely carry GPS coordinates and a capture timestamp, and both buckets are
// `public = true` — the public object endpoint does not evaluate RLS, so a photo URL is
// fetchable by anyone who has it, forever. Measured on prod before this landed: 6 of 6
// photos were fetchable with no credentials and 3 of 6 carried a GPS tag. For an app
// about places you've been, that is home coordinates.
//
// Re-encoding is the fix rather than surgically removing the EXIF segment, because it
// also solves two other things: the orientation tag is applied to the pixels on decode
// (so dropping metadata can't leave a photo sideways), and the 2-5 MB originals become
// a few hundred KB.
// Exported because the manual-rotate pass (`lib/photoEdit.ts`) decodes at the same
// cap: its output is about to come through here and be downsampled to this anyway,
// so decoding larger would only cost memory.
export const DECODE_MAX_DIMENSION = 2048;  // plenty for a full-screen photo on any phone
const AVATAR_MAX_DIMENSION = 512;   // rendered at 64px at the largest
const JPEG_QUALITY = 0.82;

// The upload is always the re-encoded result, so the stored type is known rather than
// sniffed — `detectImageType` below is pre-flight validation of the user's pick, not
// the source of the Content-Type.
const UPLOAD_CONTENT_TYPE = 'image/jpeg';
const UPLOAD_EXT = 'jpg';

// The type comes from the file's own magic bytes, not its name. Storage checks the
// Content-Type header we declare and does not sniff, so deriving the header from
// the extension would mean a file named .jpg is "image/jpeg" whatever it holds —
// the allowlist would be decoration. The extension is used for the stored path
// only, and comes back out of this table so it matches the real type.
type ImageType = { contentType: string; ext: string };

const JPEG: ImageType = { contentType: 'image/jpeg', ext: 'jpg' };
const PNG: ImageType = { contentType: 'image/png', ext: 'png' };
const WEBP: ImageType = { contentType: 'image/webp', ext: 'webp' };
const HEIC: ImageType = { contentType: 'image/heic', ext: 'heic' };
const HEIF: ImageType = { contentType: 'image/heif', ext: 'heif' };

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

// ISO-BMFF brands that mean "this is a still image", not a video. An .heic from an
// iPhone is one of the heic*/heix* brands; mif1/msf1 are the generic HEIF ones.
const HEIF_BRANDS: Record<string, ImageType> = {
  heic: HEIC, heix: HEIC, heim: HEIC, heis: HEIC,
  hevc: HEIF, hevm: HEIF, hevs: HEIF, mif1: HEIF, msf1: HEIF,
};

function detectImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return JPEG;
  if (ascii(bytes, 1, 4) === 'PNG' && bytes[0] === 0x89) return PNG;
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return WEBP;
  if (ascii(bytes, 4, 8) === 'ftyp') return HEIF_BRANDS[ascii(bytes, 8, 12)] ?? null;
  return null;
}

// Checks the file really is an image the manipulator can decode, reading only the
// first bytes rather than the whole file — the point is to fail a bad pick (a video,
// say) with a sentence the user can act on, before any native decoding happens.
async function assertDecodableImage(uri: string): Promise<void> {
  const handle = new File(uri).open(FileMode.ReadOnly);
  try {
    const header = await handle.readBytes(12);
    if (!detectImageType(header)) {
      throw new Error("That file isn't a supported image. Use a JPEG, PNG, WebP or HEIC photo.");
    }
  } finally {
    handle.close();
  }
}

// Decode (downsampled, so a 48MP photo never lands in memory at full size), then
// re-encode to JPEG. The output carries no EXIF, so no GPS and no capture time.
async function reencode(uri: string, maxDimension: number): Promise<Uint8Array> {
  await assertDecodableImage(uri);

  // maxWidth/maxHeight cap the decode and preserve aspect ratio; they never upscale,
  // so a small image passes through at its own size.
  const context = ImageManipulator.manipulate(uri, {
    maxWidth: maxDimension,
    maxHeight: maxDimension,
  });
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: JPEG_QUALITY,
  });

  const bytes = await new File(result.uri).bytes();

  // Should be unreachable after re-encoding at these dimensions, but the buckets
  // enforce 10 MiB server-side and a 413 mid-upload is a worse error than this one.
  if (bytes.length > MAX_BYTES) {
    const mb = (bytes.length / (1024 * 1024)).toFixed(1);
    throw new Error(`That photo is too large (${mb} MB). Photos must be under 10 MB.`);
  }

  return bytes;
}

/**
 * Uploads local image URIs to Storage under the user's folder and returns public URLs.
 * URIs that are already remote (http...) are passed through unchanged.
 */
export async function uploadExperiencePhotos(userId: string, localUris: string[]): Promise<string[]> {
  const urls: string[] = [];

  for (let i = 0; i < localUris.length; i++) {
    const uri = localUris[i];
    if (uri.startsWith('http')) {
      urls.push(uri);
      continue;
    }

    const bytes = await reencode(uri, DECODE_MAX_DIMENSION);
    const path = `${userId}/${Date.now()}-${i}.${UPLOAD_EXT}`;

    const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, {
      contentType: UPLOAD_CONTENT_TYPE,
      upsert: false,
    });
    if (error) throw error;

    urls.push(supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
  }

  return urls;
}

/**
 * Uploads a profile picture to the avatars bucket under the user's folder and returns its
 * public URL.
 */
export async function uploadAvatar(userId: string, localUri: string): Promise<string> {
  const bytes = await reencode(localUri, AVATAR_MAX_DIMENSION);
  const path = `${userId}/avatar-${Date.now()}.${UPLOAD_EXT}`;

  const { error } = await supabase.storage.from(AVATAR_BUCKET).upload(path, bytes, {
    contentType: UPLOAD_CONTENT_TYPE,
    upsert: false,
  });
  if (error) throw error;

  return supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}
