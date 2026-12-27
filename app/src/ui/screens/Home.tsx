import { useTranslation } from 'react-i18next';
import { Button } from '../components/Button';
import { Page } from '../components/Menu';
import { Card, Row } from '../components/Row';
import { Scale } from '../components/Scale';
import { Artwork, ChannelMark } from '../demo/Artwork';
import { channels, episodeOf, FAVORITES, programsOf, titlesOf, type Title } from '../demo/content';
import { useDemo } from '../demo/DemoState';
import { useFormat, useNow } from '../format';
import { useNavigation, type TitleKind } from '../navigation';

interface Resumable {
  key: string;
  kind: TitleKind;
  title: Title;
  episode?: number;
  minutes: number;
  total: number;
}

/** Turns `movie:7` or `series:3:102` back into what it stands for. */
function resumable(key: string, minutes: number): Resumable | null {
  const [kind, id, episodeId] = key.split(':');
  if (kind !== 'movie' && kind !== 'series') return null;
  const title = titlesOf(kind)[Number(id)];
  if (!title || minutes <= 0) return null;
  if (!episodeId) return { key, kind, title, minutes, total: title.minutes };
  const episode = episodeOf(title, Number(episodeId));
  if (!episode) return null;
  return { key, kind, title, episode: episode.id, minutes, total: episode.minutes };
}

export function HomeScreen() {
  const { t } = useTranslation();
  const { go, openSection } = useNavigation();
  const demo = useDemo();
  const format = useFormat();
  const now = useNow();
  const channel = demo.lastChannel === null ? undefined : channels[demo.lastChannel];
  const program = channel && programsOf(channel, now, 1)[0];
  const watching = Object.entries(demo.progress)
    .map(([key, minutes]) => resumable(key, minutes))
    .filter((item) => item !== null);
  const favorites = channels.filter(({ id }) => demo.favorites.has(`channel:${id}`));

  const watchChannel = (id: number, category?: string) => {
    demo.setLastChannel(id);
    go({ screen: 'watch-live', channel: id, ...(category && { category }) });
  };

  return (
    <Page section="home">
      <div className="home" data-scroll="y">
        {channel && program && (
          <section className="hero" data-scroll-section="">
            <div className="hero__picture">
              <Artwork seed={channel.art} />
            </div>
            <div className="hero__text">
              <p className="hero__reason">{t('home.lastChannel')}</p>
              <h2 className="hero__title">{channel.name}</h2>
              <p className="hero__program">{program.title}</p>
              <Scale
                value={(now - program.start) / (program.end - program.start)}
                label={t('live.progress')}
              />
              <p className="hero__times">
                <span>{format.time(program.start)}</span>
                <span>{format.time(program.end)}</span>
              </p>
              <div className="actions">
                <Button
                  primary
                  icon="play"
                  autoFocus
                  focusId="watch"
                  onClick={() => watchChannel(channel.id)}
                >
                  {t('home.watchChannel')}
                </Button>
                <Button icon="list" focusId="guide" onClick={() => openSection('live')}>
                  {t('home.openGuide')}
                </Button>
              </div>
            </div>
          </section>
        )}
        {!channel && (
          <section className="welcome" data-scroll-section="">
            <h2 className="hero__title">{t('home.firstTitle')}</h2>
            <p className="welcome__detail">{t('home.firstDetail')}</p>
            <div className="actions">
              <Button
                primary
                icon="live"
                autoFocus
                focusId="first-live"
                onClick={() => openSection('live')}
              >
                {t('home.openGuide')}
              </Button>
              <Button icon="movies" focusId="first-movies" onClick={() => openSection('movies')}>
                {t('home.openMovies')}
              </Button>
            </div>
          </section>
        )}
        {watching.length > 0 && (
          <Row title={t('home.continue')}>
            {watching.map(({ key, kind, title, episode, minutes, total }) => (
              <Card
                key={key}
                focusId={key}
                title={title.name}
                art={title.art}
                detail={
                  <>
                    {episode !== undefined && (
                      <span>
                        {t('title.episode', {
                          season: Math.floor(episode / 100),
                          number: episode % 100,
                        })}
                      </span>
                    )}
                    <span>
                      {t('home.minutesLeft', {
                        count: Math.ceil(total - minutes),
                        number: format.number(Math.ceil(total - minutes)),
                      })}
                    </span>
                  </>
                }
                progress={{
                  value: minutes / total,
                  label: t('common.percent', { number: Math.round((minutes / total) * 100) }),
                }}
                onClick={() =>
                  go({
                    screen: 'watch',
                    kind,
                    id: title.id,
                    ...(episode !== undefined && { episode }),
                  })
                }
              />
            ))}
          </Row>
        )}
        {favorites.length > 0 && (
          <Row title={t('home.favorites')}>
            {favorites.map((favorite) => (
              <Card
                key={favorite.id}
                focusId={`channel:${favorite.id}`}
                title={favorite.name}
                art={favorite.art}
                detail={programsOf(favorite, now, 1)[0]?.title}
                onClick={() => watchChannel(favorite.id, FAVORITES)}
              >
                <ChannelMark name={favorite.name} seed={favorite.art} />
              </Card>
            ))}
          </Row>
        )}
      </div>
    </Page>
  );
}
