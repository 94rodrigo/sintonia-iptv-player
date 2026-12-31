import { Fragment } from 'react';

/** A name that may have no spaces: a line may end after a point. Three lines at most. */
export function FileName({ name }: { name: string }) {
  return (
    <span className="option__title--file">
      {(name.match(/[^._]+[._]*|[._]+/g) ?? []).map((piece, index) => (
        <Fragment key={index}>
          {index > 0 && <wbr />}
          {piece}
        </Fragment>
      ))}
    </span>
  );
}
