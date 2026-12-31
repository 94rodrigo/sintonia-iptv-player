const PATHS = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  live: 'M3 7h18v12H3zM8 3l4 4 4-4',
  movies: 'M3 5h18v14H3zM8 5v14M16 5v14M3 12h18',
  series: 'M3 8h14v12H3zM7 4h14v12',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 21 21',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  star: 'm12 3.5 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-3-5.3 3 1.1-6L3.4 9.8l6-.8z',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14M16 5v14',
  restart: 'M5 12a7 7 0 1 0 2.5-5.4M5 4v4h4',
  subtitles: 'M3 5h18v14H3zM6 12h5M14 12h4M6 15.5h8M17 15.5h1',
  audio: 'M4 9.5h4l5-4v13l-5-4H4zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
  phone: 'M7 2.5h10v19H7zM11 18.5h2',
  remote: 'M9 2.5h6v19H9zM12 6.5v.1M12 11v.1M12 14v.1',
  check: 'm4.5 12.5 5 5 10-11',
  warning: 'M12 4 2.5 20h19zM12 10v5M12 17.5v.1',
  list: 'M4 6h16M4 12h16M4 18h16',
  user: 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 20.5c1-4 4-5.5 8-5.5s7 1.5 8 5.5',
  globe: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  remove: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM8 12h8',
  refresh: 'M19 12a7 7 0 1 1-2-5M19 3v4h-4',
  left: 'm14 6-6 6 6 6',
  right: 'm10 6 6 6-6 6',
  up: 'm6 14 6-6 6 6',
  down: 'm6 10 6 6 6-6',
} as const;

export type IconName = keyof typeof PATHS;

/** Decorative: the text beside it carries the meaning. */
export function Icon({ name, filled = false }: { name: IconName; filled?: boolean }) {
  return (
    <svg className={filled ? 'icon icon--filled' : 'icon'} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
