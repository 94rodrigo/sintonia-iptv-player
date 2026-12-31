import { Fragment, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { newId } from '../../data/newId';
import { isInsecure, mayHaveAccount, parseAddress, problemsOf } from '../../domain/address';
import type { Profile } from '../../domain/profile';
import { profileOf, type ReceivedList } from '../../domain/received';
import { useLists, useListsState } from '../../state/ListsContext';
import { Button } from '../components/Button';
import { Plate } from '../components/ListStatus';
import { Notice } from '../components/Notice';
import { Dialog } from '../components/Overlay';
import { PairPage, useSetup } from '../components/PairPage';
import { useIsShown, useNavigation } from '../navigation';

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
  const pairing = useSetup(target ? 'file' : 'list', isFree);
  const { accept, discard } = pairing;
  const { received } = pairing.setup;
  /** What could not be saved, to say it only of that list. */
  const [failed, setFailed] = useState<ReceivedList | null>(null);
  const [ownId] = useState(newId);
  const busy = useRef(false);

  const isFile = received?.type === 'file';
  const profile = received && (target ?? profileOf(received, profiles, ownId));
  // The page follows the same rules. Something else sent this.
  const isWrong =
    profile !== null &&
    (Object.keys(problemsOf(profile)).length > 0 || (target !== undefined && !isFile));
  const reject = () => {
    // Too late: it is being saved, and the device would hear the opposite.
    if (busy.current) return;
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

  return (
    <PairPage
      pairing={pairing}
      title={target ? t('pair.fileTitle', { name: target.name }) : t('pair.title')}
      connectedDetail={t(target ? 'pair.connectedFile' : 'pair.connectedDetail')}
      discardedDetail={t('pair.discarded')}
      waiting={t('pair.waitingList')}
      anotherDetail={t('pair.anotherDetail')}
      leave={leave}
      question={
        profile &&
        !isWrong && (
          <Question
            profile={profile}
            saved={profiles.find(({ id }) => id === profile.id)}
            notSaved={failed === received}
            onKeep={() => void keep()}
            onDiscard={reject}
          />
        )
      }
    />
  );
}
