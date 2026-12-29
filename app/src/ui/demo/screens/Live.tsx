import { useTranslation } from 'react-i18next';
import { Categories } from '../../components/Categories';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Page } from '../../components/Menu';
import { Message } from '../../components/Message';
import { Scale } from '../../components/Scale';
import { VirtualGrid } from '../../components/VirtualGrid';
import { ChannelMark } from '../../components/ChannelMark';
import { Artwork } from '../Artwork';
import { ALL, channelCategories, channelsIn, programsOf, type Channel } from '../content';
import { useCategoryItems } from '../categories';
import { useDemo } from '../DemoState';
import { useFormat, useNow } from '../../format';
import { useNavigation, useScreenState } from '../../navigation';

function Preview({ channel, category, now }: { channel: Channel; category: string; now: number }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { favorites, toggleFavorite, setLastChannel } = useDemo();
  const format = useFormat();
  const [current, ...next] = programsOf(channel, now, 4);
  const key = `channel:${channel.id}`;
  const favorite = favorites.has(key);
  if (!current) return null;
  return (
    <section className="preview">
      <div className="preview__picture">
        <Artwork seed={channel.art} />
      </div>
      <h2 className="preview__title">{current.title}</h2>
      <Scale
        value={(now - current.start) / (current.end - current.start)}
        label={t('live.progress')}
      />
      <p className="hero__times">
        <span>{format.time(current.start)}</span>
        <span>{format.time(current.end)}</span>
      </p>
      <div className="actions actions--stacked">
        <Button
          icon="play"
          focusId="watch"
          onClick={() => {
            setLastChannel(channel.id);
            go({ screen: 'watch-live', channel: channel.id, category });
          }}
        >
          {t('live.watch')}
        </Button>
        <Button
          icon="star"
          iconFilled={favorite}
          focusId="favorite"
          onClick={() => toggleFavorite(key)}
        >
          {t(favorite ? 'common.unfavorite' : 'common.favorite')}
        </Button>
      </div>
      <h3 className="preview__next">{t('live.next')}</h3>
      <ul className="programs">
        {next.slice(0, 2).map((program) => (
          <li key={program.start}>
            <span className="programs__time">{format.time(program.start)}</span>
            <span className="programs__title">{program.title}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LiveScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { favorites, setLastChannel } = useDemo();
  const now = useNow();
  const itemsOf = useCategoryItems();
  const [category, setCategory] = useScreenState('category', ALL);
  const [positions, setPositions] = useScreenState<Record<string, number>>('positions', {});
  const shown = channelsIn(category, favorites);
  const position = Math.min(positions[category] ?? 0, shown.length - 1);
  const channel = shown[position];

  return (
    <Page section="live">
      <div className="browse">
        <Categories
          categories={itemsOf(channelCategories)}
          current={category}
          autoFocus={!channel}
          onChange={(chosen) => setCategory(chosen ?? ALL)}
        />
        {channel ? (
          <>
            <div className="browse__channels">
              <VirtualGrid
                key={category}
                name={`channels:${category}`}
                focusId="channels"
                label={t('live.channels')}
                count={shown.length}
                rowHeight={104}
                visibleRows={8}
                restingRow={3}
                autoFocus
                chosen={position}
                restMs={300}
                onActive={(index) => setPositions({ ...positions, [category]: index })}
                onSelect={(index) => {
                  const chosen = shown[index];
                  if (!chosen) return;
                  setLastChannel(chosen.id);
                  go({ screen: 'watch-live', channel: chosen.id, category });
                }}
                renderItem={(index) => {
                  const item = shown[index];
                  const program = item && programsOf(item, now, 1)[0];
                  if (!item || !program) return null;
                  return (
                    <div className="channel">
                      <span className="channel__number">{item.number}</span>
                      <ChannelMark name={item.name} />
                      <span className="channel__text">
                        <span className="channel__name">
                          <span className="channel__label">{item.name}</span>
                          {favorites.has(`channel:${item.id}`) && <Icon name="star" filled />}
                        </span>
                        <span className="channel__program">{program.title}</span>
                        <Scale
                          small
                          value={(now - program.start) / (program.end - program.start)}
                          label={t('live.progress')}
                        />
                      </span>
                    </div>
                  );
                }}
              />
            </div>
            <Preview channel={channel} category={category} now={now} />
          </>
        ) : (
          <Message
            icon="star"
            title={t('live.emptyFavorites')}
            detail={t('live.emptyFavoritesDetail')}
          />
        )}
      </div>
    </Page>
  );
}
