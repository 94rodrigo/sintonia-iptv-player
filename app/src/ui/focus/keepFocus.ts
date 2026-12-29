import { KEY } from '../../platform/keys';
import { currentScope, focusables, focusElement, focusFirst } from './spatial';

const CLICKABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], label, [tabindex="0"]';
const RECOVERY_KEYS: readonly number[] = [KEY.left, KEY.up, KEY.right, KEY.down, KEY.ok];

const isLost = () => !document.activeElement || document.activeElement === document.body;

/**
 * Keeps the focus from getting lost. A Magic Remote click on empty space no
 * longer clears it, and when the focused item disappears, its closest
 * neighbour takes the focus at once. An arrow or OK also brings it back.
 */
export function keepFocus(): () => void {
  // The first screen takes the focus before this starts.
  let last = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let place = last?.getBoundingClientRect();

  const remember = (event: FocusEvent) => {
    if (!(event.target instanceof HTMLElement)) return;
    last = event.target;
    place = last.getBoundingClientRect();
  };

  const blockEmptyClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest(CLICKABLE)) return;
    event.preventDefault();
  };

  /** Never picks the menu while the screen has something else. */
  const recover = () => {
    const scope = currentScope();
    const items = focusables(scope);
    const from = place;
    if (last && items.includes(last)) return focusElement(last);
    // The main button gave its place to the main one of what came next.
    const isMain = last?.dataset['autofocus'] !== undefined;
    const hasMain = items.some((item) => item.dataset['autofocus'] !== undefined);
    if (!from || (isMain && hasMain)) return focusFirst(scope);
    const farness = (item: HTMLElement) => {
      const to = item.getBoundingClientRect();
      return Math.abs(to.left - from.left) + Math.abs(to.top - from.top);
    };
    const content = items.filter((item) => !item.closest('[data-focus-side]'));
    const [first, ...others] = content.length > 0 ? content : items;
    if (!first) return undefined;
    return focusElement(
      others.reduce((best, item) => (farness(item) < farness(best) ? item : best), first),
    );
  };

  const recoverOnKey = (event: KeyboardEvent) => {
    if (!RECOVERY_KEYS.includes(event.keyCode) || !isLost()) return;
    recover();
    if (!isLost()) event.preventDefault();
  };

  const observer = new MutationObserver(() => {
    if (last && !last.isConnected && isLost()) recover();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('focusin', remember);
  document.addEventListener('mousedown', blockEmptyClick);
  document.addEventListener('keydown', recoverOnKey);
  return () => {
    observer.disconnect();
    document.removeEventListener('focusin', remember);
    document.removeEventListener('mousedown', blockEmptyClick);
    document.removeEventListener('keydown', recoverOnKey);
  };
}
