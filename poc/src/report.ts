export type Status = 'ok' | 'fail' | 'info';

export interface Result {
  id: string;
  label: string;
  status: Status;
  detail: string;
  at?: string;
  data?: unknown;
}

export const SERVER = __TEST_SERVER__;
export const SERVICE = 'luna://com.sintonia.poc.service';
const STORAGE_KEY = 'results';
const REQUEST_TIMEOUT_MS = 10_000;

/** The user gave up on the test. */
export class Cancelled extends Error {
  override name = 'Cancelled';
}

export const errorText = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Rejects as soon as the test is cancelled. */
export function orCancel<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new Cancelled());
    if (signal.aborted) cancel();
    signal.addEventListener('abort', cancel);
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

/** Request to the test server that never hangs, for instance behind a firewall. */
export async function request(path: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(SERVER + path, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export const serverResponds = () =>
  request('/cors').then(
    (response) => response.ok,
    () => false,
  );

/** Asks the computer to open a port of this TV. */
export async function probeFromComputer(port: number): Promise<string> {
  try {
    const response = await request(`/probe?port=${port}&token=${__TEST_TOKEN__}`);
    return ((await response.json()) as { result: string }).result;
  } catch (error) {
    return errorText(error);
  }
}

export function loadResults(): Result[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as Result[]) : [];
  } catch {
    return [];
  }
}

let queue: Promise<unknown> = Promise.resolve();

/** Keeps the results on the TV and on the computer, one request at a time. */
export function saveResults(results: Result[]): Promise<boolean> {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(results));
  const send = () =>
    // Plain text avoids a CORS preflight.
    request(`/report?token=${__TEST_TOKEN__}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ userAgent: navigator.userAgent, results }),
    }).then(
      (response) => response.ok,
      () => false,
    );
  const sent = queue.then(send);
  queue = sent;
  return sent;
}
