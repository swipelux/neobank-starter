import { useContext } from 'react'
import { AppContext } from './app-context'
import type { AppContextValue } from './app-context'

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>')
  return ctx
}
