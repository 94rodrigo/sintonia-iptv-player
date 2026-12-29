import { useEffect } from 'react';
import { normalizeInput } from '../../platform/input';
import { keepFocus } from './keepFocus';
import { installPointer } from './pointer';
import { installSpatialNavigation } from './spatial';

/** The remote for the whole app: arrows, pointer and a focus that never gets lost. */
export function useInput(): void {
  useEffect(() => normalizeInput(), []);
  useEffect(() => keepFocus(), []);
  useEffect(() => installPointer(), []);
  useEffect(() => installSpatialNavigation(), []);
}
