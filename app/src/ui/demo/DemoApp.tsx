import { useTranslation } from 'react-i18next';
import { Button } from '../components/Button';
import { Plate } from '../components/ListStatus';
import {
  NavigationProvider,
  ScreenHost,
  useBack,
  useNavigation,
  type Route,
  type Section,
} from '../navigation';
import { DemoProvider } from './DemoState';
import { HomeScreen } from './screens/Home';
import { WatchScreen } from './screens/Player';
import { SearchScreen } from './screens/Search';
import { SettingsScreen } from './screens/Settings';
import { TitleScreen, TitlesScreen } from './screens/Titles';

/** Live TV left the mockup when the real one arrived. */
const SECTIONS: readonly Section[] = ['home', 'movies', 'series', 'search', 'settings'];

function LiveReady() {
  const { t } = useTranslation();
  const { back } = useNavigation();
  return (
    <main className="soon">
      <Plate icon="live" title={t('mock.liveReady')} detail={t('mock.liveReadyDetail')}>
        <Button primary autoFocus onClick={back}>
          {t('common.back')}
        </Button>
      </Plate>
    </main>
  );
}

function renderScreen(route: Route) {
  switch (route.screen) {
    case 'movies':
      return <TitlesScreen kind="movie" />;
    case 'series':
      return <TitlesScreen kind="series" />;
    case 'search':
      return <SearchScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'title':
      return <TitleScreen kind={route.kind} id={route.id} />;
    case 'soon':
      return <LiveReady />;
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
      <NavigationProvider start={start} sections={SECTIONS} mock onLeave={back}>
        <ScreenHost>{renderScreen}</ScreenHost>
        <p className="mock-tag">{t('mock.tag')}</p>
      </NavigationProvider>
    </DemoProvider>
  );
}
