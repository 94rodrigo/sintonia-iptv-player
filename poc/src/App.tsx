import { useCallback, useEffect, useRef, useState } from 'react';
import { leaveApp, onBack } from '../../app/src/platform/back';
import { KEY } from '../../app/src/platform/keys';
import { subscribeLuna, type LunaReply } from '../../app/src/platform/luna';
import { keepFocus } from '../../app/src/ui/focus/keepFocus';
import { runAutomatic } from './automatic';
import { checkInterruption, interrupt, runData } from './data';
import {
  measurePlayback,
  PLAYBACK_TESTS,
  watchSuspension,
  type PlaybackTest,
  type VideoElement,
} from './playback';
import {
  Cancelled,
  errorText,
  loadResults,
  orCancel,
  probeFromComputer,
  saveResults,
  SERVER,
  serverResponds,
  SERVICE,
  sleep,
  type Result,
  type Status,
} from './report';

const STATUS_TEXT: Record<Status, string> = { ok: 'OK', fail: 'FALHOU', info: 'INFO' };
const MENU = [
  '1. Testes automáticos',
  '2. Vídeos',
  '3. Conexão pelo celular',
  '4. Sair e voltar',
  '5. Teclas do controle',
  '6. Rever resultados',
  '7. Importação grande (Fase 3)',
  '8. Fechar no meio da importação (Fase 3)',
];
/** Where the focus starts: the tests of the current phase. */
const FIRST = 6;
const NO_SERVER =
  'A TV não alcança o computador. Confira o passo 3 do roteiro (firewall) e se "npm run poc" está aberto. Depois tente de novo.';
const SUSPENSION = { id: 'suspension', label: 'Sair do app e voltar' };
/** Set while the app is hidden: still there on opening means the TV ended it. */
const HIDDEN_KEY = 'hidden-at';
/** An OK meant for the previous screen must not answer this one. */
const GUARD_MS = 800;
const CONFIRM_BACK_MS = 4000;

interface Question {
  text: string;
  answers: string[];
}

interface Answers {
  [key: string]: string;
}

/** Only called by events and tests, never while rendering. */
const now = () => Date.now();

/** Arrows walk through the buttons in screen order. Enough for this tool. */
function moveFocus(event: KeyboardEvent) {
  const forward = event.keyCode === KEY.down || event.keyCode === KEY.right;
  const backward = event.keyCode === KEY.up || event.keyCode === KEY.left;
  // A held OK would click again and again.
  if (event.keyCode === KEY.ok && event.repeat) event.preventDefault();
  if (!forward && !backward) return;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  if (buttons.length === 0) return;
  event.preventDefault();
  const index = buttons.findIndex((button) => button === document.activeElement);
  const next = index < 0 ? 0 : (index + (forward ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
}

/** Shows that a long step is still going. */
function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return seconds < 3 ? null : <span className="poc__elapsed"> há {seconds} s</span>;
}

/** Results of an earlier opening, plus what the TV did to the app meanwhile. */
function restoreResults(): Result[] {
  const saved = loadResults();
  const hiddenAt = Number(localStorage.getItem(HIDDEN_KEY));
  localStorage.removeItem(HIDDEN_KEY);
  if (!hiddenAt) return saved;
  const seconds = Math.round((now() - hiddenAt) / 1000);
  const ended: Result = {
    ...SUSPENSION,
    status: 'info',
    detail: `a TV encerrou o app em segundo plano; reaberto depois de ${seconds} s`,
    at: new Date().toISOString(),
  };
  return [...saved.filter(({ id }) => id !== ended.id), ended];
}

export function App() {
  const [results, setResults] = useState<Result[]>(restoreResults);
  const [message, setMessage] = useState('Verificando o acesso ao computador...');
  const [notice, setNotice] = useState('');
  // Until the check for an interrupted import ends: other tests use the same lists.
  const [busy, setBusy] = useState(true);
  const [question, setQuestion] = useState<Question | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const [showSubtitle, setShowSubtitle] = useState(false);
  const [sent, setSent] = useState<boolean | null>(null);
  const video = useRef<VideoElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const questionText = useRef<HTMLParagraphElement>(null);
  const menu = useRef<HTMLElement>(null);
  const reply = useRef<(answer: string) => void>(() => undefined);
  const collected = useRef<Result[]>(results);
  const next = useRef(FIRST);
  const readyAt = useRef(0);
  const back = useRef<() => void>(() => void leaveApp());

  useEffect(() => onBack(() => back.current()), []);
  useEffect(() => keepFocus(), []);
  useEffect(() => {
    document.addEventListener('keydown', moveFocus);
    return () => document.removeEventListener('keydown', moveFocus);
  }, []);
  useEffect(() => {
    void serverResponds().then((responds) =>
      setMessage(
        responds ? 'Fase 3: faça os testes 7 e 8. Os testes de 1 a 5 são da Fase 1.' : NO_SERVER,
      ),
    );
    if (collected.current.length > 0) void saveResults(collected.current).then(setSent);
  }, []);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [results]);
  useEffect(() => {
    readyAt.current = now() + GUARD_MS;
    // No answer starts selected, so that a stray OK does not choose one.
    if (question) questionText.current?.focus();
    else if (!busy) menu.current?.querySelectorAll('button')[next.current]?.focus();
  }, [busy, question]);

  const add = useCallback((result: Result) => {
    collected.current = [
      ...collected.current.filter(({ id }) => id !== result.id),
      { ...result, at: new Date().toISOString() },
    ];
    setResults(collected.current);
    void saveResults(collected.current).then(setSent);
  }, []);

  useEffect(() => {
    void checkInterruption()
      .then((result) => {
        if (result) add(result);
      })
      .finally(() => setBusy(false));
  }, [add]);

  const ask = async (signal: AbortSignal, text: string, answers: string[]) => {
    const answer = new Promise<string>((resolve) => {
      reply.current = resolve;
    });
    setQuestion({ text, answers });
    try {
      return await orCancel(answer, signal);
    } finally {
      setQuestion(null);
    }
  };

  const run = async (index: number, task: (signal: AbortSignal) => Promise<string>) => {
    const controller = new AbortController();
    let pressedAt = 0;
    back.current = () => {
      if (now() - pressedAt < CONFIRM_BACK_MS) {
        controller.abort();
        return;
      }
      pressedAt = now();
      setNotice('Teste em andamento. Aperte Voltar de novo para cancelar.');
      setTimeout(() => setNotice(''), CONFIRM_BACK_MS);
    };
    setBusy(true);
    next.current = index;
    try {
      setMessage(await task(controller.signal));
      next.current = Math.min(index + 1, MENU.length - 1);
    } catch (error) {
      setMessage(
        error instanceof Cancelled
          ? 'Teste cancelado. O que já foi medido está salvo.'
          : `O teste parou: ${errorText(error)}`,
      );
    } finally {
      setNotice('');
      setShowVideo(false);
      setShowSubtitle(false);
      setBusy(false);
      // A late Back press from the test must not leave the app.
      const allowedAt = now() + 2000;
      back.current = () => {
        if (now() > allowedAt) leaveApp();
      };
    }
  };

  const requireServer = async () => {
    setMessage('Verificando o acesso ao computador...');
    if (!(await serverResponds())) throw new Error(NO_SERVER);
  };

  const automatic = async (signal: AbortSignal) => {
    await requireServer();
    await runAutomatic(signal, setMessage, add);
    return 'Testes automáticos concluídos. Siga para o teste 2.';
  };

  /** Questions about one video, asked while it plays. */
  const askAbout = async (test: PlaybackTest, signal: AbortSignal): Promise<Answers> => {
    const element = video.current;
    const answers: Answers = {
      seen: await ask(signal, 'O que você percebe agora?', [
        'Imagem e som',
        'Só imagem',
        'Só som',
        'Travando ou falhando',
        'Nada',
      ]),
    };
    const yesNo = ['Sim', 'Não'];
    if (test.id === 'hls-vod' || test.id === 'ts-mpegts') {
      const text = 'A legenda amarela aparece por cima da imagem?';
      answers['overlay'] = await ask(signal, text, yesNo);
    }
    if (test.subtitles) {
      const text = 'Há outra legenda, escrita "WebVTT da TV"?';
      answers['webvtt'] = await ask(signal, text, yesNo);
    }
    if (!test.tracks || !element) return answers;
    const { audioTracks } = element;
    if (audioTracks && audioTracks.length > 1) {
      for (let index = 0; index < audioTracks.length; index += 1) {
        const track = audioTracks[index];
        if (track) track.enabled = index === 1;
      }
      const text = 'Troquei o áudio. O som virou um apito contínuo?';
      answers['audioSwitch'] = await ask(signal, text, yesNo);
    }
    const embedded = element.textTracks[0];
    if (embedded) {
      embedded.mode = 'showing';
      const text = 'Em até 5 s, surge uma legenda "Faixa embutida"?';
      answers['embedded'] = await ask(signal, text, yesNo);
    }
    return answers;
  };

  const videos = async (signal: AbortSignal) => {
    await requireServer();
    setShowVideo(true);
    for (const [index, test] of PLAYBACK_TESTS.entries()) {
      const element = video.current;
      if (!element) throw new Error('vídeo indisponível');
      const title = `Vídeo ${index + 1} de ${PLAYBACK_TESTS.length}: ${test.label}`;
      let measured;
      do {
        while (document.hidden) await orCancel(sleep(500), signal);
        setMessage(`${title}. Carregando...`);
        measured = await measurePlayback(element, test, signal, async () => {
          setMessage(title);
          setShowSubtitle(true);
          try {
            return await askAbout(test, signal);
          } finally {
            setShowSubtitle(false);
          }
        });
      } while (measured.interrupted);

      const { started, detail, data } = measured;
      const base = { id: `video-${test.id}`, label: test.label };
      if (!started) {
        add({ ...base, status: test.expectFailure ? 'info' : 'fail', detail, data });
        setMessage(`${title}. Não tocou. Também é um resultado válido, seguindo...`);
        await orCancel(sleep(2000), signal);
        continue;
      }
      const answers = Object.entries(data).filter(([, value]) => typeof value === 'string');
      const seen = String(data['seen']);
      add({
        ...base,
        status: seen === 'Imagem e som' ? 'ok' : 'fail',
        detail: [seen, detail, ...answers.filter(([key]) => EXTRA[key]).map(describe)].join('; '),
        data,
      });
    }
    return 'Vídeos concluídos. Siga para o teste 3.';
  };

  const connection = async (signal: AbortSignal) => {
    const base = { id: 'lan', label: 'Celular ou computador acessa a TV' };
    const data = {
      addresses: [] as string[],
      port: 0,
      visits: 0,
      computer: 'não testado',
      ended: '',
    };
    let pin = '';
    let received: string | null = null;
    let failure: string | null = null;
    const show = () => {
      if (data.port === 0) return;
      const where = data.addresses.map((ip) => `http://${ip}:${data.port}`).join(' ou ');
      setMessage(
        `No celular, com o mesmo Wi-Fi e sem dados móveis, abra ${where || '(a TV não informou o IP)'}. Código: ${pin}`,
      );
    };
    const onEvent = (event: LunaReply) => {
      if (event.returnValue === false) failure = event.errorText ?? 'erro no serviço';
      else if (event['type'] === 'pin') pin = String(event['pin']);
      else if (event['type'] === 'visit') data.visits += 1;
      else if (event['type'] === 'closed') data.ended = String(event['reason']);
      else if (event['type'] === 'received') {
        received = String((event['list'] as { name?: unknown } | null)?.name).slice(0, 40);
      } else if (event['type'] === 'ready') {
        data.addresses = event['addresses'] as string[];
        data.port = Number(event['port']);
        void probeFromComputer(data.port).then((result) => {
          data.computer = result;
        });
      }
      show();
    };
    setMessage('Ligando o serviço na TV...');
    const stop = subscribeLuna(
      `${SERVICE}/pairing`,
      { subscribe: true, language: 'pt-BR' },
      onEvent,
    );
    const isOver = () => received !== null || failure !== null || data.ended !== '';
    const over = async () => {
      while (!isOver()) await orCancel(sleep(200), signal);
      return null;
    };
    try {
      let answer: string | null = null;
      // The way out appears later: an early OK would end the test.
      await Promise.race([over(), orCancel(sleep(45_000), signal)]);
      if (!isOver()) {
        const questionEnd = new AbortController();
        signal.addEventListener('abort', () => questionEnd.abort());
        const options = ['A página não abriu', 'Abriu, mas não enviou'];
        const asked = ask(questionEnd.signal, 'Se não conseguir, diga o motivo:', options);
        answer = await Promise.race([over(), asked]);
        questionEnd.abort();
        asked.catch(() => undefined);
      }
      const reach = `computador: ${data.computer}; visitas: ${data.visits}`;
      if (received !== null) {
        add({ ...base, status: 'ok', detail: `recebeu "${String(received)}"; ${reach}`, data });
        return `A TV recebeu "${String(received)}". Siga para o teste 4.`;
      }
      const reason = answer ?? failure ?? `encerrado (${data.ended})`;
      add({ ...base, status: 'fail', detail: `${reason}; ${reach}`, data });
      return `Não funcionou: ${reason}. Siga para o teste 4.`;
    } finally {
      stop();
    }
  };

  const suspension = async (signal: AbortSignal) => {
    await requireServer();
    setShowVideo(true);
    if (!video.current) throw new Error('vídeo indisponível');
    setMessage(
      'Com o vídeo tocando, aperte Home e abra outro app, como a TV ao vivo. Espere 10 segundos, aperte Home e escolha Sintonia Diagnóstico.',
    );
    const started = now();
    const watch = watchSuspension(
      video.current,
      signal,
      () => localStorage.setItem(HIDDEN_KEY, String(now())),
      () => {
        localStorage.removeItem(HIDDEN_KEY);
        setMessage('Você voltou. Medindo a volta do vídeo...');
      },
    );
    try {
      while (!watch.result()) {
        await orCancel(sleep(300), signal);
        if (!watch.hasLeft() && now() - started > 120_000) {
          const detail = 'inconclusivo: a TV não avisou que o app saiu da tela';
          add({ ...SUSPENSION, status: 'info', detail, data: { events: watch.events } });
          return 'A TV não avisou a saída do app. Isso também foi registrado. Siga para o teste 5.';
        }
      }
      const measured = watch.result();
      const resumeMs = measured?.resumeMs ?? null;
      const answer = await ask(signal, 'O vídeo está tocando agora?', ['Sim', 'Não']);
      const time = resumeMs === null ? 'não voltou em 20 s' : `voltou em ${resumeMs} ms`;
      const service = measured?.service ? 'responde' : 'não responde';
      add({
        ...SUSPENSION,
        status: answer === 'Sim' && resumeMs !== null ? 'ok' : 'fail',
        detail: `${answer}; vídeo ${time}; serviço ${service}`,
        data: { ...measured, answer, events: watch.events },
      });
      return 'Registrado. Siga para o teste 5.';
    } finally {
      watch.stop();
    }
  };

  const remote = async (signal: AbortSignal) => {
    const events: { key: number; type: string; repeat: boolean; at: number }[] = [];
    const record = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const { keyCode, type, repeat } = event;
      events.push({ key: keyCode, type, repeat, at: Math.round(performance.now()) });
    };
    const downs = () => events.filter(({ type }) => type === 'keydown');
    const save = () => {
      const presses = downs().filter(({ key }) => key === KEY.back);
      const repeats = presses.filter(({ repeat }) => repeat).length;
      const codes = [...new Set(downs().map(({ key }) => key))].join(', ');
      add({
        id: 'remote',
        label: 'Teclas do controle',
        status: presses.length > 0 ? 'ok' : 'fail',
        detail: `Voltar: ${presses.length} evento(s), ${repeats} repetido(s); teclas: ${codes}`,
        data: { events: events.slice(0, 500) },
      });
    };
    const phase = async (seconds: number, text: () => string) => {
      const from = events.length;
      setMessage(text());
      while (events.length === from) await orCancel(sleep(100), signal);
      for (let left = seconds; left > 0; left -= 1) {
        setMessage(`${text()} Restam ${left} s.`);
        await orCancel(sleep(1000), signal);
      }
      save();
    };
    window.addEventListener('keydown', record, true);
    window.addEventListener('keyup', record, true);
    try {
      await phase(30, () => {
        const codes = [...new Set(downs().map(({ key }) => key))].join(', ');
        return `Dê um toque em Voltar, sem segurar. Depois aperte setas, números, canal, cores e play. Pule as que não existirem. Recebidas: ${codes}.`;
      });
    } finally {
      window.removeEventListener('keydown', record, true);
      window.removeEventListener('keyup', record, true);
    }
    return 'Todos os testes foram feitos. Agora aperte Voltar e veja o que a TV faz.';
  };

  const data = async (signal: AbortSignal) => {
    await requireServer();
    await runData(signal, setMessage, add);
    return 'Importações concluídas. Siga para o teste 8.';
  };

  const interruption = async (signal: AbortSignal) => {
    await requireServer();
    return interrupt(signal, setMessage, add);
  };

  const review = () => {
    const element = list.current;
    if (!element) return;
    const atEnd = element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
    element.scrollTop = atEnd ? 0 : element.scrollTop + element.clientHeight - 40;
    setMessage('Cada OK em "Rever resultados" mostra a próxima página.');
  };

  const start = (index: number) => {
    if (now() < readyAt.current) return;
    const tasks = [automatic, videos, connection, suspension, remote, null, data, interruption];
    const task = tasks[index];
    if (task) void run(index, task);
    else review();
  };

  const answer = (text: string) => {
    if (now() >= readyAt.current) reply.current(text);
  };

  return (
    <main className="poc">
      <header>
        <h1>Sintonia Diagnóstico</h1>
        <p>
          Computador: {SERVER}.{' '}
          {sent === null
            ? 'Nenhum resultado enviado ainda.'
            : sent
              ? 'Resultados salvos no computador.'
              : 'SEM ACESSO AO COMPUTADOR: os resultados ficam só na TV por enquanto.'}
        </p>
      </header>
      <p className="poc__message" role="status">
        {notice || message}
        {busy && !question && !notice && <Elapsed key={message} />}
      </p>
      <div className="poc__columns">
        <nav ref={menu}>
          {question ? (
            <>
              <p ref={questionText} tabIndex={-1} className="poc__question">
                {question.text} <small>Use as setas para escolher.</small>
              </p>
              {question.answers.map((text) => (
                <button
                  key={text}
                  type="button"
                  className="button"
                  onMouseEnter={(event) => event.currentTarget.focus()}
                  onClick={() => answer(text)}
                >
                  {text}
                </button>
              ))}
            </>
          ) : (
            MENU.map((label, index) => (
              <button
                key={label}
                type="button"
                className="button"
                disabled={busy}
                onMouseEnter={(event) => event.currentTarget.focus()}
                onClick={() => start(index)}
              >
                {label}
              </button>
            ))
          )}
        </nav>
        <section>
          <div className={showVideo ? 'poc__video' : 'poc__video poc__video--hidden'}>
            <video ref={video} />
            {showSubtitle && <p className="poc__subtitle">Legenda do app: ação, coração, ñ, €</p>}
          </div>
          <ul
            ref={list}
            className={showVideo ? 'poc__results poc__results--short' : 'poc__results'}
          >
            {results.map(({ id, label, status, detail }) => (
              <li key={id}>
                <strong className={`poc__status poc__status--${status}`}>
                  {STATUS_TEXT[status]}
                </strong>
                <span>
                  {label}: {detail}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}

/** Answers that the results list spells out. */
const EXTRA: Record<string, string> = {
  overlay: 'legenda do app',
  webvtt: 'WebVTT',
  audioSwitch: 'troca de áudio',
  embedded: 'legenda embutida',
};
const describe = ([key, value]: [string, unknown]) => `${EXTRA[key]}: ${String(value)}`;
