import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { KEY } from '../../platform/keys';
import { directionOf, focusElement } from '../focus/spatial';
import { Icon } from './Icon';

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The user finished typing. */
  onDone?: () => void;
  /** Shown under the field. An error replaces the help. */
  help?: ReactNode | undefined;
  error?: string | null;
  /** `url` brings up the TV keyboard made for addresses. */
  type?: 'text' | 'url' | 'password';
  maxLength?: number;
  autoFocus?: boolean;
  focusId?: string;
}

/**
 * Arrows rest on the box around the input, because the TV opens its keyboard
 * as soon as an input takes the focus. OK goes into the input, and OK or Back
 * comes out of it. Same approach as LG's own Moonstone.
 */
export function TextField(props: Props) {
  const { label, value, onChange, onDone, help, error, type = 'text' } = props;
  const { maxLength = 500, autoFocus, focusId } = props;
  const { t } = useTranslation();
  const box = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const armed = useRef(false);
  const keyboardGone = useRef(false);

  useEffect(() => {
    // The voice button hides the keyboard for a moment, so this only takes
    // note: leaving the input now would cancel the dictation.
    const onKeyboard = (event: Event) => {
      const { detail } = event as CustomEvent<{ visibility?: boolean } | null>;
      keyboardGone.current = detail?.visibility === false;
    };
    document.addEventListener('keyboardStateChange', onKeyboard);
    return () => document.removeEventListener('keyboardStateChange', onKeyboard);
  }, []);

  const leave = () => {
    if (box.current) focusElement(box.current);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const { keyCode, repeat } = event;
    if (event.target === box.current) {
      if (keyCode !== KEY.ok) return;
      event.preventDefault();
      // Opens on release. Otherwise the same press could also close it.
      if (!repeat) armed.current = true;
      return;
    }
    const keep = () => {
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
    };
    if (keyCode === KEY.back || keyCode === KEY.escape) {
      event.preventDefault();
      keep();
      if (!repeat) leave();
    } else if (keyCode === KEY.ok) {
      event.preventDefault();
      if (repeat) return;
      leave();
      armed.current = keyboardGone.current;
    } else if (keyboardGone.current && directionOf(keyCode)) {
      leave();
    } else if (keyCode === KEY.left || keyCode === KEY.right) {
      // Moves the cursor in the text, not the focus.
      keep();
    }
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (event.keyCode !== KEY.ok || !armed.current) return;
    armed.current = false;
    if (document.activeElement === box.current) input.current?.focus({ preventScroll: true });
  };

  return (
    <label className={error ? 'field field--error' : 'field'} data-scroll-section="">
      <span className="field__label">{label}</span>
      <span
        ref={box}
        className={editing ? 'field__box field__box--editing' : 'field__box'}
        tabIndex={0}
        data-autofocus={autoFocus ? '' : undefined}
        data-focus-id={focusId}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      >
        <input
          ref={input}
          className="field__input"
          type={type}
          tabIndex={-1}
          value={value}
          maxLength={maxLength}
          placeholder={editing ? undefined : t('common.typeHint')}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onChange(event.target.value)}
          onFocus={(event) => {
            keyboardGone.current = false;
            setEditing(true);
            // To go on from what is there, and not in front of it.
            event.currentTarget.setSelectionRange(value.length, value.length);
            // Goes to the top, because the keyboard covers the bottom.
            const field = event.currentTarget.closest('.field');
            const area = field?.closest<HTMLElement>('[data-scroll="y"]');
            if (!field || !area) return;
            area.scrollTop += field.getBoundingClientRect().top - area.getBoundingClientRect().top;
          }}
          onBlur={() => {
            setEditing(false);
            onDone?.();
          }}
        />
      </span>
      <span className="field__help" role={error ? 'alert' : undefined}>
        {error && <Icon name="warning" />}
        {error ?? help}
      </span>
    </label>
  );
}
