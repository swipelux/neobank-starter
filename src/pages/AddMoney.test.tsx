import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@/test/utils'
import { setSourceOverride } from '@/data'
import { Toaster } from '@/components/Toaster'
import { useApp } from '@/context/useApp'
import AddMoney from './AddMoney'

beforeEach(() => vi.stubEnv('VITE_API_TOKEN', ''))
afterEach(() => { cleanup(); setSourceOverride(null); vi.unstubAllEnvs() })

describe('AddMoney', () => {
  it('shows SEPA details and wallet address', async () => {
    renderWithProviders(<AddMoney />)
    expect(await screen.findByText(/IE29/)).toBeInTheDocument()
    expect(screen.getByText(/0x71C9/)).toBeInTheDocument()
  })

  it('shows the new balance after a deposit that completes at once', async () => {
    const user = userEvent.setup()
    let balance = '10.00'
    function Balance() { return <p>balance {useApp().wallet?.balances?.[0]?.amount}</p> }
    renderWithProviders(<><AddMoney /><Balance /></>, {
      source: {
        getWallet: (_, id) => Promise.resolve({ id, balances: [{ amount: balance, currency: 'EUR' }] }),
        topup: () => {
          balance = '1010.00'
          return Promise.resolve({ id: 'tr_1', type: 'onramp', state: 'completed', createdAt: '2026-12-25T10:00:00Z' })
        },
      },
    })
    expect(await screen.findByText('balance 10.00')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /simulate/i }))
    expect(await screen.findByText('balance 1010.00')).toBeInTheDocument()
  })

  it('simulated deposit adds a transfer', async () => {
    const user = userEvent.setup()
    // Toaster mounted alongside: success copy arrives via the notify() slot
    renderWithProviders(<><AddMoney /><Toaster /></>)
    await user.click(await screen.findByRole('button', { name: /simulate/i }))
    expect(await screen.findByText(/deposit created/i)).toBeInTheDocument()
  })
})
