import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

interface MessageProps {
  children?: ReactNode;
  icon: IconName;
  title: string;
  detail: string;
}

/** An empty screen that says what to do next. */
export function Message({ icon, title, detail, children }: MessageProps) {
  return (
    <div className="message">
      <Icon name={icon} />
      <h2 className="message__title">{title}</h2>
      <p className="message__detail">{detail}</p>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

export type ErrorAction =
  'retry' | 'otherChannel' | 'editList' | 'changeFormat' | 'useRemote' | 'back';

const ACTIONS = {
  offline: ['retry'],
  timeout: ['retry', 'back'],
  unavailable: ['retry', 'otherChannel'],
  credentials: ['editList', 'back'],
  expired: ['back'],
  connections: ['retry', 'back'],
  format: ['changeFormat', 'back'],
  service: ['retry', 'back'],
  movieUnavailable: ['retry', 'back'],
  movieFormat: ['back'],
  pairingClosed: ['retry', 'useRemote'],
  pairingIdle: ['retry', 'useRemote'],
  pairingFailed: ['retry', 'useRemote'],
  noSubtitles: ['back'],
  subtitleQuota: ['back'],
  noSubtitleProvider: ['back'],
} as const satisfies Record<string, readonly ErrorAction[]>;

export type ErrorCode = keyof typeof ACTIONS;
export const ERROR_CODES = Object.keys(ACTIONS) as ErrorCode[];

const LABELS: Record<ErrorAction, string> = {
  retry: 'common.retry',
  otherChannel: 'errors.otherChannel',
  editList: 'errors.editList',
  changeFormat: 'errors.changeFormat',
  useRemote: 'pair.useRemote',
  back: 'common.back',
};

/** What went wrong and what can be done about it. The first action is the best one. */
export function ErrorMessage({
  code,
  actions = ACTIONS[code],
  detail,
  subject,
  onAction,
}: {
  code: ErrorCode;
  /** When not all the usual ones apply. */
  actions?: readonly ErrorAction[];
  detail?: string | undefined;
  /** What it is about, when the screen does not say it whole. */
  subject?: string;
  onAction: (action: ErrorAction) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="message" role="alert">
      <Icon name="warning" />
      {subject && <p className="message__subject">{subject}</p>}
      <h2 className="message__title">{t(`errors.${code}.title`)}</h2>
      <p className="message__detail">{detail ?? t(`errors.${code}.detail`)}</p>
      <div className="actions">
        {actions.map((action, index) => (
          <Button key={action} primary={index === 0} onClick={() => onAction(action)}>
            {t(LABELS[action])}
          </Button>
        ))}
      </div>
    </div>
  );
}
