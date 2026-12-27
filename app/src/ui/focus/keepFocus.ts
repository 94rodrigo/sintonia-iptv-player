import { KEY } from '../../platform/keys';

const CONTROL =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]';
const FOCUSABLE = `${CONTROL}, [tabindex="0"]`;
const CLICKABLE = `${CONTROL}, label, [tabindex]`;
const RECOVERY_KEYS: readonly number[] = [KEY.left, KEY.up, KEY.right, KEY.down, KEY.ok];

/**
 * Keeps the focus from getting lost. A Magic Remote click on empty space no
 * longer clears it, and if the focused element disappears, the next arrow or
 * OK brings the focus back instead of doing nothing.
 */
export function keepFocus(): () => void {
  let last: HTMLElement | null = null;

  const remember = (event: FocusEvent) => {
    if (event.target instanceof HTMLElement) last = event.target;
  };

  const blockEmptyClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest(CLICKABLE)) return;
    event.preventDefault();
  };

  const recover = (event: KeyboardEvent) => {
    if (!RECOVERY_KEYS.includes(event.keyCode)) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const target =
      last?.isConnected && last.matches(`${CONTROL}, [tabindex]`)
        ? last
        : document.querySelector<HTMLElement>(FOCUSABLE);
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  document.addEventListener('focusin', remember);
  document.addEventListener('mousedown', blockEmptyClick);
  document.addEventListener('keydown', recover);
  return () => {
    document.removeEventListener('focusin', remember);
    document.removeEventListener('mousedown', blockEmptyClick);
    document.removeEventListener('keydown', recover);
  };
}
