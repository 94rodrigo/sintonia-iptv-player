import type { IncomingMessage, ServerResponse } from 'node:http';

export interface MockSubtitles {
  calls: { method: string; path: string; query: string }[];
  handle(request: IncomingMessage, response: ServerResponse, address: string): Promise<void>;
}

export const UNKNOWN: string;
export const SUBDL_KEY: string;
export const SUBTITLES_PATH: string;
export function subtitleFile(language: 'pt-br' | 'en', first?: string): string;
export function createMockSubtitles(options?: {
  free?: number;
  registered?: number;
}): MockSubtitles;
export function redirectSubtitles(origin: string): string;
