import 'virtual:polyfills';
import type { ImportRequest } from '../data/protocol';
import { answer } from './answer';

self.onmessage = ({ data }: MessageEvent<ImportRequest>) => {
  void answer(data, (message) => self.postMessage(message));
};
