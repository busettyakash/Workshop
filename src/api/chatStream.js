import { clearCache, invalidatePrefix } from '../utils/apiCache'

export async function streamChat({ messages, conversationId, title, signal, onDelta }) {
  let baseUrl = String(import.meta.env.VITE_API_URL || '/api')
  while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1)
  const token = sessionStorage.getItem('ws_token')
  const activeWorkspaceId = sessionStorage.getItem('ws_active_workspace_id')

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  if (activeWorkspaceId) headers['x-workspace-id'] = activeWorkspaceId

  const response = await fetch(`${baseUrl}/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      messages,
      conversationId,
      title,
      stream: true,
    }),
    signal,
  })

  if (response.status === 401) {
    const onAuthPage = ['/login', '/signup'].some((p) =>
      window.location.pathname.startsWith(p)
    )
    if (!onAuthPage) {
      clearCache()
      sessionStorage.removeItem('ws_token')
      sessionStorage.removeItem('ws_user')
      window.location.href = '/login'
    }
    throw new Error('Unauthorized')
  }

  if (!response.ok) {
    let errMessage = `Chat request failed (${response.status})`
    try {
      const errData = await response.json()
      errMessage = errData?.error || errMessage
    } catch { }
    throw new Error(errMessage)
  }

  const contentType = String(response.headers.get('content-type') || '').toLowerCase()
  if (contentType.includes('application/json') || !response.body) {
    const data = await response.json()
    const content = data?.content || 'I processed your request.'
    onDelta?.(content)
    invalidatePrefix('/chat')
    return { content, cached: Boolean(data?.cached) }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let fullContent = ''
  let isCached = false

  const handleLine = (rawLine) => {
    const line = rawLine.trim()
    if (!line || line.startsWith(':') || !line.startsWith('data:')) return false
    const payloadStr = line.slice(5).trim()
    if (payloadStr === '[DONE]') return true

    let parsed
    try {
      parsed = JSON.parse(payloadStr)
    } catch {
      return false
    }

    if (parsed?.error) {
      throw new Error(parsed.error)
    }
    if (typeof parsed?.cached === 'boolean') {
      isCached = parsed.cached
    }
    if (parsed?.delta) {
      fullContent += parsed.delta
      onDelta?.(fullContent)
    }
    return false
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    let reachedEnd = false
    for (const line of lines) {
      if (handleLine(line)) {
        reachedEnd = true
        break
      }
    }
    if (reachedEnd) break
  }

  if (buffer.trim()) {
    handleLine(buffer)
  }

  invalidatePrefix('/chat')
  return {
    content: fullContent || 'I processed your request.',
    cached: isCached,
  }
}
