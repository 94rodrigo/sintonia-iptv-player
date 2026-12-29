import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Kind } from '../../domain/catalog';
import type { Catalog } from '../../state/lists';
import { useListsState } from '../../state/ListsContext';
import { useItems } from '../../state/useItems';
import { Button } from '../components/Button';
import { Categories, type CategoryItem } from '../components/Categories';
import { ChannelMark } from '../components/ChannelMark';
import { BrokenCatalog, Plate, WithCatalog } from '../components/ListStatus';
import { Page } from '../components/Menu';
import { VirtualGrid } from '../components/VirtualGrid';
import { useNavigation, useScreenState, type TitleKind } from '../navigation';

/** The category on the screen, which an update may have taken away. */
function useCategory(catalog: Catalog, kind: Kind) {
  const { t } = useTranslation();
  const [chosen, setCategory] = useScreenState<string | null>('category', null);
  const own = catalog.manifest.categories[kind];
  // There may be thousands, and each key of the remote comes through here.
  const categories = useMemo<CategoryItem[]>(
    () => [
      { id: null, name: t('common.all') },
      ...own.map(({ id, name }) => ({ id, name: name || t('common.uncategorized') })),
    ],
    [own, t],
  );
  const category = useMemo(() => own.some(({ id }) => id === chosen), [own, chosen])
    ? chosen
    : null;
  return { categories, category, setCategory };
}

/** The names come from the list, and one of them may be `constructor`. */
const positionIn = (positions: Readonly<Record<string, number>>, place: string): number =>
  (Object.hasOwn(positions, place) && positions[place]) || 0;

function NothingHere({ kind }: { kind: 'channels' | 'movies' | 'series' }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const hasOthers = useListsState(({ profiles }) => profiles.length > 1);
  return (
    <Plate
      icon="list"
      title={t(`lists.empty.${kind}`)}
      detail={t(hasOthers ? 'lists.emptyDetail' : 'lists.emptyOnly')}
    >
      <Button
        primary
        autoFocus
        focusId="lists"
        onClick={() => go({ screen: hasOthers ? 'profiles' : 'method' })}
      >
        {t(hasOthers ? 'lists.see' : 'profiles.add')}
      </Button>
    </Plate>
  );
}

function Channels({ catalog }: { catalog: Catalog }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { categories, category, setCategory } = useCategory(catalog, 'channels');
  const [positions, setPositions] = useScreenState<Record<string, number>>('positions', {});
  const { count, itemAt, failure, show } = useItems(catalog, 'channels', category);
  const place = category ?? '';
  const position = Math.min(positionIn(positions, place), count - 1);
  const channel = itemAt(position);
  const watch = (index: number) => {
    const chosen = itemAt(index);
    if (chosen) go({ screen: 'soon', name: chosen.name });
  };
  if (count === 0) return <NothingHere kind="channels" />;
  if (failure) return <BrokenCatalog />;
  return (
    <div className="browse">
      <Categories
        categories={categories}
        current={category}
        autoFocus={false}
        onChange={setCategory}
      />
      <div className="browse__channels">
        <VirtualGrid
          key={place}
          name={`channels:${place}`}
          focusId="channels"
          label={t('live.channels')}
          count={count}
          rowHeight={104}
          visibleRows={8}
          restingRow={3}
          autoFocus
          chosen={position}
          restMs={300}
          onShow={show}
          onActive={(index) => setPositions({ ...positions, [place]: index })}
          onSelect={watch}
          renderItem={(index) => {
            const item = itemAt(index);
            if (!item) return <div className="skeleton__row skeleton__row--channel" />;
            return (
              <div className="channel">
                <span className="channel__number">{item.number ?? index + 1}</span>
                <ChannelMark name={item.name} logo={item.logo} />
                <span className="channel__text">
                  <span className="channel__name">
                    <span className="channel__label">{item.name}</span>
                  </span>
                </span>
              </div>
            );
          }}
        />
      </div>
      <section className="preview">
        {channel ? (
          <>
            <div className="preview__picture preview__picture--mark">
              <ChannelMark key={channel.id} name={channel.name} logo={channel.logo} />
            </div>
            <h2 className="preview__title">{channel.name}</h2>
            <div className="actions actions--stacked">
              <Button icon="play" focusId="watch" onClick={() => watch(position)}>
                {t('live.watch')}
              </Button>
            </div>
          </>
        ) : (
          <div className="skeleton__row preview__picture" />
        )}
      </section>
    </div>
  );
}

export function LiveScreen() {
  return (
    <Page section="live">
      <WithCatalog>{(catalog) => <Channels catalog={catalog} />}</WithCatalog>
    </Page>
  );
}

function Titles({ catalog, kind }: { catalog: Catalog; kind: 'movies' | 'series' }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { categories, category, setCategory } = useCategory(catalog, kind);
  const { count, itemAt, failure, show } = useItems(catalog, kind, category);
  const place = category ?? '';
  if (count === 0) return <NothingHere kind={kind} />;
  if (failure) return <BrokenCatalog />;
  return (
    <div className="browse">
      <Categories
        categories={categories}
        current={category}
        autoFocus={false}
        onChange={setCategory}
      />
      <div className="browse__posters">
        <VirtualGrid
          key={place}
          name={`titles:${place}`}
          focusId="titles"
          label={t(`menu.${kind}`)}
          count={count}
          columns={5}
          rowHeight={414}
          visibleRows={2.1}
          restingRow={0}
          autoFocus
          onShow={show}
          onSelect={(index) => {
            const title = itemAt(index);
            if (title) go({ screen: 'soon', name: title.name });
          }}
          renderItem={(index) => {
            const title = itemAt(index);
            return (
              <div className="poster">
                <div className={title ? 'poster__picture' : 'poster__picture skeleton__row'}>
                  {title && <ChannelMark name={title.name} logo={title.logo} />}
                </div>
                <span className="poster__title">{title?.name}</span>
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}

/** The grid of films or series. */
export function TitlesScreen({ kind }: { kind: TitleKind }) {
  const section = kind === 'movie' ? 'movies' : 'series';
  return (
    <Page section={section}>
      <WithCatalog>{(catalog) => <Titles catalog={catalog} kind={section} />}</WithCatalog>
    </Page>
  );
}

/** Stands in for the player and for the page of a title, until they exist. */
export function SoonScreen({ name }: { name: string }) {
  const { t } = useTranslation();
  const { back } = useNavigation();
  return (
    <main className="soon">
      <Plate icon="live" title={name} detail={t('soon.detail')}>
        <Button primary autoFocus onClick={back}>
          {t('common.back')}
        </Button>
      </Plate>
    </main>
  );
}
