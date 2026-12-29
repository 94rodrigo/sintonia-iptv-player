import { useTranslation } from 'react-i18next';
import { Page } from '../../components/Menu';
import { Message } from '../../components/Message';
import { Card, Row } from '../../components/Row';
import { TextField } from '../../components/TextField';
import { ChannelMark } from '../../components/ChannelMark';
import { channels, movies, series, type Title } from '../content';
import { useDemo } from '../DemoState';
import { useFormat } from '../../format';
import { useNavigation, useScreenState, type TitleKind } from '../../navigation';

const MAX_RESULTS = 20;

const simplify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

interface Found<T> {
  shown: T[];
  total: number;
}

function search<T extends { name: string }>(items: readonly T[], query: string): Found<T> {
  const found = query === '' ? [] : items.filter(({ name }) => simplify(name).includes(query));
  return { shown: found.slice(0, MAX_RESULTS), total: found.length };
}

export function SearchScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { setLastChannel } = useDemo();
  const format = useFormat();
  const [text, setText] = useScreenState('query', '');
  const query = simplify(text.trim());
  const foundChannels = search(channels, query);
  const titles: [TitleKind, string, Found<Title>][] = [
    ['movie', t('search.movies'), search(movies, query)],
    ['series', t('search.series'), search(series, query)],
  ];
  const nothing = foundChannels.total === 0 && titles.every(([, , { total }]) => total === 0);

  const headingOf = (heading: string, { shown, total }: Found<unknown>) =>
    total > shown.length
      ? t('search.partial', {
          heading,
          shown: format.number(shown.length),
          total: format.number(total),
        })
      : heading;

  return (
    <Page section="search">
      <TextField
        label={t('search.field')}
        help={t('search.help')}
        value={text}
        onChange={setText}
        maxLength={60}
        focusId="query"
        autoFocus
      />
      {query !== '' && nothing && (
        <Message
          icon="search"
          title={t('search.none', { query: text.trim() })}
          detail={t('search.noneDetail')}
        />
      )}
      <div className="results" data-scroll="y">
        {foundChannels.total > 0 && (
          <Row title={headingOf(t('search.channels'), foundChannels)}>
            {foundChannels.shown.map((channel) => (
              <Card
                key={channel.id}
                focusId={`channel:${channel.id}`}
                title={channel.name}
                art={channel.art}
                onClick={() => {
                  setLastChannel(channel.id);
                  go({ screen: 'watch-live', channel: channel.id });
                }}
              >
                <ChannelMark name={channel.name} />
              </Card>
            ))}
          </Row>
        )}
        {titles.map(
          ([kind, heading, found]) =>
            found.total > 0 && (
              <Row key={kind} title={headingOf(heading, found)}>
                {found.shown.map((title) => (
                  <Card
                    key={title.id}
                    focusId={`${kind}:${title.id}`}
                    title={title.name}
                    detail={title.year}
                    art={title.art}
                    onClick={() => go({ screen: 'title', kind, id: title.id })}
                  />
                ))}
              </Row>
            ),
        )}
      </div>
    </Page>
  );
}
