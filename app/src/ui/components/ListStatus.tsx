import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { FailureCode } from '../../domain/failure';
import type { Profile } from '../../domain/profile';
import type { Catalog, Summary } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { useFormat } from '../format';
import { useNavigation, type Route } from '../navigation';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { TuningEye } from './TuningEye';

/** What the user reads about each failure of a list. */
export const LIST_ERRORS = [
  'offline',
  'timeout',
  'unavailable',
  'interrupted',
  'credentials',
  'expired',
  'format',
  'empty',
  'too-large',
  'storage',
  'service',
  'unknown',
] as const satisfies readonly FailureCode[];
export type ListErrorCode = (typeof LIST_ERRORS)[number];

export const listErrorOf = (code: FailureCode): ListErrorCode =>
  LIST_ERRORS.find((known) => known === code) ?? 'unknown';

interface PlateProps {
  icon: IconName;
  title: string;
  detail: string;
  alert?: boolean;
  /** Buttons, with the best way out first. */
  children: ReactNode;
}

/** A screen without its content, which says why and what can be done. */
export function Plate({ icon, title, detail, alert = false, children }: PlateProps) {
  return (
    <div className="message" role={alert ? 'alert' : undefined}>
      <Icon name={icon} />
      <h2 className="message__title">{title}</h2>
      <p className="message__detail">{detail}</p>
      <div className="actions">{children}</div>
    </div>
  );
}

/**
 * How to get a list again. A file came from another device, and only from there
 * can it come once more.
 */
export const routeToGet = ({ id, type }: Pick<Profile, 'id' | 'type'>): Route =>
  type === 'file' ? { screen: 'pair', list: id } : { screen: 'importing', list: id };

type Action = 'retry' | 'edit' | 'lists';

/** What can be done about each failure. The first action is the best one. */
const ACTIONS: Record<ListErrorCode, readonly [Action, ...Action[]]> = {
  offline: ['retry', 'lists'],
  timeout: ['retry', 'edit', 'lists'],
  unavailable: ['retry', 'edit', 'lists'],
  interrupted: ['retry', 'lists'],
  credentials: ['edit', 'retry', 'lists'],
  expired: ['lists', 'retry'],
  format: ['edit', 'retry', 'lists'],
  empty: ['lists', 'retry'],
  'too-large': ['lists', 'retry'],
  storage: ['lists', 'retry'],
  service: ['retry', 'lists'],
  unknown: ['retry', 'edit', 'lists'],
};
const LABELS: Record<Action, string> = {
  retry: 'common.retry',
  edit: 'errors.editList',
  lists: 'lists.see',
};

interface ErrorProps {
  code: FailureCode;
  /** The list has no address to correct, nor to ask again. */
  isFile?: boolean;
  /** What the user still has, in spite of the failure. */
  note?: string | undefined;
  /** Only a sample, among others: it does not take the focus. */
  sample?: boolean;
  onAction: (action: Action) => void;
}

/** What went wrong with a list. */
export function ListError({ code, isFile = false, note, sample = false, onAction }: ErrorProps) {
  const { t } = useTranslation();
  const known = listErrorOf(code);
  const actions = ACTIONS[known].filter((action) => !isFile || action !== 'edit');
  const detail = isFile
    ? t([`fileErrors.${known}`, `listErrors.${known}.detail`])
    : t(`listErrors.${known}.detail`);
  return (
    <Plate
      icon="warning"
      alert
      title={t(`listErrors.${known}.title`)}
      detail={[detail, note].filter(Boolean).join(' ')}
    >
      {actions.map((action, index) => (
        <Button
          key={action}
          primary={index === 0}
          autoFocus={index === 0 && !sample}
          focusId={`error:${action}`}
          onClick={() => onAction(action)}
        >
          {t(isFile && action === 'retry' ? 'lists.resend' : LABELS[action])}
        </Button>
      ))}
    </Plate>
  );
}

/** "8,412 channels, 21,903 movies": only the kinds that the list has. */
export function useCounts() {
  const { t } = useTranslation();
  const format = useFormat();
  return (counts: Pick<Summary, 'channels' | 'movies' | 'series'>) =>
    (['channels', 'movies', 'series'] as const)
      .filter((kind) => counts[kind] > 0)
      .map((kind) =>
        t(`importing.${kind}`, { count: counts[kind], number: format.number(counts[kind]) }),
      );
}

function Downloading({ profile }: { profile: string }) {
  const progress = useListsState(({ importing }) => importing?.progress);
  const { t } = useTranslation();
  const { go } = useNavigation();
  const counts = useCounts();
  return (
    <div className="message message--waiting">
      <TuningEye large label={t('lists.downloading')} />
      <p className="downloading">{progress && counts(progress).join(', ')}</p>
      <div className="actions">
        <Button
          autoFocus
          focusId="follow"
          onClick={() => go({ screen: 'importing', list: profile })}
        >
          {t('lists.follow')}
        </Button>
      </div>
    </div>
  );
}

const useCurrent = () =>
  useListsState((state) => state.profiles.find(({ id }) => id === state.current));

/** Shows what depends on the list in use, or why there is nothing to show. */
export function WithCatalog({ children }: { children: (catalog: Catalog) => ReactNode }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const catalog = useListsState((state) => state.catalog);
  const current = useListsState((state) => state.current);
  const isImporting = useListsState((state) => state.importing?.profile === state.current);
  const failure = useListsState((state) => state.failures[state.current ?? '']);
  const profile = useCurrent();
  if (current === null || !profile) {
    return (
      <Plate icon="list" title={t('lists.none')} detail={t('lists.noneDetail')}>
        <Button primary autoFocus focusId="add" onClick={() => go({ screen: 'method' })}>
          {t('profiles.add')}
        </Button>
      </Plate>
    );
  }
  if (catalog) return children(catalog);
  if (isImporting) return <Downloading profile={current} />;
  const isFile = profile.type === 'file';
  if (failure) {
    const routes = {
      retry: routeToGet(profile),
      edit: { screen: 'profile', id: current },
      lists: { screen: 'profiles' },
    } as const;
    return <ListError code={failure} isFile={isFile} onAction={(action) => go(routes[action])} />;
  }
  return (
    <Plate
      icon="list"
      title={t(isFile ? 'lists.notSent' : 'lists.notDownloaded')}
      detail={t(isFile ? 'lists.notSentDetail' : 'lists.notDownloadedDetail')}
    >
      <Button
        primary
        autoFocus
        icon="refresh"
        focusId="update"
        onClick={() => go(routeToGet(profile))}
      >
        {t(isFile ? 'lists.resend' : 'lists.download')}
      </Button>
    </Plate>
  );
}

/** The saved list exists, but the TV cannot read it any more. */
export function BrokenCatalog() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const profile = useCurrent();
  const isFile = profile?.type === 'file';
  return (
    <Plate
      icon="warning"
      alert
      title={t('lists.broken')}
      detail={t(isFile ? 'lists.notSentDetail' : 'lists.brokenDetail')}
    >
      <Button
        primary
        autoFocus
        icon="refresh"
        focusId="update"
        onClick={() => profile && go(routeToGet(profile))}
      >
        {t(isFile ? 'lists.resend' : 'profiles.update')}
      </Button>
    </Plate>
  );
}

/** Says that the storage of the TV did not open. There is no screen behind it. */
export function NoStorage() {
  const { t } = useTranslation();
  const lists = useLists();
  return (
    <Plate icon="warning" alert title={t('lists.noStorage')} detail={t('lists.noStorageDetail')}>
      <Button primary autoFocus onClick={() => void lists.start()}>
        {t('common.retry')}
      </Button>
    </Plate>
  );
}
