import { useTranslation } from 'react-i18next';
import { NavigationProvider, ScreenHost, useBack, useNavigation, type Route } from '../navigation';
import { DemoProvider } from './DemoState';
import { HomeScreen } from './screens/Home';
import { LiveScreen } from './screens/Live';
import { PairScreen } from './screens/Pair';
import { WatchLiveScreen, WatchScreen } from './screens/Player';
import { SearchScreen } from './screens/Search';
import { SettingsScreen } from './screens/Settings';
import { TitleScreen, TitlesScreen } from './screens/Titles';

function renderScreen(route: Route) {
  switch (route.screen) {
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
    case 'pair':
      return <PairScreen />;
    case 'title':
      return <TitleScreen kind={route.kind} id={route.id} />;
    case 'watch-live':
      return <WatchLiveScreen {...route} />;
    case 'watch':
      return <WatchScreen {...route} />;
    default:
      return <HomeScreen />;
  }
}

/**
 * Mockup of what the next versions bring, with made-up content. It has its own
 * screens to go back to, and the first of them returns to the app.
 */
export function DemoApp({ start = { screen: 'home' } }: { start?: Route }) {
  const { t } = useTranslation();
  const { back } = useNavigation();
  // Back belongs to the screens of the mockup while it is open.
  useBack(() => undefined);
  return (
    <DemoProvider>
      <NavigationProvider start={start} mock onLeave={back}>
        <ScreenHost>{renderScreen}</ScreenHost>
        <p className="mock-tag">{t('mock.tag')}</p>
      </NavigationProvider>
    </DemoProvider>
  );
}
