import type { ImportReply, ImportRequest, SearchReply, SearchRequest } from '../data/protocol';
import { answer } from './answer';
import { Searching } from './search';

/** What a worker does with each message. */
export function createReceiver(reply: (message: ImportReply | SearchReply) => void) {
  let searching: Searching | null = null;
  return (request: ImportRequest | SearchRequest): void => {
    if (request.task === 'search') {
      searching = new Searching(request.database, request.profile, reply);
    } else if (request.task === 'ask') void searching?.ask(request.query);
    else void answer(request, reply);
  };
}
