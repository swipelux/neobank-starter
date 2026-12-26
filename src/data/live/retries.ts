import axios from 'axios'

function problemOf(err: unknown): { status?: number; code?: string } | undefined {
  if (!axios.isAxiosError(err)) return undefined
  const problem = err.response?.data as { code?: string } | undefined
  return { status: err.response?.status, code: problem?.code }
}

// True when the API may have carried the request out although no clear answer
// came back: no response, a server error, or the same request still running.
export function outcomeUnknown(err: unknown): boolean {
  const problem = problemOf(err)
  if (!problem) return false
  const { status, code } = problem
  return status === undefined || status >= 500 || status === 408 || code === 'idempotency_request_in_progress'
}

// An expired quote that was never executed can no longer move money.
export function quoteExpired(err: unknown): boolean {
  return problemOf(err)?.code === 'quote_expired'
}
