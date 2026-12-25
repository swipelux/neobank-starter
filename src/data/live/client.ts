import axios, { type InternalAxiosRequestConfig } from 'axios'
import { getApiKey, getBaseUrl } from '../mode'
import { outcomeUnknown } from './retries'

// Thin axios instance for the Swipelux API v3. The key is read at request
// time so "Go live" (pasting a key in-app) works without a rebuild.
export const client = axios.create({
  headers: { 'Content-Type': 'application/json' },
})

// Keys of requests that got no clear answer. The API may have carried them out,
// so the same request sent again keeps its key and gets the first answer back.
const unanswered = new Map<string, string>()

function requestId({ method, url, data }: InternalAxiosRequestConfig): string {
  return JSON.stringify([method, url, typeof data === 'string' ? data : JSON.stringify(data)])
}

client.interceptors.request.use(config => {
  config.baseURL = getBaseUrl()
  config.headers['X-API-Key'] = getApiKey()
  // v3 requires an Idempotency-Key on every POST/PATCH/PUT/DELETE. Each call
  // here is one logical operation, so each gets a fresh key.
  if (config.method && config.method.toLowerCase() !== 'get') {
    config.headers['Idempotency-Key'] = unanswered.get(requestId(config)) ?? crypto.randomUUID()
  }
  return config
})

// v3 errors are problem documents ({ code, detail, ... }). Surface `detail` as
// the error message so screens show the API's reason, not "status code 422".
client.interceptors.response.use(response => {
  unanswered.delete(requestId(response.config))
  return response
}, (err: unknown) => {
  if (axios.isAxiosError(err)) {
    const key = err.config?.headers['Idempotency-Key']
    if (err.config && key && outcomeUnknown(err)) unanswered.set(requestId(err.config), String(key))
    const problem = err.response?.data as { detail?: string; title?: string } | undefined
    const reason = problem?.detail ?? problem?.title
    if (reason) err.message = reason
  }
  return Promise.reject(err)
})
