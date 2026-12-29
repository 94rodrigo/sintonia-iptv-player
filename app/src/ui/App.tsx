import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { readSetting, writeSetting } from '../data/settings';
import { leaveApp, onBack } from '../platform/back';
import { detectLanguage } from '../platform/language';
import { onLocaleChange, onVisibility } from '../platform/lifecycle';
import type { OpenPairing } from '../platform/pairing';
import type { Lists } from '../state/lists';
import { ListsProvider, useLists, useListsState } from '../state/ListsContext';
import { Button } from './components/Button';
import { NoStorage, Plate } from './components/ListStatus';
import { Rescue } from './components/Rescue';
import { TuningEye } from './components/TuningEye';
import { DemoApp } from './demo/DemoApp';
import { useInput } from './focus/useInput';
import { NavigationProvider, ScreenHost, type Route, type Section } from './navigation';
import { LiveScreen, SoonScreen, TitlesScreen } from './screens/Browse';
import { GalleryScreen } from './screens/Gallery';
import { HomeScreen } from './screens/Home';
import { PairScreen } from './screens/Pair';
import { ProfileScreen, ProfilesScreen } from './screens/Profiles';
import { SettingsScreen } from './screens/Settings';
import { ImportingScreen, LanguageScreen, MethodScreen } from './screens/Setup';
import { PairingProvider } from './PairingContext';
import { createSession, restoreSession, type SavedEntry } from './session';

function renderScreen(route: Route) {
  switch (route.screen) {
    case 'language':
      return <LanguageScreen />;
    case 'method':
      return <MethodScreen />;
    case 'pair':
      return <PairScreen {...(route.list !== undefined && { list: route.list })} />;
    case 'importing':
      return <ImportingScreen list={route.list} />;
    case 'live':
      return <LiveScreen />;
    case 'movies':
      return <TitlesScreen kind="movie" />;
    case 'series':
      return <TitlesScreen kind="series" />;
    case 'settings':
      return <SettingsScreen />;
    case 'gallery':
      return <GalleryScreen />;
    case 'demo':
      return <DemoApp />;
    case 'profiles':
      return <ProfilesScreen />;
    case 'profile':
      return <ProfileScreen id={route.id} />;
    case 'soon':
      return <SoonScreen name={route.name} />;
    default:
      return <HomeScreen />;
  }
}

/** The search comes with the pages of films and series. */
const SECTIONS: readonly Section[] = ['home', 'live', 'movies', 'series', 'settings'];

/** An update must not dispute the TV with the first screen. */
const REFRESH_AFTER_MS = 3000;
const RETRY_EVERY_MS = 60_000;

function firstScreen(lists: readonly string[]): Route | SavedEntry[] {
  const restored = restoreSession(lists);
  if (restored) return restored;
  if (lists.length > 0) return { screen: 'home' };
  return { screen: readSetting('language') === null ? 'language' : 'method' };
}

function Screens({ start }: { start?: Route | undefined }) {
  const lists = useLists();
  const profiles = useListsState((state) => state.profiles);
  const [session] = useState(createSession);
  const [first] = useState(() => start ?? firstScreen(profiles.map(({ id }) => id)));

  useEffect(() => {
    let timer = setTimeout(() => lists.refresh(), REFRESH_AFTER_MS);
    const stop = onVisibility((visible) => {
      clearTimeout(timer);
      // The network of the TV also takes a moment to come back.
      if (visible) timer = setTimeout(() => lists.refresh({ returning: true }), REFRESH_AFTER_MS);
      // The TV may end the app from here on.
      else session.flush();
    });
    const retrying = setInterval(() => {
      if (!document.hidden) lists.retry();
    }, RETRY_EVERY_MS);
    const onOnline = () => lists.retry({ online: true });
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(timer);
      clearInterval(retrying);
      window.removeEventListener('online', onOnline);
      session.stop();
      stop();
    };
  }, [lists, session]);

  return (
    <NavigationProvider start={first} sections={SECTIONS} session={session}>
      <ScreenHost>{renderScreen}</ScreenHost>
    </NavigationProvider>
  );
}

/** Shown while the storage opens, usually for less than a second. */
function Opening() {
  const { t } = useTranslation();
  useEffect(() => onBack(leaveApp), []);
  return (
    <main className="importing">
      <TuningEye large label={t('common.loading')} />
    </main>
  );
}

/** A problem with no screen behind it to go back to. */
function Closed({ children }: { children: ReactNode }) {
  useEffect(() => onBack(leaveApp), []);
  return (
    <main className="importing" ref={(element) => element?.querySelector('button')?.focus()}>
      {children}
    </main>
  );
}

function Stage({ start }: { start?: Route | undefined }) {
  const { t } = useTranslation();
  const status = useListsState((state) => state.status);
  if (status === 'opening') return <Opening />;
  if (status === 'failed') {
    return (
      <Closed>
        <NoStorage />
      </Closed>
    );
  }
  return (
    <Rescue
      onError={() => writeSetting('session', null)}
      fallback={(retry) => (
        <Closed>
          <Plate icon="warning" alert title={t('app.broken')} detail={t('app.brokenDetail')}>
            <Button primary autoFocus onClick={retry}>
              {t('common.retry')}
            </Button>
          </Plate>
        </Closed>
      )}
    >
      {(isAgain) => <Screens start={isAgain ? undefined : start} />}
    </Rescue>
  );
}

interface Props {
  lists: Lists;
  openPairing: OpenPairing;
  start?: Route;
}

export function App({ lists, openPairing, start }: Props) {
  const { i18n } = useTranslation();
  useInput();
  useEffect(() => void lists.start(), [lists]);
  useEffect(
    () =>
      onLocaleChange((language) => {
        // What the user chose here is worth more than the language of the TV.
        if (readSetting('language') === null) void i18n.changeLanguage(detectLanguage(language));
      }),
    [i18n],
  );
  return (
    <ListsProvider lists={lists}>
      <PairingProvider value={openPairing}>
        <Stage start={start} />
      </PairingProvider>
    </ListsProvider>
  );
}
