/**
 * What is measured in the page, in the TV and in the rehearsal alike. Only
 * numbers leave it: no address, no name and no text of what is being watched.
 * It goes to the browser of the TV as it is written here, without a build, so
 * `?.` and `??` do not work.
 */
/* global window, document, performance, requestAnimationFrame, PerformanceObserver, MutationObserver */
function install() {
  if (window.sintoniaProbe) return;
  // Without a limit, the probe itself would be the leak.
  const MAX = 600;
  /** A key asked for what comes next, if it was this close. */
  const NEAR = 1500;
  /** A key that took longer than this needs an explanation. */
  const SLOW = 1000;
  /** Longer than this, it was not one opening. */
  const TOO_LONG = 60000;
  const keys = [];
  /** The ones pressed while the list, or its guide, was being updated. */
  const busyKeys = [];
  const updating = () =>
    ['catalog', 'guide'].find(
      (task) => performance.getEntriesByName(`sintonia:${task}`).length > 0,
    );
  /** Where a slow key waited, and whether the TV may have covered the app. */
  let slow = [];
  let blurs = 0;
  let pictures = { channel: [], title: [], preview: [], returns: 0 };
  /** Of each change of channel: until the address, its first data and the picture. */
  let steps = [];
  let loadAt = 0;
  let dataAt = 0;
  let loads = 0;
  let long = { count: 0, worst: 0 };
  let failures = 0;
  let lastKey = 0;
  let asked = null;
  let away = 0;
  let wasWatching = document.querySelector('[data-watching]') !== null;
  const add = (list, value) => {
    if (list.length < MAX) list.push(Math.round(value));
  };
  const keyIsNear = () => lastKey > 0 && performance.now() - lastKey < NEAR;
  document.addEventListener(
    'keydown',
    (event) => {
      lastKey = performance.now();
      if (event.repeat) return;
      const wait = lastKey - event.timeStamp;
      const at = wait >= 0 && wait < TOO_LONG ? event.timeStamp : lastKey;
      const before = away;
      const blursBefore = blurs;
      const handledAt = lastKey;
      // Only whether it is Back: the others may be part of a password.
      const isBack = event.keyCode === 461;
      const list = updating() ? busyKeys : keys;
      // After the frame that shows what the key did.
      requestAnimationFrame(() =>
        setTimeout(() => {
          // The page stops while another app is in front.
          if (away !== before) return;
          const took = performance.now() - at;
          add(list, took);
          if (took > SLOW && slow.length < MAX) {
            slow.push({
              queued: Math.round(handledAt - at),
              drawing: Math.round(took - (handledAt - at)),
              isBack,
              lostFocus: blurs > blursBefore || !document.hasFocus(),
            });
          }
          // The screen of the player opened, and the address may take long.
          const isWatching = document.querySelector('[data-watching]') !== null;
          const video = document.querySelector('video');
          const isOn = video !== null && video.classList.contains('video--on');
          if (isWatching && !wasWatching && !isOn) asked = { at, byKey: true };
          wasWatching = isWatching;
        }),
      );
    },
    true,
  );
  window.addEventListener('blur', () => {
    blurs += 1;
  });
  document.addEventListener('visibilitychange', () => {
    away += 1;
    asked = null;
  });
  document.addEventListener(
    'loadstart',
    () => {
      loadAt = performance.now();
      dataAt = 0;
      loads += 1;
      if (keyIsNear()) asked = { at: lastKey, byKey: true };
      // The app tries a refused address again: it is still the same opening.
      else if (!asked) asked = { at: performance.now(), byKey: false };
    },
    true,
  );
  document.addEventListener(
    'loadedmetadata',
    () => {
      dataAt = performance.now();
    },
    true,
  );
  const onPicture = () => {
    const took = asked ? performance.now() - asked.at : TOO_LONG;
    const watching = document.querySelector('[data-watching]');
    if (asked && !asked.byKey) pictures.returns += 1;
    else if (took < TOO_LONG) {
      const kind = watching ? watching.getAttribute('data-watching') : 'preview';
      add(pictures[kind], took);
      // A refused address opens again, and the parts would not be of one try.
      const isOnce = loads === 1 && loadAt >= asked.at && dataAt >= loadAt;
      if (kind === 'channel' && isOnce && steps.length < MAX) {
        const times = [loadAt - asked.at, dataAt - loadAt, performance.now() - dataAt];
        steps.push(times.map(Math.round));
      }
    }
    loads = 0;
    asked = null;
  };
  // The TV says `playing` seconds before there is a picture. The app marks the
  // element only when the video moves.
  new MutationObserver((changes) => {
    for (const { target, oldValue } of changes) {
      if (!(target instanceof window.HTMLVideoElement)) continue;
      const was = /video--on/.test(oldValue);
      const is = target.classList.contains('video--on');
      if (is && !was) onPicture();
      if (was && !is) asked = { at: keyIsNear() ? lastKey : performance.now(), byKey: keyIsNear() };
    }
  }).observe(document.documentElement, {
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
    attributeOldValue: true,
  });
  document.addEventListener(
    'error',
    ({ target }) => {
      if (target instanceof window.HTMLVideoElement) failures += 1;
    },
    true,
  );
  try {
    new PerformanceObserver((entries) => {
      for (const { duration } of entries.getEntries()) {
        long.count += 1;
        long.worst = Math.max(long.worst, Math.round(duration));
      }
    }).observe({ entryTypes: ['longtask'] });
  } catch {
    // Without it, the times of the keys still tell.
  }
  window.sintoniaProbe = () => {
    const video = document.querySelector('video');
    const quality = video && video.getVideoPlaybackQuality && video.getVideoPlaybackQuality();
    const taken = {
      keys: keys.splice(0),
      busyKeys: busyKeys.splice(0),
      slow,
      updating: updating() || null,
      pictures,
      steps,
      long,
      failures,
      isHidden: document.hidden,
      isPlaying: Boolean(video && !video.paused && video.readyState > 2),
      dropped: quality ? quality.droppedVideoFrames : null,
      images: document.images.length,
    };
    long = { count: 0, worst: 0 };
    failures = 0;
    steps = [];
    slow = [];
    pictures = { channel: [], title: [], preview: [], returns: 0 };
    return taken;
  };
}

/** True when it was installed. */
export const PROBE = `(${install})(); typeof window.sintoniaProbe === 'function'`;

/** Milliseconds from the start of the page to the first screen that can be used. */
export const OPENING = `(() => {
  const [mark] = performance.getEntriesByName('sintonia:ready');
  return mark ? Math.round(mark.startTime) : null;
})()`;

const METRICS = {
  JSHeapUsedSize: 'heap',
  Nodes: 'nodes',
  JSEventListeners: 'listeners',
  Documents: 'documents',
};

/** Memory and size of the page. `collect` first throws away what nobody uses. */
export async function sizeOf(tab, collect = true) {
  if (collect) await tab.send('HeapProfiler.collectGarbage');
  const { metrics } = await tab.send('Performance.getMetrics');
  return Object.fromEntries(
    metrics
      .filter(({ name }) => name in METRICS)
      .map(({ name, value }) => [
        METRICS[name],
        name === 'JSHeapUsedSize' ? Number((value / 1024 ** 2).toFixed(1)) : value,
      ]),
  );
}

/**
 * MB of the whole process of the app, from a line that the monitor of LG prints:
 * process, app, screen, processor, share of the memory and KB.
 */
export function processMemory(line, id) {
  const columns = line.trim().split(/\s+/);
  if (columns[1] !== id) return null;
  const size = Number(columns.at(-1));
  return size > 0 ? Math.round(size / 1024) : null;
}

/** From the start, after the first readings, through the middle, to the end. */
export function trend(values, skip = 0) {
  const kept = values.length > skip + 2 ? values.slice(skip) : values;
  if (kept.length < 2) return 'poucas leituras';
  const middle = kept[Math.floor((kept.length - 1) / 2)];
  return `${kept[0]} no começo, ${middle} na metade, ${kept.at(-1)} no fim, pior ${Math.max(...kept)}`;
}

/** Half of the times, nine in ten, and the worst. */
export function summary(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (part) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
  return sorted.length === 0
    ? 'nenhum'
    : `${at(0.5)} ms na metade, ${at(0.9)} ms em 9 de 10, pior ${at(1)} ms (${sorted.length} vezes)`;
}

/** A line for each of the slowest keys, to tell a frozen screen from a covered one. */
export function slowKeys(slow) {
  return [...slow]
    .sort((a, b) => b.queued + b.drawing - (a.queued + a.drawing))
    .slice(0, 5)
    .map(
      ({ queued, drawing, isBack, lostFocus }) =>
        `  Tecla lenta${isBack ? ' (Voltar)' : ''}: ${queued} ms na fila, ${drawing} ms até desenhar${lostFocus ? ', e o app perdeu o foco' : ''}`,
    );
}
