import { KEY } from './keys';

interface WebOSSystem {
  platformBack?: () => void;
}

declare global {
  interface Window {
    /** webOS TV 5.0 and later. */
    webOSSystem?: WebOSSystem;
    /** Older name, still present on 5.0. */
    PalmSystem?: WebOSSystem;
  }
}

/** Calls the handler on the remote's Back key (Esc in a desktop browser). */
export function onBack(handler: () => void): () => void {
  const listener = (event: KeyboardEvent) => {
    if (event.keyCode !== KEY.back && event.keyCode !== KEY.escape) return;
    event.preventDefault();
    // Holding the key must not leave several screens at once.
    if (!event.repeat) handler();
  };
  window.addEventListener('keydown', listener);
  return () => window.removeEventListener('keydown', listener);
}

/**
 * Hands Back over to the system at the root screen: webOS 5 opens Home and
 * webOS 6 and later ask whether to exit. Returns false outside the TV.
 */
export function leaveApp(): boolean {
  const system = [window.webOSSystem, window.PalmSystem].find(
    (candidate) => typeof candidate?.platformBack === 'function',
  );
  if (!system?.platformBack) return false;
  system.platformBack();
  return true;
}
