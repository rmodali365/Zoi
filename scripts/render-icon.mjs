// Renders assets/icon.svg -> assets/icon.png at 1024x1024.
//
// `sharp` is not a project dependency: it is a native build-time tool and nothing in
// the app imports it, so it is installed on demand instead of shipped in the bundle.
//   npm install --no-save sharp && node scripts/render-icon.mjs
//
// Flattened onto the cream ground with no alpha channel — App Store Connect rejects
// icons containing transparency, and iOS applies its own corner mask.
import sharp from 'sharp';

const BG = { r: 0xfa, g: 0xf8, b: 0xf5 };

const out = await sharp('assets/icon.svg', { density: 384 })
  .resize(1024, 1024, { fit: 'contain', background: BG })
  .flatten({ background: BG })
  .png({ compressionLevel: 9 })
  .toFile('assets/icon.png');

console.log(`assets/icon.png  ${out.width}x${out.height}  ${(out.size / 1024).toFixed(0)} KB  channels=${out.channels}`);
