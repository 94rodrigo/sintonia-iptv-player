import { strToU8, zipSync } from 'fflate';

/** A subtitle for every four seconds, with letters that only show up in the right encoding. */
const WORDS = {
  'pt-br': [
    'Você trouxe a lanterna?',
    'Não. Achei que já estivesse lá.',
    '- Coração, atenção!\n- Já vou, avô.',
  ],
  en: [
    'Did you bring the flashlight?',
    'No. I thought it was already there.',
    '- Watch out!\n- Coming.',
  ],
};
const EVERY = 4;
const MINUTES = 150;

const clock = (seconds) =>
  `${new Date(seconds * 1000).toISOString().slice(11, 19)},${seconds % 1 ? '500' : '000'}`;

export function subtitleFile(language, first = '') {
  const words = WORDS[language];
  const cues = Array.from({ length: (MINUTES * 60) / EVERY }, (_, index) => {
    const start = index * EVERY;
    const text = index === 0 && first ? first : words[index % words.length];
    return `${index + 1}\n${clock(start)} --> ${clock(start + EVERY - 0.5)}\n${text}\n`;
  });
  return cues.join('\n');
}

/** The first ones are for the tests. The others are as long as the real ones, in names and in number. */
const RELEASES = {
  'pt-br': [
    'WEB-DL 1080p',
    'BluRay 1080p',
    'HDTV',
    'Um.Filme.de.Teste.2021.EXTENDED.REMASTERED.2160p.UHD.BluRay.x265.10bit.HDR.TrueHD.7.1.Atmos-SINTONIA',
    'Um.Filme.de.Teste.2021.1080p.AMZN.WEB-DL.DDP5.1.Atmos.H.264-SINTONIA.pt-BR',
    'Um Filme de Teste (2021) 720p BluRay',
    'Um.Filme.de.Teste.2021.DVDRip.XviD-SINTONIA',
    'Um.Filme.de.Teste.2021.WEBRip.x264-SINTONIA',
    'Um.Filme.de.Teste.2021.HDCAM',
  ],
  en: ['WEB-DL 1080p', 'BluRay 720p'],
};

/** The one of SubDL that works. It refuses any other. */
export const SUBDL_KEY = 'sintonia-teste';

const SUBDL_RELEASES = ['Um.Filme.de.Teste.2021.SubDL.1080p', 'SubDL em um pacote'];

/** Titles with this name have no subtitles. */
export const UNKNOWN = 'desconhecido';

/**
 * Stands in for OpenSubtitles.com and SubDL, with the rules that their
 * documentation describes. It never takes anything from the quota of anybody. The account is
 * `demo`, with the password `demo`.
 */
export function createMockSubtitles({ free = 5, registered = 20 } = {}) {
  const used = { '': 0, demo: 0 };
  /** What was asked, for the tests. */
  const calls = [];

  function answerSubdl({ pathname, searchParams }) {
    if (searchParams.get('api_key') !== SUBDL_KEY) {
      return [403, { status: false, statusCode: 403, error: 'not_authorized' }];
    }
    if (pathname === '/api/v1/me') return [200, { status: true }];
    const [, language, isAlone] = /^\/subtitle\/(\w+)-1(\/file)?/.exec(pathname) ?? [];
    if (language) {
      const text = strToU8(subtitleFile(language === 'EN' ? 'en' : 'pt-br', 'SubDL'));
      return [200, Buffer.from(isAlone ? text : zipSync({ 'film.srt': text }))];
    }
    if (pathname !== '/api/v1/subtitles') return [404, { error: 'not_found' }];
    if ((searchParams.get('film_name') ?? '').includes(UNKNOWN)) {
      return [200, { status: false, error: "can't find movie or tv" }];
    }
    const code = searchParams.get('languages');
    // The real one also sends the key back in the addresses.
    const secret = `?api_key=${SUBDL_KEY}`;
    const file = { file_n_id: 'file', name: 'film.srt', format: 'srt', size: 9000 };
    const subtitles = SUBDL_RELEASES.map((release, index) => ({
      release_name: release,
      name: 'film.zip',
      language: code,
      hi: false,
      url: `/subtitle/${code}-1${index === 0 ? '' : '.zip'}${secret}`,
      ...(index === 0 && {
        unpack_files: [{ ...file, url: `/subtitle/${code}-1/file${secret}` }],
      }),
    }));
    return [200, { status: true, results: [{ year: 2021 }], subtitles }];
  }

  function answer(request, url, body) {
    if (url.hostname.endsWith('.subdl.com')) return answerSubdl(url);
    const { pathname, searchParams } = url;
    const origin = `${url.protocol}//${url.host}`;
    if (pathname.startsWith('/download/')) {
      const [, language] = /\/(\w+(?:-\w+)?)-\d+\.srt$/.exec(pathname) ?? [];
      return WORDS[language] ? [200, subtitleFile(language)] : [410, 'gone'];
    }
    if (!request.headers['api-key']) return [403, { message: 'You cannot consume this service' }];
    if (!request.headers['x-user-agent']) return [403, { message: 'User-Agent header is wrong' }];
    const route = pathname.replace('/api/v1', '');
    const user = request.headers.authorization === 'Bearer mock-session' ? 'demo' : '';
    const limit = user ? registered : free;
    const resetAt = new Date(new Date().setUTCHours(24, 0, 0, 0)).toISOString();
    if (route === '/subtitles') {
      const language = searchParams.get('languages');
      const isUnknown = (searchParams.get('query') ?? '').includes(UNKNOWN);
      const season = searchParams.get('season_number');
      const data = (isUnknown ? [] : (RELEASES[language] ?? [])).map((release, index) => ({
        id: String(index),
        type: 'subtitle',
        attributes: {
          language: language === 'pt-br' ? 'pt-BR' : language,
          download_count: Math.max(3, 5400 - index * 1800),
          hearing_impaired: index === 1,
          foreign_parts_only: false,
          ai_translated: index === 5,
          machine_translated: false,
          moviehash_match: false,
          release,
          feature_details: season && {
            season_number: Number(season),
            episode_number: Number(searchParams.get('episode_number')),
          },
          files: [
            { file_id: (language === 'en' ? 100 : 200) + index, cd_number: 1, file_name: release },
          ],
        },
      }));
      return [200, { total_count: data.length, total_pages: 1, page: 1, data }];
    }
    if (route === '/login') {
      return body.username === 'demo' && body.password === 'demo'
        ? [
            200,
            {
              user: { allowed_downloads: registered, vip: false },
              base_url: 'api.opensubtitles.com',
              token: 'mock-session',
              status: 200,
            },
          ]
        : [401, { message: 'Error, invalid username/password', status: 401 }];
    }
    if (route === '/logout') return [200, { message: 'token successfully destroyed' }];
    if (route === '/infos/user') {
      const remaining = limit - used[user];
      return [200, { data: { allowed_downloads: limit, remaining_downloads: remaining } }];
    }
    if (route === '/download') {
      used[user] += 1;
      const remaining = limit - used[user];
      const quota = { requests: used[user], remaining, reset_time_utc: resetAt };
      if (remaining < 0) return [406, { ...quota, message: 'You have downloaded your allowed' }];
      const language = body.file_id >= 200 ? 'pt-br' : 'en';
      const link = `${origin}/download/${language}-${body.file_id}.srt`;
      return [200, { ...quota, link, file_name: 'film.srt' }];
    }
    return [404, { message: 'not found' }];
  }

  /** `address` is the one that the app asked for, and not the one of this server. */
  async function handle(request, response, address) {
    let text = '';
    for await (const piece of request) text += piece;
    const url = new URL(address);
    calls.push({ method: request.method, path: url.pathname, query: url.search });
    const [status, content] = answer(request, url, text ? JSON.parse(text) : {});
    response.writeHead(status, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE',
    });
    const isRaw = typeof content === 'string' || Buffer.isBuffer(content);
    response.end(isRaw ? content : JSON.stringify(content));
  }

  return { calls, handle };
}

/** Where the servers of the providers are, on a test server. */
export const SUBTITLES_PATH = '/opensubtitles?';

/** Runs in the page: sends to the test server what would go to the providers. */
export const redirectSubtitles = (origin) => `{
  const real = window.fetch;
  window.fetch = (address, ...rest) =>
    real(
      /^https:\\/\\/[\\w-]+\\.(opensubtitles|subdl)\\.com\\//.test(address)
        ? '${origin}${SUBTITLES_PATH}' + encodeURIComponent(address)
        : address,
      ...rest,
    );
}`;
