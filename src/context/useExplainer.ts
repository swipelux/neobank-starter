import { useContext } from 'react'
import { ExplainerContext } from './explainer-context'
import type { ExplainerContextValue } from './explainer-context'

export function useExplainer(): ExplainerContextValue {
  const ctx = useContext(ExplainerContext)
  if (!ctx) throw new Error('useExplainer must be used inside <ExplainerProvider>')
  return ctx
}
