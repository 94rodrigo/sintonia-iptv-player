/**
 * Made-up content for the Phase 2 mockup. Every channel, film and series here
 * is fictional. Phase 3 replaces this file with the user's own lists.
 */
export interface Channel {
  id: number;
  number: number;
  name: string;
  category: string;
  art: number;
  /** Never tunes in, to show how a failure looks. */
  broken?: boolean;
}

export interface Program {
  title: string;
  start: number;
  end: number;
}

export interface Title {
  id: number;
  name: string;
  category: string;
  year: number;
  minutes: number;
  synopsis: string;
  art: number;
}

export interface Episode {
  id: number;
  season: number;
  number: number;
  name: string;
  minutes: number;
}

export const ALL = '*';
export const FAVORITES = '+';

const at = <T>(items: readonly T[], index: number): T => items[index % items.length] as T;

const LINEUP: [string, string[]][] = [
  ['Notícias', ['Praça Notícias', 'Hora Certa', 'Meridiano', 'Boletim Sul', 'Edição da Tarde']],
  ['Esportes', ['Arquibancada', 'Raia Oito', 'Segundo Tempo', 'Pedal e Trilha']],
  ['Filmes e séries', ['Cine Lume', 'Cine Lume 2', 'Sessão Extra', 'Rolo 35']],
  ['Infantil', ['Pipa', 'Pipa Júnior', 'Quintal', 'Bolha de Sabão']],
  [
    'Documentários',
    [
      'Mar Aberto',
      'Raiz',
      'Ofício',
      'Meridiano Internacional em Alta Definição (sinal alternativo)',
    ],
  ],
  ['Música', ['Vinil', 'Coreto', 'Palco Norte']],
  ['Programas de auditório e variedades', ['Plateia', 'Domingo Inteiro']],
];
const REGIONAL = 'Regionais';
const REGIONAL_COUNT = 400;

export const channels: Channel[] = [
  ...LINEUP.flatMap(([category, names]) => names.map((name) => ({ name, category }))),
  ...Array.from({ length: REGIONAL_COUNT }, (_, index) => ({
    name: `Regional ${String(index + 1).padStart(3, '0')}`,
    category: REGIONAL,
  })),
].map((channel, index) => ({
  ...channel,
  id: index,
  number: index + 1,
  art: index * 7 + 3,
  ...(channel.name === 'Edição da Tarde' && { broken: true }),
}));

export const channelCategories = [FAVORITES, ALL, ...LINEUP.map(([name]) => name), REGIONAL];

export const channelsIn = (category: string, favorites: ReadonlySet<string>): Channel[] =>
  channels.filter(
    ({ id, category: own }) =>
      category === ALL ||
      (category === FAVORITES ? favorites.has(`channel:${id}`) : own === category),
  );

const PROGRAMS = [
  'Bom dia, bairro',
  'O mapa das marés',
  'Cozinha de panela só',
  'Conversa de portão',
  'Estrada de terra',
  'Oficina aberta',
  'A semana em meia hora',
  'Quem conta um conto',
  'Aves do quintal',
  'Clube da madrugada',
  'Histórias que o rio levou e a cidade inteira ainda lembra',
];
const LENGTHS = [30, 60, 45, 90, 30, 120, 50];
const MINUTE = 60_000;

/** What is on now, followed by what comes next. */
export function programsOf(channel: Channel, now: number, count: number): Program[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  let start = midnight.getTime();
  const programs: Program[] = [];
  for (let slot = channel.id; programs.length < count; slot += 1) {
    const end = start + at(LENGTHS, slot) * MINUTE;
    if (end > now) programs.push({ title: at(PROGRAMS, slot * 3 + channel.id), start, end });
    start = end;
  }
  return programs;
}

const SUBJECTS = [
  'O farol',
  'A última ponte',
  'Três irmãs',
  'O relojoeiro',
  'Uma casa',
  'O trem das seis',
  'A costureira',
  'Os meninos',
  'O mapa',
  'Noite',
  'A ilha',
  'O segundo violino',
  'Cartas',
  'O jardim',
  'A travessia',
  'O circo',
];
const PLACES = [
  'além do rio',
  'de agosto',
  'sem nome',
  'do vento sul',
  'na neblina',
  'de vidro',
  'que ninguém viu',
  'da rua de baixo',
  'no fim da linha',
  'do sal',
  'de papel',
  'antes da chuva',
  'do outro lado',
  'e o mar',
  'em silêncio',
  'da serra',
  'à meia-luz',
  'de volta',
  'da vila velha',
  'sob a areia',
];
const SYNOPSES = [
  'Depois de vinte anos longe, uma cartógrafa volta à cidade onde nasceu e descobre que nenhuma rua está onde o mapa diz. Para achar a casa da mãe, ela precisa confiar em quem nunca saiu dali.',
  'Um relógio para na torre da igreja e, com ele, a rotina de uma vila inteira. O aprendiz mais desajeitado da oficina tem uma noite para fazê-lo andar de novo.',
  'Dois vizinhos que não se falam há uma década herdam o mesmo barco. A única forma de vendê-lo é levá-lo juntos até o porto do outro lado da baía.',
  'Quando a única ponte da cidade é interditada, os moradores das duas margens passam a trocar recados, encomendas e receitas por uma corda esticada sobre o rio. O que começa como solução de emergência vira o melhor jornal da região, um namoro, três brigas de família e uma investigação sobre quem, afinal, mandou fechar a ponte e por que a obra nunca começa, embora as placas anunciem a entrega para o mês que vem desde o ano passado.',
];
export const movieCategories = [
  FAVORITES,
  ALL,
  'Drama',
  'Comédia',
  'Aventura',
  'Suspense',
  'Documentário',
];
export const seriesCategories = [FAVORITES, ALL, 'Drama', 'Mistério', 'Comédia', 'Infantil'];

const makeTitles = (count: number, categories: string[], offset: number): Title[] =>
  Array.from({ length: count }, (_, id) => {
    const seed = id + offset;
    // The step has no common factor with the sizes, so no name repeats.
    const pair = (seed * 37) % (SUBJECTS.length * PLACES.length);
    return {
      id,
      name: `${at(SUBJECTS, pair)} ${at(PLACES, Math.floor(pair / SUBJECTS.length))}`,
      category: at(categories.slice(2), id),
      year: 1968 + ((seed * 13) % 58),
      minutes: 78 + ((seed * 17) % 75),
      synopsis: at(SYNOPSES, seed),
      art: seed * 5 + 1,
    };
  });

export const movies = makeTitles(260, movieCategories, 0);
export const series = makeTitles(60, seriesCategories, 260);

const EPISODES = [
  'A chegada',
  'Maré baixa',
  'O recado',
  'Quem ficou',
  'Porta dos fundos',
  'O que a chuva trouxe para dentro de casa',
  'Meia-volta',
  'Terra firme',
];

export const seasonsOf = (title: Title): number => 1 + (title.id % 4);

export const episodesOf = (title: Title, season: number): Episode[] =>
  Array.from({ length: 6 + ((title.id + season) % 5) }, (_, index) => ({
    id: season * 100 + index + 1,
    season,
    number: index + 1,
    name: at(EPISODES, index + season),
    minutes: 38 + ((index * 7 + season) % 20),
  }));

/** Episode ids carry the season: 203 is the third one of the second season. */
export const episodeOf = (title: Title, id: number): Episode | undefined =>
  episodesOf(title, Math.floor(id / 100)).find((episode) => episode.id === id);

export const titlesOf = (kind: 'movie' | 'series') => (kind === 'movie' ? movies : series);

/** Lines for judging how subtitles read from the sofa. */
export const SUBTITLE_LINES = [
  ['Você trouxe a lanterna?', 'O caminho até o farol não tem luz.'],
  ['Trouxe. E pão, café', 'e a chave que não abre porta nenhuma.'],
  ['Então está tudo aí.'],
  ['Amanhã, às três, a maré baixa.', 'Atravessamos nós três ou não vai ninguém.'],
];

export const SUBTITLE_RESULTS = [
  { id: 1, language: 'pt-BR', release: 'WEB-DL 1080p', downloads: 18432 },
  { id: 2, language: 'pt-BR', release: 'BluRay 1080p x264 (revisada)', downloads: 9210 },
  { id: 3, language: 'pt-BR', release: 'HDTV 720p', downloads: 1204 },
  { id: 4, language: 'en', release: 'WEB-DL 1080p', downloads: 40117 },
];
