import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReceivedList } from '../../domain/received';
import { onVisibility } from '../../platform/lifecycle';
import type { Pairing, PairingEvent, PairingOptions } from '../../platform/pairing';
import type { Upload } from '../../state/lists';
import { usePairing } from '../PairingContext';
import { Button } from './Button';
import { Icon } from './Icon';
import { Plate } from './ListStatus';
import { Dialog } from './Overlay';
import { QrCode } from './QrCode';
import { TuningEye } from './TuningEye';

interface Setup {
  /** Null while the service opens the page. */
  page: { port: number; addresses: string[] } | null;
  pin: string;
  /** A device got the PIN right, and is filling in the list. */
  paired: boolean;
  received: ReceivedList | null;
  /** The same, when the TV waits for a key. */
  key: string | null;
  /** The user refused the last one, and waits for another. */
  discarded: boolean;
  ended: 'time' | 'attempts' | 'failed' | null;
}

const CLOSED: Setup = {
  page: null,
  pin: '',
  paired: false,
  received: null,
  key: null,
  discarded: false,
  ended: null,
};

function after(setup: Setup, event: PairingEvent): Setup {
  switch (event.type) {
    case 'ready':
      return { ...setup, page: event };
    case 'pin':
      // It only changes when nobody is connected.
      return {
        ...setup,
        pin: event.pin,
        paired: false,
        received: null,
        key: null,
        discarded: false,
      };
    case 'paired':
      return { ...setup, paired: true };
    case 'received':
      return { ...setup, paired: true, received: event.list, discarded: false };
    case 'key':
      return { ...setup, paired: true, key: event.key, discarded: false };
    case 'closed':
      return { ...CLOSED, ended: event.reason };
  }
}

/**
 * The setup by phone or computer. It is only open while this screen is in
 * front: whatever the reason to leave it, the page closes.
 */
export function useSetup(asks: PairingOptions['asks'], isFree = true) {
  const { i18n } = useTranslation();
  const open = usePairing();
  const [setup, setSetup] = useState(CLOSED);
  const [attempt, setAttempt] = useState(0);
  const [isVisible, setVisible] = useState(() => !document.hidden);
  const pairing = useRef<Pairing | null>(null);
  const { language } = i18n;

  useEffect(() => onVisibility(setVisible), []);
  useEffect(() => {
    if (!isVisible || !isFree) return undefined;
    let isCurrent = true;
    const opened = open({ language, asks }, (event) => {
      if (isCurrent) setSetup((before) => after(before, event));
    });
    pairing.current = opened;
    return () => {
      isCurrent = false;
      // Given to the import, it closes when the file ends.
      if (pairing.current === opened) opened.close();
      pairing.current = null;
      setSetup(CLOSED);
    };
  }, [open, language, asks, isVisible, isFree, attempt]);

  return {
    setup,
    /** Whether what is open now is what was open when this was asked for. */
    prepare: () => {
      const asked = pairing.current;
      return () => asked !== null && pairing.current === asked;
    },
    /** The file that comes, or null: there is none, or whoever had it is gone. */
    accept: async (): Promise<Upload | null> => {
      const opened = pairing.current;
      const address = (await opened?.accept().catch(() => null)) ?? null;
      if (!opened || address === null || pairing.current !== opened) return null;
      pairing.current = null;
      return { address, close: opened.close };
    },
    renew: () => pairing.current?.renew(),
    again: () => {
      setSetup(CLOSED);
      setAttempt(attempt + 1);
    },
    discard: () => {
      pairing.current?.reject();
      setSetup((before) => ({ ...before, received: null, key: null, discarded: true }));
    },
  };
}

/** `482 915` is easier to carry from one screen to the other. */
const inHalves = (pin: string) => pin.replace(/^(\d{3})(?=\d{3}$)/, '$1 ');

interface AnotherProps {
  detail: string;
  onConfirm: () => void;
  onClose: () => void;
}

/** Letting go of a device that may be in the middle of the form. */
function Another({ detail, onConfirm, onClose }: AnotherProps) {
  const { t } = useTranslation();
  return (
    <Dialog title={t('pair.anotherTitle')} onClose={onClose}>
      <p className="dialog__text">{detail}</p>
      <div className="actions">
        <Button primary onClick={onClose}>
          {t('pair.keepWaiting')}
        </Button>
        <Button onClick={onConfirm}>{t('pair.another')}</Button>
      </div>
    </Dialog>
  );
}

const ENDED = { time: 'pairingIdle', attempts: 'pairingClosed', failed: 'pairingFailed' } as const;

interface PairPageProps {
  pairing: ReturnType<typeof useSetup>;
  title: string;
  /** What to do in the device that is connected. */
  connectedDetail: string;
  /** What to do there after the user refuses what came. */
  discardedDetail: string;
  /** What the TV waits for. */
  waiting: string;
  /** What is lost by letting go of the device. */
  anotherDetail: string;
  /** The way out. */
  leave: ReactNode;
  /** What came, for the user to check. */
  question: ReactNode;
}

/** The code, the address and the PIN, and then the wait for what the device sends. */
export function PairPage(props: PairPageProps) {
  const { pairing, title, connectedDetail, discardedDetail, waiting } = props;
  const { anotherDetail, leave, question } = props;
  const { t } = useTranslation();
  const { setup, renew, again } = pairing;
  const { page, pin, paired, discarded, ended } = setup;
  const [asking, setAsking] = useState(false);
  // What came is more important, and answers whether someone was still there.
  if (asking && question) setAsking(false);

  if (ended || page?.addresses.length === 0) {
    const error = ended ? ENDED[ended] : 'offline';
    return (
      <main className="importing">
        <Plate
          icon="warning"
          alert
          title={t(`errors.${error}.title`)}
          detail={t(ended ? `errors.${error}.detail` : 'pair.offline')}
        >
          <Button key="again" primary autoFocus focusId="again" onClick={again}>
            {t('common.retry')}
          </Button>
          {leave}
        </Plate>
      </main>
    );
  }

  const addresses = page?.addresses.map((ip) => `${ip}:${page.port}`) ?? [];
  return (
    <main className="pair">
      <h1 className="page__title">{title}</h1>
      {paired ? (
        <div className="pair__connected">
          <Icon name="phone" />
          <h2 className="message__title">{t('pair.connected')}</h2>
          <p className="message__detail">{discarded ? discardedDetail : connectedDetail}</p>
        </div>
      ) : page ? (
        <div className="pair__content">
          <QrCode text={`http://${addresses[0] ?? ''}/#${pin}`} label={t('pair.qr')} />
          <ol className="pair__steps">
            <li>{t('pair.step1')}</li>
            <li>
              {t('pair.step2')}
              {addresses.map((address, index) => (
                <Fragment key={address}>
                  {index > 0 && <span className="pair__detail">{t('pair.or')}</span>}
                  <strong className="pair__address">{address}</strong>
                </Fragment>
              ))}
            </li>
            <li>
              {t('pair.step3')}
              <strong className="pair__pin">{inHalves(pin)}</strong>
              <span className="pair__detail">{t('pair.expires')}</span>
            </li>
          </ol>
        </div>
      ) : (
        <div className="pair__connected">
          <TuningEye large label={t('pair.opening')} />
        </div>
      )}
      <div className="pair__footer">
        {page ? <TuningEye label={paired ? waiting : t('pair.waiting')} /> : <span />}
        <div className="actions">
          <Button
            icon="refresh"
            autoFocus
            focusId="renew"
            onClick={paired ? () => setAsking(true) : renew}
          >
            {t(paired ? 'pair.another' : 'errors.newPin')}
          </Button>
          {leave}
        </div>
      </div>
      {asking && paired && !question && (
        <Another
          detail={anotherDetail}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            renew();
          }}
        />
      )}
      {question}
    </main>
  );
}
