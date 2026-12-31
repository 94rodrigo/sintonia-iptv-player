import { useTranslation } from 'react-i18next';
import { languageKey } from './languages';

/** What each one is called. Two in the same language are told apart by a number. */
export function useTrackNames(
  tracks: readonly { language: string; label: string }[],
  unnamed: 'player.audioTrack' | 'subtitles.ownTrack',
): string[] {
  const { t } = useTranslation();
  const names = tracks.map(({ language, label }, index) => {
    const key = languageKey(language) ?? languageKey(label);
    return key ? t(`languages.${key}`) : label || t(unnamed, { number: index + 1 });
  });
  return names.map((name, index) => {
    const isAlone = names.indexOf(name) === names.lastIndexOf(name);
    const place = names.slice(0, index + 1).filter((other) => other === name).length;
    return isAlone ? name : `${name} (${place})`;
  });
}
