import { createImporter } from '../../app/src/workers/createImporter';
import type { Progress } from '../../app/src/data/importCatalog';
import { Library } from '../../app/src/data/library';
import type { Channel } from '../../app/src/domain/catalog';
import { toFailure } from '../../app/src/domain/failure';
import { emptyProfile, type Profile } from '../../app/src/domain/profile';
import { openProxy } from '../../app/src/platform/proxy';
import { Cancelled, SERVER, SERVICE, sleep, type Result } from './report';

/** How far the import in progress went. Absent when there is none. */
const RUNNING_KEY = 'import-running';
const GOAL_MS = 30_000;
const INTERRUPTION = { id: 'data-interrupted', label: 'Importação interrompida pela TV' };

const openLibrary = () =>
  Library.open({
    name: 'phase-3',
    createWorker: createImporter,
    openProxy: (userAgent) => openProxy(SERVICE.replace('luna://', ''), userAgent),
  });

const m3u = (id: string, count: number, part: Partial<Profile> = {}): Profile => ({
  ...emptyProfile,
  id,
  name: id,
  type: 'm3u',
  address: `${SERVER}/list.m3u?count=${count}`,
  ...part,
});

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const number = (value: number) => value.toLocaleString('pt-BR');

/** Space in use according to the browser, or null when it does not say. */
async function usedSpace(): Promise<number | null> {
  const { storage } = navigator as { storage?: StorageManager };
  if (!storage?.estimate) return null;
  return (await storage.estimate()).usage ?? null;
}

/** Longest time that the screen stayed still. */
function watchScreen() {
  let longest = 0;
  let last = performance.now();
  let frame = 0;
  const step = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(frame);
    return Math.round(longest);
  };
}

type Outcome = Pick<Result, 'status' | 'detail' | 'data'>;
type Show = (text: string) => void;

interface DataTest {
  id: string;
  label: string;
  run: (library: Library, signal: AbortSignal, show: Show) => Promise<Outcome>;
}

const describe = ({ channels, movies, series, programmes, received }: Progress) =>
  programmes > 0
    ? `${number(programmes)} programas, ${megabytes(received)}`
    : `${number(channels + movies + series)} itens, ${megabytes(received)}`;

/** Tells the time of the network from the time that depends on the app. */
function timesOf(progress: Progress | null, took: number) {
  const { waiting = 0, saving = 0, received = 0 } = progress ?? {};
  const reading = Math.max(0, took - waiting - saving);
  const text = `esperando a rede ${seconds(waiting)}, lendo ${seconds(reading)}, gravando ${seconds(saving)}; baixou ${megabytes(received)}`;
  return { waiting, saving, reading, received, text };
}

/** Imports a list and measures it, the way the app will do. */
const importing = (id: string, label: string, profile: Profile, expected: number): DataTest => ({
  id,
  label,
  run: async (library, signal, show) => {
    await library.saveProfile(profile);
    const stop = watchScreen();
    const started = performance.now();
    let last: Progress | null = null;
    const manifest = await library.importCatalog(profile, {
      signal,
      onProgress: (progress) => {
        last = progress;
        show(describe(progress));
      },
    });
    const took = performance.now() - started;
    const frozen = stop();
    const spent = timesOf(last, took);
    const reader = await library.catalog(profile.id);
    // Episodes of an M3U list are items too, which the series only group.
    const kinds = ['channels', 'movies', 'episodes', 'series'] as const;
    const [channels = 0, movies = 0, episodes = 0, series = 0] = kinds.map(
      (kind) => reader?.count(kind) ?? 0,
    );
    const total = channels + movies + (episodes || series);
    // The goal is for 50 thousand items, and the Wi-Fi is not up to the app.
    const inTime = took - spent.waiting <= GOAL_MS * Math.max(1, expected / LARGE);
    return {
      status: total === expected && inTime ? 'ok' : 'fail',
      detail: `${number(total)} itens em ${seconds(took)} (${spent.text}); guardou ${megabytes(manifest.bytes)}; maior pausa da tela: ${frozen} ms`,
      data: { took, ...spent, bytes: manifest.bytes, frozen, used: await usedSpace() },
    };
  },
});

/** Whether the list saved earlier can still be read from end to end. */
async function intact(library: Library, profile: string, expected: number): Promise<boolean> {
  const reader = await library.catalog(profile);
  if (!reader) return false;
  try {
    const ids = new Set<string>();
    for (const kind of ['channels', 'movies', 'episodes'] as const) {
      const count = reader.count(kind);
      for (let from = 0; from < count; from += 500) {
        const items = await reader.items(kind, null, from, 500);
        for (const { id, url } of items) if (url !== '') ids.add(id);
      }
    }
    return ids.size === expected;
  } catch {
    return false;
  } finally {
    reader.close();
  }
}

const LARGE = 50_000;
const large = m3u('grande', LARGE, { guide: `${SERVER}/guide.xml.gz?channels=1000` });
const LARGE_MOVIES = LARGE * 0.6;

/** An update that fails must leave the saved list as it was. */
const failing = (
  id: string,
  label: string,
  start: (library: Library, signal: AbortSignal) => Promise<unknown>,
  code: string,
): DataTest => ({
  id,
  label,
  run: async (library, signal) => {
    const result = await start(library, signal).then(
      () => 'terminou',
      (error: unknown) => toFailure(error).code,
    );
    const kept = await intact(library, large.id, LARGE);
    return {
      status: result === code && kept ? 'ok' : 'fail',
      detail: `${result}; lista anterior ${kept ? 'inteira' : 'PERDIDA'}`,
    };
  },
});

const TESTS: DataTest[] = [
  {
    id: 'data-network',
    label: 'Só baixar a lista de 50 mil, sem importar',
    run: async (_, signal, show) => {
      const started = performance.now();
      const response = await fetch(large.address, { signal });
      const reader = response.body?.getReader();
      let size = 0;
      for (;;) {
        const piece = await reader?.read();
        if (!piece || piece.done) break;
        size += piece.value.length;
        show(megabytes(size));
      }
      const took = performance.now() - started;
      const speed = (size * 8) / 1_000_000 / (took / 1000);
      return {
        status: 'info',
        detail: `${megabytes(size)} em ${seconds(took)} (${speed.toFixed(1)} Mbit/s)`,
        data: { took, size },
      };
    },
  },
  importing('data-m3u-50000', 'Lista M3U com 50 mil itens', large, LARGE),
  {
    id: 'data-open',
    label: 'Abrir a lista já guardada, com o app já aberto',
    run: async () => {
      const started = performance.now();
      const library = await openLibrary();
      try {
        const reader = await library.catalog(large.id);
        await reader?.items('channels', null, 0, 40);
        const opened = performance.now() - started;
        const jumps: number[] = [];
        for (const place of [0.2, 0.5, 0.9, 0.4]) {
          const from = performance.now();
          await reader?.items('movies', null, Math.floor(LARGE_MOVIES * place), 40);
          jumps.push(performance.now() - from);
        }
        const slowest = Math.max(...jumps);
        return {
          status: 'info',
          detail: `primeira tela em ${Math.round(opened)} ms; salto na lista: até ${Math.round(slowest)} ms`,
          data: { opened, jumps },
        };
      } finally {
        library.close();
      }
    },
  },
  failing(
    'data-cut',
    'Conexão cai no meio da atualização',
    (library, signal) =>
      library.importCatalog({ ...large, address: `${large.address}&cut=0.3` }, { signal }),
    'interrupted',
  ),
  failing(
    'data-cancel',
    'Cancelar no meio da atualização',
    (library, signal) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel);
      return library
        .importCatalog(large, {
          signal: controller.signal,
          onProgress: ({ movies }) => {
            if (movies > 1000) cancel();
          },
        })
        .finally(() => signal.removeEventListener('abort', cancel));
    },
    'cancelled',
  ),
  {
    id: 'data-guide',
    label: 'Guia compactado com 1.000 canais e 168 mil programas',
    run: async (library, signal, show) => {
      const stop = watchScreen();
      const started = performance.now();
      let last: Progress | null = null;
      const manifest = await library.importGuide(large, {
        signal,
        onProgress: (progress) => {
          last = progress;
          show(describe(progress));
        },
      });
      const took = performance.now() - started;
      const spent = timesOf(last, took);
      const frozen = stop();
      const from = performance.now();
      const guide = await library.guide(large.id);
      const catalog = await library.catalog(large.id);
      const channels: Channel[] = (await catalog?.items('channels', null, 500, 12)) ?? [];
      const lists = await Promise.all(channels.map((channel) => guide?.programmes(channel)));
      const read = Math.round(performance.now() - from);
      // Favorites are far apart in the list, and each one is in another block.
      const apart = performance.now();
      const distant = await library.guide(large.id);
      for (let place = 0; place < 12; place += 1) {
        const [channel] = (await catalog?.items('channels', null, place * 80, 1)) ?? [];
        if (channel) await distant?.programmes(channel);
      }
      const spread = Math.round(performance.now() - apart);
      const now = Date.now();
      const onAir = lists.filter((list) =>
        list?.some(({ start, stop: end }) => start <= now && end > now),
      ).length;
      return {
        status: onAir === 12 ? 'ok' : 'fail',
        detail: `${number(manifest.programmes)} programas em ${seconds(took)} (${spent.text}); guardou ${megabytes(manifest.bytes)}; programação de ${onAir} canais seguidos em ${read} ms e de 12 espalhados em ${spread} ms; maior pausa da tela: ${frozen} ms`,
        data: { took, ...spent, bytes: manifest.bytes, read, spread, frozen },
      };
    },
  },
  importing(
    'data-xtream',
    'Painel Xtream com 33 mil itens',
    {
      ...emptyProfile,
      id: 'painel',
      name: 'painel',
      address: `${SERVER}/panel/8000-22000-3000`,
      username: 'demo',
      password: 'demo',
    },
    33_000,
  ),
  importing(
    'data-user-agent',
    'Lista que exige User-Agent, pelo serviço',
    m3u('agente', 10_000, {
      address: `${SERVER}/ua/list.m3u?count=10000`,
      userAgent: 'SintoniaTest/1.0',
    }),
    10_000,
  ),
  {
    id: 'data-repeat',
    label: 'Atualizar a mesma lista 5 vezes',
    run: async (library, signal, show) => {
      const profile = m3u('repetida', 10_000);
      await library.saveProfile(profile);
      const used: (number | null)[] = [];
      for (let turn = 1; turn <= 5; turn += 1) {
        await library.importCatalog(profile, {
          signal,
          onProgress: (progress) => show(`vez ${turn} de 5, ${describe(progress)}`),
        });
        used.push(await usedSpace());
      }
      const spaces = used.map((bytes) => (bytes === null ? '?' : megabytes(bytes)));
      const [first] = used;
      const final = used[used.length - 1];
      // Two updates are enough to use both places where a list may be.
      const grew = first != null && final != null && final > first + 3 * 1024 * 1024;
      return {
        status: grew ? 'fail' : 'ok',
        detail: `espaço após cada vez: ${spaces.join(', ')}`,
        data: used,
      };
    },
  },
  importing('data-m3u-100000', 'Lista M3U com 100 mil itens', m3u('enorme', 100_000), 100_000),
  {
    id: 'data-remove',
    label: 'Excluir as listas',
    run: async (library) => {
      const others = (await library.profiles()).filter(({ id }) => id !== large.id);
      const started = performance.now();
      for (const { id } of others) await library.removeProfile(id);
      const took = Math.round(performance.now() - started);
      const kept = await intact(library, large.id, LARGE);
      let used = await usedSpace();
      for (let turn = 0; turn < 10; turn += 1) {
        await sleep(500);
        const again = await usedSpace();
        if (turn > 1 && again === used) break;
        used = again;
      }
      return {
        status: kept ? 'ok' : 'fail',
        detail: `${others.length} listas em ${took} ms; a que ficou está ${kept ? 'inteira' : 'QUEBRADA'}; espaço: ${used === null ? '?' : megabytes(used)}`,
      };
    },
  },
];

export async function runData(
  signal: AbortSignal,
  onStart: Show,
  onResult: (result: Result) => void,
): Promise<void> {
  const library = await openLibrary();
  try {
    for (const [index, { id, label, run }] of TESTS.entries()) {
      const title = `Importação ${index + 1} de ${TESTS.length}: ${label}`;
      onStart(title);
      let outcome: Outcome;
      try {
        outcome = await run(library, signal, (text) => onStart(`${title}. ${text}`));
      } catch (error) {
        if (signal.aborted) throw new Cancelled();
        outcome = { status: 'fail', detail: toFailure(error).message };
      }
      if (signal.aborted) throw new Cancelled();
      onResult({ id, label, ...outcome });
    }
  } finally {
    library.close();
  }
}

/** Imports over and over, also after the user leaves the app. */
export async function interrupt(
  signal: AbortSignal,
  onStart: Show,
  onResult: (result: Result) => void,
): Promise<string> {
  const library = await openLibrary();
  let left = false;
  const onHide = () => {
    left = left || document.hidden;
  };
  document.addEventListener('visibilitychange', onHide);
  try {
    if (!(await intact(library, large.id, LARGE))) {
      onStart('Guardando a lista que precisa sobreviver...');
      await library.saveProfile(large);
      await library.importCatalog(large, { signal });
    }
    let end = 'a importação continuou em segundo plano';
    // Never idle while hidden: the TV must find an import to interrupt.
    while (!left || document.hidden) {
      if (signal.aborted) throw new Cancelled();
      try {
        await library.importCatalog(large, {
          signal,
          onProgress: (progress) => {
            localStorage.setItem(RUNNING_KEY, `${left ? 'fora' : 'dentro'}: ${describe(progress)}`);
            onStart(
              `Importando: ${describe(progress)}. AGORA aperte Home, abra outro app, espere 15 segundos, aperte Home e volte para Sintonia Diagnóstico.`,
            );
          },
        });
      } catch (error) {
        if (signal.aborted || !left) throw error;
        // Frozen by the TV, the app may find the connection closed.
        end = `a importação parou em segundo plano (${toFailure(error).code})`;
        while (document.hidden) await sleep(300);
      }
      localStorage.removeItem(RUNNING_KEY);
    }
    const kept = await intact(library, large.id, LARGE);
    const detail = `a TV não encerrou o app; ${end}; lista ${kept ? 'inteira' : 'PERDIDA'}`;
    onResult({ ...INTERRUPTION, status: kept ? 'ok' : 'fail', detail });
    return 'A TV manteve o app aberto. Isso também foi registrado. Fim dos testes da Fase 3.';
  } catch (error) {
    if (signal.aborted) throw new Cancelled();
    throw toFailure(error);
  } finally {
    localStorage.removeItem(RUNNING_KEY);
    document.removeEventListener('visibilitychange', onHide);
    library.close();
  }
}

/** After the TV ended the app during an import: is the saved list still there? */
export async function checkInterruption(): Promise<Result | null> {
  const running = localStorage.getItem(RUNNING_KEY);
  if (running === null) return null;
  localStorage.removeItem(RUNNING_KEY);
  try {
    const library = await openLibrary();
    try {
      const reader = await library.catalog(large.id);
      await reader?.items('channels', null, 0, 40);
      // Counted from the start of the page: this is a real cold opening.
      const opened = Math.round(performance.now());
      reader?.close();
      const [kept, left] = [await intact(library, large.id, LARGE), await library.recovered];
      const detail = `a TV encerrou o app durante uma importação (${running}); ao reabrir, a lista está ${kept ? 'inteira' : 'PERDIDA'}, primeira tela em ${opened} ms, ${left} importação incompleta apagada`;
      return { ...INTERRUPTION, status: kept ? 'ok' : 'fail', detail, data: { opened, left } };
    } finally {
      library.close();
    }
  } catch (error) {
    return { ...INTERRUPTION, status: 'fail', detail: toFailure(error).message };
  }
}
