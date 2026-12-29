/**
 * Identifies a list. Says nothing of its address, and the time in front keeps
 * the lists in the order in which they were added.
 */
export function newId(now = Date.now()): string {
  const random = [...crypto.getRandomValues(new Uint8Array(8))];
  return `${now.toString(36)}-${random.map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
