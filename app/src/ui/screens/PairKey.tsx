import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSubtitles } from '../../state/SubtitlesContext';
import { problemOf, type SubtitleProblem } from '../../subtitles/provider';
import { Button } from '../components/Button';
import { Notice } from '../components/Notice';
import { Dialog } from '../components/Overlay';
import { PairPage, useSetup } from '../components/PairPage';
import { useProblemText } from '../components/useProblemText';
import { useIsShown, useNavigation } from '../navigation';

/** Brings the key of SubDL from a phone or computer, where it can be pasted. */
export function PairKeyScreen() {
  const { t } = useTranslation();
  const { back } = useNavigation();
  const isShown = useIsShown();
  const subtitles = useSubtitles();
  const problemText = useProblemText();
  const pairing = useSetup('key');
  const { key } = pairing.setup;
  /** The key that SubDL is being asked about. Another one may come meanwhile. */
  const [checking, setChecking] = useState<string | null>(null);
  const check = useRef<{ key: string; controller: AbortController } | null>(null);
  const isBusy = key !== null && checking === key;
  const latest = useRef(key);
  useEffect(() => {
    latest.current = key;
  });
  /** What went wrong, and with which key, to say it only of that one. */
  const [failed, setFailed] = useState<{ key: string; code: SubtitleProblem } | null>(null);
  const problem = failed?.key === key ? failed?.code : undefined;
  /** Asking again with the same one is no use. */
  const isWrong = problem === 'credentials';

  const keep = async () => {
    if (key === null || check.current?.key === key) return;
    const mine = { key, controller: new AbortController() };
    check.current = mine;
    setChecking(key);
    setFailed(null);
    const isSameDevice = pairing.prepare();
    try {
      await subtitles.saveSubdlKey(key, mine.controller.signal);
      // Tells the device that all went well. Another one may have sent another key.
      if (isSameDevice()) await pairing.accept();
      const isLast = latest.current === null || latest.current === key;
      if (isLast && isShown()) back();
    } catch (error) {
      const code = problemOf(error);
      if (code !== 'cancelled') setFailed({ key, code });
    }
    if (check.current === mine) {
      check.current = null;
      setChecking(null);
    }
  };
  const discard = () => {
    check.current?.controller.abort();
    check.current = null;
    setChecking(null);
    pairing.discard();
  };

  return (
    <PairPage
      pairing={pairing}
      title={t('subtitles.subdl.pairTitle')}
      connectedDetail={t('subtitles.subdl.connected')}
      discardedDetail={t('subtitles.subdl.discarded')}
      waiting={t('subtitles.subdl.waiting')}
      anotherDetail={t('subtitles.subdl.another')}
      leave={
        <Button focusId="leave" onClick={back}>
          {t('common.cancel')}
        </Button>
      }
      question={
        key !== null && (
          <Dialog
            title={t(isWrong ? 'subtitles.subdl.rejected' : 'subtitles.subdl.received')}
            onClose={discard}
          >
            {/* Others may be looking at the TV. */}
            <p className="dialog__text">
              {t(isWrong ? 'subtitles.subdl.rejectedDetail' : 'subtitles.subdl.ending', {
                ending: key.slice(-4),
              })}
            </p>
            {problem && !isWrong && <Notice>{problemText(problem, 'subdl')}</Notice>}
            <div className="actions">
              <Button primary onClick={isWrong ? discard : () => void keep()}>
                {t(
                  isWrong
                    ? 'subtitles.subdl.sendAnother'
                    : isBusy
                      ? 'subtitles.subdl.checking'
                      : 'common.save',
                )}
              </Button>
              {!isWrong && <Button onClick={discard}>{t('pair.reject')}</Button>}
            </div>
          </Dialog>
        )
      }
    />
  );
}
