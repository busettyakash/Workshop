import api from '../api/client'

const currentToken = () => sessionStorage.getItem('ws_token') || ''

// The sidebar and the permission hook both need the same answer.
// While a request for the current login is running, both wait on it.
// A request from an older login is never reused.
let inFlight = null

export function getWorkspacesShared() {
  const token = currentToken()

  if (inFlight && inFlight.token === token) return inFlight.promise

  const entry = { token, promise: null }
  entry.promise = api.get('/auth/workspaces')
    .then(res => res?.data)
    .finally(() => {
      // Only this request may free the slot. A newer request keeps it.
      if (inFlight === entry) inFlight = null
    })
  inFlight = entry
  return entry.promise
}
