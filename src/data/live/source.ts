import { client } from './client'
import {
  accountFromV3, customerFromRow, customerFromV3, destinationFromV3, many, one,
  quoteFromV3, recipientFromV3, transferFromV3, walletFromV3,
  type V3Account, type V3Customer, type V3CustomerRow, type V3Destination,
  type V3Recipient, type V3Transfer,
} from './normalize'
import { executePayout, quoteBankPayout } from './payouts'
import type {
  Account, CreateAccountInput, CreateCustomerInput, CreateRecipientAccountInput,
  CreateRecipientInput, Customer, DataSource, KycSession, PayoutInput,
  PayoutQuoteInput, Quote, Recipient, RecipientAccount, Transfer, TopupInput, Wallet,
} from '../types'

function compact(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== '')
  )
}

const WALLET_CURRENCY = 'USDC'
const LIVE_SANDBOX_TOPUP_CURRENCY = 'USDC'

interface V3SupportedCapability {
  method: string
  accountType: 'pooled' | 'named' | null
  availability: string
  institutions: { id: string; isDefault?: boolean }[]
}

// Issued bank accounts open at a named Bank. Take the customer's default Bank
// for the method from the capabilities it is offered (pooled first).
async function bankInstitution(customerId: string, method: string): Promise<string | undefined> {
  const caps = many<V3SupportedCapability>(await client.get(`/v3/customers/${customerId}/capabilities/supported`))
  const offered = caps.filter(c => c.method === method && c.availability !== 'disabled' && c.institutions.length > 0)
  const cap = offered.find(c => c.accountType === 'pooled') ?? offered[0]
  return (cap?.institutions.find(i => i.isDefault) ?? cap?.institutions[0])?.id
}

// An issued bank account needs a ready capability for its method; the API
// answers with the reason when the customer has none.
async function createBankAccount(customerId: string, input: CreateAccountInput): Promise<Account> {
  const method = input.type ?? 'sepa'
  const institution = await bankInstitution(customerId, method)
  if (!institution) throw new Error(`No bank offers ${method.toUpperCase()} accounts to this customer.`)
  const r = await client.post(`/v3/customers/${customerId}/accounts`, compact({
    origin: 'issued', type: 'bank', method, currency: input.currency ?? 'EUR', country: input.country,
    institution, settlement: { accountId: input.targetWallet },
  }))
  return accountFromV3(one<V3Account>(r))
}

// A SEPA destination needs the bank account's country, which is the IBAN's
// first two letters.
function destinationBody(input: CreateRecipientAccountInput): Record<string, unknown> {
  const details = input.details ?? {}
  const iban = details.iban?.replace(/\s+/g, '')
  return {
    type: input.rail ?? 'sepa',
    currency: details.currency ?? 'EUR',
    details: compact({
      accountHolderName: details.accountHolderName,
      country: details.country ?? iban?.slice(0, 2).toUpperCase(),
      iban,
    }),
  }
}

// INTEGRATION SURFACE — Swipelux API v3. Do not change paths or payload
// shapes when tailoring.
export const liveSource: DataSource = {
  listCustomers: (): Promise<Customer[]> =>
    client.get('/v3/customers', { params: { limit: 50 } })
      .then(r => many<V3CustomerRow>(r).map(customerFromRow)),

  getCustomer: (id): Promise<Customer> =>
    client.get(`/v3/customers/${id}`).then(r => customerFromV3(one<V3Customer>(r))),

  createCustomer: (input: CreateCustomerInput): Promise<Customer> =>
    client.post('/v3/customers', {
      type: 'individual',
      individual: compact({ firstName: input.firstName, lastName: input.lastName, email: input.email, birthDate: input.birthDate, phone: input.phone }),
    }).then(r => customerFromV3(one<V3Customer>(r))),

  // v3 has no "start KYC" call: verification runs through capability tasks.
  // Live mode runs on a sandbox key, where this call approves it at once.
  initiateKyc: (customerId): Promise<KycSession> =>
    client.post(`/v3/sandbox/customers/${customerId}/verification`, { status: 'approved' }).then(() => ({})),

  listWallets: (customerId): Promise<Wallet[]> =>
    client.get(`/v3/customers/${customerId}/accounts`, { params: { type: 'wallet', origin: 'issued', includeBalances: true } })
      .then(r => many<V3Account>(r).map(walletFromV3)),

  getWallet: (customerId, walletId): Promise<Wallet> =>
    client.get(`/v3/customers/${customerId}/accounts/${walletId}`).then(r => walletFromV3(one<V3Account>(r))),

  createWallet: (customerId, chain = 'polygon'): Promise<Wallet> =>
    client.post(`/v3/customers/${customerId}/accounts`, { origin: 'issued', type: 'wallet', currency: WALLET_CURRENCY, network: chain })
      .then(r => walletFromV3(one<V3Account>(r))),

  listAccounts: (customerId): Promise<Account[]> =>
    client.get(`/v3/customers/${customerId}/accounts`, { params: { type: 'bank' } })
      .then(r => many<V3Account>(r).map(accountFromV3)),

  createAccount: createBankAccount,

  listRecipients: (customerId): Promise<Recipient[]> =>
    client.get(`/v3/customers/${customerId}/recipients`).then(r => many<V3Recipient>(r).map(recipientFromV3)),

  // v3 asks how the customer knows the recipient; the app does not collect it.
  createRecipient: (customerId, input: CreateRecipientInput): Promise<Recipient> =>
    client.post(`/v3/customers/${customerId}/recipients`, compact({ relationship: 'other', ...input, type: input.type ?? 'individual' }))
      .then(r => recipientFromV3(one<V3Recipient>(r))),

  // Bank destinations only: the send-to-bank flow never pays a wallet destination.
  listRecipientAccounts: (customerId, recipientId): Promise<RecipientAccount[]> =>
    client.get(`/v3/customers/${customerId}/recipients/${recipientId}/destinations`)
      .then(r => many<V3Destination>(r).filter(d => d.type !== 'wallet').map(destinationFromV3)),

  createRecipientAccount: (customerId, recipientId, input: CreateRecipientAccountInput): Promise<RecipientAccount> =>
    client.post(`/v3/customers/${customerId}/recipients/${recipientId}/destinations`, destinationBody(input))
      .then(r => destinationFromV3(one<V3Destination>(r))),

  listTransfers: (customerId): Promise<Transfer[]> =>
    client.get('/v3/transfers', { params: { customerId, limit: 50 } }).then(r => many<V3Transfer>(r).map(transferFromV3)),

  getTransfer: (id): Promise<Transfer> =>
    client.get(`/v3/transfers/${id}`).then(r => transferFromV3(one<V3Transfer>(r))),

  createPayoutQuote: (input: PayoutQuoteInput): Promise<Quote> =>
    quoteBankPayout(input).then(quoteFromV3),

  createPayout: (input: PayoutInput): Promise<Transfer> =>
    executePayout(input).then(transferFromV3),

  // The top-up answers with a short receipt; read the transfer it created.
  topup: (input: TopupInput): Promise<Transfer> =>
    client.post(`/v3/sandbox/accounts/${input.walletId}/topup`, {
      amount: String(input.amount ?? 1000), currency: LIVE_SANDBOX_TOPUP_CURRENCY,
    }).then(r => liveSource.getTransfer(one<{ id: string }>(r).id)),
}
