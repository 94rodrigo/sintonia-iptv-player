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
export function useCategory(catalog: Catalog, kind: Kind) {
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
  return { categories, category, chosen, setCategory };
}

/** The list has none of this kind. */
export function NothingHere({ kind }: { kind: 'channels' | 'movies' | 'series' }) {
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
            if (title) go({ screen: 'soon', name: title.name, kind });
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

type SoonKind = 'movies' | 'series';

/** Stands in for the page of a film or series, until it exists. */
export function SoonScreen({ name, kind = 'movies' }: { name: string; kind?: SoonKind }) {
  const { t } = useTranslation();
  const { back } = useNavigation();
  return (
    <main className="soon">
      <Plate icon={kind} title={name} detail={t('soon.detail')}>
        <Button primary autoFocus onClick={back}>
          {t('common.back')}
        </Button>
      </Plate>
    </main>
  );
}
