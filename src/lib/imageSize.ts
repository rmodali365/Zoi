import { useEffect, useState } from 'react';
import { Image } from 'react-native';

/**
 * Natural aspect ratios (width / height) of remote photos.
 *
 * Nothing stores a photo's dimensions — `experience_rankings.photos` is a bare
 * array of URLs — so the only way to lay a photo out at its own shape is to ask
 * the image itself. `Image.getSize` reads the header through the same loader the
 * `<Image>` is about to use, so by the time a card is on screen the answer is
 * usually already in RN's cache.
 *
 * Results are memoized for the process, not per component: the feed, the detail
 * screen and the full-screen viewer all ask about the same URLs, and a photo's
 * shape never changes.
 */
const cache = new Map<string, number>();

// URLs already in flight, so a photo that appears on three cards is measured once.
const pending = new Map<string, Promise<number | null>>();

export function cachedAspect(uri: string): number | null {
  return cache.get(uri) ?? null;
}

export function measureAspect(uri: string): Promise<number | null> {
  const known = cache.get(uri);
  if (known !== undefined) return Promise.resolve(known);

  const inFlight = pending.get(uri);
  if (inFlight) return inFlight;

  const promise = new Promise<number | null>((resolve) => {
    Image.getSize(
      uri,
      (width, height) => {
        if (width > 0 && height > 0) {
          const aspect = width / height;
          cache.set(uri, aspect);
          resolve(aspect);
          return;
        }
        resolve(null);
      },
      // A photo that can't be measured still renders — the caller falls back to
      // its default box — so a failure here is not worth surfacing.
      () => resolve(null),
    );
  }).finally(() => pending.delete(uri));

  pending.set(uri, promise);
  return promise;
}

/**
 * The measured aspect ratios of `uris`, in order, with `null` for any that
 * haven't resolved (or couldn't be measured). Re-renders as they arrive.
 */
export function useAspects(uris: string[]): (number | null)[] {
  const key = uris.join('\n');
  const [aspects, setAspects] = useState<(number | null)[]>(() => uris.map(cachedAspect));

  useEffect(() => {
    let active = true;
    // Seed from the cache synchronously so an already-measured photo never
    // renders at the fallback size first.
    setAspects(uris.map(cachedAspect));

    uris.forEach((uri, i) => {
      if (cachedAspect(uri) !== null) return;
      measureAspect(uri).then((aspect) => {
        if (!active || aspect === null) return;
        setAspects((prev) => {
          const next = [...prev];
          next[i] = aspect;
          return next;
        });
      });
    });

    return () => { active = false; };
    // Keyed on the joined URLs rather than the array: a list row re-renders with a
    // fresh array holding the same photos on every parent update, and depending on
    // the array itself would restart the measuring each time. `uris` is read inside
    // the effect but is a pure function of `key`.
  }, [key]); // eslint-disable-line -- see above; react-hooks is not in the lint setup

  return aspects;
}
