import type { ReactNode } from 'react';
import { Artwork } from '../demo/Artwork';
import { Scale } from './Scale';

/** A heading over cards that slide sideways. */
export function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="row" data-scroll-section="">
      <h2 className="row__title">{title}</h2>
      <div className="row__items" data-scroll="x">
        {children}
      </div>
    </section>
  );
}

interface CardProps {
  title: string;
  detail?: ReactNode;
  art: number;
  /** Covers the artwork, such as a channel mark. */
  children?: ReactNode;
  progress?: { value: number; label: string };
  autoFocus?: boolean;
  focusId: string;
  onClick: () => void;
}

export function Card(props: CardProps) {
  const { title, detail, art, children, progress, autoFocus, focusId, onClick } = props;
  return (
    <button
      type="button"
      className="card"
      data-autofocus={autoFocus ? '' : undefined}
      data-focus-id={focusId}
      onClick={onClick}
    >
      <span className="card__picture">{children ?? <Artwork seed={art} />}</span>
      {progress && <Scale small value={progress.value} label={progress.label} />}
      <span className="card__title">{title}</span>
      {detail && <span className="card__detail">{detail}</span>}
    </button>
  );
}
