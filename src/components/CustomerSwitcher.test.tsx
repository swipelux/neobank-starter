import { afterEach, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@/test/utils'
import { setSourceOverride } from '@/data'
import type { Customer } from '@/data/types'
import { CustomerSwitcher } from './CustomerSwitcher'

afterEach(() => setSourceOverride(null))

it('lists the customers there are each time it opens, also after a failed load', async () => {
  const user = userEvent.setup()
  const answers: Array<() => Promise<Customer[]>> = [
    () => Promise.reject(new Error('offline')),
    () => Promise.resolve([{ id: 'cus_1' }]),
    () => Promise.resolve([{ id: 'cus_1' }, { id: 'cus_2' }]),
  ]
  renderWithProviders(<CustomerSwitcher trigger={<button type="button">Switch</button>} />, {
    source: { listCustomers: () => answers.shift()!() },
  })
  const reopen = async () => {
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Switch' }))
  }

  await user.click(screen.getByRole('button', { name: 'Switch' }))
  expect(await screen.findByText(/no customers yet/i)).toBeInTheDocument()
  await reopen()
  expect(await screen.findByRole('button', { name: /cus_1/ })).toBeInTheDocument()
  await reopen()
  expect(await screen.findByRole('button', { name: /cus_2/ })).toBeInTheDocument()
})
