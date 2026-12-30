import { useTranslation } from 'react-i18next';
import type { SearchKind } from '../../data/protocol';
import type { Items } from '../../domain/catalog';
import { useLists, useListsState } from '../../state/ListsContext';
import { useSearch, type Results } from '../../state/useSearch';
import { Button } from '../components/Button';
import { Plate, WithCatalog } from '../components/ListStatus';
import { Page } from '../components/Menu';
import { Message } from '../components/Message';
import { Card, Row } from '../components/Row';
import { TextField } from '../components/TextField';
import { TuningEye } from '../components/TuningEye';
import { useFormat } from '../format';
import { useNavigation, useScreenState } from '../navigation';
import { useScreen } from '../PlayerContext';

const KINDS: readonly SearchKind[] = ['channels', 'movies', 'series'];

function Searching() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { titles } = useLists();
  const screen = useScreen();
  const format = useFormat();
  const list = useListsState(({ current }) => current) ?? '';
  const [text, setText] = useScreenState('query', '');
  // Stays for when Back returns here, and is too much to be written in the TV.
  const [results, setResults] = useScreenState<Results | null>('results', null, () => undefined);
  const { isShort, isSearching, failure, retry } = useSearch(text, results, setResults);
  const shown = isShort ? null : results;
  const total = KINDS.reduce((sum, kind) => sum + (shown?.[kind]?.total ?? 0), 0);

  const hasMore = KINDS.some((kind) => {
    const found = shown?.[kind];
    return found !== undefined && found.total > found.hits.length;
  });

  const open = (kind: SearchKind, position: number) => {
    const found = shown?.[kind];
    const hit = found?.hits[position];
    if (!found || !hit) return;
    const { index, item } = hit;
    const { generation } = found;
    if (kind === 'channels') {
      screen.setShown(list, item as Items['channels']);
      go({ screen: 'watch-live', list, category: null, index, id: item.id, generation });
      return;
    }
    titles.remember(kind, item as Items[typeof kind]);
    const origin = { category: null, index, generation };
    go({ screen: 'title', list, kind, id: item.id, origin });
  };

  const headingOf = (kind: SearchKind) => {
    const found = shown?.[kind];
    const heading = t(`search.${kind}`);
    if (!found || found.total <= found.hits.length) return heading;
    return t('search.partial', {
      heading,
      shown: format.number(found.hits.length),
      total: format.number(found.total),
    });
  };

  return (
    <>
      <TextField
        label={t('search.field')}
        help={t(hasMore ? 'search.more' : 'search.help')}
        value={text}
        onChange={setText}
        maxLength={60}
        focusId="query"
        autoFocus
      />
      {failure && !isShort && (
        <Plate icon="warning" alert title={t('search.failed')} detail={t('search.failedDetail')}>
          <Button primary focusId="retry" onClick={retry}>
            {t('common.retry')}
          </Button>
        </Plate>
      )}
      {!failure && shown?.isOver && !isSearching && total === 0 && (
        <Message
          icon="search"
          title={t('search.none', { query: text.trim() })}
          detail={t('search.noneDetail')}
        />
      )}
      {isSearching && (
        <div className={total > 0 ? 'results__wait results__wait--beside' : 'results__wait'}>
          <TuningEye label={t('search.searching')} />
        </div>
      )}
      {!failure && total > 0 && (
        <div className="results" data-scroll="y">
          {KINDS.map((kind) => {
            const found = shown?.[kind];
            if (!found || found.hits.length === 0) return null;
            return (
              <Row key={kind} title={headingOf(kind)}>
                {found.hits.map(({ index, item }, position) => (
                  <Card
                    key={index}
                    focusId={`${kind}:${index}`}
                    title={item.name}
                    detail={'year' in item ? item.year : undefined}
                    logo={item.logo}
                    tall={kind !== 'channels'}
                    onClick={() => open(kind, position)}
                  />
                ))}
              </Row>
            );
          })}
        </div>
      )}
    </>
  );
}

export function SearchScreen() {
  return (
    <Page section="search">
      <WithCatalog>{() => <Searching />}</WithCatalog>
    </Page>
  );
}
