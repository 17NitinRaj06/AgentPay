import { createContext, useContext } from 'react'

import type { VaultState } from '../hooks/useVaultOverview'

export interface VaultContextValue extends VaultState {
  reload: () => Promise<void>
}

export const VaultContext = createContext<VaultContextValue | null>(null)

export function useVault(): VaultContextValue {
  const context = useContext(VaultContext)
  if (!context) {
    throw new Error('useVault must be used inside the app shell')
  }
  return context
}
