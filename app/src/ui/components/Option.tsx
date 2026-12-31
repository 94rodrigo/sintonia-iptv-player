import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { KEY } from '../../platform/keys';
import { Icon, type IconName } from './Icon';

interface Props {
  title: ReactNode;
  detail?: ReactNode;
  /** Shown at the end of the row, such as the current value. */
  value?: ReactNode;
  icon?: IconName;
  /** For lists where one item is chosen. */
  checked?: boolean;
  /** Turns on and off by itself, instead of being one choice among others. */
  toggle?: boolean;
  /** Opens another screen or panel. */
  opens?: boolean;
  autoFocus?: boolean;
  focusId?: string;
  lang?: string;
  onKeyDown?: (event: KeyboardEvent) => void;
  onFocus?: () => void;
  onClick: (event: MouseEvent) => void;
}

/** A row that opens something or chooses a value. */
export function Option(props: Props) {
  const { title, detail, value, icon, checked, toggle, opens } = props;
  const { autoFocus, focusId, lang, onKeyDown, onFocus, onClick } = props;
  const role = toggle ? 'checkbox' : 'radio';
  return (
    <button
      type="button"
      className="option"
      role={checked === undefined ? undefined : role}
      aria-checked={checked}
      lang={lang}
      data-autofocus={autoFocus ? '' : undefined}
      data-focus-id={focusId}
      data-group-entry={checked && !toggle ? '' : undefined}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onClick={onClick}
    >
      {icon && <Icon name={icon} />}
      <span className="option__text">
        <span className="option__title">{title}</span>
        {detail && <span className="option__detail">{detail}</span>}
      </span>
      {value && <span className="option__value">{value}</span>}
      {opens && (
        <span className="option__opens">
          <Icon name="right" />
        </span>
      )}
      {checked !== undefined && (
        <span className={toggle ? 'option__check option__check--toggle' : 'option__check'}>
          {checked && <Icon name="check" />}
        </span>
      )}
    </button>
  );
}

interface ChoiceProps<T extends string> {
  title: string;
  options: readonly T[];
  value: T;
  labelOf: (option: T) => string;
  focusId?: string;
  onChange: (option: T) => void;
}

/**
 * A row for a few values. OK goes to the next one and starts over at the end.
 * The arrows go both ways and leave the row at the ends.
 */
export function Choice<T extends string>(props: ChoiceProps<T>) {
  const { title, options, value, labelOf, focusId, onChange } = props;
  const index = options.indexOf(value);
  const select = (option: T | undefined) => {
    if (option !== undefined) onChange(option);
    return option !== undefined;
  };
  return (
    <Option
      title={title}
      {...(focusId !== undefined && { focusId })}
      value={
        <span className="choice">
          <span
            className={index > 0 ? 'choice__arrow' : 'choice__arrow choice__arrow--end'}
            data-step="-1"
          >
            <Icon name="left" />
          </span>
          <span>{labelOf(value)}</span>
          <span
            className={
              index < options.length - 1 ? 'choice__arrow' : 'choice__arrow choice__arrow--end'
            }
            data-step="1"
          >
            <Icon name="right" />
          </span>
        </span>
      }
      onKeyDown={(event) => {
        const step = event.keyCode === KEY.left ? -1 : event.keyCode === KEY.right ? 1 : 0;
        if (step === 0) return;
        // Holding the arrow stops at the end. Another press leaves the row.
        if (select(options[index + step]) || event.repeat) event.preventDefault();
      }}
      onClick={({ target }) => {
        // With the pointer, each arrow goes its own way.
        const arrow = target instanceof Element ? target.closest('[data-step]') : null;
        if (arrow) select(options[index + Number(arrow.getAttribute('data-step'))]);
        else select(options[(index + 1) % options.length]);
      }}
    />
  );
}
