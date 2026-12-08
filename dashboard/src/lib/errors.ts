import { ApiError } from './api'

export function describeApiError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'REAUTH_REQUIRED') {
      return 'Recent sign-in is required. Complete the sign-in prompt, then retry.'
    }
    if (error.status === 403 || error.code === 'NOT_OWNER') {
      return 'This account does not have the owner claim.'
    }
    if (error.code === 'DEMO_ONLY') {
      return 'This action is available only in demo mode.'
    }
    if (error.code === 'INVALID_STATE') {
      return error.message || 'The item changed state. Reload and try again.'
    }
    return error.message || 'The request failed.'
  }
  return 'The request did not complete. Check your connection and try again.'
}
