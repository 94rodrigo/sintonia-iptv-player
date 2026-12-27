import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface Props {
  children: ReactNode;
  onClick: () => void;
  icon?: IconName;
  iconFilled?: boolean;
  /** The main action of the screen. */
  primary?: boolean;
  /** Where the arrows enter the group of buttons. */
  groupEntry?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  focusId?: string;
  lang?: string;
}

export function Button({
  children,
  onClick,
  icon,
  iconFilled = false,
  primary = false,
  groupEntry = false,
  disabled = false,
  autoFocus = false,
  focusId,
  lang,
}: Props) {
  return (
    <button
      type="button"
      className={primary ? 'button button--primary' : 'button'}
      lang={lang}
      disabled={disabled}
      data-autofocus={autoFocus ? '' : undefined}
      data-focus-id={focusId}
      data-group-entry={groupEntry ? '' : undefined}
      onClick={onClick}
    >
      {icon && <Icon name={icon} filled={iconFilled} />}
      <span>{children}</span>
    </button>
  );
}
