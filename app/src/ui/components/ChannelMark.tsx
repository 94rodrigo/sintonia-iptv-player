import { Picture } from './Picture';

const INKS = ['#7d3b34', '#2f5d62', '#4b3f72', '#8a6a2f', '#33567d', '#5c6b3c'];

/** Always the same color for the same name. */
function inkOf(name: string): string {
  let sum = 0;
  for (let index = 0; index < name.length; index += 1) sum += name.charCodeAt(index);
  return INKS[sum % INKS.length] ?? '';
}

const initial = (word: string | undefined): string => Array.from(word ?? '')[0] ?? '';

/** What many channels have at the end, and says nothing of which one it is. */
const QUALITY = /^(sd|hd|fhd|uhd|4k|8k|h\.?26[45]|hevc)$/i;

/** The logo of a channel, or two letters while there is none. */
export function ChannelMark({ name, logo = '' }: { name: string; logo?: string }) {
  const all = name.split(' ').filter((word) => /^[\p{L}\d]/u.test(word));
  const telling = all.filter((word) => !QUALITY.test(word));
  const words = telling.length > 0 ? telling : all;
  const letters =
    words.length > 1 ? initial(words[0]) + initial(words[words.length - 1]) : initial(name);
  return (
    <span className="mark" style={{ background: inkOf(name) }} aria-hidden="true">
      <Picture address={logo}>{letters}</Picture>
    </span>
  );
}
