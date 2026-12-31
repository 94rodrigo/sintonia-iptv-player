import type {
  ImportReply,
  ImportRequest,
  RestRequest,
  SearchReply,
  SearchRequest,
} from '../data/protocol';
import { answer } from './answer';
import { Rest } from './rest';
import { Searching } from './search';

/** What a worker does with each message. */
export function createReceiver(reply: (message: ImportReply | SearchReply) => void) {
  let searching: Searching | null = null;
  const rest = new Rest();
  return (request: ImportRequest | SearchRequest | RestRequest): void => {
    if (request.task === 'search') {
      searching = new Searching(request.database, request.profile, reply);
    } else if (request.task === 'ask') void searching?.ask(request.query);
    else if (request.task === 'rest') rest.ask(request.ms);
    else void answer(request, reply, rest.take);
  };
}
