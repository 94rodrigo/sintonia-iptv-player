import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  accountIn,
  isInsecure,
  normalizeAddress,
  problemsOf,
  type Field,
} from '../../domain/address';
import { emptyProfile, REFRESH, type Profile } from '../../domain/profile';
import { Button } from '../components/Button';
import { Message } from '../components/Message';
import { Notice } from '../components/Notice';
import { Choice, Option } from '../components/Option';
import { Dialog, Panel } from '../components/Overlay';
import { TextField } from '../components/TextField';
import { TuningEye } from '../components/TuningEye';
import { useDemo } from '../demo/DemoState';
import { focusElement } from '../focus/spatial';
import { useBack, useNavigation } from '../navigation';

export function ProfilesScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { profiles, defaultProfile, setDefaultProfile } = useDemo();
  const [open, setOpen] = useState<string | null>(null);
  const chosen = profiles.find(({ id }) => id === open);
  const close = () => setOpen(null);
  return (
    <main className="sheet">
      <h1 className="page__title">{t('profiles.title')}</h1>
      <div className="sheet__list" data-scroll="y">
        {profiles.map((profile) => (
          <Option
            key={profile.id}
            icon="list"
            opens
            title={profile.name}
            detail={t(`profiles.${profile.type}`)}
            value={profile.id === defaultProfile && t('profiles.default')}
            focusId={profile.id}
            onClick={() => setOpen(profile.id)}
          />
        ))}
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
          {chosen.id !== defaultProfile && (
            <Option
              icon="check"
              title={t('profiles.use')}
              detail={t('profiles.useDetail')}
              onClick={() => {
                setDefaultProfile(chosen.id);
                close();
              }}
            />
          )}
          <Option
            icon="refresh"
            title={t('profiles.update')}
            detail={t('profiles.updateDetail')}
            onClick={() => go({ screen: 'importing', list: chosen.id })}
          />
          <Option
            icon="settings"
            opens
            title={t('profile.edit')}
            detail={t('profiles.editDetail')}
            onClick={() => go({ screen: 'profile', id: chosen.id })}
          />
        </Panel>
      )}
    </main>
  );
}

type Test = 'idle' | 'running' | 'works';

export function ProfileScreen({ id }: { id: string | null }) {
  const { t } = useTranslation();
  const { back, replace } = useNavigation();
  const demo = useDemo();
  const saved = demo.profiles.find((profile) => profile.id === id);
  const [draft, setDraft] = useState<Profile>(() => saved ?? emptyProfile);
  const [checked, setChecked] = useState<ReadonlySet<Field>>(new Set());
  const [visible, setVisible] = useState(false);
  const [adjusted, setAdjusted] = useState<'http' | 'format' | null>(null);
  const [test, setTest] = useState<Test>('idle');
  const [question, setQuestion] = useState<'leave' | 'remove' | null>(null);

  // Takes over when the list in use is deleted.
  const heir = demo.profiles.find((profile) => profile.id !== id);

  const problems = problemsOf(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved ?? emptyProfile);
  const xtream = draft.type === 'xtream';
  const account = accountIn(draft.address);
  const insecure = isInsecure(draft.address);

  useBack(() => setQuestion('leave'), changed && question === null);
  useEffect(() => {
    if (test !== 'running') return undefined;
    const timer = setTimeout(() => setTest('works'), 1600);
    return () => clearTimeout(timer);
  }, [test]);

  const change = (part: Partial<Profile>) => {
    setDraft((current) => ({ ...current, ...part }));
    setTest('idle');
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
  const save = () => {
    const profile = { ...draft, name: draft.name.trim(), username: draft.username.trim() };
    const list = saved?.id ?? `list-${Date.now()}`;
    demo.saveProfile({ ...profile, id: list });
    if (saved) back();
    else replace({ screen: 'importing', list });
  };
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
        setChecked((current) => new Set([...current, name]));
        if (name !== 'address') return;
        const address = normalizeAddress(draft.address, draft.type);
        if (address === draft.address) return;
        change({ address });
        setAdjusted(/^\s*https?:/i.test(draft.address) ? 'format' : 'http');
      },
    };
  };

  return (
    <main className="form">
      <h1 className="page__title">{t(saved ? 'profile.edit' : 'profile.new')}</h1>
      <div className="form__fields" data-scroll="y">
        <TextField
          {...field('name', t('profile.name'), t('profile.nameHelp'))}
          maxLength={40}
          autoFocus
        />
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
                onClick={() => change({ type })}
              />
            ))}
          </div>
        </section>
        <TextField
          {...field(
            'address',
            t(xtream ? 'profile.server' : 'profile.listAddress'),
            t('profile.serverHelp'),
          )}
          type="url"
        />
        {adjusted && <Notice good>{t(`profile.adjusted.${adjusted}`)}</Notice>}
        {account && (
          <Notice>
            <p>{t('profile.getphp')}</p>
            <Button
              onClick={() => {
                change(account);
                setAdjusted(null);
                focusField('address');
              }}
            >
              {t('profile.useXtream')}
            </Button>
          </Notice>
        )}
        {insecure && <Notice>{t('profile.insecure')}</Notice>}
        {xtream && (
          <>
            <TextField {...field('username', t('profile.username'))} />
            <TextField
              {...field('password', t('profile.password'))}
              type={visible ? 'text' : 'password'}
            />
            <Button onClick={() => setVisible(!visible)}>
              {t(visible ? 'profile.hide' : 'profile.show')}
            </Button>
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
                    onClick={() => change({ output })}
                  />
                ))}
              </div>
            </section>
          </>
        )}
        <Choice
          title={t('profile.refresh')}
          options={REFRESH}
          value={draft.refresh}
          labelOf={(refresh) => t(`profile.refreshes.${refresh}`)}
          onChange={(refresh) => change({ refresh })}
        />
        <h2 className="form__title">{t('profile.advanced')}</h2>
        <TextField {...field('guide', t('profile.guide'))} type="url" />
        <TextField
          label={t('profile.userAgent')}
          help={t('profile.userAgentHelp')}
          value={draft.userAgent}
          onChange={(userAgent) => change({ userAgent })}
        />
      </div>
      <aside className="form__side" data-focus-group="">
        <Button primary groupEntry icon="check" onClick={() => whenValid(save)}>
          {t('common.save')}
        </Button>
        <Button icon="globe" onClick={() => whenValid(() => setTest('running'))}>
          {t('profile.test')}
        </Button>
        {test === 'running' && <TuningEye label={t('profile.testing')} />}
        {test === 'works' && (
          <Notice good>{t(xtream ? 'profile.works' : 'profile.listWorks')}</Notice>
        )}
        {saved && (
          <div className="form__remove">
            <Button icon="trash" onClick={() => setQuestion('remove')}>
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
          onClose={() => setQuestion(null)}
        >
          <p className="dialog__text">{t('profile.removeDetail')}</p>
          {saved.id === demo.defaultProfile && heir && (
            <p className="dialog__text">{t('profile.removeNext', { name: heir.name })}</p>
          )}
          <div className="actions">
            <Button primary onClick={() => setQuestion(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              icon="trash"
              onClick={() => {
                demo.removeProfile(saved.id);
                back();
              }}
            >
              {t('profile.removeConfirm')}
            </Button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
