import { currentScope, FOCUSABLE, focusables, focusQuietly } from './spatial';

const focusAt = (element: Element | null) => {
  const item = element?.closest<HTMLElement>(FOCUSABLE);
  // What is behind a dialog or a panel does not react.
  if (item && item !== document.activeElement && currentScope().contains(item)) focusQuietly(item);
  return item;
};

/**
 * Magic Remote: the item under the pointer takes the focus, so there are never
 * two highlights, and the wheel scrolls what is under the pointer. The focus
 * does not scroll here, or the page would run away from the pointer.
 */
export function installPointer(): () => void {
  const onMouseMove = (event: MouseEvent) => {
    // Moving the pointer while typing must not close the keyboard.
    if (document.activeElement instanceof HTMLInputElement) return;
    if (event.target instanceof Element) focusAt(event.target);
  };
  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const area = event.target.closest<HTMLElement>('[data-scroll="y"]');
    if (!area || !currentScope().contains(area)) return;
    area.scrollTop += event.deltaY;
    if (document.activeElement instanceof HTMLInputElement) return;
    if (focusAt(document.elementFromPoint(event.clientX, event.clientY))) return;
    const active = document.activeElement;
    if (!active || !area.contains(active)) return;
    // The focus never stays on an item that scrolled out of sight.
    const box = area.getBoundingClientRect();
    const isVisible = (element: Element) => {
      const item = element.getBoundingClientRect();
      return item.top >= box.top && item.bottom <= box.bottom;
    };
    if (isVisible(active)) return;
    const next = focusables(area).find(isVisible);
    if (next) focusQuietly(next);
  };
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('wheel', onWheel);
  return () => {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('wheel', onWheel);
  };
}
