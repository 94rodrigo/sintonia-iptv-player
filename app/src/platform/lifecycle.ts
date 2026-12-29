/**
 * The app left the front or came back to it. The TV may end a hidden app at
 * any moment, without another warning. Opening it again from the launcher
 * (`webOSRelaunch`) also passes through here, because the TV shows it by itself.
 */
export function onVisibility(handler: (visible: boolean) => void): () => void {
  const listener = () => handler(!document.hidden);
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/** The language of the TV changed while the app was open. */
export function onLocaleChange(handler: (language: string) => void): () => void {
  const listener = () => handler(navigator.language);
  document.addEventListener('webOSLocaleChange', listener);
  return () => document.removeEventListener('webOSLocaleChange', listener);
}
