// v3 moves money in two steps: POST /v3/quotes prices it against one of the
// customer's capabilities, POST /v3/transfers executes that quote.
import { client } from './client'
import { many, one, type V3Account, type V3Quote, type V3Transfer } from './normalize'
import { outcomeUnknown, quoteExpired } from './retries'
import type { PayoutInput, PayoutQuoteInput } from '../types'

interface V3Capability {
  id: string
  method: string
  accountType: 'pooled' | 'named' | null
  status: string
}

interface QuoteRequest {
  customerId: string
  capabilityId: string
  fromWalletId: string
  amount: number
  currency: string
  destinationId: string
  toCurrency: string
}

function requireCustomer(customerId: string | undefined): string {
  if (!customerId) throw new Error('A v3 quote needs the customer id.')
  return customerId
}

// The app pays out to SEPA destinations, so a bank payout is priced against
// the customer's ready SEPA capability (pooled first). With none ready, ask for
// sepa_pooled and let the API answer with its reason.
async function sepaCapabilityId(customerId: string): Promise<string> {
  const caps = many<V3Capability>(await client.get(`/v3/customers/${customerId}/capabilities`))
  const ready = caps.filter(c => c.method === 'sepa' && c.status === 'ready')
  return (ready.find(c => c.accountType === 'pooled') ?? ready[0])?.id ?? 'sepa_pooled'
}

function postQuote(q: QuoteRequest): Promise<V3Quote> {
  return client.post('/v3/quotes', {
    customerId: q.customerId,
    capabilityId: q.capabilityId,
    in: { amount: String(q.amount), currency: q.currency, accountId: q.fromWalletId },
    out: { currency: q.toCurrency },
    destinationId: q.destinationId,
  }).then(r => one<V3Quote>(r))
}

export async function quoteBankPayout(input: PayoutQuoteInput): Promise<V3Quote> {
  const customerId = requireCustomer(input.customerId)
  return postQuote({
    customerId,
    capabilityId: await sepaCapabilityId(customerId),
    fromWalletId: input.fromWalletId,
    amount: input.amount,
    currency: input.currency ?? 'USDC',
    destinationId: input.toAccountId,
    toCurrency: input.toCurrency,
  })
}

// v3 has no raw-address payout. A send to a bare wallet address goes to an
// external wallet account the customer owns, reused when it already exists.
async function externalWalletId(customerId: string, from: V3Account, address: string): Promise<string> {
  const accounts = `/v3/customers/${customerId}/accounts`
  const known = many<V3Account>(await client.get(accounts, { params: { type: 'wallet', origin: 'external', limit: 100 } }))
    .find(a => a.network === from.network && a.details?.address?.toLowerCase() === address.toLowerCase())
  if (known) return known.id
  const created = await client.post(accounts, {
    origin: 'external', type: 'wallet', currency: from.currency, network: from.network, details: { address },
  })
  return one<V3Account>(created).id
}

async function quoteWalletSend(customerId: string, input: PayoutInput): Promise<V3Quote> {
  const from = one<V3Account>(await client.get(`/v3/customers/${customerId}/accounts/${input.fromWalletId}`))
  return postQuote({
    customerId,
    capabilityId: 'stablecoin_transfers',
    fromWalletId: input.fromWalletId,
    amount: input.amount,
    currency: input.currency ?? from.currency,
    destinationId: await externalWalletId(customerId, from, input.toId),
    toCurrency: input.toCurrency,
  })
}

// Quotes of sends that got no clear answer. The money may have left, so sending
// the same again executes the same quote, which the API does only once.
const unanswered = new Map<string, string>()

async function quoteFor(input: PayoutInput): Promise<string> {
  const quote = input.kind === 'wallet'
    ? await quoteWalletSend(requireCustomer(input.customerId), input)
    : await quoteBankPayout({ ...input, toAccountId: input.toId })
  return quote.id
}

// Executes the quote the user confirmed when its id is given; otherwise
// quotes first.
export async function executePayout(input: PayoutInput): Promise<V3Transfer> {
  const send = JSON.stringify(input)
  const quoteId = input.quoteId ?? unanswered.get(send) ?? await quoteFor(input)
  try {
    const transfer = one<V3Transfer>(await client.post('/v3/transfers', { quoteId }))
    unanswered.delete(send)
    return transfer
  } catch (err) {
    if (outcomeUnknown(err)) unanswered.set(send, quoteId)
    else if (quoteExpired(err)) unanswered.delete(send)
    throw err
  }
}
