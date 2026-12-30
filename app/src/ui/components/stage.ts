import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { focusFirst, focusQuietly } from '../focus/spatial';
import { useBack } from '../navigation';

const CONTROLS_MS = 6000;
/** Pressing Back shakes the Magic Remote, which moves the pointer. */
const SHAKE_MS = 1000;

/**
 * Controls that leave by themselves, or with Back. While they are hidden, the
 * focus rests on the picture, and the first key only brings them back. Without
 * a picture they stay: there is nothing for them to cover, and Back leaves.
 */
export function useControls(panel: boolean, hasPicture: boolean, isPaused = false) {
  const stage = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [activity, setActivity] = useState(0);
  /** The user sent them away, and since then only the pointer moved. */
  const [isDismissed, setDismissed] = useState(false);
  const dismissedAt = useRef(-SHAKE_MS);

  if (!hasPicture && !visible) setVisible(true);
  if (!hasPicture && isDismissed) setDismissed(false);

  useEffect(() => {
    if (!visible || panel || isPaused || !hasPicture) return undefined;
    const timer = setTimeout(() => setVisible(false), CONTROLS_MS);
    return () => clearTimeout(timer);
  }, [visible, panel, isPaused, hasPicture, activity]);

  const show = useCallback(() => {
    setVisible(true);
    setActivity((count) => count + 1);
  }, []);
  const wake = useCallback(() => {
    setDismissed(false);
    show();
  }, [show]);
  /** A hand that shakes must not keep the user from leaving with Back. */
  const onPointer = useCallback(() => {
    if (performance.now() - dismissedAt.current >= SHAKE_MS) show();
  }, [show]);

  useBack(
    () => {
      dismissedAt.current = performance.now();
      setDismissed(true);
      setVisible(false);
    },
    visible && hasPicture && !panel && !isDismissed,
  );
  return { stage, visible, wake, onPointer };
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
