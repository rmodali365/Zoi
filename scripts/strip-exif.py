#!/usr/bin/env python3
"""Strip metadata from photos already in Storage (issue #108).

The client re-encodes on upload now (src/lib/storage.ts), which removes EXIF going
forward. This is the one-off pass for objects uploaded before that, which still carry
capture coordinates and are fetchable by anyone holding the URL — both buckets are
`public = true`, and the public object endpoint does not evaluate RLS.

JPEG is handled losslessly: EXIF lives in APP1 and friends, which are metadata-only
marker segments, so dropping them leaves the compressed image data untouched. That is
strictly better than re-encoding for photos already uploaded — no generation loss.

With one exception, which the first run of this script got wrong and shipped. EXIF
carries Orientation (tag 0x0112), and that field is not metadata *about* the picture —
it is part of it. A phone writes its sensor buffer as-is and records how the phone was
held, so a portrait iPhone photo is landscape pixels plus Orientation=6. Dropping APP1
took the instruction and left the pixels, which turned 14 of 21 prod photos a quarter
turn. `bake_orientation` below applies the rotation to the pixels first — also
losslessly, via jpegtran — so the segment is only dropped once nothing in it matters.
Objects already stripped by the earlier version are repaired by
scripts/fix-photo-orientation.py.

HEIC has no equivalent trick in the standard library, so those are converted to JPEG
with `sips` (macOS) and then run through the same segment strip. That changes the file
extension, so the URL stored in experience_rankings.photos / users.avatar_url has to
move with it — which this script does, old object deleted only after the row is updated.

Usage:
  python3 scripts/strip-exif.py <dev|prod> [--apply]

Without --apply it only reports what it would change.

One gotcha when verifying: this reads objects through the PUBLIC url, which is served
through a CDN with a default one-hour cache. Immediately after a run, a re-scan can
still report EXIF on objects that are already clean at the origin — that is the cached
copy, not a failed strip. To check the origin, read
`/storage/v1/object/<bucket>/<path>` with the service-role key instead of
`/storage/v1/object/public/...`.
"""
import json
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _supabase import resolve_ref, label_for, access_token, run_sql, die  # noqa: E402

BUCKETS = ('experience-photos', 'avatars')

# Marker segments that hold metadata rather than image data. APP1 is EXIF (and XMP),
# APP2 is ICC/FlashPix, APP13 is Photoshop/IPTC; COM is a free-text comment. APP0 is
# JFIF and is left in place because some decoders expect it.
STRIP_MARKERS = {0xE1, 0xE2, 0xE3, 0xE4, 0xE5, 0xE6, 0xE7, 0xE8,
                 0xE9, 0xEA, 0xEB, 0xEC, 0xED, 0xEE, 0xEF, 0xFE}

# EXIF Orientation -> the jpegtran transform that bakes it into the pixels. jpegtran
# rotates clockwise, the same direction EXIF counts in, so 6 ("rotate 90 CW") maps
# straight across. 1 is already upright and never reaches the table.
ORIENT_TRANSFORMS = {
    2: ['-flip', 'horizontal'],
    3: ['-rotate', '180'],
    4: ['-flip', 'vertical'],
    5: ['-transpose'],
    6: ['-rotate', '90'],
    7: ['-transverse'],
    8: ['-rotate', '270'],
}


def curl(args):
    r = subprocess.run(['curl', '-s', *args], capture_output=True)
    return r.stdout


def service_key(ref):
    out = curl([f'https://api.supabase.com/v1/projects/{ref}/api-keys',
                '-H', f'Authorization: Bearer {access_token()}'])
    try:
        return next(k['api_key'] for k in json.loads(out) if k['name'] == 'service_role')
    except Exception:
        die(f'could not read the service_role key for {ref}')


def list_objects(ref, key, bucket):
    """Every object path in a bucket. Folders come back as entries with a null id."""
    def page(prefix):
        return json.loads(curl([
            '-X', 'POST', f'https://{ref}.supabase.co/storage/v1/object/list/{bucket}',
            '-H', f'apikey: {key}', '-H', f'Authorization: Bearer {key}',
            '-H', 'Content-Type: application/json',
            '-d', json.dumps({'prefix': prefix, 'limit': 1000}),
        ]) or b'[]')

    paths = []
    for entry in page(''):
        if entry.get('id') is None:
            paths += [f"{entry['name']}/{o['name']}" for o in page(entry['name']) if o.get('id')]
        else:
            paths.append(entry['name'])
    return paths


def read_orientation(data: bytes):
    """The EXIF Orientation of a JPEG (tag 0x0112), or None when it has no tag."""
    i = 2
    while i < len(data) - 1:
        if data[i] != 0xFF:
            return None
        marker = data[i + 1]
        if marker == 0xDA:
            return None
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        length = int.from_bytes(data[i + 2:i + 4], 'big')
        payload = data[i + 4:i + 2 + length]
        i += 2 + length
        if marker != 0xE1 or not payload.startswith(b'Exif\x00\x00'):
            continue
        tiff = payload[6:]
        if len(tiff) < 8:
            continue
        endian = 'little' if tiff[:2] == b'II' else 'big' if tiff[:2] == b'MM' else None
        if endian is None:
            continue
        u16 = lambda o: int.from_bytes(tiff[o:o + 2], endian)       # noqa: E731
        u32 = lambda o: int.from_bytes(tiff[o:o + 4], endian)       # noqa: E731
        ifd = u32(4)
        if ifd + 2 > len(tiff):
            continue
        for n in range(u16(ifd)):
            entry = ifd + 2 + n * 12
            if entry + 12 > len(tiff):
                break
            if u16(entry) == 0x0112:
                return u16(entry + 8)
    return None


def bake_orientation(data: bytes):
    """Apply the EXIF rotation to the pixels. Returns (bytes, what_was_applied).

    Run before stripping, because stripping is what makes the tag unrecoverable.
    jpegtran transforms the DCT coefficients rather than re-decoding, so this costs
    no image quality — only up to 15 pixels off one edge, where `-trim` drops the
    partial blocks a frame that isn't MCU-aligned leaves behind.
    """
    orientation = read_orientation(data)
    if orientation in (None, 1) or orientation not in ORIENT_TRANSFORMS:
        return data, None
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, 'in.jpg'), os.path.join(tmp, 'out.jpg')
        open(src, 'wb').write(data)
        r = subprocess.run(
            ['jpegtran', *ORIENT_TRANSFORMS[orientation], '-trim', '-copy', 'all',
             '-outfile', dst, src],
            capture_output=True)
        if r.returncode != 0 or not os.path.exists(dst):
            raise RuntimeError(f'jpegtran failed: {r.stderr.decode()[:200]}')
        return open(dst, 'rb').read(), orientation


def strip_jpeg(data: bytes):
    """Remove metadata segments. Returns (new_bytes, removed_marker_names)."""
    if data[:2] != b'\xff\xd8':
        return data, []
    out = bytearray(data[:2])
    removed = []
    i = 2
    while i < len(data) - 1:
        if data[i] != 0xFF:
            break
        marker = data[i + 1]
        # Start of scan: the rest is entropy-coded image data, copy verbatim.
        if marker == 0xDA:
            out += data[i:]
            break
        # Standalone markers carry no length.
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            out += data[i:i + 2]
            i += 2
            continue
        length = int.from_bytes(data[i + 2:i + 4], 'big')
        segment = data[i:i + 2 + length]
        if marker in STRIP_MARKERS:
            removed.append(f'0x{marker:02X}')
        else:
            out += segment
        i += 2 + length
    return bytes(out), removed


def has_metadata(data: bytes):
    """What a file is actually carrying, by walking its marker segments.

    An earlier version of this scanned the first 64 KB for the ASCII 'Exif' and for the
    GPS IFD tag id (0x8825) as raw bytes. That reports false positives constantly: two
    arbitrary bytes occur all over entropy-coded image data, so a stripped file still
    "had GPS". Parsing the segment structure is the only honest answer — and it also
    means `gps` below is a real read of the EXIF IFD rather than a guess.
    """
    if data[:2] != b'\xff\xd8':
        return False, False

    exif_blocks = []
    i = 2
    while i < len(data) - 1:
        if data[i] != 0xFF:
            break
        marker = data[i + 1]
        if marker == 0xDA:
            break
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        length = int.from_bytes(data[i + 2:i + 4], 'big')
        if marker in STRIP_MARKERS:
            exif_blocks.append(data[i + 4:i + 2 + length])
        i += 2 + length

    gps = any(_exif_has_gps(b) for b in exif_blocks)
    return bool(exif_blocks), gps


def _exif_has_gps(block: bytes) -> bool:
    """True if an APP1 payload's IFD0 carries a GPS pointer (tag 0x8825)."""
    if not block.startswith(b'Exif\x00\x00'):
        return False
    tiff = block[6:]
    if len(tiff) < 8:
        return False
    endian = 'little' if tiff[:2] == b'II' else 'big' if tiff[:2] == b'MM' else None
    if endian is None:
        return False

    def u16(o):
        return int.from_bytes(tiff[o:o + 2], endian)

    def u32(o):
        return int.from_bytes(tiff[o:o + 4], endian)

    ifd = u32(4)
    if ifd + 2 > len(tiff):
        return False
    for n in range(u16(ifd)):
        entry = ifd + 2 + n * 12
        if entry + 12 > len(tiff):
            break
        if u16(entry) == 0x8825:   # GPSInfo IFD pointer
            return True
    return False


def heic_to_jpeg(data: bytes):
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, 'in.heic'), os.path.join(tmp, 'out.jpg')
        open(src, 'wb').write(data)
        r = subprocess.run(['sips', '-s', 'format', 'jpeg', src, '--out', dst],
                           capture_output=True)
        if r.returncode != 0 or not os.path.exists(dst):
            raise RuntimeError(f'sips failed: {r.stderr.decode()[:200]}')
        return open(dst, 'rb').read()


def main():
    if len(sys.argv) < 2:
        die('usage: strip-exif.py <dev|prod> [--apply]')
    ref = resolve_ref(sys.argv[1])
    apply = '--apply' in sys.argv
    key = service_key(ref)
    base = f'https://{ref}.supabase.co'
    print(f'== {label_for(ref)} ({ref}) — {"APPLYING" if apply else "dry run"} ==\n')

    stats = {'scanned': 0, 'clean': 0, 'stripped': 0, 'converted': 0, 'failed': 0}

    for bucket in BUCKETS:
        for path in list_objects(ref, key, bucket):
            stats['scanned'] += 1
            public = f'{base}/storage/v1/object/public/{bucket}/{path}'
            data = curl([public])
            exif, gps = has_metadata(data)
            is_heic = path.lower().endswith(('.heic', '.heif'))

            if not exif and not gps and not is_heic:
                stats['clean'] += 1
                print(f'  clean      {bucket}/{path}')
                continue

            tag = 'EXIF+GPS' if gps else 'EXIF'
            if is_heic:
                print(f'  heic       {bucket}/{path}  ({tag}) -> convert to jpeg'
                      + ('' if apply else ' [dry run]'))
                if not apply:
                    stats['converted'] += 1
                    continue
                try:
                    # sips copies the orientation tag across instead of applying it,
                    # so a converted HEIC needs the same baking a JPEG does.
                    baked, _ = bake_orientation(heic_to_jpeg(data))
                    new_bytes, _ = strip_jpeg(baked)
                except Exception as e:                      # noqa: BLE001
                    print(f'    FAILED: {e}')
                    stats['failed'] += 1
                    continue
                new_path = path.rsplit('.', 1)[0] + '.jpg'
                # curl has to be given the bytes on stdin, so this one can't go
                # through the curl() helper.
                up = subprocess.run(
                    ['curl', '-s', '-X', 'POST',
                     f'{base}/storage/v1/object/{bucket}/{new_path}',
                     '-H', f'apikey: {key}', '-H', f'Authorization: Bearer {key}',
                     '-H', 'Content-Type: image/jpeg', '-H', 'x-upsert: true',
                     '--data-binary', '@-'], input=new_bytes, capture_output=True).stdout
                if b'error' in up.lower() and b'"Key"' not in up:
                    print(f'    upload failed: {up[:160]!r}')
                    stats['failed'] += 1
                    continue
                old_url = public
                new_url = f'{base}/storage/v1/object/public/{bucket}/{new_path}'
                # Point the rows at the new object BEFORE deleting the old one, so a
                # failure here leaves a working URL rather than a broken card.
                run_sql(ref, "update experience_rankings set photos = "
                             f"array_replace(photos, '{old_url}', '{new_url}') "
                             f"where '{old_url}' = any(photos)")
                run_sql(ref, "update users set avatar_url = "
                             f"'{new_url}' where avatar_url = '{old_url}'")
                subprocess.run(['curl', '-s', '-X', 'DELETE',
                                f'{base}/storage/v1/object/{bucket}/{path}',
                                '-H', f'apikey: {key}',
                                '-H', f'Authorization: Bearer {key}'],
                               capture_output=True)
                stats['converted'] += 1
                continue

            try:
                baked, applied = bake_orientation(data)
            except Exception as e:                      # noqa: BLE001
                print(f'    FAILED to apply orientation: {e}')
                stats['failed'] += 1
                continue
            new_bytes, removed = strip_jpeg(baked)
            saved = len(data) - len(new_bytes)
            rotated = f', baked orientation={applied}' if applied else ''
            print(f'  strip      {bucket}/{path}  ({tag}, drop {",".join(removed) or "-"}'
                  f'{rotated}, -{saved} bytes)' + ('' if apply else ' [dry run]'))
            if not apply:
                stats['stripped'] += 1
                continue
            up = subprocess.run(
                ['curl', '-s', '-X', 'POST',
                 f'{base}/storage/v1/object/{bucket}/{path}',
                 '-H', f'apikey: {key}', '-H', f'Authorization: Bearer {key}',
                 '-H', 'Content-Type: image/jpeg', '-H', 'x-upsert: true',
                 '--data-binary', '@-'], input=new_bytes, capture_output=True).stdout
            if b'"Key"' not in up:
                print(f'    upload failed: {up[:160]!r}')
                stats['failed'] += 1
                continue
            stats['stripped'] += 1

    print(f'\n  {stats}')
    if stats['failed']:
        sys.exit(1)


if __name__ == '__main__':
    main()
