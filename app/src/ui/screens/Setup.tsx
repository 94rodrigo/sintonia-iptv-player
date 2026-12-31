import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CatalogManifest } from '../../data/importCatalog';
import { writeSetting } from '../../data/settings';
import { toFailure, type FailureCode } from '../../domain/failure';
import type { Language } from '../../platform/language';
import { countOf } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { Button } from '../components/Button';
import { ListError } from '../components/ListStatus';
import { Notice } from '../components/Notice';
import { Option } from '../components/Option';
import { TuningEye } from '../components/TuningEye';
import { useFormat } from '../format';
import { useIsShown, useNavigation } from '../navigation';

export function LanguageOptions({ onChosen }: { onChosen: () => void }) {
  const { t, i18n } = useTranslation();
  const choose = (language: Language) => {
    writeSetting('language', language);
    void i18n.changeLanguage(language).then(onChosen);
  };
  return (
    <div role="radiogroup" aria-label={t('settings.language')} data-focus-group="">
      {(['en', 'pt-BR'] as const).map((language) => (
        <Option
          key={language}
          title={t(`language.${language}`)}
          lang={language}
          checked={i18n.language === language}
          autoFocus={i18n.language === language}
          focusId={`language:${language}`}
          onClick={() => choose(language)}
        />
      ))}
    </div>
  );
}

export function LanguageScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  return (
    <main className="setup">
      <div className="setup__intro">
        <h1 className="setup__name">{t('app.name')}</h1>
        <p className="setup__lead">{t('app.tagline')}</p>
      </div>
      <div className="setup__choice">
        <h2 className="setup__title">{t('language.title')}</h2>
        <LanguageOptions onChosen={() => go({ screen: 'method' })} />
        <p className="setup__note">{t('language.detail')}</p>
      </div>
    </main>
  );
}

export function MethodScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  return (
    <main className="setup">
      <div className="setup__intro">
        <h1 className="setup__heading">{t('method.title')}</h1>
        <p className="setup__lead">{t('method.intro')}</p>
      </div>
      <div className="setup__choice">
        <Option
          icon="phone"
          opens
          title={t('method.pair')}
          detail={t('method.pairDetail')}
          focusId="pair"
          autoFocus
          onClick={() => go({ screen: 'pair' })}
        />
        <Option
          icon="remote"
          opens
          title={t('method.tv')}
          detail={t('method.tvDetail')}
          focusId="tv"
          onClick={() => go({ screen: 'profile', id: null })}
        />
      </div>
    </main>
  );
}

/** Long enough for a phone that only had a bad moment. */
const QUIET_MS = 15_000;

/** Whether what was coming seems to have stopped. */
function useQuiet(progress: unknown, isWatching: boolean): boolean {
  const [last, setLast] = useState<{ progress: unknown } | null>(null);
  useEffect(() => {
    if (!isWatching) return undefined;
    const timer = setTimeout(() => setLast({ progress }), QUIET_MS);
    return () => clearTimeout(timer);
  }, [progress, isWatching]);
  return isWatching && last !== null && last.progress === progress;
}

const KINDS = ['channels', 'movies', 'series'] as const;

/** Downloads a list with the user watching. */
export function ImportingScreen({ list }: { list: string }) {
  const { t } = useTranslation();
  const { openLists, replace, restart } = useNavigation();
  const lists = useLists();
  const { profiles, current, importing, summaries } = useListsState();
  const isShown = useIsShown();
  const format = useFormat();
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState<CatalogManifest | null>(null);
  const [failure, setFailure] = useState<FailureCode | null>(null);
  const isFile = profiles.some(({ id, type }) => id === list && type === 'file');
  const inUse = profiles.find(({ id }) => id === current);

  const isCancelled = useRef(false);
  // Before the screen is seen: whoever cancels at once has something to cancel.
  useLayoutEffect(() => {
    // StrictMode runs this again, maybe after the user gave up.
    if (isCancelled.current) return undefined;
    let shown = true;
    lists.update(list).then(
      (manifest) => shown && setDone(manifest),
      (error: unknown) => shown && setFailure(toFailure(error).code),
    );
    return () => {
      shown = false;
    };
  }, [lists, list, attempt]);

  useEffect(() => (done ? undefined : lists.hurry()), [lists, done]);

  const saved = summaries[list];
  const progress = importing?.profile === list ? importing.progress : null;
  // What is left after the last byte is work of the TV, however long it takes.
  const hasArrived = progress !== null && progress.received >= (importing?.size ?? Infinity);
  const isQuiet = useQuiet(progress, isFile && !hasArrived && !done && !failure);

  const seeLists = () => openLists(list);
  const cancel = () => {
    isCancelled.current = true;
    lists.cancel(list);
    seeLists();
  };
  const watch = () => {
    void lists.use(list).then(
      () => isShown() && restart({ screen: 'home' }),
      () => setFailure('storage'),
    );
  };

  if (failure) {
    // Straight to what was not accepted, instead of the top of the form.
    const isAccount = profiles.some(({ id, type }) => id === list && type === 'xtream');
    const suspect = failure === 'credentials' && isAccount ? 'field:password' : undefined;
    return (
      <main className="importing">
        <ListError
          code={failure}
          isFile={isFile}
          note={saved && t('lists.stillFrom', { date: format.moment(saved.updatedAt) })}
          onAction={(action) => {
            if (action === 'lists') seeLists();
            else if (action === 'edit') openLists(list, { screen: 'profile', id: list }, suspect);
            else if (isFile) replace({ screen: 'pair', list });
            else {
              setFailure(null);
              setAttempt(attempt + 1);
            }
          }}
        />
      </main>
    );
  }

  const countsOf = (kind: (typeof KINDS)[number]) =>
    done ? countOf(done, kind) : (progress?.[kind] ?? 0);
  return (
    <main className="importing">
      <h1 className="setup__heading">{t(done ? 'importing.done' : 'importing.title')}</h1>
      <div className="importing__counts">
        {KINDS.map((kind) => (
          <p key={kind}>
            {t(`importing.${kind}`, {
              count: countsOf(kind),
              number: format.number(countsOf(kind)),
            })}
          </p>
        ))}
      </div>
      {done ? (
        <>
          {done.ignored > 0 && (
            <p className="setup__note">
              {t('importing.ignored', { count: done.ignored, number: format.number(done.ignored) })}
            </p>
          )}
          {done.insecure && <Notice>{t('profile.downgraded')}</Notice>}
          <div className="actions">
            <Button key="watch" primary autoFocus onClick={watch}>
              {t('importing.start')}
            </Button>
            {inUse && inUse.id !== list && (
              <Button onClick={seeLists}>{t('importing.keep', { name: inUse.name })}</Button>
            )}
          </div>
        </>
      ) : (
        <>
          <TuningEye large label={t('importing.wait')} />
          {isFile && (
            <p className="setup__note" role="status">
              {t(isQuiet ? 'importing.quiet' : 'importing.keepOpen')}
            </p>
          )}
          <div className="actions">
            <Button key="cancel" autoFocus onClick={cancel}>
              {t('common.cancel')}
            </Button>
            {isQuiet && (
              <Button
                key="resend"
                onClick={() => {
                  lists.cancel(list);
                  replace({ screen: 'pair', list });
                }}
              >
                {t('lists.resend')}
              </Button>
            )}
          </div>
        </>
      )}
    </main>
  );
}
