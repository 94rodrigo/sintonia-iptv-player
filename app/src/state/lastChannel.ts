import type { Origin } from '../domain/marks';
import { readSetting, writeSetting } from '../data/settings';

/** Where a channel is. The place alone changes when the list is updated. */
export interface Place {
  id: string;
  index: number;
  /** Version of the list in which the place is right. */
  generation: number;
}

export interface LastChannel extends Place {
  list: string;
  category: string | null;
  /** Where it is in the list, when it was watched among the favorites. */
  origin?: Origin | undefined;
  at: number;
}

const isPlace = (value: Partial<LastChannel>): boolean =>
  typeof value.id === 'string' &&
  Number.isInteger(value.index) &&
  typeof value.generation === 'number' &&
  typeof value.at === 'number' &&
  (value.category === null || typeof value.category === 'string') &&
  (value.origin === undefined || Number.isInteger(value.origin?.index));

/** For when the TV has no room to save it: it lasts until the app ends. */
let unsaved: string | null = null;

function parse(text: string | null, list: string | null): LastChannel | null {
  try {
    const value = JSON.parse(text ?? 'null') as LastChannel | null;
    return value !== null && value.list === list && isPlace(value) ? value : null;
  } catch {
    return null;
  }
}

/** The last channel that was watched in this list, or null. */
export const readLastChannel = (list: string | null): LastChannel | null =>
  parse(unsaved ?? readSetting('channel'), list);

export function writeLastChannel(channel: LastChannel): void {
  const text = JSON.stringify(channel);
  writeSetting('channel', text);
  unsaved = readSetting('channel') === text ? null : text;
}

/** What was watched goes away with the list. */
export function forgetChannel(list: string): void {
  if (parse(unsaved, list)) unsaved = null;
  if (parse(readSetting('channel'), list)) writeSetting('channel', null);
}
