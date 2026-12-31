import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { focusables, focusElement, focusFirst } from '../focus/spatial';
import { useBack } from '../navigation';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** Keeps the focus inside while open and gives it back when closed. */
function useOverlay(onClose: () => void) {
  const scope = useRef<HTMLDivElement>(null);
  useBack(onClose);
  useLayoutEffect(() => {
    const opener = document.activeElement;
    // Coming back to this screen later also returns to the opener.
    const id = opener?.closest<HTMLElement>('[data-focus-id]')?.dataset['focusId'];
    if (scope.current && id) scope.current.dataset['focusId'] = id;
    if (scope.current) focusFirst(scope.current);
    return () => {
      // What opened it may have left the screen and come back meanwhile.
      const again =
        id && !opener?.isConnected
          ? focusables(document.body).find((item) => item.dataset['focusId'] === id)
          : opener;
      if (again instanceof HTMLElement && again.isConnected) focusElement(again);
    };
  }, []);
  return scope;
}

/** A question that must be answered before going on. */
export function Dialog({ title, onClose, children }: Props) {
  const scope = useOverlay(onClose);
  return (
    <div className="dialog" data-focus-scope="" ref={scope} role="dialog" aria-label={title}>
      <div className="dialog__box">
        <h2 className="dialog__title">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Options at the side, with the picture still in sight. */
export function Panel({ title, onClose, children }: Props) {
  const scope = useOverlay(onClose);
  return (
    <>
      <div className="panel__backdrop" onClick={onClose} />
      <div className="panel" data-focus-scope="" ref={scope} role="dialog" aria-label={title}>
        <h2 className="panel__title">{title}</h2>
        <div className="panel__content" data-scroll="y">
          {children}
        </div>
      </div>
    </>
  );
}
