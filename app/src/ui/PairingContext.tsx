import { createContext, useContext } from 'react';
import type { OpenPairing } from '../platform/pairing';

const PairingContext = createContext<OpenPairing | null>(null);

export const PairingProvider = PairingContext.Provider;

/** Opens the setup by the phone or computer. */
export function usePairing(): OpenPairing {
  const open = useContext(PairingContext);
  if (!open) throw new Error('PairingProvider is missing');
  return open;
}
