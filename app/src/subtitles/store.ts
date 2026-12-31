import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { openSubtitles, read, transact } from '../data/database';
import type { Session } from './opensubtitles';
import type { Hit } from './provider';
import type { SubdlAccount } from './subdl';

/** What the user chose for a film or episode. */
export interface Choice {
  /** The list, and the film or episode in it. */
  title: string;
  list: string;
  hit: Hit;
  /** Seconds. Positive shows the text later. */
  delay: number;
  /** The user turned it off, and may want it back. */
  isOff: boolean;
}

interface FileRecord {
  key: string;
  data: Uint8Array;
  /** The last list where it was used: what the user watched goes away with the list. */
  list: string;
  at: number;
}

/** Around 30 KB each. The TV gives 36 MB to the whole app. */
const MAX_FILES = 60;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_CHOICES = 300;
const SESSION = 'opensubtitles';
const SUBDL = 'subdl';

export const keyOf = ({ provider, id }: Hit): string => `${provider} ${id}`;

/** The subtitles that were downloaded, and the account of the user. */
export class SubtitleStore {
  private constructor(private readonly database: IDBDatabase) {}

  static async open(name?: string): Promise<SubtitleStore> {
    return new SubtitleStore(await openSubtitles(name));
  }

  /** Null when it is not here. Counts as used now, so it stays for longer. */
  async file(hit: Hit, list: string): Promise<string | null> {
    const found = await read<FileRecord>(this.database, 'files', keyOf(hit));
    if (!found) return null;
    // Without room even for this, it is still good to show.
    transact<undefined>(this.database, 'files', 'readwrite', (transaction) => {
      transaction.objectStore('files').put({ ...found, list, at: Date.now() });
    }).catch(() => undefined);
    return strFromU8(inflateSync(found.data));
  }

  /** Those that were not used for longer make room. */
  saveFile(hit: Hit, text: string, list: string): Promise<void> {
    const data = deflateSync(strToU8(text));
    const record: FileRecord = { key: keyOf(hit), data, list, at: Date.now() };
    return transact<undefined>(this.database, 'files', 'readwrite', (transaction) => {
      const files = transaction.objectStore('files');
      files.put(record);
      let count = 0;
      let size = 0;
      const newest = files.index('at').openCursor(null, 'prev');
      newest.onsuccess = () => {
        const cursor = newest.result;
        if (!cursor) return;
        count += 1;
        size += (cursor.value as FileRecord).data.length;
        if (count > MAX_FILES || size > MAX_BYTES) cursor.delete();
        cursor.continue();
      };
    });
  }

  /** Those that can be shown again without counting in the quota. */
  savedKeys(): Promise<string[]> {
    return transact<string[]>(this.database, 'files', 'readonly', (transaction, done) => {
      const request = transaction.objectStore('files').getAllKeys() as IDBRequest<string[]>;
      request.onsuccess = () => done(request.result);
    });
  }

  async choice(title: string): Promise<Choice | null> {
    return (await read<Choice>(this.database, 'choices', title)) ?? null;
  }

  /** The oldest ones make room. */
  saveChoice(choice: Choice): Promise<void> {
    return transact<undefined>(this.database, 'choices', 'readwrite', (transaction) => {
      const choices = transaction.objectStore('choices');
      choices.put({ ...choice, at: Date.now() });
      const count = choices.count();
      count.onsuccess = () => {
        let extra = count.result - MAX_CHOICES;
        if (extra <= 0) return;
        const oldest = choices.index('at').openKeyCursor();
        oldest.onsuccess = () => {
          const cursor = oldest.result;
          if (!cursor || extra <= 0) return;
          extra -= 1;
          choices.delete(cursor.primaryKey);
          cursor.continue();
        };
      };
    });
  }

  /** What was chosen and downloaded in the lists that are gone says what the user watched. */
  keepLists(lists: readonly string[]): Promise<void> {
    return transact<undefined>(this.database, ['choices', 'files'], 'readwrite', (transaction) => {
      const used = new Set<string>();
      const choices = transaction.objectStore('choices').openCursor();
      const clearFiles = () => {
        const files = transaction.objectStore('files').openCursor();
        files.onsuccess = () => {
          const cursor = files.result;
          if (!cursor) return;
          const { key, list } = cursor.value as FileRecord;
          if (!lists.includes(list) && !used.has(key)) cursor.delete();
          cursor.continue();
        };
      };
      choices.onsuccess = () => {
        const cursor = choices.result;
        if (!cursor) {
          clearFiles();
          return;
        }
        const { list, hit } = cursor.value as Choice;
        if (lists.includes(list)) used.add(keyOf(hit));
        else cursor.delete();
        cursor.continue();
      };
    });
  }

  async session(): Promise<Session | null> {
    return (await read<Session>(this.database, 'accounts', SESSION)) ?? null;
  }

  saveSession(session: Session): Promise<void> {
    return transact<undefined>(this.database, 'accounts', 'readwrite', (transaction) => {
      transaction.objectStore('accounts').put(session, SESSION);
    });
  }

  async subdl(): Promise<SubdlAccount | null> {
    return (await read<SubdlAccount>(this.database, 'accounts', SUBDL)) ?? null;
  }

  /** Null erases it. */
  saveSubdl(account: SubdlAccount | null): Promise<void> {
    return transact<undefined>(this.database, 'accounts', 'readwrite', (transaction) => {
      const accounts = transaction.objectStore('accounts');
      if (account) accounts.put(account, SUBDL);
      else accounts.delete(SUBDL);
    });
  }
}
