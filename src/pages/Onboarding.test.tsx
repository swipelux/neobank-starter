import { describe, it, expect, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@/test/utils'
import { getSource, setSourceOverride } from '@/data'
import Onboarding from './Onboarding'

afterEach(() => setSourceOverride(null))

describe('Onboarding', () => {
  it('runs the full provisioning chain', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Onboarding />)
    await user.type(screen.getByLabelText(/first name/i), 'Ada')
    await user.type(screen.getByLabelText(/last name/i), 'Lovelace')
    await user.type(screen.getByLabelText(/email/i), 'ada@example.com')
    await user.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText(/account ready/i, undefined, { timeout: 4000 })).toBeInTheDocument()
  })

  it('finishes without an IBAN when no bank offers the account', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Onboarding />)
    // The provider holds this exact source object; make its bank step fail.
    getSource().createAccount = () => Promise.reject(new Error('No bank offers SEPA accounts to this customer.'))
    await user.type(screen.getByLabelText(/first name/i), 'Ada')
    await user.type(screen.getByLabelText(/last name/i), 'Lovelace')
    await user.type(screen.getByLabelText(/email/i), 'ada@example.com')
    await user.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText(/account ready/i, undefined, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByText(/IBAN not opened: No bank offers SEPA accounts/)).toBeInTheDocument()
  })
})
