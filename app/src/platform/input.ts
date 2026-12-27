/** Longer than the wait before a held key starts to repeat. */
const REPEAT_MS = 1000;

/**
 * Makes the remote's events trustworthy before anything else sees them:
 *
 * - a key that comes again without being released counts as a repeat, since
 *   nothing says that webOS 5 fills in `repeat`;
 * - a pointer that stands still does not move. Chromium 68 sends mouse moves
 *   when the page scrolls under it.
 */
export function normalizeInput(): () => void {
  const held = new Map<number, number>();
  let x = NaN;
  let y = NaN;

  const onKeyDown = (event: KeyboardEvent) => {
    const since = event.timeStamp - (held.get(event.keyCode) ?? -Infinity);
    held.set(event.keyCode, event.timeStamp);
    // The key may have been released where the app could not see it.
    if (!event.repeat && since < REPEAT_MS) {
      Object.defineProperty(event, 'repeat', { value: true });
    }
  };
  const onKeyUp = (event: KeyboardEvent) => held.delete(event.keyCode);
  const release = () => held.clear();
  const onMouseMove = (event: MouseEvent) => {
    const still = event.clientX === x && event.clientY === y;
    x = event.clientX;
    y = event.clientY;
    if (still) event.stopImmediatePropagation();
  };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', release);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('blur', release);
    document.removeEventListener('visibilitychange', release);
  };
}
