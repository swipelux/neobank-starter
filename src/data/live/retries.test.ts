import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { client } from './client'
import { liveSource } from './source'

type Answer = { status: number; data: unknown } | 'lost'
type Sent = { key: string; body: { quoteId?: string } }

const send = { customerId: 'cus_1', fromWalletId: 'acc_1', amount: 5, currency: 'USDC', toId: '0xdead', toCurrency: 'USDC', kind: 'wallet' } as const
const created: Answer = { status: 201, data: { data: { id: 'tr_1', direction: 'stablecoin_move', state: 'processing', amounts: {}, timestamps: {} } } }
const refused = (status: number, code: string): Answer => ({ status, data: { code, detail: code } })

let quotes: number
let transfers: Sent[]
let transferAnswers: Answer[]

function answerFor(config: InternalAxiosRequestConfig): Answer {
  if (config.url === '/v3/quotes') return { status: 201, data: { data: { id: `quo_${++quotes}` } } }
  if (config.url === '/v3/transfers') {
    transfers.push({ key: String(config.headers['Idempotency-Key']), body: JSON.parse(config.data) })
    return transferAnswers.shift() ?? created
  }
  if (config.url?.endsWith('/accounts/acc_1')) return { status: 200, data: { data: { id: 'acc_1', network: 'polygon', currency: 'USDC' } } }
  return { status: 200, data: { data: [{ id: 'acc_ext', network: 'polygon', details: { address: '0xdead' } }] } }
}

const adapter = client.defaults.adapter

describe('sending again after an error', () => {
  beforeEach(() => {
    quotes = 0; transfers = []; transferAnswers = []
    client.defaults.adapter = async config => {
      const answer = answerFor(config)
      if (answer === 'lost') throw new AxiosError('Network Error', 'ERR_NETWORK', config)
      const response: AxiosResponse = { ...answer, statusText: '', headers: new AxiosHeaders(), config }
      if (answer.status >= 400) throw new AxiosError('refused', 'ERR_BAD_REQUEST', config, undefined, response)
      return response
    }
  })
  afterEach(() => { client.defaults.adapter = adapter })

  it('executes the same quote with the same key while the outcome is unknown', async () => {
    transferAnswers = ['lost', refused(502, 'bad_gateway'), refused(401, 'unauthorized'), created]
    for (let attempt = 0; attempt < 3; attempt++) await expect(liveSource.createPayout(send)).rejects.toThrow()
    await liveSource.createPayout(send)

    expect(quotes).toBe(1)
    expect(transfers.map(t => t.body.quoteId)).toEqual(['quo_1', 'quo_1', 'quo_1', 'quo_1'])
    expect(new Set(transfers.map(t => t.key)).size).toBe(1)
  })

  it('makes a new payment once the first one is answered', async () => {
    transferAnswers = ['lost', created, created]
    await expect(liveSource.createPayout(send)).rejects.toThrow()
    await liveSource.createPayout(send)
    await liveSource.createPayout(send)

    expect(transfers.map(t => t.body.quoteId)).toEqual(['quo_1', 'quo_1', 'quo_2'])
    expect(transfers[2].key).not.toBe(transfers[1].key)
  })

  it('gets a new quote when the API says the first one expired unused', async () => {
    transferAnswers = ['lost', refused(409, 'quote_expired'), created]
    await expect(liveSource.createPayout(send)).rejects.toThrow()
    await expect(liveSource.createPayout(send)).rejects.toThrow('quote_expired')
    await liveSource.createPayout(send)

    expect(transfers.map(t => t.body.quoteId)).toEqual(['quo_1', 'quo_1', 'quo_2'])
  })

  it('makes a new payment after a plain refusal', async () => {
    transferAnswers = [refused(422, 'insufficient_balance'), created]
    await expect(liveSource.createPayout(send)).rejects.toThrow('insufficient_balance')
    await liveSource.createPayout(send)

    expect(transfers.map(t => t.body.quoteId)).toEqual(['quo_1', 'quo_2'])
    expect(transfers[0].key).not.toBe(transfers[1].key)
  })
})
