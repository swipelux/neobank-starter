import axios from 'axios'
import { getApiKey, getBaseUrl } from '../mode'

// Thin axios instance for the Swipelux API v3. The key is read at request
// time so "Go live" (pasting a key in-app) works without a rebuild.
export const client = axios.create({
  headers: { 'Content-Type': 'application/json' },
})

client.interceptors.request.use(config => {
  config.baseURL = getBaseUrl()
  config.headers['X-API-Key'] = getApiKey()
  // v3 requires an Idempotency-Key on every POST/PATCH/PUT/DELETE. Each call
  // here is one logical operation, so each gets a fresh key.
  if (config.method && config.method.toLowerCase() !== 'get') {
    config.headers['Idempotency-Key'] = crypto.randomUUID()
  }
  return config
})

// v3 errors are problem documents ({ code, detail, ... }). Surface `detail` as
// the error message so screens show the API's reason, not "status code 422".
client.interceptors.response.use(undefined, (err: unknown) => {
  if (axios.isAxiosError(err)) {
    const problem = err.response?.data as { detail?: string; title?: string } | undefined
    const reason = problem?.detail ?? problem?.title
    if (reason) err.message = reason
  }
  return Promise.reject(err)
})
