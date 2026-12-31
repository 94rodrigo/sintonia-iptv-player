declare module 'virtual:polyfills';

interface ImportMeta {
  readonly env: {
    /** Of the app, from `app/.env.local`. Everything named here ends up in the package. */
    readonly VITE_OPENSUBTITLES_API_KEY?: string;
  };
}
