import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_SESSION, OpenSubtitles, type Session } from './opensubtitles';
import type { Hit, SubtitleProblem, Wanted } from './provider';

type Reply = { status?: number; body?: unknown };
interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect: string | undefined;
}

const NOW = Date.UTC(2026, 11, 29, 15);
const MIDNIGHT = Date.UTC(2026, 11, 30);
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nOlá\n';
const LINK = 'https://www.opensubtitles.com/download/abc/film.srt';
const signal = new AbortController().signal;

const film: Wanted = { title: 'Duna', year: 2021, tmdb: '0438631', episode: null, hash: null };
const episode: Wanted = { ...film, tmdb: '', episode: { season: 1, episode: 2 } };

let calls: Call[];
let saved: Session[];
/** The storage of the TV does not work. */
let isBroken: boolean;
let answers: Record<string, (call: Call, times: number) => Reply>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  calls = [];
  saved = [];
  isBroken = false;
  answers = {
    '/subtitles': () => ({ body: { data: [raw(1)] } }),
    '/download': () => ({ body: { link: LINK, remaining: 4 } }),
    '/login': () => ({ body: { token: 'jwt', base_url: 'vip-api.opensubtitles.com' } }),
    '/infos/user': () => ({ body: { data: { remaining_downloads: 19 } } }),
    '/logout': () => ({}),
    [new URL(LINK).pathname]: () => ({ body: SRT }),
  };
  vi.stubGlobal('fetch', (address: string, init: RequestInit) => {
    const url = new URL(address);
    const path = url.pathname.replace('/api/v1', '');
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const headers = init.headers as Record<string, string>;
    const { method = 'GET', redirect } = init;
    const call = { url, method, headers, body, redirect };
    calls.push(call);
    const times = calls.filter((other) => other.url.pathname === url.pathname).length;
    const { status = 200, body: reply = {} } = answers[path]?.(call, times) ?? { status: 404 };
    const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
    return Promise.resolve(new Response(text, { status }));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const raw = (id: number, attributes: object = {}) => ({
  attributes: {
    language: 'pt-BR',
    release: `Release ${id}`,
    download_count: id,
    files: [{ file_id: id, file_name: 'a.srt' }],
    ...attributes,
  },
});

const create = (session: Partial<Session> = {}) =>
  new OpenSubtitles({
    key: 'app-key',
    version: '1.2.3',
    session: { ...NO_SESSION, ...session },
    save: (next) => {
      saved.push(next);
      return isBroken ? Promise.reject(new Error()) : Promise.resolve();
    },
    pause: 1,
  });

const paths = () => calls.map(({ url }) => url.pathname.replace('/api/v1', ''));
const hit = (id = '7'): Hit => ({
  provider: 'opensubtitles',
  id,
  language: 'pt-BR',
  release: '',
  downloads: null,
  forDeaf: false,
  automatic: false,
  exact: false,
});
const failsWith = (work: Promise<unknown>, code: SubtitleProblem) =>
  expect(work).rejects.toMatchObject({ code });

describe('search', () => {
  it('asks by the number of the film, in the shape that needs no redirect', async () => {
    const hits = await create().search(film, 'pt-BR', signal);
    expect(calls[0]?.url.href).toBe(
      'https://api.opensubtitles.com/api/v1/subtitles?languages=pt-br&tmdb_id=438631',
    );
    expect(calls[0]?.headers).toEqual({
      Accept: '*/*',
      'Api-Key': 'app-key',
      'X-User-Agent': 'Sintonia v1.2.3',
    });
    expect(hits).toEqual([{ ...hit('1'), release: 'Release 1', downloads: 1 }]);
  });

  it('asks by the title when the number finds nothing', async () => {
    answers['/subtitles'] = (_, times) => ({ body: { data: times === 1 ? [] : [raw(1)] } });
    expect(await create().search({ ...film, title: 'Duna Dois' }, 'en', signal)).toEqual([]);
    expect(calls[1]?.url.search).toBe('?languages=en&query=duna+dois&type=movie&year=2021');
  });

  it('accepts the year of another country, and not another film with the same name', async () => {
    const of = (year: number) => ({ feature_details: { year } });
    answers['/subtitles'] = ({ url }) => ({
      body: {
        data: url.searchParams.has('year') ? [] : [raw(1, of(1984)), raw(2, of(2020)), raw(3)],
      },
    });
    const hits = await create().search({ ...film, tmdb: '' }, 'pt-BR', signal);
    expect(hits.map(({ id }) => id)).toEqual(['2']);
    expect(calls).toHaveLength(2);
  });

  it('asks for an episode, and drops those of others', async () => {
    const of = (season: number, number: number) => ({
      feature_details: { season_number: season, episode_number: number },
    });
    answers['/subtitles'] = () => ({
      body: { data: [raw(1, of(1, 3)), raw(2, of(1, 2)), raw(3, of(2, 2)), raw(4)] },
    });
    const hits = await create().search({ ...episode, hash: 'aa' }, 'pt-BR', signal);
    expect(hits.map(({ id }) => id)).toEqual(['4', '2']);
    expect(calls[0]?.url.search).toBe(
      '?episode_number=2&languages=pt-br&moviehash=aa&query=duna&season_number=1&type=episode',
    );
    await create().search({ ...episode, tmdb: '99' }, 'pt-BR', signal);
    expect(calls[1]?.url.searchParams.get('parent_tmdb_id')).toBe('99');
  });

  it('puts the ones for this same file first, and the machine last', async () => {
    answers['/subtitles'] = () => ({
      body: {
        data: [
          raw(9, { ai_translated: true }),
          raw(2),
          raw(3, { hearing_impaired: true }),
          raw(1, { moviehash_match: true }),
          raw(3),
        ],
      },
    });
    const hits = await create().search(film, 'pt-BR', signal);
    expect(hits.map(({ id }) => id)).toEqual(['1', '3', '2', '9']);
    expect(hits[1]?.forDeaf).toBe(true);
    expect(hits[3]?.automatic).toBe(true);
  });

  it('leaves out what is of no use, and what makes no sense', async () => {
    answers['/subtitles'] = () => ({
      body: {
        data: [
          raw(1, { foreign_parts_only: true }),
          raw(2, { files: [{ file_id: 1 }, { file_id: 2 }] }),
          raw(3, { language: 'en' }),
          raw(4, { files: null }),
          null,
          {},
          'x',
        ],
      },
    });
    expect(await create().search(film, 'pt-BR', signal)).toEqual([]);
  });

  it('does not ask again after the provider refuses the app', async () => {
    answers['/subtitles'] = () => ({ status: 403, body: { message: 'no' } });
    const provider = create();
    await failsWith(provider.search(film, 'en', signal), 'refused');
    expect(provider.isRefused).toBe(true);
    await failsWith(provider.search(film, 'en', signal), 'refused');
    expect(calls).toHaveLength(1);
  });

  it('does not take the page of a proxy for a refusal of the provider', async () => {
    answers['/subtitles'] = () => ({ status: 403, body: '<html>Blocked</html>' });
    const provider = create();
    await failsWith(provider.search(film, 'en', signal), 'unavailable');
    expect(provider.isRefused).toBe(false);
  });

  it('tries once more when the provider is busy or failed', async () => {
    answers['/subtitles'] = (_, times) =>
      times === 1 ? { status: 503 } : { body: { data: [raw(1)] } };
    expect(await create().search(film, 'pt-BR', signal)).toHaveLength(1);
    answers['/subtitles'] = () => ({ status: 429 });
    await failsWith(create().search(film, 'pt-BR', signal), 'busy');
    expect(calls).toHaveLength(4);
  });

  it('fails without a word of the answer', async () => {
    answers['/subtitles'] = () => ({ body: '<html>' });
    await failsWith(create().search(film, 'en', signal), 'unavailable');
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('http://user:pass@a.test')));
    await expect(create().search(film, 'en', signal)).rejects.toThrow(/^unavailable$/);
    const over = new AbortController();
    over.abort();
    await failsWith(create().search(film, 'en', over.signal), 'cancelled');
  });
});

describe('download', () => {
  it('asks for a link, reads the file and notes what is left', async () => {
    const provider = create();
    expect(provider.quota).toBeNull();
    expect(await provider.download(hit(), film)).toBe(SRT);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { file_id: 7 } });
    expect(calls[1]?.headers).toEqual({});
    // Only the file, which goes without the key, may come from another server.
    expect(calls.map(({ redirect }) => redirect)).toEqual(['error', 'follow']);
    expect(provider.quota).toEqual({ left: 4, resetsAt: MIDNIGHT });
    expect(saved[0]?.quota?.left).toBe(4);
  });

  it('knows when there are no more for today, and does not ask again', async () => {
    const reset = Date.UTC(2026, 11, 29, 20);
    answers['/download'] = () => ({
      status: 406,
      body: { remaining: -1, reset_time_utc: new Date(reset).toISOString() },
    });
    const provider = create();
    await failsWith(provider.download(hit(), film), 'quota');
    await failsWith(provider.download(hit(), film), 'quota');
    expect(calls).toHaveLength(1);
    expect(provider.quota).toEqual({ left: 0, resetsAt: reset });
    vi.setSystemTime(reset + 1);
    expect(provider.quota).toBeNull();
  });

  it('gets the file again without spending another one', async () => {
    const path = new URL(LINK).pathname;
    answers[path] = (_, times) => (times < 3 ? { status: 502 } : { body: SRT });
    expect(await create().download(hit(), film)).toBe(SRT);
    expect(paths()).toEqual(['/download', path, path, path]);
    answers[path] = () => ({ status: 410 });
    await failsWith(create().download(hit(), film), 'unavailable');
  });

  it('refuses other answers', async () => {
    answers['/download'] = () => ({ status: 406, body: { message: 'Invalid file_id' } });
    await failsWith(create().download(hit(), film), 'unavailable');
    answers['/download'] = () => ({ body: { link: 'http://a.test/x' } });
    await failsWith(create().download(hit(), film), 'format');
  });
});

describe('account', () => {
  const account = { username: 'ana', password: 'segredinho' };

  it('enters, stays at the server that it is told, and shows what is left', async () => {
    const provider = create();
    await provider.signIn('ana', 'segredinho');
    expect(calls[0]?.body).toEqual(account);
    expect(calls[1]?.url.host).toBe('vip-api.opensubtitles.com');
    expect(calls[1]?.headers['Authorization']).toBe('Bearer jwt');
    expect(provider.quota).toEqual({ left: 19, resetsAt: MIDNIGHT });
    expect(provider.account).toEqual({ username: 'ana', isRejected: false });
    expect(saved[saved.length - 1]).toMatchObject({ ...account, token: 'jwt' });
  });

  it('never sends the token to another server', async () => {
    answers['/login'] = () => ({ body: { token: 'jwt', base_url: 'evil.test' } });
    await create().signIn('ana', 'segredinho');
    expect(calls[1]?.url.host).toBe('api.opensubtitles.com');
  });

  it('keeps the account from before when the new one is wrong', async () => {
    answers['/login'] = () => ({ status: 401 });
    const provider = create();
    await failsWith(provider.signIn('ana', 'x'), 'credentials');
    expect(provider.account).toBeNull();
    expect(calls).toHaveLength(1);
    expect(saved[saved.length - 1]).toEqual(NO_SESSION);
  });

  it('does not send again what was refused, nor two in the same second', async () => {
    answers['/login'] = ({ body }) =>
      (body as { password: string }).password === 'certa'
        ? { body: { token: 'jwt' } }
        : { status: 401 };
    const provider = create();
    await failsWith(provider.signIn('ana', 'x'), 'credentials');
    await failsWith(provider.signIn('ana', 'x'), 'credentials');
    expect(calls).toHaveLength(1);
    const start = Date.now();
    await provider.signIn('ana', 'certa');
    expect(Date.now() - start).toBeGreaterThanOrEqual(900);
    expect(provider.account?.username).toBe('ana');
  });

  it('enters by itself only when there is something to download', async () => {
    const provider = create(account);
    await provider.search(film, 'pt-BR', signal);
    expect(paths()).toEqual(['/subtitles']);
    await provider.download(hit(), film);
    await provider.download(hit(), film);
    expect(paths().filter((path) => path === '/login')).toHaveLength(1);
  });

  it('does not insist with an account that stopped working', async () => {
    answers['/login'] = () => ({ status: 401 });
    const provider = create(account);
    await failsWith(provider.download(hit(), film), 'credentials');
    expect(provider.account?.isRejected).toBe(true);
    expect(saved[saved.length - 1]?.password).toBe('');
    // From here on, as anybody without an account.
    expect(await provider.download(hit(), film)).toBe(SRT);
    expect(paths().filter((path) => path === '/login')).toHaveLength(1);
  });

  it.each([
    { status: 401, body: {} },
    { status: 406, body: { message: 'invalid token' } },
    { status: 500, body: { message: 'Invalid token' } },
  ])('enters again when the session ended before its time (%s)', async (refusal) => {
    answers['/download'] = (_, times) =>
      times === 1 ? refusal : { body: { link: LINK, remaining: 3 } };
    const provider = create({ ...account, token: 'old', tokenUntil: NOW * 2 });
    expect(await provider.download(hit(), film)).toBe(SRT);
    expect(paths().slice(0, 3)).toEqual(['/download', '/login', '/download']);
    expect(calls[2]?.headers['Authorization']).toBe('Bearer jwt');
  });

  it('searches without the account when its session ended', async () => {
    const session = { ...account, token: 'old', host: 'vip-api.opensubtitles.com' };
    await create({ ...session, tokenUntil: NOW - 1 }).search(film, 'pt-BR', signal);
    expect(calls[0]?.url.host).toBe('api.opensubtitles.com');
    expect(calls[0]?.headers['Authorization']).toBeUndefined();
    answers['/subtitles'] = ({ headers }) =>
      headers['Authorization'] ? { status: 401 } : { body: { data: [raw(1)] } };
    const provider = create({ ...session, tokenUntil: NOW * 2 });
    expect(await provider.search(film, 'pt-BR', signal)).toHaveLength(1);
  });

  it('leaves, even when the provider does not answer', async () => {
    answers['/logout'] = () => ({ status: 500 });
    const provider = create({ ...account, token: 'jwt', tokenUntil: NOW * 2 });
    await provider.signOut();
    expect(provider.account).toBeNull();
    expect(saved).toEqual([NO_SESSION]);
    expect(calls[0]).toMatchObject({ method: 'DELETE' });
    expect(calls[0]?.headers['Authorization']).toBe('Bearer jwt');
  });

  it('says so when the TV did not erase the account', async () => {
    const provider = create({ ...account, token: 'jwt', tokenUntil: NOW * 2 });
    isBroken = true;
    await failsWith(provider.signOut(), 'storage');
    expect(provider.account?.username).toBe('ana');
    expect(calls).toEqual([]);
  });
});
