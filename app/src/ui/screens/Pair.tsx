import { Fragment, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { newId } from '../../data/newId';
import { isInsecure, mayHaveAccount, parseAddress, problemsOf } from '../../domain/address';
import type { Profile } from '../../domain/profile';
import { profileOf, type ReceivedList } from '../../domain/received';
import { onVisibility } from '../../platform/lifecycle';
import type { Pairing, PairingEvent } from '../../platform/pairing';
import type { Upload } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Plate } from '../components/ListStatus';
import { Notice } from '../components/Notice';
import { Dialog } from '../components/Overlay';
import { QrCode } from '../components/QrCode';
import { TuningEye } from '../components/TuningEye';
import { useIsShown, useNavigation } from '../navigation';
import { usePairing } from '../PairingContext';

interface Setup {
  /** Null while the service opens the page. */
  page: { port: number; addresses: string[] } | null;
  pin: string;
  /** A device got the PIN right, and is filling in the list. */
  paired: boolean;
  received: ReceivedList | null;
  /** The user refused the last one, and waits for another. */
  discarded: boolean;
  ended: 'time' | 'attempts' | 'failed' | null;
}

const CLOSED: Setup = {
  page: null,
  pin: '',
  paired: false,
  received: null,
  discarded: false,
  ended: null,
};

function after(setup: Setup, event: PairingEvent): Setup {
  switch (event.type) {
    case 'ready':
      return { ...setup, page: event };
    case 'pin':
      // It only changes when nobody is connected.
      return { ...setup, pin: event.pin, paired: false, received: null, discarded: false };
    case 'paired':
      return { ...setup, paired: true };
    case 'received':
      return { ...setup, paired: true, received: event.list, discarded: false };
    case 'closed':
      return { ...CLOSED, ended: event.reason };
  }
}

/**
 * The setup by phone or computer. It is only open while this screen is in
 * front: whatever the reason to leave it, the page closes.
 */
function useSetup(onlyFile: boolean, isFree: boolean) {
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
    const opened = open({ language, onlyFile }, (event) => {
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
  }, [open, language, onlyFile, isVisible, isFree, attempt]);

  return {
    setup,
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
      setSetup((before) => ({ ...before, received: null, discarded: true }));
    },
  };
}

/** `482 915` is easier to carry from one screen to the other. */
const inHalves = (pin: string) => pin.replace(/^(\d{3})(?=\d{3}$)/, '$1 ');

interface QuestionProps {
  profile: Profile;
  /** The list whose place it takes. */
  saved: Profile | undefined;
  notSaved: boolean;
  onKeep: () => void;
  onDiscard: () => void;
}

/** What the computer sent, for the user to check. Nothing is kept before. */
function Question({ profile, saved, notSaved, onKeep, onDiscard }: QuestionProps) {
  const { t } = useTranslation();
  const { type, name, address, username, password, guide, userAgent } = profile;
  // Others may be looking at the TV, and an address may carry the password.
  const shown = (text: string) => (mayHaveAccount(text) ? (parseAddress(text)?.host ?? '') : text);
  const facts = [
    ['profile.name', name],
    ['profile.kind', t(`profiles.${type}`)],
    [type === 'xtream' ? 'profile.server' : 'profile.listAddress', shown(address)],
    ['profile.username', username],
    ['profile.password', password && '••••••••'],
    ['pair.guide', shown(guide)],
    ['pair.userAgent', userAgent],
  ].filter(([, value]) => value);
  return (
    <Dialog title={t('pair.received')} onClose={onDiscard}>
      <dl className="facts">
        {facts.map(([label = '', value]) => (
          <Fragment key={label}>
            <dt>{t(label)}</dt>
            <dd>{value}</dd>
          </Fragment>
        ))}
      </dl>
      {(isInsecure(address) || isInsecure(guide)) && <Notice>{t('profile.insecure')}</Notice>}
      {notSaved && <Notice>{t('profile.notSaved')}</Notice>}
      {saved && <Notice>{t('pair.again', { name: saved.name })}</Notice>}
      {!saved && <p className="dialog__text">{t('pair.receivedDetail')}</p>}
      <div className="actions">
        <Button primary onClick={onKeep}>
          {t('pair.confirm')}
        </Button>
        <Button onClick={onDiscard}>{t('pair.reject')}</Button>
      </div>
    </Dialog>
  );
}

/** Letting go of a device that may be in the middle of the form. */
function Another({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog title={t('pair.anotherTitle')} onClose={onClose}>
      <p className="dialog__text">{t('pair.anotherDetail')}</p>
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

/** With `list`, asks again for the file of a list that is already here. */
export function PairScreen({ list }: { list?: string }) {
  const { t } = useTranslation();
  const { go, back, replace, openLists, openFromHome } = useNavigation();
  const lists = useLists();
  const { profiles, importing } = useListsState();
  const isShown = useIsShown();
  const target = profiles.find(({ id }) => id === list);
  // Only one page is open at a time, and a file comes through the other one.
  const arriving = profiles.find(
    ({ id, type }) => id === importing?.profile && id !== list && type === 'file',
  );
  const [isFree, setFree] = useState(arriving === undefined);
  if (!isFree && !arriving) setFree(true);
  const { setup, accept, renew, again, discard } = useSetup(target !== undefined, isFree);
  const [asking, setAsking] = useState(false);
  /** What could not be saved, to say it only of that list. */
  const [failed, setFailed] = useState<ReceivedList | null>(null);
  const [ownId] = useState(newId);
  const busy = useRef(false);
  const { page, pin, paired, received, discarded, ended } = setup;

  const isFile = received?.type === 'file';
  const profile = received && (target ?? profileOf(received, profiles, ownId));
  // The page follows the same rules. Something else sent this.
  const isWrong =
    profile !== null &&
    (Object.keys(problemsOf(profile)).length > 0 || (target !== undefined && !isFile));
  const reject = () => {
    // Too late: it is being saved, and the device would hear the opposite.
    if (busy.current) return;
    setAsking(false);
    discard();
  };
  const latestReject = useRef(reject);
  useEffect(() => {
    latestReject.current = reject;
  });
  useEffect(() => {
    if (isWrong) latestReject.current();
  }, [isWrong]);

  const keep = async () => {
    if (!profile || busy.current) return;
    busy.current = true;
    try {
      await lists.save(profile);
    } catch {
      setFailed(received);
      busy.current = false;
      return;
    }
    // Without the file, the next screen says that it did not come.
    const upload = await accept();
    if (!isShown()) {
      upload?.close();
      return;
    }
    const size = received?.size;
    if (upload) lists.offerFile(profile.id, { ...upload, ...(size && { size }) });
    const importing = { screen: 'importing', list: profile.id } as const;
    // What asked for the list is behind: Back must not ask for it again.
    if (profiles.length > 0) openLists(profile.id, importing);
    else openFromHome(importing);
  };

  const leave = target ? (
    <Button focusId="leave" onClick={back}>
      {t('common.cancel')}
    </Button>
  ) : (
    <Button icon="remote" focusId="leave" onClick={() => go({ screen: 'profile', id: null })}>
      {t('pair.useRemote')}
    </Button>
  );

  if (!isFree && arriving) {
    return (
      <main className="importing">
        <Plate
          icon="warning"
          title={t('pair.busyTitle')}
          detail={t('pair.busyDetail', { name: arriving.name })}
        >
          <Button
            primary
            autoFocus
            focusId="follow"
            onClick={() => replace({ screen: 'importing', list: arriving.id })}
          >
            {t('pair.busyWait')}
          </Button>
          <Button focusId="go" onClick={() => setFree(true)}>
            {t('pair.busyGo')}
          </Button>
        </Plate>
      </main>
    );
  }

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
      <h1 className="page__title">
        {target ? t('pair.fileTitle', { name: target.name }) : t('pair.title')}
      </h1>
      {paired ? (
        <div className="pair__connected">
          <Icon name="phone" />
          <h2 className="message__title">{t('pair.connected')}</h2>
          <p className="message__detail">
            {t(
              discarded ? 'pair.discarded' : target ? 'pair.connectedFile' : 'pair.connectedDetail',
            )}
          </p>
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
        {page ? <TuningEye label={t(paired ? 'pair.waitingList' : 'pair.waiting')} /> : <span />}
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
      {asking && paired && !profile && (
        <Another
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            renew();
          }}
        />
      )}
      {profile && !isWrong && (
        <Question
          profile={profile}
          saved={profiles.find(({ id }) => id === profile.id)}
          notSaved={failed === received}
          onKeep={() => void keep()}
          onDiscard={reject}
        />
      )}
    </main>
  );
}
