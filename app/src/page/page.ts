import { accountIn, isInsecure, normalizeAddress, problemsOf, type Field } from '../domain/address';
import { startsLikeList } from '../domain/m3u';
import { emptyProfile, type LiveOutput, type Profile, type ProfileType } from '../domain/profile';
import { MAX_FILE_BYTES, type ReceivedList } from '../domain/received';
import { translator } from './texts';
import { TvError, type Tv, type TvErrorCode, type TvState } from './tv';

type View = 'connecting' | 'pin' | 'list' | 'waiting' | 'sending' | 'done' | 'stopped' | 'lost';

const POLL_MS = 1000;
/** A phone changing from one network to another takes a while. */
const LOST_MS = 10_000;
/** After this long without a sign of the page, the TV has ended the setup. */
const SESSION_MS = 15 * 60 * 1000;
/** In the order of the form. */
const CHECKED = ['name', 'address', 'username', 'password', 'file', 'guide'] as const;
const TEXT_FIELDS = ['name', 'address', 'username', 'password', 'guide', 'userAgent'] as const;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown): TvErrorCode => (error instanceof TvError ? error.code : 'unknown');

/** What is wrong with the file, as a translation key, or null. */
async function problemOfFile(file: File | undefined): Promise<string | null> {
  if (!file) return 'page.noFile';
  if (file.size > MAX_FILE_BYTES) return 'page.bigFile';
  try {
    const start = new Uint8Array(await new Response(file.slice(0, 4096)).arrayBuffer());
    // Packed lists are only opened by the TV.
    if (start[0] === 0x1f && start[1] === 0x8b) return null;
    // Only ASCII matters here. In another encoding, the other letters come out
    // wrong, but do not fail, and the mark that Windows puts first is dropped.
    return startsLikeList(new TextDecoder().decode(start)) ? null : 'page.badFile';
  } catch {
    // Moved or deleted after it was chosen.
    return 'page.noFile';
  }
}

/** Runs the page. Everything it says about the lists follows the rules of the app. */
export async function runPage(tv: Tv, pinInAddress: string): Promise<void> {
  const root = document.documentElement;
  /** What the TV waits for: a list, the file of one that it already has, or a key. */
  const asks = root.dataset['asks'] ?? 'list';
  const texts = translator(root.lang);
  /** Some texts speak of the list, and are others for the key. */
  const t = (key: string): string => {
    const own = key.replace(/^page\./, 'page.forKey.');
    return asks === 'key' && own !== key && texts(own) !== own ? texts(own) : texts(key);
  };
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const input = (id: string) => get<HTMLInputElement>(id);
  const listForm = document.querySelector('[data-view="list"]') as HTMLFormElement;
  const pinForm = document.querySelector('[data-view="pin"]') as HTMLFormElement;

  for (const element of document.querySelectorAll<HTMLElement>('[data-text]')) {
    element.textContent = t(element.dataset['text'] ?? '');
  }

  const show = (view: View) => {
    for (const section of document.querySelectorAll<HTMLElement>('[data-view]')) {
      section.hidden = section.dataset['view'] !== view;
    }
    const target = view === 'pin' ? 'input' : 'h1';
    document.querySelector<HTMLElement>(`[data-view="${view}"] ${target}`)?.focus();
    window.scrollTo(0, 0);
  };
  /** Shows a text, or hides its place. */
  const say = (id: string, key: string | null) => {
    const place = get(id);
    place.textContent = key === null ? '' : t(key);
    place.hidden = key === null;
  };

  /** The PIN of the code, until it is used. */
  let pin = pinInAddress;
  /** What the TV asks about may not be the file that is now in the form. */
  let sent: File | null = null;

  const typeNow = (): ProfileType =>
    asks === 'file'
      ? 'file'
      : ((listForm.elements.namedItem('type') as RadioNodeList).value as ProfileType);

  /** Shows only the fields of the chosen type, and what is known of the address. */
  const refresh = () => {
    const type = typeNow();
    const kinds = asks === 'list' ? [type, 'new'] : asks === 'file' ? ['again'] : [asks];
    for (const part of document.querySelectorAll<HTMLElement>('[data-for]')) {
      const isShown = (part.dataset['for'] ?? '').split(' ').some((kind) => kinds.includes(kind));
      part.hidden = !isShown;
    }
    const isXtream = type === 'xtream';
    const label = document.querySelector('label[for="address"]') as HTMLElement;
    label.textContent = t(isXtream ? 'profile.server' : 'profile.listAddress');
    get('address-help').textContent = t(isXtream ? 'profile.serverHelp' : 'profile.listHelp');
    const address = input('address').value;
    get('account').hidden = accountIn(address) === null;
    get('insecure').hidden = !isInsecure(address);
  };

  let suggested = '';
  /** One field less to fill in, unless the user wants another name. */
  const suggestName = () => {
    const file = input('file').files?.[0];
    const next =
      typeNow() === 'file'
        ? (file?.name ?? '').replace(/(\.(m3u8?|txt|gz))+$/i, '').slice(0, 40)
        : t('page.defaultName');
    const { value } = input('name');
    if (value === '' || value === suggested) input('name').value = next;
    suggested = next;
  };

  const setProblem = (field: string, key: string | null) => {
    say(`${field}-problem`, key);
    input(field).setAttribute('aria-invalid', String(key !== null));
  };

  const profileNow = (): Profile => {
    const type = typeNow();
    const texts = Object.fromEntries(TEXT_FIELDS.map((name) => [name, input(name).value.trim()]));
    return {
      ...emptyProfile,
      ...texts,
      type,
      // A password may begin or end with a space.
      password: input('password').value,
      address: normalizeAddress(input('address').value, type),
      output: get<HTMLSelectElement>('output').value as LiveOutput,
    };
  };

  /** Completes or shortens the address, and says so. */
  const tidyAddress = () => {
    const typed = input('address').value;
    const address = normalizeAddress(typed, typeNow());
    if (address !== typed) {
      input('address').value = address;
      say('address-note', `profile.adjusted.${/^\s*https?:/i.test(typed) ? 'format' : 'http'}`);
    }
    refresh();
  };

  /** The list, or null after showing what is wrong and going to the first problem. */
  const readList = async (): Promise<ReceivedList | null> => {
    tidyAddress();
    const profile = profileNow();
    const { type } = profile;
    const isFile = type === 'file';
    const file = input('file').files?.[0];
    const problems: Partial<Record<Field | 'file', string>> =
      asks === 'file' ? {} : problemsOf(profile);
    const wrongFile = isFile ? await problemOfFile(file) : null;
    if (wrongFile) problems.file = wrongFile;
    for (const field of CHECKED) {
      setProblem(field, problems[field] ?? null);
    }
    const first = CHECKED.find((field) => problems[field]);
    if (first) {
      if (first === 'guide') get<HTMLDetailsElement>('advanced').open = true;
      input(first).focus();
      return null;
    }
    const { name, address, username, password, output, guide, userAgent } = profile;
    const isXtream = type === 'xtream';
    return {
      type,
      name,
      address: isFile ? '' : address,
      username: isXtream ? username : '',
      password: isXtream ? password : '',
      output,
      guide,
      userAgent,
      ...(isFile && file && { size: file.size }),
    };
  };

  /** Back to the PIN. What was typed in the list stays there for later. */
  const askPin = (problem: TvErrorCode | null) => {
    say('pin-problem', problem && `page.problems.${problem}`);
    show('pin');
  };

  /** The password does not stay in a page that may be left open. */
  const wipe = () => {
    tv.forget();
    listForm.reset();
    sent = null;
    refresh();
    suggestName();
  };

  /** Since when nobody knows whether the TV kept the list. */
  let doubtSince: number | null = null;
  let isInDoubt = false;
  const wipeIfOver = () => {
    if (doubtSince === null || Date.now() - doubtSince < SESSION_MS) return;
    doubtSince = null;
    wipe();
  };

  /** What was typed waits for the user, but not in a page that was left open. */
  const wipeLater = () => {
    doubtSince = doubtSince ?? Date.now();
    setTimeout(wipeIfOver, SESSION_MS);
  };

  /** Without an answer there is no use in asking for the PIN, which may not be there. */
  const lose = (reason: 'unreachable' | 'taken' | 'confirming') => {
    if (reason === 'confirming') {
      // It may only be the Wi-Fi, and the list may still need a correction.
      isInDoubt = true;
      wipeLater();
    }
    say('lost-title', `page.lost.${reason}`);
    say('lost-detail', `page.lost.${reason}Detail`);
    show('lost');
  };

  const fail = async (error: unknown) => {
    const code = codeOf(error);
    // Trying again does not turn what probably went well into a failure.
    if (code === 'unreachable' && isInDoubt) return lose('confirming');
    if (code === 'unreachable' || code === 'taken') return lose(code);
    if (code === 'pin' && error instanceof TvError) await sleep(error.wait);
    if (code === 'closed') {
      tv.forget();
      wipeLater();
    }
    pin = '';
    askPin(code);
    input('pin').select();
  };

  const finish = () => {
    wipe();
    show('done');
  };

  const upload = async () => {
    const file = sent;
    if (file) {
      show('sending');
      const progress = get<HTMLProgressElement>('progress');
      try {
        await tv.upload(file, (bytes) => {
          progress.value = bytes / file.size;
        });
        return finish();
      } catch {
        // Only another file, from the start, helps.
      }
    }
    tv.forget();
    show('stopped');
  };

  /**
   * Goes on from where the TV is, and waits for what the user decides there.
   * `lost`: a list was sent, but nobody knows whether it arrived.
   */
  const follow = async (after: 'start' | 'sent' | 'lost'): Promise<void> => {
    let answeredAt = Date.now();
    let isWaiting = false;
    for (;;) {
      let state: TvState | null = null;
      try {
        state = await tv.state();
        answeredAt = Date.now();
      } catch (error) {
        if (codeOf(error) !== 'unreachable') return fail(error);
        // The TV closes this page soon after the user confirms, and a phone
        // that was asleep only finds out later.
        if (Date.now() - answeredAt >= LOST_MS) {
          return lose(isWaiting || after === 'sent' ? 'confirming' : 'unreachable');
        }
      }
      if (state === 'done') return finish();
      if (state === 'sending') return upload();
      if (state === 'code') return fail(new TvError('unpaired'));
      if (state === 'filling') {
        const isDiscarded = isWaiting || after === 'sent';
        say(
          'list-problem',
          isDiscarded ? 'page.discarded' : after === 'lost' ? 'page.notArrived' : null,
        );
        return show('list');
      }
      if (state === 'waiting' && !isWaiting) {
        show('waiting');
        isWaiting = true;
      }
      await sleep(POLL_MS);
    }
  };

  /** Connects, or goes on if the TV already knows this page. */
  const begin = async () => {
    show('connecting');
    try {
      const isKnown = await tv.connect();
      isInDoubt = false;
      // The TV may have started again since the last time.
      if (!isKnown) {
        if (!/^\d{6}$/.test(pin)) {
          if ((await tv.state()) !== 'code') return lose('taken');
          return askPin(null);
        }
        await tv.pair(pin);
      }
      doubtSince = null;
      pin = '';
      input('pin').value = '';
      await follow('start');
    } catch (error) {
      await fail(error);
    }
  };

  /** The key, or null after showing what is wrong. */
  const readKey = (): string | null => {
    const key = input('key').value.trim();
    const isKey = /^[\w.~+/=-]{8,256}$/.test(key);
    setProblem('key', key === '' ? 'page.noKey' : isKey ? null : 'page.badKey');
    if (!isKey) input('key').focus();
    return isKey ? key : null;
  };

  /** Sends the list or the key, and says what to do next. */
  const deliver = async (content: ReceivedList | string) => {
    const before = sent;
    sent = input('file').files?.[0] ?? null;
    say('waiting-problem', null);
    try {
      await (typeof content === 'string' ? tv.sendKey(content) : tv.sendList(content));
    } catch (error) {
      const code = codeOf(error);
      // It may have arrived, and only the answer was lost.
      if (code === 'unreachable') return follow('lost');
      if (code !== 'waiting' && code !== 'unknown') return fail(error);
      sent = before;
      if (code === 'waiting') say('waiting-problem', 'page.stillAsking');
      else if ((await tv.state()) === 'filling') {
        return say('send-problem', 'page.problems.unknown');
      }
    }
    return follow('sent');
  };

  let isSending = false;
  const send = async () => {
    // The button stays, or it would lose the focus.
    if (isSending) return;
    isSending = true;
    const button = get('send');
    say('send-problem', null);
    try {
      const content = asks === 'key' ? readKey() : await readList();
      if (content === null) return;
      say('list-problem', null);
      button.textContent = t('page.sendingNow');
      button.setAttribute('aria-busy', 'true');
      await deliver(content);
    } catch (error) {
      await fail(error);
    } finally {
      isSending = false;
      button.textContent = t('page.send');
      button.removeAttribute('aria-busy');
    }
  };

  pinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    pin = input('pin').value.replace(/\D/g, '');
    if (pin.length === 6) void begin();
    else say('pin-problem', 'page.problems.shortPin');
  });
  // A phone that was asleep does not count the time.
  document.addEventListener('visibilitychange', wipeIfOver);
  // Leaving a field may show a text above the button, which would then move
  // away in the middle of the click. So the click does not leave the field.
  get('send').addEventListener('mousedown', (event) => event.preventDefault());
  get('retry').addEventListener('click', () => void begin());
  listForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void send();
  });
  listForm.addEventListener('input', (event) => {
    refresh();
    // What is being fixed is no longer wrong until the next try.
    const { id } = event.target as HTMLElement;
    if (document.getElementById(`${id}-problem`)) setProblem(id, null);
    if (id === 'address') say('address-note', null);
    if (id === 'file' || (event.target as HTMLInputElement).name === 'type') suggestName();
  });
  listForm.addEventListener('change', (event) => {
    const { id } = event.target as HTMLElement;
    if (id === 'address') tidyAddress();
    // What was not filled in yet is only missing when the user sends it.
    const field = CHECKED.find((name) => name === id);
    if (!field || field === 'file' || input(id).value === '') return;
    setProblem(field, problemsOf(profileNow())[field] ?? null);
  });
  get('use-account').addEventListener('click', () => {
    const account = accountIn(input('address').value);
    if (!account) return;
    (listForm.querySelector('[value="xtream"]') as HTMLInputElement).checked = true;
    for (const field of ['address', 'username', 'password'] as const) {
      input(field).value = account[field] ?? '';
      setProblem(field, null);
    }
    refresh();
    input('address').focus();
  });
  get('reveal').addEventListener('click', () => {
    const isVisible = input('password').type === 'password';
    input('password').type = isVisible ? 'text' : 'password';
    get('reveal').textContent = t(isVisible ? 'page.hide' : 'page.show');
  });

  if (asks === 'file') get('list-title').textContent = t('page.fileAgain');
  refresh();
  suggestName();
  await begin();
}
