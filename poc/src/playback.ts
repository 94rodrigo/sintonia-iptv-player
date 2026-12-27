import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { requestLuna, subscribeLuna, type LunaReply } from '../../app/src/platform/luna';
import { Cancelled, errorText, SERVER, SERVICE, sleep } from './report';

const START_TIMEOUT_MS = 20_000;
// The rehearsal on the computer watches each video for less time.
const WATCH_MS = Number(new URLSearchParams(window.location.search).get('watch')) || 4000;

type Engine = 'native' | 'mpegts' | 'hls';

export interface PlaybackTest {
  id: string;
  label: string;
  route: string;
  type: string;
  engine?: Engine;
  /** Goes through the TV service, which adds the User-Agent. */
  proxy?: boolean;
  /** Second to jump to after it starts. */
  seek?: number;
  /** Shows a native WebVTT track. */
  subtitles?: boolean;
  /** Has two audio tracks and an embedded subtitle. */
  tracks?: boolean;
  /** This one is meant to fail: it shows that the server really refuses. */
  expectFailure?: boolean;
}

export interface Measurement {
  started: boolean;
  /** The app was hidden meanwhile, so the measurement does not count. */
  interrupted: boolean;
  detail: string;
  data: Record<string, unknown>;
}

interface AudioTrackList {
  length: number;
  [index: number]: { enabled: boolean; language: string; label: string };
}

export type VideoElement = HTMLVideoElement & { audioTracks?: AudioTrackList };

const HLS = 'application/vnd.apple.mpegurl';
const TS = 'video/mp2t';
const MKV = 'video/x-matroska';

export const PLAYBACK_TESTS: PlaybackTest[] = [
  { id: 'hls-vod', label: 'HLS gravado', route: '/hls/index.m3u8', type: HLS },
  { id: 'hls-live', label: 'HLS ao vivo', route: '/hls/live.m3u8', type: HLS },
  {
    id: 'hls-redirect',
    label: 'HLS com redirecionamento',
    route: '/redirect/redirect/hls/live.m3u8',
    type: HLS,
  },
  {
    id: 'mp4',
    label: 'MP4 (H.264 e AAC)',
    route: '/avc.mp4',
    type: 'video/mp4',
    seek: 20,
    subtitles: true,
  },
  {
    id: 'mkv-ac3',
    tracks: true,
    label: 'MKV (H.264 e Dolby Digital)',
    route: '/avc-ac3.mkv',
    type: MKV,
    seek: 20,
  },
  { id: 'mkv-dts', label: 'MKV (H.264 e DTS)', route: '/avc-dts.mkv', type: MKV },
  { id: 'mkv-hevc', label: 'MKV (HEVC e Dolby Digital Plus)', route: '/hevc-eac3.mkv', type: MKV },
  { id: 'ts-native', label: 'TS ao vivo, player da TV', route: '/live/demo/demo/1.ts', type: TS },
  {
    id: 'ts-mpegts',
    label: 'TS ao vivo, mpegts.js',
    route: '/live/demo/demo/1.ts',
    type: TS,
    engine: 'mpegts',
  },
  {
    id: 'hls-hlsjs',
    label: 'HLS ao vivo, hls.js',
    route: '/hls/live.m3u8',
    type: HLS,
    engine: 'hls',
  },
  {
    id: 'ua-direct',
    label: 'User-Agent exigido, direto',
    route: '/ua/hls/live.m3u8',
    type: HLS,
    expectFailure: true,
  },
  {
    id: 'ua-hls',
    label: 'User-Agent exigido, HLS pelo serviço',
    route: '/ua/hls/live.m3u8',
    type: HLS,
    proxy: true,
  },
  {
    id: 'ua-hls-vod',
    label: 'User-Agent exigido, HLS gravado pelo serviço',
    route: '/ua/hls/index.m3u8',
    type: HLS,
    proxy: true,
  },
  {
    id: 'ua-ts',
    label: 'User-Agent exigido, TS pelo serviço',
    route: '/ua/live/demo/demo/1.ts',
    type: TS,
    proxy: true,
  },
  {
    id: 'ua-ts-mpegts',
    label: 'User-Agent exigido, TS com mpegts.js',
    route: '/ua/live/demo/demo/1.ts',
    type: TS,
    engine: 'mpegts',
    proxy: true,
  },
];

const VTT = `WEBVTT\n\n00:00.000 --> 01:00.000\nWebVTT da TV: ação, coração\n`;

/** Starts the service's proxy. It stops when the returned function is called. */
function openProxy(): Promise<{ prefix: string; close: () => void }> {
  return new Promise((resolve, reject) => {
    const parameters = { subscribe: true, userAgent: 'SintoniaTest/1.0' };
    let close: () => void = () => undefined;
    const timer = setTimeout(() => {
      close();
      reject(new Error('o serviço não respondeu'));
    }, 10_000);
    const onReply = (reply: LunaReply) => {
      clearTimeout(timer);
      if (reply.returnValue === false) reject(new Error(reply.errorText));
      // The first reply can arrive before subscribeLuna returns.
      else resolve({ prefix: String(reply['prefix']), close: () => close() });
    };
    close = subscribeLuna(`${SERVICE}/proxy`, parameters, onReply);
  });
}

type Log = (event: string) => void;

/** Loads the video. A fatal error of a library arrives through onFatal. */
function attach(
  video: HTMLVideoElement,
  test: PlaybackTest,
  url: string,
  declareType: boolean,
  log: Log,
  onFatal: () => void,
): () => void {
  if (test.engine === 'mpegts') {
    log(`mpegts.js supported: ${mpegts.isSupported()}`);
    const player = mpegts.createPlayer({ type: 'mpegts', isLive: true, url });
    player.on(mpegts.Events.ERROR, (type: string, detail: string) => {
      log(`mpegts.js ${type} ${detail}`);
      onFatal();
    });
    player.attachMediaElement(video);
    player.load();
    return () => player.destroy();
  }
  if (test.engine === 'hls') {
    log(`hls.js supported: ${Hls.isSupported()}`);
    const player = new Hls({ enableWorker: false });
    player.on(Hls.Events.ERROR, (_event, { type, details, fatal }) => {
      log(`hls.js ${type} ${details}${fatal ? ' fatal' : ''}`);
      if (fatal) onFatal();
    });
    player.loadSource(url);
    player.attachMedia(video);
    return () => player.destroy();
  }
  if (declareType) {
    const source = document.createElement('source');
    source.src = url;
    source.type = test.type;
    video.appendChild(source);
  } else {
    video.src = url;
  }
  video.load();
  return () => undefined;
}

/** Frees the decoder. Removing the element alone is not enough on webOS. */
export function releaseVideo(video: HTMLVideoElement) {
  video.pause();
  while (video.firstChild) video.removeChild(video.firstChild);
  video.removeAttribute('src');
  video.load();
}

async function waitFor(
  condition: () => boolean,
  timeout: number,
  signal: AbortSignal,
): Promise<number | null> {
  const started = performance.now();
  while (performance.now() - started < timeout) {
    if (signal.aborted) throw new Cancelled();
    if (condition()) return Math.round(performance.now() - started);
    await sleep(50);
  }
  return null;
}

const isMoving = (video: HTMLVideoElement) =>
  video.currentTime > 0.2 && !video.paused && video.readyState >= 2;

function addSubtitles(video: HTMLVideoElement, log: Log) {
  const track = document.createElement('track');
  track.src = URL.createObjectURL(new Blob([VTT], { type: 'text/vtt' }));
  track.kind = 'subtitles';
  track.default = true;
  track.addEventListener('load', () => log('track loaded'));
  track.addEventListener('error', () => log('track error'));
  video.appendChild(track);
}

/** Plays one test. onPlaying runs while the video is still on the screen. */
export async function measurePlayback(
  video: VideoElement,
  test: PlaybackTest,
  signal: AbortSignal,
  onPlaying: () => Promise<Record<string, unknown>>,
): Promise<Measurement> {
  const opened = performance.now();
  const events: string[] = [];
  const log: Log = (event) => {
    if (events.length < 100) events.push(`${Math.round(performance.now() - opened)} ${event}`);
  };
  const names = ['loadedmetadata', 'playing', 'waiting', 'stalled', 'ended'];
  const onEvent = (event: Event) => log(event.type);
  let failed = false;
  const onError = (event: Event) => {
    // A refused subtitle must not fail the video.
    if (event.target instanceof HTMLTrackElement) return;
    failed = true;
    log(`error ${video.error?.code ?? 'source'} ${video.error?.message ?? ''}`);
  };
  let interrupted: boolean = document.hidden;
  const onVisibility = () => {
    interrupted = true;
  };
  let proxy: { prefix: string; close: () => void } | null = null;
  let detach: () => void = () => undefined;

  names.forEach((name) => video.addEventListener(name, onEvent));
  // Errors of <source> do not bubble, so this listens on the way down.
  video.addEventListener('error', onError, true);
  document.addEventListener('visibilitychange', onVisibility);
  try {
    let url = SERVER + test.route;
    if (test.proxy) {
      proxy = await openProxy();
      url = proxy.prefix + encodeURIComponent(url);
    }

    // With a declared type, the TV may refuse a file that it would play.
    const attempts = test.engine ? [false] : [true, false];
    let startMs: number | null = null;
    let declaredType = false;
    const states: number[] = [];
    for (const declareType of attempts) {
      failed = false;
      if (test.subtitles) addSubtitles(video, log);
      detach = attach(video, test, url, declareType, log, () => (failed = true));
      video.play().catch((error: unknown) => log(errorText(error)));
      const waited = await waitFor(() => failed || isMoving(video), START_TIMEOUT_MS, signal);
      if (waited !== null && !failed) {
        startMs = waited;
        declaredType = declareType;
        break;
      }
      states.push(video.networkState);
      detach();
      detach = () => undefined;
      releaseVideo(video);
      await sleep(500);
    }

    const { audioTracks } = video;
    const data: Record<string, unknown> = { startMs, declaredType, networkStates: states, events };
    if (startMs === null) {
      const detail = failed ? 'recusado pelo player' : `sem imagem em ${START_TIMEOUT_MS / 1000} s`;
      return { started: false, interrupted, detail, data };
    }

    await waitFor(() => false, WATCH_MS, signal);
    let seekMs: number | null = null;
    if (test.seek) {
      const target = test.seek;
      video.currentTime = target;
      const arrived = () => !video.seeking && video.currentTime > target + 0.2;
      seekMs = await waitFor(arrived, 15_000, signal);
    }
    Object.assign(data, {
      seekMs,
      position: Math.round(video.currentTime * 10) / 10,
      size: [video.videoWidth, video.videoHeight],
      duration: Number.isFinite(video.duration)
        ? Math.round(video.duration)
        : String(video.duration),
      audioTracks: audioTracks
        ? Array.from({ length: audioTracks.length }, (_, index) => {
            const track = audioTracks[index];
            return { language: track?.language, label: track?.label, enabled: track?.enabled };
          })
        : null,
      textTracks: Array.from(video.textTracks, ({ kind, language, label, cues }) => ({
        kind,
        language,
        label,
        cues: cues?.length ?? null,
      })),
    });
    const seekText = seekMs === null ? 'salto falhou' : `salto em ${(seekMs / 1000).toFixed(1)} s`;
    const parts = [
      `começou em ${(startMs / 1000).toFixed(1)} s`,
      test.engine || declaredType ? '' : 'só sem declarar o tipo',
      test.seek ? seekText : '',
      audioTracks ? `${audioTracks.length} áudio(s)` : '',
      `${video.textTracks.length} legenda(s)`,
    ];
    Object.assign(data, await onPlaying());
    return { started: true, interrupted, detail: parts.filter(Boolean).join(', '), data };
  } catch (error) {
    if (error instanceof Cancelled) throw error;
    return { started: false, interrupted, detail: errorText(error), data: { events } };
  } finally {
    names.forEach((name) => video.removeEventListener(name, onEvent));
    video.removeEventListener('error', onError, true);
    document.removeEventListener('visibilitychange', onVisibility);
    detach();
    releaseVideo(video);
    proxy?.close();
    // Gives the TV time to free the decoder before the next one.
    await sleep(500);
  }
}

export interface Suspension {
  hiddenMs: number;
  resumeMs: number | null;
  service: boolean;
}

/** Plays live HLS and measures how it comes back after the app is hidden. */
export function watchSuspension(
  video: HTMLVideoElement,
  signal: AbortSignal,
  onHide: () => void,
  onReturn: () => void,
) {
  const test: PlaybackTest = { id: '', label: '', route: '/hls/live.m3u8', type: HLS };
  const opened = Date.now();
  const events: string[] = [];
  const log: Log = (event) => events.push(`${Date.now() - opened} ${event}`);
  const names = ['blur', 'focus', 'webOSRelaunch'];
  const onEvent = (event: Event) => log(event.type);
  let hiddenAt: number | null = null;
  let measured: Suspension | null = null;

  const play = () => {
    attach(video, test, SERVER + test.route, false, log, () => undefined);
    video.play().catch((error: unknown) => log(errorText(error)));
  };
  const measureReturn = async (hiddenMs: number) => {
    const resumeMs = await waitFor(() => isMoving(video), START_TIMEOUT_MS, signal);
    const service = await requestLuna(`${SERVICE}/diagnostics`).then(
      () => true,
      () => false,
    );
    measured = { hiddenMs, resumeMs, service };
  };
  const onVisibility = () => {
    log(document.hidden ? 'hidden' : 'visible');
    if (document.hidden) {
      hiddenAt = Date.now();
      onHide();
      releaseVideo(video);
    } else if (hiddenAt !== null) {
      onReturn();
      play();
      measureReturn(Date.now() - hiddenAt).catch(() => undefined);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  names.forEach((name) => [window, document].forEach((on) => on.addEventListener(name, onEvent)));
  play();
  return {
    events,
    hasLeft: () => hiddenAt !== null,
    result: () => measured,
    stop: () => {
      document.removeEventListener('visibilitychange', onVisibility);
      names.forEach((name) =>
        [window, document].forEach((on) => on.removeEventListener(name, onEvent)),
      );
      releaseVideo(video);
    },
  };
}
