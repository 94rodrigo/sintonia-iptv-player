import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isLocal, parseAddress } from '../../domain/address';
import { hash } from '../../domain/hash';
import { useListsState } from '../../state/ListsContext';

/** While the list slides fast, the pictures on the way are not even asked for. */
const WAIT_MS = 150;
const GIVE_UP_MS = 15_000;

let watcher: IntersectionObserver | undefined;
const watched = new Map<Element, () => void>();

/** Rows have many cards beyond the edge, and most of them are never seen. */
function whenInSight(element: Element, act: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    act();
    return () => undefined;
  }
  watcher ??= new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) watched.get(target)?.();
  });
  watched.set(element, act);
  watcher.observe(element);
  return () => {
    watched.delete(element);
    watcher?.unobserve(element);
  };
}

/**
 * Pictures that did not come, not to be asked for at each passage. Only their
 * hashes: an address may carry the account of a list, even one deleted since.
 */
const missing = new Set<string>();
const MAX_MISSING = 500;

function noteMissing(address: string): void {
  if (missing.size >= MAX_MISSING) missing.clear();
  missing.add(hash(address));
}

/**
 * Lists name posters of up to 2000x3000, which take 24 MB each once open. This
 * library of posters gives the same picture in the size of the screen.
 */
const inSize = (address: string): string =>
  address.replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)[^/]+\//i, '$1w342/');

function Remote({ address, children }: { address: string; children: ReactNode }) {
  const [state, setState] = useState<'waiting' | 'asked' | 'ready' | 'failed'>('waiting');
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (missing.has(hash(address)) || !image.current) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = whenInSight(image.current, () => {
      timer ??= setTimeout(() => setState('asked'), WAIT_MS);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [address]);
  useEffect(() => {
    if (state !== 'asked') return undefined;
    const element = image.current;
    // It may be the network: the next time, it is asked for again.
    const timer = setTimeout(() => setState('failed'), GIVE_UP_MS);
    return () => {
      clearTimeout(timer);
      // Out of the page, it would still be downloaded, in front of the others.
      if (element && !element.complete) element.removeAttribute('src');
    };
  }, [address, state]);
  return (
    <>
      {state !== 'ready' && children}
      {state !== 'failed' && (
        <img
          ref={image}
          className={state === 'ready' ? 'picture' : 'picture picture--hidden'}
          src={state === 'waiting' ? undefined : address}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setState('ready')}
          onError={() => {
            noteMissing(address);
            setState('failed');
          }}
        />
      )}
    </>
  );
}

/**
 * A picture that the list names. What is inside takes its place until it
 * arrives, and stays if it never does.
 */
export function Picture({ address, children }: { address: string; children: ReactNode }) {
  const list = useListsState(
    ({ current, profiles }) => profiles.find(({ id }) => id === current)?.address ?? '',
  );
  // A list from the internet has no business with the devices of the home.
  const isAllowed = useMemo(
    () => parseAddress(address) !== null && (!isLocal(address) || isLocal(list)),
    [address, list],
  );
  if (!isAllowed) return children;
  return (
    <Remote key={address} address={inSize(address)}>
      {children}
    </Remote>
  );
}
