import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { focusables, focusQuietly } from '../focus/spatial';
import { ChannelMark } from './ChannelMark';
import { Icon, type IconName } from './Icon';
import { Scale } from './Scale';

/** A card this close to the end of the row counts as whole. */
const END = 48;

interface RowProps {
  title: string;
  /** Beside the heading, in sight when the end of the row is not. */
  action?: ReactNode;
  children: ReactNode;
}

/** A heading over cards that slide sideways. */
export function Row({ title, action, children }: RowProps) {
  const items = useRef<HTMLDivElement>(null);
  const note = () => {
    const area = items.current;
    const window = area?.parentElement;
    if (!area || !window) return;
    const { scrollLeft, clientWidth, scrollWidth } = area;
    window.classList.toggle('row__window--left', scrollLeft > 0);
    window.classList.toggle('row__window--right', scrollLeft + clientWidth < scrollWidth - END);
  };
  useLayoutEffect(note);
  /** For the pointer, which has no other way to the cards beyond the edge. */
  const slide = (side: 1 | -1) => {
    const area = items.current;
    if (!area) return;
    area.scrollLeft += side * area.clientWidth * 0.8;
    if (!area.contains(document.activeElement)) return;
    const box = area.getBoundingClientRect();
    const next = focusables(area).find((card) => {
      const { left, right } = card.getBoundingClientRect();
      return left >= box.left && right <= box.right;
    });
    if (next) focusQuietly(next);
  };
  return (
    <section className="row" data-scroll-section="">
      <div className="row__head">
        <h2 className="row__title">{title}</h2>
        {action}
      </div>
      <div className="row__window">
        <div className="row__items" data-scroll="x" ref={items} onScroll={note}>
          {children}
        </div>
        <span className="row__more row__more--left" aria-hidden="true" onClick={() => slide(-1)}>
          <Icon name="left" />
        </span>
        <span className="row__more row__more--right" aria-hidden="true" onClick={() => slide(1)}>
          <Icon name="right" />
        </span>
      </div>
    </section>
  );
}

interface CardProps {
  title: string;
  detail?: ReactNode;
  /** Address of the picture. */
  logo: string;
  /** For posters. */
  tall?: boolean;
  progress?: { value: number; label: string };
  autoFocus?: boolean;
  focusId: string;
  onClick: () => void;
}

interface ActionCardProps {
  title: string;
  icon: IconName;
  focusId: string;
  onClick: () => void;
}

/** Ends a row of posters with something to do about them. */
export function ActionCard({ title, icon, focusId, onClick }: ActionCardProps) {
  return (
    <button type="button" className="card card--tall" data-focus-id={focusId} onClick={onClick}>
      <span className="card__picture card__picture--action">
        <Icon name={icon} />
      </span>
      <span className="card__title">{title}</span>
    </button>
  );
}

export function Card(props: CardProps) {
  const { title, detail, logo, tall = false, progress, autoFocus, focusId, onClick } = props;
  return (
    <button
      type="button"
      className={tall ? 'card card--tall' : 'card'}
      data-autofocus={autoFocus ? '' : undefined}
      data-focus-id={focusId}
      onClick={onClick}
    >
      <span className="card__picture">
        <ChannelMark name={title} logo={logo} />
      </span>
      {progress && <Scale small value={progress.value} label={progress.label} />}
      <span className="card__title">{title}</span>
      {detail && <span className="card__detail">{detail}</span>}
    </button>
  );
}
