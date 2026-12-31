import 'virtual:polyfills';
import type { ImportRequest, RestRequest, SearchRequest } from '../data/protocol';
import { createReceiver } from './receive';

const receive = createReceiver((message) => self.postMessage(message));

self.onmessage = ({ data }: MessageEvent<ImportRequest | SearchRequest | RestRequest>) =>
  receive(data);
