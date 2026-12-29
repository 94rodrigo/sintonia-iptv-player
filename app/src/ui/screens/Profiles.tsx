import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { newId } from '../../data/newId';
import type { Connection } from '../../data/provider';
import {
  accountIn,
  isInsecure,
  mayHaveAccount,
  normalizeAddress,
  parseAddress,
  problemsOf,
  withoutAccount,
  type Field,
} from '../../domain/address';
import { toFailure, type FailureCode } from '../../domain/failure';
import {
  emptyProfile,
  isSameList,
  isSameSource,
  REFRESH,
  type Profile,
} from '../../domain/profile';
import type { ListsState } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { Button } from '../components/Button';
import { listErrorOf, routeToGet, useCounts } from '../components/ListStatus';
import { Message } from '../components/Message';
import { Notice } from '../components/Notice';
import { Choice, Option } from '../components/Option';
import { Dialog, Panel } from '../components/Overlay';
import { TextField } from '../components/TextField';
import { TuningEye } from '../components/TuningEye';
import { focusElement } from '../focus/spatial';
import { useFormat } from '../format';
import { useBack, useIsShown, useNavigation, useScreenState } from '../navigation';

/** What matters most to know about a list, in one line. */
function useListDetail() {
  const { t } = useTranslation();
  const format = useFormat();
  const counts = useCounts();
  return (state: ListsState, { id, type }: Profile): string[] => {
    const { importing, failures, summaries, interrupted } = state;
    const summary = summaries[id];
    const failure = failures[id];
    if (importing?.profile === id) return [t(summary ? 'lists.updating' : 'lists.downloading')];
    const problem = failure
      ? t(`listErrors.${listErrorOf(failure)}.title`)
      : interrupted.includes(id)
        ? t('lists.interrupted')
        : null;
    if (!summary) return [problem ?? t(type === 'file' ? 'lists.notSent' : 'lists.notDownloaded')];
    const date = format.moment(summary.updatedAt);
    if (problem) return [problem, t('lists.stillFrom', { date })];
    return [
      counts(summary).join(', '),
      t('lists.updatedAt', { date }),
      ...(summary.insecure ? [t('lists.insecure')] : []),
    ];
  };
}

export function ProfilesScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const lists = useLists();
  const state = useListsState();
  const { profiles, current } = state;
  const detailOf = useListDetail();
  const [open, setOpen] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const chosen = profiles.find(({ id }) => id === open);
  const isUpdating = state.importing !== null && state.importing.profile === open;
  const isSaved = open !== null && state.summaries[open] !== undefined;
  const update = isUpdating
    ? { title: 'lists.follow', detail: isSaved ? 'lists.updating' : 'lists.downloading' }
    : chosen?.type === 'file'
      ? { title: 'lists.resend', detail: 'lists.resendDetail' }
      : isSaved
        ? { title: 'profiles.update', detail: 'profiles.updateDetail' }
        : { title: 'lists.download', detail: 'lists.notDownloaded' };
  const close = () => setOpen(null);
  return (
    <main className="sheet">
      <h1 className="page__title">{t('profiles.title')}</h1>
      <div className="sheet__list" data-scroll="y">
        {failed && <Notice>{t('profile.notSaved')}</Notice>}
        {profiles.map((profile) => {
          const { id, name, type } = profile;
          return (
            <Option
              key={id}
              icon="list"
              opens
              title={name}
              detail={[t(`profiles.${type}`), ...detailOf(state, profile)].map((part) => (
                <span key={part}>{part}</span>
              ))}
              value={id === current && t('profiles.default')}
              focusId={id}
              onClick={() => {
                setFailed(false);
                setOpen(id);
              }}
            />
          );
        })}
        {profiles.length === 0 && (
          <Message icon="list" title={t('profiles.empty')} detail={t('profiles.emptyDetail')} />
        )}
        <div className="actions">
          <Button
            primary={profiles.length === 0}
            focusId="add"
            onClick={() => go({ screen: 'method' })}
          >
            {t('profiles.add')}
          </Button>
        </div>
      </div>
      {chosen && (
        <Panel title={chosen.name} onClose={close}>
          {chosen.id !== current && (
            <Option
              icon="check"
              title={t('profiles.use')}
              detail={t('profiles.useDetail')}
              onClick={() => {
                lists.use(chosen.id).catch(() => setFailed(true));
                close();
              }}
            />
          )}
          <Option
            icon="refresh"
            title={t(update.title)}
            detail={t(update.detail)}
            onClick={() =>
              go(isUpdating ? { screen: 'importing', list: chosen.id } : routeToGet(chosen))
            }
          />
          <Option
            icon="settings"
            opens
            title={t('profile.edit')}
            detail={t(chosen.type === 'file' ? 'profiles.editFileDetail' : 'profiles.editDetail')}
            onClick={() => go({ screen: 'profile', id: chosen.id })}
          />
        </Panel>
      )}
    </main>
  );
}

type Test =
  | { step: 'idle' }
  | { step: 'running'; profile: Profile }
  | { step: 'works'; found: Connection }
  | { step: 'failed'; code: FailureCode };
const IDLE: Test = { step: 'idle' };

interface Draft {
  profile: Profile;
  /** Left out when the TV closed the app. */
  dropped: readonly Field[];
  /** Of those, the ones that were still as in the saved list, which has them. */
  untouched: readonly Field[];
}

const keepDraft =
  (saved: Profile | undefined) =>
  ({ profile }: Draft): Draft => {
    const kept = withoutAccount(profile);
    const untouched = kept.dropped.filter((field) => profile[field] === saved?.[field]);
    return { ...kept, untouched };
  };

/** Puts back what the saved list has, but never its password with another server. */
function fillIn({ profile, untouched }: Draft, saved: Profile | undefined): Profile {
  const filled = { ...profile };
  if (!saved) return filled;
  for (const field of untouched) filled[field] = saved[field];
  if (!isSameList(filled, saved) && untouched.includes('password')) filled.password = '';
  return filled;
}

/** What the user typed, which survives the TV closing the app, without the account. */
function useDraft(saved: Profile | undefined) {
  const [draft, setDraft] = useScreenState<Draft>(
    'draft',
    () => ({ profile: saved ?? emptyProfile, dropped: [], untouched: [] }),
    keepDraft(saved),
  );
  // Only right after the app came back is there something left out.
  const [restored] = useState(() => fillIn(draft, saved));
  const [isRestored, setRestored] = useState(draft.dropped.length > 0);
  // The saved list gives back what was not changed. The rest was lost.
  const isIncomplete = draft.dropped.some(
    (field) => restored[field] === '' && (field !== 'password' || restored.type === 'xtream'),
  );
  return {
    draft: isRestored ? restored : draft.profile,
    /** What the user has to know after the app came back. */
    hint: isRestored ? (isIncomplete ? 'profile.restored' : 'profile.resumed') : null,
    setDraft: (profile: Profile) => {
      setRestored(false);
      setDraft({ profile, dropped: [], untouched: [] });
    },
  };
}

export function ProfileScreen({ id }: { id: string | null }) {
  const { t } = useTranslation();
  const { back, replace, openFromHome, openLists } = useNavigation();
  const lists = useLists();
  const { profiles, current, summaries } = useListsState();
  const isShown = useIsShown();
  const format = useFormat();
  // Stays while the list is being deleted.
  const [saved] = useState(() => profiles.find((profile) => profile.id === id));
  const { draft, hint: firstHint, setDraft } = useDraft(saved);
  const [hint] = useState(firstHint);
  const [checked, setChecked] = useState<ReadonlySet<Field>>(new Set());
  // Asking to see an address does not show the password too.
  const [visible, setVisible] = useState({ password: false, address: false });
  // The same if saving has to be tried again, or there would be two lists.
  const [ownId] = useState(() => saved?.id ?? newId());
  // An address may have the password, and not everyone in the room should see it.
  const [masked, setMasked] = useState(() =>
    (['address', 'guide'] as const).filter((name) =>
      // An Xtream server has folders sometimes, but the account has its own fields.
      name === 'address' && draft.type === 'xtream'
        ? /[@?]/.test(draft.address)
        : mayHaveAccount(draft[name]),
    ),
  );
  const [adjusted, setAdjusted] = useState<'http' | 'format' | null>(null);
  const [test, setTest] = useState<Test>(IDLE);
  const [question, setQuestion] = useState<'leave' | 'remove' | null>(null);
  const [notSaved, setNotSaved] = useState(false);
  const [removing, setRemoving] = useState(false);
  const busy = useRef(false);

  // Any change of the test, or leaving the screen, gives up the one before.
  useEffect(() => {
    if (test.step !== 'running') return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    lists.test(test.profile, signal).then(
      (found) => {
        if (!signal.aborted) setTest({ step: 'works', found });
      },
      (error: unknown) => {
        if (!signal.aborted) setTest({ step: 'failed', code: toFailure(error).code });
      },
    );
    return () => controller.abort();
  }, [lists, test]);

  // Takes over when the list in use is deleted.
  const heir = profiles.find((profile) => profile.id !== id);

  const problems = problemsOf(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved ?? emptyProfile);
  const xtream = draft.type === 'xtream';
  const isFile = draft.type === 'file';
  const account = accountIn(draft.address);
  const insecure = isInsecure(draft.address);
  const host = parseAddress(draft.address)?.host;
  const isPasswordMoving =
    xtream &&
    draft.password !== '' &&
    draft.password === saved?.password &&
    host !== undefined &&
    host !== parseAddress(saved.address)?.host;

  useBack(() => setQuestion('leave'), changed && question === null);

  const change = (part: Partial<Profile>) => {
    // A result only counts for what was tested.
    setDraft({ ...draft, ...part });
    setTest(IDLE);
    setNotSaved(false);
  };
  const focusField = (field: Field) => {
    const target = document.querySelector<HTMLElement>(`[data-focus-id="field:${field}"]`);
    if (target) focusElement(target);
  };
  /** Goes on, or shows every problem and takes the user to the first one. */
  const whenValid = (action: () => void) => {
    const [first] = Object.keys(problems) as Field[];
    if (!first) return action();
    setChecked(new Set(Object.keys(problems) as Field[]));
    focusField(first);
  };
  const typed = (): Profile => ({
    ...draft,
    id: ownId,
    name: draft.name.trim(),
    address: normalizeAddress(draft.address, draft.type),
    username: xtream ? draft.username.trim() : '',
    password: xtream ? draft.password : '',
    guide: draft.guide.trim(),
    userAgent: draft.userAgent.trim(),
  });
  /** Another press while one is going on does nothing. */
  const once = (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    void work().finally(() => {
      busy.current = false;
    });
  };
  const save = () =>
    once(async () => {
      const profile = typed();
      try {
        await lists.save(profile);
      } catch {
        setNotSaved(true);
        return;
      }
      if (!isShown()) return;
      const importing = { screen: 'importing', list: profile.id } as const;
      // The file does not depend on anything that this form changes.
      if (saved && (isFile || (isSameSource(saved, profile) && summaries[saved.id]))) back();
      else if (saved) replace(importing);
      // What asked for the list is behind: Back must not ask for it again.
      else if (profiles.length > 0) openLists(profile.id, importing);
      else openFromHome(importing);
    });
  const remove = () =>
    once(async () => {
      if (!saved) return;
      setRemoving(true);
      try {
        await lists.remove(saved.id);
        back();
      } catch {
        setRemoving(false);
        setQuestion(null);
        setNotSaved(true);
      }
    });
  const field = (name: Field, label: string, help?: string) => {
    const problem = problems[name];
    return {
      label,
      help,
      value: draft[name],
      error: checked.has(name) && problem ? t(problem) : null,
      focusId: `field:${name}`,
      onChange: (value: string) => {
        change({ [name]: value });
        if (name === 'address') setAdjusted(null);
      },
      onDone: () => {
        setChecked((known) => new Set([...known, name]));
        if (name !== 'address') return;
        const address = normalizeAddress(draft.address, draft.type);
        if (address === draft.address) return;
        change({ address });
        setAdjusted(/^\s*https?:/i.test(draft.address) ? 'format' : 'http');
      },
    };
  };

  const typeOf = (name: 'address' | 'guide') =>
    masked.includes(name) && !visible.address ? 'password' : 'url';
  const reveal = (what: 'password' | 'address', name: Field = what) => (
    <Button
      focusId={`reveal:${name}`}
      onClick={() => setVisible({ ...visible, [what]: !visible[what] })}
    >
      {t(`profile.${visible[what] ? 'hide' : 'show'}.${what}`)}
    </Button>
  );

  return (
    <main className="form">
      <h1 className="page__title">{t(saved ? 'profile.edit' : 'profile.new')}</h1>
      <div className="form__fields" data-scroll="y">
        <TextField
          {...field('name', t('profile.name'), t('profile.nameHelp'))}
          maxLength={40}
          autoFocus
        />
        {!isFile && (
          <>
            <section data-scroll-section="">
              <h2 className="form__heading">{t('profile.type')}</h2>
              <div
                className="choices"
                role="radiogroup"
                aria-label={t('profile.type')}
                data-focus-group=""
              >
                {(['xtream', 'm3u'] as const).map((type) => (
                  <Option
                    key={type}
                    title={t(`profiles.${type}`)}
                    detail={t(`profiles.${type}Detail`)}
                    checked={draft.type === type}
                    focusId={`type:${type}`}
                    onClick={() => change({ type })}
                  />
                ))}
              </div>
            </section>
            <TextField
              {...field(
                'address',
                t(xtream ? 'profile.server' : 'profile.listAddress'),
                t(xtream ? 'profile.serverHelp' : 'profile.listHelp'),
              )}
              type={typeOf('address')}
            />
            {masked.includes('address') && reveal('address')}
          </>
        )}
        {adjusted && <Notice good>{t(`profile.adjusted.${adjusted}`)}</Notice>}
        {account && (
          <Notice>
            <p>{t('profile.getphp')}</p>
            <Button
              onClick={() => {
                change(account);
                setMasked(masked.filter((name) => name !== 'address'));
                setAdjusted(null);
                focusField('address');
              }}
            >
              {t('profile.useXtream')}
            </Button>
          </Notice>
        )}
        {insecure && <Notice>{t('profile.insecure')}</Notice>}
        {isPasswordMoving && <Notice>{t('profile.passwordMoves', { host })}</Notice>}
        {xtream && (
          <>
            <TextField {...field('username', t('profile.username'))} />
            <TextField
              {...field('password', t('profile.password'))}
              type={visible.password ? 'text' : 'password'}
            />
            {reveal('password')}
            <section data-scroll-section="">
              <h2 className="form__heading">{t('profile.output')}</h2>
              <div
                className="choices"
                role="radiogroup"
                aria-label={t('profile.output')}
                data-focus-group=""
              >
                {(['hls', 'ts'] as const).map((output) => (
                  <Option
                    key={output}
                    title={t(`profile.${output}`)}
                    checked={draft.output === output}
                    focusId={`output:${output}`}
                    onClick={() => change({ output })}
                  />
                ))}
              </div>
            </section>
          </>
        )}
        {!isFile && (
          <Choice
            title={t('profile.refresh')}
            focusId="refresh"
            options={REFRESH}
            value={draft.refresh}
            labelOf={(refresh) => t(`profile.refreshes.${refresh}`)}
            onChange={(refresh) => change({ refresh })}
          />
        )}
        <h2 className="form__title">{t('profile.advanced')}</h2>
        <TextField {...field('guide', t('profile.guide'))} type={typeOf('guide')} />
        {masked.includes('guide') && reveal('address', 'guide')}
        <TextField
          label={t('profile.userAgent')}
          help={t('profile.userAgentHelp')}
          value={draft.userAgent}
          focusId="field:userAgent"
          onChange={(userAgent) => change({ userAgent })}
        />
      </div>
      <aside className="form__side" data-focus-group="">
        <Button primary groupEntry icon="check" focusId="save" onClick={() => whenValid(save)}>
          {t('common.save')}
        </Button>
        {!isFile && (
          <Button
            icon="globe"
            focusId="test"
            onClick={() => whenValid(() => setTest({ step: 'running', profile: typed() }))}
          >
            {t('profile.test')}
          </Button>
        )}
        {hint && test.step === 'idle' && <Notice>{t(hint)}</Notice>}
        {test.step === 'running' && <TuningEye label={t('profile.testing')} />}
        {test.step === 'works' && (
          <Notice good>
            <p>{t(xtream ? 'profile.works' : 'profile.listWorks')}</p>
            {test.found.account?.expiresAt && (
              <p>{t('profile.validUntil', { date: format.day(test.found.account.expiresAt) })}</p>
            )}
          </Notice>
        )}
        {test.step === 'works' && test.found.insecure && <Notice>{t('profile.downgraded')}</Notice>}
        {test.step === 'failed' && (
          <Notice>
            <p className="notice__title">{t(`listErrors.${listErrorOf(test.code)}.title`)}</p>
            <p>{t(`listErrors.${listErrorOf(test.code)}.detail`)}</p>
          </Notice>
        )}
        {notSaved && <Notice>{t('profile.notSaved')}</Notice>}
        {saved && (
          <div className="form__remove">
            <Button icon="trash" focusId="remove" onClick={() => setQuestion('remove')}>
              {t('profile.remove')}
            </Button>
          </div>
        )}
      </aside>
      {question === 'leave' && (
        <Dialog title={t('profile.leaveTitle')} onClose={() => setQuestion(null)}>
          <p className="dialog__text">{t('profile.leaveDetail')}</p>
          <div className="actions">
            <Button primary onClick={() => setQuestion(null)}>
              {t('profile.keepEditing')}
            </Button>
            <Button onClick={back}>{t('profile.leaveConfirm')}</Button>
          </div>
        </Dialog>
      )}
      {question === 'remove' && saved && (
        <Dialog
          title={t('profile.removeTitle', { name: saved.name })}
          onClose={() => {
            if (!removing) setQuestion(null);
          }}
        >
          {removing ? (
            // Too late to give up. It ends in a moment, and leaves the screen.
            <div tabIndex={0} data-autofocus="">
              <TuningEye label={t('profile.removing')} />
            </div>
          ) : (
            <>
              <p className="dialog__text">{t('profile.removeDetail')}</p>
              {saved.id === current && heir && (
                <p className="dialog__text">{t('profile.removeNext', { name: heir.name })}</p>
              )}
              <div className="actions">
                <Button primary onClick={() => setQuestion(null)}>
                  {t('common.cancel')}
                </Button>
                <Button icon="trash" onClick={remove}>
                  {t('profile.removeConfirm')}
                </Button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </main>
  );
}
