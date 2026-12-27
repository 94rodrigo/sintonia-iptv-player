/** Why a list could not be read or saved. Each one has its own message. */
export type FailureCode =
  | 'offline'
  | 'timeout'
  | 'unavailable'
  | 'interrupted'
  | 'credentials'
  | 'expired'
  /** The answer is not a list, a panel or a guide. */
  | 'format'
  | 'empty'
  /** Beyond any real list, or made to exhaust the TV. */
  | 'too-large'
  | 'storage'
  /** The stored list was replaced or deleted while it was being read. */
  | 'outdated'
  | 'cancelled'
  | 'service'
  | 'unknown';

/**
 * Carries only the code and the HTTP status. The original error stays out: it
 * may name an address with the password in it.
 */
export class Failure extends Error {
  override name = 'Failure';

  constructor(
    readonly code: FailureCode,
    readonly status: number | null = null,
  ) {
    super(status === null ? code : `${code} (HTTP ${status})`);
  }
}

export function toFailure(error: unknown): Failure {
  if (error instanceof Failure) return error;
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'QuotaExceededError') return new Failure('storage');
  if (name === 'AbortError') return new Failure('cancelled');
  if (name === 'NotAList' || name === 'NotJson') return new Failure('format');
  return new Failure('unknown');
}
