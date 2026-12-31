import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSubtitles, useSubtitlesState } from '../../state/SubtitlesContext';
import { problemOf, SUBTITLE_LANGUAGES, type SubtitleProblem } from '../../subtitles/provider';
import { Button } from '../components/Button';
import { Notice } from '../components/Notice';
import { Choice } from '../components/Option';
import { Dialog } from '../components/Overlay';
import { QuotaNote } from '../components/SubtitlePanel';
import { SubtitleLook, SubtitleText } from '../components/Subtitles';
import { TextField } from '../components/TextField';
import { SubdlKey } from '../components/SubdlKey';
import { useProblemText } from '../components/useProblemText';
import { alignTop, focusNamed, focusNamedLate } from '../focus/spatial';

/** An account of the user. The key of the app is never asked for: the provider forbids it. */
function Account() {
  const { t } = useTranslation();
  const subtitles = useSubtitles();
  const problemText = useProblemText();
  const { account } = useSubtitlesState();
  const [username, setUsername] = useState(account?.username ?? '');
  const [password, setPassword] = useState('');
  const [isVisible, setVisible] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [isLeaving, setLeaving] = useState(false);
  const [hasTried, setTried] = useState(false);
  const [problem, setProblem] = useState<SubtitleProblem | null>(
    account?.isRejected ? 'credentials' : null,
  );
  const isIn = account !== null && !account.isRejected;
  const wasIn = useRef(isIn);
  useEffect(() => {
    if (wasIn.current !== isIn) {
      focusNamedLate('account');
      // The field that had the focus is gone, and left the text above it in half.
      const item = document.activeElement?.closest('[data-focus-id="account"]');
      const section = item?.closest('.account');
      if (section) alignTop(section);
    }
    wasIn.current = isIn;
  }, [isIn]);

  const isMissing = { username: username.trim() === '', password: password === '' };
  const enter = async () => {
    if (isBusy) return;
    setProblem(null);
    setTried(true);
    if (isMissing.username || isMissing.password) {
      focusNamed(isMissing.username ? 'username' : 'password');
      return;
    }
    setBusy(true);
    try {
      await subtitles.signIn(username.trim(), password);
      setPassword('');
      setVisible(false);
      setTried(false);
    } catch (error) {
      setProblem(problemOf(error));
    }
    setBusy(false);
  };
  const leave = async () => {
    try {
      await subtitles.signOut();
      setUsername('');
      setProblem(null);
      setTried(false);
    } catch (error) {
      setProblem(problemOf(error));
    }
    setLeaving(false);
  };

  // What is not about the account itself is not the fault of a field.
  const notice = problem && problem !== 'credentials' && (
    <Notice>{problemText(problem, 'opensubtitles')}</Notice>
  );
  const question = isLeaving && (
    <Dialog title={t('subtitles.signOutTitle')} onClose={() => setLeaving(false)}>
      <p className="dialog__text">{t('subtitles.signOutDetail')}</p>
      <div className="actions">
        <Button primary onClick={() => setLeaving(false)}>
          {t('common.cancel')}
        </Button>
        <Button onClick={() => void leave()}>{t('subtitles.signOut')}</Button>
      </div>
    </Dialog>
  );
  if (isIn) {
    return (
      <>
        <p>{t('subtitles.signedIn', { username: account.username })}</p>
        <QuotaNote />
        {notice}
        <div className="actions">
          <Button focusId="account" onClick={() => setLeaving(true)}>
            {t('subtitles.signOut')}
          </Button>
        </div>
        {question}
      </>
    );
  }
  const wrong = problem === 'credentials' ? t('subtitles.wrongAccount') : null;
  return (
    <>
      <p className="panel__note">{t('subtitles.accountDetail')}</p>
      <TextField
        label={t('profile.username')}
        value={username}
        onChange={setUsername}
        maxLength={100}
        focusId="username"
        error={hasTried && isMissing.username ? t('subtitles.missingUsername') : null}
      />
      <TextField
        label={t('profile.password')}
        type={isVisible ? 'text' : 'password'}
        value={password}
        onChange={setPassword}
        maxLength={100}
        focusId="password"
        error={hasTried && isMissing.password ? t('subtitles.missingPassword') : wrong}
      />
      {notice}
      <div className="actions">
        <Button primary focusId="account" onClick={() => void enter()}>
          {t(isBusy ? 'subtitles.signingIn' : 'subtitles.signIn')}
        </Button>
        <Button focusId="reveal" onClick={() => setVisible(!isVisible)}>
          {t(isVisible ? 'profile.hide.password' : 'profile.show.password')}
        </Button>
        {account && (
          <Button focusId="leave" onClick={() => setLeaving(true)}>
            {t('subtitles.signOut')}
          </Button>
        )}
      </div>
      {question}
    </>
  );
}

export function SubtitlesScreen() {
  const { t } = useTranslation();
  const subtitles = useSubtitles();
  const { language, provider, openSubtitles } = useSubtitlesState();
  return (
    <main className="sheet">
      <h1 className="page__title">{t('player.subtitles')}</h1>
      <div className="sheet__list sheet__list--form" data-scroll="y">
        <section data-scroll-section="">
          <div className="look" aria-label={t('subtitles.sample')} role="img">
            <SubtitleText lines={[t('subtitles.preview')]} />
          </div>
          <SubtitleLook />
        </section>
        <section data-scroll-section="">
          <h2 className="settings__heading">{t('subtitles.searchTitle')}</h2>
          <Choice
            title={t('subtitles.language')}
            options={SUBTITLE_LANGUAGES}
            value={language}
            labelOf={(option) => t(`subtitles.languages.${option}`)}
            focusId="language"
            onChange={(option) => subtitles.setLanguage(option)}
          />
          {openSubtitles === 'ready' && <p className="settings__about">{t('subtitles.privacy')}</p>}
          {provider === null && <Notice>{t('subtitles.noProvider')}</Notice>}
          {openSubtitles === 'refused' && <Notice>{t('subtitles.problems.refused')}</Notice>}
        </section>
        {openSubtitles === 'ready' && (
          <section className="account">
            <h2 className="settings__heading">{t('subtitles.account')}</h2>
            <Account />
            <p className="settings__about">{t('subtitles.credit')}</p>
          </section>
        )}
        {provider !== undefined && (
          <section className="account" data-scroll-section="">
            <h2 className="settings__heading">{t('subtitles.subdl.title')}</h2>
            <SubdlKey />
          </section>
        )}
      </div>
    </main>
  );
}
