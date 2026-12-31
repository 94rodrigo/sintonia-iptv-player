import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { readSetting, writeSetting } from '../data/settings';
import { leaveApp, onBack } from '../platform/back';
import { detectLanguage } from '../platform/language';
import { onLocaleChange } from '../platform/lifecycle';
import type { OpenPairing } from '../platform/pairing';
import type { Lists } from '../state/lists';
import { ListsProvider, useListsState } from '../state/ListsContext';
import type { Subtitles } from '../state/subtitles';
import { SubtitlesProvider, useSubtitles } from '../state/SubtitlesContext';
import { Button } from './components/Button';
import { NoStorage, Plate } from './components/ListStatus';
import { Rescue } from './components/Rescue';
import { TuningEye } from './components/TuningEye';
import { useInput } from './focus/useInput';
import { NavigationProvider, ScreenHost, type Route } from './navigation';
import { TitlesScreen } from './screens/Browse';
import { GalleryScreen } from './screens/Gallery';
import { HomeScreen } from './screens/Home';
import { LiveScreen } from './screens/Live';
import { PairScreen } from './screens/Pair';
import { PairKeyScreen } from './screens/PairKey';
import { ProfileScreen, ProfilesScreen } from './screens/Profiles';
import { SearchScreen } from './screens/Search';
import { SettingsScreen } from './screens/Settings';
import { ImportingScreen, LanguageScreen, MethodScreen } from './screens/Setup';
import { SubtitlesScreen } from './screens/Subtitles';
import { TitleScreen } from './screens/Title';
import { WatchLiveScreen } from './screens/Watch';
import { WatchTitleScreen } from './screens/WatchTitle';
import { PairingProvider } from './PairingContext';
import { PlayerProvider } from './PlayerContext';
import { createSession, restoreSession, type SavedEntry } from './session';
import { Updates } from './Updates';

function renderScreen(route: Route) {
  switch (route.screen) {
    case 'language':
      return <LanguageScreen />;
    case 'method':
      return <MethodScreen />;
    case 'pair':
      return <PairScreen {...(route.list !== undefined && { list: route.list })} />;
    case 'pair-key':
      return <PairKeyScreen />;
    case 'importing':
      return <ImportingScreen list={route.list} />;
    case 'live':
      return <LiveScreen />;
    case 'watch-live':
      return <WatchLiveScreen {...route} />;
    case 'movies':
    case 'series':
      return <TitlesScreen kind={route.screen} />;
    case 'search':
      return <SearchScreen />;
    case 'title':
      return <TitleScreen {...route} />;
    case 'watch':
      return <WatchTitleScreen {...route} />;
    case 'settings':
      return <SettingsScreen />;
    case 'gallery':
      return <GalleryScreen />;
    case 'subtitles':
      return <SubtitlesScreen />;
    case 'profiles':
      return <ProfilesScreen />;
    case 'profile':
      return <ProfileScreen id={route.id} />;
    default:
      return <HomeScreen />;
  }
}

function firstScreen(lists: readonly string[]): Route | SavedEntry[] {
  // The TV ended the app while a channel opened. Twice in a row, it would do it
  // again; once may be the user, who turned the TV off.
  const opening = readSetting('opening');
  if (opening === '1') writeSetting('opening', 'once');
  if (opening === '2') {
    writeSetting('opening', null);
    writeSetting('session', null);
    writeSetting('channel', null);
  }
  const restored = restoreSession(lists);
  if (restored) return restored;
  if (lists.length > 0) return { screen: 'home' };
  return { screen: readSetting('language') === null ? 'language' : 'method' };
}

function Screens({ start }: { start?: Route | undefined }) {
  const profiles = useListsState((state) => state.profiles);
  const subtitles = useSubtitles();
  // Only here are the lists known: before, there would seem to be none.
  useEffect(() => void subtitles.keepLists(profiles.map(({ id }) => id)), [subtitles, profiles]);
  // For `npm run tv:measure`: how long the app takes to open.
  useEffect(() => void performance.mark('sintonia:ready'), []);
  const [session] = useState(createSession);
  const [first] = useState(() => start ?? firstScreen(profiles.map(({ id }) => id)));
  return (
    <PlayerProvider>
      <Updates session={session} />
      <NavigationProvider start={first} session={session}>
        <ScreenHost>{renderScreen}</ScreenHost>
      </NavigationProvider>
    </PlayerProvider>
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
  subtitles: Subtitles;
  openPairing: OpenPairing;
  start?: Route;
}

export function App({ lists, subtitles, openPairing, start }: Props) {
  const { i18n } = useTranslation();
  useInput();
  useEffect(() => void lists.start(), [lists]);
  useEffect(() => void subtitles.start(), [subtitles]);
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
      <SubtitlesProvider value={subtitles}>
        <PairingProvider value={openPairing}>
          <Stage start={start} />
        </PairingProvider>
      </SubtitlesProvider>
    </ListsProvider>
  );
}
