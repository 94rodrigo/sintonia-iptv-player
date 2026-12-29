import qrcode from 'qrcode-generator';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { Dialog } from '../../components/Overlay';
import { TuningEye } from '../../components/TuningEye';
import { useNavigation } from '../../navigation';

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
  const { back } = useNavigation();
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
          <Button icon="remote" onClick={back}>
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
            <Button primary onClick={back}>
              {t('pair.confirm')}
            </Button>
            <Button onClick={() => setReceived(false)}>{t('pair.reject')}</Button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
