import { createGzip } from 'node:zlib';

/** Accounts of the fake panel. Any other pair is refused. */
export const ACCOUNTS = { demo: 'demo', expired: 'demo', busy: 'demo' };

/** Channels that do not just play, by the number in their address. */
export const SPECIAL_CHANNELS = {
  4: 'Dois áudios',
  5: 'Fora do ar',
  6: 'Sem resposta',
  7: 'Formato inválido',
  8: 'Cai a cada 20 s',
};

/** Films of the panel that show what can go right and wrong, by their place. */
export const SPECIAL_MOVIES = {
  0: 'Filme em MKV, com dois áudios',
  1: 'Filme em MP4',
  2: 'Filme fora do ar',
  4: 'Filme em formato inválido',
};

const MAX_ITEMS = 200_000;
const HOUR = 60 * 60 * 1000;
const STEP = 200;

/** Repeatable numbers from 0 to 1, different for each item. */
function randomFor(seed) {
  let state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const SYLLABLES =
  'ba be bi bo ca co cu da de do fa fe fi ga go ja jo la le li lo ma me mi mo na ne no pa pe pi po ra re ri ro sa se so ta te ti to va ve vi ção ções lhão'.split(
    ' ',
  );
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

const pick = (random, list) => list[Math.floor(random() * list.length)];
const word = (random) => {
  const text = Array.from({ length: 2 + Math.floor(random() * 2) }, () => pick(random, SYLLABLES));
  return text.join('').replace(/^./, (letter) => letter.toUpperCase());
};
const words = (random, count) => Array.from({ length: count }, () => word(random)).join(' ');
/** As long and as random as the image names of the real services. */
const picture = (random) =>
  `http://images.example.com/t/p/w500/${Array.from({ length: 27 }, () => pick(random, LETTERS)).join('')}.jpg`;

const channelName = (index) => `${words(randomFor(index), 2)} HD`;
const groupName = (index, prefix) => `${prefix} | ${words(randomFor(index + 7_000_000), 1)}`;

function vary(index) {
  const random = randomFor(index + 1_000_000);
  return {
    name: `${words(random, 3)} (${1960 + Math.floor(random() * 66)})`,
    logo: picture(random),
    rating: (random() * 10).toFixed(1),
    plot: words(random, 25),
  };
}

const section = (index, count, sections) => Math.floor((index * sections) / count);

/** One fifth of channels, three of films and one of episodes, as in real lists. */
function m3uEntry(index, count, base) {
  const { name, logo } = vary(index);
  const head = (title, group, extra = '') =>
    `#EXTINF:-1 tvg-id="${extra}" tvg-name="${title}" tvg-logo="${logo}" group-title="${group}",${title}\n`;
  const place = index / count;
  if (place < 0.2) {
    const group = groupName(section(index, count, 400), 'Canais');
    const title = SPECIAL_CHANNELS[index] ?? channelName(index);
    return `${head(title, group, `canal${index}.br`)}${base}/live/demo/demo/${index}.ts\n`;
  }
  if (place < 0.8) {
    const group = groupName(section(index, count, 100), 'Filmes');
    return `${head(name, group)}${base}/movie/demo/demo/${index}.mp4\n`;
  }
  const show = Math.floor(index / 20);
  const group = groupName(section(show * 20, count, 100), 'Séries');
  const title = `${words(randomFor(show + 3_000_000), 2)} S01E${String((index % 20) + 1).padStart(2, '0')}`;
  return `${head(title, group)}${base}/series/demo/demo/${index}.mkv\n`;
}

const liveItem = (index, count) => ({
  num: index + 1,
  name: SPECIAL_CHANNELS[index + 1] ?? channelName(index),
  stream_type: 'live',
  stream_id: index + 1,
  stream_icon: picture(randomFor(index + 2_000_000)),
  epg_channel_id: `canal${index}.br`,
  added: '1700000000',
  is_adult: '0',
  category_id: String(section(index, count, 80) + 1),
  category_ids: [section(index, count, 80) + 1],
  custom_sid: '',
  tv_archive: 0,
  direct_source: '',
  tv_archive_duration: 0,
});

const movieItem = (index, count) => {
  const { name, logo, rating } = vary(index);
  return {
    num: index + 1,
    name: SPECIAL_MOVIES[index] ?? name,
    stream_type: 'movie',
    stream_id: 500_000 + index,
    stream_icon: logo,
    rating,
    rating_5based: Number(rating) / 2,
    added: '1700000000',
    is_adult: '0',
    category_id: String(section(index, count, 60) + 1001),
    container_extension: index % 3 === 0 ? 'mkv' : 'mp4',
    custom_sid: null,
    direct_source: '',
  };
};

const seriesItem = (index, count) => {
  const { name, logo, rating, plot: short } = vary(index + 400_000);
  // The first one has more than any screen shows at once.
  const plot = index === 0 ? words(randomFor(index), 220) : short;
  return {
    num: index + 1,
    name,
    series_id: 900_000 + index,
    cover: logo,
    plot,
    cast: plot.slice(0, 60),
    director: '',
    genre: 'Drama',
    releaseDate: '2020-05-01',
    last_modified: '1700000000',
    rating,
    backdrop_path: [logo],
    youtube_trailer: '',
    episode_run_time: '45',
    category_id: String(section(index, count, 40) + 2001),
  };
};

const base64 = (text) => Buffer.from(text).toString('base64');

function programmes(now, channel) {
  const random = randomFor(channel + 5_000_000);
  // Two days before and five after, as real guides send.
  const first = Math.floor(now / HOUR) * HOUR - 48 * HOUR;
  return Array.from({ length: 168 }, (_, index) => ({
    start: first + index * HOUR,
    stop: first + (index + 1) * HOUR,
    title: words(random, 3),
    description: words(random, 12),
  }));
}

const xmlTime = (time) =>
  `${new Date(time - 3 * HOUR).toISOString().replace(/[-:T]/g, '').slice(0, 14)} -0300`;

/** Waits for the reader, so that a large answer does not fill the memory. */
async function sendPieces(stream, pieces) {
  for (const piece of pieces) {
    if (stream.destroyed) return false;
    if (!stream.write(piece)) {
      await new Promise((resolve) => {
        const resume = () => {
          stream.off('drain', resume);
          stream.off('close', resume);
          resolve();
        };
        stream.on('drain', resume);
        stream.on('close', resume);
      });
    }
  }
  return true;
}

/** Joins items in larger pieces. `stopAt` cuts the connection at that item. */
function* pieces(count, itemAt, { before = '', after = '', stopAt = Infinity, onStop }) {
  yield before;
  for (let start = 0; start < count; start += STEP) {
    if (start >= stopAt) {
      onStop();
      return;
    }
    const size = Math.min(STEP, count - start);
    yield Array.from({ length: size }, (_, index) => itemAt(start + index)).join('');
  }
  yield after;
}

async function send(response, type, count, itemAt, { before, after, cut = 0 }) {
  response.writeHead(200, { 'Content-Type': type });
  const stopAt = cut > 0 ? count * cut : Infinity;
  let stopped = false;
  const onStop = () => {
    stopped = true;
  };
  await sendPieces(response, pieces(count, itemAt, { before, after, stopAt, onStop }));
  // Without the final piece, the reader sees a connection that dropped.
  if (stopped) setTimeout(() => response.destroy(), 200);
  else response.end();
}

const limited = (value) => Math.max(0, Math.min(Number(value) || 0, MAX_ITEMS));

function sendM3u(response, parameters, base) {
  const count = limited(parameters.get('count'));
  return send(response, 'audio/x-mpegurl', count, (index) => m3uEntry(index, count, base), {
    before: `#EXTM3U url-tvg="${base}/guide.xml?channels=${Math.floor(count / 5)}"\n`,
    after: '',
    cut: Number(parameters.get('cut')),
  });
}

async function sendGuide(response, parameters, now, zipped) {
  const channels = limited(parameters.get('channels'));
  response.writeHead(200, { 'Content-Type': zipped ? 'application/gzip' : 'text/xml' });
  const stream = zipped ? createGzip({ level: 1 }) : response;
  if (zipped) {
    stream.pipe(response);
    response.on('close', () => stream.destroy());
  }
  await sendPieces(
    stream,
    (function* () {
      yield '<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="mock">\n';
      for (let index = 0; index < channels; index += 1) {
        yield `<channel id="canal${index}.br"><display-name>${channelName(index)}</display-name></channel>\n`;
      }
      for (let index = 0; index < channels; index += 1) {
        yield programmes(now, index)
          .map(
            ({ start, stop, title, description }) =>
              `<programme start="${xmlTime(start)}" stop="${xmlTime(stop)}" channel="canal${index}.br">` +
              `<title lang="pt">${title}</title><desc lang="pt">${description}</desc></programme>\n`,
          )
          .join('');
      }
      yield '</tv>\n';
    })(),
  );
  stream.end();
}

function sendJson(response, body) {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

/** Real providers also have names that do not fit in one line. */
const LONG = ['LANÇAMENTOS E ESTREIAS', 'DUBLADOS EM ALTA DEFINIÇÃO'];
const categoryName = (index, prefix) =>
  index % 4 === 0 ? `${prefix.toUpperCase()} | ${LONG[(index / 4) % 2]}` : groupName(index, prefix);

const categories = (count, first, prefix) =>
  Array.from({ length: count }, (_, index) => ({
    category_id: String(first + index),
    category_name: categoryName(first + index, prefix),
    parent_id: 0,
  }));

const seriesInfo = (id) => ({
  seasons: [],
  info: { ...seriesItem(id - 900_000, 1), tmdb: '1000' },
  episodes: Object.fromEntries(
    [1, 2].map((season) => [
      season,
      Array.from({ length: 10 }, (_, index) => ({
        id: String(id * 100 + season * 10 + index),
        episode_num: index + 1,
        title: words(randomFor(id + index), 2),
        container_extension: 'mkv',
        info: { duration_secs: 2700, plot: words(randomFor(id - index), 12) },
        season,
      })),
    ]),
  ),
});

/** `sizes` comes from the address: channels, films and series. */
function sendPanel(response, sizes, parameters, now) {
  const [live, movies, series] = sizes;
  const username = parameters.get('username') ?? '';
  const known =
    Object.hasOwn(ACCOUNTS, username) && ACCOUNTS[username] === parameters.get('password');
  if (!known) {
    sendJson(response, { user_info: { auth: 0 } });
    return;
  }
  const list = (count, itemAt) =>
    send(
      response,
      'application/json',
      count,
      (index) => `${index > 0 ? ',' : ''}${JSON.stringify(itemAt(index, count))}`,
      { before: '[', after: ']', cut: 0 },
    );
  const answers = {
    get_live_categories: () => sendJson(response, categories(80, 1, 'Canais')),
    get_vod_categories: () => sendJson(response, categories(60, 1001, 'Filmes')),
    get_series_categories: () => sendJson(response, categories(40, 2001, 'Séries')),
    get_live_streams: () => list(live, liveItem),
    get_vod_streams: () => list(movies, movieItem),
    get_series: () => list(series, seriesItem),
    get_vod_info: () => {
      const { name, logo, rating, plot } = vary(Number(parameters.get('vod_id')) - 500_000);
      const info = { name, plot, rating, backdrop_path: [logo], duration_secs: 5400, tmdb_id: 603 };
      sendJson(response, { info, movie_data: { container_extension: 'mp4' } });
    },
    get_series_info: () => sendJson(response, seriesInfo(Number(parameters.get('series_id')))),
    get_short_epg: () => {
      const all = programmes(now, Number(parameters.get('stream_id')) - 1);
      const listings = all.filter(({ stop }) => stop > now).slice(0, 4);
      sendJson(response, {
        epg_listings: listings.map(({ start, stop, title, description }) => ({
          title: base64(title),
          description: base64(description),
          start_timestamp: String(start / 1000),
          stop_timestamp: String(stop / 1000),
        })),
      });
    },
  };
  const action = parameters.get('action');
  if (action) {
    if (Object.hasOwn(answers, action)) void answers[action]();
    else sendJson(response, []);
    return;
  }
  const expired = username === 'expired';
  sendJson(response, {
    user_info: {
      username,
      auth: 1,
      status: expired ? 'Expired' : 'Active',
      exp_date: String(Math.floor(now / 1000) + (expired ? -86_400 : 30 * 86_400)),
      is_trial: '0',
      active_cons: username === 'busy' ? '1' : '0',
      max_connections: '1',
      allowed_output_formats: ['m3u8', 'ts'],
    },
    server_info: { timezone: 'America/Sao_Paulo', timestamp_now: Math.floor(now / 1000) },
  });
}

/** Answers as a provider would. Returns false when the address is not one. */
export function answerAsProvider(response, { pathname, searchParams, base, now }) {
  if (pathname === '/list.m3u') {
    void sendM3u(response, searchParams, base);
    return true;
  }
  const guide = /^\/guide\.xml(\.gz)?$/.exec(pathname);
  if (guide) {
    void sendGuide(response, searchParams, now, guide[1] !== undefined);
    return true;
  }
  const panel = /^\/panel\/(\d+)-(\d+)-(\d+)\/(player_api|xmltv)\.php$/.exec(pathname);
  if (!panel) return false;
  const sizes = panel.slice(1, 4).map(limited);
  if (panel[4] === 'player_api') sendPanel(response, sizes, searchParams, now);
  else void sendGuide(response, new URLSearchParams({ channels: String(sizes[0]) }), now, false);
  return true;
}
