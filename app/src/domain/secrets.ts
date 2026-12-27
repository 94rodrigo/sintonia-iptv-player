const HIDDEN = '…';
const URL_LIKE = /\b(https?|rtmps?|rtsp|mms|udp):\/\/[^\s"'<>]+/gi;
const ENCODED_URL = /\bhttps?%3a%2f%2f[^\s"'<>]+/gi;
/** Names under which addresses carry an account. */
const NAMES =
  'username|user|password|passwd|pass|pwd|token|key|api_?key|auth|mac|secret|signature|sig';
/** An address without a protocol, or a piece of one. */
const PARAMETER = new RegExp(`\\b(${NAMES})=[^\\s"'<>&]+`, 'gi');
const NAME = new RegExp(`^(${NAMES})$`, 'i');

/** Whether a parameter of an address may hold an account. */
export const isSecretName = (name: string): boolean => NAME.test(name);

/** All the ways in which a value may appear inside an address. */
function forms(secret: string): string[] {
  try {
    const encoded = encodeURIComponent(secret);
    return [secret, encoded, new URLSearchParams({ a: secret }).toString().slice(2)];
  } catch {
    // Text that is not valid Unicode has no encoded form.
    return [secret];
  }
}

function hideUrl(address: string): string {
  try {
    const url = new URL(address);
    return `${url.protocol}//${url.host}/${HIDDEN}`;
  } catch {
    return HIDDEN;
  }
}

/** The part of an address that is safe to show: protocol, server and port. */
export const serverOf = (address: string): string => {
  try {
    const url = new URL(address.trim());
    return `${url.protocol}//${url.host}`;
  } catch {
    return '';
  }
};

/**
 * Every log and every error text goes through here. Of each address only the
 * server is left: providers put the password in the path as well as in the
 * query, and in ways that no list of patterns would cover. `secrets` are the
 * values of the profile in use, hidden wherever they show up.
 */
export function maskSecrets(text: string, secrets: readonly string[] = []): string {
  const values = secrets
    .flatMap(forms)
    // Hiding one or two letters would only ruin the text.
    .filter((secret) => secret.length > 2)
    .sort((a, b) => b.length - a.length);
  // Before the addresses, whose end depends on characters a password may have.
  let masked = text;
  for (const value of values) masked = masked.split(value).join(HIDDEN);
  return masked
    .replace(ENCODED_URL, HIDDEN)
    .replace(URL_LIKE, hideUrl)
    .replace(PARAMETER, (_, name: string) => `${name}=${HIDDEN}`);
}
