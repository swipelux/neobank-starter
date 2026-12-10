// Swipelux API v3 objects → the app's domain shapes (src/data/types.ts).
// Only the fields the UI reads are typed; the full contract is
// https://platform.swipelux.com/openapi-v3.json.
import type {
  Account, Customer, Quote, Recipient, RecipientAccount, Transfer, TransferState,
  TransferType, Wallet,
} from '../types'

// A single read wraps its object in `data`; a list returns `data[]`.
export function one<T>(r: { data: { data: T } }): T {
  return r.data.data
}

export function many<T>(r: { data: { data?: T[] } }): T[] {
  return r.data.data ?? []
}

export interface V3CustomerRow {
  id: string
  type: 'individual' | 'business'
  externalId?: string | null
  displayName?: string | null
  email?: string | null
}

export interface V3Customer {
  id: string
  type: 'individual' | 'business'
  externalId?: string | null
  individual?: { firstName?: string; lastName?: string; birthDate?: string; email?: string; phone?: string }
  business?: { legalName?: string; tradeNames?: string[]; email?: string; phone?: string }
}

export interface V3Account {
  id: string
  type: 'wallet' | 'bank'
  origin: 'issued' | 'external'
  method?: string
  network?: string
  currency: string
  label?: string
  details?: Record<string, string | undefined> | null
  settlement?: { accountId: string }
  balances?: { currency: string; available: string; pending: string }[]
}

export interface V3Recipient {
  id: string
  type: 'individual' | 'business'
  firstName?: string
  lastName?: string
  companyName?: string
  email?: string
}

export interface V3Destination {
  id: string
  type: string
  currency: string
  details?: { iban?: string; accountHolderName?: string; country?: string }
}

interface V3Amount { amount?: string | null; currency: string }
interface V3Fee { amount: string; currency: string }

export interface V3Quote {
  id: string
  in: V3Amount
  out: V3Amount
  rate: string
  fees?: V3Fee[]
}

export interface V3Transfer {
  id: string
  origin: 'quoted' | 'inbound_deposit' | 'rule'
  direction: 'fiat_to_stablecoin' | 'stablecoin_to_fiat' | 'stablecoin_move'
  state: string
  stateDetail?: { message?: string } | null
  sender?: { name?: string }
  amounts?: { in?: V3Amount; out?: V3Amount }
  destination?: { type: 'account' | 'destination'; id: string }
  timestamps?: { createdAt?: string }
}

// List rows carry a display name only, not first/last name.
export function customerFromRow(row: V3CustomerRow): Customer {
  return {
    id: row.id,
    type: row.type,
    personal: { firstName: row.displayName ?? undefined, email: row.email ?? undefined },
    externalId: row.externalId ?? undefined,
  }
}

// v3 customers have no verification status (readiness lives on
// capabilities), so verificationStatus stays unset in live mode.
export function customerFromV3(raw: V3Customer): Customer {
  const person = raw.individual ?? {}
  const business = raw.business
  return {
    id: raw.id,
    type: raw.type,
    personal: business
      ? { firstName: business.legalName ?? business.tradeNames?.[0], email: business.email, phone: business.phone }
      : { firstName: person.firstName, lastName: person.lastName, birthDate: person.birthDate, email: person.email, phone: person.phone },
    externalId: raw.externalId ?? undefined,
  }
}

export function walletFromV3(a: V3Account): Wallet {
  return {
    id: a.id,
    address: a.details?.address,
    chain: a.network,
    balances: a.balances?.map(b => ({ amount: b.available, currency: b.currency })),
  }
}

export function accountFromV3(a: V3Account): Account {
  const d = a.details ?? {}
  return {
    id: a.id,
    source: a.origin === 'issued' ? 'virtual' : 'external',
    type: a.method === 'sepa' || a.method === 'swift' ? a.method : undefined,
    currency: a.currency,
    label: a.label,
    targetWallet: a.settlement?.accountId,
    iban: d.iban,
    bic: d.bic,
    bankName: d.bankName,
    accountHolderName: d.accountHolderName,
    paymentReference: d.reference,
    accountNumber: d.accountNumber,
    swiftCode: d.swiftCode,
    routingNumber: d.routingNumber,
    bankAddress: d.bankAddress,
  }
}

export function recipientFromV3(r: V3Recipient): Recipient {
  return { id: r.id, type: r.type, firstName: r.firstName, lastName: r.lastName, companyName: r.companyName, email: r.email }
}

export function destinationFromV3(d: V3Destination): RecipientAccount {
  return {
    id: d.id,
    rail: d.type === 'sepa' || d.type === 'swift' ? d.type : undefined,
    currency: d.currency,
    iban: d.details?.iban,
    details: { ...d.details, currency: d.currency },
  }
}

// Fees can come in more than one line; the UI shows one total.
export function quoteFromV3(q: V3Quote): Quote {
  const fees = q.fees ?? []
  const currency = fees[0]?.currency
  const total = fees.filter(f => f.currency === currency).reduce((sum, f) => sum + Number(f.amount), 0)
  return {
    id: q.id,
    fee: currency ? { amount: total.toFixed(2), currency } : undefined,
    destination_amount: q.out.amount ?? undefined,
    rate: q.rate,
    from: { amount: q.in.amount ?? undefined, currency: q.in.currency },
    to: { amount: q.out.amount ?? undefined, currency: q.out.currency },
  }
}

const TRANSFER_STATES: Record<string, TransferState> = {
  awaiting_funds: 'awaiting_funds',
  processing: 'in_progress',
  action_required: 'pending',
  completed: 'completed',
  failed: 'failed',
  canceled: 'failed',
}

// v3 derives `direction` from the currencies; a deposit into the customer's
// wallet (sandbox top-up included) is incoming whatever its direction.
function transferType(t: V3Transfer): TransferType {
  if (t.origin === 'inbound_deposit' || t.direction === 'fiat_to_stablecoin') return 'onramp'
  return t.direction === 'stablecoin_to_fiat' ? 'offramp' : 'wallet_to_wallet'
}

export function transferFromV3(t: V3Transfer): Transfer {
  const state = TRANSFER_STATES[t.state] ?? 'pending'
  return {
    id: t.id,
    type: transferType(t),
    state,
    from: { identifier: t.sender?.name, amount: t.amounts?.in?.amount ?? undefined, currency: t.amounts?.in?.currency },
    to: {
      identifier: t.origin === 'inbound_deposit' ? undefined : t.destination?.id,
      amount: t.amounts?.out?.amount ?? undefined,
      currency: t.amounts?.out?.currency,
    },
    createdAt: t.timestamps?.createdAt ?? '',
    failureReason: state === 'failed' ? t.stateDetail?.message : undefined,
  }
}
