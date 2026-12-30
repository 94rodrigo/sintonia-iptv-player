import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FAVORITES, type FavoriteKind, type TitleKind } from '../../domain/marks';
import type { Catalog } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { useSource } from '../../state/favorites';
import { useItems } from '../../state/useItems';
import { Button } from '../components/Button';
import { Categories, type CategoryItem } from '../components/Categories';
import { ChannelMark } from '../components/ChannelMark';
import { BrokenCatalog, Plate, WithCatalog } from '../components/ListStatus';
import { Page } from '../components/Menu';
import { Message } from '../components/Message';
import { VirtualGrid } from '../components/VirtualGrid';
import { useNavigation, useScreenState } from '../navigation';

/** The category on the screen, which an update may have taken away. */
export function useCategory(catalog: Catalog, kind: FavoriteKind) {
  const { t } = useTranslation();
  const [chosen, setCategory] = useScreenState<string | null>('category', null);
  const own = catalog.manifest.categories[kind];
  // There may be thousands, and each key of the remote comes through here.
  const categories = useMemo<CategoryItem[]>(
    () => [
      { id: FAVORITES, name: t('common.favorites') },
      { id: null, name: t('common.all') },
      ...own.map(({ id, name }) => ({ id, name: name || t('common.uncategorized') })),
    ],
    [own, t],
  );
  const isKnown = useMemo(
    () => chosen === FAVORITES || own.some(({ id }) => id === chosen),
    [own, chosen],
  );
  const category = isKnown ? chosen : null;
  const source = useSource(catalog, kind, category);
  return { categories, category, chosen, setCategory, source };
}

/** The user did not choose any yet, or took out the last one. */
export function NoFavorites({ kind }: { kind: FavoriteKind }) {
  const { t } = useTranslation();
  return (
    <Message
      icon="star"
      title={t(`favorites.${kind}.none`)}
      detail={t(`favorites.${kind}.noneDetail`)}
    />
  );
}

/** The list has none of this kind. */
export function NothingHere({ kind }: { kind: FavoriteKind }) {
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

interface Spot {
  id: string;
  index: number;
  generation: number;
}

/** Follows the item in focus when an update of the list takes it to another place. */
function useSpot(source: Catalog, kind: TitleKind, category: string | null) {
  const { generation } = source.manifest;
  const [spot, setSpot] = useScreenState<Spot | null>(`spot:${category ?? ''}`, null);
  const [moved, setMoved] = useState<{ index: number } | null>(null);
  const isOld = spot !== null && spot.generation !== generation;
  useEffect(() => {
    if (!spot || !isOld) return undefined;
    let isOver = false;
    void source
      .find(kind, category, spot.id, spot.index)
      .catch(() => null)
      .then((found) => {
        if (isOver) return;
        const index = found ?? spot.index;
        setSpot({ id: spot.id, index, generation });
        if (index !== spot.index) setMoved({ index });
      });
    return () => {
      isOver = true;
    };
  }, [source, kind, category, spot, isOld, generation, setSpot]);
  return { moved, setSpot };
}

interface PostersProps {
  source: Catalog;
  kind: TitleKind;
  category: string | null;
  items: ReturnType<typeof useItems<TitleKind>>;
}

function Posters({ source, kind, category, items }: PostersProps) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { titles } = useLists();
  const list = useListsState(({ current }) => current) ?? '';
  const { count, itemAt, show } = items;
  const { generation } = source.manifest;
  const { moved, setSpot } = useSpot(source, kind, category);
  const stayAt = (index: number) => {
    const item = itemAt(index);
    setSpot(item ? { id: item.id, index, generation } : null);
  };
  const select = (index: number) => {
    const item = itemAt(index);
    if (!item) return;
    stayAt(index);
    titles.remember(kind, item);
    // Back returns here all the same: this is where it is in the list.
    const saved = category === FAVORITES ? titles.originOf(kind, item.id) : undefined;
    const origin = saved ?? { category, index, generation };
    go({ screen: 'title', list, kind, id: item.id, origin });
  };
  return (
    <div className="browse__posters">
      <VirtualGrid
        name={`titles:${category ?? ''}`}
        focusId="titles"
        label={t(`menu.${kind}`)}
        count={count}
        columns={5}
        rowHeight={414}
        visibleRows={2.1}
        restingRow={0}
        autoFocus
        moved={moved}
        onActive={stayAt}
        onShow={show}
        onSelect={select}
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
  );
}

function Titles({ catalog, kind }: { catalog: Catalog; kind: TitleKind }) {
  const { categories, category, setCategory, source } = useCategory(catalog, kind);
  const items = useItems(source, kind, category);
  if (catalog.count(kind) === 0) return <NothingHere kind={kind} />;
  if (items.failure) return <BrokenCatalog />;
  return (
    <div className="browse">
      <Categories
        categories={categories}
        current={category}
        autoFocus={items.count === 0}
        onChange={setCategory}
      />
      {items.count === 0 ? (
        <NoFavorites kind={kind} />
      ) : (
        <Posters
          key={category ?? ''}
          source={source}
          kind={kind}
          category={category}
          items={items}
        />
      )}
    </div>
  );
}

/** The grid of films or series. */
export function TitlesScreen({ kind }: { kind: TitleKind }) {
  return (
    <Page section={kind}>
      <WithCatalog>{(catalog) => <Titles catalog={catalog} kind={kind} />}</WithCatalog>
    </Page>
  );
}
