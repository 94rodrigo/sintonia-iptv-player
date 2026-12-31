import { useTranslation } from 'react-i18next';
import { PROVIDER_NAMES, type ProviderId, type SubtitleProblem } from '../../subtitles/provider';

/** What went wrong with the subtitles, and with whom. */
export function useProblemText() {
  const { t } = useTranslation();
  return (code: SubtitleProblem, provider: ProviderId): string => {
    // One has accounts, and the other one has keys.
    const text = code === 'credentials' && provider === 'subdl' ? 'key' : code;
    return t(`subtitles.problems.${text}`, { provider: PROVIDER_NAMES[provider] });
  };
}
