import { KEY } from '../../platform/keys';

export type Direction = 'left' | 'up' | 'right' | 'down';

export const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled):not([tabindex="-1"]), a[href], [tabindex="0"]:not([aria-disabled="true"])';

const DIRECTIONS: Record<number, Direction> = {
  [KEY.left]: 'left',
  [KEY.up]: 'up',
  [KEY.right]: 'right',
  [KEY.down]: 'down',
};

/** Items may touch or overlap a little and still count as neighbours. */
const TOLERANCE = 10;

export const directionOf = (keyCode: number): Direction | undefined => DIRECTIONS[keyCode];

/** The open dialog or panel, which keeps the focus inside, or the whole page. */
export function currentScope(): HTMLElement {
  const scopes = document.querySelectorAll<HTMLElement>('[data-focus-scope]');
  return scopes[scopes.length - 1] ?? document.body;
}

export function focusables(scope: HTMLElement): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.getClientRects().length > 0,
  );
}

/** Lower is closer. Null when the target is not in that direction. */
export function distance(from: DOMRect, to: DOMRect, direction: Direction): number | null {
  const horizontal = direction === 'left' || direction === 'right';
  const gap = {
    left: from.left - to.right,
    right: to.left - from.right,
    up: from.top - to.bottom,
    down: to.top - from.bottom,
  }[direction];
  if (gap < -TOLERANCE) return null;
  const aside = horizontal
    ? Math.max(0, to.top - from.bottom, from.top - to.bottom)
    : Math.max(0, to.left - from.right, from.left - to.right);
  const offset = horizontal
    ? Math.abs(to.top + to.bottom - from.top - from.bottom) / 2
    : Math.abs(to.left - from.left);
  return Math.max(0, gap) + aside * 3 + offset / 10;
}

/**
 * Where an area should scroll to show from `top` to `bottom`. Going down, it
 * stops at the start of a section, so that nothing is left cut at the top.
 */
function scrollFor(area: HTMLElement, box: DOMRect, item: DOMRect): number {
  const top = item.top - box.top + area.scrollTop;
  if (item.top < box.top) return top;
  if (item.bottom <= box.bottom) return area.scrollTop;
  const needed = item.bottom - box.bottom + area.scrollTop;
  const starts = [...area.querySelectorAll('[data-scroll-section]')]
    .map((section) => section.getBoundingClientRect().top - box.top + area.scrollTop)
    .filter((start) => start >= needed && start <= top);
  return starts.length > 0 ? Math.min(...starts) : needed;
}

/** Brings the element into its scrolling areas, with room around it. */
export function reveal(element: HTMLElement) {
  let area = element.parentElement?.closest<HTMLElement>('[data-scroll]');
  while (area) {
    const box = area.getBoundingClientRect();
    if (area.dataset['scroll'] === 'x') {
      const item = element.getBoundingClientRect();
      const room = 80;
      if (item.left < box.left + room) area.scrollLeft += item.left - box.left - room;
      else if (item.right > box.right - room) area.scrollLeft += item.right - box.right + room;
    } else {
      // Whole sections move, so that their headings stay with them.
      const section = element.closest<HTMLElement>('[data-scroll-section]') ?? element;
      const target = scrollFor(area, box, section.getBoundingClientRect());
      if (target !== area.scrollTop) area.scrollTop = target;
    }
    area = area.parentElement?.closest<HTMLElement>('[data-scroll]');
  }
}

/** Puts the start of the element at the top of its area. */
export function alignTop(element: Element) {
  const area = element.parentElement?.closest<HTMLElement>('[data-scroll="y"]');
  if (area)
    area.scrollTop += element.getBoundingClientRect().top - area.getBoundingClientRect().top;
}

/** Focuses without scrolling. */
export const focusQuietly = (element: HTMLElement) => element.focus({ preventScroll: true });

export function focusElement(element: HTMLElement) {
  focusQuietly(element);
  reveal(element);
}

/** The one that a screen marked with this name, if it is there. */
export function focusNamed(name: string) {
  const element = document.querySelector<HTMLElement>(`[data-focus-id="${name}"]`);
  if (element) focusElement(element);
}

/**
 * The same, after something that took a while. Whoever went to another section
 * meanwhile stays there.
 */
export function focusNamedLate(name: string) {
  const active = document.activeElement;
  const target = document.querySelector<HTMLElement>(`[data-focus-id="${name}"]`);
  const isAway =
    active instanceof HTMLElement &&
    active !== document.body &&
    !active.closest('[role="dialog"]') &&
    !target?.closest('section')?.contains(active);
  if (target && !isAway) focusElement(target);
}

/** Focuses the marked item of the scope, or its first one. The menu comes last. */
export function focusFirst(scope: HTMLElement) {
  const items = focusables(scope);
  const target =
    items.find((item) => 'autofocus' in item.dataset) ??
    items.find((item) => !item.closest('[data-focus-side]')) ??
    items[0];
  if (target) focusElement(target);
}

/** Moves the focus to the closest item in that direction, if there is one. */
export function moveFocus(direction: Direction): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return false;
  const from = active.getBoundingClientRect();
  const vertical = direction === 'up' || direction === 'down';
  const side = active.closest('[data-focus-side]');
  const area = active.closest('[data-scroll="y"]');
  let best: { element: HTMLElement; score: number } | null = null;
  for (const element of focusables(currentScope())) {
    if (element.contains(active)) continue;
    // The menu is beside the content: it is never above or below it.
    if (vertical && element.closest('[data-focus-side]') !== side) continue;
    const to = element.getBoundingClientRect();
    // Sideways stays in the same row. Another column may be at any height.
    const aligned = to.top < from.bottom && to.bottom > from.top;
    if (!vertical && !aligned && area && element.closest('[data-scroll="y"]') === area) continue;
    const score = distance(from, to, direction);
    if (score !== null && (!best || score < best.score)) best = { element, score };
  }
  if (!best) return false;
  const group = best.element.closest('[data-focus-group]');
  const entry =
    group && !group.contains(active)
      ? group.querySelector<HTMLElement>('[data-group-entry]')
      : null;
  focusElement(entry ?? best.element);
  return true;
}

/** Arrow keys for everything that does not handle them itself. */
export function installSpatialNavigation(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    // A held OK would press the same button again and again.
    if (event.keyCode === KEY.ok && event.repeat) event.preventDefault();
    const direction = directionOf(event.keyCode);
    if (!direction || event.defaultPrevented) return;
    if (moveFocus(direction)) event.preventDefault();
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
