/**
 * The "magic eye" of valve radios: the light closes in as the station gets
 * tuned. Stands for every wait in the app. Made of boxes, not SVG, because
 * Chromium 68 only animates boxes smoothly.
 */
export function TuningEye({ label, large = false }: { label: string; large?: boolean }) {
  return (
    <div className={large ? 'eye eye--large' : 'eye'} role="status">
      <span className="eye__glass" aria-hidden="true">
        <span className="eye__light eye__light--left" />
        <span className="eye__light eye__light--right" />
        <span className="eye__cap" />
      </span>
      <span className="eye__label">{label}</span>
    </div>
  );
}
