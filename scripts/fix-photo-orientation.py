#!/usr/bin/env python3
"""Rotate stored photos that the #108 metadata strip left sideways.

WHAT WENT WRONG

`strip-exif.py` removes EXIF from a JPEG losslessly, by dropping the APP1 and
friends marker segments and copying the entropy-coded image data through
untouched. That is the right call for metadata — there is no generation loss —
but EXIF carries one field that is not metadata about the picture so much as
part of the picture: Orientation (tag 0x0112).

A phone camera writes its sensor buffer and records how the phone was held. A
portrait photo from an iPhone is stored as landscape pixels plus Orientation=6
("rotate 90° clockwise to display"). Dropping APP1 took the instruction and left
the pixels, so every such photo is now served as landscape and rendered a quarter
turn out. Measured on prod: 14 of 21 objects, all Orientation=6.

The client upload path was never the problem and is not changed by this script —
`src/lib/storage.ts` re-encodes through expo-image-manipulator, which applies the
orientation to the pixels on decode. Only the backfill of objects uploaded before
that is affected. `strip-exif.py` now bakes the rotation in before dropping the
segment, so a future run cannot repeat this.

WHAT THIS DOES

The stored objects no longer say which way up they go, so the rotation has to
come from the pre-strip originals — `strip-exif.py` was run with those downloaded
first (prod-photos-backup-20261205/, see #108). Point `--originals` at that
directory, laid out as `<bucket>/<path>`.

Rotation is applied with jpegtran, which transforms the DCT coefficients rather
than re-decoding: no generation loss, exactly like the strip it is repairing. The
cost is that the edge of the frame is trimmed to the nearest MCU boundary — up to
15 pixels off one side of a 5712x4284 photo.

Re-running is safe. A JPEG is only rotated when its stored pixel dimensions still
match the original's, which is true exactly once: a quarter turn swaps them, so a
second pass sees the mismatch and reports the object as already fixed.

Usage:
  python3 scripts/fix-photo-orientation.py <dev|prod> --originals <dir> [--apply]

Without --apply it only reports what it would change.
"""
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _supabase import resolve_ref, label_for, service_key, die  # noqa: E402

BUCKETS = ('experience-photos', 'avatars')

# EXIF Orientation -> the jpegtran transform that bakes it into the pixels.
# 1 is "already upright" and never reaches here. jpegtran rotates clockwise, which
# is the same direction EXIF counts in, so 6 ("rotate 90 CW") is -rotate 90.
TRANSFORMS = {
    2: ['-flip', 'horizontal'],
    3: ['-rotate', '180'],
    4: ['-flip', 'vertical'],
    5: ['-transpose'],
    6: ['-rotate', '90'],
    7: ['-transverse'],
    8: ['-rotate', '270'],
}


def curl(args):
    return subprocess.run(['curl', '-s', *args], capture_output=True).stdout


def walk_jpeg_segments(data: bytes):
    """Yield (marker, payload) for each JPEG marker segment before the scan."""
    if data[:2] != b'\xff\xd8':
        return
    i = 2
    while i < len(data) - 1:
        if data[i] != 0xFF:
            return
        marker = data[i + 1]
        # Start of scan: everything after it is entropy-coded image data.
        if marker == 0xDA:
            return
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        length = int.from_bytes(data[i + 2:i + 4], 'big')
        yield marker, data[i + 4:i + 2 + length]
        i += 2 + length


def read_orientation(data: bytes):
    """The EXIF Orientation of a JPEG, or None when it carries no tag."""
    for marker, payload in walk_jpeg_segments(data):
        if marker != 0xE1 or not payload.startswith(b'Exif\x00\x00'):
            continue
        tiff = payload[6:]
        if len(tiff) < 8:
            continue
        endian = 'little' if tiff[:2] == b'II' else 'big' if tiff[:2] == b'MM' else None
        if endian is None:
            continue

        def u16(o):
            return int.from_bytes(tiff[o:o + 2], endian)

        def u32(o):
            return int.from_bytes(tiff[o:o + 4], endian)

        ifd = u32(4)
        if ifd + 2 > len(tiff):
            continue
        for n in range(u16(ifd)):
            entry = ifd + 2 + n * 12
            if entry + 12 > len(tiff):
                break
            if u16(entry) == 0x0112:   # Orientation
                return u16(entry + 8)
    return None


def read_dimensions(data: bytes):
    """(width, height) from the JPEG's frame header — the real pixel buffer."""
    for marker, payload in walk_jpeg_segments(data):
        # SOFn. C4 (Huffman tables), C8 (reserved) and CC (arithmetic coding
        # conditioning) share the range but are not frame headers.
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            return (int.from_bytes(payload[3:5], 'big'), int.from_bytes(payload[1:3], 'big'))
    return None


def heic_to_jpeg(path: str) -> bytes:
    """What strip-exif.py's HEIC branch produced, so its EXIF can be read back.

    sips copies the orientation tag across rather than applying it, which is why a
    HEIC-sourced object is affected by this bug exactly like a JPEG one.
    """
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, 'out.jpg')
        r = subprocess.run(['sips', '-s', 'format', 'jpeg', path, '--out', out],
                           capture_output=True)
        if r.returncode != 0 or not os.path.exists(out):
            raise RuntimeError(f'sips failed: {r.stderr.decode()[:200]}')
        return open(out, 'rb').read()


def transform(data: bytes, orientation: int) -> bytes:
    """Bake `orientation` into the pixels, losslessly."""
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, 'in.jpg'), os.path.join(tmp, 'out.jpg')
        open(src, 'wb').write(data)
        r = subprocess.run(
            # -trim drops the partial edge blocks a non-MCU-aligned frame leaves
            # behind; without it those blocks come out garbled. -copy none keeps
            # the result free of metadata, which is the point of #108.
            ['jpegtran', *TRANSFORMS[orientation], '-trim', '-copy', 'none',
             '-outfile', dst, src],
            capture_output=True,
        )
        if r.returncode != 0 or not os.path.exists(dst):
            raise RuntimeError(f'jpegtran failed: {r.stderr.decode()[:200]}')
        return open(dst, 'rb').read()


def stored_path_for(original: str) -> str:
    """Where an original ended up in Storage.

    strip-exif.py converted HEIC to JPEG and repointed the rows at the new URL, so
    a `.heic` original corresponds to a `.jpg` object.
    """
    return original[:-5] + '.jpg' if original.lower().endswith(('.heic', '.heif')) else original


def originals_in(root: str):
    """(bucket, path) for every file under an originals directory."""
    found = []
    for bucket in BUCKETS:
        base = os.path.join(root, bucket)
        for dirpath, _, files in os.walk(base):
            for name in sorted(files):
                full = os.path.join(dirpath, name)
                found.append((bucket, os.path.relpath(full, base)))
    return found


def main():
    if len(sys.argv) < 2:
        die('usage: fix-photo-orientation.py <dev|prod> --originals <dir> [--apply]')
    ref = resolve_ref(sys.argv[1])
    apply = '--apply' in sys.argv
    if '--originals' not in sys.argv:
        die('--originals <dir> is required: the pre-strip photos, laid out as <bucket>/<path>. '
            'For prod that is the prod-photos-backup-<date>/ directory #108 downloaded.')
    root = sys.argv[sys.argv.index('--originals') + 1]
    if not os.path.isdir(root):
        die(f'no such directory: {root}')

    key = service_key(ref)
    if not key:
        die(f'could not read the service_role key for {ref}')
    base = f'https://{ref}.supabase.co'
    print(f'== {label_for(ref)} ({ref}) — {"APPLYING" if apply else "dry run"} ==')
    print(f'   originals: {root}\n')

    stats = {'checked': 0, 'upright': 0, 'rotated': 0, 'already': 0, 'missing': 0, 'failed': 0}

    for bucket, rel in originals_in(root):
        stats['checked'] += 1
        local = os.path.join(root, bucket, rel)
        path = stored_path_for(rel)
        label = f'{bucket}/{path}'

        try:
            raw = open(local, 'rb').read()
            if rel.lower().endswith(('.heic', '.heif')):
                raw = heic_to_jpeg(local)
            orientation = read_orientation(raw)
        except Exception as e:                          # noqa: BLE001
            print(f'  FAILED     {label}  (reading the original: {e})')
            stats['failed'] += 1
            continue

        if orientation in (None, 1):
            stats['upright'] += 1
            print(f'  upright    {label}  (orientation={orientation})')
            continue
        if orientation not in TRANSFORMS:
            print(f'  FAILED     {label}  (orientation={orientation} is not a valid EXIF value)')
            stats['failed'] += 1
            continue

        # Read through the authenticated object endpoint, not the public one: the
        # public url is CDN-cached for an hour, so right after a run it still
        # serves the old bytes (the trap documented in strip-exif.py). This one
        # answers `cache-control: private, no-cache` — though it still takes a few
        # seconds to reflect a write, so verify a moment after the run, not during.
        stored = curl([f'{base}/storage/v1/object/{bucket}/{path}',
                       '-H', f'apikey: {key}', '-H', f'Authorization: Bearer {key}'])
        if stored[:2] != b'\xff\xd8':
            print(f'  missing    {label}  (not a JPEG at the origin — nothing to fix)')
            stats['missing'] += 1
            continue

        want = read_dimensions(raw)
        have = read_dimensions(stored)
        if want != have:
            # The only thing that swaps a stored object's dimensions is this
            # script, so a mismatch means the rotation already landed.
            print(f'  already    {label}  (stored {have}, original {want})')
            stats['already'] += 1
            continue

        try:
            fixed = transform(stored, orientation)
        except Exception as e:                          # noqa: BLE001
            print(f'  FAILED     {label}  ({e})')
            stats['failed'] += 1
            continue

        print(f'  rotate     {label}  (orientation={orientation}, {have} ->'
              f' {read_dimensions(fixed)})' + ('' if apply else ' [dry run]'))
        if not apply:
            stats['rotated'] += 1
            continue

        # Overwrite in place: the URL is referenced from experience_rankings.photos
        # and users.avatar_url, and this changes the bytes, not the object.
        out = subprocess.run(
            ['curl', '-s', '-X', 'POST', f'{base}/storage/v1/object/{bucket}/{path}',
             '-H', f'apikey: {key}', '-H', f'Authorization: Bearer {key}',
             '-H', 'Content-Type: image/jpeg', '-H', 'x-upsert: true',
             '--data-binary', '@-'],
            input=fixed, capture_output=True).stdout
        if b'"Key"' not in out:
            print(f'    upload failed: {out[:160]!r}')
            stats['failed'] += 1
            continue
        stats['rotated'] += 1

    print(f'\n  {stats}')
    if stats['rotated'] and apply:
        print('\n  The public urls are CDN-cached for an hour — a card can keep showing the '
              'old orientation\n  until that expires. Re-run without --apply to confirm: every '
              'object should come\n  back as `already`.')
    if stats['failed']:
        sys.exit(1)


if __name__ == '__main__':
    main()
