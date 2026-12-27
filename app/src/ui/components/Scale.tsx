interface Props {
  /** From 0 to 1. */
  value: number;
  label: string;
  /** Thin version for cards and rows. */
  small?: boolean;
}

/** A tuner scale. The needle marks the current point. */
export function Scale({ value, label, small = false }: Props) {
  const position = Math.max(0, Math.min(value, 1)) * 100;
  return (
    <div
      className={small ? 'scale scale--small' : 'scale'}
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(position)}
    >
      <div className="scale__done" style={{ width: `${position}%` }} />
      <div className="scale__needle" style={{ left: `${position}%` }} />
    </div>
  );
}
