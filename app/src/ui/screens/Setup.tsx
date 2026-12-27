import qrcode from 'qrcode-generator';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Language } from '../../platform/language';
import { Button } from '../components/Button';
import { Notice } from '../components/Notice';
import { Option } from '../components/Option';
import { Dialog } from '../components/Overlay';
import { TuningEye } from '../components/TuningEye';
import { useFormat } from '../format';
import { useBack, useNavigation } from '../navigation';

export function LanguageOptions({ onChosen }: { onChosen: () => void }) {
  const { t, i18n } = useTranslation();
  const choose = (language: Language) => void i18n.changeLanguage(language).then(onChosen);
  return (
    <div role="radiogroup" aria-label={t('settings.language')} data-focus-group="">
      {(['en', 'pt-BR'] as const).map((language) => (
        <Option
          key={language}
          title={t(`language.${language}`)}
          lang={language}
          checked={i18n.language === language}
          autoFocus={i18n.language === language}
          onClick={() => choose(language)}
        />
      ))}
    </div>
  );
}

export function LanguageScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  return (
    <main className="setup">
      <div className="setup__intro">
        <h1 className="setup__name">{t('app.name')}</h1>
        <p className="setup__lead">{t('app.tagline')}</p>
        <p className="setup__note">{t('mock.notice')}</p>
      </div>
      <div className="setup__choice">
        <h2 className="setup__title">{t('language.title')}</h2>
        <LanguageOptions onChosen={() => go({ screen: 'method' })} />
        <p className="setup__note">{t('language.detail')}</p>
      </div>
    </main>
  );
}

export function MethodScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  return (
    <main className="setup">
      <div className="setup__intro">
        <h1 className="setup__heading">{t('method.title')}</h1>
        <p className="setup__lead">{t('method.intro')}</p>
      </div>
      <div className="setup__choice">
        <Option
          icon="phone"
          opens
          title={t('method.computer')}
          detail={t('method.computerDetail')}
          focusId="computer"
          autoFocus
          onClick={() => go({ screen: 'pair' })}
        />
        <Option
          icon="remote"
          opens
          title={t('method.tv')}
          detail={t('method.tvDetail')}
          focusId="tv"
          onClick={() => go({ screen: 'profile', id: null })}
        />
      </div>
    </main>
  );
}

// Example values. In Phase 5 they come from the pairing service.
const ADDRESS = 'http://192.168.0.10:8321';
const PIN = '482 915';
const RECEIVED = {
  name: 'Sala',
  address: 'http://tv.example.com:8080',
  username: 'visitante',
  password: '••••••••',
};

function QrCode({ text, label }: { text: string; label: string }) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  const cells = Array.from({ length: size * size }, (_, index) => index)
    .filter((index) => code.isDark(Math.floor(index / size), index % size))
    .map((index) => `M${index % size} ${Math.floor(index / size)}h1v1h-1z`)
    .join('');
  return (
    <svg className="qr" viewBox={`-3 -3 ${size + 6} ${size + 6}`} role="img" aria-label={label}>
      <path d={cells} shapeRendering="crispEdges" />
    </svg>
  );
}

export function PairScreen() {
  const { t } = useTranslation();
  const { go, replace } = useNavigation();
  const [received, setReceived] = useState(false);
  return (
    <main className="pair">
      <h1 className="page__title">{t('pair.title')}</h1>
      <div className="pair__content">
        <QrCode text={ADDRESS} label={t('pair.qr')} />
        <ol className="pair__steps">
          <li>{t('pair.step1')}</li>
          <li>
            {t('pair.step2')}
            <strong className="pair__address">{ADDRESS.replace('http://', '')}</strong>
          </li>
          <li>
            {t('pair.step3')}
            <strong className="pair__pin">{PIN}</strong>
            <span className="pair__detail">{t('pair.expires')}</span>
          </li>
        </ol>
      </div>
      <div className="pair__footer">
        <TuningEye label={t('pair.waiting')} />
        <div className="actions">
          <Button autoFocus onClick={() => setReceived(true)}>
            {t('mock.simulate')}
          </Button>
          <Button icon="remote" onClick={() => replace({ screen: 'profile', id: null })}>
            {t('pair.useRemote')}
          </Button>
        </div>
      </div>
      <p className="setup__note">{t('mock.example')}</p>
      {received && (
        <Dialog title={t('pair.received')} onClose={() => setReceived(false)}>
          <dl className="facts">
            <dt>{t('profile.name')}</dt>
            <dd>{RECEIVED.name}</dd>
            <dt>{t('profile.kind')}</dt>
            <dd>{t('profiles.xtream')}</dd>
            <dt>{t('profile.server')}</dt>
            <dd>{RECEIVED.address}</dd>
            <dt>{t('profile.username')}</dt>
            <dd>{RECEIVED.username}</dd>
            <dt>{t('profile.password')}</dt>
            <dd>{RECEIVED.password}</dd>
          </dl>
          <Notice>{t('profile.insecure')}</Notice>
          <p className="dialog__text">{t('pair.receivedDetail')}</p>
          <div className="actions">
            <Button primary onClick={() => go({ screen: 'importing', list: 'sala' })}>
              {t('pair.confirm')}
            </Button>
            <Button onClick={() => setReceived(false)}>{t('pair.reject')}</Button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

const TOTALS = { channels: 8412, movies: 21903, series: 3120 };
const KINDS = ['channels', 'movies', 'series'] as const;
const IGNORED = 14;

export function ImportingScreen({ list }: { list: string }) {
  const { t } = useTranslation();
  const { openLists, restart } = useNavigation();
  const format = useFormat();
  const [step, setStep] = useState(0);
  const done = step >= 30;
  const finish = () => restart({ screen: 'home' });
  // The list is already saved: going back to the form would ask for it again.
  const cancel = () => openLists(list);
  useBack(done ? finish : cancel);
  useEffect(() => {
    if (done) return undefined;
    const timer = setTimeout(() => setStep(step + 1), 130);
    return () => clearTimeout(timer);
  }, [step, done]);
  // One kind after the other, ten steps each.
  const imported = (index: number) => Math.max(0, Math.min(1, step / 10 - index));

  return (
    <main className="importing">
      <h1 className="setup__heading">{t(done ? 'importing.done' : 'importing.title')}</h1>
      <div className="importing__counts">
        {KINDS.map((kind, index) => {
          const count = Math.round(TOTALS[kind] * imported(index));
          return (
            <p key={kind}>{t(`importing.${kind}`, { count, number: format.number(count) })}</p>
          );
        })}
      </div>
      {done ? (
        <>
          <p className="setup__note">
            {t('importing.ignored', { count: IGNORED, number: format.number(IGNORED) })}
          </p>
          <FocusedAction label={t('importing.start')} onClick={finish} />
        </>
      ) : (
        <>
          <TuningEye large label={t('importing.wait')} />
          <div className="actions">
            <Button onClick={cancel}>{t('common.cancel')}</Button>
          </div>
        </>
      )}
    </main>
  );
}

/** A button that only appears after the wait, and takes the focus then. */
function FocusedAction({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="actions" ref={(element) => element?.querySelector('button')?.focus()}>
      <Button primary onClick={onClick}>
        {label}
      </Button>
    </div>
  );
}
