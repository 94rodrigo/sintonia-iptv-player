/**
 * The browser of the TV is from 2018, and may still move the clock in places
 * that stopped doing it since. Each of them takes the place of one that has had
 * the same time all year since before that. Where the TV is up to date, the
 * result is the same.
 */
const STEADY: Record<string, string> = {
  'America/Sao_Paulo': 'America/Bahia',
  'America/Campo_Grande': 'America/Manaus',
  'America/Cuiaba': 'America/Manaus',
  'America/Asuncion': 'America/Bahia',
  'America/Mexico_City': 'America/Costa_Rica',
  'America/Merida': 'America/Costa_Rica',
  'America/Monterrey': 'America/Costa_Rica',
  'America/Bahia_Banderas': 'America/Costa_Rica',
  'America/Chihuahua': 'America/Costa_Rica',
  'America/Mazatlan': 'America/Phoenix',
  'America/Whitehorse': 'America/Phoenix',
  'America/Dawson': 'America/Phoenix',
  'Asia/Amman': 'Africa/Nairobi',
  'Asia/Damascus': 'Africa/Nairobi',
};

/** The name to format times with. Undefined leaves it to the browser. */
export const steadyZone = (zone: string): string | undefined =>
  Object.hasOwn(STEADY, zone) ? STEADY[zone] : undefined;

export const CHANGED_ZONES = Object.keys(STEADY);
