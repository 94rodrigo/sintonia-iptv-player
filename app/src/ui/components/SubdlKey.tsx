import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSubtitles, useSubtitlesState } from '../../state/SubtitlesContext';
import { problemOf, type SubtitleProblem } from '../../subtitles/provider';
import { focusNamed, focusNamedLate } from '../focus/spatial';
import { useBack, useFocusOnLateArrival, useNavigation } from '../navigation';
import { Button } from './Button';
import { Notice } from './Notice';
import { Dialog } from './Overlay';
import { TextField } from './TextField';
import { useProblemText } from './useProblemText';

const MIN_KEY = 8;

/** A key of the user, for the provider that only works with one. */
export function SubdlKey() {
  const { t } = useTranslation();
  const { go, back } = useNavigation();
  const subtitles = useSubtitles();
  const problemText = useProblemText();
  const { subdl } = useSubtitlesState();
  const [key, setKey] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [question, setQuestion] = useState<'remove' | 'leave' | null>(null);
  /** Most people paste it, so the field only comes when asked for. */
  const [isTyping, setTyping] = useState(false);
  const check = useRef<AbortController | null>(null);
  const [isMissing, setMissing] = useState(false);
  const [problem, setProblem] = useState<SubtitleProblem | null>(null);
  const isIn = subdl !== null && !subdl.isRejected;
  const wasIn = useRef(isIn);
  const wasAsking = useRef(false);
  useEffect(() => {
    const isAsking = question !== null;
    // Behind a question, the focus would be out of reach. All of them are about the key.
    if (wasIn.current !== isIn && !isAsking) {
      if (wasAsking.current) focusNamed('subdl');
      else focusNamedLate('subdl');
    }
    if (!isAsking) wasIn.current = isIn;
    wasAsking.current = isAsking;
  }, [isIn, question]);
  useEffect(() => {
    if (isTyping) focusNamed('subdl-key');
  }, [isTyping]);
  useEffect(() => () => check.current?.abort(), []);
  // The storage may open after the rest of the screen, which has this one first.
  useFocusOnLateArrival('size');
  useBack(() => setQuestion('leave'), !isIn && key !== '' && question === null);

  const save = async () => {
    if (isBusy) return;
    setProblem(null);
    const typed = key.trim();
    const isWhole = typed.length >= MIN_KEY && !/\s/.test(typed);
    setMissing(!isWhole);
    if (!isWhole) {
      focusNamed('subdl-key');
      return;
    }
    setBusy(true);
    try {
      check.current = new AbortController();
      await subtitles.saveSubdlKey(typed, check.current.signal);
      setKey('');
      setTyping(false);
      // Whoever was asked about leaving has nothing to lose any more.
      setQuestion(null);
    } catch (error) {
      const code = problemOf(error);
      if (code !== 'cancelled') setProblem(code);
    }
    setBusy(false);
  };
  const remove = async () => {
    setProblem(null);
    try {
      await subtitles.removeSubdlKey();
      setKey('');
      setTyping(false);
    } catch (error) {
      setProblem(problemOf(error));
    }
    setQuestion(null);
  };

  const notice = problem && problem !== 'credentials' && (
    <Notice>{problemText(problem, 'subdl')}</Notice>
  );
  const close = () => setQuestion(null);
  const dialog =
    question === 'remove' ? (
      <Dialog title={t('subtitles.subdl.removeTitle')} onClose={close}>
        <p className="dialog__text">{t('subtitles.subdl.removeDetail')}</p>
        <div className="actions">
          <Button primary onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void remove()}>{t('subtitles.subdl.remove')}</Button>
        </div>
      </Dialog>
    ) : question === 'leave' ? (
      <Dialog title={t('profile.leaveTitle')} onClose={close}>
        <p className="dialog__text">{t('profile.leaveDetail')}</p>
        <div className="actions">
          <Button primary onClick={close}>
            {t('profile.keepEditing')}
          </Button>
          <Button onClick={back}>{t('profile.leaveConfirm')}</Button>
        </div>
      </Dialog>
    ) : null;
  if (isIn) {
    const { ending, isUnsaved } = subdl;
    return (
      <>
        {isUnsaved ? (
          <Notice>{t('subtitles.subdl.unsaved', { ending })}</Notice>
        ) : (
          <p>{t('subtitles.subdl.saved', { ending })}</p>
        )}
        <p className="panel__note">{t('subtitles.subdl.privacy')}</p>
        {notice}
        <div className="actions">
          <Button focusId="subdl" onClick={() => setQuestion('remove')}>
            {t('subtitles.subdl.remove')}
          </Button>
        </div>
        {dialog}
      </>
    );
  }
  const wrong = problem === 'credentials' ? t('subtitles.subdl.wrong') : null;
  return (
    <>
      <p className="panel__note">{t('subtitles.subdl.detail')}</p>
      {subdl && <Notice>{t('subtitles.subdl.expired', { ending: subdl.ending })}</Notice>}
      <div className="actions">
        {/* A key is long, and a phone can paste it. */}
        <Button icon="phone" focusId="subdl" onClick={() => go({ screen: 'pair-key' })}>
          {t('subtitles.subdl.pair')}
        </Button>
        {!isTyping && (
          <Button focusId="subdl-type" onClick={() => setTyping(true)}>
            {t('subtitles.subdl.type')}
          </Button>
        )}
      </div>
      {/* Three of them do not fit in a line. */}
      {subdl && (
        <div className="actions">
          <Button focusId="subdl-leave" onClick={() => setQuestion('remove')}>
            {t('subtitles.subdl.remove')}
          </Button>
        </div>
      )}
      {isTyping && (
        <TextField
          label={t('subtitles.subdl.field')}
          value={key}
          onChange={(value) => {
            setKey(value);
            setMissing(false);
            setProblem(null);
          }}
          maxLength={256}
          focusId="subdl-key"
          error={isMissing ? t('subtitles.subdl.missing') : wrong}
        />
      )}
      {notice}
      {isTyping && (
        <div className="actions">
          <Button focusId="subdl-save" onClick={() => void save()}>
            {t(isBusy ? 'subtitles.subdl.checking' : 'common.save')}
          </Button>
        </div>
      )}
      {dialog}
    </>
  );
}
