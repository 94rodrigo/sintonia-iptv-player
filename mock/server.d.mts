import type { IncomingMessage, Server } from 'node:http';

export const REQUIRED_USER_AGENT: string;
export function createMockServer(options: {
  mediaDir: string;
  token?: string;
  onReport?: (report: unknown) => void;
  onRequest?: (request: IncomingMessage) => void;
  now?: () => number;
}): Server;
