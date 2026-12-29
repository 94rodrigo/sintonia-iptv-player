import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { focusFirst, focusQuietly } from '../focus/spatial';

const CONTROLS_MS = 6000;

/**
 * Controls that leave by themselves. While they are hidden, the focus rests on
 * the picture, and the first key only brings them back. Without a picture they
 * stay: there is nothing for them to cover.
 */
export function useControls(hold: boolean, hasPicture: boolean) {
  const stage = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [activity, setActivity] = useState(0);

  if (!hasPicture && !visible) setVisible(true);

  useEffect(() => {
    if (!visible || hold || !hasPicture) return undefined;
    const timer = setTimeout(() => setVisible(false), CONTROLS_MS);
    return () => clearTimeout(timer);
  }, [visible, hold, hasPicture, activity]);

  const wake = useCallback(() => {
    setVisible(true);
    setActivity((count) => count + 1);
  }, []);
  return { stage, visible, wake };
}

/** Moves the focus along when what is on the picture changes, unless a panel has it. */
export function useStageFocus(
  stage: RefObject<HTMLDivElement | null>,
  content: string,
  panel: boolean,
) {
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || panel) return;
    const controls = element.querySelector<HTMLElement>('[data-stage-focus]');
    if (!controls) focusQuietly(element);
    else if (!controls.contains(document.activeElement)) focusFirst(controls);
  }, [stage, content, panel]);
}
