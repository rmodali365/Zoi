import { File } from 'expo-file-system';
import { supabase } from '@/lib/supabase';

const BUCKET = 'experience-photos';
const AVATAR_BUCKET = 'avatars';

// Both buckets carry a 10 MiB size limit and a MIME allowlist, set on the bucket
// itself so Storage enforces them regardless of client (#92 item 10, migration
// 20261205002000_storage_upload_limits). What's below is not that control — it
// exists so a bad pick fails with a sentence the user can act on instead of a raw
// Storage error after several megabytes have gone up the wire. Keep the two in step.
const MAX_BYTES = 10 * 1024 * 1024;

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

// Reads a local file and returns what Storage needs, or throws with user-facing
// copy. Size is checked after the read because the bytes are already in hand —
// what it saves is the upload, which is the slow and billable part.
async function readImage(uri: string): Promise<{ bytes: Uint8Array; type: ImageType }> {
  const bytes = await new File(uri).bytes();

  const type = detectImageType(bytes);
  if (!type) {
    throw new Error("That file isn't a supported image. Use a JPEG, PNG, WebP or HEIC photo.");
  }

  if (bytes.length > MAX_BYTES) {
    const mb = (bytes.length / (1024 * 1024)).toFixed(1);
    throw new Error(`That photo is too large (${mb} MB). Photos must be under 10 MB.`);
  }

  return { bytes, type };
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

    const { bytes, type } = await readImage(uri);
    const path = `${userId}/${Date.now()}-${i}.${type.ext}`;

    const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, {
      contentType: type.contentType,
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
  const { bytes, type } = await readImage(localUri);
  const path = `${userId}/avatar-${Date.now()}.${type.ext}`;

  const { error } = await supabase.storage.from(AVATAR_BUCKET).upload(path, bytes, {
    contentType: type.contentType,
    upsert: false,
  });
  if (error) throw error;

  return supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}
