import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WordTrack } from '../../player/media';
import { useSubtitlesState } from '../../state/SubtitlesContext';
import type { TitleSubtitles } from '../../state/useTrack';
import {
  PROVIDER_NAMES,
  type Hit,
  type ProviderId,
  type SubtitleProblem,
} from '../../subtitles/provider';
import { keyOf } from '../../subtitles/store';
import { focusElement, reveal } from '../focus/spatial';
import { useFormat, useNow } from '../format';
import { usePlayer } from '../PlayerContext';
import { Button } from './Button';
import { Icon } from './Icon';
import { Notice } from './Notice';
import { Option } from './Option';
import { Panel } from './Overlay';
import { SubtitleLook } from './Subtitles';
import { useTrackNames } from './trackNames';
import { TuningEye } from './TuningEye';
import { useProblemText } from './useProblemText';

const STEP = 0.5;
/** Of each language. The best ones come first. */
const SHOWN = 6;

/** What is left for today, as the provider last said. Null when it did not say. */
function useQuotaText(): string | null {
  const { t } = useTranslation();
  const format = useFormat();
  const now = useNow();
  const { quota, subdl } = useSubtitlesState();
  if (!quota || quota.resetsAt <= now) return null;
  const time = format.time(quota.resetsAt);
  if (quota.left === 0) {
    const over = t('subtitles.quotaOver', { time });
    return subdl && !subdl.isRejected ? `${over} ${t('subtitles.subdl.stillThere')}` : over;
  }
  return t('subtitles.quota', { count: quota.left, number: format.number(quota.left), time });
}

export function QuotaNote() {
  const { t } = useTranslation();
  const { account } = useSubtitlesState();
  const text = useQuotaText();
  if (text === null && account) return null;
  return <p className="panel__note">{text ?? t('subtitles.noAccount')}</p>;
}

function Timing({ track, adjust, hasWords }: TimingProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const delay = track?.delay ?? 0;
  const timing =
    delay === 0
      ? t('subtitles.inSync')
      : t(delay > 0 ? 'subtitles.delayed' : 'subtitles.advanced', {
          seconds: format.decimal(Math.abs(delay)),
        });
  return (
    <section data-scroll-section="">
      <h3 className="panel__heading">{t('subtitles.sync')}</h3>
      <p role="status">
        {track ? timing : t(hasWords ? 'subtitles.ownSync' : 'subtitles.noTrack')}
      </p>
      {track && <p className="panel__note">{t('subtitles.syncHelp')}</p>}
      <div className="timing">
        <Button disabled={!track} onClick={() => adjust(delay - STEP)}>
          {t('subtitles.earlier')}
        </Button>
        <Button disabled={!track} onClick={() => adjust(delay + STEP)}>
          {t('subtitles.later')}
        </Button>
        <Button disabled={!track} onClick={() => adjust(0)}>
          {t('subtitles.reset')}
        </Button>
      </div>
    </section>
  );
}

interface TimingProps extends Pick<TitleSubtitles, 'track' | 'adjust'> {
  hasWords: boolean;
}

interface HitProblemProps {
  code: SubtitleProblem;
  provider: ProviderId;
}

/** Why it did not come, and what can be done about it. */
function HitProblem({ code, provider }: HitProblemProps) {
  const { t } = useTranslation();
  const problemText = useProblemText();
  const { account } = useSubtitlesState();
  const quota = useQuotaText();
  // Only this one says when the limit resets, and gives more to who has an account.
  const isOver = code === 'quota' && provider === 'opensubtitles' && quota !== null;
  return (
    <span className="option__problem" role="alert">
      <Icon name="warning" />
      <span>
        {isOver ? quota : problemText(code, provider)}
        {isOver && !account && ` ${t('subtitles.accountHint')}`}
      </span>
    </span>
  );
}

/** Has no spaces, so a line may end after a point. */
function FileName({ name }: { name: string }) {
  return (
    <span className="option__title--file">
      {(name.match(/[^._]+[._]*|[._]+/g) ?? []).map((piece, index) => (
        <Fragment key={index}>
          {index > 0 && <wbr />}
          {piece}
        </Fragment>
      ))}
    </span>
  );
}

function HitOption({ hit, subtitles, hasLanguage = false }: HitProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const { saved, subdl } = useSubtitlesState();
  const { track, pending, problem, choose } = subtitles;
  const key = keyOf(hit);
  const isChosen = track !== null && keyOf(track.hit) === key;
  const { downloads } = hit;
  const language = t(`subtitles.languages.${hit.language}`);
  const remarks = [
    pending === key ? t('subtitles.downloading') : saved.has(key) && t('subtitles.saved'),
    hasLanguage && hit.release !== '' && language,
    hit.exact && t('subtitles.exact'),
    hit.automatic && t('subtitles.automatic'),
    hit.forDeaf && t('subtitles.forDeaf'),
    downloads !== null &&
      t('subtitles.downloads', { count: downloads, number: format.number(downloads) }),
    // Alone, the credit already says it. A line has little room, and the credit has the whole name.
    (subdl !== null || hit.provider === 'subdl') &&
      PROVIDER_NAMES[hit.provider].replace('.com', ''),
  ].filter((remark): remark is string => remark !== false);
  return (
    <Option
      title={<FileName name={hit.release || language} />}
      detail={
        <>
          {remarks.map((remark) => (
            <span key={remark}>{remark}</span>
          ))}
          {problem?.key === key && <HitProblem code={problem.code} provider={hit.provider} />}
        </>
      }
      checked={isChosen}
      autoFocus={isChosen}
      focusId={key}
      onClick={() => {
        if (!isChosen) choose(hit);
      }}
    />
  );
}

interface HitProps {
  hit: Hit;
  subtitles: TitleSubtitles;
  /** Away from the others of its language. */
  hasLanguage?: boolean;
}

/** What the search is doing, or why it has nothing to show. */
function SearchState({ search, find }: Pick<TitleSubtitles, 'search' | 'find'>) {
  const { t } = useTranslation();
  const problemText = useProblemText();
  const { provider, subdl } = useSubtitlesState();
  // About a key that was refused, the top of the list already tells.
  if (provider === null) {
    return subdl ? null : <p className="panel__note">{t('subtitles.noProvider')}</p>;
  }
  if (provider === 'refused') return <Notice>{problemText('refused', 'opensubtitles')}</Notice>;
  if (search.status === 'found' && search.hits.length > 0 && search.missing.length === 0) {
    return null;
  }
  const isAgain = search.status === 'searching' && search.isAgain;
  if (search.status === 'idle' || (search.status === 'searching' && !isAgain)) {
    return (
      <div className="panel__wait">
        <TuningEye label={t('subtitles.searching')} />
      </div>
    );
  }
  // The button stays while it searches, because the focus is on it.
  return (
    <section data-scroll-section="">
      {search.status === 'found' && search.hits.length === 0 && (
        <Notice>{t('subtitles.none')}</Notice>
      )}
      {search.status === 'failed' && (
        <Notice>{problemText(search.problem, search.provider)}</Notice>
      )}
      <div className="actions" key="again">
        <Button
          onClick={() => {
            if (!isAgain) find(true);
          }}
        >
          {t(isAgain ? 'subtitles.searchingAgain' : 'subtitles.again')}
        </Button>
      </div>
    </section>
  );
}

interface Props {
  subtitles: TitleSubtitles;
  /** Those that the video brings. */
  words: readonly WordTrack[];
  onClose: () => void;
}

/** Looks for subtitles as soon as it opens, which costs the user nothing. */
export function SubtitlePanel({ subtitles, words, onClose }: Props) {
  const { t } = useTranslation();
  const format = useFormat();
  const player = usePlayer();
  const problemText = useProblemText();
  const { provider, openSubtitles, subdl, quota } = useSubtitlesState();
  const hasSubdl = subdl !== null && !subdl.isRejected;
  const credit = openSubtitles !== 'ready' ? 'creditSubdl' : hasSubdl ? 'creditBoth' : 'credit';
  const { track, last, search, problem, find, adjust, turnOff } = subtitles;
  const names = useTrackNames(words, 'subtitles.ownTrack');
  const enabled = track ? -1 : words.findIndex((word) => word.enabled);

  // What failed before may work now. Within the panel, the user decides.
  const mayFind = provider === 'ready' && (search.status === 'idle' || search.status === 'failed');
  const hasAsked = useRef(false);
  useEffect(() => {
    if (!mayFind || hasAsked.current) return;
    hasAsked.current = true;
    find();
  }, [mayFind, find]);

  // Searching again does not take away what is already here.
  const results =
    search.status === 'found' ? search : search.status === 'searching' ? search.before : null;
  const found = results?.hits ?? [];
  // One that refuses the whole app has nothing to be waited for.
  const missing = results?.missing.filter(({ code }) => code !== 'refused') ?? [];
  // The one in use comes first, and nothing changes its place while the user is here.
  const [pinned, setPinned] = useState(last?.hit ?? null);
  if (!pinned && last && found.length === 0) setPinned(last.hit);
  const others = found.filter((hit) => !pinned || keyOf(hit) !== keyOf(pinned));
  const firstKey = others[0] ? keyOf(others[0]) : null;
  const languages = [...new Set(others.map(({ language }) => language))];
  const [expanded, setExpanded] = useState<readonly string[]>([]);

  const list = useRef<HTMLDivElement>(null);
  /** Where the focus goes when its item disappears, if not to the first result. */
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    const area = list.current;
    if (!area) return;
    if (active instanceof HTMLElement && active !== document.body) {
      // What came or went around it must not take it out of sight.
      reveal(active);
      return;
    }
    const items = [...area.querySelectorAll<HTMLElement>('[data-focus-id]')];
    const wanted = next.current ?? firstKey;
    next.current = null;
    const target = items.find((item) => item.dataset['focusId'] === wanted) ?? items[0];
    if (target) focusElement(target);
  }, [search, quota, problem, track, expanded, firstKey]);
  const chooseWords = (index: number | null) => {
    turnOff();
    player.chooseWords(index);
  };
  const isOff = track === null && enabled < 0;
  return (
    <Panel title={t('player.subtitles')} onClose={onClose}>
      <Timing track={track} adjust={adjust} hasWords={enabled >= 0} />
      <div role="radiogroup" aria-label={t('subtitles.track')} data-focus-group="" ref={list}>
        {/* The heading comes into sight with the first item, not with the whole list. */}
        <section data-scroll-section="">
          <h3 className="panel__heading">{t('subtitles.track')}</h3>
          {provider === 'ready' && (
            <div className="panel__value">
              <p className="panel__note">{t(`subtitles.${credit}`)}</p>
              {openSubtitles === 'ready' && <QuotaNote />}
            </div>
          )}
          {subdl?.isRejected && <Notice>{problemText('credentials', 'subdl')}</Notice>}
          {missing.map(({ code, provider: from }) => (
            <Notice key={from}>
              {code === 'quota'
                ? problemText(code, from ?? 'subdl')
                : t('subtitles.partial', { provider: PROVIDER_NAMES[from ?? 'subdl'] })}
            </Notice>
          ))}
          <Option
            title={t('subtitles.off')}
            checked={isOff}
            autoFocus={isOff}
            focusId="off"
            onClick={() => chooseWords(null)}
          />
        </section>
        {words.map((_, index) => (
          <Option
            key={index}
            title={names[index] ?? ''}
            detail={t('subtitles.own')}
            checked={index === enabled}
            autoFocus={index === enabled}
            focusId={`own:${index}`}
            onClick={() => chooseWords(index)}
          />
        ))}
        {pinned && <HitOption hit={pinned} subtitles={subtitles} hasLanguage />}
        {languages.map((language) => {
          const hits = others.filter((hit) => hit.language === language);
          const shown = expanded.includes(language) ? hits : hits.slice(0, SHOWN);
          const [first, ...rest] = shown;
          const hidden = hits[shown.length];
          return (
            <div key={language}>
              <section data-scroll-section="">
                <h4 className="panel__heading">{t(`subtitles.languages.${language}`)}</h4>
                {first && <HitOption hit={first} subtitles={subtitles} />}
              </section>
              {rest.map((hit) => (
                <HitOption key={keyOf(hit)} hit={hit} subtitles={subtitles} />
              ))}
              {hidden && (
                <div className="panel__more">
                  <Button
                    focusId={`more:${language}`}
                    onClick={() => {
                      next.current = keyOf(hidden);
                      setExpanded([...expanded, language]);
                    }}
                  >
                    {t('subtitles.more', { number: format.number(hits.length - shown.length) })}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <SearchState search={search} find={find} />
      <section data-scroll-section="">
        <h3 className="panel__heading">{t('subtitles.look')}</h3>
        {/* The TV draws those that come with the video. */}
        {enabled < 0 ? <SubtitleLook /> : <p className="panel__note">{t('subtitles.ownLook')}</p>}
      </section>
    </Panel>
  );
}
