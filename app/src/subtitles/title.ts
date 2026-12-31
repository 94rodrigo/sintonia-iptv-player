/** No name of a film is longer. */
const MAX_NAME = 300;
/** What lists add to a name, and no name has at its end. */
const TAG = [
  'dublado',
  'dublada',
  'legendado',
  'legendada',
  'dual(?:[\\s-]*[aá]udio)?',
  'hdcam',
  'hdts',
  '4k',
  'uhd',
  'fhd',
  'hd',
  'sd',
  'hdr(?:10)?',
  '\\d{3,4}p',
  '[hx]\\.?26[45]',
  'hevc',
  'web-?dl',
  'web-?rip',
  'blu-?ray',
].join('|');
/** These are also words, as in "A Última Sessão de Cinema": only in capitals they are tags. */
const WORD_TAG = 'DUB|LEG|NACIONAL|CINEMA|CAM|MULTI';
const COUNTRY = 'BR|PT|EN|US|UK|ES|LA|FR|DE|AR|4K|VOD';

const TAGS = new RegExp(`[\\s._-]+(?:${TAG})$`, 'i');
const WORD_TAGS = new RegExp(`[\\s._-]+(?:${WORD_TAG})$`);
/** Countries and qualities that some lists put in front, always in capitals. */
const PREFIX = new RegExp(`^(?:(?:${COUNTRY})\\s*[:|-]\\s+|\\|[^|]{1,12}\\|\\s*)`);
/** In brackets, in front. Anything else there is of the name, as in "[REC] 2". */
const FIRST_TAG = new RegExp(`^[[(](?:${TAG}|${WORD_TAG}|${COUNTRY}|L|D)[\\])]\\s*(?=\\S)`, 'i');
/** After the name. Not in the middle of a word, as in "(Des)encanto". */
const REMARK = /(\S)\s*(?:\[[^[\]]*\]|\([^()]*\))(?=$|[\s([._-])/g;
const EPISODE = /[\s._-]+(?:s\d{1,2}(?:\s*e\d{1,4})?|t\d{1,2}(?:\s*e\d{1,4})?|\d{1,2}x\d{1,4})$/i;
const YEAR = /[\s-]*[([]?\b((?:19|20)\d\d)\b[)\]]?$/;

/** Without what the lists put around the name. */
function strip(name: string): string {
  let title = name.trim();
  // In a list all in capitals, they say nothing.
  const hasSmall = title !== title.toUpperCase();
  for (let before = ''; before !== title;) {
    before = title;
    let shorter = title.replace(FIRST_TAG, '').replace(PREFIX, '').replace(TAGS, '');
    if (hasSmall) shorter = shorter.replace(WORD_TAGS, '');
    shorter = shorter.replace(EPISODE, '').trim();
    // A film may be called just "Cinema" or "4K".
    if (shorter !== '') title = shorter;
  }
  return title;
}

/** The name of a film or series as other people know it, with its year. */
export function cleanTitle(
  name: string,
  year: number | null,
): { title: string; year: number | null } {
  const inside = /[([]((?:19|20)\d\d)[)\]]/.exec(name)?.[1];
  let known = inside === undefined ? year : Number(inside);
  let title = name.slice(0, MAX_NAME).trim();
  for (let before = ''; before !== title;) {
    before = title;
    title = title.replace(REMARK, '$1');
  }
  title = strip(title);
  // "Blade Runner 2049" is a name, and "Duna - 2021" is a name and a year.
  const end = YEAR.exec(title);
  const last = end ? Number(end[1]) : null;
  const isDashed = /\s-\s*(?:19|20)\d\d$/.test(title);
  if (end && end.index > 0 && (isDashed || last === known)) {
    title = strip(title.slice(0, end.index));
    known = known ?? last;
  }
  return { title: title.replace(/\s+/g, ' ').trim() || name.trim(), year: known };
}
