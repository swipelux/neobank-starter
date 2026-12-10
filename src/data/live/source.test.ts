import { describe, it, expect, vi, beforeEach } from 'vitest'
import { client } from './client'
import { liveSource } from './source'

vi.mock('./client', () => ({
  client: { get: vi.fn(), post: vi.fn() },
}))

const mockedGet = vi.mocked(client.get)
const mockedPost = vi.mocked(client.post)
const ok = (data: unknown) => ({ data: { data } })

const v3Transfer = {
  id: 'tr_1', origin: 'quoted', direction: 'stablecoin_to_fiat', state: 'processing', stateDetail: null,
  amounts: { in: { amount: '100.00', currency: 'USDC' }, out: { amount: '91.00', currency: 'EUR' } },
  destination: { type: 'destination', id: 'dst_1' },
  timestamps: { createdAt: '2026-12-01T10:00:00Z' },
}

describe('live source (API v3)', () => {
  beforeEach(() => {
    mockedGet.mockReset()
    mockedPost.mockReset()
  })

  it('reads wallets with balances from issued wallet accounts', async () => {
    mockedGet.mockResolvedValueOnce(ok([{
      id: 'acc_1', type: 'wallet', origin: 'issued', network: 'polygon', currency: 'USDC',
      details: { network: 'polygon', address: '0xabc' }, balances: [{ currency: 'USDC', available: '10', pending: '0' }],
    }]))
    expect(await liveSource.listWallets('cus_1')).toEqual([
      { id: 'acc_1', address: '0xabc', chain: 'polygon', balances: [{ amount: '10', currency: 'USDC' }] },
    ])
    expect(mockedGet).toHaveBeenCalledWith('/v3/customers/cus_1/accounts', {
      params: { type: 'wallet', origin: 'issued', includeBalances: true },
    })
  })

  it('maps v3 transfers onto the domain transfer', async () => {
    mockedGet.mockResolvedValueOnce(ok([v3Transfer]))
    expect(await liveSource.listTransfers('cus_1')).toEqual([{
      id: 'tr_1', type: 'offramp', state: 'in_progress',
      from: { identifier: undefined, amount: '100.00', currency: 'USDC' },
      to: { identifier: 'dst_1', amount: '91.00', currency: 'EUR' },
      createdAt: '2026-12-01T10:00:00Z', failureReason: undefined,
    }])
    expect(mockedGet).toHaveBeenCalledWith('/v3/transfers', { params: { customerId: 'cus_1', limit: 50 } })
  })

  it('creates individuals through POST /v3/customers', async () => {
    mockedPost.mockResolvedValueOnce(ok({ id: 'cus_9', type: 'individual', individual: { firstName: 'Ada', lastName: 'L', email: 'ada@x.io' } }))
    const customer = await liveSource.createCustomer({ firstName: 'Ada', lastName: 'L', email: 'ada@x.io' })
    expect(mockedPost).toHaveBeenCalledWith('/v3/customers', {
      type: 'individual',
      individual: { firstName: 'Ada', lastName: 'L', email: 'ada@x.io' },
    })
    expect(customer).toMatchObject({ id: 'cus_9', personal: { firstName: 'Ada', lastName: 'L' } })
    expect(customer.verificationStatus).toBeUndefined()
  })

  it('executes the confirmed quote instead of quoting again', async () => {
    mockedPost.mockResolvedValueOnce(ok(v3Transfer))
    await liveSource.createPayout({ customerId: 'cus_1', quoteId: 'quo_1', fromWalletId: 'acc_1', amount: 100, toId: 'dst_1', toCurrency: 'EUR', kind: 'bank' })
    expect(mockedPost).toHaveBeenCalledTimes(1)
    expect(mockedPost).toHaveBeenCalledWith('/v3/transfers', { quoteId: 'quo_1' })
  })

  it('quotes a bank payout against the ready SEPA capability', async () => {
    mockedGet.mockResolvedValueOnce(ok([
      { id: 'stablecoin_transfers', method: 'stablecoin_transfers', accountType: null, status: 'ready' },
      { id: 'sepa_pooled', method: 'sepa', accountType: 'pooled', status: 'ready' },
    ]))
    mockedPost.mockResolvedValueOnce(ok({
      id: 'quo_1', in: { amount: '100.00', currency: 'USDC' }, out: { amount: '91.00', currency: 'EUR' }, rate: '0.91',
      fees: [{ amount: '0.50', currency: 'USD' }, { amount: '0.25', currency: 'USD' }],
    }))
    const quote = await liveSource.createPayoutQuote({ customerId: 'cus_1', fromWalletId: 'acc_1', amount: 100, currency: 'USDC', toAccountId: 'dst_1', toCurrency: 'EUR' })
    expect(mockedPost).toHaveBeenCalledWith('/v3/quotes', {
      customerId: 'cus_1', capabilityId: 'sepa_pooled',
      in: { amount: '100', currency: 'USDC', accountId: 'acc_1' }, out: { currency: 'EUR' }, destinationId: 'dst_1',
    })
    expect(quote).toMatchObject({ id: 'quo_1', fee: { amount: '0.75', currency: 'USD' }, destination_amount: '91.00', rate: '0.91' })
  })

  it('sends to a bare address through an external wallet account', async () => {
    mockedGet
      .mockResolvedValueOnce(ok({ id: 'acc_1', type: 'wallet', origin: 'issued', network: 'polygon', currency: 'USDC' }))
      .mockResolvedValueOnce(ok([]))
    mockedPost
      .mockResolvedValueOnce(ok({ id: 'acc_ext' }))
      .mockResolvedValueOnce(ok({ id: 'quo_2' }))
      .mockResolvedValueOnce(ok({ ...v3Transfer, direction: 'stablecoin_move' }))
    const transfer = await liveSource.createPayout({ customerId: 'cus_1', fromWalletId: 'acc_1', amount: 5, currency: 'USDC', toId: '0xdead', toCurrency: 'USDC', kind: 'wallet' })
    expect(mockedPost).toHaveBeenNthCalledWith(1, '/v3/customers/cus_1/accounts', {
      origin: 'external', type: 'wallet', currency: 'USDC', network: 'polygon', details: { address: '0xdead' },
    })
    expect(mockedPost).toHaveBeenNthCalledWith(2, '/v3/quotes', expect.objectContaining({ capabilityId: 'stablecoin_transfers', destinationId: 'acc_ext' }))
    expect(mockedPost).toHaveBeenNthCalledWith(3, '/v3/transfers', { quoteId: 'quo_2' })
    expect(transfer.type).toBe('wallet_to_wallet')
  })

  it('adds a SEPA destination with the country taken from the IBAN', async () => {
    mockedPost.mockResolvedValueOnce(ok({ id: 'dst_1', type: 'sepa', currency: 'EUR', details: { iban: 'DE89370400440532013000' } }))
    await liveSource.createRecipientAccount('cus_1', 'rcp_1', { rail: 'sepa', details: { iban: 'DE89 3704 0044 0532 0130 00', accountHolderName: 'Rita P', currency: 'EUR' } })
    expect(mockedPost).toHaveBeenCalledWith('/v3/customers/cus_1/recipients/rcp_1/destinations', {
      type: 'sepa', currency: 'EUR', details: { accountHolderName: 'Rita P', country: 'DE', iban: 'DE89370400440532013000' },
    })
  })

  it('does not try to open a bank account no bank offers', async () => {
    mockedGet.mockResolvedValueOnce(ok([{ method: 'sepa', accountType: 'pooled', availability: 'disabled', institutions: [] }]))
    await expect(liveSource.createAccount('cus_1', { type: 'sepa', currency: 'EUR', targetWallet: 'acc_1' }))
      .rejects.toThrow(/No bank offers SEPA accounts/)
    expect(mockedPost).not.toHaveBeenCalled()
  })

  it('reads the transfer a sandbox top-up created', async () => {
    mockedPost.mockResolvedValueOnce(ok({ id: 'tr_top', type: 'wallet_to_wallet', state: 'completed' }))
    mockedGet.mockResolvedValueOnce(ok({ ...v3Transfer, id: 'tr_top', origin: 'inbound_deposit', direction: 'stablecoin_move', state: 'completed' }))
    const transfer = await liveSource.topup({ walletId: 'acc_1', amount: 1000 })
    expect(mockedPost).toHaveBeenCalledWith('/v3/sandbox/accounts/acc_1/topup', { amount: '1000', currency: 'USDC' })
    expect(mockedGet).toHaveBeenCalledWith('/v3/transfers/tr_top')
    expect(transfer).toMatchObject({ id: 'tr_top', type: 'onramp', state: 'completed' })
  })
})
