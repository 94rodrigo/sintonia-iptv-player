import { readSetting, writeSetting } from '../data/settings';
import { NO_SESSION, OpenSubtitles } from '../subtitles/opensubtitles';
import {
  problemOf,
  SUBTITLE_LANGUAGES,
  SubtitleFailure,
  type Hit,
  type ProviderId,
  type SubtitleLanguage,
  type SubtitleProvider,
  type Wanted,
} from '../subtitles/provider';
import { validQuota, type Quota } from '../subtitles/quota';
import { readCues, type Cue } from '../subtitles/srt';
import { keyOf, type SubtitleStore } from '../subtitles/store';
import { SubDl, type SubdlAccount } from '../subtitles/subdl';

export const SIZES = ['small', 'medium', 'large'] as const;
export const COLORS = ['white', 'yellow'] as const;
export const BACKGROUNDS = ['none', 'shade', 'solid'] as const;

/** How the subtitles look, over the picture. */
export interface Look {
  size: (typeof SIZES)[number];
  color: (typeof COLORS)[number];
  background: (typeof BACKGROUNDS)[number];
}

export interface SubtitlesState {
  /**
   * Of all the providers: one of them is enough. Undefined while the storage
   * opens, and null when there is none.
   */
  provider: 'ready' | 'refused' | null | undefined;
  /** The one that comes with the app. */
  openSubtitles: 'ready' | 'refused' | null;
  /** The one that only works with a key of the user. `ending` is all that is shown of it. */
  subdl: {
    ending: string;
    isRejected: boolean;
    /** The TV did not save it, so it goes away with the app. */
    isUnsaved?: true;
  } | null;
  account: { username: string; isRejected: boolean } | null;
  /** Of OpenSubtitles.com. The other one does not say it. */
  quota: Quota | null;
  /** Those that are already on the TV, by `keyOf`. */
  saved: ReadonlySet<string>;
  language: SubtitleLanguage;
  look: Look;
}

/** The subtitle of a film or episode, ready to be shown. */
export interface Track {
  hit: Hit;
  cues: readonly Cue[];
  /** Seconds. Positive shows the text later. */
  delay: number;
}

/** A film or episode of a list. */
export interface Title {
  list: string;
  /** Unique among all the lists. */
  key: string;
}

const MAX_DELAY = 60 * 60;
const ENDING = 4;
/** Once one provider has something to show, the others have this long. */
const GRACE_MS = 5000;

function oneOf<T extends string>(options: readonly T[], value: unknown, usual: T): T {
  return options.find((option) => option === value) ?? usual;
}

function readPreferences(): Pick<SubtitlesState, 'language' | 'look'> {
  let saved: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(readSetting('subtitles') ?? '{}');
    if (typeof value === 'object' && value !== null) saved = value as Record<string, unknown>;
  } catch {
    // The usual ones.
  }
  return {
    language: oneOf(SUBTITLE_LANGUAGES, saved['language'], 'pt-BR'),
    look: {
      size: oneOf(SIZES, saved['size'], 'medium'),
      color: oneOf(COLORS, saved['color'], 'white'),
      background: oneOf(BACKGROUNDS, saved['background'], 'shade'),
    },
  };
}

interface Options {
  /** Of the app, given at the build. Without it there is nowhere to search. */
  key: string;
  version: string;
  openStore: () => Promise<SubtitleStore>;
}

const failureOf = (error: unknown, provider: ProviderId): SubtitleFailure =>
  new SubtitleFailure(problemOf(error), provider);

/** The first of each, then the second of each. Made for this same file, it comes before all. */
function takeTurns(lists: readonly (readonly Hit[])[]): Hit[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  const mixed = Array.from({ length: longest }, (_, place) =>
    lists.flatMap((list) => list[place] ?? []),
  ).flat();
  const worth = ({ exact, automatic }: Hit) => (exact ? 0 : automatic ? 2 : 1);
  return [0, 1, 2].flatMap((wanted) => mixed.filter((hit) => worth(hit) === wanted));
}

/** Subtitles as the screens see them. The only one that talks to the providers. */
export class Subtitles {
  private state: SubtitlesState = {
    provider: undefined,
    openSubtitles: null,
    subdl: null,
    account: null,
    quota: null,
    saved: new Set(),
    ...readPreferences(),
  };
  private readonly listeners = new Set<() => void>();
  private store: SubtitleStore | null = null;
  private openSubtitles: OpenSubtitles | null = null;
  private subdl: SubDl | null = null;
  private subdlAccount: SubdlAccount | null = null;
  private isUnsaved = false;
  /** Grows with each decision about the key: only the last one counts. */
  private decision = 0;
  private starting: Promise<void> | null = null;
  /** On their way, by `keyOf`: the same one never counts twice. */
  private readonly loading = new Map<string, Promise<Cue[]>>();

  constructor(private readonly options: Options) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): SubtitlesState => this.state;

  private set(part: Partial<SubtitlesState>): void {
    this.state = { ...this.state, ...part };
    this.listeners.forEach((listener) => listener());
  }

  start(): Promise<void> {
    this.starting ??= this.open();
    return this.starting;
  }

  private async open(): Promise<void> {
    // Without a storage, everything works until the app ends.
    this.store = await this.options.openStore().catch(() => null);
    const session = await this.store?.session().catch(() => null);
    const saved = await this.store?.savedKeys().catch(() => []);
    const { key, version } = this.options;
    if (key !== '') {
      this.openSubtitles = new OpenSubtitles({
        key,
        version,
        session: { ...NO_SESSION, ...session },
        save: (next) => this.store?.saveSession(next) ?? Promise.resolve(),
      });
    }
    this.useSubdl((await this.store?.subdl().catch(() => null)) ?? null);
    this.set({ saved: new Set(saved) });
    this.refresh();
  }

  /** What the provider learned with the last answer. */
  private refresh(): void {
    const { openSubtitles, subdlAccount } = this;
    const status = !openSubtitles ? null : openSubtitles.isRefused ? 'refused' : 'ready';
    this.set({
      provider: subdlAccount && !subdlAccount.isRejected ? 'ready' : status,
      openSubtitles: status,
      subdl: subdlAccount && {
        ending: subdlAccount.key.slice(-ENDING),
        isRejected: subdlAccount.isRejected,
        ...(this.isUnsaved && { isUnsaved: true as const }),
      },
      account: openSubtitles?.account ?? null,
      quota: openSubtitles?.quota ?? null,
    });
  }

  private savePreferences(part: Partial<Pick<SubtitlesState, 'language' | 'look'>>): void {
    this.set(part);
    const { language, look } = this.state;
    writeSetting('subtitles', JSON.stringify({ language, ...look }));
  }

  setLanguage(language: SubtitleLanguage): void {
    this.savePreferences({ language });
  }

  setLook(look: Look): void {
    this.savePreferences({ look });
  }

  private useSubdl(account: SubdlAccount | null): void {
    this.subdlAccount = account;
    this.isUnsaved = false;
    this.subdl =
      account &&
      new SubDl({
        account,
        onRejected: () => {
          // Another one may have taken its place meanwhile.
          if (this.subdlAccount !== account) return;
          this.subdlAccount = { ...account, isRejected: true };
          this.store?.saveSubdl(this.subdlAccount).catch(() => undefined);
          this.refresh();
        },
      });
  }

  /** Those that may be asked. */
  private get providers(): SubtitleProvider[] {
    const { openSubtitles, subdl, subdlAccount } = this;
    return [
      ...(openSubtitles && !openSubtitles.isRefused ? [openSubtitles] : []),
      ...(subdl && !subdlAccount?.isRejected ? [subdl] : []),
    ];
  }

  private providerOf(id: ProviderId): SubtitleProvider {
    const provider = id === 'subdl' ? this.subdl : this.openSubtitles;
    // It was chosen when the user still had a key there.
    if (!provider) throw new SubtitleFailure(id === 'subdl' ? 'credentials' : 'refused', id);
    return provider;
  }

  /** Without downloads left, the ones that cannot come give way to the others. */
  private mix(lists: readonly (readonly Hit[])[]): Hit[] {
    const quota = validQuota(this.openSubtitles?.quota ?? null, Date.now());
    if (quota?.left !== 0) return takeTurns(lists);
    const ofOver = (hit: Hit) => hit.provider === 'opensubtitles';
    const all = takeTurns(lists);
    return [...all.filter((hit) => !ofOver(hit)), ...all.filter(ofOver)];
  }

  /**
   * In the preferred language first, and then in the other one. In each, the
   * providers take turns, so that none of them hides the other. `onMissing`
   * tells, before the end, which of them have nothing in what is returned
   * because they failed.
   */
  async search(
    wanted: Wanted,
    signal: AbortSignal,
    onMissing?: (failures: readonly SubtitleFailure[]) => void,
  ): Promise<Hit[]> {
    await this.start();
    const { providers } = this;
    if (providers.length === 0) {
      const isKey = this.subdlAccount?.isRejected && !this.openSubtitles;
      throw isKey ? new SubtitleFailure('credentials', 'subdl') : new SubtitleFailure('refused');
    }
    const { language } = this.state;
    const languages = [language, ...SUBTITLE_LANGUAGES.filter((other) => other !== language)];
    const failures: SubtitleFailure[] = [];
    const patience = new AbortController();
    const stop = () => patience.abort();
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (error: unknown, id: ProviderId) => {
      const isLate = patience.signal.aborted && !signal.aborted;
      const failure = isLate ? new SubtitleFailure('timeout', id) : failureOf(error, id);
      // Both languages usually fail together.
      if (!failures.some(({ provider }) => provider === id)) failures.push(failure);
      return [];
    };
    const found = await Promise.all(
      providers.map(async (provider) => {
        const lists = await Promise.all(
          languages.map((each) =>
            provider
              .search(wanted, each, patience.signal)
              .catch((error: unknown) => fail(error, provider.id)),
          ),
        );
        if (lists.some((list) => list.length > 0)) timer ??= setTimeout(stop, GRACE_MS);
        return lists;
      }),
    );
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    this.refresh();
    const hits = languages.flatMap((_, place) =>
      this.mix(found.map((lists) => lists[place] ?? [])),
    );
    // The state already tells about the key. The others may just have nothing.
    const untold =
      providers.length === 1
        ? failures
        : failures.filter(({ code, provider }) => code !== 'credentials' || provider !== 'subdl');
    // One language or one provider alone is still worth showing.
    if (hits.length === 0 && untold[0]) throw untold[0];
    onMissing?.(untold);
    return hits;
  }

  /** What the user chose before for this title, if it is still here. */
  async restore({ key, list }: Title): Promise<{ track: Track; isOff: boolean } | null> {
    await this.start();
    try {
      const choice = await this.store?.choice(key);
      const text = choice && (await this.store?.file(choice.hit, list));
      if (!choice || !text) return null;
      const { hit, delay, isOff } = choice;
      return { track: { hit, cues: readCues(text), delay }, isOff };
    } catch {
      return null;
    }
  }

  /**
   * Only downloads what is not on the TV yet. When the user gives up, a file
   * that already counted is still kept, but not as the choice for this title.
   */
  async choose(
    title: Title,
    hit: Hit,
    wanted: Pick<Wanted, 'episode'>,
    signal: AbortSignal,
  ): Promise<Track> {
    await this.start();
    const key = keyOf(hit);
    const work = this.loading.get(key) ?? this.load(title, hit, wanted);
    this.loading.set(key, work);
    let cues: Cue[];
    try {
      cues = await work;
    } finally {
      this.loading.delete(key);
    }
    if (signal.aborted) throw new SubtitleFailure('cancelled');
    const track = { hit, cues, delay: 0 };
    this.remember(title, track);
    return track;
  }

  private async load({ list }: Title, hit: Hit, wanted: Pick<Wanted, 'episode'>): Promise<Cue[]> {
    const saved = await this.store?.file(hit, list).catch(() => null);
    if (typeof saved === 'string') return readCues(saved);
    let text: string;
    try {
      text = await this.providerOf(hit.provider).download(hit, wanted);
    } catch (error) {
      throw failureOf(error, hit.provider);
    } finally {
      this.refresh();
    }
    const cues = readCues(text);
    if (cues.length === 0) throw new SubtitleFailure('format');
    try {
      await this.store?.saveFile(hit, text, list);
      // Another one may have made room for it.
      this.set({ saved: new Set(await this.store?.savedKeys()) });
    } catch {
      // No room. It shows all the same, and may count again another day.
    }
    return cues;
  }

  /** What was chosen for the title, on or off. */
  remember({ key, list }: Title, { hit, delay }: Track, isOff = false): void {
    this.store?.saveChoice({ title: key, list, hit, delay, isOff }).catch(() => undefined);
  }

  adjust(title: Title, track: Track, delay: number): Track {
    const rounded = Math.round(Math.max(-MAX_DELAY, Math.min(MAX_DELAY, delay)) * 10) / 10;
    const next = { ...track, delay: rounded };
    this.remember(title, next);
    return next;
  }

  /** Forgets what was chosen and downloaded in the lists that are gone. */
  async keepLists(lists: readonly string[]): Promise<void> {
    await this.start();
    try {
      await this.store?.keepLists(lists);
      this.set({ saved: new Set(await this.store?.savedKeys()) });
    } catch {
      // It tries again the next time that the app opens.
    }
  }

  /** Throws a `SubtitleFailure` when the account cannot be used. */
  async signIn(username: string, password: string): Promise<void> {
    await this.start();
    try {
      await this.openSubtitles?.signIn(username, password);
    } finally {
      this.refresh();
    }
  }

  /** Throws `storage` when the account is still on the TV. */
  async signOut(): Promise<void> {
    await this.start();
    await this.openSubtitles?.signOut();
    this.refresh();
  }

  /**
   * Asks the provider before keeping it. Throws a `SubtitleFailure` and keeps
   * the one from before, also when the user gives up or decides again meanwhile.
   */
  async saveSubdlKey(typed: string, signal?: AbortSignal): Promise<void> {
    this.decision += 1;
    const { decision } = this;
    await this.start();
    const account: SubdlAccount = { key: typed.trim(), isRejected: false };
    try {
      await new SubDl({ account, onRejected: () => undefined }).check(signal);
    } catch (error) {
      throw failureOf(error, 'subdl');
    }
    if (signal?.aborted || decision !== this.decision) {
      throw new SubtitleFailure('cancelled', 'subdl');
    }
    // In use before it is saved: from now on, nothing is written about the old one.
    this.useSubdl(account);
    const isSaved = await (
      this.store?.saveSubdl(account).then(() => true) ?? Promise.resolve(false)
    ).catch(() => false);
    if (this.subdlAccount?.key === account.key) this.isUnsaved = !isSaved;
    this.refresh();
  }

  /** Throws `storage` when the key is still on the TV. */
  async removeSubdlKey(): Promise<void> {
    this.decision += 1;
    await this.start();
    const before = this.subdlAccount;
    this.useSubdl(null);
    try {
      await this.store?.saveSubdl(null);
    } catch {
      if (!this.subdlAccount) this.useSubdl(before);
      throw new SubtitleFailure('storage', 'subdl');
    } finally {
      this.refresh();
    }
  }
}
