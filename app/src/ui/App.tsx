import { useEffect } from 'react';
import { normalizeInput } from '../platform/input';
import { DemoProvider } from './demo/DemoState';
import { keepFocus } from './focus/keepFocus';
import { installPointer } from './focus/pointer';
import { installSpatialNavigation } from './focus/spatial';
import { NavigationProvider, ScreenHost, type Route } from './navigation';
import { HomeScreen } from './screens/Home';
import { LiveScreen } from './screens/Live';
import { WatchLiveScreen, WatchScreen } from './screens/Player';
import { ProfileScreen, ProfilesScreen } from './screens/Profiles';
import { SearchScreen } from './screens/Search';
import { GalleryScreen, SettingsScreen } from './screens/Settings';
import { ImportingScreen, LanguageScreen, MethodScreen, PairScreen } from './screens/Setup';
import { TitleScreen, TitlesScreen } from './screens/Titles';

function renderScreen(route: Route) {
  switch (route.screen) {
    case 'language':
      return <LanguageScreen />;
    case 'method':
      return <MethodScreen />;
    case 'pair':
      return <PairScreen />;
    case 'importing':
      return <ImportingScreen list={route.list} />;
    case 'home':
      return <HomeScreen />;
    case 'live':
      return <LiveScreen />;
    case 'movies':
      return <TitlesScreen kind="movie" />;
    case 'series':
      return <TitlesScreen kind="series" />;
    case 'search':
      return <SearchScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'gallery':
      return <GalleryScreen />;
    case 'profiles':
      return <ProfilesScreen />;
    case 'profile':
      return <ProfileScreen id={route.id} />;
    case 'title':
      return <TitleScreen kind={route.kind} id={route.id} />;
    case 'watch-live':
      return <WatchLiveScreen {...route} />;
    case 'watch':
      return <WatchScreen {...route} />;
  }
}

/** Phase 2 mockup: every screen, with made-up content and no playback. */
export function App({ start = { screen: 'language' } }: { start?: Route }) {
  useEffect(() => normalizeInput(), []);
  useEffect(() => keepFocus(), []);
  useEffect(() => installPointer(), []);
  useEffect(() => installSpatialNavigation(), []);
  return (
    <DemoProvider fresh={start.screen === 'language'}>
      <NavigationProvider start={start}>
        <ScreenHost>{renderScreen}</ScreenHost>
      </NavigationProvider>
    </DemoProvider>
  );
}
